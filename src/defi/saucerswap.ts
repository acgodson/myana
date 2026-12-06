// Chain reads and writes for the DCA agent on Hedera Testnet: the Chainlink
// HBAR/USD oracle, the SaucerSwap V1 HBAR/SAUCE pool, token association and
// the swap itself.
import { createPublicClient, createWalletClient, http, parseAbi, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';

export const RPC = 'https://testnet.hashio.io/api';
export const MIRROR = 'https://testnet.mirrornode.hedera.com/api/v1';
export const ROUTER = '0x0000000000000000000000000000000000004b40';    // SaucerSwap V1 RouterV3, 0.0.19264
export const WHBAR = '0x0000000000000000000000000000000000003ad2';     // the WHBAR token, not the wrapper contract
export const SAUCE = '0x0000000000000000000000000000000000120f46';     // 0.0.1183558
export const SAUCE_ID = '0.0.1183558';
export const SAUCE_DECIMALS = 6;
export const PAIR = '0xfE7CC3cEb7b1128bfC3889184E2d5561BF74bfb3';      // token0 = WHBAR
export const ORACLE = '0x59bC155EB6c6C415fE43255aF66EcF0523c92B4a';    // Chainlink HBAR/USD proxy
export const PATH = [WHBAR, SAUCE] as const;
const GAS = 300_000n; // Hedera charges at least 80% of the limit, so keep it tight

const abi = parseAbi([
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function decimals() view returns (uint8)',
  'function getReserves() view returns (uint112, uint112, uint32)',
  'function token0() view returns (address)',
  'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[])',
  'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[])',
]);

// HBAR has 8 decimals natively (tinybar), but the JSON-RPC relay takes msg.value in 18 (weibar).
export const hbarToTinybar = (hbar: number) => BigInt(Math.round(hbar * 1e8));
export const tinybarToWeibar = (tinybar: bigint) => tinybar * 10n ** 10n;
export const weibarToTinybar = (weibar: bigint) => weibar / 10n ** 10n;
export const toSauceUnits = (sauce: number) => BigInt(Math.round(sauce * 10 ** SAUCE_DECIMALS)); // callers already round down to 6 decimals
export const fromSauceUnits = (units: bigint) => Number(units) / 10 ** SAUCE_DECIMALS;

export const chain = createPublicClient({ chain: hederaTestnet, transport: http(RPC) });
export const txUrl = (hash: string) => `https://hashscan.io/testnet/transaction/${hash}`;

export async function readOracle() {
  const [[, answer, , updatedAt], decimals] = await Promise.all([
    chain.readContract({ address: ORACLE, abi, functionName: 'latestRoundData' }),
    chain.readContract({ address: ORACLE, abi, functionName: 'decimals' }),
  ]);
  return { priceUsd: Number(answer) / 10 ** decimals, updatedAt: Number(updatedAt), ageSec: Math.round(Date.now() / 1000) - Number(updatedAt) };
}

/** Pool reserves in whole tokens. */
export async function readPool() {
  const [[r0, r1], token0] = await Promise.all([
    chain.readContract({ address: PAIR, abi, functionName: 'getReserves' }),
    chain.readContract({ address: PAIR, abi, functionName: 'token0' }),
  ]);
  const hbarFirst = token0.toLowerCase() === WHBAR;
  const [h, s] = hbarFirst ? [r0, r1] : [r1, r0];
  return { reserveHbar: Number(h) / 1e8, reserveSauce: fromSauceUnits(s) };
}

/** What the router says it would pay out, in SAUCE. */
export async function quote(amountHbar: number) {
  const out = await chain.readContract({ address: ROUTER, abi, functionName: 'getAmountsOut', args: [hbarToTinybar(amountHbar), [...PATH]] });
  return fromSauceUnits(out[out.length - 1]);
}

/** Most the swap can cost in gas, in HBAR (the gas limit at today's gas price). */
export async function maxGasHbar() {
  return Number((await chain.getGasPrice()) * GAS) / 1e18;
}

/** The operator from the environment. Never logs or returns the key. */
export function wallet() {
  const id = process.env.HEDERA_ACCOUNT_ID, key = process.env.HEDERA_PRIVATE_KEY;
  if (!id || !key) throw new Error('set HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY in .env');
  if (!/^0x[0-9a-f]{64}$/i.test(key)) throw new Error('HEDERA_PRIVATE_KEY must be a 0x-prefixed ECDSA key');
  return { accountId: id, account: privateKeyToAccount(key as Hex) };
}

async function mirror(p: string) {
  const res = await fetch(MIRROR + p, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`mirror node ${p}: HTTP ${res.status}`);
  return res.json() as Promise<any>;
}

/** Balance and EVM alias as the network knows them; used to check the key matches the account. */
export async function accountInfo(accountId: string) {
  const a = await mirror(`/accounts/${accountId}?transactions=false`);
  return { evmAddress: String(a.evm_address ?? '').toLowerCase(), balanceHbar: Number(a.balance?.balance ?? 0) / 1e8 };
}

export async function isAssociated(accountId: string) {
  const j = await mirror(`/accounts/${accountId}/tokens?token.id=${SAUCE_ID}`);
  return (j.tokens ?? []).some((t: any) => t.token_id === SAUCE_ID);
}

/** One HTS transaction so the account can hold SAUCE. Spends a small fee. */
export async function associate(accountId: string) {
  const sdk = await import('@hashgraph/sdk');
  const c = sdk.Client.forTestnet();
  c.setOperator(accountId, sdk.PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY!));
  try {
    const tx = await new sdk.TokenAssociateTransaction().setAccountId(accountId).setTokenIds([SAUCE_ID]).execute(c);
    const rec = await tx.getReceipt(c);
    return { txId: tx.transactionId.toString(), status: rec.status.toString() };
  } finally { c.close(); }
}

function swapRequest(to: Hex, amountHbar: number, minOut: number) {
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
  return {
    address: ROUTER, abi, functionName: 'swapExactETHForTokens' as const,
    args: [toSauceUnits(minOut), [...PATH], to, deadline] as const,
    value: tinybarToWeibar(hbarToTinybar(amountHbar)), gas: GAS,
  };
}

/** Dry-run the swap against current state. Throws with the revert reason on failure. */
export async function simulateSwap(from: Hex, amountHbar: number, minOut: number, to: Hex = from) {
  const { result } = await chain.simulateContract({ ...swapRequest(to, amountHbar, minOut), account: from });
  return fromSauceUnits(result[result.length - 1]);
}

/** Simulate, then send for real and wait. A reverted receipt is a failure. */
export async function swap(amountHbar: number, minOut: number) {
  const { account } = wallet();
  const { request } = await chain.simulateContract({ ...swapRequest(account.address, amountHbar, minOut), account });
  const hash = await createWalletClient({ account, chain: hederaTestnet, transport: http(RPC) }).writeContract(request);
  try {
    const receipt = await chain.waitForTransactionReceipt({ hash, timeout: 120_000 });
    return { hash, status: receipt.status === 'success' ? 'success' as const : 'reverted' as const };
  } catch (e) {
    // Sent but not confirmed in time: keep the hash so it can be checked on HashScan.
    return { hash, status: 'unconfirmed' as const, error: (e as Error).message.split('\n')[0] };
  }
}

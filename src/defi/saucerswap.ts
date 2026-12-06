// Chain reads and writes for the DCA agent on Hedera Testnet: the Chainlink
// HBAR/USD oracle, the SaucerSwap V1 HBAR/SAUCE pool, token association and
// the swap itself.
import { createPublicClient, http, parseAbi, type Account, type Chain, type Hex, type Transport, type WalletClient } from 'viem';
import { hederaTestnet } from 'viem/chains';
import { mirror } from '../hedera/mirror.ts';

export const RPC = 'https://testnet.hashio.io/api';
export const ROUTER = '0x0000000000000000000000000000000000004b40';    // SaucerSwap V1 RouterV3, 0.0.19264
export const WHBAR = '0x0000000000000000000000000000000000003ad2';     // the WHBAR token, not the wrapper contract
export const SAUCE = '0x0000000000000000000000000000000000120f46';     // 0.0.1183558
export const SAUCE_ID = '0.0.1183558';
export const SAUCE_DECIMALS = 6;
export const PAIR = '0xfE7CC3cEb7b1128bfC3889184E2d5561BF74bfb3';      // token0 = WHBAR
export const ORACLE = '0x59bC155EB6c6C415fE43255aF66EcF0523c92B4a';    // Chainlink HBAR/USD proxy
export const PATH = [WHBAR, SAUCE] as const;
const GAS = 300_000n; // Hedera charges at least 80% of the limit, so keep it tight
export const ASSOCIATE_GAS = 800_000n;

const abi = parseAbi([
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function decimals() view returns (uint8)',
  'function getReserves() view returns (uint112, uint112, uint32)',
  'function token0() view returns (address)',
  'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[])',
  'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[])',
  'function associate() returns (uint256)',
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

/** Most a call can cost in gas, in HBAR (the gas limit at today's gas price). */
export async function maxGasHbar(gas = GAS) {
  return Number((await chain.getGasPrice()) * gas) / 1e18;
}

export async function isAssociated(accountId: string) {
  const j = await mirror(`/accounts/${accountId}/tokens?token.id=${SAUCE_ID}`);
  return (j.tokens ?? []).some((t: any) => t.token_id === SAUCE_ID);
}

/** HIP-719: the account calls associate() on the token itself, so an alias account can do it over JSON-RPC. */
export async function associate(wallet: WalletClient<Transport, Chain, Account>) {
  const hash = await wallet.writeContract({ address: SAUCE, abi, functionName: 'associate', gas: ASSOCIATE_GAS });
  const r = await chain.waitForTransactionReceipt({ hash, timeout: 120_000 });
  return { txId: hash, status: r.status === 'success' ? 'SUCCESS' : 'REVERTED' };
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

/** Simulate, then send for real from the given wallet and wait. A reverted receipt is a failure. */
export async function swap(wallet: WalletClient<Transport, Chain, Account>, amountHbar: number, minOut: number) {
  const account = wallet.account;
  const { request } = await chain.simulateContract({ ...swapRequest(account.address, amountHbar, minOut), account });
  const hash = await wallet.writeContract(request);
  try {
    const receipt = await chain.waitForTransactionReceipt({ hash, timeout: 120_000 });
    return { hash, status: receipt.status === 'success' ? 'success' as const : 'reverted' as const };
  } catch (e) {
    return { hash, status: 'unconfirmed' as const, error: (e as Error).message.split('\n')[0] };
  }
}

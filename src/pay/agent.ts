// The DCA agent as a customer of Myana: its own key, its own Hedera account (created by alias), its payments.
import { createWalletClient, http, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';
import { delegateKey } from '../ens/state.ts';
import { hashscanTx, mirrorOrNull } from '../hedera/mirror.ts';
import { RPC, SAUCE_ID, SAUCE_DECIMALS, chain, hbarToTinybar, isAssociated, tinybarToWeibar } from '../defi/saucerswap.ts';
import type { Quote } from './quote.ts';

export type AgentAccount = { accountId: string; address: Hex; balanceHbar: number; sauce?: number; associated: boolean };

export const agentKey = () => privateKeyToAccount(delegateKey().key);
export const agentWallet = () => createWalletClient({ account: agentKey(), chain: hederaTestnet, transport: http(RPC) });
export const fundCommand = (hbar = 10) => `./bin/myana agent fund --hbar ${hbar} --execute`;

export async function agentAccount(): Promise<AgentAccount | undefined> {
  const address = agentKey().address;
  const a = await mirrorOrNull(`/accounts/${address}?transactions=false`);
  if (!a) return undefined;
  const sauce = (a.balance?.tokens ?? []).find((t: any) => t.token_id === SAUCE_ID);
  return { accountId: a.account, address, balanceHbar: Number(a.balance?.balance ?? 0) / 1e8, sauce: sauce ? Number(sauce.balance) / 10 ** SAUCE_DECIMALS : undefined, associated: await isAssociated(a.account) };
}

export async function payQuote(q: Quote) {
  const hash = await agentWallet().sendTransaction({ to: q.payTo.evmAddress as Hex, value: tinybarToWeibar(hbarToTinybar(q.amountHbar)) });
  const r = await chain.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== 'success') throw new Error(`fee payment reverted: ${hashscanTx(hash)}`);
  return hash;
}

export async function fund(hbar: number) {
  const id = process.env.HEDERA_ACCOUNT_ID, key = process.env.HEDERA_PRIVATE_KEY;
  if (!id || !key) throw new Error('set HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY in .env');
  const sdk = await import('@hashgraph/sdk');
  const c = sdk.Client.forTestnet();
  c.setOperator(id, sdk.PrivateKey.fromStringECDSA(key));
  try {
    const tx = await new sdk.TransferTransaction()
      .addHbarTransfer(id, sdk.Hbar.fromTinybars(-hbarToTinybar(hbar).toString()))
      .addHbarTransfer(sdk.AccountId.fromEvmAddress(0, 0, agentKey().address), sdk.Hbar.fromTinybars(hbarToTinybar(hbar).toString()))
      .execute(c);
    const rec = await tx.getReceipt(c);
    return { txId: tx.transactionId.toString(), status: rec.status.toString() };
  } finally { c.close(); }
}

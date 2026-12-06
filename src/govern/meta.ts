// Signed intents (Bloxchain meta-transactions) and sending with an inner-status check.
// The account builds the EIP-712 digest itself; the SDK signs it as typed data.
import { ALL_ERROR_ABI, explainError, readInnerOutcomes, type MetaTransaction, type TransactionResult, type TxAction } from '@bloxchain/sdk';
import type { Address, Hex, TransactionReceipt } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { pub, txUrl } from '../ens/chain.ts';
import type { Log } from '../ens/setup.ts';
import { guard, signer } from './chain.ts';

const TTL = 3600n;  // a signed intent is valid for an hour

export type Intent = { handler: Hex; action: TxAction; target: Address; selector: Hex; params: Hex; operationType: Hex; gasLimit: bigint };

/** A new intent signed by `by` (request-and-approve, or a config batch). */
export async function signNew(account: Address, by: PrivateKeyAccount, i: Intent): Promise<MetaTransaction> {
  const g = guard(account, by);
  const p = await g.createMetaTxParams(account, i.handler, i.action, TTL, 0n, by.address);
  const unsigned = await g.generateUnsignedMetaTransactionForNew(by.address, i.target, 0n, i.gasLimit, i.operationType, i.selector, i.params, p);
  return signer(account, by).signMetaTransactionWithWallet(unsigned);
}

/** An approval of an existing (pending) request, signed by `by`. */
export async function signExisting(account: Address, by: PrivateKeyAccount, txId: bigint, handler: Hex, action: TxAction): Promise<MetaTransaction> {
  const g = guard(account, by);
  const p = await g.createMetaTxParams(account, handler, action, TTL, 0n, by.address);
  const unsigned = await g.generateUnsignedMetaTransactionForExisting(txId, p);
  return signer(account, by).signMetaTransactionWithWallet(unsigned);
}

/** The Bloxchain txs this receipt finished, with a decoded reason when one failed. */
export const outcomes = (r: TransactionReceipt, account: Address) => readInnerOutcomes(r, { address: account, abi: ALL_ERROR_ABI });

/** A revert reason as `Name(arg, …)`, from a failed simulation or send. */
export function reason(e: unknown): string {
  const x = explainError(e, { abi: ALL_ERROR_ABI });
  const args = Object.values(x.args ?? {}).map(String).join(', ');
  return x.errorName && x.errorName !== 'Unknown' ? `${x.errorName}(${args})` : x.message.split('\n')[0];
}

/** Send, wait, and require the outer tx AND every Bloxchain tx inside it to have succeeded.
 *  A mined tx can carry a FAILED inner execution, so the receipt status alone is not enough. */
export async function sendChecked(step: string, send: () => Promise<TransactionResult>, account: Address, log: Log, save?: (hash: Hex) => void) {
  const { hash } = await send();
  save?.(hash);
  const r = await pub().waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${step} reverted: ${txUrl(hash)}`);
  const bad = outcomes(r, account).filter(o => o.statusName !== 'COMPLETED' && o.statusName !== 'PENDING');
  if (bad.length) throw new Error(`${step}: inner ${bad[0].statusName} ${bad[0].failure?.errorName ?? ''}: ${txUrl(hash)}`);
  log(step, `${txUrl(hash)}  gas ${r.gasUsed}`);
  return r;
}

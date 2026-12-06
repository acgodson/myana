// Settle a quote: check the buyer's HBAR payment on the mirror node, make the call (paying the provider over x402 if it asks), book it all.
import { callAgent } from '../call.ts';
import type { Offer } from '../core/types.ts';
import { hashscanTx, mirror, mirrorOrNull, waitFor } from '../hedera/mirror.ts';
import { money } from './money.ts';
import { findQuote, type Quote } from './quote.ts';

export type Paid = { amountHbar: number; tx: string; hashscan: string; payer: string };

const settling = new Set<string>();
const used = new Set<string>();
const secondsOf = (iso: string) => Date.parse(iso) / 1000;

export async function verifyPayment(q: Quote, tx: string): Promise<Paid> {
  if (!/^0x[0-9a-f]{64}$/i.test(tx)) throw new Error('payment tx must be the 0x… hash of the HBAR transfer');
  const r = await waitFor(() => mirrorOrNull(`/contracts/results/${tx}`));
  if (!r) throw new Error(`payment ${tx} is not on the Hedera Testnet mirror node after 30 s`);
  if (r.result !== 'SUCCESS') throw new Error(`payment ${tx} did not succeed (${r.result})`);
  if (Number(r.timestamp) < secondsOf(q.issuedAt)) throw new Error(`payment ${tx} was made before the quote was issued`);
  const t = (await mirror(`/transactions?timestamp=${r.timestamp}`)).transactions?.[0];
  if (t?.result !== 'SUCCESS') throw new Error(`payment ${tx} has no successful transaction on the mirror node`);
  const received = (t.transfers ?? []).filter((x: any) => x.account === q.payTo.accountId).reduce((s: number, x: any) => s + Number(x.amount), 0) / 1e8;
  if (received < q.amountHbar) throw new Error(`payment ${tx} sent ${received} HBAR to ${q.payTo.accountId}; the quote is ${q.amountHbar} HBAR`);
  const payer = (await mirrorOrNull(`/accounts/${r.from}?transactions=false`))?.account ?? r.from;
  return { amountHbar: received, tx: r.hash, hashscan: hashscanTx(r.hash), payer };
}

export async function settle(quoteId: string, tx: string, call: { offer: Offer; tool: string; args: object; task: string; completed?: (result: any) => boolean }) {
  const q = findQuote(quoteId);
  if (!q) throw new Error(`unknown quote ${quoteId}`);
  if (q.offerId !== call.offer.id || q.tool !== call.tool) throw new Error(`quote ${quoteId} is for ${q.offerId} ${q.tool}, not this call`);
  if (Date.now() > Date.parse(q.expiresAt)) throw new Error(`quote ${quoteId} expired at ${q.expiresAt}; ask for a new one`);
  const key = tx.toLowerCase();
  const book = money();
  if (used.has(quoteId)) throw new Error(`quote ${quoteId} was already settled`);
  if (settling.has(key) || used.has(key) || book.usedTx(key)) throw new Error(`payment ${tx} was already used for another call; pay again for a new quote`);
  settling.add(key);
  try {
    const paid = await verifyPayment(q, tx);
    if (book.usedTx(paid.tx)) throw new Error(`payment ${tx} was already used`);
    used.add(quoteId); used.add(key);
    let out: Awaited<ReturnType<typeof callAgent>> | undefined, failure: unknown;
    try { out = await callAgent(call.offer, call.tool, call.args, call.task, call.completed, { maxTinybar: BigInt(q.provider?.tinybar ?? 0) }); } catch (e) { failure = e; }
    const receiptId = out?.receipt.id ?? (failure as { receipt?: string }).receipt;
    book.add({ kind: 'revenue', what: `fee for ${call.offer.name} ${call.tool}`, amountHbar: paid.amountHbar, tx: paid.tx, counterparty: paid.payer, receiptId });
    if (out?.provider) book.add({ kind: 'cost', what: `x402 payment to ${call.offer.name} for ${call.tool}`, amountHbar: out.provider.hbar, tx: out.provider.tx, counterparty: `${call.offer.name} ${out.provider.payTo}`, receiptId });
    if (!out) {
      book.add({ kind: 'refund_due', what: `refund for failed ${call.offer.name} ${call.tool}`, amountHbar: paid.amountHbar, tx: paid.tx, counterparty: paid.payer, receiptId });
      throw Object.assign(new Error(`${(failure as Error).message}; your payment ${paid.tx} is recorded as refund due`), { receipt: receiptId });
    }
    return { ...out, paid, breakdown: q.breakdown };
  } finally { settling.delete(key); }
}

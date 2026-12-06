// The broker flow for the console: quote, the demo agent pays, Myana verifies, calls and writes the receipt.
import { hashscanTx } from '../../hedera/mirror.ts';
import { agentAccount, payQuote } from '../../pay/agent.ts';
import { findQuote, quote } from '../../pay/quote.ts';
import { settle, verifyPayment } from '../../pay/settle.ts';
import { lookup } from '../../serve/tools.ts';
import type { Send } from './stream.ts';

export const BUYER = 'dca.myana-agents.eth';
let paying = false;

export async function getQuote(body: { id?: string; tool?: string; arguments?: unknown }) {
  const { scored } = lookup(String(body.id ?? ''));
  const tool = String(body.tool ?? '');
  if (!tool) throw new Error('pick a tool');
  if (!scored.offer.endpoints.mcp) throw new Error(`${scored.offer.name} has no MCP endpoint; only MCP calls are brokered so far`);
  if (scored.offer.tools?.length && !scored.offer.tools.some(t => t.name === tool)) throw new Error(`${scored.offer.name} has no tool "${tool}"`);
  const args = body.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments) ? body.arguments : {};
  const q = await quote(scored.offer, tool, args);
  const buyer = await agentAccount().catch(() => undefined);
  return { quote: q, agent: scored.offer.name, buyer: buyer ? { name: BUYER, accountId: buyer.accountId, balanceHbar: buyer.balanceHbar } : { name: BUYER } };
}

const step = (send: Send, key: string, status: string, detail: object = {}) => send({ type: 'step', key, status, ...detail });
const first = (...xs: unknown[]) => xs.find(x => x !== undefined && x !== null);

export async function runPay(body: { quoteId?: string; id?: string; tool?: string; arguments?: unknown }, send: Send) {
  if (paying) throw new Error('a payment is already in progress');
  paying = true;
  try {
    const q = findQuote(String(body.quoteId ?? ''));
    if (!q) throw new Error('unknown quote; ask for a new one');
    const { scored, task } = lookup(String(body.id ?? q.offerId));
    const args = body.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments) ? body.arguments : {};
    if (Date.now() > Date.parse(q.expiresAt)) throw new Error('this quote has expired; ask for a new one');
    step(send, 'quote', 'done', { quote: q });

    step(send, 'pay', 'running', { text: `${BUYER} sends ${q.amountHbar} HBAR to ${q.payTo.accountId}` });
    let tx: string;
    try { tx = await payQuote(q); }
    catch (e) { step(send, 'pay', 'error', { text: (e as Error).message.split('\n')[0] }); return; }
    step(send, 'pay', 'done', { tx, url: hashscanTx(tx), text: `${q.amountHbar} HBAR sent from ${BUYER}` });

    step(send, 'verify', 'running', { text: 'reading the transfer from the Hedera mirror node' });
    try {
      const paid = await verifyPayment(q, tx);
      step(send, 'verify', 'done', { text: `${paid.amountHbar} HBAR received from ${paid.payer}, after the quote, not used before`, url: paid.hashscan });
    } catch (e) { step(send, 'verify', 'error', { text: (e as Error).message }); return; }

    step(send, 'call', 'running', { text: `calling ${q.tool} on ${scored.offer.name}` });
    let out: Awaited<ReturnType<typeof settle>>;
    try { out = await settle(q.quoteId, tx, { offer: scored.offer, tool: q.tool, args, task }); }
    catch (e) {
      const msg = (e as Error).message;
      step(send, 'call', 'error', { text: msg });
      const rid = (e as { receipt?: string }).receipt ?? /receipt ([0-9a-f]{12})/.exec(msg)?.[1];
      if (rid) step(send, 'receipt', 'done', { receipt: { id: rid, outcome: 'failed', anchored: false }, text: 'a failed call leaves a receipt too; the fee is kept' });
      return;
    }
    const extra = out as Record<string, any>;
    const provider = first(extra.provider, extra.providerPayment, extra.providerPaid, extra.paidProvider);
    const providerHbar = Number((q as any).breakdown?.providerHbar ?? 0);
    if (providerHbar > 0 || provider) {
      const p = (provider ?? {}) as Record<string, any>;
      const ptx = first(p.tx, p.hash, p.txId) as string | undefined;
      step(send, 'provider', ptx ? 'done' : 'skipped', {
        text: ptx ? `${first(p.hbar, p.amountHbar, providerHbar)} HBAR forwarded to the provider${p.payTo ? ` ${first(p.payTo.accountId, p.payTo)}` : ''}` : `provider part ${providerHbar} HBAR: no payment reported`,
        url: ptx ? first(p.hashscan, p.url, hashscanTx(ptx)) : undefined,
      });
    }
    step(send, 'call', 'done', { text: `${out.receipt.outcome} in ${out.receipt.ms} ms` });
    step(send, 'result', 'done', { result: out.result });
    step(send, 'receipt', 'done', {
      receipt: { id: out.receipt.id, outcome: out.receipt.outcome, anchored: Boolean(out.receipt.anchor), providerId: out.receipt.providerId, action: out.receipt.action },
      text: out.receipt.outcome === 'completed' ? `this agent's matching skill now counts as probed; once anchored on Hedera it counts as proven` : 'the call did not complete, so it adds no evidence',
    });
  } finally { paying = false; }
}

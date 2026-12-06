// Read-only views of the local ledgers: money, receipts and DCA decisions, each line with its explorer link.
import { ledger } from '../../core/receipts.ts';
import { decisions } from '../../defi/decisions.ts';
import { hashscanTx, mirrorTxId } from '../../hedera/mirror.ts';
import { money, totals } from '../../pay/money.ts';
import { sourcesList } from './search.ts';

const topicUrl = (topicId: string) => `https://hashscan.io/testnet/topic/${topicId}`;
const anchorView = (a?: { topicId: string; sequence: number; txId?: string }) =>
  a ? { topicId: a.topicId, sequence: a.sequence, url: a.txId ? hashscanTx(mirrorTxId(a.txId)) : topicUrl(a.topicId), topicUrl: topicUrl(a.topicId) } : undefined;

export function moneyView() {
  const rows = money().all();
  return {
    ...totals(rows),
    entries: rows.slice().reverse().map(e => ({ ...e, url: hashscanTx(e.tx), anchor: anchorView(e.anchor) })),
  };
}

export function receiptsView() {
  return ledger().all().slice().reverse().map(r => ({
    id: r.id, at: r.at, providerId: r.providerId, action: r.action, outcome: r.outcome, ms: r.ms, task: r.task,
    anchor: anchorView(r.anchor),
    grade: r.outcome !== 'completed' ? undefined : r.anchor ? 'proven' : 'probed',
  }));
}

export function decisionsView() {
  return decisions().all().slice().reverse().map(r => ({
    id: r.id, at: r.at, status: r.status, account: r.account, action: r.decision.action, amountHbar: r.decision.amountHbar,
    agent: r.inputs.agent, tool: r.inputs.tool, model: r.inputs.proposal?.model,
    reason: r.error ?? r.decision.reasons.at(-1),
    tx: r.tx, url: r.tx ? hashscanTx(r.tx) : undefined,
    anchor: anchorView(r.anchor),
  }));
}

export function summaryView() {
  const sources = sourcesList() as { ready: boolean }[];
  return {
    sourcesReady: sources.filter(s => s.ready).length, sourcesTotal: sources.length,
    receipts: ledger().all().length,
    netHbar: totals(money().all()).netHbar,
  };
}

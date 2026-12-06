// Myana's money ledger: what buyers paid, what Myana paid (providers, HCS fees) and refunds it owes, one line each.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { mirror, mirrorTxId, waitFor } from '../hedera/mirror.ts';

export type MoneyEntry = {
  id: string;
  at: string;
  kind: 'revenue' | 'cost' | 'refund_due';
  what: string;
  amountHbar: number;
  tx: string;
  counterparty: string;
  receiptId?: string;
  anchor?: { topicId: string; sequence: number; txId?: string };
};

export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const round = (x: number) => Math.round(x * 1e8) / 1e8;

export function money(dir = process.env.MYANA_HOME ?? path.join(process.cwd(), '.myana')) {
  const file = path.join(dir, 'money.jsonl');
  const all = (): MoneyEntry[] => existsSync(file)
    ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  return {
    file,
    all,
    add(e: Omit<MoneyEntry, 'id' | 'at'>): MoneyEntry {
      const body = { at: new Date().toISOString(), ...e };
      const entry = { id: sha(JSON.stringify(body)).slice(0, 12), ...body };
      mkdirSync(dir, { recursive: true });
      appendFileSync(file, JSON.stringify(entry) + '\n');
      return entry;
    },
    usedTx: (tx: string) => all().some(e => e.kind === 'revenue' && e.tx.toLowerCase() === tx.toLowerCase()),
    setAnchor(ids: string[], anchor: MoneyEntry['anchor']) {
      const rows = all().map(e => (ids.includes(e.id) ? { ...e, anchor } : e));
      writeFileSync(file, rows.map(e => JSON.stringify(e)).join('\n') + '\n');
    },
  };
}

export function totals(entries: MoneyEntry[]) {
  const sum = (k: MoneyEntry['kind']) => round(entries.filter(e => e.kind === k).reduce((s, e) => s + e.amountHbar, 0));
  const revenueHbar = sum('revenue'), costHbar = sum('cost'), refundDueHbar = sum('refund_due');
  return { revenueHbar, costHbar, refundDueHbar, netHbar: round(revenueHbar - costHbar - refundDueHbar) };
}

export async function recordHcsCost(sdkTxId: string, what: string) {
  const id = mirrorTxId(sdkTxId);
  const tx = await waitFor(async () => (await mirror(`/transactions/${id}`)).transactions?.[0]);
  if (!tx) throw new Error(`the mirror node does not show ${id} yet; its fee was not recorded`);
  return money().add({ kind: 'cost', what, amountHbar: Number(tx.charged_tx_fee) / 1e8, tx: id, counterparty: 'Hedera network fee' });
}

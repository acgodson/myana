// The local decisions log: one line per DCA decision, executed or skipped.
// Its hash is what gets anchored on HCS, and it is where the daily limit is counted.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Decision, Inputs, ModelProposal } from './decide.ts';

export type DecisionRecord = {
  id: string;
  at: string;
  inputs: Inputs & { agent?: string; tool?: string; proposal?: ModelProposal };
  account?: string;
  decision: Decision;
  tx?: string;
  status: 'skipped' | 'success' | 'reverted' | 'unconfirmed' | 'aborted';
  error?: string;
  hash: string;             // sha256 of the record body: this is what gets anchored
  anchor?: { network: string; topicId: string; sequence: number; txId?: string };
};

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function decisions(dir = process.env.MYANA_HOME ?? path.join(process.cwd(), '.myana')) {
  const file = path.join(dir, 'decisions.jsonl');
  const all = (): DecisionRecord[] => existsSync(file)
    ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  return {
    file,
    all,
    add(r: Omit<DecisionRecord, 'id' | 'hash' | 'at'>): DecisionRecord {
      const body = { ...r, at: new Date().toISOString() };
      const hash = sha(JSON.stringify(body));
      const rec: DecisionRecord = { id: hash.slice(0, 12), ...body, hash };
      mkdirSync(dir, { recursive: true });
      appendFileSync(file, JSON.stringify(rec) + '\n');
      return rec;
    },
    setAnchor(id: string, anchor: DecisionRecord['anchor']) {
      const rows = all().map(r => (r.id === id ? { ...r, anchor } : r));
      writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
    },
    /** HBAR actually swapped today (UTC). Only successful swaps count. */
    spentToday(now = new Date()) {
      const day = now.toISOString().slice(0, 10);
      return all().filter(r => r.status === 'success' && r.at.startsWith(day)).reduce((s, r) => s + r.decision.amountHbar, 0);
    },
  };
}

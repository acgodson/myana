// The skill ledger. Each task Myana routes leaves a receipt; completed receipts
// become evidence the next time that provider is ranked. A receipt only counts
// as "proven" once its hash is anchored on a public log; until then it counts
// as "probed" (we saw it work, but nobody else can check).
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Skill } from './types.ts';

export type Receipt = {
  id: string;
  providerId: string;
  task: string;
  action: string;           // what was actually invoked, e.g. "mcp:get_price"
  outcome: 'completed' | 'failed';
  resultHash?: string;      // sha256 of the provider's response
  ms: number;
  at: string;
  hash: string;             // sha256 of the receipt body: this is what gets anchored
  anchor?: { network: string; topicId: string; sequence: number; txId?: string };
};

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const hashResult = (value: unknown) => sha(typeof value === 'string' ? value : JSON.stringify(value));

export function ledger(dir = process.env.MYANA_HOME ?? path.join(process.cwd(), '.myana')) {
  const file = path.join(dir, 'receipts.jsonl');
  const all = (): Receipt[] => existsSync(file)
    ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  return {
    file,
    all,
    add(r: Omit<Receipt, 'id' | 'hash' | 'at'>): Receipt {
      const at = new Date().toISOString();
      const body = { ...r, at };
      const hash = sha(JSON.stringify(body));
      const receipt: Receipt = { id: hash.slice(0, 12), ...body, hash };
      mkdirSync(dir, { recursive: true });
      appendFileSync(file, JSON.stringify(receipt) + '\n');
      return receipt;
    },
    setAnchor(id: string, anchor: Receipt['anchor']) {
      const rows = all().map(r => (r.id === id ? { ...r, anchor } : r));
      writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
    },
    /** Evidence this ledger holds for one provider, as gradeable skills. */
    skillsFor(providerId: string): Skill[] {
      return all().filter(r => r.providerId === providerId && r.outcome === 'completed').map(r => ({
        text: r.task,
        grade: r.anchor ? 'proven' : 'probed',
        ref: r.anchor ? `hcs:${r.anchor.topicId}#${r.anchor.sequence}` : `receipt:${r.id}`,
      }));
    },
  };
}

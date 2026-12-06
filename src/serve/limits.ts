// In-memory limits for public mode: requests per visitor or overall in a time window, and how many run at once.
import { HttpError, publicUrl } from './guard.ts';

type Rule = { what: string; max: number; windowMs: number; perVisitor: boolean; atOnce?: number };

const RULES: Record<string, Rule> = {
  search: { what: 'searches', max: 6, windowMs: 60_000, perVisitor: true, atOnce: 2 },
  quote: { what: 'quotes', max: 20, windowMs: 60_000, perVisitor: true },
  dryRun: { what: 'dry runs', max: 6, windowMs: 3_600_000, perVisitor: false, atOnce: 1 },
  operator: { what: 'wrong operator passwords', max: 10, windowMs: 600_000, perVisitor: true },
};

const hits = new Map<string, number[]>();
const running = new Map<string, number>();

function sweep(now: number) {
  if (hits.size < 5000) return;
  for (const [k, times] of hits) if (times.every(t => now - t > 3_600_000)) hits.delete(k);
}

export function take(kind: keyof typeof RULES, who: string): () => void {
  if (!publicUrl()) return () => {};
  const rule = RULES[kind];
  const now = Date.now();
  if (rule.atOnce && (running.get(kind) ?? 0) >= rule.atOnce) throw new HttpError(429, `too many ${rule.what} running right now; try again in 15 s`);
  const key = rule.perVisitor ? `${kind}:${who}` : kind;
  const times = (hits.get(key) ?? []).filter(t => now - t < rule.windowMs);
  if (times.length >= rule.max) {
    hits.set(key, times);
    throw new HttpError(429, `too many ${rule.what}; try again in ${Math.ceil((times[0] + rule.windowMs - now) / 1000)} s`);
  }
  sweep(now);
  hits.set(key, [...times, now]);
  if (!rule.atOnce) return () => {};
  running.set(kind, (running.get(kind) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    running.set(kind, (running.get(kind) ?? 1) - 1);
  };
}

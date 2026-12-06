// Search for the console: the same pipeline as `myana search`, reporting each source as it answers.
import { defaultEmbedder } from '../../core/model.ts';
import { parseBudget, parseRequest } from '../../core/request.ts';
import type { Scored, Source } from '../../core/types.ts';
import { search } from '../../pipeline.ts';
import { allSources, pickSources } from '../../sources/index.ts';
import type { Send } from './stream.ts';

const embedder = defaultEmbedder();
const seen = new Map<string, { scored: Scored; task: string }>();
const PROBE = 8;

export function lookup(id: string) {
  const hit = seen.get(id);
  if (!hit) throw new Error(`unknown agent id "${id}"; search again and pick a result`);
  return hit;
}

let sourceCache: { at: number; list: object[] } | undefined;

export function sourcesList() {
  if (sourceCache && Date.now() - sourceCache.at < 60_000) return sourceCache.list;
  const list = allSources().map(s => ({ id: s.id, label: s.label, ready: s.ready?.() ?? true, status: s.status?.() ?? '' }));
  sourceCache = { at: Date.now(), list };
  return list;
}

export async function runSearch(body: { task?: string; budget?: string; sources?: string[] }, send: Send) {
  const text = String(body.task ?? '').trim();
  if (!text) throw new Error('say what you need an agent to do');
  const req = parseRequest(text, { budget: body.budget?.trim() ? parseBudget(body.budget).budget : undefined });
  const chosen = pickSources(body.sources?.length ? body.sources.join(',') : undefined);
  send({ type: 'start', task: req.task, budget: req.budget, protocols: req.protocols, sources: chosen.map(s => ({ id: s.id, label: s.label })) });
  let left = chosen.length;
  const watched: Source[] = chosen.map(s => ({
    ...s,
    async search(q: string, n: number) {
      const t0 = performance.now();
      const ms = () => Math.round(performance.now() - t0);
      try {
        const offers = await s.search(q, n);
        send({ type: 'source', id: s.id, found: offers.length, ms: ms() });
        return offers;
      } catch (e) {
        send({ type: 'source', id: s.id, error: (e as Error).message, ms: ms() });
        throw e;
      } finally {
        if (--left === 0) send({ type: 'probing', probe: PROBE });
      }
    },
  }));
  const res = await search(req, { sources: watched, limit: 20, probe: PROBE, embedder });
  for (const r of res.ranked) seen.set(r.offer.id, { scored: r, task: req.task });
  send({
    type: 'result', task: req.task, budget: req.budget,
    eligible: res.ranked.length, probed: res.probed,
    rejected: res.rejected.length, rejectedTop: res.rejected.slice(0, 5).map(r => ({ name: r.offer.name, why: r.why })),
    ranked: res.ranked.slice(0, 10),
  });
}

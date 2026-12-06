// Discover -> probe -> add ledger evidence -> rank. The CLI and any future UI call this.
import { rank } from './core/rank.ts';
import { defaultEmbedder } from './core/model.ts';
import { ledger } from './core/receipts.ts';
import type { Offer, Ranking, Request, Source } from './core/types.ts';
import { probeOffer } from './probe/index.ts';

import type { Embedder } from './core/embed.ts';

export type SearchOptions = { sources: Source[]; limit: number; probe: number; embedder?: Embedder };
export type SourceReport = { id: string; label: string; found: number; ms: number; error?: string };
export type SearchResult = Ranking & { reports: SourceReport[]; probed: number };

export async function search(req: Request, opts: SearchOptions): Promise<SearchResult> {
  const embedder = opts.embedder ?? defaultEmbedder();
  const reports: SourceReport[] = [];
  const found = await Promise.all(opts.sources.map(async s => {
    const t0 = performance.now();
    try {
      const offers = await s.search(req.task, opts.limit);
      reports.push({ id: s.id, label: s.label, found: offers.length, ms: Math.round(performance.now() - t0) });
      return offers;
    } catch (e) {
      reports.push({ id: s.id, label: s.label, found: 0, ms: Math.round(performance.now() - t0), error: (e as Error).message });
      return [];
    }
  }));
  const offers = dedupe(found.flat());

  // Evidence we already hold from earlier work.
  const book = ledger();
  for (const o of offers) o.skills.push(...book.skillsFor(o.id));

  // Probe the most promising candidates only: rank once on claims, then check the leaders.
  let probed = 0;
  if (opts.probe > 0) {
    const first = await rank(offers, { ...req, requireLive: false }, embedder);
    const leaders = first.ranked.map(r => r.offer).filter(o => o.endpoints.mcp || o.endpoints.a2a).slice(0, opts.probe);
    await Promise.all(leaders.map(probeOffer));
    probed = leaders.length;
  }
  return { ...(await rank(offers, req, embedder)), reports, probed };
}

function dedupe(offers: Offer[]): Offer[] {
  const byKey = new Map<string, Offer>();
  for (const o of offers) {
    const key = o.endpoints.mcp ?? o.endpoints.a2a ?? o.id;
    const kept = byKey.get(key);
    if (!kept) byKey.set(key, o);
    // The same agent seen through its ENS name: keep the identity check on the copy that stays.
    else if (!kept.identityCheck && o.identityCheck) kept.identityCheck = o.identityCheck;
  }
  return [...byKey.values()];
}

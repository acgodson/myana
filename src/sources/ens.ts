// ENS names on Sepolia. ENS has no search, so this works from a catalogue of names
// (src/ens/catalogue.ts) and resolves every record live at search time.
// An ENS name is identity, not proof of skill: its records are claims, and the
// ENSIP-25 two-way check is shown to the user but never changes a score.
import { keywords } from '../core/keywords.ts';
import type { Offer, Source } from '../core/types.ts';
import { loadCatalogue, type Entry } from '../ens/catalogue.ts';
import { BASE_KEYS, registrationKey, toOffer } from '../ens/records.ts';
import { mapLimit, resolveName } from '../ens/resolve.ts';

const CONCURRENCY = 8;

/** Resolve every catalogue name; names without agent records are dropped. */
export async function resolveCatalogue(entries: Entry[]): Promise<Offer[]> {
  const offers = await mapLimit(entries, CONCURRENCY, async e => {
    const keys = [...BASE_KEYS, ...e.origins.map(o => registrationKey(o.chainId, o.agentId))];
    const r = await resolveName(e.name, keys);
    return r ? toOffer(r, e.origins) : null;
  });
  return offers.filter(o => o !== null);
}

/** Offers that mention any task keyword, reachable ones first. Never returns non-matches. */
export function pick(offers: Offer[], task: string, limit: number): Offer[] {
  const words = keywords(task, 4);
  const hits = offers
    .map(o => ({ o, n: words.filter(w => `${o.name} ${o.description}`.toLowerCase().includes(w)).length, reach: o.endpoints.mcp || o.endpoints.a2a ? 1 : 0 }))
    .filter(h => h.n > 0);
  hits.sort((x, y) => y.reach - x.reach || y.n - x.n);
  return hits.slice(0, limit).map(h => h.o);
}

export const ens: Source = {
  id: 'ens',
  label: 'ENS names on Sepolia (catalogue)',
  ready: () => loadCatalogue().entries.length > 0,
  status() {
    const c = loadCatalogue();
    const reg = Object.entries(c.fromRegistry).map(([id, n]) => `${n} from ${id}`).join(', ');
    return `${c.entries.length} names: ${c.fromFile} from the catalogue file${reg ? ', ' + reg : ''}`;
  },
  async search(task, limit) {
    return pick(await resolveCatalogue(loadCatalogue().entries), task, limit);
  },
};

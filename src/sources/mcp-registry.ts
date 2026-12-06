// The official MCP Registry. Only servers with a public remote URL are kept,
// because those are the ones Myana can actually reach and check.
import { keywords } from '../core/keywords.ts';
import type { Offer, Source } from '../core/types.ts';

const BASE = process.env.MYANA_MCP_REGISTRY_URL ?? 'https://registry.modelcontextprotocol.io/v0';
const META = 'io.modelcontextprotocol.registry/official';

function toOffer(entry: any): Offer | null {
  const s = entry?.server;
  if (!s?.name || entry._meta?.[META]?.status === 'deprecated') return null;
  // A remote that demands a header (usually a key) cannot be called without an account.
  const remote = (s.remotes ?? []).find((r: any) => r.url?.startsWith('https://') && !(r.headers ?? []).some((h: any) => h.isRequired));
  if (!remote) return null;
  const description = String(s.description ?? '').trim();
  return {
    id: `mcp:${s.name}`,
    source: 'mcp-registry',
    name: s.title ?? s.name,
    description,
    identity: s.name,
    protocols: ['mcp'],
    endpoints: { mcp: remote.url },
    skills: description ? [{ text: `${s.title ?? s.name}: ${description}`, grade: 'claimed' }] : [],
    url: s.websiteUrl ?? s.repository?.url,
    fetchedAt: new Date().toISOString(),
  };
}

async function query(word: string, limit: number): Promise<any[]> {
  const url = `${BASE}/servers?search=${encodeURIComponent(word)}&version=latest&limit=${limit}`;
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json() as any;
  if (!Array.isArray(body?.servers)) throw new Error('unexpected response');
  return body.servers;
}

export const mcpRegistry: Source = {
  id: 'mcp',
  label: 'Official MCP Registry',
  async search(task, limit) {
    // The registry matches a single word against server names, so ask per key word.
    const batches = await Promise.allSettled(keywords(task, 4).map(w => query(w, limit)));
    const ok = batches.filter(b => b.status === 'fulfilled') as PromiseFulfilledResult<any[]>[];
    if (!ok.length) throw (batches[0] as PromiseRejectedResult)?.reason ?? new Error('nothing to search for');
    const seen = new Map<string, Offer>();
    for (const b of ok) for (const e of b.value) { const o = toOffer(e); if (o && !seen.has(o.id)) seen.set(o.id, o); }
    return [...seen.values()];
  },
};

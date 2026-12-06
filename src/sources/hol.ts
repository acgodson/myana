// Hashgraph Online Registry Broker: a public index over many agent registries
// (ERC-8004, Virtuals ACP, MCP directories, A2A, HCS-10 and more).
// Search is open; no key needed.
import { keywords } from '../core/keywords.ts';
import type { Offer, Protocol, Skill, Source } from '../core/types.ts';

const BASE = process.env.MYANA_HOL_URL ?? 'https://hol.org/registry/api/v1';
// Protocols Myana can reach, or whose registry publishes a third-party track record.
const KEEP: Record<string, Protocol> = { mcp: 'mcp', a2a: 'a2a', 'hcs-10': 'hcs-10', x402: 'x402', acp: 'acp', 'acp-virtuals': 'acp' };
const USDC = new Set(['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', '0x036cbd53842c5426634e7929541ec2318f3dcf7e']); // Base, Base Sepolia
const isPage = (u?: string) => !u || !u.startsWith('http') || /pulsemcp\.com|github\.com/.test(u);

function toOffer(h: any): Offer | null {
  if (!h?.uaid || !h.name) return null;
  const meta = h.metadata ?? {};
  const raw: string[] = [...(h.protocols ?? []), meta.protocol].filter(Boolean);
  const protocols = [...new Set(raw.map(p => KEEP[p]).filter(Boolean))];
  if (!protocols.length) return null;
  const primary: string | undefined = h.endpoints?.primary;
  const endpoints: Offer['endpoints'] = {};
  if (protocols.includes('mcp')) {
    // Directory listings often point at a web page, not a server. Only keep real remotes.
    const remote = [meta.remotes?.[0]?.url, h.profile?.mcpServer?.connectionInfo?.url, meta.connectionUrl, primary].find(u => !isPage(u));
    if (remote) endpoints.mcp = remote;
  }
  if (protocols.includes('a2a') && !isPage(primary)) endpoints.a2a = primary;
  if (protocols.includes('x402') && primary) endpoints.x402 = primary;

  let price: Offer['price'];
  if (meta.maxAmountRequired && USDC.has(String(meta.asset).toLowerCase()))
    price = { amount: Number(meta.maxAmountRequired) / 1e6, currency: 'USDC', unit: 'call' };

  const description = String(h.description ?? h.profile?.bio ?? '').trim();
  const skills: Skill[] = [];
  if (description) skills.push({ text: `${h.name}: ${description}`, grade: 'claimed' });
  for (const label of meta.capabilityLabels ?? []) skills.push({ text: String(label), grade: 'claimed' });

  // Third-party track record, where the underlying registry publishes one.
  const t = h.trustScores ?? {};
  const success = t['acp.jobs.successRate'], rating = t['acp.reviews.rating'];
  if (description && typeof success === 'number' && success >= 60)
    skills.push({ text: description, grade: 'attested', ref: `job success ${Math.round(success)}%${typeof rating === 'number' && rating > 0 ? `, reviews ${Math.round(rating)}%` : ''} on ${h.registry}` });

  const native = /nativeId=([^;]+)/.exec(meta.uaidFull ?? '')?.[1];
  return {
    id: `hol:${h.uaid.replace(/^uaid:aid:/, '')}`,
    source: `hol/${h.registry}`,
    name: h.name,
    description,
    identity: meta.uaidFull ?? h.uaid,
    network: meta.chainName ?? meta.network ?? meta.networkKey ?? (native?.includes(':') ? native.split(':').slice(0, 2).join(':') : undefined),
    protocols,
    endpoints,
    skills,
    price,
    reportedOnline: h.availabilityStatus === 'online' || undefined,
    url: `https://hol.org/registry/agent/${encodeURIComponent(h.uaid)}`,
    fetchedAt: new Date().toISOString(),
  };
}

async function query(q: string, limit: number): Promise<any[]> {
  const url = `${BASE}/search?q=${encodeURIComponent(q)}&limit=${limit}&includeAggregations=false`;
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json() as any;
  if (!Array.isArray(body?.hits)) throw new Error('unexpected response');
  return body.hits;
}

export const hol: Source = {
  id: 'hol',
  label: 'Hashgraph Online registry',
  async search(task, limit) {
    // The index matches keywords: ask for the key words together, then each alone, and merge.
    const words = keywords(task, 3);
    const queries = [...new Set([words.join(' '), ...words])].filter(Boolean);
    const batches = await Promise.allSettled(queries.map(q => query(q, limit)));
    const ok = batches.filter(b => b.status === 'fulfilled') as PromiseFulfilledResult<any[]>[];
    if (!ok.length) throw (batches[0] as PromiseRejectedResult)?.reason ?? new Error('nothing to search for');
    const seen = new Map<string, Offer>();
    for (const b of ok) for (const h of b.value) { const o = toOffer(h); if (o && !seen.has(o.id)) seen.set(o.id, o); }
    return [...seen.values()];
  },
};

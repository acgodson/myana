// ERC-8004 ("Trustless Agents") registries, read straight from the chain.
// The chain has no search, so `myana index <source>` crawls every agent once into
// a local file and search works from that file. Every offer comes from chain data.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createPublicClient, http, parseAbi } from 'viem';
import { keywords } from '../core/keywords.ts';
import type { Offer, Protocol, Skill, Source } from '../core/types.ts';

// Same addresses on every chain the registry is deployed to.
const IDENTITY = '0x8004A818BFB912233c491871b3d84c89A494BD9e';
const REPUTATION = '0x8004B663056A597Dffe9eCcC1965A193B7388713';
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const BATCH = 100;          // very large multicalls silently return nothing
const FETCH_CONCURRENCY = 16;
const FETCH_TIMEOUT = 6000;
const ATTEST_MIN_INDEPENDENT = 3;  // independent feedback givers needed before reputation counts as attested
const MIN_GIVER_NONCE = 5;         // a giver must have sent this many transactions of its own, so fresh wallets do not count
const MAX_GIVERS_CHECKED = 40;     // per agent, to keep index builds bounded
const NONCE_CONCURRENCY = 8;       // Hedera's public relay rate-limits harder than this

const identityAbi = parseAbi([
  'function ownerOf(uint256) view returns (address)',
  'function tokenURI(uint256) view returns (string)',
]);
const reputationAbi = parseAbi([
  'function getClients(uint256) view returns (address[])',
  'function getSummary(uint256 agentId, address[] clientAddresses, string tag1, string tag2) view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)',
]);

export type Chain = { id: string; chainId: number; network: string; rpc: string; slug: string };

export const CHAINS: Record<string, Chain> = {
  'erc8004-sepolia': { id: 'erc8004-sepolia', chainId: 11155111, network: 'Ethereum Sepolia', rpc: 'https://ethereum-sepolia-rpc.publicnode.com', slug: 'sepolia' },
  'erc8004-base': { id: 'erc8004-base', chainId: 84532, network: 'Base Sepolia', rpc: 'https://sepolia.base.org', slug: 'base-sepolia' },
  'erc8004-hedera': { id: 'erc8004-hedera', chainId: 296, network: 'Hedera Testnet', rpc: 'https://testnet.hashio.io/api', slug: 'hedera-testnet' },
};

/** What the index keeps per agent: just enough to search and build an Offer. */
export type IndexedAgent = {
  agentId: number;
  owner: string;
  name: string;
  description: string;
  active?: boolean;
  services: { name: string; endpoint: string }[];
  skills: { name: string; description: string }[];
  clients: number;
  independentClients?: number;  // missing in indexes built before it existed: counts as 0
  feedback: number;
  average?: number;
  fetchedAt: string;
};
export type Index = { chainId: number; registry: string; builtAt: string; total: number; agents: IndexedAgent[] };

// ---------- pure parts (tested offline) ----------

/** Decode a data: URI holding JSON. Tolerates the real-world mistakes; null if it does not parse. */
export function parseDataUri(uri: string): any {
  const comma = uri.indexOf(',');
  if (!uri.startsWith('data:') || comma < 0) return null;
  const meta = uri.slice(5, comma), body = uri.slice(comma + 1);
  const tries: (() => string)[] = [];
  if (meta.includes('base64')) tries.push(() => Buffer.from(body, 'base64').toString('utf8'));
  // Some say ;base64 but hold raw JSON, some are percent-encoded.
  tries.push(() => decodeURIComponent(body), () => body);
  for (const t of tries) {
    try { const j = JSON.parse(t()); if (j && typeof j === 'object') return j; } catch {}
  }
  return null;
}

const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '');

/** Registration JSON -> the fields Myana keeps. Null when there is no name or no description. */
export function parseRegistration(json: any): Pick<IndexedAgent, 'name' | 'description' | 'active' | 'services' | 'skills'> | null {
  if (!json || typeof json !== 'object') return null;
  const name = str(json.name), description = str(json.description);
  if (!name || !description) return null;
  // Older registrations call the list `endpoints`.
  const list = Array.isArray(json.services) ? json.services : Array.isArray(json.endpoints) ? json.endpoints : [];
  const services = list
    .map((s: any) => ({ name: str(s?.name ?? s?.type), endpoint: str(s?.endpoint ?? s?.url) }))
    .filter((s: { name: string; endpoint: string }) => s.name && s.endpoint);
  const skills = (Array.isArray(json.skills) ? json.skills : [])
    .map((s: any) => (typeof s === 'string' ? { name: s.trim(), description: '' } : { name: str(s?.name), description: str(s?.description) }))
    .filter((s: { name: string }) => s.name);
  return { name, description, active: typeof json.active === 'boolean' ? json.active : undefined, services, skills };
}

/** A public http(s) URL, or undefined. Localhost and LAN names cannot be reached by anyone else. */
export function publicUrl(u: string): string | undefined {
  let url: URL;
  try { url = new URL(u); } catch { return undefined; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  const h = url.hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0' || h === '[::1]' || h.endsWith('.local')) return undefined;
  return u;
}

const SERVICE: Record<string, Protocol> = { mcp: 'mcp', a2a: 'a2a', x402: 'x402' };

/** The reachable MCP/A2A/x402 endpoints an agent declares. */
export function endpointsOf(a: Pick<IndexedAgent, 'services'>): Offer['endpoints'] {
  const out: Offer['endpoints'] = {};
  for (const s of a.services) {
    const p = SERVICE[s.name.toLowerCase()];
    const url = p && publicUrl(s.endpoint);
    if (url && !out[p]) out[p] = url;
  }
  return out;
}

/** Feedback givers that look like separate parties: not the owner, and with an account history of their own.
 *  `nonces` maps lowercased address to transaction count; a missing entry (failed lookup) does not count. */
export function countIndependent(owner: string, clients: string[], nonces: Map<string, number>): number {
  const own = owner.toLowerCase();
  return clients.filter(c => c.toLowerCase() !== own && (nonces.get(c.toLowerCase()) ?? 0) >= MIN_GIVER_NONCE).length;
}

export function toOffer(chain: Chain, a: IndexedAgent): Offer {
  const endpoints = endpointsOf(a);
  const skills: Skill[] = [{ text: `${a.name}: ${a.description}`, grade: 'claimed' }];
  for (const s of a.skills) skills.push({ text: s.description ? `${s.name}: ${s.description}` : s.name, grade: 'claimed' });
  // Fresh wallets are free, so only givers that look independent count as a third-party vouch.
  const independent = a.independentClients ?? 0;
  if (independent >= ATTEST_MIN_INDEPENDENT)
    skills.push({ text: a.description, grade: 'attested', ref: `${independent} independent of ${a.clients} feedback givers on the ERC-8004 reputation registry` });
  return {
    id: `erc8004:${chain.chainId}:${a.agentId}`,
    source: chain.id,
    name: a.name,
    description: a.description,
    identity: `eip155:${chain.chainId}:${IDENTITY}:${a.agentId}`,
    network: chain.network,
    protocols: Object.keys(endpoints) as Protocol[],
    endpoints,
    skills,
    url: `https://8004scan.io/agents/${chain.slug}/${a.agentId}`,
    fetchedAt: a.fetchedAt,
  };
}

/** Index entries that mention any task keyword, best first. Never returns non-matches. */
export function pick(agents: IndexedAgent[], task: string, limit: number): IndexedAgent[] {
  const words = keywords(task, 4);
  const seen = new Set<string>();
  const hits: { a: IndexedAgent; n: number; reach: number }[] = [];
  for (const a of agents) {
    if (a.active === false) continue;
    const text = [a.name, a.description, ...a.skills.flatMap(s => [s.name, s.description])].join(' ').toLowerCase();
    const n = words.filter(w => text.includes(w)).length;
    if (!n) continue;
    // Spam owners register the same agent many times; one copy is enough.
    const key = `${a.name}\n${a.description}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const e = endpointsOf(a);
    hits.push({ a, n, reach: e.mcp || e.a2a ? 1 : 0 });
  }
  hits.sort((x, y) => y.reach - x.reach || y.n - x.n || y.a.clients - x.a.clients);
  return hits.slice(0, limit).map(h => h.a);
}

// ---------- index file ----------

const home = () => process.env.MYANA_HOME ?? path.join(process.cwd(), '.myana');
export const indexFile = (chain: Chain) => path.join(home(), 'index', `erc8004-${chain.chainId}.json`);

function loadIndex(chain: Chain): Index | null {
  const file = indexFile(chain);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

// ---------- crawling the chain ----------

export type Progress = { phase: 'agents' | 'registrations' | 'reputation' | 'givers'; done: number; total: number };

async function mapLimit<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

async function fetchJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return JSON.parse(await res.text());
}

/** Load a registration file from any agentURI scheme seen on chain. Null if it cannot be read. */
async function loadRegistration(uri: string): Promise<any> {
  try {
    if (uri.startsWith('data:')) return parseDataUri(uri);
    if (uri.startsWith('ipfs://')) {
      const cid = uri.slice(7).replace(/^ipfs\//, '');
      // ipfs.io rate-limits hard; these two gateways answer.
      try { return await fetchJson(`https://ipfs.filebase.io/ipfs/${cid}`); } catch { return await fetchJson(`https://gateway.pinata.cloud/ipfs/${cid}`); }
    }
    if (publicUrl(uri)) return await fetchJson(uri);
  } catch {}
  return null;
}

export async function buildIndex(chain: Chain, opts: { onProgress?: (p: Progress) => void; max?: number } = {}): Promise<Index> {
  const client = createPublicClient({ transport: http(chain.rpc, { timeout: 30000, retryCount: 3 }) });
  const multicall = (contracts: any[]) =>
    client.multicall({ contracts, allowFailure: true, multicallAddress: MULTICALL3, batchSize: 0 }) as Promise<{ status: string; result?: any }[]>;
  const report = opts.onProgress ?? (() => {});

  // No totalSupply: ids run 0..n-1 and are never burned, so find n by doubling and bisecting.
  const exists = (id: bigint) => client.readContract({ address: IDENTITY, abi: identityAbi, functionName: 'ownerOf', args: [id] }).then(() => true, () => false);
  let total = 0;
  if (await exists(0n)) {
    let lo = 0n, hi = 1n;
    while (await exists(hi)) { lo = hi; hi *= 2n; }
    while (lo + 1n < hi) { const mid = (lo + hi) / 2n; if (await exists(mid)) lo = mid; else hi = mid; }
    total = Number(lo) + 1;
  }
  const count = opts.max ? Math.min(opts.max, total) : total;
  const ids = Array.from({ length: count }, (_, i) => BigInt(i));

  // Owners and agentURIs, 100 at a time.
  const raw: { id: bigint; owner: string; uri: string }[] = [];
  let done = 0;
  await mapLimit(chunks(ids, BATCH), 4, async part => {
    const res = await multicall(part.flatMap(id => [
      { address: IDENTITY, abi: identityAbi, functionName: 'ownerOf', args: [id] },
      { address: IDENTITY, abi: identityAbi, functionName: 'tokenURI', args: [id] },
    ]));
    part.forEach((id, k) => raw.push({ id, owner: String(res[2 * k]?.result ?? ''), uri: String(res[2 * k + 1]?.result ?? '') }));
    report({ phase: 'agents', done: (done += part.length), total: count });
  });
  raw.sort((a, b) => Number(a.id - b.id));

  // Registration files. One bad agent never stops the crawl.
  done = 0;
  const parsed = await mapLimit(raw, FETCH_CONCURRENCY, async r => {
    const reg = r.uri ? parseRegistration(await loadRegistration(r.uri)) : null;
    report({ phase: 'registrations', done: ++done, total: raw.length });
    return reg && { ...r, ...reg };
  });
  const kept = parsed.filter(p => p !== null);

  // Reputation: who gave feedback, then the summary over all of them.
  const agents: IndexedAgent[] = [];
  const giversOf = new Map<number, string[]>();
  done = 0;
  await mapLimit(chunks(kept, BATCH), 4, async part => {
    const cl = await multicall(part.map(p => ({ address: REPUTATION, abi: reputationAbi, functionName: 'getClients', args: [p.id] })));
    const clients: string[][] = cl.map(c => (Array.isArray(c.result) ? c.result : []));
    const withClients = part.map((p, k) => ({ p, c: clients[k] })).filter(x => x.c.length);
    const sums = withClients.length ? await multicall(withClients.map(x => ({ address: REPUTATION, abi: reputationAbi, functionName: 'getSummary', args: [x.p.id, x.c, '', ''] }))) : [];
    const summary = new Map(withClients.map((x, k) => [x.p.id, sums[k]?.result as [bigint, bigint, number] | undefined]));
    const now = new Date().toISOString();
    part.forEach((p, k) => {
      const s = summary.get(p.id);
      if (clients[k].length) giversOf.set(Number(p.id), clients[k].slice(0, MAX_GIVERS_CHECKED));
      agents.push({
        agentId: Number(p.id), owner: p.owner, name: p.name, description: p.description, active: p.active,
        services: p.services, skills: p.skills, clients: clients[k].length,
        feedback: s ? Number(s[0]) : 0,
        average: s && s[0] > 0n ? Number(s[1]) / 10 ** Number(s[2]) : undefined,
        fetchedAt: now,
      });
    });
    report({ phase: 'reputation', done: (done += part.length), total: kept.length });
  });
  agents.sort((a, b) => a.agentId - b.agentId);

  // Account history of each feedback giver. The same wallets vouch for many agents, so each is looked up once.
  const addrs = [...new Set([...giversOf.values()].flat().map(c => c.toLowerCase()))];
  const nonces = new Map<string, number>();
  const nonceOf = (address: string) => client.getTransactionCount({ address: address as `0x${string}`, blockTag: 'latest' });
  done = 0;
  await mapLimit(addrs, NONCE_CONCURRENCY, async addr => {
    try { nonces.set(addr, await nonceOf(addr)); }
    catch {
      // Retry once after a pause (rate limits); a lookup that still fails just does not count.
      await new Promise(r => setTimeout(r, 1000));
      try { nonces.set(addr, await nonceOf(addr)); } catch {}
    }
    report({ phase: 'givers', done: ++done, total: addrs.length });
  });
  for (const a of agents) a.independentClients = countIndependent(a.owner, giversOf.get(a.agentId) ?? [], nonces);

  const index: Index = { chainId: chain.chainId, registry: IDENTITY, builtAt: new Date().toISOString(), total, agents };
  // Write then rename, so a search never reads a half-written file.
  const file = indexFile(chain);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file + '.tmp', JSON.stringify(index));
  renameSync(file + '.tmp', file);
  return index;
}

// ---------- the sources ----------

function source(chain: Chain): Source {
  return {
    id: chain.id,
    label: `ERC-8004 on ${chain.network}`,
    ready: () => existsSync(indexFile(chain)),
    status() {
      const ix = loadIndex(chain);
      if (!ix) return `no index yet: myana index ${chain.id}`;
      // Older indexes lack the independent giver count, so nothing there is attested until rebuilt.
      const stale = ix.agents.some(a => a.independentClients === undefined) ? `; rebuild: myana index ${chain.id}` : '';
      return `index of ${ix.agents.length} agents (of ${ix.total} on chain), built ${ix.builtAt.slice(0, 10)}${stale}`;
    },
    async search(task, limit) {
      const ix = loadIndex(chain);
      if (!ix) throw new Error(`no local index; run: myana index ${chain.id}`);
      return pick(ix.agents, task, limit).map(a => toOffer(chain, a));
    },
  };
}

export const erc8004Sources: Source[] = Object.values(CHAINS).map(source);

// Find an HBAR price through Myana itself: search, then call the leading live
// MCP agents' price tools until one answers with a usable number. Responses are
// untrusted text, so we only ever pull numbers out of them.
import { hashResult, ledger } from '../core/receipts.ts';
import type { Offer } from '../core/types.ts';
import { search } from '../pipeline.ts';
import { callMcpTool } from '../probe/mcp.ts';
import { pickSources } from '../sources/index.ts';

export const PRICE_TASK = 'current HBAR hedera price in USD';
const MAX_AGENTS = 3;
const MAX_TOOLS = 2;
const PRICE_KEY = /price.*usd|usd.*price/i;
const CHANGE_KEY = /change.*24|24.*change/i;
const PRICE_TOOL = /price|ticker|quote|market|overview/i;

export type AgentPrice = { priceUsd: number; change24h?: number };
export type Attempt = { agent: string; providerId: string; source: string; tool: string; ok: boolean; note: string; receipt: string };
export type PriceLookup = { found?: AgentPrice & { agent: string; providerId: string; source: string; tool: string }; attempts: Attempt[]; candidates: number };

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : NaN);

/** First HBAR/USD price (and 24h change) in a tool response. Only numbers are read. */
export function extractPrice(text: string): AgentPrice | undefined {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return undefined; }
  let priceUsd: number | undefined, change24h: number | undefined;
  const walk = (v: unknown) => {
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      const n = num(x);
      if (priceUsd === undefined && PRICE_KEY.test(k) && n >= 0.001 && n <= 10) priceUsd = n;
      else if (change24h === undefined && CHANGE_KEY.test(k) && n >= -100 && n <= 1000) change24h = n;
      else walk(x);
    }
  };
  walk(doc);
  return priceUsd === undefined ? undefined : { priceUsd, change24h };
}

// Tools we can call blind: they look price-related and need no arguments.
function priceTools(o: Offer) {
  return (o.tools ?? []).filter(t => {
    const required = (t.inputSchema as { required?: unknown[] } | undefined)?.required ?? [];
    return required.length === 0 && PRICE_TOOL.test(`${t.name} ${t.description ?? ''}`);
  }).slice(0, MAX_TOOLS);
}

export async function findPriceAgent(): Promise<PriceLookup> {
  const res = await search({ task: PRICE_TASK }, { sources: pickSources(), limit: 20, probe: 8 });
  const candidates = res.ranked.map(r => r.offer).filter(o => o.endpoints.mcp && o.live && priceTools(o).length);
  const attempts: Attempt[] = [];
  const book = ledger();
  for (const o of candidates.slice(0, MAX_AGENTS)) {
    for (const t of priceTools(o)) {
      const t0 = performance.now();
      const base = { agent: o.name, providerId: o.id, source: o.source, tool: t.name };
      try {
        const result = await callMcpTool(o.endpoints.mcp!, t.name, {});
        const texts = (result.content ?? []).map(c => c.text ?? '');
        if (result.structuredContent) texts.push(JSON.stringify(result.structuredContent));
        const got = result.isError ? undefined : texts.map(extractPrice).find(Boolean);
        // The receipt counts as completed only when the agent did the task: gave a price.
        const receipt = book.add({ providerId: o.id, task: PRICE_TASK, action: `mcp:${t.name}`, outcome: got ? 'completed' : 'failed', resultHash: hashResult(result), ms: Math.round(performance.now() - t0) });
        attempts.push({ ...base, ok: !!got, note: got ? `$${got.priceUsd}` : result.isError ? 'tool returned an error' : 'no HBAR/USD price in the response', receipt: receipt.id });
        if (got) return { found: { ...got, ...base }, attempts, candidates: candidates.length };
      } catch (e) {
        const receipt = book.add({ providerId: o.id, task: PRICE_TASK, action: `mcp:${t.name}`, outcome: 'failed', ms: Math.round(performance.now() - t0) });
        attempts.push({ ...base, ok: false, note: (e as Error).message, receipt: receipt.id });
      }
    }
  }
  return { attempts, candidates: candidates.length };
}

// A token risk check bought through Myana: search, quote, pay, call. The reply is untrusted: only a verdict word and short reasons are kept.
import type { Offer } from '../core/types.ts';
import { payQuote } from '../pay/agent.ts';
import { quote } from '../pay/quote.ts';
import { settle, type Paid } from '../pay/settle.ts';
import type { ProviderPaid } from '../pay/x402.ts';
import type { McpResult } from '../probe/mcp.ts';
import { search } from '../pipeline.ts';
import { pickSources } from '../sources/index.ts';

export const RISK_TASK = 'risk check of a Hedera testnet token: what can the issuer do to a holder';
const SOURCES = 'ens,erc8004-sepolia';
const UNSAFE = /^(refuse|refused|unsafe|danger|dangerous|avoid|block|blocked|reject|rejected|high|critical)$/i;

export type RiskFinding = { verdict?: string; reasons: string[]; unsafe: boolean };
export type Risk = RiskFinding & { agent: string; providerId: string; tool: string; token: string; receipt?: string; paid?: Paid; provider?: ProviderPaid };
export type RiskCheck = { found?: Risk; agent?: string; tool?: string; quote?: { amountHbar: number; providerHbar: number; myanaFeeHbar: number }; note?: string };

const clean = (s: string, n: number) => s.replace(/[^\w\s.,;:'()%/-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

function tokenTool(o: Offer) {
  return (o.tools ?? []).find(t => 'token' in ((t.inputSchema as { properties?: object } | undefined)?.properties ?? {}));
}

export function readRisk(result: McpResult): RiskFinding | undefined {
  if (result.isError) return undefined;
  const docs: unknown[] = result.structuredContent ? [result.structuredContent] : [];
  for (const c of result.content ?? []) { try { docs.push(JSON.parse(c.text ?? '')); } catch { continue; } }
  for (const d of docs) {
    if (!d || typeof d !== 'object') continue;
    const x = d as Record<string, unknown>;
    const word = [x.verdict, x.risk, x.level, x.status].find(v => typeof v === 'string' && /^[a-z_-]{2,20}$/i.test(v)) as string | undefined;
    if (!word && typeof x.safe !== 'boolean') continue;
    const reasons = (Array.isArray(x.reasons) ? x.reasons : []).filter(r => typeof r === 'string').slice(0, 4).map(r => clean(r, 120));
    return { verdict: word?.toLowerCase(), reasons, unsafe: (word !== undefined && UNSAFE.test(word)) || x.safe === false };
  }
  return undefined;
}

export async function riskCheck(token: string, paid: boolean): Promise<RiskCheck> {
  const res = await search({ task: RISK_TASK }, { sources: pickSources(SOURCES), limit: 20, probe: 8 });
  const o = res.ranked.map(r => r.offer).find(o => o.endpoints.mcp && o.live && tokenTool(o));
  if (!o) return { note: `no live agent with a tool that takes a token was found for "${RISK_TASK}"` };
  const tool = tokenTool(o)!.name, args = { token };
  const base = { agent: o.name, tool };
  try {
    const q = await quote(o, tool, args);
    const priced = { ...base, quote: { amountHbar: q.amountHbar, ...q.breakdown } };
    if (!paid) return { ...priced, note: `would pay Myana ${q.amountHbar} HBAR (provider ${q.breakdown.providerHbar} + fee ${q.breakdown.myanaFeeHbar}) on a real run` };
    const tx = await payQuote(q);
    const out = await settle(q.quoteId, tx, { offer: o, tool, args, task: RISK_TASK });
    const finding = readRisk(out.result);
    const found = { ...base, providerId: o.id, token, receipt: out.receipt.id, paid: out.paid, provider: out.provider };
    if (!finding) return { ...priced, found: { ...found, reasons: [], unsafe: false }, note: 'the reply had no readable verdict' };
    return { ...priced, found: { ...found, ...finding } };
  } catch (e) {
    return { ...base, note: `risk check failed: ${(e as Error).message.split('\n')[0].slice(0, 300)}` };
  }
}

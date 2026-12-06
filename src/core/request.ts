// Turn a plain sentence into a Request. Flags passed on the command line win.
import type { Price, Protocol, Request } from './types.ts';

const CURRENCIES = 'HBAR|USDC|USDT|USD|ETH|DAI';
const BUDGET = new RegExp(
  String.raw`(?:(?:within|under|for|max(?:imum)?|budget(?: of)?|up to|at most)\s+(?:a\s+)?)?(\$)?(\d+(?:\.\d+)?)\s*(${CURRENCIES})?\b(?:\s+budget)?`, 'i');

export function parseBudget(text: string): { budget?: Price; rest: string } {
  // Only accept a number that is clearly money: a currency code or a dollar sign.
  const re = new RegExp(BUDGET.source, 'gi');
  for (const m of text.matchAll(re)) {
    const [whole, dollar, num, cur] = m;
    if (!dollar && !cur) continue;
    const budget = { amount: Number(num), currency: (cur ?? 'USD').toUpperCase() };
    const rest = (text.slice(0, m.index) + text.slice(m.index! + whole.length)).replace(/\s{2,}/g, ' ').replace(/\s+([.,])/g, '$1').trim();
    return { budget, rest };
  }
  return { rest: text.trim() };
}

export function parseRequest(text: string, flags: Partial<Request> = {}): Request {
  const { budget, rest } = parseBudget(text);
  const protocols: Protocol[] = [];
  if (/\bmcp\b/i.test(text)) protocols.push('mcp');
  if (/\ba2a\b/i.test(text)) protocols.push('a2a');
  return {
    task: rest.replace(/[\s,.;]+$/, ''),
    budget: flags.budget ?? budget,
    protocols: flags.protocols ?? (protocols.length ? protocols : undefined),
    requireLive: flags.requireLive,
  };
}

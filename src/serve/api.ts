// JSON and event-stream API behind the web console. Keys stay in this process; POSTs need the page's token.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { TOOLS } from './tools.ts';
import { BUYER, getQuote, runPay } from '../web/server/broker.ts';
import { customerView } from '../web/server/customer.ts';
import { runDefi } from '../web/server/defi.ts';
import { decisionsView, moneyView, receiptsView, summaryView } from '../web/server/ledgers.ts';
import { lookup, runSearch, sourcesList } from '../web/server/search.ts';
import { sendJson, stream } from '../web/server/stream.ts';

export const token = randomBytes(24).toString('hex');

function sameToken(given: unknown) {
  if (typeof given !== 'string' || given.length !== token.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(token));
}

function fromPage(req: IncomingMessage) {
  const host = req.headers.host ?? '';
  const origin = req.headers.origin;
  if (origin && origin !== `http://${host}`) return false;
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return false;
  return sameToken(req.headers['x-myana-token']);
}

async function readBody(req: IncomingMessage) {
  let text = '';
  for await (const chunk of req) { text += chunk; if (text.length > 64_000) throw new Error('request too large'); }
  if (!text) return {};
  const body = JSON.parse(text);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('expected a JSON object');
  return body;
}

const mcpInfo = (base: string) => ({
  url: `${base}/mcp`, card: `${base}/.well-known/agent-card.json`,
  tools: TOOLS.map(t => ({ name: t.name, description: t.description.split(/[.:]/)[0] + '.' })),
  stdio: { command: `${process.cwd()}/bin/myana`, args: ['serve'] },
  buyer: BUYER,
});

export async function handleApi(req: IncomingMessage, res: ServerResponse, url: string, base: string) {
  const route = url.slice('/api'.length);
  try {
    if (req.method === 'GET') {
      if (route === '/summary') return sendJson(res, 200, summaryView());
      if (route === '/sources') return sendJson(res, 200, sourcesList());
      if (route.startsWith('/agent/')) return sendJson(res, 200, lookup(decodeURIComponent(route.slice('/agent/'.length))).scored);
      if (route === '/money') return sendJson(res, 200, moneyView());
      if (route === '/receipts') return sendJson(res, 200, receiptsView());
      if (route === '/decisions') return sendJson(res, 200, decisionsView());
      if (route === '/customer') return sendJson(res, 200, await customerView());
      if (route === '/mcp') return sendJson(res, 200, mcpInfo(base));
      return sendJson(res, 404, { error: 'not found' });
    }
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'use GET or POST' });
    if (!fromPage(req)) return sendJson(res, 403, { error: 'refused: this action must come from the Myana console page' });
    const body = await readBody(req);
    if (route === '/search') return stream(res, send => runSearch(body, send));
    if (route === '/quote') return sendJson(res, 200, await getQuote(body));
    if (route === '/pay') return stream(res, send => runPay(body, send));
    if (route === '/defi/run') return stream(res, send => runDefi(body, send));
    return sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    if (!res.headersSent) sendJson(res, 400, { error: (e as Error).message.split('\n')[0] });
    else res.end();
  }
}

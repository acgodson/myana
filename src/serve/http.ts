// MCP over streamable HTTP (JSON responses only), an A2A-style agent card, and the web console.
import { createServer } from 'node:http';
import { serveFile } from '../web/files.ts';
import { handleApi, token } from './api.ts';
import { HttpError, publicUrl, readText, visitor } from './guard.ts';
import { DESCRIPTION, handle, parseError } from './rpc.ts';
import { TOOLS } from './tools.ts';

export function serveHttp(port: number, host = '127.0.0.1') {
  const open = publicUrl();
  const base = open ?? `http://${host}:${port}`;
  const hosts = new Set([`${host}:${port}`, `127.0.0.1:${port}`, `localhost:${port}`]);
  const card = {
    name: 'Myana',
    description: DESCRIPTION,
    url: `${base}/mcp`,
    version: '0.1.0',
    protocols: ['mcp'],
    skills: TOOLS.map(t => ({ id: t.name, name: t.name, description: t.description })),
  };
  const server = createServer(async (req, res) => {
    const send = (status: number, body?: object) => {
      res.writeHead(status, { 'cache-control': 'no-store', ...(body ? { 'content-type': 'application/json' } : {}) });
      res.end(body ? JSON.stringify(body) : undefined);
    };
    const url = (req.url ?? '/').split('?')[0];
    if (req.method === 'GET' && url === '/healthz') return send(200, { ok: true });
    if (req.method === 'GET' && url === '/.well-known/agent-card.json') return send(200, card);
    if (url === '/mcp') {
      if (req.method !== 'POST') return send(405, { error: 'use POST' });
      let text;
      try { text = await readText(req); } catch (e) { return send((e as HttpError).status ?? 400, { error: (e as Error).message }); }
      let msg;
      try { msg = JSON.parse(text); } catch { return send(400, parseError()); }
      const reply = await handle(msg, visitor(req));
      if (!reply) return send(202);
      return send(200, reply);
    }
    if (!open && !hosts.has(req.headers.host ?? '')) return send(421, { error: 'unknown host' });
    if (url.startsWith('/api/')) return handleApi(req, res, url, base);
    if (req.method === 'GET' && serveFile(url, res, token)) return;
    send(404, { error: 'not found' });
  });
  server.listen(port, host, () => console.error(`myana: site on ${base}/, console on ${base}/app, MCP server on ${base}/mcp, card at ${base}/.well-known/agent-card.json`));
}

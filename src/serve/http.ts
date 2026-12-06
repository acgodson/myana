// MCP over streamable HTTP (JSON responses only), plus an A2A-style agent card.
import { createServer } from 'node:http';
import { DESCRIPTION, handle, parseError } from './rpc.ts';
import { TOOLS } from './tools.ts';

export function serveHttp(port: number, host = '127.0.0.1') {
  const base = `http://${host}:${port}`;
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
      res.writeHead(status, body ? { 'content-type': 'application/json' } : {});
      res.end(body ? JSON.stringify(body) : undefined);
    };
    const url = (req.url ?? '/').split('?')[0];
    if (req.method === 'GET' && url === '/.well-known/agent-card.json') return send(200, card);
    if (url !== '/mcp') return send(404, { error: 'not found' });
    if (req.method !== 'POST') return send(405, { error: 'use POST' });
    let text = '';
    for await (const chunk of req) text += chunk;
    let msg;
    try { msg = JSON.parse(text); } catch { return send(400, parseError()); }
    const reply = await handle(msg);
    if (!reply) return send(202);
    send(200, reply);
  });
  server.listen(port, host, () => console.error(`myana: MCP server on ${base}/mcp, card at ${base}/.well-known/agent-card.json`));
}

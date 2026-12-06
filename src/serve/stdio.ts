// MCP over stdio: one JSON-RPC message per line in, one per line out. Logs go to stderr.
import { createInterface } from 'node:readline';
import { handle, parseError } from './rpc.ts';

export function serveStdio() {
  console.log = console.error;
  const send = (m: object) => process.stdout.write(JSON.stringify(m) + '\n');
  createInterface({ input: process.stdin }).on('line', async line => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return send(parseError()); }
    const reply = await handle(msg);
    if (reply) send(reply);
  });
  console.error('myana: MCP server on stdio');
}

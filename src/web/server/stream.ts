// Server-Sent Events over a POST response: one JSON event per step.
import type { ServerResponse } from 'node:http';

export type Send = (event: object) => void;

const json = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

export async function stream(res: ServerResponse, run: (send: Send) => Promise<void>) {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', connection: 'keep-alive' });
  res.flushHeaders();
  let open = true;
  res.on('close', () => { open = false; });
  const send: Send = e => { if (open) res.write(`data: ${json(e)}\n\n`); };
  const beat = setInterval(() => { if (open) res.write(': keep-alive\n\n'); }, 15_000);
  try { await run(send); send({ type: 'end' }); }
  catch (e) { send({ type: 'error', message: (e as Error).message.split('\n')[0] }); }
  finally { clearInterval(beat); res.end(); }
}

export function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(json(body));
}

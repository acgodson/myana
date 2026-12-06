// Minimal MCP client over streamable HTTP: enough to prove a server is live,
// list what it exposes, and call a tool. No dependencies.

export type McpTool = { name: string; description?: string; inputSchema?: unknown };
export type McpProbe = { ok: boolean; latencyMs: number; server?: string; tools: McpTool[]; error?: string };

const PROTOCOL = '2025-06-18';

async function rpc(url: string, body: object, session: string | undefined, timeoutMs: number) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': PROTOCOL,
      ...(session ? { 'mcp-session-id': session } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const sid = res.headers.get('mcp-session-id') ?? session;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!('id' in body)) { await res.body?.cancel(); return { sid, msg: undefined }; }
  const text = await res.text();
  let msg: any;
  if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    // take the last data: line that is a JSON-RPC response for our id
    for (const line of text.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      try { const m = JSON.parse(line.slice(5)); if (m.id === (body as any).id) msg = m; } catch { /* keep-alive */ }
    }
  } else msg = JSON.parse(text);
  if (!msg) throw new Error('no JSON-RPC response');
  if (msg.error) throw new Error(msg.error.message ?? 'JSON-RPC error');
  return { sid, msg };
}

async function open(url: string, timeoutMs: number) {
  const init = await rpc(url, {
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'myana', version: '0.1.0' } },
  }, undefined, timeoutMs);
  await rpc(url, { jsonrpc: '2.0', method: 'notifications/initialized' }, init.sid, timeoutMs).catch(() => {});
  return { sid: init.sid, info: init.msg.result?.serverInfo };
}

export async function probeMcp(url: string, timeoutMs = 8000): Promise<McpProbe> {
  const t0 = performance.now();
  try {
    const { sid, info } = await open(url, timeoutMs);
    const list = await rpc(url, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, sid, timeoutMs);
    const tools: McpTool[] = (list.msg.result?.tools ?? []).map((t: any) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
    return { ok: true, latencyMs: Math.round(performance.now() - t0), server: info?.name, tools };
  } catch (e) {
    return { ok: false, latencyMs: Math.round(performance.now() - t0), tools: [], error: (e as Error).message };
  }
}

export async function callMcpTool(url: string, name: string, args: object, timeoutMs = 30000) {
  const { sid } = await open(url, timeoutMs);
  const res = await rpc(url, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } }, sid, timeoutMs);
  return res.msg.result as { content?: { type: string; text?: string }[]; isError?: boolean; structuredContent?: unknown };
}

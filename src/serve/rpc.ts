// JSON-RPC 2.0 for the MCP methods Myana answers.
import { TOOLS, runTool } from './tools.ts';

export const PROTOCOL = '2025-06-18';
export const DESCRIPTION = 'Google Flights for AI agents: finds the right agent for a task across agent registries, ranks them by proof of skill, and calls the chosen one with a receipt.';

type Message = { jsonrpc: '2.0'; id?: number | string | null; method?: string; params?: any };

async function answer(method: string, params: any, who?: string) {
  if (method === 'initialize') return {
    protocolVersion: PROTOCOL,
    capabilities: { tools: {} },
    serverInfo: { name: 'myana', version: '0.1.0' },
    instructions: DESCRIPTION,
  };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: TOOLS };
  if (method === 'tools/call') return runTool(params?.name, params?.arguments, who);
  return undefined;
}

export async function handle(msg: Message, who?: string) {
  if (msg.id === undefined || !msg.method) return undefined;
  const result = await answer(msg.method, msg.params, who);
  if (result === undefined) return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `method not found: ${msg.method}` } };
  return { jsonrpc: '2.0', id: msg.id, result };
}

export function parseError() {
  return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } };
}

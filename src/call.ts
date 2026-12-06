// Call an MCP tool on an agent and leave a receipt in the ledger, whatever happens.
import { hashResult, ledger } from './core/receipts.ts';
import type { Offer } from './core/types.ts';
import { callMcpTool } from './probe/mcp.ts';

export async function callAgent(o: Offer, tool: string, args: object, task: string, completed = (result: { isError?: boolean }) => result.isError !== true) {
  if (!o.endpoints.mcp) throw new Error(`${o.name} has no MCP endpoint; only MCP calls are supported so far`);
  const t0 = performance.now();
  const book = ledger();
  try {
    const result = await callMcpTool(o.endpoints.mcp, tool, args);
    const receipt = book.add({ providerId: o.id, task, action: `mcp:${tool}`, outcome: completed(result) ? 'completed' : 'failed', resultHash: hashResult(result), ms: Math.round(performance.now() - t0) });
    return { result, receipt };
  } catch (e) {
    const receipt = book.add({ providerId: o.id, task, action: `mcp:${tool}`, outcome: 'failed', ms: Math.round(performance.now() - t0) });
    throw Object.assign(new Error(`${(e as Error).message} (receipt ${receipt.id})`), { receipt: receipt.id });
  }
}

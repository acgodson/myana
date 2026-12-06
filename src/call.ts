// Call an MCP tool on an agent and leave a receipt in the ledger, whatever happens.
import { hashResult, ledger } from './core/receipts.ts';
import type { Offer } from './core/types.ts';
import { callPaying, type ProviderPaid } from './pay/x402.ts';
import { callMcpTool, PaymentRequired } from './probe/mcp.ts';

export async function callAgent(o: Offer, tool: string, args: object, task: string, completed = (result: { isError?: boolean }) => result.isError !== true, pay?: { maxTinybar?: bigint }) {
  if (!o.endpoints.mcp) throw new Error(`${o.name} has no MCP endpoint; only MCP calls are supported so far`);
  const t0 = performance.now();
  const book = ledger();
  try {
    const { result, provider }: { result: Awaited<ReturnType<typeof callMcpTool>>; provider?: ProviderPaid } = pay
      ? await callPaying(o, tool, args, pay.maxTinybar)
      : { result: await callMcpTool(o.endpoints.mcp, tool, args) };
    const receipt = book.add({ providerId: o.id, task, action: `mcp:${tool}`, outcome: completed(result) ? 'completed' : 'failed', resultHash: hashResult(result), ms: Math.round(performance.now() - t0) });
    return { result, receipt, provider };
  } catch (e) {
    if (e instanceof PaymentRequired) throw Object.assign(new Error(`${o.name} asks for payment (x402) for ${tool}; nothing was paid`), { asked: e });
    const receipt = book.add({ providerId: o.id, task, action: `mcp:${tool}`, outcome: 'failed', ms: Math.round(performance.now() - t0) });
    throw Object.assign(new Error(`${(e as Error).message} (receipt ${receipt.id})`), { receipt: receipt.id });
  }
}

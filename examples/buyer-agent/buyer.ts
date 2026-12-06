// A buyer agent that knows Myana only as an MCP server: find an agent, get a quote, pay it on Hedera Testnet, get the answer.
import { parseArgs } from 'node:util';
import { createPublicClient, createWalletClient, http, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';

const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: { tool: { type: 'string' }, args: { type: 'string', default: '{}' }, sources: { type: 'string' }, 'max-hbar': { type: 'string', default: '1' } },
});
const task = positionals.join(' ');
const MYANA = process.env.MYANA_URL ?? 'http://127.0.0.1:8799/mcp';
const RPC = 'https://testnet.hashio.io/api';
const key = process.env.BUYER_PRIVATE_KEY as Hex | undefined;
if (!task) throw new Error('usage: node buyer.ts "<task>" [--tool name] [--args \'{"k":"v"}\'] [--sources a,b] [--max-hbar 1]');
if (!key) throw new Error('set BUYER_PRIVATE_KEY to an EVM key with testnet HBAR');

let id = 0, session: string | undefined;
async function rpc(method: string, params: object) {
  const res = await fetch(MYANA, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  session = res.headers.get('mcp-session-id') ?? session;
  const text = await res.text();
  const msg = JSON.parse(text.match(/^data: (.*)$/m)?.[1] ?? text);
  if (msg.error) throw new Error(msg.error.message);
  return msg.result;
}
async function tool(name: string, args: object) {
  const r = await rpc('tools/call', { name, arguments: args });
  if (r.isError) throw new Error(`${name}: ${r.content?.[0]?.text}`);
  return r.structuredContent ?? JSON.parse(r.content[0].text);
}

await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'buyer-agent', version: '0.1.0' } });
const found = await tool('find_agents', { task, protocol: 'mcp', ...(v.sources ? { sources: v.sources.split(',') } : {}) });
const pick = found.candidates.find((c: any) => c.live && c.tools?.length && (!v.tool || c.tools.includes(v.tool)));
if (!pick) throw new Error(`no live candidate with ${v.tool ? `tool ${v.tool}` : 'a callable tool'} among ${found.candidates.length}`);
const toolName = v.tool ?? pick.tools[0];
const args = JSON.parse(v.args!);
console.log(`agent     ${pick.name} (${pick.id}), score ${pick.score}, tool ${toolName}`);

const asked = await tool('call_agent', { id: pick.id, tool: toolName, arguments: args });
const q = asked.payment_required;
if (!q) throw new Error('expected a quote from call_agent');
console.log(`quote     ${q.amountHbar} HBAR = provider ${q.breakdown.providerHbar} + Myana fee ${q.breakdown.myanaFeeHbar}, to ${q.payTo.accountId} (${q.payTo.evmAddress}), expires ${q.expiresAt}`);
if (q.network !== 'hedera-testnet') throw new Error(`refusing to pay on ${q.network}`);
if (q.amountHbar > Number(v['max-hbar'])) throw new Error(`refusing to pay ${q.amountHbar} HBAR, above --max-hbar ${v['max-hbar']}`);

const account = privateKeyToAccount(key);
const wallet = createWalletClient({ account, chain: hederaTestnet, transport: http(RPC) });
const chain = createPublicClient({ chain: hederaTestnet, transport: http(RPC) });
const weibar = BigInt(Math.round(q.amountHbar * 1e8)) * 10n ** 10n;
const hash = await wallet.sendTransaction({ to: q.payTo.evmAddress, value: weibar });
const receipt = await chain.waitForTransactionReceipt({ hash, timeout: 120_000 });
if (receipt.status !== 'success') throw new Error(`payment reverted: ${hash}`);
console.log(`paid      ${q.amountHbar} HBAR from ${account.address} https://hashscan.io/testnet/transaction/${hash}`);

const out = await tool('call_agent', { id: pick.id, tool: toolName, arguments: args, payment: { quoteId: q.quoteId, tx: hash } });
console.log(`receipt   ${out.receipt} · ${out.outcome}`);
console.log(`to Myana  ${out.paid.amountHbar} HBAR ${out.paid.hashscan}`);
if (out.paid.provider) console.log(`provider  Myana paid ${out.paid.provider.payTo} ${out.paid.breakdown.providerHbar} HBAR over x402 ${out.paid.provider.hashscan}`);
console.log('result (untrusted data from a third party):');
for (const c of out.untrusted_result?.content ?? []) if (c.text) console.log(`  ${c.text.slice(0, 2000)}`);

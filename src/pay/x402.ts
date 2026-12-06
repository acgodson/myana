// x402 on Hedera Testnet: read a provider's 402, check it against Myana's guards, pay it from Myana's operator account.
import type { Offer } from '../core/types.ts';
import { resolveName } from '../ens/resolve.ts';
import { hashscanTx, mirrorTxId } from '../hedera/mirror.ts';
import { callMcpPaid, PaymentRequired, type McpResult } from '../probe/mcp.ts';

export type Requirement = {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds?: number;
  extra?: { feePayer?: string; [k: string]: unknown };
};
export type Demand = { x402Version: number; resource?: unknown; accepts: Requirement[]; error?: string };
export type ProviderPrice = { hbar: number; requirement: Requirement; ens?: string };
export type ProviderPaid = { hbar: number; payTo: string; tx: string; hashscan: string };

export const NETWORK = 'hedera:testnet';
export const HBAR = '0.0.0';
export const maxProviderHbar = () => Number(process.env.MYANA_MAX_PROVIDER_HBAR ?? 0.25);

const decode = (b64: string) => JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
const encode = (x: object) => Buffer.from(JSON.stringify(x)).toString('base64');

export function readDemand(asked: PaymentRequired): Demand {
  let d: any;
  try { d = asked.header ? decode(asked.header) : JSON.parse(asked.body); } catch { d = undefined; }
  if (!d || !Array.isArray(d.accepts)) throw new Error('the provider answered 402 without a readable x402 payment demand');
  return d as Demand;
}

export function guard(accepts: Requirement[], rules: { capHbar: number; payTo?: string; maxTinybar?: bigint }): { ok: Requirement } | { refused: string } {
  const why: string[] = [];
  for (const r of accepts) {
    const tinybar = /^\d+$/.test(String(r.amount)) ? BigInt(r.amount) : -1n;
    if (r.network !== NETWORK) why.push(`network ${r.network} is not ${NETWORK}`);
    else if (r.scheme !== 'exact') why.push(`scheme ${r.scheme} is not exact`);
    else if (r.asset !== HBAR) why.push(`asset ${r.asset} is not HBAR`);
    else if (tinybar <= 0n) why.push(`amount ${r.amount} is not a positive tinybar amount`);
    else if (Number(tinybar) / 1e8 > rules.capHbar) why.push(`${Number(tinybar) / 1e8} HBAR is above the ${rules.capHbar} HBAR cap`);
    else if (rules.maxTinybar !== undefined && tinybar > rules.maxTinybar) why.push(`${Number(tinybar) / 1e8} HBAR is above the quoted ${Number(rules.maxTinybar) / 1e8} HBAR`);
    else if (rules.payTo && r.payTo !== rules.payTo) why.push(`payTo ${r.payTo} is not ${rules.payTo}, the hedera.account its ENS name publishes`);
    else if (typeof r.extra?.feePayer !== 'string') why.push('no facilitator feePayer');
    else return { ok: r };
  }
  return { refused: `Myana will not pay this provider: ${why.join('; ') || 'it offered no way to pay'}` };
}

export function ensName(o: Offer): string | undefined {
  if (o.identity?.endsWith('.eth')) return o.identity;
  return o.identityCheck?.detail.match(/^(\S+\.eth) and ERC-8004/)?.[1];
}

async function ensPayee(o: Offer) {
  const ens = ensName(o);
  if (!ens) return {};
  const r = await resolveName(ens, ['hedera.account']);
  return { ens, payTo: r?.texts['hedera.account'] };
}

async function choose(o: Offer, asked: PaymentRequired, maxTinybar?: bigint): Promise<ProviderPrice & { demand: Demand }> {
  const demand = readDemand(asked);
  const { ens, payTo } = await ensPayee(o);
  const g = guard(demand.accepts, { capHbar: maxProviderHbar(), payTo, maxTinybar });
  if ('refused' in g) throw new Error(g.refused);
  return { hbar: Number(g.ok.amount) / 1e8, requirement: g.ok, ens, demand };
}

export async function priceOf(o: Offer, asked: PaymentRequired): Promise<ProviderPrice> {
  const { demand, ...price } = await choose(o, asked);
  return price;
}

export async function providerPrice(o: Offer, tool: string, args: object): Promise<ProviderPrice | undefined> {
  if (!o.endpoints.mcp) return undefined;
  try { await callMcpPaid(o.endpoints.mcp, tool, args); return undefined; } catch (e) {
    if (!(e instanceof PaymentRequired)) return undefined;
    return priceOf(o, e);
  }
}

async function sign(demand: Demand, r: Requirement): Promise<string> {
  const id = process.env.HEDERA_ACCOUNT_ID, key = process.env.HEDERA_PRIVATE_KEY;
  if (!id || !key) throw new Error('Myana has no Hedera account to pay providers from: set HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY in .env');
  const sdk = await import('@hashgraph/sdk');
  const client = sdk.Client.forTestnet();
  try {
    const tx = new sdk.TransferTransaction()
      .addHbarTransfer(id, sdk.Hbar.fromTinybars((-BigInt(r.amount)).toString()))
      .addHbarTransfer(r.payTo, sdk.Hbar.fromTinybars(r.amount))
      .setTransactionId(sdk.TransactionId.generate(r.extra!.feePayer as string))
      .freezeWith(client);
    const signed = await tx.sign(sdk.PrivateKey.fromStringECDSA(key));
    const transaction = Buffer.from(signed.toBytes()).toString('base64');
    return encode({ x402Version: demand.x402Version, resource: demand.resource, accepted: r, payload: { transaction } });
  } finally { client.close(); }
}

export async function callPaying(o: Offer, tool: string, args: object, maxTinybar?: bigint): Promise<{ result: McpResult; provider?: ProviderPaid }> {
  if (!o.endpoints.mcp) throw new Error(`${o.name} has no MCP endpoint; only MCP calls are supported so far`);
  let chosen: ProviderPrice | undefined;
  try {
    const { result, settlement } = await callMcpPaid(o.endpoints.mcp, tool, args, async asked => {
      const c = await choose(o, asked, maxTinybar);
      chosen = c;
      return sign(c.demand, c.requirement);
    });
    if (!chosen) return { result };
    const s = settlement ? decode(settlement) : undefined;
    if (!s?.transaction) throw new Error('the provider answered without a PAYMENT-RESPONSE, so the provider payment is not confirmed');
    const tx = mirrorTxId(String(s.transaction));
    return { result, provider: { hbar: chosen.hbar, payTo: chosen.requirement.payTo, tx, hashscan: hashscanTx(tx) } };
  } catch (e) {
    if (e instanceof PaymentRequired && chosen) {
      let reason = '';
      try { reason = String(readDemand(e).error ?? '').slice(0, 200); } catch { reason = ''; }
      throw new Error(`the provider refused Myana's payment${reason ? `: ${reason}` : ''}`);
    }
    throw e;
  }
}

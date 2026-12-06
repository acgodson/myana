// Quotes for brokered calls: the provider's x402 price plus Myana's fee, paid in HBAR on Hedera Testnet to Myana's own account.
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Offer } from '../core/types.ts';
import { mirror } from '../hedera/mirror.ts';
import { providerPrice } from './x402.ts';

export type Quote = {
  quoteId: string;
  offerId: string;
  tool: string;
  amountHbar: number;
  payTo: { accountId: string; evmAddress: string };
  network: 'hedera-testnet';
  breakdown: { providerHbar: number; myanaFeeHbar: number };
  provider?: { payTo: string; tinybar: string; network: string; ens?: string };
  issuedAt: string;
  expiresAt: string;
};

const TTL_MS = 10 * 60 * 1000;
const file = () => path.join(process.env.MYANA_HOME ?? path.join(process.cwd(), '.myana'), 'quotes.jsonl');
const quotes = new Map<string, Quote>();
let treasury: Quote['payTo'] | undefined;

export const feeHbar = () => Number(process.env.MYANA_FEE_HBAR ?? 0.05);

export async function payTo(): Promise<Quote['payTo']> {
  if (treasury) return treasury;
  const accountId = process.env.HEDERA_ACCOUNT_ID;
  if (!accountId) throw new Error('Myana has no Hedera account to be paid on: set HEDERA_ACCOUNT_ID in .env');
  const a = await mirror(`/accounts/${accountId}?transactions=false`);
  treasury = { accountId, evmAddress: String(a.evm_address).toLowerCase() };
  return treasury;
}

export async function quote(offer: Offer, tool: string, args: object = {}): Promise<Quote> {
  const price = await providerPrice(offer, tool, args);
  const providerHbar = price?.hbar ?? 0;
  const myanaFeeHbar = feeHbar();
  const now = Date.now();
  const q: Quote = {
    quoteId: randomUUID(), offerId: offer.id, tool,
    amountHbar: Math.round((providerHbar + myanaFeeHbar) * 1e8) / 1e8,
    payTo: await payTo(), network: 'hedera-testnet',
    breakdown: { providerHbar, myanaFeeHbar },
    ...(price ? { provider: { payTo: price.requirement.payTo, tinybar: price.requirement.amount, network: price.requirement.network, ens: price.ens } } : {}),
    issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + TTL_MS).toISOString(),
  };
  quotes.set(q.quoteId, q);
  mkdirSync(path.dirname(file()), { recursive: true });
  appendFileSync(file(), JSON.stringify(q) + '\n');
  return q;
}

export function findQuote(quoteId: string): Quote | undefined {
  if (quotes.has(quoteId)) return quotes.get(quoteId);
  if (!existsSync(file())) return undefined;
  return readFileSync(file(), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as Quote).find(q => q.quoteId === quoteId);
}

// Anchor receipt hashes on a Hedera Consensus Service topic. Only hashes and
// public ids are published, never the task text or the provider's response.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Receipt } from '../core/receipts.ts';
import { recordHcsCost } from '../pay/money.ts';

const home = () => process.env.MYANA_HOME ?? path.join(process.cwd(), '.myana');
const network = () => process.env.HEDERA_NETWORK ?? 'testnet';

async function client() {
  const id = process.env.HEDERA_ACCOUNT_ID, key = process.env.HEDERA_PRIVATE_KEY;
  if (!id || !key) throw new Error('set HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY in .env to anchor receipts');
  const sdk = await import('@hashgraph/sdk');
  const c = network() === 'mainnet' ? sdk.Client.forMainnet() : sdk.Client.forTestnet();
  const pk = /^(0x)?[0-9a-f]{64}$/i.test(key) ? sdk.PrivateKey.fromStringECDSA(key) : sdk.PrivateKey.fromStringDer(key);
  c.setOperator(id, pk);
  return { c, sdk };
}

/** The topic receipts are written to. Created once, then remembered. */
export async function topicId(): Promise<string> {
  if (process.env.MYANA_TOPIC_ID) return process.env.MYANA_TOPIC_ID;
  const file = path.join(home(), 'hedera.json');
  if (existsSync(file)) { const saved = JSON.parse(readFileSync(file, 'utf8')); if (saved[network()]) return saved[network()]; }
  const { c, sdk } = await client();
  try {
    const tx = await new sdk.TopicCreateTransaction().setTopicMemo('myana skill ledger v1').execute(c);
    const id = (await tx.getReceipt(c)).topicId!.toString();
    mkdirSync(home(), { recursive: true });
    const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    writeFileSync(file, JSON.stringify({ ...saved, [network()]: id }, null, 2));
    return id;
  } finally { c.close(); }
}

async function submit(message: object, what: string): Promise<NonNullable<Receipt['anchor']>> {
  const topic = await topicId();
  const { c, sdk } = await client();
  let out: NonNullable<Receipt['anchor']>;
  try {
    const tx = await new sdk.TopicMessageSubmitTransaction().setTopicId(topic).setMessage(JSON.stringify(message)).execute(c);
    const rec = await tx.getReceipt(c);
    out = { network: network(), topicId: topic, sequence: Number(rec.topicSequenceNumber), txId: tx.transactionId.toString() };
  } finally { c.close(); }
  try { await recordHcsCost(out.txId!, `HCS message: ${what}`); }
  catch (e) { console.error(`myana: ${(e as Error).message}`); }
  return out;
}

export const anchor = (r: Receipt) =>
  submit({ v: 1, type: 'receipt', id: r.id, hash: r.hash, provider: r.providerId, action: r.action, outcome: r.outcome, at: r.at }, `receipt ${r.id}`);

/** Anchor a DeFi decision record on the same topic: its hash and the outcome, nothing private. */
export const anchorDecision = (d: { id: string; hash: string; at: string; tx?: string; decision: { action: string; amountHbar: number } }) =>
  submit({ v: 1, type: 'decision', id: d.id, hash: d.hash, action: d.decision.action, amountHbar: d.decision.amountHbar, pair: 'HBAR/SAUCE', tx: d.tx ?? null, at: d.at }, `decision ${d.id}`);

/** Anchor a batch of money ledger lines: their count, totals and the hash of the lines. */
export const anchorMoney = (m: { entries: number; revenueHbar: number; costHbar: number; hash: string }) =>
  submit({ v: 1, type: 'money', ...m }, `money batch of ${m.entries}`);

export const topicUrl = (topic: string, net = network()) => `https://hashscan.io/${net}/topic/${topic}`;

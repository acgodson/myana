// Anchor receipt hashes on a Hedera Consensus Service topic. Only hashes and
// public ids are published, never the task text or the provider's response.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Receipt } from '../core/receipts.ts';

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

export async function anchor(r: Receipt): Promise<NonNullable<Receipt['anchor']>> {
  const topic = await topicId();
  const { c, sdk } = await client();
  try {
    const message = JSON.stringify({ v: 1, type: 'receipt', id: r.id, hash: r.hash, provider: r.providerId, action: r.action, outcome: r.outcome, at: r.at });
    const tx = await new sdk.TopicMessageSubmitTransaction().setTopicId(topic).setMessage(message).execute(c);
    const rec = await tx.getReceipt(c);
    return { network: network(), topicId: topic, sequence: Number(rec.topicSequenceNumber), txId: tx.transactionId.toString() };
  } finally { c.close(); }
}

/** Anchor a DeFi decision record on the same topic: its hash and the outcome, nothing private. */
export async function anchorDecision(d: { id: string; hash: string; at: string; tx?: string; decision: { action: string; amountHbar: number } }): Promise<NonNullable<Receipt['anchor']>> {
  const topic = await topicId();
  const { c, sdk } = await client();
  try {
    const message = JSON.stringify({ v: 1, type: 'decision', id: d.id, hash: d.hash, action: d.decision.action, amountHbar: d.decision.amountHbar, pair: 'HBAR/SAUCE', tx: d.tx ?? null, at: d.at });
    const tx = await new sdk.TopicMessageSubmitTransaction().setTopicId(topic).setMessage(message).execute(c);
    const rec = await tx.getReceipt(c);
    return { network: network(), topicId: topic, sequence: Number(rec.topicSequenceNumber), txId: tx.transactionId.toString() };
  } finally { c.close(); }
}

export const topicUrl =(topic: string, net = network()) => `https://hashscan.io/${net}/topic/${topic}`;

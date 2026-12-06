// Hedera Testnet mirror node reads.
export const MIRROR = 'https://testnet.mirrornode.hedera.com/api/v1';

export async function mirror(p: string) {
  const res = await fetch(MIRROR + p, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`mirror node ${p}: HTTP ${res.status}`);
  return res.json() as Promise<any>;
}

export async function mirrorOrNull(p: string) {
  const res = await fetch(MIRROR + p, { signal: AbortSignal.timeout(15000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`mirror node ${p}: HTTP ${res.status}`);
  return res.json() as Promise<any>;
}

export async function waitFor<T>(read: () => Promise<T | null | undefined>, seconds = 30): Promise<T | undefined> {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const got = await read().catch(() => undefined);
    if (got) return got;
    if (Date.now() > end) return undefined;
    await new Promise(r => setTimeout(r, 2000));
  }
}

export const mirrorTxId = (sdkTxId: string) => sdkTxId.replace('@', '-').replace(/\.(\d+)$/, '-$1');
export const hashscanTx = (tx: string) => `https://hashscan.io/testnet/transaction/${tx}`;

// What `myana ens setup` still has to do, decided from what is already on chain.
// Pure functions, so a rerun after a crash skips everything that is done.

export type Registration = 'owned' | 'taken' | 'commit' | 'wait' | 'register';

/** Where the parent name stands. `committedAt` is 0 when our saved commitment is not on chain. */
export function registrationStep(o: { owned: boolean; available: boolean; committedAt: bigint; now: bigint; minAge: bigint; maxAge: bigint }): Registration {
  if (o.owned) return 'owned';
  if (!o.available) return 'taken';
  if (o.committedAt === 0n || o.now > o.committedAt + o.maxAge) return 'commit';  // none yet, or expired
  return o.now >= o.committedAt + o.minAge ? 'register' : 'wait';
}

/** MockUSDC to mint and whether to approve, so the registrar can take the fee. */
export function payment(o: { balance: bigint; allowance: bigint; price: bigint }): { mint: bigint; approve: boolean } {
  return { mint: o.balance >= o.price ? 0n : o.price - o.balance, approve: o.allowance < o.price };
}

/** Records whose value on chain differs from the wanted one. Keys in `initialOnly` (a delegate's
 *  key, e.g. agent-status) are only written while empty, so setup never undoes the delegate's updates. */
export function recordsToWrite(want: Record<string, string>, have: Record<string, string>, initialOnly: string[] = []): [string, string][] {
  return Object.entries(want).filter(([k, v]) => (initialOnly.includes(k) ? !have[k] : (have[k] ?? '') !== v));
}

// Gas per step, measured on a Sepolia fork; used for the estimate in `myana ens plan`.
export const GAS = {
  commit: 45_500n, mint: 51_400n, approve: 46_400n, resolver: 178_300n, subregistry: 202_200n,
  register: 234_500n, subname: 170_300n, fund: 21_000n, grant: 87_300n, delegateSet: 52_100n, rejected: 100_000n,
};
/** Rough cost of a multicall of setText: a base plus storage for each value. */
export const recordsGas = (records: [string, string][]) =>
  records.length ? 25_000n + records.reduce((g, [k, v]) => g + 45_000n + 22_000n * BigInt(Math.ceil((k.length + v.length) / 32)), 0n) : 0n;

// Progress of `myana ens setup` and the delegate key, kept under MYANA_HOME (default ./.myana).
// The commitment secret is saved before the commit is sent, so a crash before the reveal can continue.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Hex } from 'viem';

export type EnsState = {
  label: string;
  owner: string;
  secret?: Hex;
  commitment?: Hex;
  addresses?: Record<string, string>;
  txs: Record<string, string>;   // step -> tx hash
  delegate?: { address: string; grantTx?: string };
};

const home = () => process.env.MYANA_HOME ?? path.join(process.cwd(), '.myana');
export const stateFile = () => path.join(home(), 'ens.json');
export const delegateFile = () => path.join(home(), 'ens-delegate.json');

/** Saved progress for this label and owner; a fresh record otherwise. */
export function loadState(label: string, owner: string): EnsState {
  const f = stateFile();
  const s: EnsState | null = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
  if (s && s.label === label && s.owner.toLowerCase() === owner.toLowerCase()) return s;
  return { label, owner, txs: {} };
}

export function saveState(s: EnsState) {
  mkdirSync(home(), { recursive: true });
  writeFileSync(stateFile(), JSON.stringify(s, null, 2) + '\n');
}

export const hasDelegateKey = () => Boolean(process.env.AGENT_PRIVATE_KEY) || existsSync(delegateFile());

/** The throwaway testnet delegate key: AGENT_PRIVATE_KEY if set, else created once in a file of mode 600; never printed. */
export function delegateKey(): { key: Hex; address: string; created: boolean } {
  const env = process.env.AGENT_PRIVATE_KEY;
  if (env) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(env)) throw new Error('AGENT_PRIVATE_KEY must be 0x followed by 64 hex characters');
    return { key: env as Hex, address: privateKeyToAccount(env as Hex).address, created: false };
  }
  const f = delegateFile();
  if (existsSync(f)) {
    const { privateKey } = JSON.parse(readFileSync(f, 'utf8'));
    return { key: privateKey, address: privateKeyToAccount(privateKey).address, created: false };
  }
  const key = generatePrivateKey();
  const address = privateKeyToAccount(key).address;
  mkdirSync(home(), { recursive: true });
  writeFileSync(f, JSON.stringify({ note: 'Throwaway Sepolia testnet key for the ENS delegation demo. Do not fund beyond gas.', address, privateKey: key }, null, 2) + '\n', { mode: 0o600 });
  chmodSync(f, 0o600);
  return { key, address, created: true };
}

// Progress of `myana govern`, kept in <MYANA_HOME or ./.myana>/govern.json: the account and every tx sent.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type GovernState = {
  owner: string;
  account: string;
  agent: string;
  txs: Record<string, string>;   // step -> tx hash
};

const home = () => process.env.MYANA_HOME ?? path.join(process.cwd(), '.myana');
export const governFile = () => path.join(home(), 'govern.json');

/** Saved progress for this owner and account; a fresh record otherwise. */
export function loadGovern(owner: string, account: string, agent: string): GovernState {
  const f = governFile();
  const s: GovernState | null = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
  if (s && s.owner.toLowerCase() === owner.toLowerCase() && s.account.toLowerCase() === account.toLowerCase()) return { ...s, agent };
  return { owner, account, agent, txs: {} };
}

export function saveGovern(s: GovernState) {
  mkdirSync(home(), { recursive: true });
  writeFileSync(governFile(), JSON.stringify(s, null, 2) + '\n');
}

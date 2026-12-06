import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHAINS, indexFile, type Index } from '../sources/erc8004.ts';
import type { Origin } from './records.ts';

export type FileEntry = { name: string; note?: string };
export type Entry = { name: string; note?: string; inFile: boolean; origins: Origin[] };

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const catalogueFile = () => process.env.MYANA_ENS_CATALOGUE ?? path.join(ROOT, 'catalogue', 'ens-sepolia.json');

export function readFileEntries(file = catalogueFile()): FileEntry[] {
  if (!existsSync(file)) return [];
  const names = JSON.parse(readFileSync(file, 'utf8'))?.names;
  return Array.isArray(names) ? names.filter((n: any) => typeof n?.name === 'string' && n.name.trim()) : [];
}

export function appendToFile(add: FileEntry[], file = catalogueFile()): number {
  const names = readFileEntries(file);
  const have = new Set(names.map(n => n.name.toLowerCase()));
  const fresh = add.filter(n => !have.has(n.name.toLowerCase()));
  if (!fresh.length) return 0;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ names: [...names, ...fresh] }, null, 2) + '\n');
  return fresh.length;
}

export const looksLikeEns = (s: string) => /^[^\s/:@]+\.eth$/i.test(s.trim());

export function declaredNames(ix: Pick<Index, 'chainId' | 'agents'>, network: string): { name: string; origin: Origin }[] {
  const out: { name: string; origin: Origin }[] = [];
  for (const a of ix.agents) {
    if (a.active === false) continue;
    for (const s of a.services)
      if (s.name.toLowerCase() === 'ens' && looksLikeEns(s.endpoint))
        out.push({ name: s.endpoint.trim(), origin: { chainId: ix.chainId, agentId: a.agentId, network } });
  }
  return out;
}

export function merge(file: FileEntry[], declared: { name: string; origin: Origin }[]): Entry[] {
  const byName = new Map<string, Entry>();
  const get = (name: string) => {
    const k = name.toLowerCase();
    if (!byName.has(k)) byName.set(k, { name: k, inFile: false, origins: [] });
    return byName.get(k)!;
  };
  for (const f of file) { const e = get(f.name.trim()); e.inFile = true; e.note ??= f.note; }
  for (const d of declared) {
    const e = get(d.name);
    if (!e.origins.some(o => o.chainId === d.origin.chainId && o.agentId === d.origin.agentId)) e.origins.push(d.origin);
  }
  return [...byName.values()];
}

export function loadCatalogue(): { entries: Entry[]; fromFile: number; fromRegistry: Record<string, number> } {
  const declared: { name: string; origin: Origin }[] = [];
  const fromRegistry: Record<string, number> = {};
  for (const chain of Object.values(CHAINS)) {
    const f = indexFile(chain);
    if (!existsSync(f)) continue;
    const found = declaredNames(JSON.parse(readFileSync(f, 'utf8')), chain.network);
    fromRegistry[chain.id] = new Set(found.map(d => d.name.toLowerCase())).size;
    declared.push(...found);
  }
  const file = readFileEntries();
  return { entries: merge(file, declared), fromFile: file.length, fromRegistry };
}

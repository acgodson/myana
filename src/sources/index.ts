import type { Source } from '../core/types.ts';
import { ens } from './ens.ts';
import { erc8004Sources } from './erc8004.ts';
import { hol } from './hol.ts';
import { mcpRegistry } from './mcp-registry.ts';

const SOURCES: Source[] = [hol, mcpRegistry, ...erc8004Sources, ens];

export const allSources = () => SOURCES;

export function pickSources(csv?: string): Source[] {
  // By default, only sources that can answer now (an unbuilt index would just report an error).
  if (!csv) return SOURCES.filter(s => s.ready?.() ?? true);
  const want = csv.split(',').map(s => s.trim());
  const unknown = want.filter(w => !SOURCES.some(s => s.id === w));
  if (unknown.length) throw new Error(`unknown source: ${unknown.join(', ')}. Known: ${SOURCES.map(s => s.id).join(', ')}`);
  return SOURCES.filter(s => want.includes(s.id));
}

import type { Source } from '../core/types.ts';
import { hol } from './hol.ts';
import { mcpRegistry } from './mcp-registry.ts';

const SOURCES: Source[] = [hol, mcpRegistry];

export const allSources = () => SOURCES;

export function pickSources(csv?: string): Source[] {
  if (!csv) return SOURCES;
  const want = csv.split(',').map(s => s.trim());
  const unknown = want.filter(w => !SOURCES.some(s => s.id === w));
  if (unknown.length) throw new Error(`unknown source: ${unknown.join(', ')}. Known: ${SOURCES.map(s => s.id).join(', ')}`);
  return SOURCES.filter(s => want.includes(s.id));
}

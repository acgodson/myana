// Myana's own agent fleet on ENS: read ens/fleet.json and work out every record to publish.
// Listings for third-party servers are filled from the official MCP Registry at run time,
// so the endpoint and description are the provider's own, never typed in by hand.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type FleetAgent = { label: string; ownResolver?: boolean; delegateKey?: string; mcpRegistry?: string; records: Record<string, string> };
export type Fleet = { label: string; parent: { description?: string }; agents: FleetAgent[] };
/** One name and the records it should hold. `own` = served by its own resolver (the delegated name). */
export type Want = { name: string; label?: string; own: boolean; records: Record<string, string>; initialOnly?: string[] };

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REGISTRY = process.env.MYANA_MCP_REGISTRY_URL ?? 'https://registry.modelcontextprotocol.io/v0';
export const LISTED_PREFIX = 'Listed by Myana. Operated by its own provider, not by Myana.';

export function loadFleet(label?: string): Fleet {
  const f: Fleet = JSON.parse(readFileSync(path.join(ROOT, 'ens', 'fleet.json'), 'utf8'));
  if (label) f.label = label;
  if (!/^[a-z0-9-]{3,63}$/.test(f.label)) throw new Error(`label "${f.label}" must be 3-63 lowercase letters, digits or dashes`);
  // One dedicated resolver is predicted (version 1), so one delegated name per fleet.
  if (f.agents.filter(a => a.ownResolver).length > 1) throw new Error('fleet.json: only one agent can have its own resolver');
  return f;
}

/** Records for a listed MCP server, from its registry entry. */
export function listingRecords(entry: any): Record<string, string> {
  const s = entry?.server;
  const remote = (s?.remotes ?? []).find((r: any) => typeof r.url === 'string' && r.url.startsWith('https://'));
  if (!s?.name || !remote) throw new Error(`MCP Registry entry ${s?.name ?? '?'} has no public https remote`);
  const out: Record<string, string> = {
    'agent-context': `${LISTED_PREFIX} ${String(s.description ?? '').trim()}`.trim(),
    'agent-endpoint[mcp]': remote.url,
  };
  const url = s.websiteUrl ?? s.repository?.url;
  if (url) out.url = url;
  return out;
}

async function registryEntry(name: string): Promise<any> {
  const search = name.split('/').pop()!;
  const res = await fetch(`${REGISTRY}/servers?search=${encodeURIComponent(search)}&version=latest`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`MCP Registry: HTTP ${res.status}`);
  const hit = ((await res.json()) as any)?.servers?.find((e: any) => e?.server?.name === name);
  if (!hit) throw new Error(`MCP Registry has no server named ${name}`);
  return hit;
}

/** Every name of the fleet (parent first) with the records it should hold. */
export async function wanted(f: Fleet): Promise<Want[]> {
  const parent = `${f.label}.eth`;
  const out: Want[] = [{ name: parent, own: false, records: f.parent.description ? { description: f.parent.description } : {} }];
  for (const a of f.agents) {
    const listed = a.mcpRegistry ? listingRecords(await registryEntry(a.mcpRegistry)) : {};
    out.push({ name: `${a.label}.${parent}`, label: a.label, own: a.ownResolver === true, records: { ...listed, ...a.records }, initialOnly: a.delegateKey ? [a.delegateKey] : [] });
  }
  return out;
}

// ENS agent records: the text keys agents publish, and how they become an Offer.
// Pure, no I/O. ENSIP-26 gives agent-context and agent-endpoint[...];
// ENSIP-25 gives agent-registration[<registry>][<id>], the link back to a registry entry.
import { publicUrl } from '../sources/erc8004.ts';
import type { Offer, Protocol } from '../core/types.ts';

export const IDENTITY_REGISTRY = '0x8004A818BFB912233c491871b3d84c89A494BD9e';  // ERC-8004, same address on every chain
export const NETWORK = 'Ethereum Sepolia';

export const KEYS = {
  context: 'agent-context',
  mcp: 'agent-endpoint[mcp]',
  a2a: 'agent-endpoint[a2a]',
  web: 'agent-endpoint[web]',
  description: 'description',
  url: 'url',
  status: 'agent-status',
} as const;
export const BASE_KEYS: string[] = Object.values(KEYS);

/** ERC-7930 interoperable address of a contract on an EVM chain (eip155 namespace). */
export function erc7930(chainId: number, address: string): string {
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = '0' + ref;
  const addr = address.toLowerCase().replace(/^0x/, '');
  const byte = (n: number) => n.toString(16).padStart(2, '0');
  // version 0001, chain type 0000 (eip155), chain reference, address
  return `0x00010000${byte(ref.length / 2)}${ref}${byte(addr.length / 2)}${addr}`;
}

/** The ENSIP-25 text key a name sets to say "this ERC-8004 entry is me". */
export const registrationKey = (chainId: number, agentId: number) => `agent-registration[${erc7930(chainId, IDENTITY_REGISTRY)}][${agentId}]`;

/** Where a catalogue name came from: an ERC-8004 agent that declared it as its ENS service. */
export type Origin = { chainId: number; agentId: number; network: string };

/** What was read from ENS for one name. Texts hold only keys that came back non-empty. */
export type Resolved = { name: string; address?: string; texts: Record<string, string> };

export type IdentityCheck = NonNullable<Offer['identityCheck']>;

/** True when the name publishes anything agent-specific. A bare address or description is not enough. */
export function hasAgentRecords(r: Resolved, origins: Origin[] = []): boolean {
  if (r.texts[KEYS.context] || r.texts[KEYS.mcp] || r.texts[KEYS.a2a] || r.texts[KEYS.web]) return true;
  return origins.some(o => r.texts[registrationKey(o.chainId, o.agentId)]);
}

/** ENSIP-25 two-way check: the registry entry names this ENS name (that is how it got into the
 *  catalogue), and the name's own record points back at that entry. Null when no origin passes. */
export function twoWayCheck(r: Resolved, origins: Origin[]): IdentityCheck | null {
  const ok = origins.filter(o => r.texts[registrationKey(o.chainId, o.agentId)]);
  if (!ok.length) return null;
  const which = ok.map(o => `#${o.agentId} on ${o.network}`).join(', ');
  return { kind: 'ens-registry', detail: `${r.name} and ERC-8004 entry ${which} point at each other (ENSIP-25)` };
}

export function toOffer(r: Resolved, origins: Origin[] = [], network = NETWORK): Offer | null {
  const t = r.texts;
  const about = t[KEYS.context] || t[KEYS.description];
  if (!about || !hasAgentRecords(r, origins)) return null;
  const endpoints: Offer['endpoints'] = {};
  for (const p of ['mcp', 'a2a'] as const) { const u = t[KEYS[p]] && publicUrl(t[KEYS[p]]); if (u) endpoints[p] = u; }
  const check = twoWayCheck(r, origins);
  return {
    id: `ens:${r.name}`,
    source: 'ens',
    name: r.name,
    description: about,
    identity: r.name,
    network,
    protocols: Object.keys(endpoints) as Protocol[],
    endpoints,
    skills: [{ text: `${r.name}: ${about}`, grade: 'claimed' }],
    url: publicUrl(t[KEYS.web] ?? '') ?? publicUrl(t[KEYS.url] ?? '') ?? `https://sepolia.app.ens.domains/${r.name}`,
    ...(check ? { identityCheck: check } : {}),
    ...(t[KEYS.status] ? { status: t[KEYS.status] } : {}),
    fetchedAt: new Date().toISOString(),
  };
}

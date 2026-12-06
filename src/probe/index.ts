// Probing turns a claim into evidence: call the endpoint, record what it exposes.
import type { Offer } from '../core/types.ts';
import { probeMcp } from './mcp.ts';
import { probeA2a } from './a2a.ts';

const MAX_SKILLS = 60; // some gateways expose thousands of tools

export async function probeOffer(offer: Offer): Promise<Offer> {
  if (offer.endpoints.mcp) {
    const p = await probeMcp(offer.endpoints.mcp);
    offer.live = p.ok; offer.latencyMs = p.latencyMs;
    offer.tools = p.tools.slice(0, MAX_SKILLS);
    for (const t of p.tools.slice(0, MAX_SKILLS)) offer.skills.push({ text: `${t.name.replace(/[_-]+/g, ' ')}: ${t.description ?? ''}`.trim(), grade: 'probed', ref: `mcp:${t.name}` });
  } else if (offer.endpoints.a2a) {
    const p = await probeA2a(offer.endpoints.a2a);
    offer.live = p.ok; offer.latencyMs = p.latencyMs;
    for (const s of p.skills.slice(0, MAX_SKILLS)) offer.skills.push({ text: `${s.name}: ${s.description ?? ''} ${(s.tags ?? []).join(' ')}`.trim(), grade: 'probed', ref: `a2a:${s.id ?? s.name}` });
  }
  return offer;
}

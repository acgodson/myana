// A2A: an agent publishes a card describing its skills. Fetching it live is the probe.
export type A2aSkill = { id?: string; name: string; description?: string; tags?: string[] };
export type A2aProbe = { ok: boolean; latencyMs: number; name?: string; skills: A2aSkill[]; error?: string };

export function cardUrls(endpoint: string): string[] {
  if (/agent(-card)?\.json(\?|$)/.test(endpoint)) return [endpoint];
  const origin = new URL(endpoint).origin;
  const base = endpoint.replace(/\/+$/, '');
  return [...new Set([`${base}/.well-known/agent-card.json`, `${origin}/.well-known/agent-card.json`, `${origin}/.well-known/agent.json`])];
}

export async function probeA2a(endpoint: string, timeoutMs = 8000): Promise<A2aProbe> {
  const t0 = performance.now();
  let error = 'no agent card found';
  for (const url of cardUrls(endpoint)) {
    try {
      const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) { error = `HTTP ${res.status}`; continue; }
      const card = await res.json() as any;
      if (!card?.name) { error = 'not an agent card'; continue; }
      return { ok: true, latencyMs: Math.round(performance.now() - t0), name: card.name, skills: Array.isArray(card.skills) ? card.skills : [] };
    } catch (e) { error = (e as Error).message; }
  }
  return { ok: false, latencyMs: Math.round(performance.now() - t0), skills: [], error };
}

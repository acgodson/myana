// Core data model. Pure types, no I/O.

/** How strongly a skill is backed. This is the heart of the ranking. */
export type Grade =
  | 'claimed'   // the provider says so (description, declared capability)
  | 'probed'    // Myana called the live endpoint and saw the capability exposed
  | 'attested'  // a third party vouched for it on a public registry
  | 'proven';   // a task of this kind was completed and its receipt is anchored

export type Skill = {
  text: string;        // what the skill is, in words
  grade: Grade;
  ref?: string;        // where the evidence lives (url, tx, topic message, tool name)
};

export type Price = { amount: number; currency: string; unit?: string };

export type Protocol = 'mcp' | 'a2a' | 'hcs-10' | 'x402' | 'acp' | 'other';

/** One provider, normalised from whatever source it came from. */
export type Offer = {
  id: string;                 // stable id, prefixed by source: "erc8004:11155111:42"
  source: string;             // adapter that found it
  name: string;
  description: string;
  identity?: string;          // ENS name, UAID or registry id
  network?: string;
  protocols: Protocol[];
  endpoints: Partial<Record<Protocol, string>>;
  skills: Skill[];
  price?: Price;
  live?: boolean;             // undefined = not checked, true/false = Myana's own probe result
  reportedOnline?: boolean;   // the source registry says it is up; weaker than our own probe
  latencyMs?: number;
  url?: string;               // human-facing page for this provider, if any
  status?: string;
  tools?: { name: string; description?: string; inputSchema?: unknown }[]; // MCP tools seen by the probe, so callers can pick ones that need no arguments
  identityCheck?: { kind: 'ens-registry'; detail: string }; // two records that name each other; identity only, never scored
  fetchedAt: string;
};

export type Request = {
  task: string;
  budget?: Price;
  protocols?: Protocol[];     // hard constraint: must support one of these
  requireLive?: boolean;      // hard constraint: endpoint must answer a probe
};

export type SkillMatch = { skill: Skill; similarity: number; credit: number };

export type Scored = {
  offer: Offer;
  score: number;              // 0..100
  parts: { skill: number; price: number; availability: number }; // each 0..1
  fit: number;                // 0..1 relevance ignoring evidence: what is claimed
  matches: SkillMatch[];      // the skills that carried the score
  reasons: string[];
  caveats: string[];
};

export type Rejected = { offer: Offer; why: string };

export type Ranking = { request: Request; ranked: Scored[]; rejected: Rejected[] };

/** A discovery adapter. Must return real records and never throw for "no results". */
export type Source = {
  id: string;
  label: string;
  search(query: string, limit: number): Promise<Offer[]>;
  ready?(): boolean;           // false = skip in default searches (e.g. a local index not built yet); absent = always ready
  status?(): string;           // one line for `myana sources`

};

export type Grade =
  | 'claimed'
  | 'probed'
  | 'attested'
  | 'proven';

export type Skill = {
  text: string;
  grade: Grade;
  ref?: string;
};

export type Price = { amount: number; currency: string; unit?: string };

export type Protocol = 'mcp' | 'a2a' | 'hcs-10' | 'x402' | 'acp' | 'other';

export type Offer = {
  id: string;
  source: string;
  name: string;
  description: string;
  identity?: string;
  network?: string;
  protocols: Protocol[];
  endpoints: Partial<Record<Protocol, string>>;
  skills: Skill[];
  price?: Price;
  live?: boolean;
  reportedOnline?: boolean;
  latencyMs?: number;
  url?: string;
  status?: string;
  tools?: { name: string; description?: string; inputSchema?: unknown }[];
  identityCheck?: { kind: 'ens-registry'; detail: string };
  fetchedAt: string;
};

export type Request = {
  task: string;
  budget?: Price;
  protocols?: Protocol[];
  requireLive?: boolean;
};

export type SkillMatch = { skill: Skill; similarity: number; credit: number };

export type Scored = {
  offer: Offer;
  score: number;
  parts: { skill: number; price: number; availability: number };
  fit: number;
  matches: SkillMatch[];
  reasons: string[];
  caveats: string[];
};

export type Rejected = { offer: Offer; why: string };

export type Ranking = { request: Request; ranked: Scored[]; rejected: Rejected[] };

export type Source = {
  id: string;
  label: string;
  search(query: string, limit: number): Promise<Offer[]>;
  ready?(): boolean;
  status?(): string;

};

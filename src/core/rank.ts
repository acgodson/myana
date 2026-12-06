// Proof-of-skill ranking.
//
// Every provider is a list of skills, and every skill carries a grade saying how
// well it is backed. A skill only earns credit for a task in proportion to that
// grade, so a provider that has shown it can do the work outranks one that only
// says it can.
//
//   credit(skill)  = similarity(task, skill) × weight(grade)
//   skill score    = Σ top-5 credits, weighted 1, ½, ¼, ⅛, 1⁄16 (normalised)
//   final          = 0.60 skill + 0.20 price + 0.20 availability
//
// Budget, protocol and liveness are eligibility checks, never part of the score.
import type { Grade, Offer, Request, Ranking, Scored, Rejected, SkillMatch } from './types.ts';
import { cosine, lexicalEmbedder, type Embedder } from './embed.ts';

export const GRADE_WEIGHT: Record<Grade, number> = { claimed: 0.35, probed: 0.6, attested: 0.8, proven: 1 };
export const WEIGHTS = { skill: 0.6, price: 0.2, availability: 0.2 };
const TOP_K = 5;

function topWeighted(values: number[]): number {
  const top = [...values].sort((a, b) => b - a).slice(0, TOP_K);
  let sum = 0, wsum = 0;
  top.forEach((v, i) => { const w = 0.5 ** i; sum += v * w; wsum += w; });
  return wsum ? sum / wsum : 0;
}

function eligible(offer: Offer, req: Request): string | null {
  if (req.protocols?.length && !offer.protocols.some(p => req.protocols!.includes(p)))
    return `does not support ${req.protocols.join(' or ')}`;
  if (req.requireLive && offer.live !== true)
    return offer.live === false ? 'endpoint did not answer' : 'endpoint not checked';
  if (req.budget && offer.price && sameCurrency(offer, req) && offer.price.amount > req.budget.amount)
    return `price ${offer.price.amount} ${offer.price.currency} is over the ${req.budget.amount} ${req.budget.currency} budget`;
  return null;
}

const sameCurrency = (o: Offer, r: Request) => o.price!.currency.toUpperCase() === r.budget!.currency.toUpperCase();

function priceScore(offer: Offer, req: Request, caveats: string[]): number {
  if (!offer.price) { caveats.push('price not published'); return 0.4; }
  if (offer.price.amount === 0) return 1;
  if (!req.budget) return 0.6;
  if (!sameCurrency(offer, req)) { caveats.push(`priced in ${offer.price.currency}, budget is in ${req.budget.currency}`); return 0.4; }
  return 1 - 0.6 * (offer.price.amount / req.budget.amount); // at budget = 0.4, free = 1
}

function availabilityScore(offer: Offer, caveats: string[]): number {
  if (offer.live === true) return offer.latencyMs !== undefined && offer.latencyMs > 4000 ? 0.8 : 1;
  if (offer.live === false) { caveats.push('endpoint did not answer'); return 0; }
  if (offer.reportedOnline) { caveats.push('online according to its registry, not checked by Myana'); return 0.6; }
  caveats.push('availability not checked');
  return 0.4;
}

export async function rank(offers: Offer[], req: Request, embedder: Embedder = lexicalEmbedder()): Promise<Ranking> {
  const ranked: Scored[] = [];
  const rejected: Rejected[] = [];
  // Embed the task and every distinct skill text in one pass.
  const texts = [...new Set(offers.flatMap(o => o.skills.map(s => clip(s.text, 400))))];
  const [task, ...vectors] = await embedder.embed([req.task, ...texts]);
  const vec = new Map(texts.map((t, i) => [t, vectors[i]]));

  for (const offer of offers) {
    const why = eligible(offer, req);
    if (why) { rejected.push({ offer, why }); continue; }

    const matches: SkillMatch[] = offer.skills.map(skill => {
      const similarity = cosine(task, vec.get(clip(skill.text, 400))!);
      return { skill, similarity, credit: similarity * GRADE_WEIGHT[skill.grade] };
    }).sort((a, b) => b.credit - a.credit);

    const caveats: string[] = [];
    const parts = {
      skill: topWeighted(matches.map(m => m.credit)),
      price: priceScore(offer, req, caveats),
      availability: availabilityScore(offer, caveats),
    };
    const fit = topWeighted(matches.map(m => m.similarity));
    const score = 100 * (WEIGHTS.skill * parts.skill + WEIGHTS.price * parts.price + WEIGHTS.availability * parts.availability);

    const top = matches.filter(m => m.similarity > 0.05).slice(0, 3);
    const reasons: string[] = [];
    const best = top[0];
    if (best) reasons.push(`closest skill (${best.skill.grade}): ${clip(best.skill.text)}`);
    const backed = top.filter(m => m.skill.grade !== 'claimed').length;
    if (top.length && backed === 0) caveats.unshift('relevant skills are self-declared only');
    else if (backed) reasons.push(`${backed} of the top ${top.length} matching skills are backed by evidence`);
    if (!top.length) caveats.unshift('no skill clearly matches the task');
    // Identity, not proof of skill: shown to the reader, never part of the score.
    if (offer.identityCheck) reasons.push(offer.identityCheck.detail);
    if (offer.status) reasons.push(`says: ${offer.status.slice(0, 140)}`);

    ranked.push({ offer, score, parts, fit, matches: matches.slice(0, TOP_K), reasons, caveats });
  }
  ranked.sort((a, b) => b.score - a.score);
  return { request: req, ranked, rejected };
}

const clip = (s: string, n = 90) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

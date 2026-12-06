import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rank } from '../src/core/rank.ts';
import { parseRequest } from '../src/core/request.ts';
import { cosine, lexicalEmbedder } from '../src/core/embed.ts';
import type { Offer, Skill } from '../src/core/types.ts';

const offer = (id: string, skills: Skill[], extra: Partial<Offer> = {}): Offer => ({
  id, source: 'test', name: id, description: '', protocols: ['mcp'], endpoints: {}, skills, fetchedAt: '', ...extra,
});

test('parses budget and task out of a sentence', () => {
  const r = parseRequest('Find an agent to analyse this dataset and return a short report within a 2 HBAR budget.');
  assert.deepEqual(r.budget, { amount: 2, currency: 'HBAR' });
  assert.equal(r.task, 'Find an agent to analyse this dataset and return a short report');
  assert.equal(parseRequest('summarise 3 documents').budget, undefined);
  assert.deepEqual(parseRequest('price feed for $5').budget, { amount: 5, currency: 'USD' });
});

test('similar wording scores higher than unrelated wording', () => {
  const e = lexicalEmbedder();
  e.fit(['dataset analysis and reporting', 'image generation', 'swap tokens on a dex']);
  const q = e.embed('analyse this dataset and return a report');
  assert.ok(cosine(q, e.embed('dataset analysis and reporting')) > cosine(q, e.embed('image generation')) + 0.2);
});

test('a proven skill outranks the same skill merely claimed, even when it costs more', () => {
  const text = 'analyse a dataset and write a short report';
  const cheapClaim = offer('cheap', [{ text, grade: 'claimed' }], { price: { amount: 0.1, currency: 'HBAR' }, live: true });
  const proven = offer('proven', [{ text, grade: 'proven' }], { price: { amount: 0.3, currency: 'HBAR' }, live: true });
  const { ranked } = rank([cheapClaim, proven], parseRequest('analyse this dataset and return a short report, 2 HBAR'));
  assert.equal(ranked[0].offer.id, 'proven');
  assert.ok(ranked[1].caveats.includes('relevant skills are self-declared only'));
  assert.ok(Math.abs(ranked[0].fit - ranked[1].fit) < 1e-6, 'fit ignores evidence');
});

test('hard constraints reject instead of lowering the score', () => {
  const s: Skill[] = [{ text: 'dataset analysis', grade: 'probed' }];
  const { ranked, rejected } = rank([
    offer('over', s, { price: { amount: 5, currency: 'HBAR' } }),
    offer('a2a-only', s, { protocols: ['a2a'] }),
    offer('down', s, { live: false }),
    offer('ok', s, { live: true, price: { amount: 1, currency: 'HBAR' } }),
  ], { task: 'dataset analysis', budget: { amount: 2, currency: 'HBAR' }, protocols: ['mcp'], requireLive: true });
  assert.deepEqual(ranked.map(r => r.offer.id), ['ok']);
  assert.equal(rejected.length, 3);
});

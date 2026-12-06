// Text similarity. The default is local and needs no key: hashed word and
// bigram features with idf learned from the candidate set. Swap in a remote
// embedding model later by implementing the same interface.

export type Embedder = {
  /** Fit on the candidate corpus, then return unit vectors for texts. */
  fit(corpus: string[]): void;
  embed(text: string): Float32Array;
};

const STOP = new Set(('a an and are as at be by can do for from has have i in is it its me my of on or our ' +
  'that the this to we with you your will would should into using use via not no any all').split(' '));

// Fold common variants onto one stem so "analyse", "analysis" and "analytics" meet.
const FOLD: Record<string, string> = {
  analyse: 'analy', analyze: 'analy', analysis: 'analy', analytics: 'analy', analytic: 'analy', analyst: 'analy',
  summarise: 'summar', summarize: 'summar', summary: 'summar', summaries: 'summar',
  data: 'data', dataset: 'data', datasets: 'data', csv: 'data',
  price: 'price', prices: 'price', pricing: 'price', quote: 'price', quotes: 'price',
  crypto: 'crypto', cryptocurrency: 'crypto', token: 'crypto', tokens: 'crypto', coin: 'crypto', coins: 'crypto',
  docs: 'doc', documentation: 'doc', document: 'doc', documents: 'doc',
  search: 'search', find: 'search', lookup: 'search', query: 'search',
};

export function tokens(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().replace(/[_\-/.]+/g, ' ').match(/[a-z][a-z0-9]+/g) ?? []) {
    if (STOP.has(raw)) continue;
    let t = FOLD[raw];
    if (!t) {
      t = raw;
      for (const suf of ['ations', 'ation', 'ings', 'ing', 'ies', 'ers', 'er', 'ed', 'es', 's']) {
        if (t.length - suf.length >= 4 && t.endsWith(suf)) { t = t.slice(0, -suf.length); break; }
      }
    }
    out.push(t);
  }
  return out;
}

function features(text: string): string[] {
  const t = tokens(text);
  const f = [...t];
  for (let i = 0; i + 1 < t.length; i++) f.push(t[i] + '_' + t[i + 1]);
  return f;
}

function hash(s: string): number { // FNV-1a
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export function lexicalEmbedder(dims = 1024): Embedder {
  let idf = new Map<string, number>();
  let n = 0;
  return {
    fit(corpus) {
      const df = new Map<string, number>();
      n = corpus.length;
      for (const doc of corpus) for (const f of new Set(features(doc))) df.set(f, (df.get(f) ?? 0) + 1);
      idf = new Map([...df].map(([f, d]) => [f, Math.log(1 + n / d)]));
    },
    embed(text) {
      const v = new Float32Array(dims);
      const tf = new Map<string, number>();
      for (const f of features(text)) tf.set(f, (tf.get(f) ?? 0) + 1);
      const unseen = Math.log(1 + Math.max(n, 1));
      for (const [f, c] of tf) {
        const h = hash(f);
        const w = (1 + Math.log(c)) * (idf.get(f) ?? unseen) * (f.includes('_') ? 0.6 : 1);
        v[h % dims] += (h & 0x80000000 ? -1 : 1) * w;
      }
      let norm = 0;
      for (const x of v) norm += x * x;
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < dims; i++) v[i] /= norm;
      return v;
    },
  };
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return Math.max(0, Math.min(1, s));
}

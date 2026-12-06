// The default embedder: a small sentence model that runs on this machine.
// No API key; the weights (about 25 MB) are downloaded once and cached.
import { lexicalEmbedder, type Embedder } from './embed.ts';

const MODEL = process.env.MYANA_EMBED_MODEL ?? 'Xenova/all-MiniLM-L6-v2';
const BATCH = 48;

export function modelEmbedder(): Embedder {
  let pipe: Promise<any> | undefined;
  return {
    name: MODEL,
    async embed(texts) {
      pipe ??= import('@huggingface/transformers').then(t => t.pipeline('feature-extraction', MODEL, { dtype: 'q8' }));
      const run = await pipe;
      const out: Float32Array[] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const t = await run(texts.slice(i, i + BATCH), { pooling: 'mean', normalize: true });
        const [n, d] = t.dims as [number, number];
        for (let r = 0; r < n; r++) out.push((t.data as Float32Array).slice(r * d, (r + 1) * d));
      }
      return out;
    },
  };
}

/** The model unless MYANA_EMBED=lexical; falls back to lexical if the model cannot load. */
export function defaultEmbedder(): Embedder {
  if (process.env.MYANA_EMBED === 'lexical') return lexicalEmbedder();
  const model = modelEmbedder(), fallback = lexicalEmbedder();
  let broken = false;
  return {
    name: model.name,
    async embed(texts) {
      if (!broken) try { return await model.embed(texts); } catch (e) {
        broken = true;
        console.error(`myana: language model unavailable (${(e as Error).message}); using word matching instead`);
      }
      return fallback.embed(texts);
    },
  };
}

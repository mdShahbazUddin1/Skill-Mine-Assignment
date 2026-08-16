import crypto from "node:crypto";
import OpenAI from "openai";
import { config } from "../config.js";
import { cacheGet, cacheSet } from "../cache/redis.js";
import { logger } from "../observability/logger.js";

const localCache = new Map<string, number[]>();
let client: OpenAI | null = null;
let clientKey = "";
let minilm:
  | ((text: string, opts: { pooling: "mean"; normalize: boolean }) => Promise<{ data: Float32Array | number[] }>)
  | null = null;
let minilmLoading: Promise<void> | null = null;

function openai(): OpenAI {
  const key = config.openaiApiKey;
  if (!client || clientKey !== key) {
    client = new OpenAI({ apiKey: key, timeout: 20_000 });
    clientKey = key;
  }
  return client;
}

function hashedEmbed(text: string, dim: number): number[] {
  const hit = localCache.get(`${dim}:${text}`);
  if (hit) return hit;
  const vec = new Array<number>(dim).fill(0);
  const tokens = text.toLowerCase().split(/\W+/).filter((t) => t.length > 1);
  for (const token of tokens) {
    const buf = crypto.createHash("sha256").update(token).digest();
    const idx = buf.readUInt32BE(0) % dim;
    const sign = buf[4] % 2 === 0 ? 1 : -1;
    vec[idx] += sign;
  }
  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  const out = vec.map((v) => v / norm);
  if (localCache.size > 2000) localCache.clear();
  localCache.set(`${dim}:${text}`, out);
  return out;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|quota|insufficient_quota|billing/i.test(msg);
}

async function loadMiniLm(): Promise<void> {
  if (minilm) return;
  if (!minilmLoading) {
    minilmLoading = (async () => {
      const { pipeline, env } = await import("@xenova/transformers");
      env.allowLocalModels = false;
      const extractor = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2");
      minilm = extractor as unknown as typeof minilm;
      logger.info({ model: "Xenova/all-MiniLM-L6-v2", dim: 384 }, "minilm_embeddings_ready");
    })();
  }
  await minilmLoading;
}

export async function warmupEmbeddings(): Promise<void> {
  if (config.embeddingProvider === "minilm") {
    try {
      await loadMiniLm();
    } catch (err) {
      logger.warn({ err }, "minilm_warmup_failed_will_retry_on_ingest");
    }
  }
}

async function embedMiniLm(texts: string[]): Promise<number[][]> {
  await loadMiniLm();
  if (!minilm) throw new Error("MiniLM pipeline failed to load");
  const out: number[][] = [];
  for (const text of texts) {
    const result = await minilm(text.slice(0, 8000), { pooling: "mean", normalize: true });
    out.push(Array.from(result.data));
  }
  return out;
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  const dim = config.embeddingDim;
  const vectors: number[][] = [];
  const missing: { index: number; text: string }[] = [];

  for (let i = 0; i < texts.length; i++) {
    const key = `emb:${config.embeddingProvider}:${config.embeddingModel}:${crypto.createHash("sha256").update(texts[i]).digest("hex")}`;
    const cached = await cacheGet(key);
    if (cached) vectors[i] = JSON.parse(cached) as number[];
    else missing.push({ index: i, text: texts[i] });
  }

  if (!missing.length) return vectors as number[][];

  if (config.embeddingProvider === "openai" && config.openaiApiKey) {
    try {
      const batchSize = 16;
      for (let i = 0; i < missing.length; i += batchSize) {
        const batch = missing.slice(i, i + batchSize);
        const res = await openai().embeddings.create({
          model: config.embeddingModel,
          input: batch.map((b) => b.text.slice(0, 4000)),
        });
        for (let j = 0; j < batch.length; j++) {
          const vec = res.data[j].embedding;
          vectors[batch[j].index] = vec;
          const key = `emb:${config.embeddingProvider}:${config.embeddingModel}:${crypto.createHash("sha256").update(batch[j].text).digest("hex")}`;
          await cacheSet(key, JSON.stringify(vec), 60 * 60 * 24 * 14);
        }
      }
      return vectors as number[][];
    } catch (err) {
      if (!isQuotaError(err)) throw err;
      logger.warn("openai_quota_hit_falling_back_to_minilm");
    }
  }

  try {
    const encoded = await embedMiniLm(missing.map((m) => m.text));
    for (let i = 0; i < missing.length; i++) {
      const vec = encoded[i];
      if (vec.length !== dim && dim === 1536) {
        throw new Error("MiniLM dim mismatch vs OpenAI collection — set EMBEDDING_PROVIDER=minilm and re-ingest");
      }
      vectors[missing[i].index] = vec;
      const key = `emb:${config.embeddingProvider}:${config.embeddingModel}:${crypto.createHash("sha256").update(missing[i].text).digest("hex")}`;
      await cacheSet(key, JSON.stringify(vec), 60 * 60 * 24 * 14);
    }
    return vectors as number[][];
  } catch (err) {
    logger.warn({ err }, "minilm_failed_using_hashed_vectors");
    for (const item of missing) {
      if (!vectors[item.index]) vectors[item.index] = hashedEmbed(item.text, dim);
    }
    return vectors as number[][];
  }
}

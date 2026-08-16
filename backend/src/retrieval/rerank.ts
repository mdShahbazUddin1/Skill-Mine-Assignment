import { config } from "../config.js";
import { logger } from "../observability/logger.js";
import { embedTexts } from "../ingest/embedder.js";
import type { RetrievedChunk } from "../graph/state.js";

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export async function rerank(query: string, hits: RetrievedChunk[]): Promise<RetrievedChunk[]> {
  if (!hits.length) return [];
  if (config.cohereApiKey) {
    try {
      const res = await fetch("https://api.cohere.com/v2/rerank", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.cohereApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "rerank-v3.5",
          query,
          documents: hits.map((h) => h.text.slice(0, 2000)),
          top_n: Math.min(8, hits.length),
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = (await res.json()) as { results?: Array<{ index: number; relevance_score: number }> };
        return (data.results ?? []).map((r) => ({
          ...hits[r.index],
          score: r.relevance_score,
        }));
      }
    } catch (err) {
      logger.warn({ err }, "cohere_rerank_failed");
    }
  }

  try {
    const [qVec, ...docVecs] = await embedTexts([query, ...hits.map((h) => h.text.slice(0, 2000))]);
    return hits
      .map((h, i) => ({
        ...h,
        score: 0.55 * cosine(qVec, docVecs[i] ?? []) + 0.45 * h.score,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
  } catch (err) {
    logger.warn({ err }, "embedding_rerank_failed_using_lexical");
    const q = new Set(query.toLowerCase().split(/\W+/).filter(Boolean));
    return [...hits]
      .map((h) => {
        const tokens = new Set(h.text.toLowerCase().split(/\W+/).filter(Boolean));
        let overlap = 0;
        for (const t of q) if (tokens.has(t)) overlap += 1;
        const lexical = q.size ? overlap / q.size : 0;
        return { ...h, score: 0.6 * h.score + 0.4 * lexical };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
  }
}

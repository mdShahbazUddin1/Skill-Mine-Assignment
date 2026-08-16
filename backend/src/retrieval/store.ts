import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { logger } from "../observability/logger.js";
import type { ChunkPayload } from "./qdrant.js";
import * as qdrantStore from "./qdrant.js";

export type IndexedPoint = {
  id: string;
  dense: number[];
  sparse: { indices: number[]; values: number[] };
  payload: ChunkPayload;
};

export type SearchHit = {
  id: string | number;
  score?: number;
  payload?: Record<string, unknown>;
};

const indexFile = () => path.join(config.indexDir, "chunks.json");

async function readLocal(): Promise<IndexedPoint[]> {
  try {
    const raw = await fs.readFile(indexFile(), "utf8");
    return JSON.parse(raw) as IndexedPoint[];
  } catch {
    return [];
  }
}

async function writeLocal(points: IndexedPoint[]): Promise<void> {
  await fs.mkdir(config.indexDir, { recursive: true });
  await fs.writeFile(indexFile(), JSON.stringify(points));
}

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

function sparseScore(q: { indices: number[]; values: number[] }, d: { indices: number[]; values: number[] }): number {
  const map = new Map(d.indices.map((idx, i) => [idx, d.values[i] ?? 0]));
  let score = 0;
  for (let i = 0; i < q.indices.length; i++) {
    score += (q.values[i] ?? 0) * (map.get(q.indices[i]) ?? 0);
  }
  return score;
}

function rrf(rankLists: string[][], k = 60): Map<string, number> {
  const scores = new Map<string, number>();
  for (const list of rankLists) {
    list.forEach((id, rank) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1));
    });
  }
  return scores;
}

export async function localCount(): Promise<number> {
  return (await readLocal()).length;
}

export async function localCorpusStats(): Promise<{ documents: number; chunks: number; files: string[] }> {
  const docs = await readLocal();
  const files = [...new Set(docs.map((d) => d.payload.filename).filter(Boolean))];
  return { documents: files.length, chunks: docs.length, files };
}

export async function upsertChunks(points: IndexedPoint[]): Promise<{ backend: "qdrant" | "local" }> {
  const existing = await readLocal();
  const byId = new Map(existing.map((p) => [p.id, p]));
  for (const p of points) byId.set(p.id, p);
  await writeLocal([...byId.values()]);

  const qdrantUp = await qdrantStore.pingQdrant();
  if (!qdrantUp) {
    if (config.requireQdrant) throw new Error(`Qdrant required but unreachable at ${config.qdrantUrl}`);
    return { backend: "local" };
  }

  try {
    await qdrantStore.upsertChunks(points);
    logger.info({ n: points.length }, "qdrant_upsert_ok");
    return { backend: "qdrant" };
  } catch (err) {
    logger.error({ err }, "qdrant_upsert_failed");
    if (config.requireQdrant) throw err;
    return { backend: "local" };
  }
}

export async function hybridSearch(
  queryDense: number[],
  querySparse: { indices: number[]; values: number[] },
  limit = 20,
): Promise<SearchHit[]> {
  const qdrantUp = await qdrantStore.pingQdrant();
  if (qdrantUp) {
    try {
      const points = await qdrantStore.hybridSearch(queryDense, querySparse, limit);
      logger.info({ n: points.length }, "qdrant_hybrid_hits");
      return points.map((p) => ({
        id: p.id,
        score: p.score,
        payload: (p.payload ?? undefined) as Record<string, unknown> | undefined,
      }));
    } catch (err) {
      logger.error({ err }, "qdrant_search_failed");
      if (config.requireQdrant) throw err;
    }
  } else if (config.requireQdrant) {
    throw new Error(`Qdrant required but unreachable at ${config.qdrantUrl}`);
  }

  return localHybridSearch(queryDense, querySparse, limit);
}

async function localHybridSearch(
  queryDense: number[],
  querySparse: { indices: number[]; values: number[] },
  limit: number,
): Promise<SearchHit[]> {
  const docs = await readLocal();
  if (!docs.length) return [];

  const denseRanked = [...docs]
    .map((d) => ({ id: d.id, score: cosine(queryDense, d.dense) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  const sparseRanked = [...docs]
    .map((d) => ({ id: d.id, score: sparseScore(querySparse, d.sparse) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  const fused = rrf([
    denseRanked.map((d) => d.id),
    sparseRanked.map((d) => d.id),
  ]);
  const byId = new Map(docs.map((d) => [d.id, d]));
  return [...fused.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id, score]) => {
      const doc = byId.get(id);
      return { id, score, payload: doc?.payload as unknown as Record<string, unknown> };
    });
}

export { rrf };

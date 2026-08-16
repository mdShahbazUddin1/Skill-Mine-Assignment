import { QdrantClient } from "@qdrant/js-client-rest";
import { config } from "../config.js";
import { logger } from "../observability/logger.js";

export const qdrant = new QdrantClient({
  url: config.qdrantUrl,
  checkCompatibility: false,
  timeout: 15_000,
});

export type ChunkPayload = {
  text: string;
  filename: string;
  page?: number;
  section?: string;
  chunkIndex: number;
  docId: string;
  sourceType?: "document" | "web";
};

let lastOkAt = 0;
let lastFailAt = 0;

export function resetQdrantPing(): void {
  lastOkAt = 0;
  lastFailAt = 0;
}

export async function pingQdrant(): Promise<boolean> {
  const now = Date.now();
  if (lastOkAt && now - lastOkAt < 5_000) return true;
  if (lastFailAt && now - lastFailAt < 2_000) return false;
  try {
    await qdrant.getCollections();
    lastOkAt = now;
    lastFailAt = 0;
    return true;
  } catch (err) {
    lastFailAt = now;
    lastOkAt = 0;
    logger.warn({ err: err instanceof Error ? err.message : err, url: config.qdrantUrl }, "qdrant_unreachable");
    return false;
  }
}

async function denseSizeOf(name: string): Promise<number | null> {
  try {
    const info = await qdrant.getCollection(name);
    const vectors = info.config?.params?.vectors as
      | { size?: number; dense?: { size?: number } }
      | Record<string, { size?: number }>
      | undefined;
    if (!vectors) return null;
    if (typeof (vectors as { size?: number }).size === "number") return (vectors as { size: number }).size;
    const dense = (vectors as { dense?: { size?: number } }).dense;
    if (dense?.size) return dense.size;
    return null;
  } catch {
    return null;
  }
}

export async function collectionCount(): Promise<number | null> {
  if (!(await pingQdrant())) return null;
  try {
    const info = await qdrant.getCollection(config.qdrantCollection);
    return typeof info.points_count === "number" ? info.points_count : null;
  } catch {
    return null;
  }
}

export async function ensureCollection(): Promise<void> {
  if (!(await pingQdrant())) throw new Error(`qdrant unavailable at ${config.qdrantUrl}`);
  const collections = await qdrant.getCollections();
  const exists = collections.collections.some((c) => c.name === config.qdrantCollection);
  if (exists) {
    const size = await denseSizeOf(config.qdrantCollection);
    if (size && size !== config.embeddingDim) {
      logger.warn({ size, expected: config.embeddingDim }, "qdrant_recreating_collection_dim_mismatch");
      await qdrant.deleteCollection(config.qdrantCollection);
    } else {
      return;
    }
  }

  await qdrant.createCollection(config.qdrantCollection, {
    vectors: {
      dense: { size: config.embeddingDim, distance: "Cosine" },
    },
    sparse_vectors: {
      bm25: { modifier: "idf" },
    },
  });
  logger.info(
    { collection: config.qdrantCollection, dim: config.embeddingDim },
    "qdrant_collection_created",
  );
}

export async function upsertChunks(
  points: Array<{ id: string; dense: number[]; sparse: { indices: number[]; values: number[] }; payload: ChunkPayload }>,
): Promise<void> {
  await ensureCollection();
  await qdrant.upsert(config.qdrantCollection, {
    wait: true,
    points: points.map((p) => ({
      id: p.id,
      vector: {
        dense: p.dense,
        bm25: p.sparse,
      },
      payload: p.payload as unknown as Record<string, unknown>,
    })),
  });
}

export async function hybridSearch(
  queryDense: number[],
  querySparse: { indices: number[]; values: number[] },
  limit = 20,
) {
  await ensureCollection();
  try {
    const res = await qdrant.query(config.qdrantCollection, {
      prefetch: [
        { query: queryDense, using: "dense", limit },
        { query: querySparse, using: "bm25", limit },
      ],
      query: { fusion: "rrf" },
      limit,
      with_payload: true,
    });
    return res.points ?? [];
  } catch (err) {
    logger.warn({ err }, "qdrant_hybrid_query_falling_back_to_dense");
    const res = await qdrant.search(config.qdrantCollection, {
      vector: { name: "dense", vector: queryDense },
      limit,
      with_payload: true,
    });
    return res;
  }
}

import { config } from "./config.js";
import { logger } from "./observability/logger.js";
import { pingCache } from "./cache/redis.js";
import { pingQdrant, resetQdrantPing } from "./retrieval/qdrant.js";
import { warmupEmbeddings } from "./ingest/embedder.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitForInfra(): Promise<{ qdrant: boolean; cache: "redis" | "memory" }> {
  resetQdrantPing();
  let qdrant = false;
  let cache: "redis" | "memory" = "memory";

  for (let attempt = 1; attempt <= 25; attempt++) {
    qdrant = await pingQdrant();
    cache = await pingCache();
    if (qdrant && cache === "redis") break;
    if (!config.requireQdrant && attempt >= 3) break;
    logger.info({ attempt, qdrant, cache, qdrantUrl: config.qdrantUrl, redisUrl: config.redisUrl }, "waiting_for_infra");
    await sleep(1000);
  }

  if (config.requireQdrant && !qdrant) {
    throw new Error(`Qdrant is required but not reachable at ${config.qdrantUrl}. Start it with: docker compose up -d qdrant redis`);
  }
  if (!qdrant) logger.warn({ url: config.qdrantUrl }, "qdrant_offline_local_json_index_only");
  if (cache !== "redis") logger.warn({ url: config.redisUrl }, "redis_offline_memory_cache_only");
  else logger.info("redis_connected");
  if (qdrant) logger.info({ url: config.qdrantUrl, dim: config.embeddingDim }, "qdrant_connected");

  void warmupEmbeddings();
  return { qdrant, cache };
}

import { Redis } from "ioredis";
import { config } from "../config.js";
import { logger } from "../observability/logger.js";

let redisUnavailableUntil = 0;
let warned = false;

export const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: 2,
  lazyConnect: true,
  enableOfflineQueue: false,
  retryStrategy: (times) => (times > 10 ? null : Math.min(times * 200, 2000)),
  connectTimeout: 3000,
});

redis.on("error", (err: Error) => {
  if (!warned) {
    warned = true;
    logger.warn({ msg: err.message, url: config.redisUrl }, "redis_error");
  }
});

const memory = new Map<string, { value: string; expiresAt: number }>();

function memGet(key: string): string | null {
  const hit = memory.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    memory.delete(key);
    return null;
  }
  return hit.value;
}

function memSet(key: string, value: string, ttlSeconds: number): void {
  memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

async function withRedis<T>(fn: () => Promise<T>): Promise<T | null> {
  if (Date.now() < redisUnavailableUntil) return null;
  try {
    if (redis.status === "wait") await redis.connect();
    const result = await fn();
    redisUnavailableUntil = 0;
    return result;
  } catch {
    redisUnavailableUntil = Date.now() + 3000;
    if (!warned) {
      warned = true;
      logger.warn({ url: config.redisUrl }, "redis_unavailable_using_memory_cache");
    }
    return null;
  }
}

export async function cacheGet(key: string): Promise<string | null> {
  const hit = await withRedis(() => redis.get(key));
  if (hit != null) return hit;
  return memGet(key);
}

export async function cacheSet(key: string, value: string, ttlSeconds: number): Promise<void> {
  memSet(key, value, ttlSeconds);
  await withRedis(() => redis.set(key, value, "EX", ttlSeconds));
}

export async function pingCache(): Promise<"redis" | "memory"> {
  const pong = await withRedis(() => redis.ping());
  return pong === "PONG" ? "redis" : "memory";
}

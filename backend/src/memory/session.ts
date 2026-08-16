import { cacheGet, cacheSet } from "../cache/redis.js";
import { embedTexts } from "../ingest/embedder.js";
import { config } from "../config.js";
import { logger } from "../observability/logger.js";

export type MemoryTurn = { q: string; a: string };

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

export function memoryKey(sessionId: string): string {
  return `mem:${sessionId}`;
}

export async function loadTurns(sessionId: string): Promise<MemoryTurn[]> {
  const raw = await cacheGet(memoryKey(sessionId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as MemoryTurn[];
    return Array.isArray(parsed) ? parsed.slice(-20) : [];
  } catch {
    return [];
  }
}

export async function saveTurns(sessionId: string, turns: MemoryTurn[]): Promise<void> {
  await cacheSet(memoryKey(sessionId), JSON.stringify(turns.slice(-20)), 60 * 60 * 12);
}

export async function clearTurns(sessionId: string): Promise<void> {
  await cacheSet(memoryKey(sessionId), "[]", 1);
}

/** Keep last 2 turns verbatim; compress older turns by MiniLM similarity to the current question. */
export async function compressMemory(question: string, turns: MemoryTurn[]): Promise<string> {
  if (!turns.length) return "";
  const recent = turns.slice(-2);
  const older = turns.slice(0, -2);
  const recentBlock = recent.map((t, i) => `Recent ${i + 1} Q: ${t.q}\nA: ${t.a.slice(0, 400)}`).join("\n");
  if (!older.length) return recentBlock;

  const serialized = older.map((t) => `${t.q} ${t.a}`).join("\n");
  if (serialized.length + recentBlock.length <= config.memoryCharBudget) {
    const olderBlock = older.map((t) => `Q: ${t.q}\nA: ${t.a.slice(0, 280)}`).join("\n");
    return `Older turns:\n${olderBlock}\n${recentBlock}`;
  }

  try {
    const [qVec, ...turnVecs] = await embedTexts([question, ...older.map((t) => `${t.q} ${t.a}`.slice(0, 2000))]);
    const ranked = older
      .map((t, i) => ({ t, score: cosine(qVec, turnVecs[i] ?? []) }))
      .sort((a, b) => b.score - a.score);
    const salient = ranked.slice(0, 2).map((r) => r.t);
    const rest = ranked.slice(2).map((r) => r.t.q).join("; ");
    const salientBlock = salient.map((t) => `Salient Q: ${t.q}\nA: ${t.a.slice(0, 240)}`).join("\n");
    return `Compressed memory (semantic):\n${salientBlock}\nDropped topics: ${rest.slice(0, 400)}\n${recentBlock}`;
  } catch (err) {
    logger.warn({ err }, "memory_compress_fallback");
    const clipped = older
      .map((t) => `Q: ${t.q}\nA: ${t.a.slice(0, 120)}`)
      .join("\n")
      .slice(0, config.memoryCharBudget);
    return `${clipped}\n${recentBlock}`;
  }
}

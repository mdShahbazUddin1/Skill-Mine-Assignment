import crypto from "node:crypto";
import { config } from "../../config.js";
import { logger } from "../../observability/logger.js";
import { embedTexts } from "../../ingest/embedder.js";
import { hybridSearch, type SearchHit } from "../../retrieval/store.js";
import { rerank } from "../../retrieval/rerank.js";
import { toSparseVector } from "../../retrieval/sparse.js";
import { cacheGet, cacheSet } from "../../cache/redis.js";
import { traceEvent, type AgentState, type RetrievedChunk } from "../state.js";

type TavilyHit = { title?: string; url?: string; content?: string };

async function webSearch(query: string): Promise<{ hits: RetrievedChunk[]; error: string }> {
  if (!config.tavilyApiKey) {
    return { hits: [], error: "web_error: TAVILY_API_KEY not configured" };
  }
  try {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: config.tavilyApiKey,
        query,
        max_results: 5,
        search_depth: "basic",
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`tavily ${res.status}`);
    const data = (await res.json()) as { results?: TavilyHit[] };
    return {
      error: "",
      hits: (data.results ?? []).map((r, i) => ({
        id: `web-${i}-${r.url ?? i}`,
        text: r.content ?? "",
        url: r.url,
        title: r.title,
        score: 1 - i * 0.05,
        kind: "web" as const,
        sourceType: "web" as const,
      })),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "web search failed";
    logger.warn({ err, query }, "web_search_failed");
    return { hits: [], error: `web_error: ${message}` };
  }
}

function mapHits(points: SearchHit[]): RetrievedChunk[] {
  return points.map((p) => {
    const payload = (p.payload ?? {}) as Record<string, unknown>;
    return {
      id: String(p.id),
      text: String(payload.text ?? ""),
      filename: payload.filename as string | undefined,
      page: payload.page as number | undefined,
      section: payload.section as string | undefined,
      docId: payload.docId as string | undefined,
      chunkIndex: payload.chunkIndex as number | undefined,
      score: p.score ?? 0,
      kind: "document" as const,
      sourceType: "document" as const,
    };
  });
}

async function cachedHybrid(query: string): Promise<{ hits: SearchHit[]; cacheHit: boolean }> {
  const key = `ret:v1:${config.embeddingProvider}:${config.qdrantCollection}:${crypto
    .createHash("sha256")
    .update(query.trim().toLowerCase())
    .digest("hex")}`;
  const cached = await cacheGet(key);
  if (cached) {
    return { hits: JSON.parse(cached) as SearchHit[], cacheHit: true };
  }
  const [dense] = await embedTexts([query]);
  const points = await Promise.race([
    hybridSearch(dense, toSparseVector(query), 20),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("document search timed out")), 8000)),
  ]);
  await cacheSet(key, JSON.stringify(points), 600);
  return { hits: points, cacheHit: false };
}

export function retrySource(subQuestions: Array<{ source: string }>): "private" | "web" | "both" {
  if (!subQuestions.length) return "private";
  const hasPrivate = subQuestions.some((s) => s.source === "private" || s.source === "both");
  const hasWeb = subQuestions.some((s) => s.source === "web" || s.source === "both");
  if (hasPrivate && hasWeb) return "both";
  if (hasWeb) return "web";
  return "private";
}

export async function retrieverNode(state: AgentState): Promise<Partial<AgentState>> {
  if (state.refuse) {
    return {
      trace: [...state.trace, traceEvent("retriever", "Skipping retrieval (refused query)")],
    };
  }

  const trace = [...state.trace];
  const docs = new Map<string, RetrievedChunk>();
  const webs = new Map<string, RetrievedChunk>();
  for (const h of state.docHits) docs.set(h.id, h);
  for (const h of state.webHits) webs.set(h.id, h);
  let toolCalls = state.toolCalls;
  let cacheHits = state.cacheHits;
  let cacheMisses = state.cacheMisses;
  let retrievalCount = state.retrievalCount;
  let webSearchCount = state.webSearchCount;
  let webError = state.webError;
  const errors = [...state.errors];
  const reranked: RetrievedChunk[] = [];

  const extras =
    state.criticVerdict && !state.criticVerdict.pass
      ? [{ q: state.question, source: retrySource(state.subQuestions) }]
      : [];
  const planned = (state.subQuestions.length ? state.subQuestions : [{ q: state.question, source: "both" as const }]).slice(
    0,
    3,
  );
  const plan = extras.length ? extras : planned;
  if (extras.length) {
    trace.push(
      traceEvent(
        "retriever",
        "Routing back to Retriever",
        `Iteration ${state.iteration} / ${config.maxCriticIterations}`,
      ),
    );
  }

  for (const sub of plan) {
    if (sub.source === "private" || sub.source === "both") {
      trace.push(traceEvent("retriever", "Searching private documents...", sub.q));
      trace.push(traceEvent("retriever", "Running hybrid retrieval...", "Dense + BM25 RRF fusion"));
      try {
        const { hits, cacheHit } = await cachedHybrid(sub.q);
        if (cacheHit) cacheHits += 1;
        else cacheMisses += 1;
        const mapped = mapHits(hits);
        retrievalCount += mapped.length;
        trace.push(traceEvent("retriever", "Reranking evidence...", `${mapped.length} hybrid candidates`));
        const ranked = await rerank(sub.q, mapped);
        for (const hit of ranked) {
          docs.set(hit.id, hit);
          reranked.push(hit);
        }
        toolCalls += 1;
      } catch (err) {
        logger.warn({ err }, "document_search_failed");
        errors.push("document_search_failed");
        trace.push(traceEvent("retriever", "Document search degraded", err instanceof Error ? err.message : "search failed"));
      }
    }

    if (sub.source === "web" || sub.source === "both") {
      trace.push(traceEvent("retriever", "Searching web...", sub.q));
      const { hits, error } = await webSearch(sub.q);
      webSearchCount += 1;
      toolCalls += 1;
      if (error) {
        webError = error;
        errors.push(error);
        trace.push(traceEvent("retriever", "Web search failed", "Continuing with private-document evidence"));
      }
      for (const hit of hits) webs.set(hit.id, hit);
    }
  }

  return {
    docHits: [...docs.values()],
    webHits: [...webs.values()],
    rerankedHits: reranked.length ? reranked : [...docs.values()],
    trace,
    toolCalls,
    cacheHits,
    cacheMisses,
    retrievalCount,
    webSearchCount,
    webError,
    errors,
  };
}

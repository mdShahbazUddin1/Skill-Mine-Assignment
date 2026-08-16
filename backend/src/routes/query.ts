import { Router } from "express";
import { streamAgent, runAgent } from "../graph/graph.js";
import { logRequestMetrics } from "../observability/logger.js";
import { randomUUID } from "node:crypto";
import { config } from "../config.js";
import { compressMemory, loadTurns, saveTurns, clearTurns } from "../memory/session.js";
import type { TraceEvent } from "../graph/state.js";

export const queryRouter = Router();

queryRouter.post("/reset", async (req, res) => {
  const sessionId = String(req.body?.sessionId ?? "").trim();
  if (sessionId) await clearTurns(sessionId);
  res.json({ ok: true });
});

function cacheLabel(hits: number, misses: number): "HIT" | "MISS" | "MIXED" | "NONE" {
  if (!hits && !misses) return "NONE";
  if (hits && !misses) return "HIT";
  if (!hits && misses) return "MISS";
  return "MIXED";
}

function metricsFrom(last: Record<string, unknown>, started: number, question: string, requestId: string) {
  const promptTokens = Number(last.promptTokens ?? 0);
  const completionTokens = Number(last.completionTokens ?? 0);
  const cacheHits = Number(last.cacheHits ?? 0);
  const cacheMisses = Number(last.cacheMisses ?? 0);
  return {
    requestId,
    query: question,
    promptTokens,
    completionTokens,
    llmCalls: Number(last.llmCalls ?? 0),
    toolCalls: Number(last.toolCalls ?? 0),
    latencyMs: Date.now() - started,
    iterations: Number(last.iteration ?? 0),
    retrievalCount: Number(last.retrievalCount ?? 0),
    webSearchCount: Number(last.webSearchCount ?? 0),
    cacheHits,
    cacheMisses,
    errors: Array.isArray(last.errors) ? (last.errors as string[]) : [],
    estimatedCostUsd: Number(last.estimatedCostUsd ?? 0),
  };
}

function publicMetrics(m: ReturnType<typeof metricsFrom>) {
  return {
    latencyMs: m.latencyMs,
    llmCalls: m.llmCalls,
    toolCalls: m.toolCalls,
    tokens: m.promptTokens + m.completionTokens,
    iterations: m.iterations,
    maxIterations: config.maxCriticIterations,
    cache: cacheLabel(m.cacheHits, m.cacheMisses),
    retrievalCount: m.retrievalCount,
    webSearchCount: m.webSearchCount,
    estimatedCostUsd: m.estimatedCostUsd,
  };
}

queryRouter.post("/", async (req, res) => {
  const question = String(req.body?.question ?? "").trim();
  if (!question) {
    res.status(400).json({ error: "question is required" });
    return;
  }
  if (question.length > 8000) {
    res.status(400).json({ error: "question is too long (max 8000 characters)" });
    return;
  }

  const requestId = randomUUID();
  const sessionId = String(req.body?.sessionId ?? requestId).trim() || requestId;
  const started = Date.now();
  const stream = req.body?.stream !== false;
  const turns = await loadTurns(sessionId);
  const memorySummary = await compressMemory(question, turns);

  if (!stream) {
    const result = await runAgent(question, memorySummary);
    await saveTurns(sessionId, [...turns, { q: question, a: String(result.draftAnswer ?? "").slice(0, 2000) }]);
    const m = metricsFrom(result as unknown as Record<string, unknown>, started, question, requestId);
    logRequestMetrics(m);
    res.json({ requestId, sessionId, ...result, metrics: publicMetrics(m) });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
  }
  res.flushHeaders?.();

  const flush = () => {
    const maybeFlush = (res as { flush?: () => void }).flush;
    if (typeof maybeFlush === "function") maybeFlush.call(res);
  };

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
    flush();
  };

  send("step", { node: "system", step: "Starting agent graph...", requestId });

  const heartbeat = setInterval(() => {
    if (res.writableEnded) return;
    res.write(`: keepalive ${Date.now()}\n\n`);
    flush();
  }, 3000);

  try {
    let last: Record<string, unknown> = {};
    let streamedAnswer = "";
    let sentTrace = 0;
    for await (const update of streamAgent(question, memorySummary)) {
      last = { ...last, ...flattenUpdate(update) };
      const trace = (last.trace as TraceEvent[] | undefined) ?? [];
      for (let i = sentTrace; i < trace.length; i++) {
        send("step", { node: trace[i].node, step: trace[i].step, detail: trace[i].detail });
      }
      sentTrace = trace.length;
      const draft = typeof last.draftAnswer === "string" ? last.draftAnswer : "";
      if (draft && draft !== streamedAnswer) {
        if (streamedAnswer && !draft.startsWith(streamedAnswer)) {
          send("token", { reset: true });
          streamedAnswer = "";
        }
        const next = draft.slice(streamedAnswer.length);
        const chunk = 180;
        for (let i = 0; i < next.length; i += chunk) {
          send("token", { delta: next.slice(i, i + chunk) });
        }
        streamedAnswer = draft;
      }
    }

    const answer = String(last.draftAnswer ?? "");
    await saveTurns(sessionId, [...turns, { q: question, a: answer.slice(0, 2000) }]);
    const m = metricsFrom(last, started, question, requestId);
    logRequestMetrics(m);

    send("done", {
      requestId,
      sessionId,
      answer,
      citations: last.citations ?? [],
      trace: last.trace ?? [],
      subQuestions: last.subQuestions ?? [],
      criticVerdict: last.criticVerdict ?? null,
      webError: last.webError ?? "",
      metrics: publicMetrics(m),
    });
  } catch (err) {
    send("error", { message: err instanceof Error ? err.message : "query failed" });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

function flattenUpdate(update: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const value of Object.values(update)) {
    if (value && typeof value === "object") Object.assign(merged, value);
  }
  return merged;
}

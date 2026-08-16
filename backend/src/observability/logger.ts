import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  transport:
    process.env.NODE_ENV === "production"
      ? undefined
      : {
          target: "pino-pretty",
          options: { colorize: true, translateTime: "SYS:standard" },
        },
});

export type RequestMetrics = {
  requestId: string;
  query?: string;
  promptTokens: number;
  completionTokens: number;
  llmCalls?: number;
  toolCalls: number;
  latencyMs: number;
  iterations: number;
  retrievalCount?: number;
  webSearchCount?: number;
  cacheHits?: number;
  cacheMisses?: number;
  errors?: string[];
  estimatedCostUsd?: number;
};

export function logRequestMetrics(metrics: RequestMetrics): void {
  logger.info({
    msg: "request_metrics",
    requestId: metrics.requestId,
    query: metrics.query?.slice(0, 240),
    llmCalls: metrics.llmCalls ?? 0,
    toolCalls: metrics.toolCalls,
    promptTokens: metrics.promptTokens,
    completionTokens: metrics.completionTokens,
    tokens: (metrics.promptTokens ?? 0) + (metrics.completionTokens ?? 0),
    latencyMs: metrics.latencyMs,
    iterations: metrics.iterations,
    retrievalCount: metrics.retrievalCount ?? 0,
    webSearchCount: metrics.webSearchCount ?? 0,
    cacheHits: metrics.cacheHits ?? 0,
    cacheMisses: metrics.cacheMisses ?? 0,
    errors: metrics.errors ?? [],
    estimatedCostUsd: metrics.estimatedCostUsd,
  });
}

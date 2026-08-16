import { EventEmitter } from "node:events";
import express from "express";
import cors, { type CorsOptions } from "cors";
import fs from "node:fs";
import { config, assertRuntimeSecrets } from "./config.js";
import { logger } from "./observability/logger.js";
import { pingCache } from "./cache/redis.js";
import { pingQdrant, collectionCount } from "./retrieval/qdrant.js";
import { localCount, localCorpusStats } from "./retrieval/store.js";
import { documentsRouter } from "./routes/documents.js";
import "./routes/seed.js";
import { queryRouter } from "./routes/query.js";
import { evalRouter } from "./routes/eval.js";
import { waitForInfra } from "./infra.js";
import { listenOnPort } from "./listen.js";
import { langfuseEnabled } from "./observability/langfuse.js";

EventEmitter.defaultMaxListeners = 32;

fs.mkdirSync(config.uploadsDir, { recursive: true });

const allowedOrigins = new Set(
  [config.webOrigin, "http://localhost:3000", "http://127.0.0.1:3000"].filter(Boolean),
);

function corsOrigin(origin: string | undefined, cb: (err: Error | null, allow?: boolean | string) => void) {
  if (!origin) {
    cb(null, true);
    return;
  }
  try {
    const host = new URL(origin).hostname;
    const ok =
      allowedOrigins.has(origin) ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      /^192\.168\.\d+\.\d+$/.test(host) ||
      /^10\.\d+\.\d+\.\d+$/.test(host);
    cb(null, ok ? origin : false);
  } catch {
    cb(null, false);
  }
}

const corsOptions: CorsOptions = {
  origin: corsOrigin,
  credentials: true,
  methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "Accept", "Cache-Control"],
  exposedHeaders: ["Content-Type", "Cache-Control"],
  maxAge: 86400,
};

const app = express();
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(express.json({ limit: "2mb" }));

app.get("/health", async (_req, res) => {
  const [qdrant, cache, localChunks, corpus, qdrantChunks] = await Promise.all([
    pingQdrant(),
    pingCache(),
    localCount(),
    localCorpusStats(),
    collectionCount(),
  ]);
  const chunks = qdrantChunks ?? corpus.chunks ?? localChunks;
  res.json({
    ok: true,
    qdrant,
    cache,
    localChunks,
    documents: corpus.documents,
    chunks,
    files: corpus.files,
    indexReady: chunks > 0 && (qdrant || !config.requireQdrant),
    embeddingProvider: config.embeddingProvider,
    embeddingDim: config.embeddingDim,
    qdrantUrl: config.qdrantUrl,
    requireQdrant: config.requireQdrant,
    maxCriticIterations: config.maxCriticIterations,
    langfuse: langfuseEnabled(),
    missingSecrets: assertRuntimeSecrets(),
    retrieval: {
      dense: true,
      bm25: true,
      hybrid: true,
      rerank: true,
      web: Boolean(config.tavilyApiKey),
    },
  });
});

app.use("/api/documents", documentsRouter);
app.use("/api/query", queryRouter);
app.use("/api/eval", evalRouter);

void waitForInfra()
  .then(() => listenOnPort(app, config.port, "0.0.0.0"))
  .catch((err) => {
    logger.error({ err }, "infra_startup_failed");
    process.exit(1);
  });

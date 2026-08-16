import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
dotenv.config({ path: path.join(root, ".env") });
dotenv.config();

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(`Missing environment variable: ${name}`);
  }
  return value;
}

const openaiApiKey = process.env.OPENAI_API_KEY ?? "";
const embeddingProvider = (process.env.EMBEDDING_PROVIDER ?? "minilm").toLowerCase();

export const config = {
  port: Number(process.env.PORT ?? 3001),
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:3000",
  openaiApiKey,
  openrouterApiKey: process.env.OPENROUTER_API_KEY ?? "",
  openaiBaseUrl: process.env.OPENAI_BASE_URL ?? (process.env.OPENROUTER_API_KEY ? "https://openrouter.ai/api/v1" : ""),
  plannerModel: process.env.OPENAI_PLANNER_MODEL ?? "openrouter/free",
  criticModel: process.env.OPENAI_CRITIC_MODEL ?? "openrouter/free",
  synthesizerModel: process.env.OPENAI_SYNTHESIZER_MODEL ?? "openrouter/free",
  embeddingModel: process.env.OPENAI_EMBEDDING_MODEL ?? "text-embedding-3-small",
  embeddingProvider: embeddingProvider === "openai" ? "openai" : "minilm",
  embeddingDim: embeddingProvider === "openai" ? 1536 : 384,
  tavilyApiKey: process.env.TAVILY_API_KEY ?? "",
  cohereApiKey: process.env.COHERE_API_KEY ?? "",
  qdrantUrl: process.env.QDRANT_URL ?? "http://127.0.0.1:6333",
  qdrantCollection: process.env.QDRANT_COLLECTION ?? "deepdesk_chunks",
  redisUrl: process.env.REDIS_URL ?? "redis://127.0.0.1:6379",
  requireQdrant: process.env.REQUIRE_QDRANT === "true",
  offlineLlm: process.env.EVAL_OFFLINE === "true",
  maxCriticIterations: Number(process.env.MAX_CRITIC_ITERATIONS ?? 2),
  costCeilingUsd: Number(process.env.COST_CEILING_USD ?? 0.5),
  langfusePublicKey: process.env.LANGFUSE_PUBLIC_KEY ?? "",
  langfuseSecretKey: process.env.LANGFUSE_SECRET_KEY ?? "",
  langfuseBaseUrl: process.env.LANGFUSE_BASE_URL ?? "https://cloud.langfuse.com",
  memoryCharBudget: Number(process.env.MEMORY_CHAR_BUDGET ?? 2500),
  uploadsDir: path.join(path.dirname(fileURLToPath(import.meta.url)), "../uploads"),
  sampleDocsDir: path.join(root, "data/sample-docs"),
  indexDir: path.join(root, "data/index"),
};

export function assertRuntimeSecrets(): string[] {
  const missing: string[] = [];
  if (!config.openaiApiKey && !config.openrouterApiKey) missing.push("OPENAI_API_KEY or OPENROUTER_API_KEY");
  if (!config.tavilyApiKey) missing.push("TAVILY_API_KEY");
  return missing;
}

void required;

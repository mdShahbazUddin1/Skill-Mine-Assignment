import OpenAI from "openai";
import { config } from "./config.js";

export function llmClient(): OpenAI {
  const usingOpenRouter = Boolean(config.openrouterApiKey) || config.openaiBaseUrl.includes("openrouter.ai");
  const apiKey = usingOpenRouter ? config.openrouterApiKey || config.openaiApiKey : config.openaiApiKey;
  return new OpenAI({
    apiKey,
    timeout: 45_000,
    baseURL: usingOpenRouter ? config.openaiBaseUrl || "https://openrouter.ai/api/v1" : undefined,
    defaultHeaders: usingOpenRouter
      ? {
          "HTTP-Referer": config.webOrigin,
          "X-Title": "DeepDesk",
        }
      : undefined,
  });
}

export function hasLlmKey(): boolean {
  if (config.offlineLlm) return false;
  return Boolean(config.openrouterApiKey || config.openaiApiKey);
}

export function extractJsonObject(raw: string): string {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .replace(/^\s*User Safety:\s*\w+\s*/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) return cleaned.slice(start, end + 1);
  return cleaned;
}

export async function chatText(params: {
  model: string;
  system: string;
  user: string;
  temperature?: number;
}): Promise<{ content: string; promptTokens: number; completionTokens: number }> {
  const client = llmClient();
  const res = await client.chat.completions.create({
    model: params.model,
    temperature: params.temperature ?? 0.2,
    messages: [
      { role: "system", content: params.system },
      { role: "user", content: params.user },
    ],
  });
  const raw = res.choices[0]?.message?.content ?? "";
  const content = raw
    .replace(/^\s*User Safety:\s*\w+\s*/gim, "")
    .replace(/^```(?:json|text)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return {
    content,
    promptTokens: res.usage?.prompt_tokens ?? 0,
    completionTokens: res.usage?.completion_tokens ?? 0,
  };
}

export async function chatJson(params: {
  model: string;
  system: string;
  user: string;
  temperature?: number;
}): Promise<{ content: string; promptTokens: number; completionTokens: number }> {
  const client = llmClient();
  const jsonMode = !params.model.includes("openrouter/free") && !params.model.includes(":free");
  const res = await client.chat.completions.create({
    model: params.model,
    temperature: params.temperature ?? 0,
    ...(jsonMode ? { response_format: { type: "json_object" as const } } : {}),
    messages: [
      { role: "system", content: `${params.system}\n\nOutput a single JSON object only. No prefixes, no markdown.` },
      { role: "user", content: params.user },
    ],
  });
  return {
    content: extractJsonObject(res.choices[0]?.message?.content ?? "{}"),
    promptTokens: res.usage?.prompt_tokens ?? 0,
    completionTokens: res.usage?.completion_tokens ?? 0,
  };
}

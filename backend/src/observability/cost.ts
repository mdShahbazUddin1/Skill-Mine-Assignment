const RATES: Record<string, { in: number; out: number }> = {
  "gpt-4o-mini": { in: 0.15 / 1_000_000, out: 0.6 / 1_000_000 },
  "gpt-4o": { in: 2.5 / 1_000_000, out: 10 / 1_000_000 },
  "text-embedding-3-small": { in: 0.02 / 1_000_000, out: 0 },
};

export function estimateUsd(model: string, promptTokens: number, completionTokens: number): number {
  if (model.includes(":free") || model === "openrouter/free") return 0;
  const rate = RATES[model] ?? RATES["gpt-4o-mini"];
  return promptTokens * rate.in + completionTokens * rate.out;
}

import { z } from "zod";

export const plannerSchema = z.object({
  refuse: z.boolean().optional().default(false),
  subQuestions: z
    .array(
      z.object({
        q: z.string().min(1),
        source: z.enum(["private", "web", "both"]),
      }),
    )
    .default([]),
});

export const criticSchema = z.object({
  pass: z.boolean(),
  faithfulnessScore: z.number().min(0).max(1).optional(),
  citationScore: z.number().min(0).max(1).optional(),
  relevanceScore: z.number().min(0).max(1).optional(),
  issues: z.array(z.string()).optional().default([]),
  uncitedClaims: z.array(z.string()).default([]),
  unsupportedCitations: z.array(z.string()).default([]),
  notes: z.string().default(""),
});

export const synthesizerSchema = z.object({
  answer: z.string().min(1),
  used: z.array(z.number()).optional(),
});

export function parseJson<T>(schema: z.ZodType<T>, raw: string): T {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  const slice = start >= 0 && end > start ? raw.slice(start, end + 1) : raw;
  const parsed: unknown = JSON.parse(slice);
  return schema.parse(parsed);
}

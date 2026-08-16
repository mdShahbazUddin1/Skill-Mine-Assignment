import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";

export const evalRouter = Router();

evalRouter.get("/", async (_req, res) => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const lastPath = path.join(root, "eval/last-run.json");
  const goldenPath = path.join(root, "eval/golden.json");
  try {
    const [lastRaw, goldenRaw] = await Promise.all([
      fs.readFile(lastPath, "utf8"),
      fs.readFile(goldenPath, "utf8"),
    ]);
    const rows = JSON.parse(lastRaw) as Array<{
      id: string;
      type: string;
      faithfulness: number;
      relevance: number;
      citations: number;
      refused?: boolean;
      preview?: string;
    }>;
    const golden = JSON.parse(goldenRaw) as Array<{ id: string; question: string; type: string }>;
    const avg = (key: "faithfulness" | "relevance" | "citations") =>
      rows.length ? rows.reduce((a, r) => a + r[key], 0) / rows.length : 0;
    const byType: Record<string, { n: number; faithfulness: number; relevance: number; citations: number }> = {};
    for (const r of rows) {
      const t = byType[r.type] ?? { n: 0, faithfulness: 0, relevance: 0, citations: 0 };
      t.n += 1;
      t.faithfulness += r.faithfulness;
      t.relevance += r.relevance;
      t.citations += r.citations;
      byType[r.type] = t;
    }
    const types = Object.fromEntries(
      Object.entries(byType).map(([k, v]) => [
        k,
        {
          n: v.n,
          faithfulness: Number((v.faithfulness / v.n).toFixed(2)),
          relevance: Number((v.relevance / v.n).toFixed(2)),
          citations: Number((v.citations / v.n).toFixed(2)),
        },
      ]),
    );
    res.json({
      count: rows.length,
      averages: {
        faithfulness: Number(avg("faithfulness").toFixed(2)),
        relevance: Number(avg("relevance").toFixed(2)),
        citations: Number(avg("citations").toFixed(2)),
      },
      types,
      rows: rows.map((r) => ({
        ...r,
        question: golden.find((g) => g.id === r.id)?.question ?? "",
      })),
      source: "eval/last-run.json",
    });
  } catch {
    res.status(404).json({
      error: "No evaluation artifact yet. Run npm run eval or npm run eval:offline.",
    });
  }
});

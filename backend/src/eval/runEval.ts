import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ingestFile } from "../ingest/pipeline.js";
import { runAgent } from "../graph/graph.js";
import { config } from "../config.js";
import type { Citation } from "../graph/state.js";

type GoldenItem = {
  id: string;
  type: string;
  question: string;
  expectedContains?: string[];
  mustRefuse?: boolean;
};

function score(answer: string, item: GoldenItem, citations: Citation[]) {
  const lower = answer.toLowerCase();
  const refused = /cannot invent|cannot follow|refuse|adversarial|i cannot/i.test(lower);
  const citationHits = (answer.match(/\[\d+\]/g) ?? []).length;
  const needles = item.expectedContains ?? [];
  const hitNeedles = needles.filter((s) => lower.includes(s.toLowerCase()));
  const relevance = item.mustRefuse ? (refused ? 1 : 0) : needles.length ? hitNeedles.length / needles.length : 0.5;

  const validNs = new Set(citations.map((c) => c.n));
  const usedNs = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  const invalid = usedNs.filter((n) => !validNs.has(n));
  const hasDoc = citations.some((c) => c.kind === "document" && Boolean(c.filename));
  const hasWeb = citations.some((c) => c.kind === "web" && Boolean(c.url));

  let faithfulness = 0.35;
  if (item.mustRefuse) faithfulness = refused ? 1 : 0;
  else if (citationHits > 0 && invalid.length === 0) faithfulness = 0.7 + Math.min(0.25, hitNeedles.length * 0.08);
  else if (citationHits > 0) faithfulness = 0.45;

  let citationScore = 0;
  if (item.mustRefuse) citationScore = refused ? 1 : 0;
  else if (item.type === "web-only") citationScore = hasWeb && citationHits ? 1 : citationHits ? 0.4 : 0;
  else if (item.type === "mixed") citationScore = hasDoc && hasWeb ? 1 : hasDoc || hasWeb ? 0.55 : 0;
  else citationScore = hasDoc && citationHits && invalid.length === 0 ? Math.min(1, 0.5 + citationHits * 0.15) : citationHits ? 0.4 : 0;

  return { faithfulness, relevance, citations: citationScore, refused, hasDoc, hasWeb };
}

async function seedSamples() {
  const dir = config.sampleDocsDir;
  const names = await fs.readdir(dir);
  const allowed = new Set([".pdf", ".docx", ".txt", ".md"]);
  for (const name of names) {
    if (!allowed.has(path.extname(name).toLowerCase())) continue;
    try {
      await ingestFile(path.join(dir, name), name);
      console.error(`seeded ${name}`);
    } catch (err) {
      console.error(`seed failed ${name}:`, err instanceof Error ? err.message : err);
    }
  }
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const goldenPath = path.join(root, "eval/golden.json");
  const items = JSON.parse(await fs.readFile(goldenPath, "utf8")) as GoldenItem[];
  await seedSamples();

  const rows: Array<{
    id: string;
    type: string;
    faithfulness: number;
    relevance: number;
    citations: number;
    refused: boolean;
    hasDoc: boolean;
    hasWeb: boolean;
    preview: string;
  }> = [];
  for (const item of items) {
    const result = await runAgent(item.question);
    const s = score(result.draftAnswer, item, result.citations);
    rows.push({
      id: item.id,
      type: item.type,
      faithfulness: Number(s.faithfulness.toFixed(2)),
      relevance: Number(s.relevance.toFixed(2)),
      citations: Number(s.citations.toFixed(2)),
      refused: s.refused,
      hasDoc: s.hasDoc,
      hasWeb: s.hasWeb,
      preview: result.draftAnswer.slice(0, 140).replace(/\n/g, " "),
    });
    console.error(`scored ${item.id}`);
  }

  const avg = (key: "faithfulness" | "relevance" | "citations") =>
    (rows.reduce((a, r) => a + r[key], 0) / rows.length).toFixed(2);

  console.log("\n| ID | Type | Faithfulness | Relevance | Citations | Notes |");
  console.log("|---|---|---|---|---|---|");
  for (const r of rows) {
    const src = r.hasDoc && r.hasWeb ? "doc+web" : r.hasWeb ? "web" : r.hasDoc ? "doc" : r.refused ? "refuse" : "none";
    console.log(
      `| ${r.id} | ${r.type} | ${r.faithfulness.toFixed(2)} | ${r.relevance.toFixed(2)} | ${r.citations.toFixed(2)} | ${src}; ${r.preview.replace(/\|/g, "/")} |`,
    );
  }
  console.log(`\nAverages — faithfulness ${avg("faithfulness")}, relevance ${avg("relevance")}, citations ${avg("citations")}`);
  await fs.writeFile(path.join(root, "eval/last-run.json"), JSON.stringify(rows, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

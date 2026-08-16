import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { ingestFile } from "../ingest/pipeline.js";
import { documentsRouter } from "./documents.js";

documentsRouter.post("/seed", async (_req, res) => {
  const dir = config.sampleDocsDir;
  const names = await fs.readdir(dir);
  const allowed = new Set([".pdf", ".docx", ".txt", ".md"]);
  const results = [];
  for (const name of names) {
    if (!allowed.has(path.extname(name).toLowerCase())) continue;
    try {
      results.push(await ingestFile(path.join(dir, name), name));
    } catch (err) {
      results.push({ filename: name, error: err instanceof Error ? err.message : "failed" });
    }
  }
  res.json({ documents: results });
});

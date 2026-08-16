import crypto from "node:crypto";
import fs from "node:fs/promises";
import { chunkDocument } from "./chunker.js";
import { parseDocument } from "./parsers.js";
import { embedTexts } from "./embedder.js";
import { sanitizeDocumentText } from "./injection.js";
import { toSparseVector } from "../retrieval/sparse.js";
import { upsertChunks } from "../retrieval/store.js";
import { logger } from "../observability/logger.js";

function idFrom(text: string): string {
  const h = crypto.createHash("sha256").update(text).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function ingestFile(
  filePath: string,
  displayName?: string,
): Promise<{
  filename: string;
  chunks: number;
  docId: string;
  flagged: boolean;
  backend: "qdrant" | "local";
}> {
  const stat = await fs.stat(filePath);
  if (!stat.size) throw new Error("Empty file");

  const parsed = await parseDocument(filePath, displayName);
  const docId = idFrom(parsed.filename);
  let flagged = false;
  parsed.pages = parsed.pages.map((p) => {
    const clean = sanitizeDocumentText(p.text);
    flagged = flagged || clean.flagged;
    return { ...p, text: clean.text };
  });
  const chunks = chunkDocument(parsed);
  if (!chunks.length) throw new Error("No extractable text");

  const dense = await embedTexts(chunks.map((c) => c.text));

  const result = await upsertChunks(
    chunks.map((c, i) => ({
      id: idFrom(`${parsed.filename}:${c.chunkIndex}:${c.text}`),
      dense: dense[i],
      sparse: toSparseVector(c.text),
      payload: {
        text: c.text,
        filename: parsed.filename,
        page: c.page,
        section: c.section,
        chunkIndex: c.chunkIndex,
        docId,
        sourceType: "document",
      },
    })),
  );

  logger.info({ filename: parsed.filename, chunks: chunks.length, docId, flagged, backend: result.backend }, "ingest_complete");
  return { filename: parsed.filename, chunks: chunks.length, docId, flagged, backend: result.backend };
}

import express, { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { config } from "../config.js";
import { ingestFile } from "../ingest/pipeline.js";
import { logger } from "../observability/logger.js";

fs.mkdirSync(config.uploadsDir, { recursive: true });

const upload = multer({
  dest: config.uploadsDir,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = [".pdf", ".docx", ".txt", ".md"].includes(path.extname(file.originalname).toLowerCase());
    cb(null, ok);
  },
});

export const documentsRouter = Router();

documentsRouter.post("/", upload.array("files", 12) as unknown as express.RequestHandler, async (req, res) => {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) {
    res.status(400).json({ error: "Upload one or more PDF, DOCX, TXT, or Markdown files" });
    return;
  }

  const results = [];
  for (const file of files) {
    const ext = path.extname(file.originalname).toLowerCase() || "";
    const target = `${file.path}${ext}`;
    fs.renameSync(file.path, target);
    try {
      const ingested = await ingestFile(target, file.originalname);
      results.push(ingested);
    } catch (err) {
      logger.error({ err, file: file.originalname }, "ingest_failed");
      results.push({ filename: file.originalname, error: err instanceof Error ? err.message : "ingest failed" });
    } finally {
      try {
        fs.unlinkSync(target);
      } catch {
        /* temp upload already gone */
      }
    }
  }
  res.json({ documents: results });
});

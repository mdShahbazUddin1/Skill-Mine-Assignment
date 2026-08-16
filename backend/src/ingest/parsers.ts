import fs from "node:fs/promises";
import path from "node:path";
import mammoth from "mammoth";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { ParsedDoc } from "./chunker.js";

function normalizeExtractedText(text: string): string {
  const collapsed = text.replace(/\b(?:[A-Za-z]\s+){2,}[A-Za-z]\b/g, (m) => m.replace(/\s+/g, ""));
  return collapsed.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
}

async function parsePdf(filePath: string, filename: string): Promise<ParsedDoc> {
  const buffer = await fs.readFile(filePath);
  const pdf = await getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;

  const pages: Array<{ page: number; text: string }> = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const text = content.items.map((item) => ("str" in item ? item.str : "")).join(" ");
    const normalized = normalizeExtractedText(text);
    if (normalized) pages.push({ page: i, text: normalized });
  }
  return { filename, pages: pages.length ? pages : [{ page: 1, text: "" }] };
}

async function parseDocx(filePath: string, filename: string): Promise<ParsedDoc> {
  const buffer = await fs.readFile(filePath);
  const { value } = await mammoth.convertToHtml({ buffer });
  const sections = value
    .split(/<h[1-3][^>]*>/i)
    .map((block, i) => {
      const headingMatch = block.match(/^([^<]+)/);
      const section = i === 0 ? "body" : headingMatch?.[1]?.trim() || `section-${i}`;
      const text = block.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      return { section, text };
    })
    .filter((s) => s.text);
  return { filename, pages: sections };
}

async function parsePlain(filePath: string, filename: string): Promise<ParsedDoc> {
  const text = await fs.readFile(filePath, "utf8");
  const parts = filename.endsWith(".md")
    ? text.split(/^#{1,3} /m).map((block, i) => {
        const lines = block.split("\n");
        const section = i === 0 ? "intro" : lines[0]?.trim() || `section-${i}`;
        return { section, text: block.trim() };
      })
    : [{ section: "body", text }];
  return { filename, pages: parts.filter((p) => p.text) };
}

export async function parseDocument(filePath: string, displayName?: string): Promise<ParsedDoc> {
  const filename = displayName || path.basename(filePath);
  const ext = path.extname(filename).toLowerCase() || path.extname(filePath).toLowerCase();
  if (ext === ".pdf") return parsePdf(filePath, filename);
  if (ext === ".docx") return parseDocx(filePath, filename);
  if (ext === ".txt" || ext === ".md") return parsePlain(filePath, filename);
  throw new Error(`Unsupported file type: ${ext || "unknown"}`);
}

export type ParsedDoc = {
  filename: string;
  pages: Array<{ page?: number; section?: string; text: string }>;
};

export function chunkDocument(doc: ParsedDoc, maxChars = 1800, overlap = 200) {
  const chunks: Array<{ text: string; filename: string; page?: number; section?: string; chunkIndex: number }> = [];
  let chunkIndex = 0;

  for (const part of doc.pages) {
    const text = part.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (text.length <= maxChars) {
      chunks.push({ text, filename: doc.filename, page: part.page, section: part.section, chunkIndex: chunkIndex++ });
      continue;
    }
    let start = 0;
    while (start < text.length) {
      const end = Math.min(start + maxChars, text.length);
      chunks.push({
        text: text.slice(start, end),
        filename: doc.filename,
        page: part.page,
        section: part.section,
        chunkIndex: chunkIndex++,
      });
      if (end === text.length) break;
      start = end - overlap;
    }
  }
  return chunks;
}

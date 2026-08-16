/** Tiny hashing BM25-style sparse encoder so hybrid search works without extra services. */
const VOCAB_MOD = 2 ** 18;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

export function toSparseVector(text: string): { indices: number[]; values: number[] } {
  const tokens = tokenize(text);
  const tf = new Map<number, number>();
  for (const token of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < token.length; i++) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const index = Math.abs(hash) % VOCAB_MOD;
    tf.set(index, (tf.get(index) ?? 0) + 1);
  }
  const indices = [...tf.keys()].sort((a, b) => a - b);
  const values = indices.map((i) => {
    const freq = tf.get(i) ?? 1;
    return 1 + Math.log(freq);
  });
  return { indices, values };
}

export type SourceKind = "private" | "web" | "both";

export type AgentNodeName = "planner" | "retriever" | "synthesizer" | "critic" | "system";

export type SubQuestion = {
  q: string;
  source: SourceKind;
};

export type RetrievedChunk = {
  id: string;
  text: string;
  filename?: string;
  page?: number;
  section?: string;
  url?: string;
  title?: string;
  score: number;
  kind: "document" | "web";
  docId?: string;
  chunkIndex?: number;
  sourceType?: "document" | "web";
};

export type Citation = {
  n: number;
  kind: "document" | "web";
  filename?: string;
  page?: number;
  section?: string;
  url?: string;
  title?: string;
  snippet: string;
  docId?: string;
};

export type TraceEvent = {
  node: AgentNodeName;
  step: string;
  detail?: string;
  at: string;
};

export type CriticVerdict = {
  pass: boolean;
  faithfulnessScore: number;
  citationScore: number;
  relevanceScore: number;
  issues: string[];
  uncitedClaims: string[];
  unsupportedCitations: string[];
  notes: string;
};

export type AgentState = {
  question: string;
  refuse: boolean;
  subQuestions: SubQuestion[];
  docHits: RetrievedChunk[];
  webHits: RetrievedChunk[];
  rerankedHits: RetrievedChunk[];
  draftAnswer: string;
  citations: Citation[];
  criticVerdict: CriticVerdict | null;
  iteration: number;
  trace: TraceEvent[];
  promptTokens: number;
  completionTokens: number;
  toolCalls: number;
  llmCalls: number;
  estimatedCostUsd: number;
  memorySummary: string;
  webError: string;
  errors: string[];
  cacheHits: number;
  cacheMisses: number;
  retrievalCount: number;
  webSearchCount: number;
};

export function traceEvent(node: AgentNodeName, step: string, detail?: string): TraceEvent {
  return { node, step, detail, at: new Date().toISOString() };
}

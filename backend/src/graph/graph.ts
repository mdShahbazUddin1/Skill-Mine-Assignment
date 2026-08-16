import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { config } from "../config.js";
import { plannerNode } from "./nodes/planner.js";
import { retrieverNode } from "./nodes/retriever.js";
import { synthesizerNode } from "./nodes/synthesizer.js";
import { criticNode } from "./nodes/critic.js";
import { langfuseCallbacks } from "../observability/langfuse.js";
import type { AgentState, Citation, CriticVerdict, RetrievedChunk, SubQuestion, TraceEvent } from "./state.js";

const GraphState = Annotation.Root({
  question: Annotation<string>(),
  refuse: Annotation<boolean>({ reducer: (_, v) => v, default: () => false }),
  subQuestions: Annotation<SubQuestion[]>({ reducer: (_, v) => v, default: () => [] }),
  docHits: Annotation<RetrievedChunk[]>({ reducer: (_, v) => v, default: () => [] }),
  webHits: Annotation<RetrievedChunk[]>({ reducer: (_, v) => v, default: () => [] }),
  rerankedHits: Annotation<RetrievedChunk[]>({ reducer: (_, v) => v, default: () => [] }),
  draftAnswer: Annotation<string>({ reducer: (_, v) => v, default: () => "" }),
  citations: Annotation<Citation[]>({ reducer: (_, v) => v, default: () => [] }),
  criticVerdict: Annotation<CriticVerdict | null>({ reducer: (_, v) => v, default: () => null }),
  iteration: Annotation<number>({ reducer: (_, v) => v, default: () => 0 }),
  trace: Annotation<TraceEvent[]>({ reducer: (_, v) => v, default: () => [] }),
  promptTokens: Annotation<number>({ reducer: (_, v) => v, default: () => 0 }),
  completionTokens: Annotation<number>({ reducer: (_, v) => v, default: () => 0 }),
  toolCalls: Annotation<number>({ reducer: (_, v) => v, default: () => 0 }),
  llmCalls: Annotation<number>({ reducer: (_, v) => v, default: () => 0 }),
  estimatedCostUsd: Annotation<number>({ reducer: (_, v) => v, default: () => 0 }),
  memorySummary: Annotation<string>({ reducer: (_, v) => v, default: () => "" }),
  webError: Annotation<string>({ reducer: (_, v) => v, default: () => "" }),
  errors: Annotation<string[]>({ reducer: (_, v) => v, default: () => [] }),
  cacheHits: Annotation<number>({ reducer: (_, v) => v, default: () => 0 }),
  cacheMisses: Annotation<number>({ reducer: (_, v) => v, default: () => 0 }),
  retrievalCount: Annotation<number>({ reducer: (_, v) => v, default: () => 0 }),
  webSearchCount: Annotation<number>({ reducer: (_, v) => v, default: () => 0 }),
});

export function routeAfterPlanner(state: { refuse: boolean }): "retriever" | "synthesizer" {
  return state.refuse ? "synthesizer" : "retriever";
}

export function routeAfterCritic(state: {
  criticVerdict: { pass: boolean } | null;
  iteration: number;
}): "retriever" | typeof END {
  const failed = state.criticVerdict && !state.criticVerdict.pass;
  if (failed && state.iteration < config.maxCriticIterations) return "retriever";
  return END;
}

const compiled = new StateGraph(GraphState)
  .addNode("planner", plannerNode)
  .addNode("retriever", retrieverNode)
  .addNode("synthesizer", synthesizerNode)
  .addNode("critic", criticNode)
  .addEdge(START, "planner")
  .addConditionalEdges("planner", routeAfterPlanner, {
    retriever: "retriever",
    synthesizer: "synthesizer",
  })
  .addEdge("retriever", "synthesizer")
  .addEdge("synthesizer", "critic")
  .addConditionalEdges("critic", routeAfterCritic, {
    retriever: "retriever",
    [END]: END,
  })
  .compile();

export async function runAgent(question: string, memorySummary = ""): Promise<AgentState> {
  const lf = await langfuseCallbacks();
  try {
    const result = await compiled.invoke(
      { question, memorySummary },
      { callbacks: lf.handlers as never[], runName: "deepdesk-query" },
    );
    return result as AgentState;
  } finally {
    await lf.flush();
  }
}

export async function* streamAgent(question: string, memorySummary = "") {
  const lf = await langfuseCallbacks();
  try {
    const stream = await compiled.stream(
      { question, memorySummary },
      { streamMode: "updates", callbacks: lf.handlers as never[], runName: "deepdesk-query" },
    );
    for await (const update of stream) {
      yield update;
    }
  } finally {
    await lf.flush();
  }
}

import { config } from "../../config.js";
import { logger } from "../../observability/logger.js";
import { estimateUsd } from "../../observability/cost.js";
import { chatJson, hasLlmKey } from "../../llm.js";
import { criticSchema, parseJson } from "../schemas.js";
import { traceEvent, type AgentState, type CriticVerdict } from "../state.js";

const CRITIC_PROMPT = `You are the Critic for DeepDesk.
Check faithfulness (claims supported by retrieved snippets), citation correctness (each [n] matches a provided source and supports the claim), citation completeness (factual sentences have [n]), relevance (answers the user question), and grounding (no unsupported model knowledge).
Reject if any factual sentence lacks [n], a citation id is missing, a snippet does not support the claim, or facts are invented.
Pass refusals that correctly decline adversarial or out-of-scope requests.
Return JSON:
{ "pass": boolean, "faithfulnessScore": 0-1, "citationScore": 0-1, "relevanceScore": 0-1, "issues": string[], "uncitedClaims": string[], "unsupportedCitations": string[], "notes": string }`;

export function uncitedFactualSentences(answer: string): string[] {
  return answer.split(/(?<=[.!?])\s+/).filter((s) => {
    const t = s.trim();
    if (!t) return false;
    if (/\[\d+\]/.test(t)) return false;
    if (/^\(/.test(t)) return false;
    if (/these passages from the indexed/i.test(t)) return false;
    if (/limitation: citation critic/i.test(t)) return false;
    if (/do not know|don't know|insufficient|cannot invent|cannot follow|stopped: estimated cost|no matching passages/i.test(t)) {
      return false;
    }
    if ((t.match(/[A-Za-z]/g) ?? []).length < 12) return false;
    return true;
  });
}

export function invalidCitationNumbers(answer: string, citations: { n: number }[]): number[] {
  const valid = new Set(citations.map((c) => c.n));
  const nums = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  return [...new Set(nums.filter((n) => !valid.has(n)))];
}

export function heuristicVerdict(state: AgentState): CriticVerdict {
  if (state.refuse) {
    return {
      pass: true,
      faithfulnessScore: 1,
      citationScore: 1,
      relevanceScore: 1,
      issues: [],
      uncitedClaims: [],
      unsupportedCitations: [],
      notes: "Refusal accepted",
    };
  }
  const uncited = uncitedFactualSentences(state.draftAnswer);
  const badNums = invalidCitationNumbers(state.draftAnswer, state.citations);
  const hasCite = /\[\d+\]/.test(state.draftAnswer);
  const citationScore = badNums.length ? 0.4 : hasCite ? 1 : state.draftAnswer.length < 40 ? 0.7 : 0.5;
  const faithfulnessScore = uncited.length ? Math.max(0.2, 0.7 - uncited.length * 0.15) : hasCite ? 0.92 : 0.55;
  const qTokens = state.question.toLowerCase().split(/\W+/).filter((t) => t.length > 3);
  const hay = state.draftAnswer.toLowerCase();
  const overlap = qTokens.length ? qTokens.filter((t) => hay.includes(t)).length / qTokens.length : 0.5;
  const relevanceScore = Number(Math.min(1, 0.4 + overlap * 0.6).toFixed(2));
  const issues = [
    ...uncited.map((s) => `Uncited claim: ${s.slice(0, 120)}`),
    ...badNums.map((n) => `Citation [${n}] is not a provided source`),
  ];
  return {
    pass: uncited.length === 0 && badNums.length === 0,
    faithfulnessScore: Number(faithfulnessScore.toFixed(2)),
    citationScore: Number(citationScore.toFixed(2)),
    relevanceScore,
    issues,
    uncitedClaims: uncited,
    unsupportedCitations: badNums.map((n) => `[${n}] is not a provided source`),
    notes: uncited.length || badNums.length
      ? `Heuristic critic: uncited=${uncited.length} invalidRefs=${badNums.join(",")}`
      : "Heuristic critic pass",
  };
}

function withScores(parsed: {
  pass: boolean;
  faithfulnessScore?: number;
  citationScore?: number;
  relevanceScore?: number;
  issues?: string[];
  uncitedClaims?: string[];
  unsupportedCitations?: string[];
  notes?: string;
}, fallback: CriticVerdict): CriticVerdict {
  return {
    pass: parsed.pass,
    faithfulnessScore: parsed.faithfulnessScore ?? fallback.faithfulnessScore,
    citationScore: parsed.citationScore ?? fallback.citationScore,
    relevanceScore: parsed.relevanceScore ?? fallback.relevanceScore,
    issues: parsed.issues?.length ? parsed.issues : fallback.issues,
    uncitedClaims: parsed.uncitedClaims ?? [],
    unsupportedCitations: parsed.unsupportedCitations ?? [],
    notes: parsed.notes ?? "",
  };
}

export async function criticNode(state: AgentState): Promise<Partial<AgentState>> {
  const iteration = state.iteration + 1;
  const trace = [
    ...state.trace,
    traceEvent(
      "critic",
      "Verifying citations...",
      state.refuse
        ? "Checking refusal"
        : `Reviewing draft · ${state.citations.length} sources · iteration ${iteration} / ${config.maxCriticIterations}`,
    ),
  ];

  const heuristic = heuristicVerdict(state);
  const freeModel = config.criticModel.includes(":free") || config.criticModel === "openrouter/free";
  let criticVerdict = heuristic;
  let llmCalls = state.llmCalls;
  let promptTokens = state.promptTokens;
  let completionTokens = state.completionTokens;
  let estimatedCostUsd = state.estimatedCostUsd;

  if (!state.refuse && hasLlmKey() && !freeModel) {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await chatJson({
          model: config.criticModel,
          system: CRITIC_PROMPT,
          user: JSON.stringify({
            question: state.question,
            answer: state.draftAnswer,
            citations: state.citations,
          }),
          temperature: 0,
        });
        llmCalls += 1;
        promptTokens += res.promptTokens;
        completionTokens += res.completionTokens;
        estimatedCostUsd += estimateUsd(config.criticModel, res.promptTokens, res.completionTokens);
        criticVerdict = withScores(parseJson(criticSchema, res.content), heuristic);
        lastErr = undefined;
        break;
      } catch (err) {
        lastErr = err;
        logger.warn({ err, attempt }, "critic_parse_retry");
      }
    }
    if (lastErr) {
      logger.warn({ err: lastErr }, "critic_failed");
      criticVerdict = heuristic;
      trace.push(traceEvent("critic", "Critic structured output failed", "Using heuristic critic"));
    }
  }

  const willRetry = !criticVerdict.pass && iteration < config.maxCriticIterations;
  if (criticVerdict.pass) {
    trace.push(
      traceEvent(
        "critic",
        "Critic passed...",
        `Faithfulness ${criticVerdict.faithfulnessScore} · citations ${criticVerdict.citationScore} · iteration ${iteration} / ${config.maxCriticIterations}`,
      ),
    );
    trace.push(traceEvent("critic", "Final answer ready"));
  } else if (willRetry) {
    trace.push(traceEvent("critic", "Grounding insufficient", criticVerdict.notes.slice(0, 240)));
    trace.push(
      traceEvent("critic", "Routing back to Retriever", `Iteration ${iteration} / ${config.maxCriticIterations}`),
    );
  } else {
    trace.push(
      traceEvent(
        "critic",
        "Max iterations — returning best grounded answer",
        `Iteration ${iteration} / ${config.maxCriticIterations}`,
      ),
    );
  }

  const limitation =
    !criticVerdict.pass && !willRetry && !state.refuse
      ? `${state.draftAnswer}\n\nLimitation: the citation critic did not fully pass after ${config.maxCriticIterations} iteration(s); this is the best grounded draft.`
      : state.draftAnswer;

  return {
    criticVerdict,
    iteration,
    draftAnswer: limitation,
    llmCalls,
    promptTokens,
    completionTokens,
    estimatedCostUsd,
    trace,
  };
}

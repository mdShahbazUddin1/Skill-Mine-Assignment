"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

export type Citation = {
  n: number;
  kind: "document" | "web";
  filename?: string;
  page?: number;
  section?: string;
  url?: string;
  title?: string;
  snippet: string;
};

export type Trace = { node?: string; step: string; detail?: string };
export type HistoryTurn = { q: string; a: string };
export type Metrics = {
  latencyMs: number;
  llmCalls: number;
  toolCalls: number;
  tokens: number;
  iterations: number;
  maxIterations: number;
  cache: string;
  retrievalCount: number;
  webSearchCount: number;
  estimatedCostUsd: number;
};

export type SubQuestion = { q: string; source: string };

type DeskSession = {
  sid: string;
  question: string;
  steps: Trace[];
  answer: string;
  citations: Citation[];
  activeCite: Citation | null;
  status: string;
  history: HistoryTurn[];
  metrics: Metrics | null;
  subQuestions: SubQuestion[];
  setSid: (v: string) => void;
  setQuestion: (v: string) => void;
  setSteps: (v: Trace[] | ((prev: Trace[]) => Trace[])) => void;
  setAnswer: (v: string) => void;
  setCitations: (v: Citation[]) => void;
  setActiveCite: (v: Citation | null) => void;
  setStatus: (v: string) => void;
  setHistory: (v: HistoryTurn[] | ((prev: HistoryTurn[]) => HistoryTurn[])) => void;
  setMetrics: (v: Metrics | null) => void;
  setSubQuestions: (v: SubQuestion[]) => void;
  resetRun: () => void;
};

const DeskSessionContext = createContext<DeskSession | null>(null);

function newSid() {
  return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `sess-${Date.now()}`;
}

export function DeskSessionProvider({ children }: { children: ReactNode }) {
  const [sid, setSid] = useState(newSid);
  const [question, setQuestion] = useState("");
  const [steps, setSteps] = useState<Trace[]>([]);
  const [answer, setAnswer] = useState("");
  const [citations, setCitations] = useState<Citation[]>([]);
  const [activeCite, setActiveCite] = useState<Citation | null>(null);
  const [status, setStatus] = useState("Idle");
  const [history, setHistory] = useState<HistoryTurn[]>([]);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [subQuestions, setSubQuestions] = useState<SubQuestion[]>([]);

  const value = useMemo<DeskSession>(
    () => ({
      sid,
      question,
      steps,
      answer,
      citations,
      activeCite,
      status,
      history,
      metrics,
      subQuestions,
      setSid,
      setQuestion,
      setSteps,
      setAnswer,
      setCitations,
      setActiveCite,
      setStatus,
      setHistory,
      setMetrics,
      setSubQuestions,
      resetRun: () => {
        setQuestion("");
        setSteps([]);
        setAnswer("");
        setCitations([]);
        setActiveCite(null);
        setMetrics(null);
        setSubQuestions([]);
        setHistory([]);
        setStatus("New conversation");
      },
    }),
    [sid, question, steps, answer, citations, activeCite, status, history, metrics, subQuestions],
  );

  return <DeskSessionContext.Provider value={value}>{children}</DeskSessionContext.Provider>;
}

export function useDeskSession() {
  const ctx = useContext(DeskSessionContext);
  if (!ctx) throw new Error("useDeskSession must be used inside DeskSessionProvider");
  return ctx;
}

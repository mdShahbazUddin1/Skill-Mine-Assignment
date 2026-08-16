"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  useDeskSession,
  type Citation,
  type Metrics,
  type Trace,
} from "./desk-session";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:3001";

function apiFetch(path: string, init?: RequestInit) {
  return fetch(`${API}${path}`, { credentials: "include", ...init });
}

type RetrievalCaps = { dense: boolean; bm25: boolean; hybrid: boolean; rerank: boolean; web: boolean };

const DEMOS = [
  "Compare Acme's internal equipment stipend with public workplace equipment guidance and identify any gaps.",
  "How many remote days per week are full-time engineers allowed after probation?",
  "For a P1 incident, how quickly must Acme notify Security, and when must customers be informed?",
];

export default function Home() {
  const desk = useDeskSession();
  const {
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
    resetRun,
  } = desk;

  const [ingestBusy, setIngestBusy] = useState(false);
  const [queryBusy, setQueryBusy] = useState(false);
  const [filesLabel, setFilesLabel] = useState("No files selected");
  const [healthLine, setHealthLine] = useState("Checking backend…");
  const [docs, setDocs] = useState(0);
  const [chunks, setChunks] = useState(0);
  const [indexReady, setIndexReady] = useState(false);
  const [caps, setCaps] = useState<RetrievalCaps>({ dense: true, bm25: true, hybrid: true, rerank: true, web: false });

  useEffect(() => {
    refreshHealth();
  }, []);

  function refreshHealth() {
    fetch(`${API}/health`, { credentials: "include" })
      .then((r) => r.json())
      .then((h) => {
        setDocs(Number(h.documents ?? 0));
        setChunks(Number(h.chunks ?? h.localChunks ?? 0));
        setIndexReady(Boolean(h.indexReady));
        if (h.retrieval) setCaps(h.retrieval as RetrievalCaps);
        const secrets = (h.missingSecrets as string[] | undefined)?.length
          ? ` missing ${h.missingSecrets.join(", ")}`
          : "";
        const lf = h.langfuse ? " · Langfuse on" : "";
        setHealthLine(
          `Qdrant ${h.qdrant ? "ON" : "OFF"} · cache ${h.cache}${lf}${secrets}`,
        );
      })
      .catch(() => setHealthLine("Backend unreachable on :3001"));
  }

  const rendered = useMemo(() => renderCitations(answer, (n) => {
    const hit = citations.find((c) => c.n === n);
    if (hit) setActiveCite(hit);
  }), [answer, citations]);

  const graphGroups = useMemo(() => groupTrace(steps), [steps]);

  async function onUpload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem("files") as HTMLInputElement;
    if (!input.files?.length) return;
    const body = new FormData();
    for (const file of Array.from(input.files)) body.append("files", file);
    setStatus("Ingesting documents...");
    setIngestBusy(true);
    try {
      const res = await apiFetch("/api/documents", { method: "POST", body });
      const json = (await res.json()) as {
        error?: string;
        documents?: Array<{ filename?: string; error?: string; chunks?: number }>;
      };
      if (!res.ok) {
        setStatus(json.error ?? "Upload failed");
        return;
      }
      const failed = json.documents?.filter((d) => d.error) ?? [];
      const ok = json.documents?.filter((d) => !d.error) ?? [];
      setStatus(
        failed.length
          ? `Indexed ${ok.length}; failed ${failed.map((f) => f.filename).join(", ")}`
          : `Indexed ${ok.length} file(s)`,
      );
      setFilesLabel(`${ok.length} ingested`);
      refreshHealth();
    } catch {
      setStatus("Upload failed — is the backend running on :3001?");
    } finally {
      setIngestBusy(false);
    }
  }

  async function seed() {
    setStatus("Seeding sample documents...");
    setIngestBusy(true);
    try {
      const res = await apiFetch("/api/documents/seed", { method: "POST" });
      const json = (await res.json()) as {
        documents?: Array<{ backend?: string; error?: string }>;
      };
      const n = json.documents?.filter((d) => !d.error).length ?? 0;
      const backend = json.documents?.find((d) => d.backend)?.backend ?? "local";
      setStatus(`Seeded ${n} sample docs (${backend} index)`);
      refreshHealth();
    } catch {
      setStatus("Seed failed — start the backend, then try again");
    } finally {
      setIngestBusy(false);
    }
  }

  async function newChat() {
    const previous = sid;
    const next = crypto.randomUUID();
    setSid(next);
    resetRun();
    await apiFetch("/api/query/reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: previous }),
    }).catch(() => undefined);
  }

  async function onAsk(e: FormEvent) {
    e.preventDefault();
    if (!question.trim() || queryBusy) return;
    const asked = question.trim();
    setQueryBusy(true);
    setSteps([]);
    setAnswer("");
    setCitations([]);
    setActiveCite(null);
    setMetrics(null);
    setSubQuestions([]);
    setStatus("Starting agent graph...");

    try {
      const res = await apiFetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: asked, stream: true, sessionId: sid }),
      });

      if (!res.body) {
        setStatus("No response body");
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalAnswer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          const event = part.match(/^event: (.+)$/m)?.[1];
          const dataLine = part.match(/^data: (.+)$/m)?.[1];
          if (!event || !dataLine) continue;
          let data: Record<string, unknown>;
          try {
            data = JSON.parse(dataLine) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (event === "step") {
            setSteps((prev) => [
              ...prev,
              { node: data.node as string | undefined, step: String(data.step ?? ""), detail: data.detail as string | undefined },
            ]);
            setStatus(String(data.step ?? "Working..."));
          }
          if (event === "token") {
            if (data.reset) {
              finalAnswer = "";
              setAnswer("");
            }
            if (typeof data.delta === "string") {
              finalAnswer += data.delta;
              setAnswer(finalAnswer);
            } else if (typeof data.text === "string") {
              finalAnswer = data.text;
              setAnswer(finalAnswer);
            }
          }
          if (event === "done") {
            finalAnswer = String(data.answer ?? finalAnswer);
            setAnswer(finalAnswer);
            setCitations((data.citations as Citation[]) ?? []);
            setSubQuestions((data.subQuestions as Array<{ q: string; source: string }>) ?? []);
            const met = data.metrics as Metrics | undefined;
            if (met) setMetrics(met);
            setStatus(
              met
                ? `Done in ${(met.latencyMs / 1000).toFixed(1)}s · ${met.iterations}/${met.maxIterations} iterations`
                : "Done",
            );
            setHistory((prev) => [...prev, { q: asked, a: finalAnswer.slice(0, 280) }].slice(-8));
            setQuestion("");
          }
          if (event === "error") setStatus(String(data.message ?? "Query failed"));
        }
      }
    } catch {
      setStatus("Query failed — is the backend running?");
    } finally {
      setQueryBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-7xl gap-8 px-6 py-10 lg:grid-cols-[260px_1fr_320px]">
      <aside className="space-y-6 border-r border-[#2a3340] pr-6">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c4a574]">RESEARCH DESK</p>
          <h1 className="serif mt-2 text-3xl">DeepDesk</h1>
          <p className="mt-2 text-sm text-[#8b97a8]">
            Multi-source RAG with planner, hybrid retrieval, synthesis, and a citation critic.
          </p>
          <p className="mt-3 text-xs text-[#8b97a8]">{healthLine}</p>
        </div>

        <div>
          <p className="text-xs uppercase tracking-wider text-[#8b97a8]">Private corpus</p>
          <dl className="mt-2 space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-[#8b97a8]">Documents</dt><dd>{docs}</dd></div>
            <div className="flex justify-between"><dt className="text-[#8b97a8]">Chunks</dt><dd>{chunks}</dd></div>
            <div className="flex justify-between">
              <dt className="text-[#8b97a8]">Vector index</dt>
              <dd className={indexReady ? "text-[#c4a574]" : "text-[#8b97a8]"}>{indexReady ? "Ready" : "Empty"}</dd>
            </div>
          </dl>
        </div>

        <div>
          <p className="text-xs uppercase tracking-wider text-[#8b97a8]">Retrieval</p>
          <ul className="mt-2 space-y-1 text-sm">
            <Cap label="Dense search" on={caps.dense} />
            <Cap label="BM25 search" on={caps.bm25} />
            <Cap label="Hybrid fusion" on={caps.hybrid} />
            <Cap label="Reranking" on={caps.rerank} />
            <Cap label="Web search" on={caps.web} />
          </ul>
        </div>

        <form onSubmit={onUpload} className="space-y-3">
          <label className="block text-xs uppercase tracking-wider text-[#8b97a8]">Upload</label>
          <input
            name="files"
            type="file"
            multiple
            accept=".pdf,.docx,.txt,.md"
            disabled={ingestBusy}
            onChange={(e) => setFilesLabel(`${e.target.files?.length ?? 0} selected`)}
            className="block w-full text-sm file:mr-3 file:rounded file:border-0 file:bg-[#c4a574] file:px-3 file:py-1 file:text-[#0e1116]"
          />
          <p className="text-xs text-[#8b97a8]">{filesLabel}</p>
          <button
            disabled={ingestBusy}
            className="w-full rounded border border-[#2a3340] px-3 py-2 text-sm hover:border-[#c4a574] disabled:opacity-50"
          >
            {ingestBusy ? "Indexing…" : "Upload & index"}
          </button>
        </form>
        <button
          type="button"
          onClick={seed}
          disabled={ingestBusy}
          className="w-full rounded bg-[#c4a574] px-3 py-2 text-sm font-medium text-[#0e1116] disabled:opacity-50"
        >
          {ingestBusy ? "Indexing…" : "Load sample docs"}
        </button>
        <button
          type="button"
          onClick={newChat}
          className="w-full rounded border border-[#2a3340] px-3 py-2 text-sm hover:border-[#c4a574]"
        >
          New conversation
        </button>
        <Link href="/eval" className="block w-full rounded border border-[#2a3340] px-3 py-2 text-center text-sm hover:border-[#c4a574]">
          Evaluation
        </Link>
        {history.length ? (
          <div>
            <p className="text-xs uppercase tracking-wider text-[#8b97a8]">Memory</p>
            <ol className="mt-2 space-y-2 text-xs text-[#8b97a8]">
              {history.map((h, i) => (
                <li key={`${h.q}-${i}`} className="border-l border-[#2a3340] pl-2">
                  <div className="text-[#e8edf5]">{h.q}</div>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </aside>

      <section className="flex min-h-[70vh] flex-col">
        <div className="mb-3 flex flex-wrap gap-2">
          {DEMOS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setQuestion(q)}
              className="rounded border border-[#2a3340] px-2 py-1 text-left text-xs text-[#8b97a8] hover:border-[#c4a574] hover:text-[#e8edf5]"
            >
              {q.slice(0, 72)}{q.length > 72 ? "…" : ""}
            </button>
          ))}
        </div>
        <form onSubmit={onAsk} className="flex gap-3">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={queryBusy}
            placeholder="Ask a research question across private docs and the web…"
            className="flex-1 rounded border border-[#2a3340] bg-[#161b22] px-4 py-3 outline-none focus:border-[#c4a574] disabled:opacity-60"
          />
          <button
            disabled={queryBusy || !question.trim()}
            className="rounded bg-[#e8edf5] px-5 py-3 text-sm font-medium text-[#0e1116] disabled:opacity-50"
          >
            {queryBusy ? "Running" : "Ask"}
          </button>
        </form>

        <p className="mt-3 text-xs uppercase tracking-wider text-[#8b97a8]">{status}</p>
        {subQuestions.length ? (
          <p className="mt-1 text-xs text-[#8b97a8]">
            Plan: {subQuestions.map((s) => `${s.source}`).join(" · ")}
          </p>
        ) : null}

        <article className="mt-6 flex-1 rounded border border-[#2a3340] bg-[#161b22] p-6 leading-7">
          <h2 className="serif mb-3 text-xl">Research answer</h2>
          <div className="whitespace-pre-wrap">
            {rendered.length ? rendered : <span className="text-[#8b97a8]">Cited answer will stream here.</span>}
          </div>
        </article>

        {citations.length ? (
          <div className="mt-4 rounded border border-[#2a3340] p-4">
            <h3 className="text-xs uppercase tracking-wider text-[#8b97a8]">Retrieved evidence</h3>
            <ol className="mt-2 space-y-2 text-sm">
              {citations.map((c) => (
                <li key={c.n}>
                  <button type="button" onClick={() => setActiveCite(c)} className="text-left hover:text-[#c4a574]">
                    <span className="text-[#c4a574]">[{c.n}]</span> {labelFor(c)}
                    <div className="text-xs text-[#8b97a8]">{c.snippet.slice(0, 160)}{c.snippet.length > 160 ? "…" : ""}</div>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </section>

      <aside className="space-y-6">
        <div>
          <h2 className="serif text-xl">Agent graph</h2>
          <ol className="mt-3 space-y-3 text-sm text-[#8b97a8]">
            {graphGroups.map((g, i) => (
              <li key={`${g.name}-${i}`} className="border-l-2 border-[#c4a574] pl-3">
                <div className="text-[#e8edf5]">
                  {g.mark} {g.name}
                </div>
                {g.lines.map((line, j) => (
                  <div key={j} className="text-xs">{line}</div>
                ))}
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h2 className="serif text-xl">Source</h2>
          {activeCite ? (
            <div className="mt-3 rounded border border-[#2a3340] bg-[#161b22] p-4 text-sm">
              <p className="text-[#c4a574]">[{activeCite.n}] {activeCite.kind === "web" ? (activeCite.title || "Web source") : (activeCite.filename ?? "document")}</p>
              <p className="mt-1 text-xs uppercase tracking-wider text-[#8b97a8]">
                {activeCite.kind === "web" ? "Web source" : "Private document"}
              </p>
              {activeCite.kind === "document" ? (
                <p className="mt-1 text-xs text-[#8b97a8]">
                  {activeCite.page ? `Page ${activeCite.page}` : ""}
                  {activeCite.page && activeCite.section ? " · " : ""}
                  {activeCite.section ? `Section ${activeCite.section}` : ""}
                </p>
              ) : null}
              {activeCite.url ? (
                <a className="mt-2 inline-block text-[#c4a574] underline" href={activeCite.url} target="_blank">
                  {activeCite.url}
                </a>
              ) : null}
              <p className="mt-3 text-xs uppercase tracking-wider text-[#8b97a8]">Relevant snippet</p>
              <p className="mt-1 text-[#8b97a8]">“{activeCite.snippet}”</p>
            </div>
          ) : (
            <p className="mt-3 text-sm text-[#8b97a8]">Click a citation marker to inspect the snippet.</p>
          )}
        </div>
        {metrics ? (
          <div>
            <h2 className="serif text-xl">Run metrics</h2>
            <dl className="mt-3 space-y-1 text-sm">
              <Row k="Latency" v={`${(metrics.latencyMs / 1000).toFixed(1)}s`} />
              <Row k="LLM calls" v={String(metrics.llmCalls)} />
              <Row k="Tool calls" v={String(metrics.toolCalls)} />
              <Row k="Tokens" v={metrics.tokens.toLocaleString()} />
              <Row k="Iterations" v={`${metrics.iterations} / ${metrics.maxIterations}`} />
              <Row k="Cache" v={metrics.cache} />
              <Row k="Retrieved" v={String(metrics.retrievalCount)} />
              <Row k="Web searches" v={String(metrics.webSearchCount)} />
            </dl>
          </div>
        ) : null}
      </aside>
    </main>
  );
}

function Cap({ label, on }: { label: string; on: boolean }) {
  return (
    <li className="flex justify-between">
      <span>{label}</span>
      <span className={on ? "text-[#c4a574]" : "text-[#8b97a8]"}>{on ? "✓" : "—"}</span>
    </li>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-[#8b97a8]">{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

function labelFor(c: Citation) {
  if (c.kind === "web") return c.title || c.url || "web";
  return `${c.filename ?? "document"}${c.page ? ` · p.${c.page}` : ""}${c.section ? ` · ${c.section}` : ""}`;
}

function nodeTitle(node?: string) {
  if (node === "planner") return "Planner";
  if (node === "retriever") return "Retriever";
  if (node === "synthesizer") return "Synthesizer";
  if (node === "critic") return "Critic";
  return "System";
}

function groupTrace(steps: Trace[]) {
  const groups: Array<{ name: string; mark: string; lines: string[] }> = [];
  for (const s of steps) {
    const name = nodeTitle(s.node);
    const line = s.detail ? `${s.step} — ${s.detail}` : s.step;
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.lines.push(line);
    else {
      const warn = /insufficient|failed|degraded|max iterations/i.test(`${s.step} ${s.detail ?? ""}`);
      const retry = /routing back/i.test(s.step);
      groups.push({
        name,
        mark: retry ? "↻" : warn ? "⚠" : "✓",
        lines: [line],
      });
    }
  }
  return groups;
}

function renderCitations(text: string, onClick: (n: number) => void) {
  if (!text) return [];
  const parts = text.split(/(\[\d+\])/g);
  return parts.map((part, i) => {
    const m = part.match(/^\[(\d+)\]$/);
    if (!m) return <span key={i}>{part}</span>;
    const n = Number(m[1]);
    return (
      <button
        key={i}
        type="button"
        onClick={() => onClick(n)}
        className="mx-0.5 inline rounded bg-[#c4a574]/20 px-1 text-[#c4a574]"
      >
        [{n}]
      </button>
    );
  });
}

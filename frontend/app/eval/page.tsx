"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:3001";

type Row = {
  id: string;
  type: string;
  faithfulness: number;
  relevance: number;
  citations: number;
  question?: string;
  preview?: string;
};

type Payload = {
  count: number;
  averages: { faithfulness: number; relevance: number; citations: number };
  types: Record<string, { n: number; faithfulness: number; relevance: number; citations: number }>;
  rows: Row[];
  source: string;
  error?: string;
};

export default function EvalPage() {
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    fetch(`${API}/api/eval`, { credentials: "include" })
      .then(async (r) => {
        const json = (await r.json()) as Payload;
        if (!r.ok) throw new Error(json.error ?? "eval unavailable");
        setData(json);
      })
      .catch((e: Error) => setErr(e.message));
  }, []);

  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <Link href="/" className="text-sm text-[#c4a574]">← DeepDesk</Link>
      <h1 className="serif mt-4 text-4xl">DeepDesk Evaluation</h1>
      <p className="mt-2 text-sm text-[#8b97a8]">
        Scores from the last harness run (`eval/last-run.json`). Re-run with `npm run eval` or `npm run eval:offline`.
      </p>
      {err ? <p className="mt-6 text-sm text-[#c4a574]">{err}</p> : null}
      {data ? (
        <>
          <p className="mt-6 text-sm text-[#8b97a8]">{data.count} golden questions · source {data.source}</p>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            <Stat label="Faithfulness" value={data.averages.faithfulness} />
            <Stat label="Relevance" value={data.averages.relevance} />
            <Stat label="Citation accuracy" value={data.averages.citations} />
          </div>
          <h2 className="serif mt-10 text-2xl">Question type</h2>
          <table className="mt-4 w-full text-left text-sm">
            <thead className="text-[#8b97a8]">
              <tr>
                <th className="py-2">Type</th>
                <th>n</th>
                <th>Faithfulness</th>
                <th>Relevance</th>
                <th>Citation</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(data.types).map(([type, v]) => (
                <tr key={type} className="border-t border-[#2a3340]">
                  <td className="py-2 capitalize">{type.replace("-", " ")}</td>
                  <td>{v.n}</td>
                  <td>{v.faithfulness.toFixed(2)}</td>
                  <td>{v.relevance.toFixed(2)}</td>
                  <td>{v.citations.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2 className="serif mt-10 text-2xl">Golden set</h2>
          <ol className="mt-4 space-y-3 text-sm">
            {data.rows.map((r) => (
              <li key={r.id} className="rounded border border-[#2a3340] p-3">
                <div className="text-[#c4a574]">{r.id} · {r.type}</div>
                <div className="mt-1">{r.question}</div>
                <div className="mt-1 text-xs text-[#8b97a8]">
                  F {r.faithfulness.toFixed(2)} · R {r.relevance.toFixed(2)} · C {r.citations.toFixed(2)}
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : !err ? (
        <p className="mt-6 text-sm text-[#8b97a8]">Loading evaluation artifact…</p>
      ) : null}
    </main>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded border border-[#2a3340] bg-[#161b22] p-4">
      <div className="text-xs uppercase tracking-wider text-[#8b97a8]">{label}</div>
      <div className="serif mt-2 text-3xl">{value.toFixed(2)}</div>
    </div>
  );
}

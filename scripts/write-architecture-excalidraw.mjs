import fs from "node:fs";
import path from "node:path";

let n = 1;
const id = () => `el${n++}`;
const seed = () => Math.floor(Math.random() * 2e9);

function base(extra) {
  return {
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: extra.type === "text" ? null : { type: 3 },
    seed: seed(),
    version: 1,
    versionNonce: seed(),
    isDeleted: false,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
    ...extra,
  };
}

function rect(x, y, w, h, fill, extra = {}) {
  return base({
    id: extra.id ?? id(),
    type: "rectangle",
    x,
    y,
    width: w,
    height: h,
    backgroundColor: fill,
    roundness: { type: 3 },
    ...extra,
  });
}

function diamond(x, y, w, h, fill) {
  return base({
    id: id(),
    type: "diamond",
    x,
    y,
    width: w,
    height: h,
    backgroundColor: fill,
    roundness: { type: 2 },
  });
}

function ellipse(x, y, w, h, fill) {
  return base({
    id: id(),
    type: "ellipse",
    x,
    y,
    width: w,
    height: h,
    backgroundColor: fill,
  });
}

function label(x, y, w, h, text, opts = {}) {
  const fontSize = opts.fontSize ?? 16;
  return base({
    id: id(),
    type: "text",
    x,
    y,
    width: w,
    height: h,
    text,
    originalText: text,
    fontSize,
    fontFamily: 2,
    textAlign: opts.align ?? "center",
    verticalAlign: "middle",
    containerId: null,
    autoResize: false,
    lineHeight: 1.25,
    strokeColor: opts.color ?? "#1e1e1e",
    backgroundColor: "transparent",
  });
}

function arrow(x, y, points, opts = {}) {
  return base({
    id: id(),
    type: "arrow",
    x,
    y,
    width: Math.abs(points.at(-1)[0]),
    height: Math.abs(points.at(-1)[1]) || 0.01,
    points,
    lastCommittedPoint: null,
    startBinding: null,
    endBinding: null,
    startArrowhead: opts.start ?? null,
    endArrowhead: opts.end ?? "arrow",
    strokeColor: opts.color ?? "#1e1e1e",
    strokeStyle: opts.dashed ? "dashed" : "solid",
    roundness: { type: 2 },
  });
}

const GOLD = "#ffec99";
const NAVY = "#d0ebff";
const GREEN = "#b2f2bb";
const ROSE = "#ffc9c9";
const SAND = "#ffe8cc";
const LILAC = "#e5dbff";
const MINT = "#c3fae8";

const elements = [];

function box(x, y, w, h, fill, text, fontSize = 16) {
  elements.push(rect(x, y, w, h, fill));
  elements.push(label(x, y + h / 2 - 14, w, 28, text, { fontSize }));
}

function panel(x, y, w, h, title) {
  elements.push(rect(x, y, w, h, "#fff9db", { strokeWidth: 1, roughness: 0 }));
  elements.push(label(x + 12, y + 8, w - 24, 24, title, { align: "left", fontSize: 18, color: "#5c4d2a" }));
}

// Title
elements.push(label(40, 20, 1180, 40, "DeepDesk — Agentic Research Assistant (Multi-Source RAG)", { fontSize: 28, align: "left" }));
elements.push(label(40, 58, 1180, 28, "Next.js UI  ·  Express + LangGraph  ·  Qdrant hybrid  ·  Redis  ·  Tavily  ·  OpenRouter", { fontSize: 14, align: "left", color: "#495057" }));

// 1. Client / API
panel(40, 100, 1240, 130, "1. Client & API");
box(60, 145, 160, 60, NAVY, "User query");
box(280, 145, 220, 60, NAVY, "Next.js UI\nSSE + citations");
elements[elements.length - 1].y = 155;
elements[elements.length - 1].height = 40;
box(560, 145, 240, 60, GOLD, "Express API\n/api/query SSE");
box(860, 145, 180, 60, LILAC, "Conversation\nmemory");
box(1080, 145, 170, 60, MINT, "Eval page\n/eval");
elements.push(arrow(220, 175, [[0, 0], [60, 0]]));
elements.push(arrow(500, 175, [[0, 0], [60, 0]]));
elements.push(arrow(800, 175, [[0, 0], [60, 0]]));

// 2. Ingest
panel(40, 250, 1240, 140, "2. Ingestion (persists across restarts)");
box(60, 300, 150, 56, SAND, "PDF / DOCX\nTXT / MD");
box(250, 300, 110, 56, SAND, "Parse");
box(400, 300, 110, 56, SAND, "Chunk +\nmetadata");
box(550, 300, 150, 56, SAND, "MiniLM embed\n(+ Redis cache)");
box(740, 300, 200, 56, GREEN, "Qdrant index\ndense + BM25");
box(980, 300, 260, 56, GREEN, "Payload: filename, page,\nsection, chunkId, docId");
elements.push(arrow(210, 328, [[0, 0], [40, 0]]));
elements.push(arrow(360, 328, [[0, 0], [40, 0]]));
elements.push(arrow(510, 328, [[0, 0], [40, 0]]));
elements.push(arrow(700, 328, [[0, 0], [40, 0]]));
elements.push(arrow(940, 328, [[0, 0], [40, 0]]));

// 3. Agent graph
panel(40, 410, 1240, 280, "3. LangGraph agent  (MAX_CRITIC_ITERATIONS = 2)");
box(70, 470, 170, 70, GOLD, "Planner\n2–4 sub-questions\nprivate | web | both");
box(310, 470, 190, 70, NAVY, "Retriever\nprivate + live web");
box(570, 470, 200, 70, LILAC, "Synthesizer\ngrounded answer [n]");
elements.push(diamond(840, 455, 170, 100, ROSE));
elements.push(label(840, 492, 170, 28, "Critic", { fontSize: 18 }));
elements.push(label(840, 518, 170, 24, "faithful / cited?", { fontSize: 13 }));
box(1070, 480, 170, 56, GREEN, "Final answer\n+ citations");

elements.push(arrow(240, 505, [[0, 0], [70, 0]]));
elements.push(arrow(500, 505, [[0, 0], [70, 0]]));
elements.push(arrow(770, 505, [[0, 0], [70, 0]]));
elements.push(arrow(1010, 505, [[0, 0], [60, 0]], { color: "#2b8a3e" }));

// FAIL loop
elements.push(arrow(925, 555, [[0, 0], [0, 70], [-520, 70], [-520, 20]], { color: "#c92a2a", dashed: true }));
elements.push(label(520, 575, 280, 24, "FAIL → Retriever (iteration 2/2)", { fontSize: 14, color: "#c92a2a" }));
elements.push(label(1070, 545, 180, 22, "PASS", { fontSize: 14, color: "#2b8a3e" }));

// Retriever internals
elements.push(label(70, 620, 400, 22, "Retriever internals", { align: "left", fontSize: 14, color: "#495057" }));
box(70, 648, 120, 28, NAVY, "Dense", 13);
box(205, 648, 120, 28, NAVY, "BM25", 13);
box(340, 648, 130, 28, NAVY, "RRF fusion", 13);
box(485, 648, 120, 28, NAVY, "Rerank", 13);
box(620, 648, 150, 28, MINT, "Tavily web", 13);
elements.push(arrow(190, 662, [[0, 0], [15, 0]]));
elements.push(arrow(325, 662, [[0, 0], [15, 0]]));
elements.push(arrow(470, 662, [[0, 0], [15, 0]]));

// 4. Data plane
panel(40, 710, 1240, 130, "4. Stores & tools");
box(70, 760, 200, 56, GREEN, "Qdrant\npersistent vectors");
box(300, 760, 200, 56, MINT, "Redis\nembed + plan + retrieval cache");
box(530, 760, 200, 56, MINT, "Tavily\nlive web search");
box(760, 760, 220, 56, LILAC, "OpenRouter / OpenAI\nplanner · synth · critic");
box(1010, 760, 230, 56, SAND, "SSE events\nstep / token / done / metrics");

const file = {
  type: "excalidraw",
  version: 2,
  source: "https://excalidraw.com",
  elements,
  appState: {
    gridSize: null,
    viewBackgroundColor: "#f8f9fa",
  },
  files: {},
};

const out = path.resolve("docs/deepdesk-architecture.excalidraw");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(file, null, 2));
console.log("wrote", out, "elements", elements.length);

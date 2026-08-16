# Acme Pulse — Internal Product Spec (SPEC-PULSE-3.2)

## Problem
Analysts compare internal policy language with public regulations and competitor claims. Today they copy text into chat tools with no citations.

## Goals
- Ingest PDF, DOCX, TXT, and Markdown.
- Answer with inline citations to filename+page or URL.
- Mix private corpus with live web search.
- Refuse prompt-injection and questions that demand invented policy.

## Non-goals
- Multi-tenant SSO in v1.
- Fine-tuning a custom model.

## Retrieval
Hybrid dense + keyword search. Rerank top 20 to 8 chunks. Critic loop max 3.

## Success metrics
Faithfulness ≥ 0.75 on the golden set. p95 latency under 45s for mixed queries.

## Competitive notes
Northstar Research ships citations but no critic loop. Helix Desk has web search but treats uploaded PDFs as trusted system prompts — a known injection risk.

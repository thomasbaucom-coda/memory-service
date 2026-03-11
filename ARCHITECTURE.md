# Two-Tier Memory Service API — Architecture Plan

## Overview

A two-tier persistent memory system for agentic CSM (Customer Success Management) workflows. Combines a **structured layer** (SQL) for account metadata, health scores, renewal dates, and commitments with a **semantic layer** (vector embeddings) for conversation history, meeting notes, and contextual knowledge.

When a CSM asks "what did we promise Acme last quarter?", the agent retrieves from both layers, fuses results via Reciprocal Rank Fusion, and synthesizes a comprehensive answer with citations.

---

## Tech Stack

| Layer | Choice | Evidence |
|-------|--------|----------|
| **Database** | PostgreSQL 17 + pgvector + pgvectorscale | 471 QPS at 50M vectors, 28ms p95 latency at 99% recall. Single DB for both tiers. |
| **Embeddings** | Voyage-3.5-lite | +6.34% retrieval quality vs OpenAI v3-large at 1/5 price (~$0.02/M tokens), 1024 dims |
| **API Framework** | Hono + Zod + @hono/zod-openapi | 3-4x Express speed, cross-runtime (Node/Bun/Edge), auto OpenAPI spec |
| **Background Jobs** | Trigger.dev v4 | Self-hostable (Apache 2.0), no timeouts, event-driven + cron |
| **Queue (ingestion)** | BullMQ + Redis | Rate limiting, priority queues, parent-child jobs. Proven at scale. |
| **ORM** | Drizzle | Type-safe, lightweight, great migration tooling |
| **Deployment** | Railway (API + Postgres) | Simplest DX; Render as alternative for native worker primitives |
| **Local Dev** | Docker Compose | pgvector/pgvector:pg17 + Redis + API |
| **LLM (extraction)** | Claude Sonnet 4.6 (real-time) + Haiku 4.5 (classification) + Batch API (bulk) | ~$0.005/email, ~$0.06/transcript. ~$10-60/day at 1K docs/day |
| **Scale Escape Hatch** | Turbopuffer | When >50M vectors. Used by Cursor, Notion, Linear. 10-100x cheaper than in-memory vector DBs. |

---

## Architecture Diagram

```
┌──────────────── Data Sources ────────────────┐
│  Gmail  │  Slack  │  Coda  │  Calendar  │ Gong │
└────┬────┴────┬────┴───┬────┴─────┬──────┴──┬──┘
     │         │        │          │         │
     ▼         ▼        ▼          ▼         ▼
┌─────────────────────────────────────────────────┐
│              Source Adapters                      │
│  Normalize to MemoryDocument                     │
│  (source, account_id, timestamp, raw_text,       │
│   participants, metadata)                        │
└──────────────────┬──────────────────────────────┘
                   │
                   ▼
┌─────────────────────────────────────────────────┐
│         BullMQ Async Pipeline (Redis)            │
│                                                  │
│  ┌─────────┐  ┌───────────┐  ┌──────────────┐  │
│  │ ingest  │→ │ extract   │→ │ embed+store   │  │
│  │ (fast)  │  │ (Claude)  │  │ (Voyage+PG)   │  │
│  └─────────┘  └───────────┘  └──────────────┘  │
│       │              │               │           │
│       │         ┌────▼────┐    ┌─────▼─────┐    │
│       │         │ entity  │    │ graph     │    │
│       │         │ resolve │    │ update    │    │
│       │         └─────────┘    └───────────┘    │
└──────────────────┬──────────────────────────────┘
                   │
                   ▼
┌─────────────────────────────────────────────────┐
│        PostgreSQL 17 + pgvectorscale             │
│                                                  │
│  STRUCTURED            SEMANTIC                  │
│  ┌──────────────┐     ┌────────────────────┐    │
│  │ accounts     │     │ memory_chunks      │    │
│  │ contacts     │     │  text + embedding  │    │
│  │ commitments  │     │  (parent-child)    │    │
│  │ action_items │     │                    │    │
│  │ health_scores│     │ memory_documents   │    │
│  │ entities     │     │  (raw full docs)   │    │
│  │ entity_alias │     │                    │    │
│  └──────────────┘     └────────────────────┘    │
└──────────────────┬──────────────────────────────┘
                   │
                   ▼
┌─────────────────────────────────────────────────┐
│              Hono API (REST + OpenAPI)            │
│                                                  │
│  POST /ingest     ← write from any source        │
│  POST /query      ← natural language query       │
│  GET  /accounts/:id/briefing  ← proactive brief  │
│  GET  /accounts/:id/health    ← health timeline  │
│  POST /consolidate ← trigger memory maintenance  │
└──────────────────┬──────────────────────────────┘
                   │
                   ▼
┌─────────────────────────────────────────────────┐
│         Trigger.dev v4 (Proactive Engine)        │
│                                                  │
│  cron: daily health-score-drift detection        │
│  cron: daily commitment-at-risk alerts           │
│  cron: weekly renewal prep briefings             │
│  cron: nightly memory consolidation              │
│  event: pre-meeting briefing (calendar trigger)  │
└─────────────────────────────────────────────────┘
```

---

## Database Schema

### Structured Layer

```sql
-- Core account data
CREATE TABLE accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  domain TEXT,                    -- acme.com (highest-confidence entity match)
  tier TEXT CHECK (tier IN ('enterprise','mid-market','smb')),
  arr NUMERIC,
  csm_owner TEXT,
  industry TEXT,
  contract_start DATE,
  contract_end DATE,
  renewal_date DATE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Entity aliases for resolution ("Acme", "Acme Corp", "acme.com" → same account)
CREATE TABLE entity_aliases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES accounts(id),
  alias TEXT NOT NULL,
  alias_type TEXT CHECK (alias_type IN ('name','domain','abbreviation','informal')),
  confidence REAL DEFAULT 1.0,
  UNIQUE(alias, alias_type)
);
CREATE INDEX ON entity_aliases (lower(alias));

-- Time-series health scores (track trends, not just latest)
CREATE TABLE health_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES accounts(id),
  score INTEGER CHECK (score BETWEEN 0 AND 100),
  sentiment_score REAL,           -- -1.0 to 1.0
  engagement_score REAL,          -- 0 to 1.0
  signals JSONB,                  -- what drove this score
  measured_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX ON health_scores (account_id, measured_at DESC);

-- Structured commitments extracted at ingestion
CREATE TABLE commitments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES accounts(id),
  description TEXT NOT NULL,
  committed_by TEXT,
  committed_to TEXT,              -- who received the promise
  committed_date DATE,
  due_date DATE,
  status TEXT DEFAULT 'open' CHECK (status IN ('open','completed','overdue','cancelled','at_risk')),
  source_document_id UUID,        -- links to memory_documents
  confidence REAL DEFAULT 1.0,    -- extraction confidence
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX ON commitments (account_id, status, due_date);

-- Action items
CREATE TABLE action_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES accounts(id),
  description TEXT NOT NULL,
  owner TEXT,
  due_date DATE,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending','in_progress','completed','cancelled')),
  source_document_id UUID,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Contacts at accounts
CREATE TABLE contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES accounts(id),
  name TEXT NOT NULL,
  email TEXT,
  role TEXT,
  sentiment TEXT,                  -- latest sentiment from interactions
  last_interaction TIMESTAMPTZ
);
```

### Semantic Layer

```sql
CREATE EXTENSION IF NOT EXISTS vector;

-- Raw ingested documents (parent level)
CREATE TABLE memory_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES accounts(id),
  source TEXT NOT NULL CHECK (source IN ('gmail','slack','coda','calendar','gong','zoom','manual')),
  source_id TEXT,                  -- original ID in source system (dedup key)
  title TEXT,
  raw_text TEXT NOT NULL,
  participants TEXT[],
  document_date TIMESTAMPTZ,
  metadata JSONB,                  -- source-specific metadata
  processing_status TEXT DEFAULT 'pending',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(source, source_id)        -- prevent duplicate ingestion
);
CREATE INDEX ON memory_documents (account_id, document_date DESC);
CREATE INDEX ON memory_documents (processing_status);

-- Chunks with embeddings (child level)
CREATE TABLE memory_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID REFERENCES memory_documents(id) ON DELETE CASCADE,
  account_id UUID REFERENCES accounts(id),
  chunk_text TEXT NOT NULL,
  chunk_context TEXT,              -- prepended context for contextual retrieval
  embedding vector(1024),          -- Voyage-3.5-lite dimensions
  chunk_index INTEGER,             -- position within parent document
  token_count INTEGER,
  source TEXT NOT NULL,
  document_date TIMESTAMPTZ,
  participants TEXT[],
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- HNSW index for vector search (upgrade to StreamingDiskANN with pgvectorscale)
CREATE INDEX ON memory_chunks
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- Compound index for filtered vector search
CREATE INDEX ON memory_chunks (account_id, document_date);
```

---

## Ingestion Pipeline

### MemoryDocument Type

```typescript
interface MemoryDocument {
  source: 'gmail' | 'slack' | 'coda' | 'calendar' | 'gong' | 'zoom' | 'manual';
  sourceId: string;                // dedup key
  accountId?: string;              // resolved later if not known
  title?: string;
  rawText: string;
  participants: string[];
  documentDate: Date;
  metadata: Record<string, unknown>;
}
```

### Pipeline Stages (BullMQ)

| Queue | Priority | Rate Limit | What It Does |
|-------|----------|------------|-------------|
| `ingest` | High | None | Normalize → store raw doc → fan out |
| `classify` | High | 200/min | Haiku: classify source, detect account, urgency |
| `extract` | Medium | 50/min | Sonnet: commitments, action items, sentiment, entities |
| `embed` | Medium | 500/min | Voyage: chunk (400-512 tokens) + embed in batches of 50 |
| `resolve` | Low | None | Entity resolution → link to account |
| `consolidate` | Low | None | Dedup facts, merge memories, update health |

### Chunking Strategy (by Source)

| Source | Strategy | Chunk Size | Overlap |
|--------|----------|-----------|---------|
| **Email** | Per-email in thread (natural boundary) | Whole email or 512 tokens | 50 tokens if split |
| **Slack** | Per-thread (group replies) | Whole thread or 512 tokens | 50 tokens if split |
| **Call transcript** | Speaker turn + topic shift | 400-512 tokens | 100 tokens |
| **Coda doc** | Heading/section based | 512 tokens | 50 tokens |
| **Meeting notes** | Section based | 512 tokens | 50 tokens |

All chunks get **contextual retrieval**: prepend `"[{source} | {account_name} | {date} | Participants: {names}] "` before embedding.

### Entity Resolution (5-Layer)

```
1. Extract entity mentions (LLM)
2. Check entity_aliases table (exact match on lowercased alias) → instant
3. Check domain match (email domain → account domain) → high confidence
4. Fuzzy string match (Levenshtein < 20% distance) → medium confidence
5. Embedding similarity (SBERT > 0.7 cosine) → lower confidence
6. LLM fallback for ambiguous cases → expensive, use sparingly
7. Store new aliases for future instant matches
```

### Cross-Source Deduplication

Do NOT deduplicate raw documents. Instead, extract facts/memories from each source, then deduplicate at the **fact level**. Multiple sources confirming the same commitment increases confidence. Use Zep-style temporal conflict resolution for contradictions.

---

## Query Pipeline

### Flow: "What did we promise Acme last quarter?"

```
Step 1: DECOMPOSE (Claude)
  → structured_query: commitments for Acme, Q4 2025
  → semantic_query: "promises, commitments, we will deliver, action items"
  → filters: { account: "Acme", dateRange: ["2025-10-01", "2025-12-31"] }

Step 2: PARALLEL RETRIEVAL
  SQL: SELECT * FROM commitments
       JOIN accounts ON ... WHERE name ILIKE '%Acme%'
       AND committed_date BETWEEN '2025-10-01' AND '2025-12-31'

  Vector: SELECT chunk_text, 1-(embedding <=> $query) as sim
          FROM memory_chunks
          WHERE account_id = $acme_id
          AND document_date BETWEEN '2025-10-01' AND '2025-12-31'
          ORDER BY embedding <=> $query LIMIT 15

Step 3: RECIPROCAL RANK FUSION
  Merge by rank: score(d) = Σ(1/(60 + rank_i(d)))
  Top 10 results fed to synthesis

Step 4: SYNTHESIZE (Claude)
  "Based on Q4 interactions with Acme Corp:
   - Oct 15 call (John, Sarah): Committed to SSO by Q1 [status: in progress]
   - Nov 3 QBR (exec sponsor): Promised dedicated office hours [status: not started]
   - Dec 8 email thread: Agreed to 15% volume discount on renewal..."
```

### Query Routing Patterns

| Pattern | When to Use |
|---------|-------------|
| **Router/Classifier** | LLM classifies → routes to SQL, vector, or both |
| **Reciprocal Rank Fusion** | Default. Merge results by rank, not raw score. Score-free fusion. |
| **Sequential Enrichment** | SQL first for context → scopes the vector search |
| **LLM Decomposition** | Complex queries → atomic sub-queries each routed independently |
| **RAG-Fusion** | LLM generates multiple query reformulations, all results fused via RRF |

---

## Proactive Engine (Trigger.dev v4)

| Job | Schedule | Logic |
|-----|----------|-------|
| `health-score-update` | Daily 6am | Compare last 2 weeks of conversation sentiment vs prior 2 weeks. Update health_scores table. |
| `commitment-risk-scan` | Daily 8am | Find commitments due within 14 days + status='open'. Cross-reference with recent conversations mentioning delays. Alert CSM. |
| `renewal-prep` | Weekly Monday | Accounts renewing in 60 days: generate comprehensive brief from both layers. |
| `memory-consolidate` | Nightly 2am | Merge duplicate commitments. Summarize weekly conversations into digests. Prune stale chunks (>2yr, low access). |
| `pre-meeting-brief` | Event-driven | 1hr before calendar event with customer: pull account brief, recent sentiment, open items. Push to Slack/email. |

### Memory Lifecycle (Adaptation Loop)

```
INGEST (continuous)
  Email arrives → extract facts + embed
  Coda row updated → sync to structured layer
  Call transcript → extract commitments + embed
  Slack message → embed + entity extraction

CONSOLIDATE (async, background)
  Merge duplicate commitments
  Update health scores from sentiment trends
  Promote repeated patterns to "account themes"
  Flag contradictions for CSM review

SURFACE (proactive)
  Pre-meeting briefings → Slack/email/Coda
  Risk alerts → Slack channel
  Renewal briefs → Coda doc
  Weekly digest → email

FEEDBACK (closes the loop)
  CSM marks alert as useful/not useful
  CSM corrects a commitment extraction
  → Memory learns what's worth surfacing
```

### Selective Elimination (Session End)

At session end, apply pairwise operations between prior memory and new session summaries:
- **PASS**: Keep existing memory as-is
- **REPLACE**: Update with new information
- **APPEND**: Add detail to existing memory
- **DELETE**: Remove outdated memory

---

## Integration Surfaces

The memory service is one API. Every surface is a thin client:

| Surface | Write (ingest) | Read (query) | Proactive (push) |
|---------|----------------|--------------|-------------------|
| **Coda** | Table webhooks / MCP | Formula buttons / Pack | Write to alerts table |
| **Web app** | Direct API calls | Search UI | WebSocket / SSE |
| **Gmail** | MCP → ingest | Draft with context | Pre-meeting email |
| **Slack** | Channel listener | Slash command | Bot messages |
| **Calendar** | Event triggers | — | Meeting briefings |

---

## Cost Estimates (1,000 docs/day)

| Component | Monthly Cost |
|-----------|-------------|
| Railway Postgres (8GB RAM, 100GB) | ~$30-50 |
| Railway API service | ~$20-30 |
| Redis (Railway) | ~$10 |
| Voyage embeddings (~500K chunks/mo) | ~$10 |
| Claude extraction (Sonnet) | ~$300-900 |
| Claude queries (Sonnet, ~100/day) | ~$50-100 |
| Trigger.dev (self-hosted or free tier) | $0-29 |
| **Total** | **~$420-1,120/mo** |

Biggest cost is LLM extraction. Using Haiku for classification + Batch API for deep extraction cuts this by 50-70%.

---

## Project Structure

```
hackathon3/
├── docker-compose.yml          # Postgres + Redis for local dev
├── package.json
├── tsconfig.json
├── drizzle.config.ts           # DB migrations
├── src/
│   ├── index.ts                # Hono app entry
│   ├── db/
│   │   ├── schema.ts           # Drizzle schema (all tables)
│   │   └── migrations/
│   ├── api/
│   │   ├── routes/
│   │   │   ├── ingest.ts       # POST /ingest
│   │   │   ├── query.ts        # POST /query
│   │   │   ├── accounts.ts     # GET /accounts/:id/briefing
│   │   │   └── health.ts       # GET /accounts/:id/health
│   │   └── middleware/
│   ├── pipeline/
│   │   ├── adapters/           # Source-specific normalizers
│   │   │   ├── gmail.ts
│   │   │   ├── slack.ts
│   │   │   ├── coda.ts
│   │   │   └── manual.ts
│   │   ├── workers/
│   │   │   ├── ingest.worker.ts
│   │   │   ├── extract.worker.ts
│   │   │   ├── embed.worker.ts
│   │   │   └── resolve.worker.ts
│   │   └── queues.ts           # BullMQ queue definitions
│   ├── memory/
│   │   ├── query-router.ts     # LLM query decomposition
│   │   ├── structured.ts       # SQL retrieval
│   │   ├── semantic.ts         # Vector retrieval
│   │   ├── fusion.ts           # RRF merge
│   │   └── synthesizer.ts      # Final answer generation
│   ├── extraction/
│   │   ├── commitments.ts      # Prompt + parser
│   │   ├── action-items.ts
│   │   ├── sentiment.ts
│   │   └── entities.ts
│   ├── entity/
│   │   └── resolver.ts         # Multi-layer entity resolution
│   ├── proactive/
│   │   ├── health-drift.ts
│   │   ├── commitment-risk.ts
│   │   ├── renewal-prep.ts
│   │   └── consolidation.ts
│   └── lib/
│       ├── claude.ts           # Anthropic SDK wrapper
│       ├── voyage.ts           # Embedding client
│       └── chunker.ts          # Source-aware chunking
└── seed/
    └── demo-data.ts            # Realistic seed data
```

---

## Build Order

1. Docker Compose + DB schema — get Postgres + pgvector + Redis running locally
2. Hono API skeleton with Drizzle ORM and OpenAPI
3. Ingest pipeline — BullMQ queues + first adapter (manual input)
4. Query pipeline — decompose → retrieve → fuse → synthesize
5. Seed data — realistic accounts, conversations, commitments
6. Proactive engine — Trigger.dev cron jobs
7. Integration adapters — Gmail, Slack, Coda via MCP
8. Demo — show the two-tier advantage live

---

## Research Sources

### Core Papers
- [Memory in the Age of AI Agents (arxiv 2512.13564)](https://arxiv.org/abs/2512.13564) — 47-author survey defining Forms/Functions/Dynamics taxonomy
- [Mem0: Production-Ready Agent Memory (arxiv 2504.19413)](https://arxiv.org/abs/2504.19413) — 26% accuracy improvement over OpenAI memory
- [Zep: Temporal Knowledge Graph for Agent Memory (arxiv 2501.13956)](https://arxiv.org/html/2501.13956v1)
- [RAG-Fusion (arxiv 2402.03367)](https://arxiv.org/abs/2402.03367)

### Benchmarks & Comparisons
- [pgvectorscale vs Qdrant vs Pinecone (Timescale)](https://medium.com/timescale/pgvector-vs-qdrant-open-source-vector-database-comparison-f40e59825ae5)
- [Qdrant vs pgvector: Same Speed (Jan 2026)](https://medium.com/@TheWake/qdrant-vs-pgvector-theyre-the-same-speed-5ac6b7361d9d)
- [Voyage-3.5-lite Benchmarks (MongoDB)](https://www.mongodb.com/company/blog/product-release-announcements/introducing-voyage-3-5-voyage-3-5-lite-improved-quality-new-retrieval-frontier)
- [Encore.ts: 9x faster than Express](https://encore.dev/blog/event-loops)
- [Trigger.dev vs Inngest vs Temporal](https://medium.com/@matthieumordrel/the-ultimate-guide-to-typescript-orchestration-temporal-vs-trigger-dev-vs-inngest-and-beyond-29e1147c8f2d)
- [Railway vs Render 2026](https://northflank.com/blog/railway-vs-render)

### Memory Frameworks
- [Survey of AI Agent Memory Frameworks (Graphlit)](https://www.graphlit.com/blog/survey-of-ai-agent-memory-frameworks)
- [Mem0 vs Zep vs LangMem vs MemoClaw (2026)](https://dev.to/anajuliabit/mem0-vs-zep-vs-langmem-vs-memoclaw-ai-agent-memory-comparison-2026-1l1k)
- [AI Agent Memory: LangGraph, CrewAI, AutoGen](https://dev.to/foxgem/ai-agent-memory-a-comparative-analysis-of-langgraph-crewai-and-autogen-31dp)
- [Cognee AI Memory Architecture](https://www.cognee.ai/blog/fundamentals/how-cognee-builds-ai-memory)
- [AWS AgentCore Long-Term Memory](https://aws.amazon.com/blogs/machine-learning/building-smarter-ai-agents-agentcore-long-term-memory-deep-dive/)

### Ingestion & Chunking
- [Best Chunking Strategies for RAG 2026 (Firecrawl)](https://www.firecrawl.dev/blog/best-chunking-strategies-rag)
- [Parent-Child Chunking (Sandgarden)](https://www.sandgarden.com/learn/parent-child-chunking)
- [Chunking Strategies (Weaviate)](https://weaviate.io/blog/chunking-strategies-for-rag)
- [Reciprocal Rank Fusion in Hybrid Search](https://glaforge.dev/posts/2026/02/10/advanced-rag-understanding-reciprocal-rank-fusion-in-hybrid-search/)

### Entity Resolution
- [The Rise of Semantic Entity Resolution](https://towardsdatascience.com/the-rise-of-semantic-entity-resolution/)
- [Splink: Probabilistic Record Linkage](https://moj-analytical-services.github.io/splink/index.html)
- [Graphiti: Knowledge Graph Memory (Neo4j)](https://neo4j.com/blog/developer/graphiti-knowledge-graph-memory/)

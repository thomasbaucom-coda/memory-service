# Memory Layer Base — What We Built

> A two-tier persistent memory service for agentic CSM workflows.
> Combines structured SQL with semantic vector search to answer questions
> neither layer can answer alone.

---

## The Core Idea

Traditional CSM tools store data in one of two ways:

- **CRM-style** (Gainsight, Salesforce): Structured tables. Can tell you an account's ARR and renewal date, but can't tell you "what was the tone of our last call?"
- **Conversation intelligence** (Gong, Chorus): Semantic search over transcripts. Can find what was discussed, but can't filter by account tier or aggregate health scores.

We built **both layers in a single system** with intelligent fusion between them. When a CSM asks "what did we promise Acme last quarter?", the system:

1. Queries SQL for explicit commitments (dates, owners, statuses)
2. Searches vector embeddings for relevant conversation excerpts
3. Merges results via Reciprocal Rank Fusion
4. Synthesizes a cited, actionable answer via Claude

The result surfaces things neither layer catches alone — like a verbal promise that was never formally tracked, or a Slack message showing the customer has lost confidence.

---

## What's Running

### Infrastructure
| Component | Status | Details |
|-----------|--------|---------|
| PostgreSQL 17 + pgvector | Running | Port 5433, 11 tables, vector indexes |
| Redis 7 | Running | Port 6380, BullMQ queue backend |
| Hono API | Running | Port 3000, REST + OpenAPI |
| BullMQ Workers | Built | 5 workers (ingest → classify → extract → embed → resolve) |
| CLAW Proactive Engine | Built | 6 scheduled jobs, runs as separate process |

### Database Schema (11 tables)

**Structured Layer:**
- `accounts` — name, domain, tier, ARR, CSM owner, contract/renewal dates
- `commitments` — extracted promises with owner, due date, status, confidence score
- `action_items` — tasks with owner, due date, status
- `health_scores` — time-series health data (score, sentiment, engagement, signals)
- `contacts` — people at accounts with roles and sentiment
- `entity_aliases` — maps "Acme", "Acme Corp", "acme.com" → same account ID

**Semantic Layer:**
- `memory_documents` — raw ingested content (emails, calls, Slack, meeting notes)
- `memory_chunks` — chunked text with 1024-dim Voyage embeddings, contextual prefixes

**System:**
- `connections` — OAuth/API key state for connectors
- `sync_states` — incremental sync cursors per provider
- `alert_feedback` — CLAW alert effectiveness tracking for self-tuning

### API Endpoints
```
GET  /health                         — Service health check
POST /api/ingest                     — Batch ingest documents (any source)
POST /api/ingest/single              — Single document ingest
POST /api/query                      — Natural language query (the differentiator)
GET  /api/accounts                   — List all accounts
POST /api/accounts                   — Create account with aliases
GET  /api/accounts/:id               — Get account details
GET  /api/accounts/:id/briefing      — Full account briefing (structured + semantic)
GET  /api/accounts/:id/health        — Health score timeline with trend detection
GET  /api/connectors                 — List available data source connectors
POST /api/webhooks/:provider         — Webhook receiver for real-time ingestion
```

---

## The Two-Tier Query Pipeline

This is the core differentiator. Here's what happens when you ask a question:

```
"what did we promise Acme last quarter?"
                │
                ▼
┌─────────────────────────────────┐
│  1. DECOMPOSE (Claude)          │
│  → strategy: "hybrid"           │
│  → structured: commitments,     │
│    action_items for Acme in Q4  │
│  → semantic: "promises,         │
│    commitments, we will deliver" │
└───────────┬─────────────────────┘
            │
     ┌──────┴──────┐
     ▼             ▼
┌─────────┐  ┌──────────┐
│ SQL     │  │ Vector   │
│ Query   │  │ Search   │
│         │  │          │
│ 6 rows  │  │ 10 chunks│
└────┬────┘  └────┬─────┘
     │            │
     ▼            ▼
┌─────────────────────────────────┐
│  3. RECIPROCAL RANK FUSION      │
│  Merge by rank position, not    │
│  raw scores (incomparable)      │
│  score(d) = Σ(1/(60 + rank))   │
└───────────┬─────────────────────┘
            │
            ▼
┌─────────────────────────────────┐
│  4. SYNTHESIZE (Claude)         │
│  Combines structured facts      │
│  with conversation context      │
│  into a cited, actionable answer│
└─────────────────────────────────┘
```

### Proof It Works

**Query:** "what did we promise Acme last quarter?"

**Structured layer found** (6 results):
- SSO integration commitment — due Mar 31 — open
- Support office hours — due Jan 7 — **overdue**
- 15% volume discount — due Jan 14 — open
- 3 pending action items

**Semantic layer found** (10 results, top 3):
- QBR call: *"We're committing to delivering the Okta SSO integration by end of Q1 2026"* (sim: 0.494)
- QBR call: *"I'll make sure you have a beta by February"* (sim: 0.495)
- Slack thread: *"our team is losing confidence... expansion conversation is on hold"* (sim: 0.485)

**Synthesized answer included:**
- All 3 formal commitments with dates, owners, and statuses
- A **4th commitment** (webhook improvements) that only existed in conversation text — never formally tracked
- Direct quote from Tom Bradley saying expansion is "on hold" — critical context from Slack
- Risk assessment noting the overdue office hours and SSO delay are damaging trust

**Neither layer alone produces this answer.** The structured layer doesn't know about Tom's frustration or the untracked webhook promise. The semantic layer doesn't know commitment statuses or due dates.

---

## Ingestion Pipeline

Every data source normalizes to a `MemoryDocument` and enters the same async pipeline:

```
Source → MemoryDocument → BullMQ Pipeline
                              │
                    ┌─────────┼──────────┐
                    ▼         ▼          ▼
                 Classify  Extract     Embed
                 (Haiku)   (Sonnet)   (Voyage)
                    │         │          │
                    ▼         ▼          ▼
                 Route to  Store in   Store in
                 extract   commitments memory_chunks
                 queue     action_items (with vectors)
                              │
                              ▼
                         Entity Resolve
                         (5-layer matching)
```

### MemoryDocument — Universal Contract

```typescript
interface MemoryDocument {
  source: 'gmail' | 'slack' | 'coda' | 'calendar' | 'gong' | 'zoom' | 'manual';
  sourceId: string;        // dedup key
  accountId?: string;      // resolved by entity resolver if not known
  title?: string;
  rawText: string;
  participants: string[];
  documentDate: Date;
  metadata: Record<string, unknown>;
}
```

Every connector, every webhook, and the manual API all produce this shape. The pipeline doesn't care about the source.

### Entity Resolution (5-Layer)

When a document mentions "Acme" or "acme.com", the resolver links it to the right account:

1. **Exact alias match** — check `entity_aliases` table → instant
2. **Domain match** — email domain → account domain → high confidence
3. **Fuzzy string match** — Levenshtein distance < 20% → medium confidence
4. **Embedding similarity** — SBERT cosine > 0.7 → lower confidence
5. **LLM fallback** — Claude resolves ambiguous cases → expensive, last resort

New aliases are stored for future instant matches. The system gets faster over time.

### Chunking Strategy

| Source | Strategy | Chunk Size | Why |
|--------|----------|-----------|-----|
| Email | Per-email in thread | Whole email or 512 tokens | Natural boundaries |
| Slack | Per-thread | Whole thread or 512 tokens | Threads are semantic units |
| Call transcript | Speaker turn + topic shift | 400-512 tokens | Preserves speaker context |
| Coda doc | Heading/section based | 512 tokens | Document structure |

All chunks get **contextual retrieval** — a prefix like `[SLACK | Acme Corp | 2026-02-28 | Participants: Janet, Sarah, Tom]` is prepended before embedding, making each chunk self-contained.

---

## Connectors Layer

Pluggable adapter system. Adding a new data source = implementing one interface:

```typescript
interface SourceAdapter {
  config: ConnectorConfig;
  sync(connection, cursor?): AsyncGenerator<MemoryDocument>;
  handleWebhook(payload): MemoryDocument[];
  testConnection(connection): Promise<{ ok: boolean; error?: string }>;
  listStreams(connection): Promise<Stream[]>;
}
```

### Built Adapters

| Connector | Auth | Status |
|-----------|------|--------|
| Manual Input | None | **Working** — accepts direct API uploads |
| Gmail | OAuth 2.0 | Scaffolded — adapter interface implemented |
| Slack | OAuth 2.0 | Scaffolded — adapter interface implemented |
| Coda | API token | Scaffolded — adapter interface implemented |

Connectors self-register on import. The registry pattern means the API automatically lists all available connectors without configuration.

---

## CLAW — Always-On Proactive Engine

**C**ontinuous **L**earning and **A**wareness **W**orkload. Runs as a separate process (`npm run claw`). Reads and writes through the same API — fully decoupled from the core.

### Scheduled Jobs

| Job | Schedule | What It Does |
|-----|----------|-------------|
| Health Drift | Daily 6am | Compares 2-week health averages, alerts on drops > 10 points |
| Commitment Risk | Daily 8am | Finds open commitments due within 14 days, marks overdue |
| Sentiment Trend | Daily 7am | Searches conversations for frustration/churn signals per account |
| Renewal Prep | Weekly Monday 9am | Generates comprehensive renewal briefs for accounts renewing in 60 days |
| Consolidation | Nightly 2am | Merges duplicate commitments, archives old chunks, updates statuses |
| Pre-Meeting Brief | Event-driven | Generates account briefing 1 hour before customer meetings |

### Three Trigger Types

```
TIME TRIGGERS (cron)          EVENT TRIGGERS (webhooks)       MEMORY TRIGGERS (drift)
─────────────────            ──────────────────────          ──────────────────────
Daily health scan            New email ingested              Health score dropped >10
Weekly renewal prep          Slack message from customer     Commitment due in <7 days
Nightly consolidation        Calendar event in 1 hour        Sentiment trending negative
                             Coda row updated                No contact in >14 days
```

### Self-Improving Feedback Loop

CLAW tracks which alerts CSMs act on via the `alert_feedback` table. Over time, it adjusts thresholds — if health-drift alerts at threshold=10 are consistently marked "not useful", it tightens to 15. The `/api/claw/effectiveness` endpoint exposes usefulness rates per alert type.

---

## Seed Data

5 accounts with realistic stories spanning the spectrum:

| Account | Tier | ARR | Health | Story |
|---------|------|-----|--------|-------|
| **Acme Corp** | Enterprise | $240K | 58 ↘ | 3 commitments (1 overdue), frustrated in Slack, expansion on hold |
| **TechStart Inc** | Mid-market | $48K | 82 ↗ | Happy customer, case study opportunity, planning upgrade |
| **GlobalBank** | Enterprise | $500K | 90 → | Stable, SOC 2 commitment pending, solid relationship |
| **Rocketship Labs** | SMB | $12K | 38 ↘↘ | Gone silent, overdue migration commitment, no response |
| **Nimbus Health** | Mid-market | $96K | 52 ↘ | HIPAA blocker, churn risk, evaluating competitors |

Plus: 13 entity aliases, 10 contacts, 60 health score data points (12 weeks each), 7 commitments, 7 action items, 6 conversation documents with 42 embedded chunks.

---

## Tech Stack

| Layer | Choice | Why |
|-------|--------|-----|
| Database | PostgreSQL 17 + pgvector | Single DB for both tiers. 471 QPS at 50M vectors. |
| Embeddings | Voyage-3.5-lite (1024 dims) | +6.34% retrieval quality vs OpenAI at 1/5 price |
| API | Hono + Zod | 3-4x Express speed, auto validation, cross-runtime |
| Queue | BullMQ + Redis | Rate limiting, priority queues, proven at scale |
| ORM | Drizzle | Type-safe, lightweight |
| LLM | Claude (Sonnet for extraction, Haiku for classification) | Strong reasoning for query decomposition |
| Fusion | Reciprocal Rank Fusion | Score-free merging of incompatible result types |

---

## File Structure (55 files)

```
hackathon3/
├── docker-compose.yml              # Postgres + Redis
├── package.json / tsconfig.json    # Project config
├── drizzle.config.ts               # DB migrations
├── ARCHITECTURE.md                 # Full architecture plan
├── Connectors.md                   # Connector UI + adapter spec
├── claw.md                         # Proactive agent research
├── CSSignals.MD                    # Health score signal research
├── src/
│   ├── index.ts                    # Hono app entry point
│   ├── db/
│   │   ├── schema.ts              # 11 Drizzle table definitions
│   │   └── index.ts               # DB connection pool
│   ├── types/
│   │   └── schemas.ts             # Zod validation (API contracts)
│   ├── api/
│   │   ├── middleware/auth.ts      # API key auth
│   │   └── routes/
│   │       ├── ingest.ts          # POST /api/ingest
│   │       ├── query.ts           # POST /api/query (two-tier)
│   │       ├── accounts.ts        # CRUD + briefings
│   │       ├── health.ts          # Health timelines
│   │       ├── connectors.ts      # Connector management
│   │       └── webhooks.ts        # Webhook receiver
│   ├── pipeline/
│   │   ├── queues.ts              # BullMQ queue definitions
│   │   ├── start-workers.ts       # Worker bootstrap
│   │   └── workers/
│   │       ├── ingest.worker.ts   # Store raw doc, fan out
│   │       ├── classify.worker.ts # Haiku classification
│   │       ├── extract.worker.ts  # Sonnet extraction
│   │       ├── embed.worker.ts    # Voyage embedding
│   │       └── resolve.worker.ts  # Entity resolution
│   ├── memory/
│   │   ├── query-router.ts        # LLM query decomposition
│   │   ├── structured.ts          # SQL retrieval
│   │   ├── semantic.ts            # Vector retrieval
│   │   ├── fusion.ts              # Reciprocal Rank Fusion
│   │   └── synthesizer.ts         # Answer generation
│   ├── extraction/
│   │   ├── commitments.ts         # Promise extraction prompts
│   │   ├── action-items.ts        # Task extraction prompts
│   │   ├── sentiment.ts           # Sentiment analysis
│   │   └── entities.ts            # Entity mention extraction
│   ├── entity/
│   │   └── resolver.ts            # 5-layer entity resolution
│   ├── connectors/
│   │   ├── base.ts                # SourceAdapter interface
│   │   ├── registry.ts            # Self-registering adapter map
│   │   └── adapters/
│   │       ├── manual.ts          # Direct API upload (working)
│   │       ├── gmail.ts           # Gmail adapter (scaffolded)
│   │       ├── slack.ts           # Slack adapter (scaffolded)
│   │       └── coda.ts            # Coda adapter (scaffolded)
│   └── claw/
│       ├── index.ts               # CLAW entry point
│       ├── config.ts              # Schedules + thresholds
│       ├── scheduler.ts           # BullMQ cron registration
│       ├── feedback.ts            # Alert effectiveness tracking
│       └── jobs/
│           ├── health-drift.ts    # Daily health monitoring
│           ├── commitment-risk.ts # At-risk commitment scanner
│           ├── renewal-prep.ts    # Renewal brief generator
│           ├── consolidation.ts   # Memory maintenance
│           ├── sentiment-trend.ts # Cross-account sentiment
│           └── pre-meeting-brief.ts # Event-driven briefings
└── seed/
    ├── demo-data.ts               # 5 accounts + full seed data
    └── embed-chunks.ts            # Voyage embedding for chunks
```

---

## Running It

```bash
# Start infrastructure
docker compose up -d

# Push schema
npm run db:push

# Seed data
npm run db:seed

# Embed conversation chunks
npx tsx seed/embed-chunks.ts

# Start API
npm run dev

# Start workers (for real-time ingestion)
npm run worker:all

# Start CLAW (proactive engine)
npm run claw
```

---

## What's Next

- **Web UI** — Dashboard with account cards, health scores, query interface
- **Real connectors** — Wire Gmail/Slack/Coda adapters to live APIs
- **CLAW activation** — Start running proactive alerts, push to Slack/Coda
- **Coda Pack** — Surface the memory service inside Coda docs
- **Embedding at ingestion** — Workers call Voyage automatically on new documents

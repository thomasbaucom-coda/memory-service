# Memory Service

A two-tier persistent memory API designed for agentic workflows in Customer Success Management. Combines structured relational data with semantic vector search to deliver context-aware intelligence that neither layer can provide alone.

## Problem

Customer Success teams operate across fragmented data sources — CRMs store account metadata, conversation tools capture call transcripts, email threads live in inboxes, and Slack channels hold real-time signals. When a CSM needs to answer "what did we promise this customer last quarter?", they manually piece together information from five different tools.

Existing solutions address only half the problem:
- **CRM platforms** (Gainsight, Salesforce) provide structured queries but can't surface conversational context
- **Conversation intelligence** (Gong, Chorus) enables semantic search but can't filter by account tier or aggregate health scores
- **Generic RAG systems** offer vector search but lack the structured layer needed for precise business queries

## Solution

Memory Service implements a **two-tier architecture** that unifies both approaches:

**Structured Layer (PostgreSQL)** — Account metadata, commitments, action items, health scores, contacts, and entity relationships stored in relational tables with full SQL queryability.

**Semantic Layer (pgvector)** — Conversation transcripts, email threads, meeting notes, and Slack messages chunked and embedded as 1024-dimensional vectors for similarity search.

When a query arrives, the system decomposes it via LLM, retrieves from both layers in parallel, merges results using Reciprocal Rank Fusion, and synthesizes a cited answer. This surfaces information that neither layer captures independently — such as verbal commitments never formally tracked, or sentiment shifts visible only in conversation history.

### Example: Two-Tier Advantage

**Query:** "what did we promise Acme last quarter?"

The structured layer returns 3 formal commitments with dates, owners, and statuses. The semantic layer returns 10 conversation excerpts including a QBR call where the CSM verbally committed to webhook improvements (never formally tracked) and a Slack thread where the customer said the expansion is "on hold" due to lost confidence.

The synthesized answer combines both: formal commitments with statuses, plus conversational context revealing a 4th untracked promise and customer frustration that wouldn't appear in any CRM.

## Architecture

```
Data Sources (Gmail, Slack, Coda, Calendar, Gong)
        │
        ▼
   Source Adapters → Normalize to MemoryDocument
        │
        ▼
   BullMQ Async Pipeline
   ├── Classify (Haiku) → route by urgency and content type
   ├── Extract (Sonnet) → commitments, action items, sentiment, entities
   ├── Embed (Voyage)   → chunk and vectorize for semantic search
   └── Resolve          → 5-layer entity resolution to link accounts
        │
        ▼
   PostgreSQL 17 + pgvector (single database, both tiers)
        │
        ▼
   Query Pipeline
   ├── Decompose → LLM classifies query as SQL, vector, or hybrid
   ├── Retrieve  → parallel structured + semantic retrieval
   ├── Fuse      → Reciprocal Rank Fusion (rank-based, score-agnostic)
   └── Synthesize → cited, actionable answer generation
        │
        ▼
   CLAW Proactive Engine
   ├── Health drift detection (daily)
   ├── Commitment risk scanning (daily)
   ├── Sentiment trend analysis (daily)
   ├── Renewal preparation briefs (weekly)
   ├── Memory consolidation (nightly)
   └── Pre-meeting briefings (event-driven)
        │
        ▼
   Alert Dispatcher → Console, Slack, Coda
```

## Capabilities

### Two-Tier Query Engine
Natural language queries decomposed and routed to the appropriate retrieval layer. Hybrid queries pull from both structured tables and vector-embedded conversations, merged via Reciprocal Rank Fusion for unified ranking. The system identifies which layer to use — or both — based on the nature of the question.

### Ingestion Pipeline
Asynchronous, rate-limited processing pipeline built on BullMQ. Documents from any source are normalized to a universal `MemoryDocument` format, classified, chunked, embedded, and linked to accounts through a 5-layer entity resolution system. Structured data (commitments, action items, sentiment, entities) is extracted at ingestion time, not query time.

### Pluggable Connectors
A `SourceAdapter` interface provides a single contract for all data sources. Adding a new data source is a single-file implementation. Each connector handles incremental sync with cursor-based checkpointing and webhook ingestion.

**Implemented connectors:**

| Connector | Auth | Sync Method | Status |
|-----------|------|-------------|--------|
| Gmail | Access token | REST API, `historyId` incremental | Implemented |
| Slack | Bot token | Channel history + thread grouping | Implemented |
| Coda | API token | Docs, pages, and table rows | Implemented |
| Manual | API key | Direct POST to `/api/ingest` | Implemented |

Sync any connector via CLI:
```bash
npm run sync:gmail
npm run sync:slack
npm run sync:coda
```

### CLAW — Proactive Intelligence

Continuous Learning and Awareness Workload. Runs as a decoupled process that monitors account health through scheduled analysis jobs. Alerts are dispatched to configurable output channels (console, Slack, Coda tables).

| Job | Schedule | What It Detects |
|-----|----------|----------------|
| Health Drift | Daily 6am | Health score drops exceeding threshold across 2-week windows |
| Commitment Risk | Daily 8am | Open commitments approaching or past due date |
| Sentiment Trend | Daily 7am | Negative sentiment patterns in recent conversations |
| Renewal Prep | Weekly Mon 9am | Generates renewal briefs for accounts renewing within 60 days |
| Consolidation | Nightly 2am | Deduplicates memories, archives stale data, updates statuses |
| Pre-Meeting Brief | Event-driven | On-demand account briefing with full context from both tiers |

CLAW jobs can be triggered manually via the API, run on cron schedules, or fired by memory-driven events (e.g., ingesting a document that shifts sentiment below a threshold). A feedback loop tracks which alerts CSMs act on, enabling self-tuning of thresholds over time.

**Tested:** Commitment risk scan against seed data identified 4 critical alerts across 3 accounts, including a migration commitment 101 days overdue.

### Health Score Tracking
Time-series health scores combining product engagement, sentiment analysis, and relationship signals. Trend detection (improving, stable, declining) across configurable lookback windows with automated alerting on significant drift.

## Tech Stack

| Component | Technology | Rationale |
|-----------|-----------|-----------|
| Database | PostgreSQL 17 + pgvector | Single database for both tiers; 471 QPS at 50M vectors with pgvectorscale |
| Embeddings | Voyage-3.5-lite (1024 dims) | +6.34% retrieval quality vs OpenAI v3-large at 1/5 cost |
| API | Hono + Zod + OpenAPI | Cross-runtime, 3-4x Express throughput, auto-validated |
| Queue | BullMQ + Redis | Rate limiting, priority queues, parent-child job dependencies |
| LLM | Claude (Sonnet for extraction, Haiku for classification) | Strong structured output and reasoning for query decomposition |
| ORM | Drizzle | Type-safe schema with lightweight migrations |
| Fusion | Reciprocal Rank Fusion | Score-agnostic merging of incompatible result types |

## API

### Core
```
GET  /health                           Health check
POST /api/query                        Natural language query (two-tier retrieval)
```

### Ingestion
```
POST /api/ingest                       Batch document ingestion (up to 100)
POST /api/ingest/single                Single document ingestion
POST /api/webhooks/:provider           Webhook receiver for real-time ingestion
```

### Accounts
```
GET  /api/accounts                     List accounts
POST /api/accounts                     Create account with entity aliases
GET  /api/accounts/:id                 Account details
GET  /api/accounts/:id/briefing        Full account briefing (structured + semantic)
GET  /api/accounts/:id/health          Health score timeline with trend analysis
```

### Connectors
```
GET  /api/connectors                   List available data source connectors
GET  /api/connectors/:provider/status  Connection status and available streams
POST /api/connectors/:provider/sync    Trigger manual sync
```

### CLAW
```
GET  /api/claw/status                  Scheduled jobs and next run times
POST /api/claw/trigger/:jobType        Manually trigger a CLAW job
GET  /api/claw/alerts                  Recent dispatched alerts
POST /api/claw/alerts/:id/feedback     Record alert effectiveness feedback
GET  /api/claw/effectiveness           Alert usefulness statistics
POST /api/claw/brief/:accountId        Generate on-demand pre-meeting brief
```

## Getting Started

### Prerequisites
- Node.js 22+
- Docker (for PostgreSQL and Redis)

### Setup

```bash
# Start infrastructure
docker compose up -d

# Install dependencies
npm install

# Configure environment
cp .env.example .env
# Add your ANTHROPIC_API_KEY and VOYAGE_API_KEY to .env

# Enable pgvector extension
psql postgresql://memory:memory@localhost:5433/memory_service -c "CREATE EXTENSION IF NOT EXISTS vector;"

# Create database tables
npm run db:push

# Seed demo data (5 accounts with realistic conversation history)
npm run db:seed

# Embed conversation chunks for semantic search
npm run embed

# Start the API
npm run dev
```

### Data Ingestion

Add provider tokens to `.env`, then sync:

```bash
# Gmail (get token from Google OAuth Playground with gmail.readonly scope)
npm run sync:gmail

# Slack (bot token from Slack app settings)
npm run sync:slack

# Coda (API token from coda.io/account)
npm run sync:coda

# After syncing, embed new chunks
npm run embed
```

### Proactive Engine

```bash
# Start CLAW (runs scheduled jobs on cron)
npm run claw

# Or trigger jobs manually via API
curl -X POST localhost:3000/api/claw/trigger/commitmentRisk -H "Authorization: Bearer $API_KEY"
curl -X POST localhost:3000/api/claw/trigger/healthDrift -H "Authorization: Bearer $API_KEY"
```

Configure alert output channels in `.env`:
```
SLACK_BOT_TOKEN=xoxb-...          # Slack bot for posting alerts
SLACK_ALERTS_CHANNEL=C0123456789  # Channel ID for CLAW alerts
CODA_API_TOKEN=...                # Coda token for table writes
CODA_ALERTS_DOC_ID=...            # Doc containing alerts table
CODA_ALERTS_TABLE_ID=...          # Table ID to insert alert rows
```

### All Services

```bash
npm run dev          # API server (port 3000)
npm run worker:all   # Ingestion pipeline workers
npm run claw         # CLAW proactive engine
```

## Project Structure

```
src/
├── api/              API routes and middleware
│   └── routes/       ingest, query, accounts, health, connectors, webhooks, claw
├── claw/             Proactive intelligence engine
│   ├── jobs/         6 scheduled jobs (health-drift, commitment-risk, etc.)
│   ├── dispatcher.ts Alert routing to console, Slack, Coda
│   ├── scheduler.ts  BullMQ cron registration
│   └── feedback.ts   Alert effectiveness tracking
├── connectors/       Pluggable data source adapters
│   ├── base.ts       SourceAdapter interface
│   ├── registry.ts   Self-registering adapter map
│   └── adapters/     gmail, slack, coda, manual
├── db/               Drizzle schema (11 tables) and connection
├── entity/           5-layer entity resolution
├── extraction/       LLM-powered structured extraction (commitments, actions, sentiment, entities)
├── lib/              Core utilities (Claude, Voyage, chunker, errors)
├── memory/           Two-tier query pipeline (router, structured, semantic, fusion, synthesizer)
├── pipeline/         BullMQ queues and 5 async workers
├── sync/             CLI sync runner for connectors
└── types/            Zod validation schemas
```

## Documentation

- [Architecture Plan](ARCHITECTURE.md) — Full technical design, database schema, cost estimates
- [Memory Layer Base](MemoryLayerBase.md) — Detailed walkthrough of what was built and how it works
- [Connectors](Connectors.md) — Data integration architecture and adapter specification
- [CLAW](claw.md) — Proactive agent research and implementation patterns
- [CS Signals](CSSignals.MD) — Account health scoring research and churn prediction signals

## License

MIT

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
```

## Capabilities

### Two-Tier Query Engine
Natural language queries decomposed and routed to the appropriate retrieval layer. Hybrid queries pull from both structured tables and vector-embedded conversations, merged via Reciprocal Rank Fusion for unified ranking.

### Ingestion Pipeline
Asynchronous, rate-limited processing pipeline built on BullMQ. Documents from any source are normalized, classified, chunked, embedded, and linked to accounts through a 5-layer entity resolution system. Extraction runs in parallel — commitments, action items, sentiment, and entity mentions are identified and stored at ingestion time, not query time.

### Pluggable Connectors
A `SourceAdapter` interface provides a single contract for all data sources. Each connector handles authentication, incremental sync (with cursor-based checkpointing), webhook ingestion, and stream selection. Adding a new data source is a single-file implementation.

### CLAW — Proactive Intelligence
Continuous Learning and Awareness Workload. Runs as a decoupled process that monitors account health through scheduled analysis jobs. Detects sentiment drift, flags at-risk commitments, generates renewal preparation briefs, and consolidates memory to maintain retrieval quality over time. Includes a feedback loop for self-tuning alert thresholds based on CSM engagement.

### Health Score Tracking
Time-series health scores combining product engagement, sentiment analysis, and relationship signals. Trend detection across configurable lookback windows with automated alerting on significant drift.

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

```
GET  /health                        Health check
POST /api/ingest                    Batch document ingestion
POST /api/ingest/single             Single document ingestion
POST /api/query                     Natural language query (two-tier retrieval)
GET  /api/accounts                  List accounts
POST /api/accounts                  Create account with entity aliases
GET  /api/accounts/:id              Account details
GET  /api/accounts/:id/briefing     Full account briefing (structured + semantic)
GET  /api/accounts/:id/health       Health score timeline with trend analysis
GET  /api/connectors                Available data source connectors
POST /api/webhooks/:provider        Webhook receiver for real-time ingestion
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

# Create database tables
npm run db:push

# Seed demo data (5 accounts with realistic conversation history)
npm run db:seed

# Embed conversation chunks for semantic search
npx tsx seed/embed-chunks.ts

# Start the API
npm run dev
```

### Optional Services

```bash
# Start ingestion pipeline workers
npm run worker:all

# Start CLAW proactive engine
npm run claw
```

## Project Structure

```
src/
├── api/          API routes and middleware
├── claw/         Proactive intelligence engine (6 scheduled jobs)
├── connectors/   Pluggable data source adapters
├── db/           Drizzle schema and connection (11 tables)
├── entity/       Multi-layer entity resolution
├── extraction/   LLM-powered structured extraction prompts
├── lib/          Core utilities (Claude, Voyage, chunker)
├── memory/       Two-tier query pipeline (router, retrieval, fusion, synthesis)
├── pipeline/     BullMQ queues and async workers
└── types/        Zod validation schemas
```

## Documentation

- [Architecture Plan](ARCHITECTURE.md) — Full technical design, database schema, cost estimates
- [Memory Layer Base](MemoryLayerBase.md) — Detailed walkthrough of what was built and how it works
- [Connectors](Connectors.md) — Data integration architecture and adapter specification
- [CLAW](claw.md) — Proactive agent research and implementation patterns
- [CS Signals](CSSignals.MD) — Account health scoring research and churn prediction signals

## License

MIT

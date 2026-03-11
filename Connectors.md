# Connectors: Data Integration Architecture

> Research findings and implementation plan for the connector UI and ingestion layer.
> This feeds into the ingestion pipeline defined in ARCHITECTURE.md (BullMQ → extract → embed → store).

---

## 1. User Experience Flow

The industry has converged on a single pattern. Every major tool (Fivetran, Airbyte, Merge, Nango, Paragon) follows the same flow:

```
┌─────────────────────────────────────────────────────────────┐
│  1. BROWSE        Card grid with logos, search, categories  │
│  2. CONNECT       OAuth popup or API key form (1-2 clicks)  │
│  3. SELECT DATA   Pick streams/objects to sync              │
│  4. ACTIVATE      Start initial sync, show progress         │
│  5. MONITOR       Status indicators, sync history, errors   │
└─────────────────────────────────────────────────────────────┘
```

### UI Specifics

**Connector Grid** — Card-based layout with:
- Provider logo + name
- Status badge (Connected / Available / Coming Soon)
- Category grouping (Communication, CRM, Docs, Calendar)
- Search bar at the top for instant filtering
- "Connected" connectors pinned at the top with last-sync timestamp

**Connect Flow** — After clicking a card:
1. OAuth connectors: popup window → authorize → callback → done (2 clicks)
2. API key connectors: single input field + "Test Connection" button
3. Data selection: checkboxes for which data streams to ingest (emails, channels, docs, events)
4. Sync config: frequency picker (real-time / hourly / daily)

**Monitoring** — Per-connection:
- Green/amber/red status dot
- Last sync time + record count
- "Sync Now" button for manual trigger
- Expandable error log with actionable resolution steps

---

## 2. Connector Inventory (Mapped to ARCHITECTURE.md Sources)

| Source | Auth Method | Data Streams | Priority |
|--------|------------|--------------|----------|
| **Gmail** | OAuth 2.0 (Google) | Emails, threads, attachments | P0 |
| **Slack** | OAuth 2.0 (Slack) | Messages, threads, channels | P0 |
| **Coda** | API token / OAuth | Docs, tables, rows | P0 |
| **Google Calendar** | OAuth 2.0 (Google) | Events, attendees | P1 |
| **Gong** | OAuth 2.0 | Call transcripts, participants | P1 |
| **Zoom** | OAuth 2.0 | Meeting transcripts | P2 |
| **Manual** | API key (internal) | Direct API upload | P0 |

All sources normalize to the `MemoryDocument` interface before entering the BullMQ pipeline.

---

## 3. Auth Architecture

### Why OAuth Is Hard (Nango's findings from implementing 700+ APIs)

OAuth 2.0 spans 17 RFCs with 72 official parameters. Every provider implements a different subset:
- Jira requires `audience`; Google requires `prompt`; Microsoft demands `response_mode=query`
- Token request formats vary (Fitbit: headers, Notion: JSON, most: form-encoded)
- QuickBooks returns `realmID` only in the callback; Salesforce provides `instance_url` but omits expiration
- Slack has separate `user_scopes` vs `bot_scopes`
- Refresh token behavior varies: some issue new refresh tokens, others expect you to keep the original

### Recommended Approach: Nango (Open Source)

**Why Nango over building from scratch:**
- 700+ pre-built OAuth configurations — we only need 6-7
- Handles token storage, encryption, refresh, and revocation
- `ConnectUI` embeddable widget handles the entire auth flow
- Built-in proxy with rate limiting and credential injection
- TypeScript-native, self-hostable (Elastic License)
- Single function call to open auth:

```typescript
nango.openConnectUI({
  onEvent: (event) => {
    if (event.type === 'connect') {
      // Connection successful — trigger initial sync
      await triggerInitialSync(event.connectionId, event.providerConfigKey);
    }
  }
});
```

**Alternative: Build our own** — Only viable if we want exactly 3-4 connectors and never more. Even then, token refresh race conditions, provider-specific quirks, and encrypted storage add ~2 weeks of work per connector.

### Token Storage Schema

```sql
-- Nango handles this if we use it; otherwise:
CREATE TABLE connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  provider TEXT NOT NULL,              -- 'gmail', 'slack', 'coda', etc.
  provider_config_key TEXT NOT NULL,   -- maps to OAuth app config
  access_token_encrypted BYTEA NOT NULL,
  refresh_token_encrypted BYTEA,
  token_expires_at TIMESTAMPTZ,
  scopes TEXT[],
  provider_metadata JSONB,            -- instance_url, realm_id, etc.
  status TEXT DEFAULT 'active',       -- active, revoked, expired, error
  last_sync_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id, provider, provider_config_key)
);
```

---

## 4. Unified API vs Individual Connectors vs Integration Infrastructure

| Approach | Example | Pros | Cons |
|----------|---------|------|------|
| **Unified API** | Merge, Vessel | Ship 20+ integrations fast; normalized data model | Lowest common denominator; limited to vendor's categories; lock-in |
| **Individual Connectors** | Fivetran, Airbyte | Full API access; deep customization | N different auth flows; high maintenance per connector |
| **Integration Infrastructure** | Nango, Paragon | Managed auth + rate limiting; you write custom logic | More dev effort than unified API; still per-connector work |

### Recommendation: Integration Infrastructure (Nango)

**Rationale for our use case:**
1. We need *deep* access — extracting email threads, Slack threads, call transcripts — not just CRUD on standard objects
2. Our data goes through a custom extraction pipeline (Claude-powered NLP), so normalized CRUD APIs don't help
3. We only need 6-7 connectors, so the maintenance burden is manageable
4. Nango gives us managed auth, rate limiting, and the ConnectUI for free
5. We write custom "sync functions" in TypeScript that output `MemoryDocument` objects

---

## 5. Sync Architecture

### Webhook-Primary with Polling Fallback

```
┌─────────────┐     webhook      ┌──────────────┐     MemoryDocument     ┌─────────────┐
│   Provider   │ ──────────────> │  Webhook      │ ──────────────────────> │  BullMQ     │
│  (Gmail,     │                 │  Handler      │                         │  Ingest     │
│   Slack...)  │                 └──────────────┘                         │  Queue      │
│              │     poll (cron)  ┌──────────────┐     MemoryDocument     │             │
│              │ <───────────── │  Poll Worker  │ ──────────────────────> │             │
└─────────────┘                 │  (Trigger.dev)│                         └─────────────┘
                                └──────────────┘
```

| Provider | Primary | Fallback | Notes |
|----------|---------|----------|-------|
| Gmail | Push (Pub/Sub) | Poll every 5 min | Google Cloud Pub/Sub for real-time; `historyId` for incremental |
| Slack | Events API (webhook) | Poll via conversations.history | Socket Mode for dev; Events API for prod |
| Coda | Webhook (row changes) | Poll via API | Webhook on table row changes |
| Calendar | Push (Pub/Sub) | Poll every 15 min | Google Calendar push notifications |
| Gong | Webhook | Poll daily | Webhook on call completion |

### Incremental Sync

Every sync stores a **cursor** (provider-specific checkpoint):
- Gmail: `historyId`
- Slack: `latest` timestamp per channel
- Coda: row `updatedAt`
- Calendar: `syncToken`

```typescript
interface SyncState {
  connectionId: string;
  provider: string;
  cursor: Record<string, unknown>;  // provider-specific
  lastSyncAt: Date;
  lastSyncRecordCount: number;
  status: 'idle' | 'syncing' | 'error';
  errorMessage?: string;
}
```

First sync = full sync (backfill). Subsequent syncs = incremental from cursor. Periodic full sync (weekly) as consistency check.

### Deduplication

The `memory_documents.source_id` field (from ARCHITECTURE.md) is the dedup key:
- Gmail: `messageId`
- Slack: `channel_id:thread_ts:message_ts`
- Coda: `docId:tableId:rowId`
- Calendar: `eventId`

On conflict → update raw text + metadata, re-trigger extraction pipeline.

---

## 6. Rate Limiting Strategy

Rate limits are per-provider, per-OAuth-app, and sometimes per-user. Strategy:

```typescript
// BullMQ rate limiting per provider (from ARCHITECTURE.md)
const RATE_LIMITS = {
  gmail:    { max: 250, duration: 1000 },  // 250 req/sec (Google quota)
  slack:    { max: 50,  duration: 60000 }, // Tier 3: ~50/min
  coda:     { max: 100, duration: 60000 }, // 100/min
  gong:     { max: 60,  duration: 60000 }, // 60/min
  calendar: { max: 100, duration: 1000 },  // shared with Gmail quota
};
```

**Implementation:**
- BullMQ `RateLimiter` per provider queue
- Nango Proxy handles per-request rate limiting + `Retry-After` header respect
- Exponential backoff with jitter on 429 responses
- Circuit breaker: after 5 consecutive failures, pause provider for 5 min, alert user

---

## 7. Source Adapter Pattern

Each connector implements a common adapter interface that outputs `MemoryDocument`:

```typescript
interface SourceAdapter {
  /** Unique provider key */
  provider: string;

  /** Run a sync (incremental if cursor exists, full otherwise) */
  sync(connection: Connection, cursor?: SyncState): AsyncGenerator<MemoryDocument>;

  /** Handle an inbound webhook payload */
  handleWebhook(payload: unknown): MemoryDocument[];

  /** Test that the connection credentials work */
  testConnection(connection: Connection): Promise<{ ok: boolean; error?: string }>;

  /** Return available data streams for the config UI */
  listStreams(connection: Connection): Promise<Stream[]>;
}

interface Stream {
  id: string;          // 'emails', 'threads', 'channels', etc.
  name: string;        // Human-readable name
  description: string;
  defaultEnabled: boolean;
}
```

### Example: Gmail Adapter

```typescript
const gmailAdapter: SourceAdapter = {
  provider: 'gmail',

  async *sync(connection, cursor) {
    const gmail = google.gmail({ version: 'v1', auth: connection.oauthClient });

    if (cursor?.cursor?.historyId) {
      // Incremental: fetch history since last sync
      const history = await gmail.users.history.list({
        userId: 'me',
        startHistoryId: cursor.cursor.historyId,
      });
      for (const record of history.data.history ?? []) {
        for (const msg of record.messagesAdded ?? []) {
          yield normalizeGmailMessage(msg.message);
        }
      }
    } else {
      // Full sync: paginate through messages
      let pageToken: string | undefined;
      do {
        const list = await gmail.users.messages.list({
          userId: 'me',
          maxResults: 100,
          pageToken,
        });
        for (const msg of list.data.messages ?? []) {
          const full = await gmail.users.messages.get({ userId: 'me', id: msg.id! });
          yield normalizeGmailMessage(full.data);
        }
        pageToken = list.data.nextPageToken ?? undefined;
      } while (pageToken);
    }
  },

  handleWebhook(payload) {
    // Google Pub/Sub push notification
    const data = JSON.parse(Buffer.from(payload.message.data, 'base64').toString());
    // Returns historyId — actual messages fetched via incremental sync
    return []; // Webhook triggers a sync, doesn't contain full messages
  },

  async testConnection(connection) {
    try {
      await google.gmail({ version: 'v1', auth: connection.oauthClient })
        .users.getProfile({ userId: 'me' });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  listStreams: async () => [
    { id: 'emails', name: 'Emails', description: 'Email messages and threads', defaultEnabled: true },
    { id: 'labels', name: 'Labels', description: 'Gmail labels for categorization', defaultEnabled: false },
  ],
};
```

---

## 8. Hono API Routes (Connector Management)

```typescript
// src/api/routes/connectors.ts

// List available connectors with their status
GET  /api/connectors
// → [{ provider: 'gmail', name: 'Gmail', status: 'available'|'connected', lastSync: ... }]

// Initiate OAuth flow (returns redirect URL or Nango session token)
POST /api/connectors/:provider/connect
// → { authUrl: string } or { sessionToken: string } (for Nango ConnectUI)

// OAuth callback handler
GET  /api/connectors/:provider/callback?code=...&state=...

// Get connection details + sync status
GET  /api/connectors/:provider/status
// → { connected: true, streams: [...], lastSync: ..., recordCount: ..., errors: [...] }

// Update stream selection or sync config
PATCH /api/connectors/:provider/config
// ← { streams: ['emails', 'threads'], syncFrequency: '5m' }

// Disconnect (revoke tokens, stop syncs)
DELETE /api/connectors/:provider

// Trigger manual sync
POST /api/connectors/:provider/sync

// Webhook receiver (per-provider)
POST /api/webhooks/:provider
```

---

## 9. Frontend Component Structure

```
src/
  components/
    connectors/
      ConnectorGrid.tsx        -- Card grid with search + filters
      ConnectorCard.tsx         -- Individual card (logo, name, status badge)
      ConnectorSetup.tsx        -- Modal: auth → stream selection → activate
      ConnectorStatus.tsx       -- Connected view: last sync, record count, errors
      StreamSelector.tsx        -- Checkbox list of data streams
      SyncSchedulePicker.tsx    -- Frequency selector
```

### ConnectorCard States

```
┌──────────────────┐   ┌──────────────────┐   ┌──────────────────┐
│  [Gmail Logo]    │   │  [Gmail Logo]    │   │  [Gmail Logo]    │
│  Gmail           │   │  Gmail           │   │  Gmail           │
│                  │   │  ● Connected     │   │  ⚠ Error         │
│  [Connect]       │   │  Last sync: 2m   │   │  Auth expired    │
│                  │   │  [Settings]      │   │  [Reconnect]     │
└──────────────────┘   └──────────────────┘   └──────────────────┘
   Available              Connected              Error
```

---

## 10. Error Handling

### Error Categories (following Airbyte's pattern)

| Type | Example | User Message | Auto-Recovery |
|------|---------|--------------|---------------|
| `auth_error` | Token expired/revoked | "Gmail disconnected. Click to reconnect." | Attempt refresh first |
| `rate_limit` | 429 response | "Sync delayed — rate limited. Will retry." | Backoff + retry |
| `config_error` | Scope insufficient | "Gmail needs additional permissions. Click to re-authorize." | None — requires user action |
| `provider_error` | API 500 | "Gmail API is experiencing issues. We'll retry automatically." | Exponential backoff |
| `data_error` | Unexpected schema | Logged internally | Skip record, continue sync |

### Alerting

- **User-facing**: Status badge changes on connector card; notification for auth errors requiring action
- **Internal**: Trigger.dev job monitors connection health; Slack alert on repeated failures

---

## 11. Build Order

Aligned with ARCHITECTURE.md build order (step 7: Integration adapters):

| Phase | Scope | Delivers |
|-------|-------|----------|
| **Phase 0** | Manual adapter + API routes | `POST /ingest` works; can seed data via API |
| **Phase 1** | Nango setup + Gmail OAuth + Gmail adapter | First real connector end-to-end |
| **Phase 2** | Connector UI (grid + setup modal + status) | Users can self-serve connect Gmail |
| **Phase 3** | Slack adapter + Calendar adapter | Cover the 3 most common CSM data sources |
| **Phase 4** | Coda adapter (webhook + poll) | Full loop with Coda as integration surface |
| **Phase 5** | Gong/Zoom adapters | Call transcript ingestion |
| **Phase 6** | Monitoring dashboard + error handling polish | Production-ready reliability |

---

## 12. Open-Source Tools Considered

| Tool | What It Does | Verdict |
|------|-------------|---------|
| **Nango** | OAuth + auth management + ConnectUI + proxy | **USE** — handles the hardest part (auth) |
| **Airbyte** | Full ELT platform with 600+ connectors | Too heavy — we need custom extraction, not ELT |
| **Singer/Meltano** | Data pipeline taps + targets | Python-centric; doesn't fit our TS stack |
| **Trigger.dev** | Background jobs + cron | **Already in stack** — runs sync schedules |
| **BullMQ** | Job queue with rate limiting | **Already in stack** — handles ingestion pipeline |

### Why Not Airbyte?

Airbyte is designed for ELT (Extract-Load-Transform) into data warehouses. Our pipeline is Extract → **Claude NLP** → Embed → Store. We need the raw text for LLM extraction, not structured rows in a warehouse. Building lightweight adapters that output `MemoryDocument` is simpler than wrapping Airbyte's Docker-container-per-connector model.

---

## 13. Security Considerations

- **Token encryption**: AES-256-GCM at rest; Nango handles this if used
- **Scope minimization**: Request only the scopes we need (e.g., Gmail read-only, not full access)
- **Token isolation**: Per-user credential storage; no shared service accounts
- **Webhook verification**: Validate signatures per provider (Slack: `x-slack-signature`, Google: OIDC token)
- **GDPR**: Delete all stored data + revoke tokens on user request; log data access for audit
- **No secrets in code**: OAuth client IDs/secrets in environment variables only

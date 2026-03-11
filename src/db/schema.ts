import {
  pgTable,
  uuid,
  text,
  numeric,
  date,
  timestamp,
  integer,
  real,
  jsonb,
  uniqueIndex,
  index,
  customType,
} from "drizzle-orm/pg-core";

// Custom vector type for pgvector
const vector = customType<{ data: number[]; driverParam: string }>({
  dataType() {
    return "vector(1024)";
  },
  toDriver(value: number[]): string {
    return `[${value.join(",")}]`;
  },
  fromDriver(value: unknown): number[] {
    if (typeof value === "string") {
      return JSON.parse(value);
    }
    return value as number[];
  },
});

// ── Structured Layer ──────────────────────────────────────────────────

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    domain: text("domain"),
    tier: text("tier", { enum: ["enterprise", "mid-market", "smb"] }),
    arr: numeric("arr"),
    csmOwner: text("csm_owner"),
    industry: text("industry"),
    contractStart: date("contract_start"),
    contractEnd: date("contract_end"),
    renewalDate: date("renewal_date"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [index("accounts_name_idx").on(table.name)]
);

export const entityAliases = pgTable(
  "entity_aliases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id").references(() => accounts.id),
    alias: text("alias").notNull(),
    aliasType: text("alias_type", {
      enum: ["name", "domain", "abbreviation", "informal"],
    }),
    confidence: real("confidence").default(1.0),
  },
  (table) => [
    uniqueIndex("entity_aliases_unique").on(table.alias, table.aliasType),
    index("entity_aliases_lower_idx").on(table.alias),
  ]
);

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id").references(() => accounts.id),
    name: text("name").notNull(),
    email: text("email"),
    role: text("role"),
    sentiment: text("sentiment"),
    lastInteraction: timestamp("last_interaction", { withTimezone: true }),
  },
  (table) => [index("contacts_account_idx").on(table.accountId)]
);

export const healthScores = pgTable(
  "health_scores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id").references(() => accounts.id),
    score: integer("score"),
    sentimentScore: real("sentiment_score"),
    engagementScore: real("engagement_score"),
    signals: jsonb("signals"),
    measuredAt: timestamp("measured_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("health_scores_account_time_idx").on(
      table.accountId,
      table.measuredAt
    ),
  ]
);

export const commitments = pgTable(
  "commitments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id").references(() => accounts.id),
    description: text("description").notNull(),
    committedBy: text("committed_by"),
    committedTo: text("committed_to"),
    committedDate: date("committed_date"),
    dueDate: date("due_date"),
    status: text("status", {
      enum: ["open", "completed", "overdue", "cancelled", "at_risk"],
    }).default("open"),
    sourceDocumentId: uuid("source_document_id"),
    confidence: real("confidence").default(1.0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("commitments_account_status_idx").on(
      table.accountId,
      table.status,
      table.dueDate
    ),
  ]
);

export const actionItems = pgTable(
  "action_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id").references(() => accounts.id),
    description: text("description").notNull(),
    owner: text("owner"),
    dueDate: date("due_date"),
    status: text("status", {
      enum: ["pending", "in_progress", "completed", "cancelled"],
    }).default("pending"),
    sourceDocumentId: uuid("source_document_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [index("action_items_account_idx").on(table.accountId)]
);

// ── Semantic Layer ────────────────────────────────────────────────────

export const SOURCE_TYPES = [
  "gmail",
  "slack",
  "coda",
  "calendar",
  "gong",
  "zoom",
  "manual",
] as const;

export type SourceType = (typeof SOURCE_TYPES)[number];

export const memoryDocuments = pgTable(
  "memory_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id").references(() => accounts.id),
    source: text("source", { enum: SOURCE_TYPES }).notNull(),
    sourceId: text("source_id"),
    title: text("title"),
    rawText: text("raw_text").notNull(),
    participants: text("participants").array(),
    documentDate: timestamp("document_date", { withTimezone: true }),
    metadata: jsonb("metadata"),
    processingStatus: text("processing_status", {
      enum: ["pending", "processing", "completed", "failed"],
    }).default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("memory_docs_source_unique").on(table.source, table.sourceId),
    index("memory_docs_account_date_idx").on(
      table.accountId,
      table.documentDate
    ),
    index("memory_docs_status_idx").on(table.processingStatus),
  ]
);

export const memoryChunks = pgTable(
  "memory_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id").references(() => memoryDocuments.id, {
      onDelete: "cascade",
    }),
    accountId: uuid("account_id").references(() => accounts.id),
    chunkText: text("chunk_text").notNull(),
    chunkContext: text("chunk_context"),
    embedding: vector("embedding"),
    chunkIndex: integer("chunk_index"),
    tokenCount: integer("token_count"),
    source: text("source", { enum: SOURCE_TYPES }).notNull(),
    documentDate: timestamp("document_date", { withTimezone: true }),
    participants: text("participants").array(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("memory_chunks_account_date_idx").on(
      table.accountId,
      table.documentDate
    ),
    index("memory_chunks_document_idx").on(table.documentId),
  ]
);

// ── Connector State ───────────────────────────────────────────────────

export const connections = pgTable(
  "connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    provider: text("provider").notNull(),
    providerConfigKey: text("provider_config_key").notNull(),
    accessTokenEncrypted: text("access_token_encrypted"),
    refreshTokenEncrypted: text("refresh_token_encrypted"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    scopes: text("scopes").array(),
    providerMetadata: jsonb("provider_metadata"),
    status: text("status", {
      enum: ["active", "revoked", "expired", "error"],
    }).default("active"),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("connections_unique").on(
      table.userId,
      table.provider,
      table.providerConfigKey
    ),
  ]
);

export const syncStates = pgTable(
  "sync_states",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    connectionId: uuid("connection_id").references(() => connections.id),
    provider: text("provider").notNull(),
    cursor: jsonb("cursor"),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastSyncRecordCount: integer("last_sync_record_count"),
    status: text("status", {
      enum: ["idle", "syncing", "error"],
    }).default("idle"),
    errorMessage: text("error_message"),
  },
  (table) => [index("sync_states_connection_idx").on(table.connectionId)]
);

// ── CLAW Feedback ─────────────────────────────────────────────────────

export const alertFeedback = pgTable(
  "alert_feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    alertType: text("alert_type").notNull(),
    accountId: uuid("account_id").references(() => accounts.id),
    wasUseful: integer("was_useful"), // 1 = useful, 0 = not, null = no feedback
    csmId: text("csm_id"),
    feedbackText: text("feedback_text"),
    alertPayload: jsonb("alert_payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("alert_feedback_type_idx").on(table.alertType, table.createdAt),
  ]
);

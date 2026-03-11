import { z } from "zod";

// ── Source Types ───────────────────────────────────────────────────────

export const sourceTypeSchema = z.enum([
  "gmail",
  "slack",
  "coda",
  "calendar",
  "gong",
  "zoom",
  "manual",
]);
export type SourceType = z.infer<typeof sourceTypeSchema>;

// ── Memory Document (universal contract for all connectors) ───────────

export const memoryDocumentSchema = z.object({
  source: sourceTypeSchema,
  sourceId: z.string(),
  accountId: z.string().uuid().optional(),
  title: z.string().optional(),
  rawText: z.string().min(1),
  participants: z.array(z.string()).default([]),
  documentDate: z.coerce.date(),
  metadata: z.record(z.unknown()).default({}),
});
export type MemoryDocument = z.infer<typeof memoryDocumentSchema>;

// ── API Request Schemas ───────────────────────────────────────────────

export const ingestRequestSchema = z.object({
  documents: z.array(memoryDocumentSchema).min(1).max(100),
});

export const queryRequestSchema = z.object({
  query: z.string().min(1),
  accountId: z.string().uuid().optional(),
  dateRange: z
    .object({
      start: z.coerce.date(),
      end: z.coerce.date(),
    })
    .optional(),
  limit: z.number().int().min(1).max(50).default(10),
});
export type QueryRequest = z.infer<typeof queryRequestSchema>;

export const createAccountSchema = z.object({
  name: z.string().min(1),
  domain: z.string().optional(),
  tier: z.enum(["enterprise", "mid-market", "smb"]).optional(),
  arr: z.number().optional(),
  csmOwner: z.string().optional(),
  industry: z.string().optional(),
  contractStart: z.coerce.date().optional(),
  contractEnd: z.coerce.date().optional(),
  renewalDate: z.coerce.date().optional(),
  aliases: z.array(z.string()).optional(),
});

// ── API Response Schemas ──────────────────────────────────────────────

export const queryResponseSchema = z.object({
  answer: z.string(),
  structuredResults: z.array(z.record(z.unknown())),
  semanticResults: z.array(
    z.object({
      text: z.string(),
      source: sourceTypeSchema,
      date: z.string().optional(),
      similarity: z.number(),
    })
  ),
  metadata: z.object({
    strategy: z.enum(["sql_only", "vector_only", "hybrid"]),
    structuredCount: z.number(),
    semanticCount: z.number(),
    durationMs: z.number(),
  }),
});
export type QueryResponse = z.infer<typeof queryResponseSchema>;

export const healthTimelineSchema = z.object({
  accountId: z.string().uuid(),
  accountName: z.string(),
  currentScore: z.number().nullable(),
  trend: z.enum(["improving", "stable", "declining", "insufficient_data"]),
  history: z.array(
    z.object({
      score: z.number(),
      sentimentScore: z.number().nullable(),
      engagementScore: z.number().nullable(),
      measuredAt: z.string(),
      signals: z.record(z.unknown()).nullable(),
    })
  ),
});

export const accountBriefingSchema = z.object({
  accountId: z.string().uuid(),
  accountName: z.string(),
  tier: z.string().nullable(),
  arr: z.string().nullable(),
  csmOwner: z.string().nullable(),
  renewalDate: z.string().nullable(),
  healthScore: z.number().nullable(),
  healthTrend: z.string(),
  openCommitments: z.array(z.record(z.unknown())),
  pendingActionItems: z.array(z.record(z.unknown())),
  recentConversations: z.array(z.record(z.unknown())),
  briefingSummary: z.string(),
});

// ── Extraction Schemas ────────────────────────────────────────────────

export const extractedCommitmentSchema = z.object({
  description: z.string(),
  committedBy: z.string().optional(),
  committedTo: z.string().optional(),
  dueDate: z.string().optional(),
  confidence: z.number().min(0).max(1),
});

export const extractedActionItemSchema = z.object({
  description: z.string(),
  owner: z.string().optional(),
  dueDate: z.string().optional(),
});

export const extractedSentimentSchema = z.object({
  overall: z.number().min(-1).max(1),
  perParticipant: z.record(z.number()).optional(),
  signals: z.array(z.string()),
});

export const extractedEntitiesSchema = z.object({
  mentions: z.array(
    z.object({
      name: z.string(),
      type: z.enum(["company", "person", "product", "feature"]),
      confidence: z.number(),
    })
  ),
});

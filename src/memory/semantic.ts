import { db, schema } from "../db/index.js";
import { embedQuery } from "../lib/voyage.js";
import { sql, and, eq, gte, lte } from "drizzle-orm";

export interface SemanticResult {
  chunkText: string;
  chunkContext: string | null;
  source: string;
  documentDate: Date | null;
  participants: string[] | null;
  similarity: number;
  documentId: string | null;
}

interface SemanticSearchOptions {
  query: string;
  accountId?: string;
  dateRange?: { start: Date; end: Date };
  limit?: number;
}

export async function querySemanticMemory(
  options: SemanticSearchOptions
): Promise<SemanticResult[]> {
  const { query, accountId, dateRange, limit = 15 } = options;

  // Embed the query
  const queryEmbedding = await embedQuery(query);
  const embeddingStr = `[${queryEmbedding.join(",")}]`;

  // Build conditions
  const conditions = [];
  if (accountId) {
    conditions.push(eq(schema.memoryChunks.accountId, accountId));
  }
  if (dateRange) {
    conditions.push(gte(schema.memoryChunks.documentDate, dateRange.start));
    conditions.push(lte(schema.memoryChunks.documentDate, dateRange.end));
  }

  // Vector similarity search with metadata filters
  const rows = await db
    .select({
      chunkText: schema.memoryChunks.chunkText,
      chunkContext: schema.memoryChunks.chunkContext,
      source: schema.memoryChunks.source,
      documentDate: schema.memoryChunks.documentDate,
      participants: schema.memoryChunks.participants,
      documentId: schema.memoryChunks.documentId,
      similarity: sql<number>`1 - (${schema.memoryChunks.embedding} <=> ${embeddingStr}::vector)`,
    })
    .from(schema.memoryChunks)
    .where(
      conditions.length > 0
        ? and(...conditions, sql`${schema.memoryChunks.embedding} IS NOT NULL`)
        : sql`${schema.memoryChunks.embedding} IS NOT NULL`
    )
    .orderBy(sql`${schema.memoryChunks.embedding} <=> ${embeddingStr}::vector`)
    .limit(limit);

  return rows.map((r) => ({
    chunkText: r.chunkText,
    chunkContext: r.chunkContext,
    source: r.source,
    documentDate: r.documentDate,
    participants: r.participants,
    similarity: r.similarity,
    documentId: r.documentId,
  }));
}

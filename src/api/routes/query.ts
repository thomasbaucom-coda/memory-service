import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { queryRequestSchema } from "../../types/schemas.js";
import { decomposeQuery } from "../../memory/query-router.js";
import { queryStructured } from "../../memory/structured.js";
import { querySemanticMemory } from "../../memory/semantic.js";
import { fuseResults } from "../../memory/fusion.js";
import { synthesizeAnswer } from "../../memory/synthesizer.js";

const app = new Hono();

app.post("/", zValidator("json", queryRequestSchema), async (c) => {
  const { query, accountId, dateRange, limit } = c.req.valid("json");
  const startTime = Date.now();

  // Step 1: Decompose the query
  const decomposed = await decomposeQuery(query);

  // Override account if explicitly provided
  if (accountId) {
    decomposed.structuredQuery.filters.accountId = accountId;
  }

  // Step 2: Parallel retrieval based on strategy
  let structuredResults: Awaited<ReturnType<typeof queryStructured>> = [];
  let semanticResults: Awaited<ReturnType<typeof querySemanticMemory>> = [];

  if (decomposed.strategy === "sql_only" || decomposed.strategy === "hybrid") {
    structuredResults = await queryStructured(decomposed);
  }

  if (decomposed.strategy === "vector_only" || decomposed.strategy === "hybrid") {
    try {
      semanticResults = await querySemanticMemory({
        query: decomposed.semanticQuery,
        accountId: accountId || undefined,
        dateRange: dateRange
          ? { start: new Date(dateRange.start), end: new Date(dateRange.end) }
          : undefined,
        limit,
      });
    } catch (e) {
      // Vector search unavailable (no Voyage key or no embeddings) — fall back to structured only
      console.warn(`[query] Semantic search failed, falling back to structured: ${(e as Error).message}`);
      if (decomposed.strategy === "vector_only") {
        decomposed.strategy = "sql_only";
        decomposed.structuredQuery.tables = ["commitments", "action_items", "accounts"];
        structuredResults = await queryStructured(decomposed);
      }
    }
  }

  // Step 3: Fuse results via RRF
  const fused = fuseResults(structuredResults, semanticResults, limit);

  // Step 4: Synthesize answer
  const answer = await synthesizeAnswer(query, fused, decomposed.strategy);

  const durationMs = Date.now() - startTime;

  return c.json({
    answer,
    structuredResults: structuredResults.map((r) => r.data),
    semanticResults: semanticResults.map((r) => ({
      text: r.chunkText,
      source: r.source,
      date: r.documentDate?.toISOString(),
      similarity: r.similarity,
    })),
    metadata: {
      strategy: decomposed.strategy,
      structuredCount: structuredResults.length,
      semanticCount: semanticResults.length,
      durationMs,
    },
  });
});

export { app as queryRoutes };

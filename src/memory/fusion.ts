import type { StructuredResult } from "./structured.js";
import type { SemanticResult } from "./semantic.js";

export interface FusedResult {
  type: "structured" | "semantic";
  rank: number;
  rrfScore: number;
  content: string;
  metadata: Record<string, unknown>;
}

const RRF_K = 60; // Standard constant for Reciprocal Rank Fusion

/**
 * Reciprocal Rank Fusion (RRF)
 *
 * Merges results from structured (SQL) and semantic (vector) retrievers
 * using rank position rather than raw scores, which are on incomparable scales.
 *
 * RRF_score(d) = Σ(1 / (k + rank_i(d)))
 */
export function fuseResults(
  structuredResults: StructuredResult[],
  semanticResults: SemanticResult[],
  limit = 10
): FusedResult[] {
  const scoreMap = new Map<string, FusedResult>();

  // Score structured results by their rank
  structuredResults.forEach((result, rank) => {
    const key = `structured:${result.table}:${JSON.stringify(result.data.id || rank)}`;
    const rrfScore = 1 / (RRF_K + rank);
    const content = formatStructuredResult(result);

    scoreMap.set(key, {
      type: "structured",
      rank,
      rrfScore,
      content,
      metadata: {
        table: result.table,
        ...result.data,
      },
    });
  });

  // Score semantic results by their rank
  semanticResults.forEach((result, rank) => {
    const key = `semantic:${result.documentId}:${rank}`;
    const rrfScore = 1 / (RRF_K + rank);

    const existing = scoreMap.get(key);
    if (existing) {
      // Same document found in both — combine scores
      existing.rrfScore += rrfScore;
    } else {
      scoreMap.set(key, {
        type: "semantic",
        rank,
        rrfScore,
        content: formatSemanticResult(result),
        metadata: {
          source: result.source,
          date: result.documentDate?.toISOString(),
          participants: result.participants,
          similarity: result.similarity,
        },
      });
    }
  });

  // Sort by RRF score descending, take top N
  return Array.from(scoreMap.values())
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, limit);
}

function formatStructuredResult(result: StructuredResult): string {
  const d = result.data;
  switch (result.table) {
    case "commitments":
      return `[Commitment] ${d.description} (by: ${d.committedBy || "unknown"}, status: ${d.status}, due: ${d.dueDate || "unset"})`;
    case "action_items":
      return `[Action Item] ${d.description} (owner: ${d.owner || "unassigned"}, status: ${d.status}, due: ${d.dueDate || "unset"})`;
    case "health_scores":
      return `[Health Score] Score: ${d.score}/100, Sentiment: ${d.sentimentScore}, Measured: ${d.measuredAt}`;
    case "accounts":
      return `[Account] ${d.name} (tier: ${d.tier}, ARR: ${d.arr}, CSM: ${d.csmOwner})`;
    case "contacts":
      return `[Contact] ${d.name} (${d.role || "no role"}, ${d.email || "no email"})`;
    default:
      return `[${result.table}] ${JSON.stringify(d)}`;
  }
}

function formatSemanticResult(result: SemanticResult): string {
  const date = result.documentDate
    ? result.documentDate.toISOString().split("T")[0]
    : "unknown date";
  const participants = result.participants?.join(", ") || "unknown participants";
  return `[${result.source} - ${date} - ${participants}]\n${result.chunkText}`;
}

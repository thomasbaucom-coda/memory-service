import { extractWithClaude } from "../lib/claude.js";

export interface DecomposedQuery {
  strategy: "sql_only" | "vector_only" | "hybrid";
  structuredQuery: {
    tables: string[];
    filters: Record<string, unknown>;
    dateRange?: { start: string; end: string };
  };
  semanticQuery: string;
  accountName?: string;
}

const SYSTEM_PROMPT = `You are a query router for a Customer Success memory system. The system has two data layers:

STRUCTURED (SQL): accounts, commitments, action_items, health_scores, contacts
- Use for: specific data lookups, filtering by status/date/tier, aggregations

SEMANTIC (Vector search over conversation history, emails, meeting notes):
- Use for: "what did we discuss", "what concerns were raised", contextual/fuzzy queries

Analyze the user's natural language query and decompose it into:

1. strategy: "sql_only" | "vector_only" | "hybrid"
   - sql_only: purely structured data ("what's Acme's ARR?", "list overdue commitments")
   - vector_only: purely conversational/contextual ("what was the tone of our last call?")
   - hybrid: needs both ("what did we promise Acme last quarter?" needs commitments table + conversation search)

2. structuredQuery: { tables: string[], filters: {}, dateRange?: { start, end } }
   - tables: which structured tables to query
   - filters: key-value filters (accountName, status, tier, etc.)
   - dateRange: ISO date strings if a time range is specified or implied

3. semanticQuery: a search string optimized for semantic similarity search
   - Expand the query with synonyms and related terms
   - e.g., "promises" → "promises, commitments, we will deliver, agreed to, action items"

4. accountName: extracted account/company name if mentioned

Return valid JSON only.`;

export async function decomposeQuery(
  query: string
): Promise<DecomposedQuery> {
  const result = await extractWithClaude<DecomposedQuery>(
    SYSTEM_PROMPT,
    `User query: "${query}"\n\nCurrent date: ${new Date().toISOString().split("T")[0]}`
  );
  return result;
}

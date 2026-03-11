import { db, schema } from "../db/index.js";
import { eq, ilike, sql } from "drizzle-orm";

interface ResolvedEntity {
  accountId: string;
  confidence: number;
  method: "exact_alias" | "domain" | "fuzzy" | "llm";
}

/**
 * 5-layer entity resolution:
 * 1. Exact alias match (fastest)
 * 2. Domain match (high confidence)
 * 3. Fuzzy string match (Levenshtein)
 * 4. Embedding similarity (TODO: implement with pgvector)
 * 5. LLM fallback (expensive, last resort)
 */
export async function resolveEntity(
  mention: string
): Promise<ResolvedEntity | null> {
  const normalized = mention.toLowerCase().trim();

  // Layer 1: Exact alias match
  const exactMatch = await db
    .select({
      accountId: schema.entityAliases.accountId,
      confidence: schema.entityAliases.confidence,
    })
    .from(schema.entityAliases)
    .where(ilike(schema.entityAliases.alias, normalized))
    .limit(1);

  if (exactMatch.length > 0 && exactMatch[0].accountId) {
    return {
      accountId: exactMatch[0].accountId,
      confidence: exactMatch[0].confidence ?? 1.0,
      method: "exact_alias",
    };
  }

  // Layer 2: Domain match (strip common suffixes, check account domains)
  const domainGuess = extractDomain(mention);
  if (domainGuess) {
    const domainMatch = await db
      .select({ id: schema.accounts.id })
      .from(schema.accounts)
      .where(ilike(schema.accounts.domain, domainGuess))
      .limit(1);

    if (domainMatch.length > 0) {
      // Store this alias for future instant matches
      await storeAlias(domainMatch[0].id, mention, "informal");
      return {
        accountId: domainMatch[0].id,
        confidence: 0.95,
        method: "domain",
      };
    }
  }

  // Layer 3: Fuzzy match using Levenshtein distance
  const stripped = stripBusinessSuffix(normalized);
  const fuzzyMatch = await db
    .select({
      accountId: schema.entityAliases.accountId,
      alias: schema.entityAliases.alias,
    })
    .from(schema.entityAliases)
    .where(
      sql`levenshtein(lower(${schema.entityAliases.alias}), ${stripped}) < ${Math.max(2, Math.floor(stripped.length * 0.2))}`
    )
    .limit(1);

  if (fuzzyMatch.length > 0 && fuzzyMatch[0].accountId) {
    await storeAlias(fuzzyMatch[0].accountId, mention, "informal");
    return {
      accountId: fuzzyMatch[0].accountId,
      confidence: 0.7,
      method: "fuzzy",
    };
  }

  // Layer 4 & 5: Embedding similarity and LLM fallback (TODO)
  // For now, return null — these will be added iteratively

  return null;
}

async function storeAlias(
  accountId: string,
  alias: string,
  type: "name" | "domain" | "abbreviation" | "informal"
): Promise<void> {
  await db
    .insert(schema.entityAliases)
    .values({ accountId, alias: alias.toLowerCase(), aliasType: type })
    .onConflictDoNothing();
}

function stripBusinessSuffix(name: string): string {
  return name
    .replace(
      /\b(inc|corp|corporation|llc|ltd|limited|ag|gmbh|sa|co|company|group|holdings)\b\.?/gi,
      ""
    )
    .trim()
    .replace(/[,.]$/, "")
    .trim();
}

function extractDomain(mention: string): string | null {
  // Check if the mention looks like a domain
  const domainMatch = mention.match(/[\w-]+\.(com|io|ai|co|org|net|dev)/i);
  if (domainMatch) return domainMatch[0].toLowerCase();

  // Try to construct a plausible domain from the company name
  const stripped = stripBusinessSuffix(mention.toLowerCase());
  if (stripped.length > 2 && !stripped.includes(" ")) {
    return `${stripped}.com`;
  }

  return null;
}

import { db, schema } from "../db/index.js";
import { eq, and, gte, lte, ilike, sql } from "drizzle-orm";
import type { DecomposedQuery } from "./query-router.js";

export interface StructuredResult {
  table: string;
  data: Record<string, unknown>;
}

export async function queryStructured(
  decomposed: DecomposedQuery
): Promise<StructuredResult[]> {
  const results: StructuredResult[] = [];
  const accountId = decomposed.accountName
    ? await resolveAccountId(decomposed.accountName)
    : undefined;

  for (const table of decomposed.structuredQuery.tables) {
    switch (table) {
      case "commitments":
        results.push(
          ...(await queryCommitments(accountId, decomposed))
        );
        break;
      case "action_items":
        results.push(
          ...(await queryActionItems(accountId, decomposed))
        );
        break;
      case "health_scores":
        results.push(
          ...(await queryHealthScores(accountId, decomposed))
        );
        break;
      case "accounts":
        results.push(...(await queryAccounts(accountId, decomposed)));
        break;
      case "contacts":
        results.push(...(await queryContacts(accountId)));
        break;
    }
  }

  return results;
}

async function resolveAccountId(name: string): Promise<string | undefined> {
  // Check aliases first
  const alias = await db
    .select({ accountId: schema.entityAliases.accountId })
    .from(schema.entityAliases)
    .where(ilike(schema.entityAliases.alias, `%${name}%`))
    .limit(1);

  if (alias.length > 0 && alias[0].accountId) return alias[0].accountId;

  // Fall back to account name
  const account = await db
    .select({ id: schema.accounts.id })
    .from(schema.accounts)
    .where(ilike(schema.accounts.name, `%${name}%`))
    .limit(1);

  return account[0]?.id;
}

async function queryCommitments(
  accountId: string | undefined,
  decomposed: DecomposedQuery
): Promise<StructuredResult[]> {
  const conditions = [];
  if (accountId) conditions.push(eq(schema.commitments.accountId, accountId));
  if (decomposed.structuredQuery.filters.status) {
    conditions.push(
      eq(
        schema.commitments.status,
        decomposed.structuredQuery.filters.status as "open" | "completed" | "overdue" | "cancelled" | "at_risk"
      )
    );
  }
  if (decomposed.structuredQuery.dateRange) {
    conditions.push(
      gte(schema.commitments.committedDate, decomposed.structuredQuery.dateRange.start)
    );
    conditions.push(
      lte(schema.commitments.committedDate, decomposed.structuredQuery.dateRange.end)
    );
  }

  const rows = await db
    .select()
    .from(schema.commitments)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(sql`${schema.commitments.committedDate} DESC`)
    .limit(20);

  return rows.map((r) => ({ table: "commitments", data: r as unknown as Record<string, unknown> }));
}

async function queryActionItems(
  accountId: string | undefined,
  decomposed: DecomposedQuery
): Promise<StructuredResult[]> {
  const conditions = [];
  if (accountId) conditions.push(eq(schema.actionItems.accountId, accountId));
  if (decomposed.structuredQuery.filters.status) {
    conditions.push(
      eq(
        schema.actionItems.status,
        decomposed.structuredQuery.filters.status as "pending" | "in_progress" | "completed" | "cancelled"
      )
    );
  }

  const rows = await db
    .select()
    .from(schema.actionItems)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .limit(20);

  return rows.map((r) => ({ table: "action_items", data: r as unknown as Record<string, unknown> }));
}

async function queryHealthScores(
  accountId: string | undefined,
  _decomposed: DecomposedQuery
): Promise<StructuredResult[]> {
  const conditions = [];
  if (accountId) conditions.push(eq(schema.healthScores.accountId, accountId));

  const rows = await db
    .select()
    .from(schema.healthScores)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(sql`${schema.healthScores.measuredAt} DESC`)
    .limit(10);

  return rows.map((r) => ({ table: "health_scores", data: r as unknown as Record<string, unknown> }));
}

async function queryAccounts(
  accountId: string | undefined,
  _decomposed: DecomposedQuery
): Promise<StructuredResult[]> {
  const conditions = [];
  if (accountId) conditions.push(eq(schema.accounts.id, accountId));

  const rows = await db
    .select()
    .from(schema.accounts)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .limit(10);

  return rows.map((r) => ({ table: "accounts", data: r as unknown as Record<string, unknown> }));
}

async function queryContacts(
  accountId: string | undefined
): Promise<StructuredResult[]> {
  if (!accountId) return [];

  const rows = await db
    .select()
    .from(schema.contacts)
    .where(eq(schema.contacts.accountId, accountId))
    .limit(20);

  return rows.map((r) => ({ table: "contacts", data: r as unknown as Record<string, unknown> }));
}

import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { createAccountSchema } from "../../types/schemas.js";
import { db, schema } from "../../db/index.js";
import { eq, sql, desc } from "drizzle-orm";

const app = new Hono();

// List all accounts
app.get("/", async (c) => {
  const rows = await db
    .select()
    .from(schema.accounts)
    .orderBy(schema.accounts.name);
  return c.json(rows);
});

// Get single account
app.get("/:id", async (c) => {
  const id = c.req.param("id");
  const [account] = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.id, id))
    .limit(1);

  if (!account) return c.json({ error: "Account not found" }, 404);
  return c.json(account);
});

// Create account
app.post("/", zValidator("json", createAccountSchema), async (c) => {
  const data = c.req.valid("json");

  const [account] = await db
    .insert(schema.accounts)
    .values({
      name: data.name,
      domain: data.domain,
      tier: data.tier,
      arr: data.arr?.toString(),
      csmOwner: data.csmOwner,
      industry: data.industry,
      contractStart: data.contractStart?.toISOString().split("T")[0],
      contractEnd: data.contractEnd?.toISOString().split("T")[0],
      renewalDate: data.renewalDate?.toISOString().split("T")[0],
    })
    .returning();

  // Store aliases
  if (data.aliases?.length) {
    await db.insert(schema.entityAliases).values(
      data.aliases.map((alias) => ({
        accountId: account.id,
        alias: alias.toLowerCase(),
        aliasType: "name" as const,
      }))
    );
  }

  // Always add the primary name as an alias
  await db
    .insert(schema.entityAliases)
    .values({
      accountId: account.id,
      alias: data.name.toLowerCase(),
      aliasType: "name" as const,
    })
    .onConflictDoNothing();

  // Add domain as alias if provided
  if (data.domain) {
    await db
      .insert(schema.entityAliases)
      .values({
        accountId: account.id,
        alias: data.domain.toLowerCase(),
        aliasType: "domain" as const,
      })
      .onConflictDoNothing();
  }

  return c.json(account, 201);
});

// Get account briefing
app.get("/:id/briefing", async (c) => {
  const id = c.req.param("id");

  const [account] = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.id, id))
    .limit(1);

  if (!account) return c.json({ error: "Account not found" }, 404);

  // Parallel data fetches
  const [openCommitments, pendingActions, latestHealth, recentDocs] =
    await Promise.all([
      db
        .select()
        .from(schema.commitments)
        .where(eq(schema.commitments.accountId, id))
        .orderBy(desc(schema.commitments.createdAt))
        .limit(10),
      db
        .select()
        .from(schema.actionItems)
        .where(eq(schema.actionItems.accountId, id))
        .orderBy(desc(schema.actionItems.createdAt))
        .limit(10),
      db
        .select()
        .from(schema.healthScores)
        .where(eq(schema.healthScores.accountId, id))
        .orderBy(desc(schema.healthScores.measuredAt))
        .limit(1),
      db
        .select({
          id: schema.memoryDocuments.id,
          source: schema.memoryDocuments.source,
          title: schema.memoryDocuments.title,
          documentDate: schema.memoryDocuments.documentDate,
          participants: schema.memoryDocuments.participants,
        })
        .from(schema.memoryDocuments)
        .where(eq(schema.memoryDocuments.accountId, id))
        .orderBy(desc(schema.memoryDocuments.documentDate))
        .limit(5),
    ]);

  return c.json({
    account,
    healthScore: latestHealth[0] ?? null,
    openCommitments,
    pendingActionItems: pendingActions,
    recentConversations: recentDocs,
  });
});

export { app as accountRoutes };

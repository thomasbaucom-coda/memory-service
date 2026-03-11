import { Hono } from "hono";
import { db, schema } from "../../db/index.js";
import { eq, desc } from "drizzle-orm";

const app = new Hono();

// Get health timeline for an account
app.get("/:accountId/health", async (c) => {
  const accountId = c.req.param("accountId");

  const [account] = await db
    .select({ name: schema.accounts.name })
    .from(schema.accounts)
    .where(eq(schema.accounts.id, accountId))
    .limit(1);

  if (!account) return c.json({ error: "Account not found" }, 404);

  const history = await db
    .select()
    .from(schema.healthScores)
    .where(eq(schema.healthScores.accountId, accountId))
    .orderBy(desc(schema.healthScores.measuredAt))
    .limit(30);

  // Determine trend
  let trend: "improving" | "stable" | "declining" | "insufficient_data" =
    "insufficient_data";
  if (history.length >= 3) {
    const recent = history.slice(0, 3).reduce((sum, h) => sum + (h.score ?? 0), 0) / 3;
    const older = history.slice(-3).reduce((sum, h) => sum + (h.score ?? 0), 0) / 3;
    const delta = recent - older;
    if (delta > 5) trend = "improving";
    else if (delta < -5) trend = "declining";
    else trend = "stable";
  }

  return c.json({
    accountId,
    accountName: account.name,
    currentScore: history[0]?.score ?? null,
    trend,
    history: history.map((h) => ({
      score: h.score,
      sentimentScore: h.sentimentScore,
      engagementScore: h.engagementScore,
      measuredAt: h.measuredAt?.toISOString(),
      signals: h.signals,
    })),
  });
});

// Get latest health score
app.get("/:accountId/health/latest", async (c) => {
  const accountId = c.req.param("accountId");

  const [latest] = await db
    .select()
    .from(schema.healthScores)
    .where(eq(schema.healthScores.accountId, accountId))
    .orderBy(desc(schema.healthScores.measuredAt))
    .limit(1);

  if (!latest) return c.json({ error: "No health scores found" }, 404);
  return c.json(latest);
});

export { app as healthRoutes };

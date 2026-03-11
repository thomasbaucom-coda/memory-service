import { db, schema } from "../../db/index.js";
import { CLAW_CONFIG } from "../config.js";
import { lte, gte, sql, desc, eq } from "drizzle-orm";
import { synthesizeWithClaude } from "../../lib/claude.js";

interface RenewalBrief {
  accountId: string;
  accountName: string;
  renewalDate: string;
  daysUntilRenewal: number;
  tier: string | null;
  arr: string | null;
  csmOwner: string | null;
  healthScore: number | null;
  healthTrend: string;
  openCommitments: number;
  brief: string;
}

/**
 * Renewal Prep — Weekly Monday 9am
 *
 * Generates comprehensive renewal briefs for accounts
 * renewing within 60 days.
 */
export async function runRenewalPrep(): Promise<RenewalBrief[]> {
  const { daysAhead } = CLAW_CONFIG.renewalPrep;

  const today = new Date();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() + daysAhead);

  // Find accounts approaching renewal
  const upcoming = await db
    .select()
    .from(schema.accounts)
    .where(
      sql`${schema.accounts.renewalDate} BETWEEN ${today.toISOString().split("T")[0]} AND ${cutoff.toISOString().split("T")[0]}`
    )
    .orderBy(sql`${schema.accounts.renewalDate} ASC`);

  const briefs: RenewalBrief[] = [];

  for (const account of upcoming) {
    // Gather context for the brief
    const [healthScores, commitments, recentDocs] = await Promise.all([
      db
        .select()
        .from(schema.healthScores)
        .where(eq(schema.healthScores.accountId, account.id))
        .orderBy(desc(schema.healthScores.measuredAt))
        .limit(5),
      db
        .select()
        .from(schema.commitments)
        .where(eq(schema.commitments.accountId, account.id)),
      db
        .select({ title: schema.memoryDocuments.title, source: schema.memoryDocuments.source })
        .from(schema.memoryDocuments)
        .where(eq(schema.memoryDocuments.accountId, account.id))
        .orderBy(desc(schema.memoryDocuments.documentDate))
        .limit(5),
    ]);

    const latestHealth = healthScores[0]?.score ?? null;
    const healthTrend =
      healthScores.length >= 2
        ? (healthScores[0]?.score ?? 0) > (healthScores[1]?.score ?? 0)
          ? "improving"
          : "declining"
        : "insufficient_data";

    const openCommitmentCount = commitments.filter(
      (c) => c.status === "open" || c.status === "at_risk" || c.status === "overdue"
    ).length;

    const daysUntilRenewal = account.renewalDate
      ? Math.ceil(
          (new Date(account.renewalDate).getTime() - Date.now()) /
            (1000 * 60 * 60 * 24)
        )
      : -1;

    // Generate brief via Claude
    const brief = await synthesizeWithClaude(
      "You are a Customer Success renewal strategist. Generate a concise renewal preparation brief.",
      `Account: ${account.name}
Tier: ${account.tier}
ARR: ${account.arr}
Renewal Date: ${account.renewalDate} (${daysUntilRenewal} days)
CSM: ${account.csmOwner}
Health Score: ${latestHealth}/100 (${healthTrend})
Open Commitments: ${openCommitmentCount}
Recent Activity: ${recentDocs.map((d) => `${d.source}: ${d.title}`).join(", ") || "None"}

Generate a brief covering: risk assessment, key talking points, recommended actions, and expansion opportunities.`
    );

    briefs.push({
      accountId: account.id,
      accountName: account.name,
      renewalDate: account.renewalDate!,
      daysUntilRenewal,
      tier: account.tier,
      arr: account.arr,
      csmOwner: account.csmOwner,
      healthScore: latestHealth,
      healthTrend,
      openCommitments: openCommitmentCount,
      brief,
    });
  }

  console.log(
    `[CLAW:renewal-prep] Generated ${briefs.length} renewal briefs`
  );

  return briefs;
}

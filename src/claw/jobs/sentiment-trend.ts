import { db, schema } from "../../db/index.js";
import { CLAW_CONFIG } from "../config.js";
import { sql, gte, desc } from "drizzle-orm";
import { querySemanticMemory } from "../../memory/semantic.js";

interface SentimentAlert {
  accountId: string;
  accountName: string;
  recentSentiment: number;
  signals: string[];
  csmOwner: string | null;
}

/**
 * Sentiment Trend Analysis — Daily 7am
 *
 * Searches recent conversations across all accounts for
 * frustration, escalation, and churn signals.
 */
export async function runSentimentTrend(): Promise<SentimentAlert[]> {
  const { lookbackDays, alertThreshold } = CLAW_CONFIG.sentimentTrend;

  // Get all active accounts
  const accounts = await db
    .select({
      id: schema.accounts.id,
      name: schema.accounts.name,
      csmOwner: schema.accounts.csmOwner,
    })
    .from(schema.accounts);

  const alerts: SentimentAlert[] = [];
  const lookbackDate = new Date();
  lookbackDate.setDate(lookbackDate.getDate() - lookbackDays);

  for (const account of accounts) {
    // Search for negative signals in recent conversations
    const results = await querySemanticMemory({
      query:
        "frustrated, unhappy, disappointed, evaluating alternatives, considering switching, unacceptable, escalation, complaint",
      accountId: account.id,
      dateRange: { start: lookbackDate, end: new Date() },
      limit: 5,
    });

    // If high-similarity negative signals found, flag the account
    const highConfidence = results.filter((r) => r.similarity > 0.7);

    if (highConfidence.length > 0) {
      const avgSimilarity =
        highConfidence.reduce((sum, r) => sum + r.similarity, 0) /
        highConfidence.length;

      // Convert similarity to a sentiment-like score (inverted: high similarity to negative = bad)
      const sentimentProxy = -(avgSimilarity - 0.5) * 2; // maps 0.5-1.0 → 0 to -1

      if (sentimentProxy < alertThreshold) {
        alerts.push({
          accountId: account.id,
          accountName: account.name,
          recentSentiment: Math.round(sentimentProxy * 100) / 100,
          signals: highConfidence.map((r) => r.chunkText.slice(0, 200)),
          csmOwner: account.csmOwner,
        });
      }
    }
  }

  console.log(
    `[CLAW:sentiment-trend] Found ${alerts.length} accounts with negative sentiment signals`
  );

  return alerts;
}

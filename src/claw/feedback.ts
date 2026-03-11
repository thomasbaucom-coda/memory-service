import { db, schema } from "../db/index.js";
import { eq, sql, desc, and, gte } from "drizzle-orm";
import type { ClawJobType } from "./config.js";

interface FeedbackStats {
  alertType: string;
  total: number;
  useful: number;
  notUseful: number;
  noFeedback: number;
  usefulRate: number;
}

/**
 * Record feedback on a CLAW alert.
 */
export async function recordFeedback(params: {
  alertType: ClawJobType;
  accountId: string;
  wasUseful: boolean;
  csmId?: string;
  feedbackText?: string;
  alertPayload?: Record<string, unknown>;
}): Promise<void> {
  await db.insert(schema.alertFeedback).values({
    alertType: params.alertType,
    accountId: params.accountId,
    wasUseful: params.wasUseful ? 1 : 0,
    csmId: params.csmId,
    feedbackText: params.feedbackText,
    alertPayload: params.alertPayload,
  });
}

/**
 * Get effectiveness stats for CLAW alerts.
 * Used to auto-tune thresholds.
 */
export async function getEffectivenessStats(
  lookbackDays = 30
): Promise<FeedbackStats[]> {
  const since = new Date();
  since.setDate(since.getDate() - lookbackDays);

  const rows = await db
    .select({
      alertType: schema.alertFeedback.alertType,
      total: sql<number>`COUNT(*)`,
      useful: sql<number>`SUM(CASE WHEN was_useful = 1 THEN 1 ELSE 0 END)`,
      notUseful: sql<number>`SUM(CASE WHEN was_useful = 0 THEN 1 ELSE 0 END)`,
      noFeedback: sql<number>`SUM(CASE WHEN was_useful IS NULL THEN 1 ELSE 0 END)`,
    })
    .from(schema.alertFeedback)
    .where(gte(schema.alertFeedback.createdAt, since))
    .groupBy(schema.alertFeedback.alertType);

  return rows.map((r) => ({
    alertType: r.alertType,
    total: Number(r.total),
    useful: Number(r.useful),
    notUseful: Number(r.notUseful),
    noFeedback: Number(r.noFeedback),
    usefulRate:
      r.useful + r.notUseful > 0
        ? Number(r.useful) / (Number(r.useful) + Number(r.notUseful))
        : 0,
  }));
}

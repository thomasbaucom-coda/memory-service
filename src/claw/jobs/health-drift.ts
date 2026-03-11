import { db, schema } from "../../db/index.js";
import { CLAW_CONFIG } from "../config.js";
import { sql } from "drizzle-orm";

interface HealthDriftAlert {
  accountId: string;
  accountName: string;
  currentScore: number;
  previousScore: number;
  delta: number;
  csmOwner: string | null;
}

/**
 * Health Drift Detection — Daily 6am
 *
 * Compares average health score from last 2 weeks vs prior 2 weeks.
 * Alerts when delta exceeds threshold.
 */
export async function runHealthDriftDetection(): Promise<HealthDriftAlert[]> {
  const { thresholdDrop, lookbackDays } = CLAW_CONFIG.healthDrift;
  const halfLookback = Math.floor(lookbackDays / 2);

  const recentCutoff = new Date();
  recentCutoff.setDate(recentCutoff.getDate() - halfLookback);

  const previousCutoff = new Date();
  previousCutoff.setDate(previousCutoff.getDate() - lookbackDays);

  const drifts = await db.execute(sql`
    WITH recent AS (
      SELECT account_id, AVG(score) as avg_score
      FROM health_scores
      WHERE measured_at > ${recentCutoff}
      GROUP BY account_id
    ),
    previous AS (
      SELECT account_id, AVG(score) as avg_score
      FROM health_scores
      WHERE measured_at BETWEEN ${previousCutoff} AND ${recentCutoff}
      GROUP BY account_id
    )
    SELECT
      a.id as account_id,
      a.name as account_name,
      a.csm_owner,
      r.avg_score as current_score,
      p.avg_score as previous_score,
      (r.avg_score - p.avg_score) as delta
    FROM recent r
    JOIN previous p ON r.account_id = p.account_id
    JOIN accounts a ON a.id = r.account_id
    WHERE (r.avg_score - p.avg_score) < ${-thresholdDrop}
    ORDER BY (r.avg_score - p.avg_score) ASC
  `);

  const alerts: HealthDriftAlert[] = (drifts.rows as any[]).map((row) => ({
    accountId: row.account_id,
    accountName: row.account_name,
    currentScore: Math.round(Number(row.current_score)),
    previousScore: Math.round(Number(row.previous_score)),
    delta: Math.round(Number(row.delta)),
    csmOwner: row.csm_owner,
  }));

  console.log(`[CLAW:health-drift] Found ${alerts.length} accounts with significant drift`);
  return alerts;
}

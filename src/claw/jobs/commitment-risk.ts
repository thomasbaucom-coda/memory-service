import { db, schema } from "../../db/index.js";
import { CLAW_CONFIG } from "../config.js";
import { and, eq, lte, sql, inArray } from "drizzle-orm";

interface CommitmentRiskAlert {
  accountId: string;
  accountName: string;
  commitmentId: string;
  description: string;
  dueDate: string | null;
  daysRemaining: number;
  status: string;
  csmOwner: string | null;
}

/**
 * Commitment Risk Scanner — Daily 8am
 *
 * Finds open commitments due within N days + overdue items.
 * Cross-references with recent conversations for delay signals.
 */
export async function runCommitmentRiskScan(): Promise<CommitmentRiskAlert[]> {
  const { daysAhead, includeOverdue } = CLAW_CONFIG.commitmentRisk;

  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() + daysAhead);

  const statusFilter: ("open" | "completed" | "overdue" | "cancelled" | "at_risk")[] = includeOverdue
    ? ["open", "at_risk", "overdue"]
    : ["open", "at_risk"];

  const atRisk = await db
    .select({
      commitmentId: schema.commitments.id,
      accountId: schema.commitments.accountId,
      description: schema.commitments.description,
      dueDate: schema.commitments.dueDate,
      status: schema.commitments.status,
      accountName: schema.accounts.name,
      csmOwner: schema.accounts.csmOwner,
    })
    .from(schema.commitments)
    .innerJoin(schema.accounts, eq(schema.commitments.accountId, schema.accounts.id))
    .where(
      and(
        inArray(schema.commitments.status, statusFilter),
        lte(schema.commitments.dueDate, cutoffDate.toISOString().split("T")[0])
      )
    )
    .orderBy(sql`${schema.commitments.dueDate} ASC`);

  const alerts: CommitmentRiskAlert[] = atRisk.map((r) => {
    const due = r.dueDate ? new Date(r.dueDate) : null;
    const daysRemaining = due
      ? Math.ceil((due.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      : -999;

    return {
      accountId: r.accountId!,
      accountName: r.accountName,
      commitmentId: r.commitmentId,
      description: r.description,
      dueDate: r.dueDate,
      daysRemaining,
      status: r.status!,
      csmOwner: r.csmOwner,
    };
  });

  // Mark overdue items
  const overdueIds = alerts
    .filter((a) => a.daysRemaining < 0 && a.status === "open")
    .map((a) => a.commitmentId);

  if (overdueIds.length > 0) {
    await db
      .update(schema.commitments)
      .set({ status: "overdue", updatedAt: new Date() })
      .where(inArray(schema.commitments.id, overdueIds));
  }

  console.log(
    `[CLAW:commitment-risk] Found ${alerts.length} at-risk commitments (${overdueIds.length} newly overdue)`
  );

  return alerts;
}

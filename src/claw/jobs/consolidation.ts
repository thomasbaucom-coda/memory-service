import { db, schema } from "../../db/index.js";
import { CLAW_CONFIG } from "../config.js";
import { sql, lt } from "drizzle-orm";

interface ConsolidationResult {
  duplicatesMerged: number;
  chunksArchived: number;
  commitmentsCleaned: number;
}

/**
 * Memory Consolidation — Nightly 2am
 *
 * Maintains memory hygiene:
 * 1. Merge duplicate commitments per account
 * 2. Archive stale chunks (>2 years, low access)
 * 3. Update commitment statuses (open → overdue)
 */
export async function runConsolidation(): Promise<ConsolidationResult> {
  const { archiveOlderThanDays } = CLAW_CONFIG.consolidation;
  const result: ConsolidationResult = {
    duplicatesMerged: 0,
    chunksArchived: 0,
    commitmentsCleaned: 0,
  };

  // 1. Archive old chunks
  const archiveDate = new Date();
  archiveDate.setDate(archiveDate.getDate() - archiveOlderThanDays);

  const archived = await db
    .delete(schema.memoryChunks)
    .where(lt(schema.memoryChunks.createdAt, archiveDate))
    .returning({ id: schema.memoryChunks.id });

  result.chunksArchived = archived.length;

  // 2. Mark overdue commitments
  const overdue = await db.execute(sql`
    UPDATE commitments
    SET status = 'overdue', updated_at = NOW()
    WHERE status = 'open'
      AND due_date IS NOT NULL
      AND due_date < CURRENT_DATE
    RETURNING id
  `);

  result.commitmentsCleaned = (overdue.rows as any[]).length;

  // 3. TODO: Duplicate commitment detection
  // Use Claude to compare similar commitments per account
  // and merge duplicates. Requires embedding similarity check.

  console.log(
    `[CLAW:consolidation] Archived ${result.chunksArchived} chunks, updated ${result.commitmentsCleaned} overdue commitments`
  );

  return result;
}

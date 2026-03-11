import { Worker } from "bullmq";
import { redisConnection } from "../queues.js";
import { db, schema } from "../../db/index.js";
import { extractCommitments } from "../../extraction/commitments.js";
import { extractActionItems } from "../../extraction/action-items.js";
import { extractSentiment } from "../../extraction/sentiment.js";
import { eq } from "drizzle-orm";

interface ExtractJob {
  documentId: string;
  rawText: string;
  source: string;
  accountId?: string;
  classification: {
    hasCommitments: boolean;
    hasActionItems: boolean;
  };
}

export const extractWorker = new Worker(
  "extract",
  async (job) => {
    const data: ExtractJob = job.data;
    const results = { commitments: 0, actionItems: 0, sentiment: null as number | null };

    // Run extractions in parallel
    const [commitments, actionItems, sentiment] = await Promise.all([
      data.classification.hasCommitments
        ? extractCommitments(data.rawText).catch(() => [])
        : Promise.resolve([]),
      data.classification.hasActionItems
        ? extractActionItems(data.rawText).catch(() => [])
        : Promise.resolve([]),
      extractSentiment(data.rawText).catch(() => null),
    ]);

    // Store commitments
    if (commitments.length > 0 && data.accountId) {
      await db.insert(schema.commitments).values(
        commitments.map((c) => ({
          accountId: data.accountId!,
          description: c.description,
          committedBy: c.committedBy,
          committedTo: c.committedTo,
          committedDate: new Date().toISOString().split("T")[0],
          dueDate: c.dueDate ?? undefined,
          confidence: c.confidence,
          sourceDocumentId: data.documentId,
        }))
      );
      results.commitments = commitments.length;
    }

    // Store action items
    if (actionItems.length > 0 && data.accountId) {
      await db.insert(schema.actionItems).values(
        actionItems.map((a) => ({
          accountId: data.accountId!,
          description: a.description,
          owner: a.owner,
          dueDate: a.dueDate ?? undefined,
          sourceDocumentId: data.documentId,
        }))
      );
      results.actionItems = actionItems.length;
    }

    // Update document processing status
    await db
      .update(schema.memoryDocuments)
      .set({ processingStatus: "completed" })
      .where(eq(schema.memoryDocuments.id, data.documentId));

    results.sentiment = sentiment?.overall ?? null;
    return results;
  },
  {
    connection: redisConnection,
    concurrency: 3,
    limiter: { max: 50, duration: 60_000 },
  }
);

extractWorker.on("failed", (job, err) => {
  console.error(`[extract] Job ${job?.id} failed:`, err.message);
});

import { Worker } from "bullmq";
import { redisConnection, classifyQueue, embedQueue } from "../queues.js";
import { db, schema } from "../../db/index.js";
import type { MemoryDocument } from "../../types/schemas.js";

export const ingestWorker = new Worker(
  "ingest",
  async (job) => {
    const doc: MemoryDocument = job.data;

    // Upsert the raw document
    const [inserted] = await db
      .insert(schema.memoryDocuments)
      .values({
        accountId: doc.accountId ?? undefined,
        source: doc.source,
        sourceId: doc.sourceId,
        title: doc.title,
        rawText: doc.rawText,
        participants: doc.participants,
        documentDate: doc.documentDate,
        metadata: doc.metadata,
        processingStatus: "processing",
      })
      .onConflictDoUpdate({
        target: [schema.memoryDocuments.source, schema.memoryDocuments.sourceId],
        set: {
          rawText: doc.rawText,
          participants: doc.participants,
          metadata: doc.metadata,
          processingStatus: "processing",
        },
      })
      .returning({ id: schema.memoryDocuments.id });

    const documentId = inserted.id;

    // Fan out to classification and embedding in parallel
    await Promise.all([
      classifyQueue.add("classify", { documentId, ...doc }),
      embedQueue.add("embed", { documentId, ...doc }),
    ]);

    return { documentId, status: "queued_for_processing" };
  },
  {
    connection: redisConnection,
    concurrency: 10,
  }
);

ingestWorker.on("failed", (job, err) => {
  console.error(`[ingest] Job ${job?.id} failed:`, err.message);
});

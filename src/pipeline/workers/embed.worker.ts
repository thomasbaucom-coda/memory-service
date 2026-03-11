import { Worker } from "bullmq";
import { redisConnection } from "../queues.js";
import { db, schema } from "../../db/index.js";
import { chunkDocument } from "../../lib/chunker.js";
import { embedTexts } from "../../lib/voyage.js";
import { eq } from "drizzle-orm";
import type { MemoryDocument } from "../../types/schemas.js";

interface EmbedJob extends MemoryDocument {
  documentId: string;
}

export const embedWorker = new Worker(
  "embed",
  async (job) => {
    const data: EmbedJob = job.data;

    // Look up account name for context prefix
    let accountName: string | undefined;
    if (data.accountId) {
      const [account] = await db
        .select({ name: schema.accounts.name })
        .from(schema.accounts)
        .where(eq(schema.accounts.id, data.accountId))
        .limit(1);
      accountName = account?.name;
    }

    // Chunk the document
    const chunks = chunkDocument(data.rawText, {
      source: data.source,
      accountName,
      documentDate: data.documentDate ? new Date(data.documentDate) : undefined,
      participants: data.participants,
    });

    if (chunks.length === 0) return { chunksStored: 0 };

    // Build texts for embedding: context + chunk text
    const textsToEmbed = chunks.map((c) => `${c.context}\n${c.text}`);

    // Embed all chunks
    const embeddings = await embedTexts(textsToEmbed);

    // Delete existing chunks for this document (re-embed on update)
    await db
      .delete(schema.memoryChunks)
      .where(eq(schema.memoryChunks.documentId, data.documentId));

    // Bulk insert chunks with embeddings
    await db.insert(schema.memoryChunks).values(
      chunks.map((chunk, i) => ({
        documentId: data.documentId,
        accountId: data.accountId ?? undefined,
        chunkText: chunk.text,
        chunkContext: chunk.context,
        embedding: embeddings[i],
        chunkIndex: chunk.index,
        tokenCount: chunk.tokenCount,
        source: data.source,
        documentDate: data.documentDate ? new Date(data.documentDate) : undefined,
        participants: data.participants,
      }))
    );

    return { chunksStored: chunks.length };
  },
  {
    connection: redisConnection,
    concurrency: 5,
    limiter: { max: 500, duration: 60_000 },
  }
);

embedWorker.on("failed", (job, err) => {
  console.error(`[embed] Job ${job?.id} failed:`, err.message);
});

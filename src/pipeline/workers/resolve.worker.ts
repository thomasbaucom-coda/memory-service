import { Worker } from "bullmq";
import { redisConnection } from "../queues.js";
import { resolveEntity } from "../../entity/resolver.js";

interface ResolveJob {
  documentId: string;
  mentions: string[];
  accountId?: string;
}

export const resolveWorker = new Worker(
  "resolve",
  async (job) => {
    const data: ResolveJob = job.data;

    // If document already has an account, just store aliases
    if (data.accountId) {
      return { accountId: data.accountId, alreadyResolved: true };
    }

    // Try to resolve each mention to an account
    for (const mention of data.mentions) {
      const resolved = await resolveEntity(mention);
      if (resolved) {
        return {
          accountId: resolved.accountId,
          matchedAlias: mention,
          confidence: resolved.confidence,
          method: resolved.method,
        };
      }
    }

    return { accountId: null, unresolved: data.mentions };
  },
  {
    connection: redisConnection,
    concurrency: 5,
  }
);

resolveWorker.on("failed", (job, err) => {
  console.error(`[resolve] Job ${job?.id} failed:`, err.message);
});

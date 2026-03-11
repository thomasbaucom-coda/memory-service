import { Worker } from "bullmq";
import { redisConnection, extractQueue, resolveQueue } from "../queues.js";
import { classifyWithClaude } from "../../lib/claude.js";
import type { MemoryDocument } from "../../types/schemas.js";

interface ClassifyJob extends MemoryDocument {
  documentId: string;
}

export const classifyWorker = new Worker(
  "classify",
  async (job) => {
    const data: ClassifyJob = job.data;

    // Use Haiku for fast classification
    const classification = await classifyWithClaude(
      `You are a classifier for customer success documents. Analyze the text and return JSON with:
- urgency: "high" | "medium" | "low"
- documentType: "meeting_notes" | "email_thread" | "chat_message" | "call_transcript" | "document" | "other"
- likelyAccountMentions: string[] (company names mentioned)
- hasCommitments: boolean (are there any promises or commitments?)
- hasActionItems: boolean (are there specific tasks assigned?)
Return only valid JSON.`,
      `Source: ${data.source}\nTitle: ${data.title || "untitled"}\n\nText (first 2000 chars):\n${data.rawText.slice(0, 2000)}`
    );

    let parsed;
    try {
      const jsonMatch =
        classification.match(/```json\s*([\s\S]*?)\s*```/) ||
        classification.match(/(\{[\s\S]*\})/);
      parsed = jsonMatch ? JSON.parse(jsonMatch[1]) : JSON.parse(classification);
    } catch {
      parsed = {
        urgency: "medium",
        documentType: "other",
        likelyAccountMentions: [],
        hasCommitments: true,
        hasActionItems: true,
      };
    }

    // Fan out to extraction if there's content worth extracting
    if (parsed.hasCommitments || parsed.hasActionItems) {
      await extractQueue.add("extract", {
        documentId: data.documentId,
        rawText: data.rawText,
        source: data.source,
        accountId: data.accountId,
        classification: parsed,
      });
    }

    // Always try entity resolution
    if (parsed.likelyAccountMentions?.length > 0) {
      await resolveQueue.add("resolve", {
        documentId: data.documentId,
        mentions: parsed.likelyAccountMentions,
        accountId: data.accountId,
      });
    }

    return parsed;
  },
  {
    connection: redisConnection,
    concurrency: 5,
    limiter: { max: 200, duration: 60_000 },
  }
);

classifyWorker.on("failed", (job, err) => {
  console.error(`[classify] Job ${job?.id} failed:`, err.message);
});

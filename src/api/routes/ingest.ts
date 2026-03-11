import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { ingestRequestSchema, memoryDocumentSchema } from "../../types/schemas.js";
import { ingestQueue } from "../../pipeline/queues.js";

const app = new Hono();

// Batch ingest: multiple documents
app.post("/", zValidator("json", ingestRequestSchema), async (c) => {
  const { documents } = c.req.valid("json");

  const jobs = await Promise.all(
    documents.map((doc) =>
      ingestQueue.add("ingest", doc, {
        jobId: `${doc.source}:${doc.sourceId}`,
      })
    )
  );

  return c.json({
    status: "queued",
    count: jobs.length,
    jobIds: jobs.map((j) => j.id),
  });
});

// Single document ingest (convenience)
app.post("/single", zValidator("json", memoryDocumentSchema), async (c) => {
  const doc = c.req.valid("json");

  const job = await ingestQueue.add("ingest", doc, {
    jobId: `${doc.source}:${doc.sourceId}`,
  });

  return c.json({
    status: "queued",
    jobId: job.id,
  });
});

export { app as ingestRoutes };

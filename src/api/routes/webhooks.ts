import { Hono } from "hono";
import { getAdapter } from "../../connectors/registry.js";
import { ingestQueue } from "../../pipeline/queues.js";

const app = new Hono();

// Universal webhook receiver — routes to the appropriate adapter
app.post("/:provider", async (c) => {
  const provider = c.req.param("provider");
  const adapter = getAdapter(provider);

  if (!adapter) {
    return c.json({ error: `No adapter for provider '${provider}'` }, 404);
  }

  // TODO: Verify webhook signatures per provider
  const payload = await c.req.json();

  const documents = adapter.handleWebhook(payload);

  // Enqueue each document for processing
  if (documents.length > 0) {
    await Promise.all(
      documents.map((doc) =>
        ingestQueue.add("ingest", doc, {
          jobId: `${doc.source}:${doc.sourceId}`,
        })
      )
    );
  }

  return c.json({ received: true, documentsQueued: documents.length });
});

export { app as webhookRoutes };

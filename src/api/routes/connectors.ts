import { Hono } from "hono";
import { getAvailableConnectors, getAdapter } from "../../connectors/registry.js";

const app = new Hono();

// List all available connectors
app.get("/", async (c) => {
  const connectors = getAvailableConnectors();
  return c.json(connectors);
});

// Get connector status
app.get("/:provider/status", async (c) => {
  const provider = c.req.param("provider");
  const adapter = getAdapter(provider);

  if (!adapter) {
    return c.json({ error: `Connector '${provider}' not found` }, 404);
  }

  // TODO: Look up connection state from DB
  return c.json({
    provider,
    config: adapter.config,
    connected: false,
    lastSync: null,
    streams: await adapter.listStreams({ id: "", userId: "", provider }),
  });
});

// Trigger manual sync
app.post("/:provider/sync", async (c) => {
  const provider = c.req.param("provider");
  const adapter = getAdapter(provider);

  if (!adapter) {
    return c.json({ error: `Connector '${provider}' not found` }, 404);
  }

  // TODO: Look up connection, trigger sync via BullMQ
  return c.json({ status: "sync_triggered", provider });
});

export { app as connectorRoutes };

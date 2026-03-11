import "dotenv/config";
import { Hono } from "hono";
import { logger } from "hono/logger";
import { cors } from "hono/cors";
import { serve } from "@hono/node-server";

import { authMiddleware } from "./api/middleware/auth.js";
import { ingestRoutes } from "./api/routes/ingest.js";
import { queryRoutes } from "./api/routes/query.js";
import { accountRoutes } from "./api/routes/accounts.js";
import { healthRoutes } from "./api/routes/health.js";
import { connectorRoutes } from "./api/routes/connectors.js";
import { webhookRoutes } from "./api/routes/webhooks.js";
import { clawRoutes } from "./api/routes/claw.js";

// Register connector adapters (self-registering on import)
import "./connectors/adapters/manual.js";
import "./connectors/adapters/gmail.js";
import "./connectors/adapters/slack.js";
import "./connectors/adapters/coda.js";

const app = new Hono();

// Global middleware
app.use("*", logger());
app.use("*", cors());

// Health check (no auth)
app.get("/health", (c) => c.json({ status: "ok", timestamp: new Date().toISOString() }));

// API routes (auth required)
app.use("/api/*", authMiddleware);

app.route("/api/ingest", ingestRoutes);
app.route("/api/query", queryRoutes);
app.route("/api/accounts", accountRoutes);
app.route("/api/accounts", healthRoutes); // /api/accounts/:id/health
app.route("/api/connectors", connectorRoutes);
app.route("/api/claw", clawRoutes);

// Webhook routes (verified per-provider, no API key auth)
app.route("/api/webhooks", webhookRoutes);

// 404 handler
app.notFound((c) => c.json({ error: "Not found" }, 404));

// Error handler
app.onError((err, c) => {
  console.error("Unhandled error:", err);
  return c.json({ error: "Internal server error" }, 500);
});

const port = parseInt(process.env.PORT || "3000");

serve({ fetch: app.fetch, port }, () => {
  console.log(`Memory Service API running on http://localhost:${port}`);
  console.log("Routes:");
  console.log("  GET  /health");
  console.log("  POST /api/ingest");
  console.log("  POST /api/ingest/single");
  console.log("  POST /api/query");
  console.log("  GET  /api/accounts");
  console.log("  POST /api/accounts");
  console.log("  GET  /api/accounts/:id");
  console.log("  GET  /api/accounts/:id/briefing");
  console.log("  GET  /api/accounts/:id/health");
  console.log("  GET  /api/connectors");
  console.log("  POST /api/webhooks/:provider");
  console.log("  GET  /api/claw/status");
  console.log("  POST /api/claw/trigger/:jobType");
  console.log("  GET  /api/claw/alerts");
  console.log("  POST /api/claw/brief/:accountId");
});

export default app;

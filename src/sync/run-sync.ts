import "dotenv/config";
import { getAdapter } from "../connectors/registry.js";
import type { MemoryDocument } from "../types/schemas.js";

// Import adapters to trigger self-registration
import "../connectors/adapters/manual.js";
import "../connectors/adapters/gmail.js";
import "../connectors/adapters/slack.js";
import "../connectors/adapters/coda.js";

const API_URL = process.env.API_URL || "http://localhost:3000";
const API_KEY = process.env.API_KEY || "dev-api-key";

async function runSync(provider: string) {
  const adapter = getAdapter(provider);
  if (!adapter) {
    console.error(`Unknown provider: ${provider}`);
    console.error(`Available: ${["gmail", "slack", "coda", "manual"].join(", ")}`);
    process.exit(1);
  }

  console.log(`[sync] Starting ${provider} sync...`);

  // Test connection first
  const test = await adapter.testConnection({
    id: "cli",
    userId: "cli",
    provider,
    accessToken: getToken(provider),
  });

  if (!test.ok) {
    console.error(`[sync] Connection test failed: ${test.error}`);
    process.exit(1);
  }
  console.log(`[sync] Connection OK`);

  // Run sync
  const connection = {
    id: "cli-sync",
    userId: "cli",
    provider,
    accessToken: getToken(provider),
  };

  let count = 0;
  let errors = 0;

  for await (const doc of adapter.sync(connection)) {
    try {
      const res = await fetch(`${API_URL}/api/ingest/single`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${API_KEY}`,
        },
        body: JSON.stringify(doc),
      });

      if (res.ok) {
        count++;
        process.stdout.write(`\r[sync] Ingested ${count} documents (${errors} errors)`);
      } else {
        errors++;
        const err = await res.text();
        console.error(`\n[sync] Ingest failed for ${doc.sourceId}: ${err}`);
      }
    } catch (e) {
      errors++;
      console.error(`\n[sync] Network error: ${(e as Error).message}`);
    }
  }

  console.log(`\n[sync] Done. ${count} documents ingested, ${errors} errors.`);
}

function getToken(provider: string): string | undefined {
  switch (provider) {
    case "gmail":
      return process.env.GMAIL_ACCESS_TOKEN;
    case "slack":
      return process.env.SLACK_BOT_TOKEN;
    case "coda":
      return process.env.CODA_API_TOKEN;
    default:
      return undefined;
  }
}

// CLI entry point
const provider = process.argv[2];
if (!provider) {
  console.log("Usage: tsx src/sync/run-sync.ts <provider>");
  console.log("Providers: gmail, slack, coda");
  process.exit(1);
}

runSync(provider).catch((err) => {
  console.error(`[sync] Fatal error: ${err.message}`);
  process.exit(1);
});

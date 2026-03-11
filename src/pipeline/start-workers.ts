import "dotenv/config";

// Import all workers to start them
import { ingestWorker } from "./workers/ingest.worker.js";
import { classifyWorker } from "./workers/classify.worker.js";
import { extractWorker } from "./workers/extract.worker.js";
import { embedWorker } from "./workers/embed.worker.js";
import { resolveWorker } from "./workers/resolve.worker.js";

const workers = [
  ingestWorker,
  classifyWorker,
  extractWorker,
  embedWorker,
  resolveWorker,
];

console.log(`Started ${workers.length} workers:`);
workers.forEach((w) => console.log(`  - ${w.name}`));

// Graceful shutdown
async function shutdown() {
  console.log("\nShutting down workers...");
  await Promise.all(workers.map((w) => w.close()));
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

import "dotenv/config";
import { Worker } from "bullmq";
import { redisConnection } from "../pipeline/queues.js";
import { startClaw, clawQueue } from "./scheduler.js";
import { runHealthDriftDetection } from "./jobs/health-drift.js";
import { runCommitmentRiskScan } from "./jobs/commitment-risk.js";
import { runRenewalPrep } from "./jobs/renewal-prep.js";
import { runConsolidation } from "./jobs/consolidation.js";
import { runSentimentTrend } from "./jobs/sentiment-trend.js";
import type { ClawJobType } from "./config.js";

/**
 * CLAW — Continuous Learning and Awareness Workload
 *
 * The always-on proactive intelligence layer.
 * Runs as a separate process: `npm run claw`
 */

const jobHandlers: Record<ClawJobType, () => Promise<unknown>> = {
  healthDrift: runHealthDriftDetection,
  commitmentRisk: runCommitmentRiskScan,
  renewalPrep: runRenewalPrep,
  consolidation: runConsolidation,
  sentimentTrend: runSentimentTrend,
  preMeetingBrief: async () => {
    // Pre-meeting briefs are event-driven, not cron
    // This is a no-op for the scheduler; triggered via API
    return { skipped: true, reason: "event-driven" };
  },
};

const clawWorker = new Worker(
  "claw",
  async (job) => {
    const { jobType } = job.data as { jobType: ClawJobType };
    const handler = jobHandlers[jobType];

    if (!handler) {
      throw new Error(`Unknown CLAW job type: ${jobType}`);
    }

    console.log(`[CLAW] Running ${jobType}...`);
    const start = Date.now();
    const result = await handler();
    const durationMs = Date.now() - start;

    console.log(`[CLAW] ${jobType} completed in ${durationMs}ms`);
    return { jobType, durationMs, result };
  },
  {
    connection: redisConnection,
    concurrency: 2, // Run at most 2 CLAW jobs simultaneously
  }
);

clawWorker.on("failed", (job, err) => {
  console.error(`[CLAW] Job ${job?.data?.jobType} failed:`, err.message);
});

// Start the scheduler
startClaw().then(() => {
  console.log("[CLAW] Running. Press Ctrl+C to stop.");
});

// Graceful shutdown
async function shutdown() {
  console.log("\n[CLAW] Shutting down...");
  await clawWorker.close();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

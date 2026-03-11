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
import { dispatchAlerts, type ClawAlert } from "./dispatcher.js";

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

    // Dispatch alerts if the job returned an array of results
    if (Array.isArray(result) && result.length > 0) {
      const alerts = mapToClawAlerts(jobType, result);
      await dispatchAlerts(alerts);
    }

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

// ── Alert Mapping ─────────────────────────────────────────────────────

function mapToClawAlerts(jobType: ClawJobType, results: any[]): ClawAlert[] {
  switch (jobType) {
    case "healthDrift":
      return results.map((r) => ({
        jobType,
        accountId: r.accountId,
        accountName: r.accountName,
        severity: (Math.abs(r.delta) > 15 ? "critical" : "warning") as "critical" | "warning",
        title: `Health score dropped ${Math.abs(r.delta)} points — ${r.accountName}`,
        body: `Score went from ${r.previousScore} → ${r.currentScore} over the last 2 weeks.`,
        csmOwner: r.csmOwner,
        payload: r,
      }));

    case "commitmentRisk":
      return results.map((r) => ({
        jobType,
        accountId: r.accountId,
        accountName: r.accountName,
        severity: (r.daysRemaining < 0 ? "critical" : "warning") as "critical" | "warning",
        title: r.daysRemaining < 0
          ? `OVERDUE: ${r.description.slice(0, 80)} — ${r.accountName}`
          : `Due in ${r.daysRemaining}d: ${r.description.slice(0, 80)} — ${r.accountName}`,
        body: `Status: ${r.status} | Due: ${r.dueDate || "unset"} | Days remaining: ${r.daysRemaining}`,
        csmOwner: r.csmOwner,
        payload: r,
      }));

    case "sentimentTrend":
      return results.map((r) => ({
        jobType,
        accountId: r.accountId,
        accountName: r.accountName,
        severity: (r.recentSentiment < -0.5 ? "critical" : "warning") as "critical" | "warning",
        title: `Negative sentiment detected — ${r.accountName}`,
        body: `Sentiment score: ${r.recentSentiment}\nSignals: ${r.signals.map((s: string) => s.slice(0, 100)).join("; ")}`,
        csmOwner: r.csmOwner,
        payload: r,
      }));

    case "renewalPrep":
      return results.map((r) => ({
        jobType,
        accountId: r.accountId,
        accountName: r.accountName,
        severity: "info" as const,
        title: `Renewal brief ready — ${r.accountName} (${r.daysUntilRenewal}d)`,
        body: r.brief.slice(0, 3000),
        csmOwner: r.csmOwner,
        payload: { ...r, brief: r.brief.slice(0, 500) + "..." },
      }));

    default:
      return [];
  }
}

import { Queue } from "bullmq";
import { redisConnection } from "../pipeline/queues.js";
import { CLAW_CONFIG, type ClawJobType } from "./config.js";

const clawQueue = new Queue("claw", {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: "exponential", delay: 30_000 },
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 500 },
  },
});

const CLAW_SCHEDULES: Array<{
  name: ClawJobType;
  cron: string;
}> = [
  { name: "healthDrift", cron: CLAW_CONFIG.healthDrift.schedule },
  { name: "commitmentRisk", cron: CLAW_CONFIG.commitmentRisk.schedule },
  { name: "renewalPrep", cron: CLAW_CONFIG.renewalPrep.schedule },
  { name: "consolidation", cron: CLAW_CONFIG.consolidation.schedule },
  { name: "sentimentTrend", cron: CLAW_CONFIG.sentimentTrend.schedule },
];

export async function startClaw(): Promise<void> {
  console.log("[CLAW] Starting scheduler...");

  // Register repeatable jobs
  for (const { name, cron } of CLAW_SCHEDULES) {
    await clawQueue.add(
      name,
      { jobType: name },
      {
        repeat: { pattern: cron },
        jobId: `claw:${name}`,
      }
    );
    console.log(`  [CLAW] Scheduled ${name}: ${cron}`);
  }

  console.log(`[CLAW] ${CLAW_SCHEDULES.length} jobs scheduled`);
}

export async function stopClaw(): Promise<void> {
  // Remove all repeatable jobs
  const repeatables = await clawQueue.getRepeatableJobs();
  for (const job of repeatables) {
    await clawQueue.removeRepeatableByKey(job.key);
  }
  console.log("[CLAW] All scheduled jobs removed");
}

// Manually trigger a CLAW job
export async function triggerClawJob(jobType: ClawJobType): Promise<string> {
  const job = await clawQueue.add(jobType, { jobType, manual: true });
  return job.id!;
}

export { clawQueue };

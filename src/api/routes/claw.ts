import { Hono } from "hono";
import { triggerClawJob, clawQueue } from "../../claw/scheduler.js";
import { getEffectivenessStats, recordFeedback } from "../../claw/feedback.js";
import { generatePreMeetingBrief } from "../../claw/jobs/pre-meeting-brief.js";
import { db, schema } from "../../db/index.js";
import { desc } from "drizzle-orm";
import type { ClawJobType } from "../../claw/config.js";
import { CLAW_CONFIG } from "../../claw/config.js";

const app = new Hono();

// List all CLAW jobs and their schedules
app.get("/status", async (c) => {
  const repeatableJobs = await clawQueue.getRepeatableJobs();
  const waiting = await clawQueue.getWaitingCount();
  const active = await clawQueue.getActiveCount();

  return c.json({
    jobs: repeatableJobs.map((j) => ({
      name: j.name,
      pattern: j.pattern,
      next: j.next ? new Date(j.next).toISOString() : null,
    })),
    config: CLAW_CONFIG,
    queueStats: { waiting, active },
  });
});

// Manually trigger a CLAW job
app.post("/trigger/:jobType", async (c) => {
  const jobType = c.req.param("jobType") as ClawJobType;

  if (!CLAW_CONFIG[jobType]) {
    return c.json({ error: `Unknown job type: ${jobType}` }, 400);
  }

  const jobId = await triggerClawJob(jobType);
  return c.json({ triggered: true, jobType, jobId });
});

// Get recent alerts
app.get("/alerts", async (c) => {
  const limit = parseInt(c.req.query("limit") || "20");

  const alerts = await db
    .select()
    .from(schema.alertFeedback)
    .orderBy(desc(schema.alertFeedback.createdAt))
    .limit(limit);

  return c.json(alerts);
});

// Submit feedback on an alert
app.post("/alerts/:id/feedback", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();

  await recordFeedback({
    alertType: body.alertType,
    accountId: body.accountId,
    wasUseful: body.wasUseful,
    csmId: body.csmId,
    feedbackText: body.feedbackText,
  });

  return c.json({ recorded: true });
});

// Get CLAW effectiveness stats
app.get("/effectiveness", async (c) => {
  const days = parseInt(c.req.query("days") || "30");
  const stats = await getEffectivenessStats(days);
  return c.json(stats);
});

// Generate pre-meeting brief on demand
app.post("/brief/:accountId", async (c) => {
  const accountId = c.req.param("accountId");

  const brief = await generatePreMeetingBrief(accountId);
  return c.json(brief);
});

export { app as clawRoutes };

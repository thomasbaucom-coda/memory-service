/**
 * CLAW — Continuous Learning and Awareness Workload
 *
 * Configuration for the always-on proactive intelligence layer.
 * All schedules use standard cron expressions.
 */
export const CLAW_CONFIG = {
  healthDrift: {
    schedule: "0 6 * * *", // Daily 6am
    thresholdDrop: 10,     // Alert if score drops more than 10 points
    lookbackDays: 14,      // Compare last 2 weeks vs prior 2 weeks
  },

  commitmentRisk: {
    schedule: "0 8 * * *", // Daily 8am
    daysAhead: 14,         // Flag commitments due within 14 days
    includeOverdue: true,  // Also flag already-overdue items
  },

  renewalPrep: {
    schedule: "0 9 * * 1", // Weekly Monday 9am
    daysAhead: 60,         // Accounts renewing within 60 days
  },

  consolidation: {
    schedule: "0 2 * * *", // Nightly 2am
    mergeThreshold: 0.85,  // Similarity threshold for dedup
    archiveOlderThanDays: 730, // Archive chunks older than 2 years
  },

  sentimentTrend: {
    schedule: "0 7 * * *", // Daily 7am
    lookbackDays: 14,
    alertThreshold: -0.3,  // Alert if sentiment drops below this
  },

  preMeetingBrief: {
    minutesBefore: 60,     // Generate brief 1 hour before meeting
  },
} as const;

export type ClawJobType = keyof typeof CLAW_CONFIG;

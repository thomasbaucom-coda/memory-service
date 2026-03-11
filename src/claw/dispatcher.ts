import { db, schema } from "../db/index.js";
import type { ClawJobType } from "./config.js";

export interface ClawAlert {
  jobType: ClawJobType;
  accountId: string;
  accountName: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string;
  csmOwner: string | null;
  payload: Record<string, unknown>;
}

/**
 * Dispatch CLAW alerts to all configured output channels.
 * Channels are enabled by environment variables.
 */
export async function dispatchAlerts(alerts: ClawAlert[]): Promise<void> {
  for (const alert of alerts) {
    // 1. Always store in alert_feedback table for tracking
    await db.insert(schema.alertFeedback).values({
      alertType: alert.jobType,
      accountId: alert.accountId,
      alertPayload: alert.payload,
    });

    // 2. Console (always)
    const icon =
      alert.severity === "critical" ? "!!" :
      alert.severity === "warning" ? "!" : "-";
    console.log(
      `[CLAW:${alert.jobType}] ${icon} ${alert.severity.toUpperCase()}: ${alert.title}`
    );
    console.log(`  Account: ${alert.accountName} | CSM: ${alert.csmOwner || "unassigned"}`);
    console.log(`  ${alert.body.split("\n")[0]}`);

    // 3. Slack (if configured)
    if (process.env.SLACK_BOT_TOKEN && process.env.SLACK_ALERTS_CHANNEL) {
      await postToSlack(alert).catch((e) =>
        console.error(`[CLAW:dispatcher] Slack failed: ${(e as Error).message}`)
      );
    }

    // 4. Coda table (if configured)
    if (
      process.env.CODA_API_TOKEN &&
      process.env.CODA_ALERTS_DOC_ID &&
      process.env.CODA_ALERTS_TABLE_ID
    ) {
      await writeToCodaTable(alert).catch((e) =>
        console.error(`[CLAW:dispatcher] Coda failed: ${(e as Error).message}`)
      );
    }
  }

  if (alerts.length > 0) {
    console.log(`[CLAW:dispatcher] Dispatched ${alerts.length} alerts`);
  }
}

// ── Slack Output ──────────────────────────────────────────────────────

async function postToSlack(alert: ClawAlert): Promise<void> {
  const emoji =
    alert.severity === "critical" ? ":rotating_light:" :
    alert.severity === "warning" ? ":warning:" : ":information_source:";

  const blocks = [
    {
      type: "header",
      text: { type: "plain_text", text: `${emoji} ${alert.title}` },
    },
    {
      type: "section",
      fields: [
        { type: "mrkdwn", text: `*Account:*\n${alert.accountName}` },
        { type: "mrkdwn", text: `*CSM:*\n${alert.csmOwner || "Unassigned"}` },
        { type: "mrkdwn", text: `*Severity:*\n${alert.severity.toUpperCase()}` },
        { type: "mrkdwn", text: `*Job:*\n${alert.jobType}` },
      ],
    },
    {
      type: "section",
      text: { type: "mrkdwn", text: alert.body.slice(0, 2000) },
    },
  ];

  await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`,
    },
    body: JSON.stringify({
      channel: process.env.SLACK_ALERTS_CHANNEL,
      blocks,
      text: `[${alert.severity}] ${alert.title} — ${alert.accountName}`,
    }),
  });
}

// ── Coda Output ───────────────────────────────────────────────────────

async function writeToCodaTable(alert: ClawAlert): Promise<void> {
  const docId = process.env.CODA_ALERTS_DOC_ID;
  const tableId = process.env.CODA_ALERTS_TABLE_ID;

  await fetch(
    `https://coda.io/apis/v1/docs/${docId}/tables/${tableId}/rows`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.CODA_API_TOKEN}`,
      },
      body: JSON.stringify({
        rows: [
          {
            cells: [
              { column: "Date", value: new Date().toISOString() },
              { column: "Job Type", value: alert.jobType },
              { column: "Account", value: alert.accountName },
              { column: "Severity", value: alert.severity },
              { column: "Title", value: alert.title },
              { column: "Body", value: alert.body.slice(0, 5000) },
              { column: "CSM Owner", value: alert.csmOwner || "" },
            ],
          },
        ],
      }),
    }
  );
}

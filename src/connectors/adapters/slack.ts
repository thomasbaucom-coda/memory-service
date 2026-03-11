import type { SourceAdapter, Connection, SyncState, Stream } from "../base.js";
import type { MemoryDocument } from "../../types/schemas.js";
import { registerAdapter } from "../registry.js";

const SLACK_API = "https://slack.com/api";

/**
 * Slack adapter — ingests channel messages and threads via Slack Web API.
 * Uses a bot token from .env (SLACK_BOT_TOKEN).
 * Incremental sync via timestamp cursors per channel.
 */
const slackAdapter: SourceAdapter = {
  config: {
    provider: "slack",
    displayName: "Slack",
    description: "Messages and threads from Slack channels",
    authType: "oauth2",
    category: "communication",
  },

  async *sync(
    connection: Connection,
    cursor?: SyncState
  ): AsyncGenerator<MemoryDocument> {
    const token = connection.accessToken || process.env.SLACK_BOT_TOKEN;
    if (!token) throw new Error("No Slack bot token");

    const headers = { Authorization: `Bearer ${token}` };
    const channelCursors = (cursor?.cursor as Record<string, string>) || {};

    // Get channels the bot is in
    const channelsRes = await fetch(
      `${SLACK_API}/conversations.list?types=public_channel,private_channel&limit=100`,
      { headers }
    );
    const channelsData = (await channelsRes.json()) as any;
    if (!channelsData.ok) throw new Error(`Slack API error: ${channelsData.error}`);

    for (const channel of channelsData.channels || []) {
      const oldest = channelCursors[channel.id] || "0";

      // Fetch messages
      const historyRes = await fetch(
        `${SLACK_API}/conversations.history?channel=${channel.id}&oldest=${oldest}&limit=100`,
        { headers }
      );
      const historyData = (await historyRes.json()) as any;
      if (!historyData.ok) continue;

      // Group threaded messages
      const threads = new Map<string, any[]>();
      const standalone: any[] = [];

      for (const msg of historyData.messages || []) {
        if (msg.thread_ts && msg.thread_ts !== msg.ts) continue; // Skip thread replies in main feed

        if (msg.reply_count && msg.reply_count > 0) {
          // Fetch full thread
          const threadRes = await fetch(
            `${SLACK_API}/conversations.replies?channel=${channel.id}&ts=${msg.ts}&limit=100`,
            { headers }
          );
          const threadData = (await threadRes.json()) as any;
          if (threadData.ok) {
            threads.set(msg.ts, threadData.messages || [msg]);
          }
        } else {
          standalone.push(msg);
        }
      }

      // Yield threaded conversations
      for (const [threadTs, messages] of threads) {
        const doc = normalizeThread(channel, messages, threadTs);
        if (doc) yield doc;
      }

      // Group standalone messages into time-windowed documents (15 min windows)
      const windows = groupByTimeWindow(standalone, 15 * 60);
      for (const windowMsgs of windows) {
        const doc = normalizeMessageWindow(channel, windowMsgs);
        if (doc) yield doc;
      }
    }
  },

  handleWebhook(payload: unknown): MemoryDocument[] {
    const event = payload as any;
    if (event?.event?.type === "message" && event?.event?.text) {
      const e = event.event;
      return [{
        source: "slack",
        sourceId: `${e.channel}:${e.ts}`,
        title: `Slack message in ${e.channel}`,
        rawText: e.text,
        participants: [e.user || "unknown"],
        documentDate: new Date(parseFloat(e.ts) * 1000),
        metadata: { channel: e.channel, threadTs: e.thread_ts },
      }];
    }
    return [];
  },

  async testConnection(
    connection: Connection
  ): Promise<{ ok: boolean; error?: string }> {
    const token = connection.accessToken || process.env.SLACK_BOT_TOKEN;
    if (!token) return { ok: false, error: "No bot token" };

    const res = await fetch(`${SLACK_API}/auth.test`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = (await res.json()) as any;
    return data.ok
      ? { ok: true }
      : { ok: false, error: data.error };
  },

  async listStreams(_connection: Connection): Promise<Stream[]> {
    return [
      { id: "messages", name: "Channel Messages", description: "Messages from channels the bot is in", defaultEnabled: true },
      { id: "threads", name: "Thread Replies", description: "Full thread conversations", defaultEnabled: true },
    ];
  },
};

function normalizeThread(
  channel: any,
  messages: any[],
  threadTs: string
): MemoryDocument | null {
  if (messages.length === 0) return null;

  const participants = [...new Set(messages.map((m) => m.user || "unknown"))];
  const text = messages
    .map((m) => `[${m.user || "unknown"}]: ${m.text}`)
    .join("\n");

  return {
    source: "slack",
    sourceId: `${channel.id}:${threadTs}`,
    title: `#${channel.name} thread — ${messages[0]?.text?.slice(0, 60) || "thread"}`,
    rawText: `#${channel.name}\n\n${text}`,
    participants,
    documentDate: new Date(parseFloat(threadTs) * 1000),
    metadata: {
      channelId: channel.id,
      channelName: channel.name,
      messageCount: messages.length,
      isThread: true,
    },
  };
}

function normalizeMessageWindow(
  channel: any,
  messages: any[]
): MemoryDocument | null {
  if (messages.length === 0) return null;

  const participants = [...new Set(messages.map((m) => m.user || "unknown"))];
  const text = messages
    .map((m) => `[${m.user || "unknown"}]: ${m.text}`)
    .join("\n");

  const firstTs = messages[messages.length - 1]?.ts || "0";

  return {
    source: "slack",
    sourceId: `${channel.id}:window:${firstTs}`,
    title: `#${channel.name} — ${messages.length} messages`,
    rawText: `#${channel.name}\n\n${text}`,
    participants,
    documentDate: new Date(parseFloat(firstTs) * 1000),
    metadata: {
      channelId: channel.id,
      channelName: channel.name,
      messageCount: messages.length,
      isThread: false,
    },
  };
}

function groupByTimeWindow(messages: any[], windowSeconds: number): any[][] {
  if (messages.length === 0) return [];

  // Messages are newest-first from Slack, reverse for chronological
  const sorted = [...messages].sort(
    (a, b) => parseFloat(a.ts) - parseFloat(b.ts)
  );

  const windows: any[][] = [[]];
  let windowStart = parseFloat(sorted[0].ts);

  for (const msg of sorted) {
    const ts = parseFloat(msg.ts);
    if (ts - windowStart > windowSeconds) {
      windows.push([]);
      windowStart = ts;
    }
    windows[windows.length - 1].push(msg);
  }

  return windows.filter((w) => w.length > 0);
}

registerAdapter(slackAdapter);
export { slackAdapter };

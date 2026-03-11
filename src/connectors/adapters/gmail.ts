import type { SourceAdapter, Connection, SyncState, Stream } from "../base.js";
import type { MemoryDocument } from "../../types/schemas.js";
import { registerAdapter } from "../registry.js";

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

/**
 * Gmail adapter — ingests email threads via Gmail REST API.
 * Uses an access token from .env (GMAIL_ACCESS_TOKEN).
 * Incremental sync via historyId.
 */
const gmailAdapter: SourceAdapter = {
  config: {
    provider: "gmail",
    displayName: "Gmail",
    description: "Email threads and conversations from Gmail",
    authType: "oauth2",
    category: "communication",
  },

  async *sync(
    connection: Connection,
    cursor?: SyncState
  ): AsyncGenerator<MemoryDocument> {
    const token = connection.accessToken || process.env.GMAIL_ACCESS_TOKEN;
    if (!token) throw new Error("No Gmail access token");

    const headers = { Authorization: `Bearer ${token}` };

    if (cursor?.cursor?.historyId) {
      // Incremental sync via history
      const historyRes = await fetch(
        `${GMAIL_API}/history?startHistoryId=${cursor.cursor.historyId}&historyTypes=messageAdded`,
        { headers }
      );
      if (!historyRes.ok) {
        // historyId expired — fall through to full sync
        console.warn("[gmail] historyId expired, doing full sync");
      } else {
        const historyData = (await historyRes.json()) as any;
        const messageIds = new Set<string>();
        for (const record of historyData.history || []) {
          for (const msg of record.messagesAdded || []) {
            messageIds.add(msg.message.id);
          }
        }
        for (const id of messageIds) {
          const doc = await fetchAndNormalizeMessage(id, headers);
          if (doc) yield doc;
        }
        return;
      }
    }

    // Full sync — fetch recent messages
    let pageToken: string | undefined;
    let fetched = 0;
    const maxMessages = 100; // Limit for initial sync

    do {
      const url = `${GMAIL_API}/messages?maxResults=50${pageToken ? `&pageToken=${pageToken}` : ""}`;
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`Gmail API error: ${res.status} ${await res.text()}`);

      const data = (await res.json()) as any;
      for (const msg of data.messages || []) {
        const doc = await fetchAndNormalizeMessage(msg.id, headers);
        if (doc) {
          yield doc;
          fetched++;
        }
        if (fetched >= maxMessages) return;
      }
      pageToken = data.nextPageToken;
    } while (pageToken && fetched < maxMessages);
  },

  handleWebhook(payload: unknown): MemoryDocument[] {
    // Google Pub/Sub push — triggers incremental sync, doesn't contain messages
    return [];
  },

  async testConnection(
    connection: Connection
  ): Promise<{ ok: boolean; error?: string }> {
    const token = connection.accessToken || process.env.GMAIL_ACCESS_TOKEN;
    if (!token) return { ok: false, error: "No access token" };

    const res = await fetch(`${GMAIL_API}/profile`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const profile = (await res.json()) as any;
    return { ok: true, error: undefined };
  },

  async listStreams(_connection: Connection): Promise<Stream[]> {
    return [
      { id: "emails", name: "Emails", description: "Email messages and threads", defaultEnabled: true },
    ];
  },
};

async function fetchAndNormalizeMessage(
  messageId: string,
  headers: Record<string, string>
): Promise<MemoryDocument | null> {
  const res = await fetch(`${GMAIL_API}/messages/${messageId}?format=full`, { headers });
  if (!res.ok) return null;

  const msg = (await res.json()) as any;
  const msgHeaders = msg.payload?.headers || [];

  const getHeader = (name: string) =>
    msgHeaders.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || "";

  const subject = getHeader("Subject");
  const from = getHeader("From");
  const to = getHeader("To");
  const date = getHeader("Date");

  // Extract body text
  let body = "";
  if (msg.payload?.body?.data) {
    body = Buffer.from(msg.payload.body.data, "base64url").toString("utf-8");
  } else if (msg.payload?.parts) {
    const textPart = msg.payload.parts.find(
      (p: any) => p.mimeType === "text/plain"
    );
    if (textPart?.body?.data) {
      body = Buffer.from(textPart.body.data, "base64url").toString("utf-8");
    }
  }

  if (!body && msg.snippet) {
    body = msg.snippet;
  }

  if (!body) return null;

  // Parse participants
  const participants = [from, ...to.split(",")]
    .map((p: string) => p.trim())
    .filter(Boolean);

  return {
    source: "gmail",
    sourceId: messageId,
    title: subject || "(no subject)",
    rawText: `From: ${from}\nTo: ${to}\nDate: ${date}\nSubject: ${subject}\n\n${body}`,
    participants,
    documentDate: date ? new Date(date) : new Date(),
    metadata: { threadId: msg.threadId, labels: msg.labelIds, snippet: msg.snippet },
  };
}

registerAdapter(gmailAdapter);
export { gmailAdapter };

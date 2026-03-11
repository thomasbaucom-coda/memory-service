import type { SourceAdapter, Connection, SyncState, Stream } from "../base.js";
import type { MemoryDocument } from "../../types/schemas.js";
import { registerAdapter } from "../registry.js";

/**
 * Slack adapter — ingests channel messages and threads.
 * Uses Slack Web API with OAuth 2.0.
 * Real-time via Events API, fallback to polling conversations.history.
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
    // TODO: Implement with Slack Web API
    // - List channels: conversations.list
    // - Per channel: conversations.history (with cursor for incremental)
    // - Per thread: conversations.replies
    // - Group thread messages into single MemoryDocument
    console.log(`[slack] sync for connection ${connection.id}`);
  },

  handleWebhook(payload: unknown): MemoryDocument[] {
    // Slack Events API: message, message_changed, etc.
    // TODO: Parse event, normalize to MemoryDocument
    console.log("[slack] webhook received");
    return [];
  },

  async testConnection(
    connection: Connection
  ): Promise<{ ok: boolean; error?: string }> {
    if (!connection.accessToken) {
      return { ok: false, error: "No access token" };
    }
    // TODO: Test with auth.test
    return { ok: true };
  },

  async listStreams(_connection: Connection): Promise<Stream[]> {
    return [
      {
        id: "messages",
        name: "Channel Messages",
        description: "Messages from selected channels",
        defaultEnabled: true,
      },
      {
        id: "threads",
        name: "Thread Replies",
        description: "Full thread conversations",
        defaultEnabled: true,
      },
      {
        id: "dms",
        name: "Direct Messages",
        description: "Relevant DMs with customers",
        defaultEnabled: false,
      },
    ];
  },
};

registerAdapter(slackAdapter);
export { slackAdapter };

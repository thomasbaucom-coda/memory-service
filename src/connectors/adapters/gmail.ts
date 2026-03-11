import type { SourceAdapter, Connection, SyncState, Stream } from "../base.js";
import type { MemoryDocument } from "../../types/schemas.js";
import { registerAdapter } from "../registry.js";

/**
 * Gmail adapter — ingests email threads.
 * Uses Google Gmail API with OAuth 2.0.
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
    // TODO: Implement with Google Gmail API
    // - If cursor?.cursor?.historyId: incremental sync via history.list
    // - Else: full sync via messages.list with pagination
    // - Normalize each thread to MemoryDocument
    console.log(`[gmail] sync for connection ${connection.id}, cursor: ${JSON.stringify(cursor?.cursor)}`);
  },

  handleWebhook(payload: unknown): MemoryDocument[] {
    // Google Pub/Sub push notification
    // Triggers an incremental sync rather than containing full messages
    console.log("[gmail] webhook received", payload);
    return [];
  },

  async testConnection(
    connection: Connection
  ): Promise<{ ok: boolean; error?: string }> {
    if (!connection.accessToken) {
      return { ok: false, error: "No access token" };
    }
    // TODO: Test with gmail.users.getProfile
    return { ok: true };
  },

  async listStreams(_connection: Connection): Promise<Stream[]> {
    return [
      {
        id: "emails",
        name: "Emails",
        description: "Email messages and threads",
        defaultEnabled: true,
      },
      {
        id: "labels",
        name: "Labels",
        description: "Gmail labels for categorization",
        defaultEnabled: false,
      },
    ];
  },
};

registerAdapter(gmailAdapter);
export { gmailAdapter };

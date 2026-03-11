import type { SourceAdapter, Connection, SyncState, Stream } from "../base.js";
import type { MemoryDocument } from "../../types/schemas.js";
import { registerAdapter } from "../registry.js";

/**
 * Manual adapter — accepts direct API uploads.
 * No auth required. Used for seeding, testing, and manual CSM input.
 */
const manualAdapter: SourceAdapter = {
  config: {
    provider: "manual",
    displayName: "Manual Input",
    description: "Direct API upload for meeting notes, observations, and custom data",
    authType: "none",
    category: "docs",
  },

  async *sync(
    _connection: Connection,
    _cursor?: SyncState
  ): AsyncGenerator<MemoryDocument> {
    // Manual adapter doesn't do sync — data comes via POST /ingest
    return;
  },

  handleWebhook(_payload: unknown): MemoryDocument[] {
    // Manual adapter doesn't receive webhooks
    return [];
  },

  async testConnection(
    _connection: Connection
  ): Promise<{ ok: boolean; error?: string }> {
    return { ok: true };
  },

  async listStreams(_connection: Connection): Promise<Stream[]> {
    return [
      {
        id: "notes",
        name: "Meeting Notes",
        description: "Manually entered meeting notes and observations",
        defaultEnabled: true,
      },
      {
        id: "documents",
        name: "Documents",
        description: "Uploaded documents and files",
        defaultEnabled: true,
      },
    ];
  },
};

registerAdapter(manualAdapter);
export { manualAdapter };

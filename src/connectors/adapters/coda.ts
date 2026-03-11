import type { SourceAdapter, Connection, SyncState, Stream } from "../base.js";
import type { MemoryDocument } from "../../types/schemas.js";
import { registerAdapter } from "../registry.js";

/**
 * Coda adapter — ingests docs, tables, and page content.
 * Uses Coda REST API with API token.
 * Webhook on row changes, polling fallback.
 */
const codaAdapter: SourceAdapter = {
  config: {
    provider: "coda",
    displayName: "Coda",
    description: "Documents, tables, and page content from Coda",
    authType: "api_key",
    category: "docs",
  },

  async *sync(
    connection: Connection,
    cursor?: SyncState
  ): AsyncGenerator<MemoryDocument> {
    // TODO: Implement with Coda REST API
    // - List docs: GET /docs
    // - Per doc: GET /docs/{docId}/pages
    // - Per page: GET page content
    // - Tables: GET /docs/{docId}/tables/{tableId}/rows
    // - Use updatedAt for incremental sync
    console.log(`[coda] sync for connection ${connection.id}`);
  },

  handleWebhook(payload: unknown): MemoryDocument[] {
    // Coda webhook: row changes in monitored tables
    // TODO: Parse webhook, normalize to MemoryDocument
    console.log("[coda] webhook received");
    return [];
  },

  async testConnection(
    connection: Connection
  ): Promise<{ ok: boolean; error?: string }> {
    if (!connection.accessToken) {
      return { ok: false, error: "No API token" };
    }
    // TODO: Test with GET /whoami
    return { ok: true };
  },

  async listStreams(_connection: Connection): Promise<Stream[]> {
    return [
      {
        id: "pages",
        name: "Pages",
        description: "Coda document pages and canvases",
        defaultEnabled: true,
      },
      {
        id: "tables",
        name: "Tables",
        description: "Table data and row content",
        defaultEnabled: true,
      },
    ];
  },
};

registerAdapter(codaAdapter);
export { codaAdapter };

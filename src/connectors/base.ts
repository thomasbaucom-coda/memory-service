import type { MemoryDocument, SourceType } from "../types/schemas.js";

export interface ConnectorConfig {
  provider: SourceType;
  displayName: string;
  description: string;
  authType: "oauth2" | "api_key" | "none";
  category: "communication" | "crm" | "docs" | "calendar" | "calls";
}

export interface Connection {
  id: string;
  userId: string;
  provider: string;
  accessToken?: string;
  refreshToken?: string;
  providerMetadata?: Record<string, unknown>;
}

export interface SyncState {
  connectionId: string;
  provider: string;
  cursor: Record<string, unknown>;
  lastSyncAt: Date;
  lastSyncRecordCount: number;
}

export interface Stream {
  id: string;
  name: string;
  description: string;
  defaultEnabled: boolean;
}

/**
 * The SourceAdapter interface is the universal contract for all connectors.
 * Adding a new data source = implementing this interface in a single file.
 */
export interface SourceAdapter {
  readonly config: ConnectorConfig;

  /**
   * Run a sync (incremental if cursor exists, full otherwise).
   * Yields MemoryDocuments one at a time — keeps memory flat regardless of volume.
   */
  sync(
    connection: Connection,
    cursor?: SyncState
  ): AsyncGenerator<MemoryDocument>;

  /**
   * Handle an inbound webhook payload. Returns normalized documents.
   */
  handleWebhook(payload: unknown): MemoryDocument[];

  /**
   * Test that the connection credentials work.
   */
  testConnection(
    connection: Connection
  ): Promise<{ ok: boolean; error?: string }>;

  /**
   * Return available data streams for the config UI.
   */
  listStreams(connection: Connection): Promise<Stream[]>;
}

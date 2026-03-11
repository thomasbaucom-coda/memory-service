import type { SourceAdapter, Connection, SyncState, Stream } from "../base.js";
import type { MemoryDocument } from "../../types/schemas.js";
import { registerAdapter } from "../registry.js";

const CODA_API = "https://coda.io/apis/v1";

/**
 * Coda adapter — ingests docs, pages, and table data via Coda REST API.
 * Uses an API token from .env (CODA_API_TOKEN).
 * Incremental sync via updatedAt timestamps.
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
    const token = connection.accessToken || process.env.CODA_API_TOKEN;
    if (!token) throw new Error("No Coda API token");

    const headers = { Authorization: `Bearer ${token}` };
    const sinceDate = cursor?.cursor?.updatedSince as string | undefined;

    // List docs
    const docsRes = await fetch(`${CODA_API}/docs?limit=50`, { headers });
    if (!docsRes.ok) throw new Error(`Coda API error: ${docsRes.status}`);
    const docsData = (await docsRes.json()) as any;

    for (const doc of docsData.items || []) {
      // Skip docs not updated since last sync
      if (sinceDate && doc.updatedAt < sinceDate) continue;

      // Fetch pages
      const pagesRes = await fetch(`${CODA_API}/docs/${doc.id}/pages?limit=100`, { headers });
      if (!pagesRes.ok) continue;
      const pagesData = (await pagesRes.json()) as any;

      for (const page of pagesData.items || []) {
        // Fetch page content
        const contentRes = await fetch(
          `${CODA_API}/docs/${doc.id}/pages/${page.id}?outputFormat=text`,
          { headers }
        );
        if (!contentRes.ok) continue;
        const pageData = (await contentRes.json()) as any;

        const content = pageData.contentText || pageData.name || "";
        if (content.length < 20) continue;

        yield {
          source: "coda",
          sourceId: `${doc.id}:${page.id}`,
          title: `${doc.name} — ${page.name}`,
          rawText: content,
          participants: [],
          documentDate: new Date(page.updatedAt || doc.updatedAt),
          metadata: {
            docId: doc.id,
            docName: doc.name,
            pageId: page.id,
            pageName: page.name,
          },
        };
      }

      // Fetch tables
      const tablesRes = await fetch(`${CODA_API}/docs/${doc.id}/tables?limit=50`, { headers });
      if (!tablesRes.ok) continue;
      const tablesData = (await tablesRes.json()) as any;

      for (const table of tablesData.items || []) {
        // Fetch rows
        const rowsRes = await fetch(
          `${CODA_API}/docs/${doc.id}/tables/${table.id}/rows?limit=100&valueFormat=simple`,
          { headers }
        );
        if (!rowsRes.ok) continue;
        const rowsData = (await rowsRes.json()) as any;

        if (!rowsData.items?.length) continue;

        // Convert rows to readable text
        const columns = Object.keys(rowsData.items[0]?.values || {});
        const rowTexts = rowsData.items.map((row: any) =>
          columns.map((col) => `${col}: ${row.values[col] ?? ""}`).join(" | ")
        );

        const tableText = `Table: ${table.name}\nColumns: ${columns.join(", ")}\n\n${rowTexts.join("\n")}`;

        yield {
          source: "coda",
          sourceId: `${doc.id}:table:${table.id}`,
          title: `${doc.name} — ${table.name} (table)`,
          rawText: tableText,
          participants: [],
          documentDate: new Date(doc.updatedAt),
          metadata: {
            docId: doc.id,
            docName: doc.name,
            tableId: table.id,
            tableName: table.name,
            rowCount: rowsData.items.length,
          },
        };
      }
    }
  },

  handleWebhook(payload: unknown): MemoryDocument[] {
    // Coda webhook on row changes
    const event = payload as any;
    if (event?.row && event?.table) {
      const values = Object.entries(event.row.values || {})
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n");
      return [{
        source: "coda",
        sourceId: `${event.docId}:${event.table.id}:${event.row.id}`,
        title: `${event.table.name} row updated`,
        rawText: values,
        participants: [],
        documentDate: new Date(),
        metadata: event,
      }];
    }
    return [];
  },

  async testConnection(
    connection: Connection
  ): Promise<{ ok: boolean; error?: string }> {
    const token = connection.accessToken || process.env.CODA_API_TOKEN;
    if (!token) return { ok: false, error: "No API token" };

    const res = await fetch(`${CODA_API}/whoami`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    return { ok: true };
  },

  async listStreams(_connection: Connection): Promise<Stream[]> {
    return [
      { id: "pages", name: "Pages", description: "Coda document pages and canvases", defaultEnabled: true },
      { id: "tables", name: "Tables", description: "Table data and row content", defaultEnabled: true },
    ];
  },
};

registerAdapter(codaAdapter);
export { codaAdapter };

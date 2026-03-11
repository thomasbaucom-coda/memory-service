import type { SourceAdapter, ConnectorConfig } from "./base.js";

const adapters = new Map<string, SourceAdapter>();

export function registerAdapter(adapter: SourceAdapter): void {
  adapters.set(adapter.config.provider, adapter);
}

export function getAdapter(provider: string): SourceAdapter | undefined {
  return adapters.get(provider);
}

export function getAvailableConnectors(): ConnectorConfig[] {
  return Array.from(adapters.values()).map((a) => a.config);
}

export function getAllAdapters(): Map<string, SourceAdapter> {
  return adapters;
}

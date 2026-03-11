export class MemoryServiceError extends Error {
  public readonly retryable: boolean;
  public readonly statusCode: number;

  constructor(
    message: string,
    options: { retryable?: boolean; statusCode?: number } = {}
  ) {
    super(message);
    this.name = this.constructor.name;
    this.retryable = options.retryable ?? false;
    this.statusCode = options.statusCode ?? 500;
  }
}

export class ExtractionError extends MemoryServiceError {
  constructor(message: string, retryable = true) {
    super(`Extraction failed: ${message}`, { retryable, statusCode: 502 });
  }
}

export class EmbeddingError extends MemoryServiceError {
  constructor(message: string, retryable = true) {
    super(`Embedding failed: ${message}`, { retryable, statusCode: 502 });
  }
}

export class EntityResolutionError extends MemoryServiceError {
  constructor(message: string, retryable = false) {
    super(`Entity resolution failed: ${message}`, {
      retryable,
      statusCode: 500,
    });
  }
}

export class ConnectorError extends MemoryServiceError {
  public readonly provider: string;

  constructor(provider: string, message: string, retryable = true) {
    super(`Connector [${provider}]: ${message}`, { retryable, statusCode: 502 });
    this.provider = provider;
  }
}

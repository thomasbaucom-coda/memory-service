import type { SourceType } from "../types/schemas.js";

export interface Chunk {
  text: string;
  context: string; // prepended context for contextual retrieval
  index: number;
  tokenCount: number;
}

interface ChunkOptions {
  source: SourceType;
  accountName?: string;
  documentDate?: Date;
  participants?: string[];
}

const TARGET_CHUNK_SIZE = 512; // tokens
const OVERLAP_SIZE = 50; // tokens

// Approximate token count (4 chars ≈ 1 token)
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function buildContextPrefix(options: ChunkOptions): string {
  const parts = [options.source.toUpperCase()];
  if (options.accountName) parts.push(options.accountName);
  if (options.documentDate) {
    parts.push(options.documentDate.toISOString().split("T")[0]);
  }
  if (options.participants?.length) {
    parts.push(`Participants: ${options.participants.join(", ")}`);
  }
  return `[${parts.join(" | ")}]`;
}

export function chunkDocument(
  text: string,
  options: ChunkOptions
): Chunk[] {
  const context = buildContextPrefix(options);

  switch (options.source) {
    case "gmail":
      return chunkEmail(text, context);
    case "slack":
      return chunkSlack(text, context);
    case "gong":
    case "zoom":
      return chunkTranscript(text, context);
    default:
      return chunkGeneric(text, context);
  }
}

// Email: split by email boundaries in thread, then by size
function chunkEmail(text: string, context: string): Chunk[] {
  // Split on common email delimiters
  const emailPattern = /(?=(?:^|\n)(?:From:|On .+ wrote:|---+ ?Forwarded|---+ ?Original))/gm;
  const emails = text.split(emailPattern).filter((e) => e.trim());

  if (emails.length <= 1) {
    return chunkBySize(text, context, TARGET_CHUNK_SIZE, OVERLAP_SIZE);
  }

  const chunks: Chunk[] = [];
  for (const email of emails) {
    const tokens = estimateTokens(email);
    if (tokens <= TARGET_CHUNK_SIZE) {
      chunks.push({
        text: email.trim(),
        context,
        index: chunks.length,
        tokenCount: tokens,
      });
    } else {
      chunks.push(
        ...chunkBySize(email, context, TARGET_CHUNK_SIZE, OVERLAP_SIZE).map(
          (c) => ({ ...c, index: chunks.length + c.index })
        )
      );
    }
  }

  return chunks.map((c, i) => ({ ...c, index: i }));
}

// Slack: split by thread/time gaps
function chunkSlack(text: string, context: string): Chunk[] {
  // Slack messages are typically pre-formatted as "user: message\n"
  // Group into chunks by size
  return chunkBySize(text, context, TARGET_CHUNK_SIZE, OVERLAP_SIZE);
}

// Transcript: split by speaker turns, respecting size limits
function chunkTranscript(text: string, context: string): Chunk[] {
  // Split on speaker labels like "John Smith:" or "[00:15:23] Speaker:"
  const turnPattern = /(?=(?:^|\n)(?:\[[^\]]+\]\s*)?[A-Z][a-zA-Z\s]+:)/gm;
  const turns = text.split(turnPattern).filter((t) => t.trim());

  if (turns.length <= 1) {
    return chunkBySize(text, context, TARGET_CHUNK_SIZE, 100);
  }

  const chunks: Chunk[] = [];
  let currentChunk = "";

  for (const turn of turns) {
    const combined = currentChunk + "\n" + turn;
    if (estimateTokens(combined) > TARGET_CHUNK_SIZE && currentChunk) {
      chunks.push({
        text: currentChunk.trim(),
        context,
        index: chunks.length,
        tokenCount: estimateTokens(currentChunk),
      });
      // Keep overlap: last portion of current chunk
      const overlapText = currentChunk.slice(-OVERLAP_SIZE * 4);
      currentChunk = overlapText + "\n" + turn;
    } else {
      currentChunk = combined;
    }
  }

  if (currentChunk.trim()) {
    chunks.push({
      text: currentChunk.trim(),
      context,
      index: chunks.length,
      tokenCount: estimateTokens(currentChunk),
    });
  }

  return chunks;
}

// Generic: fixed-size sliding window
function chunkGeneric(text: string, context: string): Chunk[] {
  return chunkBySize(text, context, TARGET_CHUNK_SIZE, OVERLAP_SIZE);
}

// Core chunking: fixed-size with overlap, splitting on sentence boundaries
function chunkBySize(
  text: string,
  context: string,
  targetTokens: number,
  overlapTokens: number
): Chunk[] {
  const totalTokens = estimateTokens(text);
  if (totalTokens <= targetTokens) {
    return [
      {
        text: text.trim(),
        context,
        index: 0,
        tokenCount: totalTokens,
      },
    ];
  }

  // Split into sentences
  const sentences = text.match(/[^.!?\n]+[.!?\n]+|[^.!?\n]+$/g) || [text];
  const chunks: Chunk[] = [];
  let currentChunk = "";
  let overlapBuffer = "";

  for (const sentence of sentences) {
    const combined = currentChunk + sentence;
    if (estimateTokens(combined) > targetTokens && currentChunk) {
      chunks.push({
        text: currentChunk.trim(),
        context,
        index: chunks.length,
        tokenCount: estimateTokens(currentChunk),
      });

      // Build overlap from end of current chunk
      const words = currentChunk.split(/\s+/);
      const overlapWords = words.slice(-overlapTokens);
      overlapBuffer = overlapWords.join(" ");

      currentChunk = overlapBuffer + " " + sentence;
    } else {
      currentChunk = combined;
    }
  }

  if (currentChunk.trim()) {
    chunks.push({
      text: currentChunk.trim(),
      context,
      index: chunks.length,
      tokenCount: estimateTokens(currentChunk),
    });
  }

  return chunks;
}

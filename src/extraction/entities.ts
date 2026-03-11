import { extractWithClaude } from "../lib/claude.js";
import { extractedEntitiesSchema } from "../types/schemas.js";
import { z } from "zod";

const SYSTEM_PROMPT = `You are an expert at extracting entity mentions from business conversations.

Extract mentions of:
- company: Company or organization names (e.g., "Acme Corp", "Google", "the client")
- person: Individual names with roles if available
- product: Product or service names
- feature: Specific feature names or capabilities discussed

Return a JSON object with:
- mentions: array of { name, type, confidence }

Rules:
- Normalize company names (remove Inc, Corp, LLC suffixes)
- Include informal references ("the client", "their team") only if clearly referring to a specific entity
- Confidence: 1.0 for explicit names, 0.7 for abbreviated/informal, 0.5 for ambiguous references
- Deduplicate: if "Acme" and "Acme Corp" both appear, return one entry with the most formal version`;

export async function extractEntities(
  text: string,
  context?: string
): Promise<z.infer<typeof extractedEntitiesSchema>> {
  const userPrompt = context
    ? `Context: ${context}\n\nText to analyze:\n${text}`
    : `Text to analyze:\n${text}`;

  const raw = await extractWithClaude<unknown>(SYSTEM_PROMPT, userPrompt);
  return extractedEntitiesSchema.parse(raw);
}

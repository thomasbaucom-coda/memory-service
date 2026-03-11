import { extractWithClaude } from "../lib/claude.js";
import { extractedSentimentSchema } from "../types/schemas.js";
import { z } from "zod";

const SYSTEM_PROMPT = `You are an expert at analyzing sentiment in business communications, specifically customer success conversations.

Analyze the overall sentiment and per-participant sentiment. Look for:
- Frustration signals: "this is unacceptable", "we've been waiting", "considering alternatives"
- Satisfaction signals: "great work", "really happy with", "exceeded expectations"
- Urgency signals: "ASAP", "critical", "blocking us"
- Disengagement signals: short responses, declining meeting attendance, lack of enthusiasm

Return a JSON object with:
- overall: number from -1.0 (very negative) to 1.0 (very positive). 0 is neutral.
- perParticipant: object mapping participant names to their individual sentiment scores (optional)
- signals: array of specific phrases or patterns that informed the score

Be calibrated: most business conversations are mildly positive (0.1-0.3). Reserve extreme scores for clear signals.`;

export async function extractSentiment(
  text: string,
  context?: string
): Promise<z.infer<typeof extractedSentimentSchema>> {
  const userPrompt = context
    ? `Context: ${context}\n\nText to analyze:\n${text}`
    : `Text to analyze:\n${text}`;

  const raw = await extractWithClaude<unknown>(SYSTEM_PROMPT, userPrompt);
  return extractedSentimentSchema.parse(raw);
}

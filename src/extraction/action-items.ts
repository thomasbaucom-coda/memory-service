import { extractWithClaude } from "../lib/claude.js";
import { extractedActionItemSchema } from "../types/schemas.js";
import { z } from "zod";

const SYSTEM_PROMPT = `You are an expert at extracting action items from business conversations.

An "action item" is a specific task assigned to a person with a clear deliverable. Look for:
- "John will send the proposal by Friday"
- "Can you follow up on X?"
- "ACTION: Review the contract"
- "I'll take that as an action item"
- Tasks that emerge from discussion with clear ownership

Do NOT extract:
- Vague statements without clear ownership
- Completed tasks mentioned in past tense
- General discussion points

Return a JSON array. Each action item must have:
- description: What needs to be done
- owner: Who is responsible (name or role, or null if unclear)
- dueDate: When it's due (ISO date string, or null if not specified)

If no action items are found, return an empty array: []`;

const actionItemsArraySchema = z.array(extractedActionItemSchema);

export async function extractActionItems(
  text: string,
  context?: string
): Promise<z.infer<typeof actionItemsArraySchema>> {
  const userPrompt = context
    ? `Context: ${context}\n\nText to analyze:\n${text}`
    : `Text to analyze:\n${text}`;

  const raw = await extractWithClaude<unknown[]>(SYSTEM_PROMPT, userPrompt);
  return actionItemsArraySchema.parse(raw);
}

import { extractWithClaude } from "../lib/claude.js";
import { extractedCommitmentSchema } from "../types/schemas.js";
import { z } from "zod";

const SYSTEM_PROMPT = `You are an expert at extracting commitments and promises from business conversations.

A "commitment" is a statement where someone explicitly promises, agrees, or commits to delivering something specific. Look for:
- "We will deliver X by Y"
- "I'll make sure X happens"
- "We're committed to X"
- "You have my word on X"
- "Let me get back to you on X" (implicit commitment)
- Agreed-upon timelines or deliverables

Do NOT extract:
- General discussion or opinions
- Questions or hypotheticals
- Past accomplishments (only future commitments)

Return a JSON array of commitments. Each commitment must have:
- description: What was committed to
- committedBy: Who made the commitment (name or role)
- committedTo: Who received the commitment (name or role)
- dueDate: When it's due (ISO date string, or null if not specified)
- confidence: 0.0-1.0 how confident you are this is a real commitment

If no commitments are found, return an empty array: []`;

const commitmentsArraySchema = z.array(extractedCommitmentSchema);

export async function extractCommitments(
  text: string,
  context?: string
): Promise<z.infer<typeof commitmentsArraySchema>> {
  const userPrompt = context
    ? `Context: ${context}\n\nText to analyze:\n${text}`
    : `Text to analyze:\n${text}`;

  const raw = await extractWithClaude<unknown[]>(SYSTEM_PROMPT, userPrompt);
  return commitmentsArraySchema.parse(raw);
}

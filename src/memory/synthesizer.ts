import { synthesizeWithClaude } from "../lib/claude.js";
import type { FusedResult } from "./fusion.js";

const SYSTEM_PROMPT = `You are a Customer Success intelligence assistant. You have access to both structured data (account records, commitments, action items, health scores) and conversation history (calls, emails, Slack messages, meeting notes).

Your job is to synthesize information from both sources into a clear, actionable answer. Follow these rules:

1. CITE SOURCES: Reference specific dates, meetings, and people when available
2. STRUCTURED FIRST: Lead with concrete data (commitments, scores, dates) before conversational context
3. HIGHLIGHT RISKS: Flag any at-risk commitments, declining health scores, or negative sentiment
4. BE SPECIFIC: Never say "several" when you can say "3". Never say "recently" when you can say "March 5"
5. ACTIONABLE: End with recommended next steps when appropriate

Format your response in clear markdown with sections as needed.`;

export async function synthesizeAnswer(
  originalQuery: string,
  fusedResults: FusedResult[],
  strategy: string
): Promise<string> {
  if (fusedResults.length === 0) {
    return "No relevant information found for this query. Try broadening your search or checking if the account exists in the system.";
  }

  const structuredContext = fusedResults
    .filter((r) => r.type === "structured")
    .map((r) => r.content)
    .join("\n");

  const semanticContext = fusedResults
    .filter((r) => r.type === "semantic")
    .map((r) => r.content)
    .join("\n\n");

  const userPrompt = `Question: ${originalQuery}

${structuredContext ? `## Structured Data\n${structuredContext}\n` : ""}
${semanticContext ? `## Conversation History\n${semanticContext}\n` : ""}

Retrieval strategy used: ${strategy}
Total results found: ${fusedResults.length}

Synthesize a comprehensive answer to the original question using the data above.`;

  return synthesizeWithClaude(SYSTEM_PROMPT, userPrompt);
}

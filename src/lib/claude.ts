import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic();

// Use env var to override model, fallback to claude-3-haiku
const DEFAULT_MODEL = process.env.CLAUDE_MODEL || "claude-4-sonnet-20250514";
const CLASSIFY_MODEL = process.env.CLAUDE_CLASSIFY_MODEL || "claude-3-haiku-20240307";

export type ClaudeModel = string;

interface ExtractOptions {
  model?: ClaudeModel;
  maxTokens?: number;
  temperature?: number;
}

export async function extractWithClaude<T>(
  systemPrompt: string,
  userPrompt: string,
  options: ExtractOptions = {}
): Promise<T> {
  const {
    model = DEFAULT_MODEL,
    maxTokens = 4096,
    temperature = 0,
  } = options;

  const response = await client.messages.create({
    model,
    max_tokens: maxTokens,
    temperature,
    system: systemPrompt,
    messages: [{ role: "user", content: userPrompt }],
  });

  const text =
    response.content[0].type === "text" ? response.content[0].text : "";

  // Extract JSON from response (handles ```json blocks)
  const jsonMatch = text.match(/```json\s*([\s\S]*?)\s*```/) || text.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (!jsonMatch) {
    throw new Error(`Failed to extract JSON from Claude response: ${text.slice(0, 200)}`);
  }

  return JSON.parse(jsonMatch[1]) as T;
}

export async function synthesizeWithClaude(
  systemPrompt: string,
  userPrompt: string,
  options: ExtractOptions = {}
): Promise<string> {
  const {
    model = DEFAULT_MODEL,
    maxTokens = 4096,
    temperature = 0.3,
  } = options;

  const response = await client.messages.create({
    model,
    max_tokens: maxTokens,
    temperature,
    system: systemPrompt,
    messages: [{ role: "user", content: userPrompt }],
  });

  return response.content[0].type === "text" ? response.content[0].text : "";
}

export async function classifyWithClaude(
  systemPrompt: string,
  userPrompt: string
): Promise<string> {
  return synthesizeWithClaude(systemPrompt, userPrompt, {
    model: CLASSIFY_MODEL,
    maxTokens: 1024,
    temperature: 0,
  });
}

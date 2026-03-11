import { db, schema } from "../../db/index.js";
import { eq, desc } from "drizzle-orm";
import { synthesizeWithClaude } from "../../lib/claude.js";
import { querySemanticMemory } from "../../memory/semantic.js";

interface MeetingBrief {
  accountId: string;
  accountName: string;
  brief: string;
}

/**
 * Pre-Meeting Brief — Event-driven (1 hour before meeting)
 *
 * Pulls account context from both tiers and generates
 * a concise briefing for the CSM.
 */
export async function generatePreMeetingBrief(
  accountId: string
): Promise<MeetingBrief> {
  // Gather structured data
  const [account] = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.id, accountId))
    .limit(1);

  if (!account) throw new Error(`Account ${accountId} not found`);

  const [healthScores, openCommitments, pendingActions, contacts] =
    await Promise.all([
      db
        .select()
        .from(schema.healthScores)
        .where(eq(schema.healthScores.accountId, accountId))
        .orderBy(desc(schema.healthScores.measuredAt))
        .limit(3),
      db
        .select()
        .from(schema.commitments)
        .where(eq(schema.commitments.accountId, accountId))
        .limit(10),
      db
        .select()
        .from(schema.actionItems)
        .where(eq(schema.actionItems.accountId, accountId))
        .limit(10),
      db
        .select()
        .from(schema.contacts)
        .where(eq(schema.contacts.accountId, accountId)),
    ]);

  // Gather semantic context
  const recentConversations = await querySemanticMemory({
    query: "recent discussions, concerns, priorities, requests",
    accountId,
    limit: 5,
  });

  // Generate brief
  const brief = await synthesizeWithClaude(
    `You are preparing a pre-meeting brief for a Customer Success Manager. Be concise, actionable, and highlight anything that needs attention. Format as a quick-scan document with bullet points.`,
    `Account: ${account.name} (${account.tier}, ARR: ${account.arr})
CSM: ${account.csmOwner}
Renewal: ${account.renewalDate}

Health Score: ${healthScores[0]?.score ?? "N/A"}/100
Trend: ${healthScores.length >= 2 ? ((healthScores[0]?.score ?? 0) > (healthScores[1]?.score ?? 0) ? "Improving" : "Declining") : "N/A"}

Key Contacts: ${contacts.map((c) => `${c.name} (${c.role})`).join(", ") || "None"}

Open Commitments (${openCommitments.filter((c) => c.status !== "completed" && c.status !== "cancelled").length}):
${openCommitments.filter((c) => c.status !== "completed" && c.status !== "cancelled").map((c) => `- ${c.description} [${c.status}] due: ${c.dueDate || "unset"}`).join("\n")}

Pending Actions (${pendingActions.filter((a) => a.status === "pending").length}):
${pendingActions.filter((a) => a.status === "pending").map((a) => `- ${a.description} (${a.owner || "unassigned"})`).join("\n")}

Recent Conversation Context:
${recentConversations.map((r) => `[${r.source} ${r.documentDate?.toISOString().split("T")[0]}] ${r.chunkText.slice(0, 300)}`).join("\n\n")}

Generate a pre-meeting brief covering: key talking points, open items to address, risks to mention, and suggested next steps.`
  );

  return {
    accountId,
    accountName: account.name,
    brief,
  };
}

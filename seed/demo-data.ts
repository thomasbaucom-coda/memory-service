import "dotenv/config";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../src/db/schema.js";

const pool = new pg.Pool({
  connectionString:
    process.env.DATABASE_URL ||
    "postgresql://memory:memory@localhost:5433/memory_service",
});
const db = drizzle(pool, { schema });

async function seed() {
  console.log("Seeding database...\n");

  // ── Accounts ────────────────────────────────────────────────────────
  const [acme, techstart, globalbank, rocketship, nimbus] = await db
    .insert(schema.accounts)
    .values([
      {
        name: "Acme Corp",
        domain: "acme.com",
        tier: "enterprise",
        arr: "240000",
        csmOwner: "Sarah Chen",
        industry: "Manufacturing",
        contractStart: "2024-01-15",
        contractEnd: "2026-01-14",
        renewalDate: "2026-01-14",
      },
      {
        name: "TechStart Inc",
        domain: "techstart.io",
        tier: "mid-market",
        arr: "48000",
        csmOwner: "Marcus Johnson",
        industry: "Technology",
        contractStart: "2025-06-01",
        contractEnd: "2026-05-31",
        renewalDate: "2026-05-31",
      },
      {
        name: "GlobalBank",
        domain: "globalbank.com",
        tier: "enterprise",
        arr: "500000",
        csmOwner: "Sarah Chen",
        industry: "Financial Services",
        contractStart: "2024-07-01",
        contractEnd: "2026-06-30",
        renewalDate: "2026-06-30",
      },
      {
        name: "Rocketship Labs",
        domain: "rocketship.dev",
        tier: "smb",
        arr: "12000",
        csmOwner: "Marcus Johnson",
        industry: "Technology",
        contractStart: "2025-09-01",
        contractEnd: "2026-08-31",
        renewalDate: "2026-08-31",
      },
      {
        name: "Nimbus Health",
        domain: "nimbushealth.co",
        tier: "mid-market",
        arr: "96000",
        csmOwner: "Sarah Chen",
        industry: "Healthcare",
        contractStart: "2025-03-01",
        contractEnd: "2026-02-28",
        renewalDate: "2026-04-15",
      },
    ])
    .returning();

  console.log(`Created ${5} accounts`);

  // ── Entity Aliases ──────────────────────────────────────────────────
  await db.insert(schema.entityAliases).values([
    { accountId: acme.id, alias: "acme corp", aliasType: "name" },
    { accountId: acme.id, alias: "acme", aliasType: "informal" },
    { accountId: acme.id, alias: "acme.com", aliasType: "domain" },
    { accountId: techstart.id, alias: "techstart inc", aliasType: "name" },
    { accountId: techstart.id, alias: "techstart", aliasType: "informal" },
    { accountId: techstart.id, alias: "techstart.io", aliasType: "domain" },
    { accountId: globalbank.id, alias: "globalbank", aliasType: "name" },
    { accountId: globalbank.id, alias: "global bank", aliasType: "informal" },
    { accountId: globalbank.id, alias: "globalbank.com", aliasType: "domain" },
    { accountId: rocketship.id, alias: "rocketship labs", aliasType: "name" },
    { accountId: rocketship.id, alias: "rocketship", aliasType: "informal" },
    { accountId: nimbus.id, alias: "nimbus health", aliasType: "name" },
    { accountId: nimbus.id, alias: "nimbus", aliasType: "informal" },
  ]);
  console.log("Created entity aliases");

  // ── Contacts ────────────────────────────────────────────────────────
  await db.insert(schema.contacts).values([
    { accountId: acme.id, name: "Janet Williams", email: "janet@acme.com", role: "VP Engineering", sentiment: "positive" },
    { accountId: acme.id, name: "Tom Bradley", email: "tom@acme.com", role: "CTO", sentiment: "neutral" },
    { accountId: acme.id, name: "Lisa Park", email: "lisa@acme.com", role: "Product Manager", sentiment: "positive" },
    { accountId: techstart.id, name: "Dev Patel", email: "dev@techstart.io", role: "CEO", sentiment: "positive" },
    { accountId: techstart.id, name: "Amy Liu", email: "amy@techstart.io", role: "Head of Engineering", sentiment: "neutral" },
    { accountId: globalbank.id, name: "Robert Hayes", email: "r.hayes@globalbank.com", role: "CISO", sentiment: "cautious" },
    { accountId: globalbank.id, name: "Diana Morton", email: "d.morton@globalbank.com", role: "VP Technology", sentiment: "positive" },
    { accountId: rocketship.id, name: "Kai Nakamura", email: "kai@rocketship.dev", role: "Founder", sentiment: "enthusiastic" },
    { accountId: nimbus.id, name: "Dr. Priya Sharma", email: "priya@nimbushealth.co", role: "CTO", sentiment: "concerned" },
    { accountId: nimbus.id, name: "James Wu", email: "james@nimbushealth.co", role: "VP Product", sentiment: "neutral" },
  ]);
  console.log("Created contacts");

  // ── Health Scores (time series, last 12 weeks) ─────────────────────
  const healthData: Array<{ accountId: string; scores: number[] }> = [
    { accountId: acme.id, scores: [82, 80, 78, 75, 77, 73, 70, 68, 65, 63, 60, 58] }, // declining
    { accountId: techstart.id, scores: [55, 58, 60, 63, 65, 68, 70, 72, 75, 78, 80, 82] }, // improving
    { accountId: globalbank.id, scores: [90, 88, 89, 90, 91, 89, 88, 90, 89, 90, 91, 90] }, // stable high
    { accountId: rocketship.id, scores: [70, 72, 68, 65, 60, 55, 50, 48, 45, 42, 40, 38] }, // declining fast
    { accountId: nimbus.id, scores: [75, 73, 70, 68, 65, 67, 64, 62, 60, 58, 55, 52] }, // declining
  ];

  for (const { accountId, scores } of healthData) {
    const now = new Date();
    await db.insert(schema.healthScores).values(
      scores.map((score, i) => {
        const date = new Date(now);
        date.setDate(date.getDate() - (scores.length - 1 - i) * 7);
        return {
          accountId,
          score,
          sentimentScore: (score - 50) / 50, // normalize to -1..1
          engagementScore: Math.min(1, score / 100 + Math.random() * 0.1),
          signals: { week: scores.length - i, trend: i > 0 ? (score > scores[i - 1] ? "up" : "down") : "baseline" },
          measuredAt: date,
        };
      })
    );
  }
  console.log("Created health score timelines (12 weeks each)");

  // ── Commitments ─────────────────────────────────────────────────────
  await db.insert(schema.commitments).values([
    {
      accountId: acme.id,
      description: "Deliver SSO integration with Okta by end of Q1 2026",
      committedBy: "Sarah Chen (CSM)",
      committedTo: "Janet Williams (VP Eng)",
      committedDate: "2025-10-15",
      dueDate: "2026-03-31",
      status: "open",
      confidence: 0.95,
    },
    {
      accountId: acme.id,
      description: "Provide dedicated support office hours every Tuesday starting January",
      committedBy: "Sarah Chen (CSM)",
      committedTo: "Tom Bradley (CTO)",
      committedDate: "2025-11-03",
      dueDate: "2026-01-07",
      status: "overdue",
      confidence: 0.9,
    },
    {
      accountId: acme.id,
      description: "15% volume discount on renewal if they expand to 500 seats",
      committedBy: "Sales (Mike Torres)",
      committedTo: "Tom Bradley (CTO)",
      committedDate: "2025-12-08",
      dueDate: "2026-01-14",
      status: "open",
      confidence: 0.85,
    },
    {
      accountId: techstart.id,
      description: "Custom webhook integration for their CI/CD pipeline",
      committedBy: "Marcus Johnson (CSM)",
      committedTo: "Dev Patel (CEO)",
      committedDate: "2025-12-01",
      dueDate: "2026-02-15",
      status: "completed",
      confidence: 1.0,
    },
    {
      accountId: globalbank.id,
      description: "SOC 2 Type II audit report shared before Q2 renewal discussion",
      committedBy: "Sarah Chen (CSM)",
      committedTo: "Robert Hayes (CISO)",
      committedDate: "2026-01-10",
      dueDate: "2026-04-01",
      status: "open",
      confidence: 0.9,
    },
    {
      accountId: rocketship.id,
      description: "Free migration assistance from their legacy tool",
      committedBy: "Marcus Johnson (CSM)",
      committedTo: "Kai Nakamura (Founder)",
      committedDate: "2025-09-15",
      dueDate: "2025-11-30",
      status: "overdue",
      confidence: 0.8,
    },
    {
      accountId: nimbus.id,
      description: "HIPAA compliance documentation and BAA signing before March",
      committedBy: "Sarah Chen (CSM)",
      committedTo: "Dr. Priya Sharma (CTO)",
      committedDate: "2025-12-20",
      dueDate: "2026-03-01",
      status: "at_risk",
      confidence: 0.85,
    },
  ]);
  console.log("Created 7 commitments");

  // ── Action Items ────────────────────────────────────────────────────
  await db.insert(schema.actionItems).values([
    { accountId: acme.id, description: "Schedule follow-up call with Janet re: SSO timeline", owner: "Sarah Chen", dueDate: "2026-03-15", status: "pending" },
    { accountId: acme.id, description: "Send updated pricing proposal for 500-seat expansion", owner: "Mike Torres", dueDate: "2026-03-10", status: "pending" },
    { accountId: acme.id, description: "Prepare QBR deck for Acme — Q1 review", owner: "Sarah Chen", dueDate: "2026-03-20", status: "pending" },
    { accountId: techstart.id, description: "Send case study draft for their blog post", owner: "Marcus Johnson", dueDate: "2026-03-25", status: "pending" },
    { accountId: globalbank.id, description: "Coordinate SOC 2 report delivery with compliance team", owner: "Sarah Chen", dueDate: "2026-03-15", status: "in_progress" },
    { accountId: rocketship.id, description: "Check in on migration progress — they've gone quiet", owner: "Marcus Johnson", dueDate: "2026-03-05", status: "pending" },
    { accountId: nimbus.id, description: "Review HIPAA documentation with legal before sending", owner: "Sarah Chen", dueDate: "2026-02-25", status: "pending" },
  ]);
  console.log("Created 7 action items");

  // ── Memory Documents (conversations) ────────────────────────────────
  const docs = await db
    .insert(schema.memoryDocuments)
    .values([
      {
        accountId: acme.id,
        source: "manual",
        sourceId: "acme-call-oct15",
        title: "Acme Corp — QBR Call Oct 15",
        rawText: `QBR Call with Acme Corp — October 15, 2025

Attendees: Sarah Chen (CSM), Janet Williams (VP Eng), Tom Bradley (CTO), Lisa Park (PM)

Janet: We've been really happy with the product overall. The API performance improvements last quarter were huge for us.

Tom: Agreed on the API side. But I want to bring up SSO again. We've been asking about Okta integration for six months now. Our security team is pushing hard on this. It's becoming a blocker for expanding to more departments.

Sarah: I completely understand, Tom. I've escalated this with our product team. We're committing to delivering the Okta SSO integration by end of Q1 2026. I'll make sure you have a beta by February.

Tom: That would be great. Also, we're considering expanding from 200 to 500 seats. What does pricing look like for that?

Sarah: I'll have Mike from our sales team put together a proposal. We discussed a volume discount — 15% if you commit to the 500-seat expansion.

Lisa: On my side, I'd love to see better webhook support. We're building out our internal tooling and the current webhook reliability isn't where we need it to be.

Sarah: Let me take that as an action item. I'll connect you with our platform team to discuss webhook improvements.

Janet: One more thing — can we get dedicated support office hours? We had an outage last month and it took 4 hours to get a response.

Sarah: Absolutely. We'll set up dedicated office hours for your team every Tuesday starting in January. You'll have a direct line to our senior support engineers.`,
        participants: ["Sarah Chen", "Janet Williams", "Tom Bradley", "Lisa Park"],
        documentDate: new Date("2025-10-15"),
        metadata: { type: "qbr", duration: "45min" },
        processingStatus: "completed",
      },
      {
        accountId: acme.id,
        source: "gmail",
        sourceId: "acme-email-dec08",
        title: "Re: Acme Corp — Renewal Pricing Discussion",
        rawText: `From: Mike Torres <mike@company.com>
To: Tom Bradley <tom@acme.com>
CC: Sarah Chen <sarah@company.com>
Date: December 8, 2025

Hi Tom,

Following up on our conversation about the seat expansion. Here's what we can offer:

- Current: 200 seats at $100/seat/month = $240,000 ARR
- Proposed: 500 seats at $85/seat/month = $510,000 ARR (15% volume discount)
- This pricing is locked in for the duration of your current contract term

The discount applies if you commit to the expansion before your renewal date (Jan 14, 2026).

Let me know if you'd like to discuss further. Happy to hop on a call this week.

Best,
Mike

---
From: Tom Bradley <tom@acme.com>
Date: December 10, 2025

Mike,

Thanks for putting this together. The pricing looks reasonable but I need to get budget approval internally. The SSO integration is really the linchpin — my security team won't sign off on expanding until we have Okta support.

Can Sarah confirm the Q1 timeline for SSO? If that's solid, I think I can get this approved.

Tom`,
        participants: ["Mike Torres", "Tom Bradley", "Sarah Chen"],
        documentDate: new Date("2025-12-08"),
        metadata: { type: "email_thread", threadLength: 2 },
        processingStatus: "completed",
      },
      {
        accountId: acme.id,
        source: "slack",
        sourceId: "acme-slack-feb28",
        title: "Acme shared channel — frustration about support",
        rawText: `#acme-support — February 28, 2026

Janet Williams (10:15 AM): @sarah Hey Sarah, we had another incident last night. Our batch processing jobs failed because of the API rate limiting changes you rolled out. Nobody told us this was coming.

Janet Williams (10:16 AM): This is the third time in two months we've been blindsided by changes. We were promised dedicated office hours in January and that never materialized.

Sarah Chen (10:45 AM): Janet, I'm really sorry about this. Let me look into the rate limiting issue right now. You're right that the office hours commitment fell through — that's on me and I'm working to fix it.

Tom Bradley (11:02 AM): Sarah, I need to be honest — our team is losing confidence. We were supposed to have SSO by now for the February beta, and we haven't seen anything. The expansion conversation is on hold until we see real progress on these commitments.

Sarah Chen (11:10 AM): Tom, I hear you loud and clear. Let me set up a call this week with our engineering lead to give you a direct update on SSO progress. I want to rebuild your confidence.`,
        participants: ["Janet Williams", "Sarah Chen", "Tom Bradley"],
        documentDate: new Date("2026-02-28"),
        metadata: { type: "slack_thread", channel: "#acme-support" },
        processingStatus: "completed",
      },
      {
        accountId: techstart.id,
        source: "manual",
        sourceId: "techstart-call-jan20",
        title: "TechStart — Monthly Check-in Jan 20",
        rawText: `Monthly check-in with TechStart — January 20, 2026

Attendees: Marcus Johnson (CSM), Dev Patel (CEO), Amy Liu (Head of Eng)

Dev: Things are going great. The webhook integration you helped us build is working perfectly. We've reduced our deployment time by 40%.

Amy: Yeah, the engineering team loves it. We're actually thinking about writing a case study about how we integrated your product into our CI/CD pipeline.

Marcus: That would be amazing! I'd love to help with that. We can co-author something for your blog.

Dev: Also wanted to mention — we're growing fast. Might need to upgrade our plan in Q2. Can you send over the pricing for the next tier?

Marcus: Absolutely, I'll have that to you by end of week. Anything else on your mind?

Amy: One thing — the docs for the new GraphQL API are a bit sparse. Any chance of getting more examples?

Marcus: I'll flag that with our docs team. Great feedback.`,
        participants: ["Marcus Johnson", "Dev Patel", "Amy Liu"],
        documentDate: new Date("2026-01-20"),
        metadata: { type: "monthly_checkin", duration: "30min" },
        processingStatus: "completed",
      },
      {
        accountId: rocketship.id,
        source: "gmail",
        sourceId: "rocketship-email-feb15",
        title: "Re: Migration assistance follow-up",
        rawText: `From: Marcus Johnson <marcus@company.com>
To: Kai Nakamura <kai@rocketship.dev>
Date: February 15, 2026

Hi Kai,

Just checking in on the migration. It's been a few weeks since we last spoke. How's everything going with the data transfer from your legacy system?

We committed to providing free migration assistance back in September and I want to make sure we're delivering on that. Is there anything blocking you?

Best,
Marcus

---
[No response received as of March 10, 2026]`,
        participants: ["Marcus Johnson", "Kai Nakamura"],
        documentDate: new Date("2026-02-15"),
        metadata: { type: "email_thread", unanswered: true },
        processingStatus: "completed",
      },
      {
        accountId: nimbus.id,
        source: "manual",
        sourceId: "nimbus-call-feb10",
        title: "Nimbus Health — Urgent: HIPAA compliance call",
        rawText: `Emergency call with Nimbus Health — February 10, 2026

Attendees: Sarah Chen (CSM), Dr. Priya Sharma (CTO), James Wu (VP Product)

Priya: Sarah, we need to talk about the HIPAA situation. Our board meeting is in March and I told them we'd have the BAA signed by then. We're three weeks out and I haven't seen the documentation.

Sarah: Priya, I understand the urgency. Our legal team has been reviewing the BAA. I expect the draft to be ready by end of this week.

Priya: That's cutting it very close. If we don't have HIPAA compliance documentation before our March board meeting, it puts our entire relationship at risk. The board is evaluating alternative vendors.

James: To be fair, the product itself has been solid for our use case. But compliance is non-negotiable in healthcare. We can't expand to our clinical team without the BAA.

Sarah: I completely understand. Let me escalate this to our VP of Legal today. I'll have a timeline for you by tomorrow.

Priya: Please do. And Sarah — I want to be transparent. We've had conversations with [competitor name]. If we can't resolve this by March, we'll need to seriously consider alternatives.`,
        participants: ["Sarah Chen", "Dr. Priya Sharma", "James Wu"],
        documentDate: new Date("2026-02-10"),
        metadata: { type: "emergency_call", duration: "20min", churn_risk: true },
        processingStatus: "completed",
      },
    ])
    .returning();

  console.log(`Created ${docs.length} memory documents`);

  // ── Memory Chunks (simplified — no real embeddings for seed) ─────
  // We'll create chunks without embeddings so the structured layer works.
  // Real embeddings require Voyage API calls.
  for (const doc of docs) {
    const chunks = doc.rawText.match(/[^.!?\n]+[.!?\n]+/g) || [doc.rawText];
    const batchSize = 3;
    for (let i = 0; i < chunks.length; i += batchSize) {
      const chunkText = chunks.slice(i, i + batchSize).join(" ").trim();
      if (chunkText.length < 20) continue;

      await db.insert(schema.memoryChunks).values({
        documentId: doc.id,
        accountId: doc.accountId,
        chunkText,
        chunkContext: `[${doc.source.toUpperCase()} | ${doc.title} | ${doc.documentDate?.toISOString().split("T")[0]}]`,
        chunkIndex: Math.floor(i / batchSize),
        tokenCount: Math.ceil(chunkText.length / 4),
        source: doc.source as any,
        documentDate: doc.documentDate,
        participants: doc.participants,
        // embedding: null — will be populated when Voyage API key is available
      });
    }
  }
  console.log("Created memory chunks (without embeddings — add VOYAGE_API_KEY to embed)");

  // ── Summary ──────────────────────────────────────────────────────
  console.log("\n✓ Seed complete!");
  console.log("\nAccounts:");
  console.log(`  Acme Corp (enterprise, $240K ARR) — declining health, 3 commitments, frustrated`);
  console.log(`  TechStart Inc (mid-market, $48K) — improving health, happy customer`);
  console.log(`  GlobalBank (enterprise, $500K) — stable, SOC 2 commitment pending`);
  console.log(`  Rocketship Labs (smb, $12K) — rapidly declining, gone silent`);
  console.log(`  Nimbus Health (mid-market, $96K) — declining, HIPAA blocker, churn risk`);

  console.log("\nTry these queries:");
  console.log(`  POST /api/query — { "query": "what did we promise Acme last quarter?" }`);
  console.log(`  POST /api/query — { "query": "which accounts are at risk of churning?" }`);
  console.log(`  GET  /api/accounts/${acme.id}/briefing`);
  console.log(`  GET  /api/accounts/${acme.id}/health`);

  await pool.end();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});

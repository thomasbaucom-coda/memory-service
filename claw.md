# Always-On Proactive Agents with Persistent Memory

> Deep research on building deploy-always-on agents for proactive work, based on our two-tier memory architecture (ARCHITECTURE.md) and patterns from [NanoClaw](https://github.com/qwibitai/nanoclaw.git).

---

## Your Architecture vs NanoClaw — Key Differences

| Aspect | Our ARCHITECTURE.md | NanoClaw |
|--------|---------------------|----------|
| **Memory** | Two-tier (SQL + vector/pgvector) | CLAUDE.md files + SQLite sessions |
| **Scheduling** | Trigger.dev v4 cron jobs | SQLite polling loop (60s interval) |
| **Agent runtime** | Implied (API service) | Docker containers + Claude Agent SDK |
| **Proactive engine** | Trigger.dev cron → health drift, commitment risk, renewal prep | Task scheduler → spawn container → Claude decides what to do |
| **Isolation** | Not specified | Full container isolation per agent run |
| **IPC** | BullMQ queues | Filesystem JSON files (atomic write) |

NanoClaw solves a problem we haven't addressed yet: **how to actually run Claude as an always-on agent process that reads our memory layer and takes action**.

---

## NanoClaw Architecture Summary

**What it is:** A personal AI assistant that runs Claude agents in isolated Linux containers, reachable via messaging channels (WhatsApp, Telegram, Slack, Discord, Gmail).

**Core flow:**
```
Messaging Channels --> SQLite --> Polling Loop --> Spawn Container --> Claude Agent SDK --> Response back to Channel
```

**Key components (all in one Node.js process):**
- **Message Loop** — polls SQLite every 2 seconds for new messages in registered groups
- **Task Scheduler** — polls SQLite every 60 seconds for due scheduled tasks
- **IPC Watcher** — polls the filesystem every 1 second for IPC files from containers
- **Group Queue** — per-group queue with a global concurrency limit (default 5 containers)
- **Credential Proxy** — HTTP proxy on port 3001 that injects real API keys into container requests
- **Channel Registry** — factory pattern; channels self-register at import time

### Always-On Agent Loop (Inside Containers)

1. Host spawns a Docker container with `docker run -i --rm`, passing the prompt as JSON on stdin
2. Inside the container, `agent-runner` reads stdin, then calls `query()` from the Claude Agent SDK with `permissionMode: 'bypassPermissions'`
3. After the first query completes, the agent-runner **does not exit**. It enters a loop: wait for IPC message files → run another `query()` → repeat
4. Container stays alive until idle timeout or hard container timeout (default 30 minutes)

Session continuity via the SDK's `resume` option — session IDs stored in SQLite and JSONL transcripts persist in `data/sessions/{group}/.claude/`.

### Persistent Memory (Hierarchical CLAUDE.md)

| Level | Path | Scope |
|-------|------|-------|
| Global | `groups/global/CLAUDE.md` | Read by all groups (mounted read-only). Only main can write. |
| Group | `groups/{name}/CLAUDE.md` | Per-group memory, read/written by that group's agent |
| Files | `groups/{name}/*.md` | Arbitrary files created by the agent |
| Conversations | `groups/{name}/conversations/` | Archived transcripts saved via PreCompact hook |

### Task Scheduling

Three schedule types: **cron** (standard expressions, timezone-aware), **interval** (ms between runs), **once** (ISO timestamp).

Tasks created by agents inside containers via IPC: container writes JSON to `/workspace/ipc/tasks/`, host's IPC watcher picks up and processes. Authorization enforced — non-main groups can only schedule tasks for themselves.

---

## Claude Agent SDK — Core Patterns

### How `query()` Works

1. Claude receives prompt + system prompt + tool definitions + conversation history
2. Claude responds with text, tool calls, or both
3. SDK executes each tool and collects results
4. Results feed back to Claude for the next decision
5. Cycle repeats until Claude produces a response with **no tool calls**

```python
from claude_agent_sdk import query, ClaudeAgentOptions

options = ClaudeAgentOptions(
    system_prompt="You are a helpful assistant",
    allowed_tools=["Read", "Write", "Bash"],
    max_turns=5,
    permission_mode='acceptEdits'
)
async for message in query(prompt="Refactor the auth module", options=options):
    print(message)
```

### Session Resume

```python
# First session
async with ClaudeSDKClient() as client:
    await client.query("Analyze the codebase structure")
    # client internally tracks session_id

# Resume later with explicit session ID
options = ClaudeCodeOptions(resume="session-id-here")
async with ClaudeSDKClient(options=options) as client:
    await client.query("What did we discuss earlier?")
    # Full context restored
```

### Claude Code CLI Headless Mode

| Flag | Purpose |
|------|---------|
| `-p` / `--print` | Non-interactive (headless) mode |
| `--output-format json\|stream-json\|text` | Control response format; `json` gives `session_id` |
| `--resume <session-id>` | Resume a specific previous session |
| `--continue` | Resume the most recent session in the current directory |
| `--dangerously-skip-permissions` | Skip all permission prompts (run in container only!) |

```bash
# Start a task, capture session ID
session_id=$(claude -p "Start reviewing the auth module" \
  --output-format json | jq -r '.session_id')

# Resume later
claude -p "Continue the review" --resume "$session_id" --output-format json
```

---

## Three Implementation Approaches (Ranked by Proactiveness)

### Approach 1: Trigger.dev + Claude Agent SDK (Best fit for our arch)

Plugs directly into the existing ARCHITECTURE.md Proactive Engine section:

```typescript
// src/proactive/agent-runner.ts
import { schedules, task } from "@trigger.dev/sdk/v4";
import { query, ClaudeAgentOptions } from "@anthropic-ai/claude-agent-sdk";

// The actual agent task — no timeout limit
export const proactiveAgentTask = task({
  id: "proactive-agent",
  run: async ({ accountId, taskType }: { accountId: string; taskType: string }) => {
    // 1. Pull memory context from our two-tier system
    const briefing = await fetch(`http://localhost:3000/accounts/${accountId}/briefing`);
    const health = await fetch(`http://localhost:3000/accounts/${accountId}/health`);

    const prompt = `You are a proactive CSM agent. Here is the current state:

Account Briefing: ${await briefing.text()}
Health Timeline: ${await health.text()}
Task: ${taskType}

Decide what actions to take. You can query memory, draft emails,
update Coda, or flag issues for the CSM.`;

    const results = [];
    for await (const msg of query(prompt, {
      allowedTools: ["Read", "Write", "Bash"],
      maxTurns: 20,
      permissionMode: "bypassPermissions",
    })) {
      results.push(msg);
    }
    return results;
  },
});

// Cron triggers from ARCHITECTURE.md
export const commitmentRiskScan = schedules.task({
  id: "commitment-risk-scan",
  cron: "0 8 * * *", // Daily 8am
  run: async () => {
    const atRiskAccounts = await getAtRiskAccounts();
    for (const account of atRiskAccounts) {
      await proactiveAgentTask.trigger({
        accountId: account.id,
        taskType: "commitment-risk-assessment",
      });
    }
  },
});
```

**Pros**: Integrates directly with existing stack. Trigger.dev handles durability, retries, observability. No timeouts.
**Cons**: Each agent run is stateless unless you persist session IDs.

### Approach 2: NanoClaw-Style Container Loop (Maximum Autonomy)

A single always-on process that polls memory DB and spawns containerized Claude agents:

```typescript
// orchestrator.ts — runs as a long-lived process (systemd/launchd/Docker)
const POLL_INTERVAL = 60_000;

async function mainLoop() {
  while (true) {
    // 1. Check structured memory for actionable state
    const dueCommitments = await db.query(`
      SELECT * FROM commitments
      WHERE status = 'open' AND due_date <= NOW() + INTERVAL '14 days'
    `);

    const healthDrifts = await db.query(`
      SELECT a.name, h1.score as current, h2.score as previous
      FROM health_scores h1
      JOIN health_scores h2 ON h1.account_id = h2.account_id
      JOIN accounts a ON a.id = h1.account_id
      WHERE h1.measured_at > NOW() - INTERVAL '1 week'
        AND h2.measured_at BETWEEN NOW() - INTERVAL '2 weeks' AND NOW() - INTERVAL '1 week'
        AND h1.score < h2.score - 10
    `);

    // 2. Check semantic memory for patterns
    const recentInsights = await semanticSearch(
      "urgent issues, escalations, frustrated customer signals",
      { timeRange: "7d" }
    );

    // 3. Let Claude decide what to do
    if (dueCommitments.length || healthDrifts.length || recentInsights.length) {
      await spawnAgent({
        prompt: buildProactivePrompt(dueCommitments, healthDrifts, recentInsights),
        tools: ["query_memory", "send_slack", "update_coda", "draft_email"],
        sessionId: await getOrCreateSession("proactive-daily"),
      });
    }

    await sleep(POLL_INTERVAL);
  }
}
```

Run via **launchd** (macOS) or **systemd** (Linux):
```xml
<!-- ~/Library/LaunchAgents/com.csm-agent.plist -->
<plist version="1.0">
<dict>
  <key>Label</key><string>com.csm-agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>node</string>
    <string>/path/to/orchestrator.js</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
```

**Pros**: Maximum control. Agent stays warm. Session resume for multi-turn reasoning.
**Cons**: More infrastructure to manage. Need health checks and restart logic.

### Approach 3: Hybrid — Trigger.dev for Scheduling + Claude Code CLI Loops

```typescript
export const proactiveTask = task({
  id: "claude-loop",
  run: async ({ prompt, workDir }) => {
    const result = execSync(
      `claude -p "${prompt}" --dangerously-skip-permissions --output-format json`,
      { cwd: workDir, timeout: 1800000 }
    );
    const parsed = JSON.parse(result.toString());
    await db.sessions.upsert({ taskId: "claude-loop", sessionId: parsed.session_id });
    return parsed;
  },
});
```

**Pros**: Claude Code has built-in tools (Read, Write, Bash, Grep), MCP server support (our Coda MCP!), and auto-memory via CLAUDE.md.
**Cons**: CLI overhead. Less programmatic control than the SDK.

---

## Maximizing Proactive Suggestions

The key insight: **proactiveness = memory-driven triggers, not just time-driven cron**.

```
TIME TRIGGERS (cron)          EVENT TRIGGERS (webhooks/queue)       MEMORY TRIGGERS (drift detection)
─────────────────            ────────────────────────────           ──────────────────────────────────
Daily health scan            New email ingested                    Health score dropped >10 pts
Weekly renewal prep          Slack message from customer           Commitment due in <7 days
Nightly consolidation        Calendar event in 1 hour             Sentiment trending negative
                             Coda row updated                      No contact in >14 days
```

### Memory Triggers (The Third Column)

Wire into BullMQ pipeline — after `embed+store` completes, enqueue a trigger check:

```typescript
export const memoryTriggerCheck = task({
  id: "memory-trigger",
  run: async ({ accountId, newDocumentIds }) => {
    const signals = await computeSignals(accountId);

    if (signals.sentimentDelta < -0.3) {
      await proactiveAgentTask.trigger({
        accountId,
        taskType: "sentiment-drop-investigation",
        context: signals,
      });
    }
    if (signals.daysSinceContact > 14) {
      await proactiveAgentTask.trigger({
        accountId,
        taskType: "re-engagement-suggestion",
      });
    }
  },
});
```

---

## Production Infrastructure Options

| Platform | Best For | Notes |
|----------|----------|-------|
| **Trigger.dev v4** (self-hosted) | Scheduling + durable execution | No timeouts, retries, observability. Docker Compose or K8s. |
| **Fly.io Sprites** | Persistent agent VMs | Claude pre-installed, subsecond boot, Firecracker-based |
| **Modal** | Burst compute / GPU tasks | Serverless containers, gVisor isolation, autoscaling |
| **Railway** | Hosting the orchestration layer | Simple DX, good for Trigger.dev + Postgres + Redis |
| **Docker + systemd/launchd** | Local/self-hosted always-on | NanoClaw pattern. Max control, more ops burden. |

### Container Isolation (Critical)

Never run `bypassPermissions` on bare metal. NanoClaw's pattern:
- Docker container per agent run
- Credential proxy (host injects API keys; container never sees secrets)
- Volume mounts for workspace files (read-only for global, read-write for group)
- Hard timeout per container (default 30 min)
- Orphan cleanup on host restart

---

## Memory-Driven Agent Patterns (Mem0, Zep)

### Mem0
- Dynamically extracts, consolidates, and retrieves salient information from conversations
- 80% prompt token reduction, 26% accuracy improvement over OpenAI baselines
- Best for: general-purpose agent memory with automatic dedup/consolidation

### Zep
- Temporal knowledge graph tracking how facts change over time
- Best for: enterprise scenarios requiring relationship modeling and temporal reasoning

### The "Wake Up, Check Memory, Decide" Pattern

```python
async def proactive_agent_loop(user_id: str):
    while True:
        # 1. Wake up and check memory
        recent = memory.search("pending tasks and priorities", user_id=user_id)
        context = memory.search("user preferences and context", user_id=user_id)

        # 2. Build prompt with memory context
        memory_context = "\n".join([m["text"] for m in recent + context])
        prompt = f"""Based on this context from memory:
{memory_context}

Check if there are any pending tasks or proactive actions to take.
If nothing needs doing, respond with IDLE."""

        # 3. Let Claude decide
        async for message in query(prompt=prompt, options=ClaudeAgentOptions(
            max_turns=10,
            allowed_tools=["Read", "Write", "Bash"]
        )):
            pass

        # 4. Store new memories from this run
        memory.add(f"Agent run result: {response_text[:500]}", user_id=user_id)

        # 5. Sleep until next check
        await asyncio.sleep(300)
```

### Key Insight: Memory as Agent Tools

Instead of the orchestration loop explicitly calling `memory.search()`, expose memory as tools the agent can autonomously invoke (`recall_memory`, `store_memory`, `update_memory`). Let the agent decide when to use them.

---

## Recommended Implementation Order

1. **Get Trigger.dev v4 running** — Docker Compose, self-hosted. This is already in our stack.
2. **Add the proactive agent task** — Claude Agent SDK `query()`, one task that takes account + task type and pulls context from our Hono API
3. **Wire cron schedules** — the 5 existing cron jobs from ARCHITECTURE.md, each spawning agent tasks
4. **Add memory triggers** — post-ingestion signal checks that spawn agents when thresholds cross
5. **Add session persistence** — store Claude session IDs in DB so agents can resume multi-step investigations
6. **Expose agent actions as MCP tools** — let the agent call `send_slack`, `update_coda`, `draft_email` through our existing MCP connections
7. **Container isolation** — Docker or Fly.io Sprites for safe `bypassPermissions` execution

---

## Research Sources

### Core References
- [Claude Agent SDK Docs](https://platform.claude.com/docs/en/agent-sdk/overview)
- [Claude Code Headless Mode](https://code.claude.com/docs/en/headless)
- [NanoClaw](https://github.com/qwibitai/nanoclaw.git)
- [Trigger.dev v4 GA](https://trigger.dev/launchweek/2/trigger-v4-ga)
- [Fly.io Sprites](https://devclass.com/2026/01/13/fly-io-introduces-sprites-lightweight-persistent-vms-to-isolate-agentic-ai/)

### Memory Frameworks
- [Mem0 Paper (arXiv 2504.19413)](https://arxiv.org/abs/2504.19413)
- [Zep Temporal Knowledge Graph (arXiv 2501.13956)](https://arxiv.org/html/2501.13956v1)
- [Memory in the Age of AI Agents (arXiv 2512.13564)](https://arxiv.org/abs/2512.13564)
- [Mem0 vs Zep vs LangMem vs MemoClaw Comparison 2026](https://dev.to/anajuliabit/mem0-vs-zep-vs-langmem-vs-memoclaw-ai-agent-memory-comparison-2026-1l1k)

### Infrastructure
- [The AI Agent Stack in 2026 (Tensorlake)](https://www.tensorlake.ai/blog/the-ai-agent-stack-in-2026-frameworks-runtimes-and-production-tools)
- [Long-Running AI Agents (Zylos Research)](https://zylos.ai/research/2026-01-16-long-running-ai-agents)
- [Modal Code Sandbox Products](https://modal.com/blog/top-code-agent-sandbox-products)

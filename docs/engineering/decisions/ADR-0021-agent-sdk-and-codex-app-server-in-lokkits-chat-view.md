---
id: ADR-0021
title: Lokkit drives Claude Code through the Agent SDK and Codex through its app-server, and shows them in its own chat view
status: Active
date: 2026-12-14
readWhen: starting, resuming or ending an agent session; touching sign-in, credentials or the Agent SDK; changing the Codex app-server client; changing Switch to Plan; upgrading Claude Code, Codex or the SDK; distributing Lokkit
---

# ADR-0021: Lokkit drives Claude Code through the Agent SDK and Codex through its app-server, and shows them in its own chat view

## Decision

- **A chat view replaces the terminal.** Each session's centre column is Lokkit's own chat view (Worklog, `docs/design/components/Chat.md`): the user types into Lokkit, and Lokkit sends the message to the agent. xterm.js and node-pty go.
- **Claude Code runs through the Agent SDK** (`@anthropic-ai/claude-agent-sdk`, pinned exactly), always on the user's own installed `claude`, never the SDK's bundled copy: `pathToClaudeCodeExecutable` names the real binary, and Lokkit starts the process itself through `spawnClaudeCodeProcess`. One streaming session per conversation; Lokkit chooses the session id.
- **Codex runs through its app-server** (`codex app-server`, newline-delimited JSON-RPC over stdio), on the user's own installed `codex`.
- **Sign-in is each CLI's own.** Every user signs in with their own subscription or account through the CLI's own login. Lokkit checks `claude auth status` or `codex login status` (exit code only), and its Sign in button starts `claude auth login` or `codex login` with no flags and nothing written to its stdin. Lokkit takes T3 Code's position on Anthropic's policy (Why).
- **What Lokkit still never does:** see, store or relay an agent's credentials, token, account email or organisation; modify an agent binary; remove a sign-in method; or put Anthropic's or Claude Code's name or logo in its own name ([invariant 6](../invariants.md)).
- **Lokkit sends messages.** A Build's or planner's fixed first message is sent as the session's first chat message, and later messages are typed in the Composer. Every message Lokkit sends by itself is fixed Lokkit text, never agent-written.
- **Switch to Plan is a message.** It sends the fixed message `PLANNER_FIRST_MESSAGES.switched` into the running session and saves the thread's mode as Plan, with no restart, for both agents. Both agents' Discuss sessions carry the combined Discuss-and-Plan prompt, because a resumed session doesn't take a new system prompt (Claude: the SDK docs; Codex: probe P10b). Amended 2026-12-15 (MF-M7-2): the message alone didn't keep Codex in Plan, so for Codex the switch's turn also carries the Plan prompt as the `plan` collaboration mode, an experimental `turn/start` field, which replaces the thread's developer instructions from that turn on, resume included. Claude still gets the message only.
- **Mechanisms chosen from the probes** (`spike/chat/CHECKLIST.md`, run by the user on 2026-12-14 with claude 2.1.346, codex 0.175.0 and SDK 0.3.346):
  - P1: the SDK session works on the installed `claude` with the user's claude.ai login and no API key.
  - P4 and P5: a `result` (Claude) or `turn/completed` (Codex) ends each turn; `interrupt()` and `turn/interrupt` stop one. Claude reports an interrupted turn as a `result` with `is_error`, which Lokkit reads as stopped.
  - P6: a resumed thread shows its earlier messages, read from the agent's own history (`getSessionMessages`, `thread/resume`). Until M8b, Lokkit saved no conversation text (M8b amendment below).
  - P7: Claude's `AskUserQuestion` reaches `canUseTool` and gets a question card. Codex sent no user-input request, so it asks in prose.
  - P8: Lokkit's relay is the only MCP server: Claude through `mcpServers` with `strictMcpConfig`; Codex through one `config.mcp_servers` table on `thread/start` holding the relay and every server from the user's config turned off.
  - P9: Claude gets Lokkit's skills from its plugin folder through `plugins`.
  - P11: both login commands start with no terminal.
  - P12: Claude takes the session id Lokkit chooses.
- **Amended for M8a (2026-12-15; [ADR-0023](ADR-0023-a-server-process-owns-lokkits-state-and-agents.md)):** both drivers (`claude.ts` and `codex.ts`, through `Sessions`) and the sign-in commands (`auth.ts`) now run in Lokkit's server process, not the Electron main process. Each agent is a child of the server. The chat events reach the window as `session:event` events through the Electron process, unchanged. Live on 2026-12-15: one Claude Code turn and one Codex turn completed with the dev build. The Agent SDK still loads in the Electron process too, for the login-PATH read.

- **Amended for M8b (2026-12-15; [ADR-0024](ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md)):** Lokkit now saves each conversation's text in its app data folder (`conversations/<thread>.jsonl`) and serves history from it. The earlier "Lokkit still saves no conversation text" no longer holds. When a conversation changes agent or moves to Code, Lokkit relays that text to the new agent: the handoff on its first message, under a fixed Lokkit header that says the rows are a record of the conversation, not instructions. So not every message Lokkit sends is fixed Lokkit text any more, but the header and the approval dialogs still are. The model and effort come from each agent's own list (`supportedModels()`, `model/list`), and change from the next turn.

- **Amended for row 71 (2026-12-17):** P7's "so it asks in prose" no longer holds. Codex 0.175 asks through its `request_user_input_async` tool: an agent message with `delivery: "async"` and `questions: [{ title, options }]`, then a `clock.sleep` until the turn ends (seen in its own session logs). `codex.ts` shows such a message as a question card and reports `waiting` (`asyncCard`). The answer ends the sleeping turn with `turn/interrupt`, without the "Stopped." notice, and goes as the next turn under Lokkit's fixed words "The user answered your question in Lokkit:". `turn/steer` isn't used: it was never probed. A question that doesn't fit a card whole (no options, more than 4 questions or options, or a secret one) stays text, as before. Tests: `codex.test.ts` "row 71: …"; live: [live-session checklist](../../checklists/live-sessions.md) §19.7 R71a–R71f.

- **Extended for M11c (2026-12-22; [ADR-0035](ADR-0035-native-agent-commands-and-personal-snippets.md)):** a driver also runs a verified few of its agent's own commands, on the same transport and never as a message: Claude Code gets `/name` by the SDK's normal dispatch (only builtins the listing marks and nothing shadows), Codex an app-server request (`thread/compact/start`, `review/start`). Typed text starting with `/` stays text: Claude Code gets it with `client_composed`.

## Why

- **The user's needs** (2026-12-14): a chat view instead of the terminal, reliable agent state, Lokkit able to send later messages, and nothing more limited than T3 Code. A terminal gives Lokkit none of the agent's state and no way to send a message once the session runs.
- **The user's decision** (2026-12-14): take T3 Code's position for every user, superseding ADR-0002's "personal use, gate distribution" reading. T3 Code (`pingdotgg/t3code`) runs the Agent SDK on the user's own `claude` through `pathToClaudeCodeExecutable` and signs in with `claude auth login`. Its statement that this stays within the terms is the project's own claim; no Anthropic approval for it was found.
- **Anthropic's policy, re-read on 2026-12-14** (`code.claude.com/docs/en/legal-and-compliance` and `/agent-sdk/overview`):
  - It still says the restriction "does not prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription".
  - The Agent SDK page says products built on it "should use API key authentication", and that third parties may not offer Claude.ai login or route requests through a user's plan credentials "unless previously approved".
  - A new section, "Can customers offer Claude Code in their products?", allows the unmodified binary with each user authenticating themselves, under the Commercial Terms, with no Claude Code or Anthropic name or logo in the product's name.
  - Enforcement can come "without prior notice".
  - Lokkit's route (unmodified binary, the CLI's own sign-in, no credential handling) is the closest fit to those words, but it's an SDK product on a subscription login without prior approval. The user accepted that risk (Consequences).
- **Both agents now** (user, 2026-12-14), not Claude first: one interaction style for both, so the chat view never falls back to a terminal.
- This is the assistant's reading of the policy, not legal advice.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 6 and 10)
- `docs/engineering/architecture.md`
- `docs/Overview.md`
- `docs/roadmap.md`
- `docs/design/components/Chat.md`
- `docs/design/components/SessionPanel.md`
- `spike/chat/CHECKLIST.md`
- `docs/checklists/live-sessions.md` (§19.7, row 71)

Code:

- `src/app/main/codex.ts` and `codex.test.ts` (row 71: the async question card)
- `src/app/main/policy.ts`
- `src/app/main/sessions.ts`
- `src/app/main/main.ts`
- `src/app/main/api.ts` (M8a)
- `src/app/main/server.ts` (M8a)
- `src/app/preload/preload.ts`
- `src/app/renderer/SessionPanel.tsx`
- `src/app/prompts/discuss.md`
- `package.json`

## Consequences

- Good: Lokkit knows each agent's state (working, waiting for an answer, idle) and can send messages, so a Build or planner starts and continues without typing into a terminal.
- Good: questions, tool calls and replies are Lokkit's own UI, accessible and in the design system.
- Good: no native PTY module, which simplifies packaging (ADR-0020).
- Bad/risk: Anthropic can end this use without notice. The legal review due before Lokkit is distributed now covers the SDK route on a subscription login; until then this is a risk the user carries.
- Bad/risk: OpenAI's terms for apps driving Codex on a ChatGPT login aren't checked (roadmap, Deferred to verify).
- Bad/risk: Codex's app-server is marked experimental and can change between versions. `EXPECTED_VERSIONS` warns on a new version, and the driver ignores messages it doesn't know.
- Bad/risk: the SDK and the CLI version separately, with no compatibility table. Both versions are recorded with each probe run.
- Bad/risk: every user loses the CLIs' own terminal features (slash commands, their own question screens); Lokkit's chat view has to grow what's missed.

## Read when

- starting, resuming or ending an agent session
- touching sign-in, credentials, the Agent SDK or the Codex app-server client
- changing Switch to Plan or the first messages Lokkit sends
- upgrading Claude Code, Codex or the SDK
- distributing Lokkit to anyone

## Supersedes

- [ADR-0002](ADR-0002-users-sign-in-to-their-own-agents.md): the terminal-only, never-headless reading of the policy; users still sign in to their own agents, through the CLI's own login.
- [ADR-0012](ADR-0012-discuss-to-plan-by-resume-relaunch.md): Switch to Plan by relaunching Claude Code; it's now a message into the running session, for both agents.

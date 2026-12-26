---
id: ADR-0038
title: The plan limits come from each user's own CLI, in a short process with no conversation, and stay in memory
status: Active
date: 2026-12-26
readWhen: touching usage:get, Sessions.usage, readClaudeUsage, readCodexUsage, UsagePanel.tsx, how often limits are read, or raising the Agent SDK or Codex version
---

# ADR-0038: The plan limits come from each user's own CLI, in a short process with no conversation, and stay in memory

## Decision

- **Lokkit asks the user's own `claude` and `codex`.** Claude Code answers through the Agent SDK's usage method, Codex through `account/rateLimits/read` on `codex app-server`.
- **Each read is a short process of its own:** no conversation, message, model turn, tool or MCP server, in Lokkit's run folder and under the data-folder rule ([ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md)). Its process group ends with the answer, after 10 s, or when Lokkit quits.
- **Reads happen on demand:** when a signed-in agent's row first shows, then at most once a minute in a visible window, after 5 minutes, a turn's end or a passed reset time. Windows share an answer for 30 seconds.
  - *Updated 2026-12-27:* reads start when an agent connects, and go on while Conversations is hidden, because `UsageProvider` now owns them for the whole window; showing Conversations again reads nothing. The agent picker shows the same numbers and never reads. Every limit on reading above stays.
- **Answers stay in memory.** Nothing is saved, and a sign-in drops that agent's answer.
- **Only the limits leave the drivers:** the percentage left, Lokkit's label with the provider's model name, and the reset time. No account, plan type, spend or credit does, and a failure is Lokkit's own sentence.
- **Only a window can ask** (`usage:get`). No MCP tool reaches it.

No invariant's wording changes: [invariants](../invariants.md) 1 (the tool list), 2 (the data folder), 6 (no credentials), 7 (no listener) and 10 (untrusted text) hold as written. Reopening a project still starts no conversation ([ADR-0036](ADR-0036-lokkit-reopens-the-last-project-and-the-page-opens-one-by-key.md)), but a read may run a CLI for a few seconds.

## Why

- **The CLI already has the sign-in and the real numbers.** Lokkit needs neither the credentials nor a rule of its own for how limits are counted.
- **A process of its own** works before any conversation runs, and a failed read can't disturb one.
- **In memory:** the numbers are out of date within minutes, and a saved one could belong to another account.
- Alternatives considered:
  - Calling the providers' usage endpoints: it needs the user's tokens, which Lokkit never reads (invariant 6).
  - Reading them from live sessions: there is nothing to show until one runs, which is when the user is choosing an agent.
  - Estimating from tokens: it isn't the real limit, and use outside Lokkit would be missing.

## Affects

Docs:

- `docs/design/components/UsagePanel.md`, `docs/design/components/AgentPicker.md`, `docs/design/README.md`
- `docs/engineering/architecture.md` (Sessions 7; The window), `conventions.md` (layout, tests), `traps.md` ("Codex's app-server answers nothing before `initialize`", "Both providers report the share used, not what is left", "Claude Code's usage call is experimental")
- `docs/checklists/live-sessions.md` (§32; OP2 in §29)

Code:

- `src/app/main/policy.ts`: `UsageLimit`, `UsageResult`, `USAGE_LIMITS`, `claudeUsageOptions`, `codexUsageLaunch`, `usageLimit`, `usageLimits`, `WINDOW_METHODS`
- `src/app/main/claude.ts`: `readClaudeUsage`, `claudeLimits`; `src/app/main/codex.ts`: `readUsage`, `readCodexUsage`, `codexLimits`
- `src/app/main/sessions.ts`: `usage`; `api.ts`: `usage:get`; `src/app/preload/preload.ts`: `getUsage`
- `src/app/renderer/UsagePanel.tsx`: `UsageProvider` (the reads and the clock), `useUsage`, `usageDue`, `usageReads`; `AgentPicker.tsx` (`pickNotes`, which only shows them); `App.tsx` (the provider, `turns`); `app.css`

Evidence:

- `policy.test.ts`, `claude.test.ts`, `codex.test.ts`, `sessions.test.ts`, `api.test.ts` and `UsagePanel.test.ts`, all with fake agents.
- Live reads of both agents on 2026-12-26 (Claude Code 2.1.357 through SDK 0.3.346, Codex 0.179.0), without the sandbox wrapper: about 1 to 2 s each, and no process left.
- `test/ui/composer/usage.js`: 21 of 21 checks passed in WebKit on 2026-12-26. Chromium didn't start in the Build. *Updated 2026-12-27:* 28 of 28 in Chromium, the reads while Conversations is hidden included; `picker.js` checks that opening the picker reads nothing.
- Not yet seen in the app: §32 of the live-session checklist hasn't been run.

## Consequences

- Good: the numbers are the providers' own, include use outside Lokkit, and show before any conversation starts.
- Good: an agent added later needs one reader that gives the same `UsageResult`.
- Bad/risk: **Claude Code's usage method is experimental** and may change in any SDK or CLI update. It is called in one place, the SDK is pinned, and a change shows as "Couldn't read limits" ([traps](../traps.md)).
- Bad/risk: a read starts a `claude` or `codex` process at launch and about every 5 minutes while a window is visible.
- Bad/risk: numbers can be up to 5 minutes old, or older after a failed read, which says their age.

## Read when

- touching how the plan limits are read, shared, shown or timed, or raising either agent's version

## Supersedes

- None. Extends [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md) (each driver file gets a second, conversation-free use).

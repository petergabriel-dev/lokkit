---
id: ADR-0001
title: Lokkit is an Electron app that runs the unmodified Claude Code and Codex
status: Active
date: 2026-12-09
readWhen: choosing app structure, dependencies or borrowed code; adding support for another agent
---

# ADR-0001: Lokkit is an Electron app that runs the unmodified Claude Code and Codex

## Decision

- Lokkit is a desktop app built with Electron. It opens projects and runs the real, unmodified Claude Code and Codex CLIs in terminal panels, with discuss → plan → build built around them.
- Lokkit is not an agent harness. It doesn't modify the agents or sit in their tool-call path.
- Lokkit has no dependency on Pi.
- Lokkit is a new codebase. It may reuse T3 Code's MIT-licensed code with attribution and its licence notice, but never T3 Code's name or marks (T3 Code's `TRADEMARK.md`).
- v1 supports Claude Code and Codex. Other agents come later.


**Amended for M7 (2026-12-14; [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md), [ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md)):**

- Lokkit still runs the real, unmodified Claude Code and Codex, the user's own installs, but drives them as programs, not terminals: Claude Code through the Agent SDK (`pathToClaudeCodeExecutable` names the user's `claude`) and Codex through `codex app-server`. Each session shows in Lokkit's own chat view; there are no terminal panels.
- "Not in the tool-call path" still holds for limits: Lokkit approves nothing per call. Claude Code runs in `bypassPermissions` and Codex with approval `never`; Lokkit sees each tool call only as a chat event to show, and answers the agents' questions only with the user's own words.
- The one limit is Lokkit's data-folder rule, a Seatbelt profile wrapped round each agent process at start ([ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md)).

## Why

- The user wants their own T3 Code-style app, separate from Pi, that keeps the discuss → plan → build workflow (`docs/Overview.md`, Purpose).
- Building new and borrowing selectively was chosen over the alternatives (`docs/interview-own-t3-code.md`, Working decisions):
  - Forking T3 Code was rejected: a 1.5 GB monorepo releasing several times a day, with mobile apps, many unneeded integrations, a Full-access default and a network server.
  - Building on top of T3 Code was rejected: its maintainers report limited review capacity and require approved discussions for new features.
- Running the real CLIs keeps every user on their own sign-in ([ADR-0002](ADR-0002-users-sign-in-to-their-own-agents.md)) and lets Lokkit set limits at launch ([ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)).
- Electron over Tauri was the user's call (Brain: research/desktop-app-shell-tauri-vs-electron.md).

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/invariants.md`
- `docs/Overview.md`

Code:
- `src/app/main/claude.ts`, `src/app/main/codex.ts`, `src/app/main/auth.ts` (M7)
- `src/app/renderer/chat.ts`, `src/app/renderer/Chat.tsx` (M7)

## Consequences

- Good: Lokkit inherits each CLI's own features, updates and sign-in instead of reimplementing them.
- Good: people without Pi can use it.
- Bad/risk: v1 has no Lokkit chat view. Users work in each CLI's own terminal interface. *M7 (2026-12-14):* no longer true; Lokkit has its own chat view, and each CLI's terminal interface isn't used.
- Bad/risk: Electron's idle memory hasn't been measured. Recording it is part of the switchover bar.
- Bad/risk: reaching T3 Code-level polish takes longer than forking would.

## Read when

- choosing the app's structure, a dependency or a library
- reusing code from T3 Code
- adding support for another agent

## Supersedes

- No ADR. Replaces the pre-repo 2026-12-08 design, in which Lokkit didn't launch or drive agents (`docs/Overview.md`, Earlier conclusions).

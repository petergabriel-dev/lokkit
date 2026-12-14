---
id: ADR-0022
title: Agents have full access except Lokkit's app data folder
status: Active
date: 2026-12-14
readWhen: changing what an agent can write or how its process is started; changing the sandbox rule, permission modes or the agents' own sandboxes; changing where Lokkit keeps its state or socket; adding an MCP server to a session
---

# ADR-0022: Agents have full access except Lokkit's app data folder

## Decision

- **Full access, no prompts, in every mode** (user, 2026-12-14). Discuss, Plan and Build agents can write wherever the user can, and run without permission prompts, except in one folder.
- **Lokkit's app data folder is off-limits** (user, 2026-12-14). No agent can write `~/Library/Application Support/Lokkit` (Electron's `userData`): not from a shell command, a file tool, a sub-agent or a process it starts ([invariant 2](../invariants.md)).
- **The mechanism** (chosen in M7 task 3 from probes P2 and P3, `spike/chat/CHECKLIST.md`): Lokkit starts each agent process through `/usr/bin/sandbox-exec` with one rule, `(version 1)(allow default)(deny file-write* (subpath "<userData>"))`. Every process the agent starts, MCP servers included, inherits it.
  - Claude Code: started through the SDK's `spawnClaudeCodeProcess`; Claude's own sandbox off; `permissionMode: "bypassPermissions"`. Its file tools are also denied the folder by an `Edit(//<userData>/**)` rule, as a second layer (deny rules hold in `bypassPermissions`).
  - Codex: `codex app-server` started under the rule; `danger-full-access`, approval `never`. Any approval request that still arrives is declined and shown as a notice.
  - The relay's Unix socket stays at `<userData>/run/mcp.sock`: an MCP server inside the rule still connects to it (P2c, P3c).
- **Mode differences are prompts only.** Discuss and Plan are told not to change the project's files and not to commit; a Build is told to stay in its worktree and not to commit or merge. Nothing enforces either.
- **Builds keep their shape** ([ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md)): a worktree per Build, Lokkit commits each task at its done signal, and the user reviews and confirms the merge.
- **Scratch worktrees go** ([ADR-0017](ADR-0017-scratch-worktrees-for-discuss-and-plan.md)): with full access they have no job. The `scratch` tool is removed.
- **Unchanged from ADR-0003:** no hooks (`disableAllHooks`; Codex's `hooks` feature off); the user's own MCP servers stay off unless the user allowlists them in Lokkit's UI; `EXPECTED_VERSIONS` and the version warning.
- **Codex's agent-spawning tools** need no rule of their own ([ADR-0013](ADR-0013-codex-agent-tools-limited-by-sandbox.md)): a spawned agent runs inside the same process tree, under the same rule.

## Why

- The user chose full access like T3 Code's default, with Lokkit's own state protected (2026-12-14), and accepted that the checkout and the base branch are no longer protected.
- Lokkit's records (plans, ticks, threads, notes, Build state) are what its gates rest on: an agent that could write `state.json` or a plan file could approve its own Build. Protecting that one folder keeps Lokkit's records honest.
- One Seatbelt rule wrapped around the process covers every route the agents have, shell, file tools, sub-agents and the processes they start, with one mechanism for both agents. The agents' own sandboxes cover only some routes (Claude's sandboxes only Bash), and their prompts and permission modes would need a rule per tool.
- Probes P2a–P2d and P3a–P3d verified the rule with both agents on 2026-12-14: writes into the protected folder failed from the shell and the file tools, writes elsewhere succeeded, MCP servers reached the socket, and the network worked.
- Fallbacks were probed and not needed: Claude's own sandbox with `denyWrite` and the deny rule (P2f) also blocked both writes; a Codex permissions profile blocked the shell write (P3fa).

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1–5)
- `docs/engineering/architecture.md`
- `docs/engineering/traps.md`
- `docs/checklists/live-sessions.md`
- `docs/Overview.md`
- `spike/chat/CHECKLIST.md`
- `src/app/prompts/discuss.md`
- `src/app/prompts/plan.md`
- `src/app/prompts/build.md`

Code:

- `src/app/main/policy.ts`
- `src/app/main/sessions.ts`
- `src/app/main/scratch.ts`
- `src/mcp/tools.ts`
- `src/app/renderer/labels.ts`

## Consequences

- Good: agents can run tests, builds and linters anywhere, in every mode, without prompts or a scratch copy.
- Good: one rule, one mechanism, the same for both agents.
- Bad/risk: protecting the data folder keeps Lokkit's records honest, nothing more. An agent can change, commit to or merge the repository directly, including the base branch, and delete or rewrite a Build's worktree. The user's review covers only what Lokkit merges.
- Bad/risk: sandboxes can't nest on macOS. Tools that start their own sandbox (Chromium and Electron, `swift build`, Homebrew builds) may fail inside a session, and Lokkit itself must be started from a terminal that isn't sandboxed (traps).
- Bad/risk: only the app data folder is protected, not Lokkit's program files.
- Bad/risk: the rule relies on `sandbox-exec`, which Apple marks deprecated. The sandbox tests (`sandbox.test.ts`) and the live checklist catch a change.

## Read when

- changing what an agent can write, or how an agent process is started
- changing the sandbox rule, permission modes, or either agent's own sandbox
- changing where Lokkit keeps its state or its socket
- adding an MCP server to a session

## Supersedes

- [ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md): limits set at launch by each CLI's flags and sandbox, with read-only Discuss and Plan and a worktree-only Build.
- [ADR-0013](ADR-0013-codex-agent-tools-limited-by-sandbox.md): Codex's agent-spawning tools limited by the `lokkit_ro` profile.
- [ADR-0017](ADR-0017-scratch-worktrees-for-discuss-and-plan.md): scratch worktrees for Discuss and Plan.

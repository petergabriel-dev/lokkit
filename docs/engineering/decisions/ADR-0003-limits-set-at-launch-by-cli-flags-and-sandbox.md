---
id: ADR-0003
title: Agent limits are set at launch by each CLI's own flags and sandbox, with no hooks
status: Active
date: 2026-12-09
readWhen: launching an agent or changing its flags; changing what Discuss, Plan or Build may write; upgrading Claude Code or Codex
---

# ADR-0003: Agent limits are set at launch by each CLI's own flags and sandbox, with no hooks

## Decision

- No hooks. Lokkit installs no scripts in the user's Claude Code or Codex settings, and nothing runs per tool call.
- Lokkit starts every agent, so it sets each agent's limits at launch through that CLI's own flags and sandbox. No outer sandbox wraps the agent.
- **Discuss and Plan:** the agent works read-only in the project's main checkout. Temp folders stay writable. Any read-only command runs without allow-lists or prompts. Commands that write into the project fail.
- **Build:** the agent writes only inside its own worktree ([ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md)).
- Anything a CLI still asks permission for is answered by the user in the terminal.

**Mechanism as recorded, not yet tested** (`docs/interview-own-t3-code.md`, Proposed: enforcement through sandboxes and worktrees; flags from `claude --help` 2.1.340 and `codex --help` 0.172.0):

- Claude Code, Discuss and Plan: `--permission-mode plan`; `--tools` / `--disallowedTools` removing Edit, Write and NotebookEdit; a `--settings` sandbox with no writable paths and `allowUnsandboxedCommands: false`.
- Claude Code, Build: a session started in the worktree with `--permission-mode acceptEdits`, a `--settings` sandbox whose `allowWrite` is the worktree, and `--disallowedTools` deny rules for paths outside it as a backstop.
- Codex, Discuss and Plan: `--sandbox read-only`. Approval policy to be chosen.
- Codex, Build: a new session with `--cd <worktree> --sandbox workspace-write`, with writable roots set through `-c`.

## To verify

Milestones are in the [roadmap](../../roadmap.md).

- Claude: do sandbox settings passed with `--settings` apply in an interactive session? → M0
- Claude: do `--tools` / `--disallowedTools` remove Edit, Write and NotebookEdit? → M0
- Claude: does `allowUnsandboxedCommands: false` hold? → M0
- Codex: do `workspace-write` writable roots also confine `apply_patch`? What are the exact config key names? → M0
- `pi-extensions` hooks stay out of Lokkit's sessions while it remains installed: Claude through `--setting-sources` without `user`; Codex through a separate `CODEX_HOME`, which needs its own login. → M0

If a check fails, record the new mechanism in a superseding ADR. The invariants don't change.

## Why

- The user found that hooks "slow down and limit discussing and planning" (`docs/interview-own-t3-code.md`, Working decisions). In `pi-extensions`, Codex's shell classifier denied `$(...)`, backticks, loops, redirects and globs; Claude's gated hook asked on every other tool; and every decision started a Node process.
- Seatbelt sandboxes can't nest (`pi-extensions` trap K1), so each agent's own sandbox is configured instead of an outer one.
- When the operating system blocks writes, any read-only command can run, including pipes and scripts.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/invariants.md`
- `docs/Overview.md`

Code:

- None yet.

## Consequences

- Good: nothing sits in the tool-call path, so Discuss and Plan run without prompts for reads, and no installer touches the user's agent settings.
- Bad/risk: agents started outside Lokkit aren't enforced.
- Bad/risk: Claude's sandbox covers Bash only. Its file tools are held only by the tool list and deny rules.
- Bad/risk: Discuss and Plan agents can read anything the user can read, and commands that write caches, builds or installs, including many test runs, fail in Plan.
- Bad/risk: flag names and behaviour can change between CLI versions. Re-check them after upgrades.

## Read when

- launching an agent, changing its flags, or upgrading Claude Code or Codex
- changing what Discuss, Plan or Build may write
- adding anything that would run per tool call

## Supersedes

- No ADR. Replaces the pre-repo 2026-12-08 hook-based enforcement (`docs/Overview.md`, Earlier conclusions; `docs/software-spec.md` §5, §6.5, §6.9).

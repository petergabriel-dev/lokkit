---
id: ADR-0005
title: Lokkit commits and ticks each task after the user reviews its diff
status: Active
date: 2026-12-09
readWhen: changing the per-task review loop, commits, ticks or the task-done signal
---

# ADR-0005: Lokkit commits and ticks each task after the user reviews its diff

## Decision

- In a Build, the agent works one task at a time and signals that a task is done through a Lokkit MCP tool ([ADR-0006](ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
- Lokkit shows that task's diff. After the user accepts it, Lokkit runs `git commit` in the worktree and ticks the task with that commit.
- The agent never commits.

## To verify

- Can the agent's done-signal call block until the review finishes, given each CLI's MCP timeouts? If not, the agent needs another way to wait.
- How a waiting agent reaches the user as a notification: terminal bells or notification escape sequences, or Lokkit's own MCP calls.

## Why

- It keeps the per-task gate: nothing is committed without the user's review (v1 scope: "per-task diff, commit and tick", `docs/Overview.md`).
- Under Codex's `workspace-write` sandbox, `.git` is read-only, so commits by the agent would fail without escalation. Lokkit committing avoids that (`docs/interview-own-t3-code.md`, Proposed: enforcement through sandboxes and worktrees).
- Every tick carries a real commit, made by Lokkit.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/invariants.md`
- `docs/Overview.md`

Code:

- None yet.

## Consequences

- Good: the user's review is the only path to a commit.
- Good: agents need no git write access.
- Bad/risk: a Build pauses at every task until the user reviews it.
- Bad/risk: if MCP calls can't block that long, the review loop needs a different handshake.

## Read when

- changing the review loop, commits or ticks
- changing the tool an agent uses to signal a task is done
- adding notifications for waiting agents

## Supersedes

- No ADR. Replaces the pre-repo 2026-12-08 loop, in which the agent committed and ticked under its lease (`docs/software-spec.md` §3, Flow B).

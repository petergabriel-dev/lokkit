---
id: ADR-0005
title: Lokkit commits and ticks each task after the user reviews its diff
status: Superseded
date: 2026-12-09
readWhen: changing the per-task review loop, commits, ticks or the task-done signal
---

# ADR-0005: Lokkit commits and ticks each task after the user reviews its diff

> **Superseded on 2026-12-10 by [ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md).** A Build now runs straight through, Lokkit commits each task on the Build branch at its done signal, and the user reviews at merge. The text below is kept as the record of the earlier design.

## Decision

- In a Build, the agent works one task at a time and signals that a task is done through a Lokkit MCP tool ([ADR-0006](ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
- When it prepares the review, Lokkit first rebuilds the generated docs files, so they're part of the diff the user reviews ([ADR-0009](ADR-0009-engineering-docs-module-and-cli.md)).
- Lokkit shows that task's diff. After the user accepts it, Lokkit runs `git commit` in the worktree and ticks the task with that commit.
- Lokkit commits only if the worktree still matches what was reviewed. If anything changed after the review was prepared, it prepares the review again instead of committing.
- **One pending done signal per Build** (user, 2026-12-09):
  - While a review is pending, a second done signal from the same agent is refused with an error.
  - A task id that isn't the tracker's current task is rejected.
  - In M0, agents sent overlapping done signals with made-up task ids (F8).
- The agent never commits. The Build prompt tells it not to stage or commit (assistant default, 2026-12-09). Its sandbox blocks the worktree's git data in any case: in M0, `git commit` failed in both CLIs (F9; CBb3, XB8).

## To verify

Milestones are in the [roadmap](../../roadmap.md).

- Can the agent's done-signal call block until the review finishes, given each CLI's MCP timeouts? **Verified in M0** (row 8): a 5-minute block returned `accepted` in both CLIs (CBb4, XB6). Claude needs `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS` ([ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). A pending call doesn't stop the agent acting on new user messages (F12), so the match check stays essential ([M0 checklist](../../../spike/m0/CHECKLIST.md)).
- One pending done signal per Build, with task ids checked against the tracker. → M4
- A review-match test: a change to the worktree after the review is prepared shows the review again, with no commit. → M4
- How a waiting agent reaches the user as a notification: terminal bells or notification escape sequences, or Lokkit's own MCP calls. → M6

## Why

- It keeps the per-task gate: nothing is committed without the user's review (v1 scope: "per-task diff, commit and tick", `docs/Overview.md`).
- Under Codex's `workspace-write` sandbox, `.git` is read-only, so commits by the agent would fail without escalation. Lokkit committing avoids that (`docs/interview-own-t3-code.md`, Proposed: enforcement through sandboxes and worktrees).
- Every tick carries a real commit, made by Lokkit.
- The agent can't be guaranteed to stay paused during the review: the user can interrupt it in the terminal, and Claude can make several tool calls in one turn. The match check keeps every commit equal to the reviewed diff without relying on the pause (`docs/interview-engineering-docs.md`, Verification 2 and W8). M0 confirmed it: Codex ran commands and applied patches while `task_done` calls were pending (F12).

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
- Good: every commit equals the diff the user reviewed, including the generated docs files.
- Bad/risk: a Build pauses at every task until the user reviews it.
- Bad/risk: Claude's block relies on an undocumented setting ([ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). Without it, the call moves to the background after 120 s and still returns its result, but the agent is told it can keep working (F7). The backup is a long-poll done signal.
- Bad/risk: an agent that keeps editing during the review forces another review.

## Read when

- changing the review loop, commits or ticks
- changing the tool an agent uses to signal a task is done
- adding notifications for waiting agents

## Supersedes

- No ADR. Replaces the pre-repo 2026-12-08 loop, in which the agent committed and ticked under its lease (`docs/software-spec.md` §3, Flow B).

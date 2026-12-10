---
id: ADR-0016
title: A Build runs straight through, Lokkit commits each task on the Build branch, and the user reviews at merge
status: Active
date: 2026-12-10
readWhen: changing the Build loop, the done signal, commits, ticks, the merge review, Request changes, or how a stopped Build reaches the user
---

# ADR-0016: A Build runs straight through, Lokkit commits each task on the Build branch, and the user reviews at merge

## Decision

All points are the user's decisions of 2026-12-10 (the M4 discussion and the M4a plan), except where marked as an assistant default; the user accepted those defaults with the plan.

- **Straight through.** A Build agent works through the plan's tasks in order without stopping for the user between tasks. It stops only for a blocker it can't resolve, a real question, or a blocker that needs the plan changed.
- **Lokkit commits at each done signal.**
  - When the agent signals a task done through a Lokkit MCP tool ([ADR-0006](ADR-0006-plans-tracker-and-mcp-plan-tools.md)), Lokkit rebuilds the generated docs files ([ADR-0009](ADR-0009-engineering-docs-module-and-cli.md)), commits everything in the worktree as that task on the Build branch, and ticks the task with that commit.
  - The signal returns once the commit is made. It doesn't wait for the user.
  - The agent never commits. Its sandbox blocks the worktree's git data in any case (M0: F9; CBb3, XB8).
- **Nothing reaches the base branch before the user's review and merge** ([invariant 4](../invariants.md), [ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md)).
- **Review at merge.**
  - The review replaces the Build's terminal in the centre column, with a way back to the terminal. It shows the branch task by task: each commit's files and plain-text diff.
  - The user either merges or requests changes with a short note. The note goes back to the agent, which makes a follow-up commit through a second done signal.
  - Lokkit merges only if the branch is still at the commit the review showed.
- **Task ids are checked against the tracker.** A done signal for any task but the tracker's next one is refused, and a repeated signal for a ticked task returns its commit. Done signals for one Build are handled one at a time. In M0, agents sent overlapping done signals with made-up task ids (F8).
- **"Needs you".** When the agent stops, it calls a Lokkit tool with its reason. The Build's row and header show "Needs you: <reason>" until the user replies in the terminal or the next task is committed.
- **First message.** On Approve, Resume and Request changes, Lokkit starts the CLI interactively with one fixed first message, so the Build starts without the user typing ([ADR-0002](ADR-0002-users-sign-in-to-their-own-agents.md)). The message is fixed Lokkit text; the plan and the change note reach the agent through Lokkit's tools.
- **One writer.** A worktree's writer is one agent session, and agents that session starts act as part of it ([invariant 5](../invariants.md), roadmap row 35). The Build prompt tells them to work on separate files.
- **Closing a Build session** ends every process tagged with it, daemons included (row 39).
- **Stop is a pause.** Stop Build, closing the thread and quitting keep the worktree, the branch, the commits and the approval. Discard is a separate, confirmed action ([invariant 10](../invariants.md)).
- **Commits are unsigned and skip hooks** (assistant default). Lokkit's git runs no hooks, on the Build branch or at merge, and doesn't sign.
- **A plan that needs a change** has no in-place path yet: the agent flags it and stops. The plan-change flow is M4b.

## To verify

Milestones are in the [roadmap](../../roadmap.md).

- Row 17, in its new form: a merge is refused when the Build branch has moved since the review was shown. → M4a
- Row 31: task ids checked against the tracker; overlapping done signals give one commit each, in order. → M4a
- Row 35: sub-agents write in the same worktree without overwriting each other. → M4a
- Row 39: a daemon a Build session started ends when the session closes. → M4a
- Row 46 is dropped: the done signal no longer waits on the user, so the MCP timeout variables aren't needed.
- The first message starts a turn in both CLIs, on start and on resume. → M4a
- How a stopped Build reaches the user as a notification. → M6

## Why

- The user, 2026-12-10: "I don't want to keep the current behavior where it does each task one by one and has to ask me to proceed. The build should now be straight away, but it should only stop when it runs in to major blockers or needs actual clarifications, or if there's a blocker and it requires a modification to the plan".
- The worktree and the user-owned merge already keep unreviewed work out of the base branch ([ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md)), so a second gate at every task only added waiting.
- A commit per task keeps the review readable task by task, and every tick still carries a real commit made by Lokkit ([ADR-0006](ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
- A done signal that returns at once needs no long MCP timeouts. [ADR-0005](ADR-0005-lokkit-commits-after-per-task-review.md) relied on an undocumented Claude Code setting to keep the call open (F7).
- A pending call never paused the agent reliably (M0, F12), so the old design needed a match check at every task. The same check now runs once, at merge.
- Hooks are off because an agent can write hook files inside its worktree, and Lokkit's git runs outside the agent's sandbox. Signing is off so a commit never waits on a passphrase prompt.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1, 4, 5 and 10)
- `docs/engineering/architecture.md`
- `docs/roadmap.md`
- `docs/Overview.md`

Code:

- None yet. The M4a plan adds `src/app/main/builds.ts`, `src/app/main/git.ts` and `src/app/prompts/build.md`.

## Consequences

- Good: a Build doesn't wait for the user between tasks.
- Good: the user reviews once, with the whole branch in view, task by task.
- Good: agents still need no git write access, and nothing reaches the base branch unreviewed.
- Good: no dependence on an undocumented Claude Code timeout setting.
- Bad/risk: commits on the Build branch aren't reviewed one by one. A wrong turn in an early task is found at the merge review, after later tasks were built on it.
- Bad/risk: Lokkit commits whatever is in the worktree at a done signal, stray files included. The merge review shows them.
- Bad/risk: the user's commit hooks and commit signing don't apply to Lokkit's commits.
- Bad/risk: until notifications (M6), a stopped Build is seen only in Lokkit's window.
- Bad/risk: until M4b, a plan change mid-Build means discarding the Build and approving a revised plan.

## Read when

- changing the Build loop or what stops it
- changing the done signals, commits or ticks
- changing the merge review or Request changes
- adding notifications for a stopped Build

## Supersedes

- [ADR-0005](ADR-0005-lokkit-commits-after-per-task-review.md): the per-task review, in which a Build paused at every task until the user accepted its diff.

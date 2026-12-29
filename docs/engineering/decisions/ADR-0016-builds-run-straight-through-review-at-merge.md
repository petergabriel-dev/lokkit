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
- **First message.** On Approve, Resume and Request changes (and since M4b on Approve revision and Dismiss proposal, [ADR-0018](ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)), Lokkit starts the CLI interactively with one fixed first message, so the Build starts without the user typing ([ADR-0002](ADR-0002-users-sign-in-to-their-own-agents.md)). The message is fixed Lokkit text; the plan and the change note reach the agent through Lokkit's tools.
- **One writer.** A worktree's writer is one agent session, and agents that session starts act as part of it ([invariant 5](../invariants.md), roadmap row 35). The Build prompt tells them to work on separate files.
- **Closing a Build session** ends every process tagged with it, daemons included (row 39).
- **Stop is a pause.** Stop Build, closing the thread and quitting keep the worktree, the branch, the commits and the approval. Discard is a separate, confirmed action ([invariant 10](../invariants.md)).
- **Commits are unsigned and skip hooks** (assistant default). Lokkit's git runs no hooks, on the Build branch or at merge, and doesn't sign.
- **Agent settings files are never committed** (user, 2026-12-10, after finding BF2 of the [live-session checklist](../../checklists/live-sessions.md), §10.1). Lokkit leaves `.claude/settings.json`, `.claude/settings.local.json` and `.codex` out of every Build commit. The review lists the ones that changed; they don't block a merge and go when the worktree does ([ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)).
- **A plan that needs a change** has no in-place path yet: the agent flags it and stops. The plan-change flow is M4b.

**Amended for M4b (user, 2026-12-11; [ADR-0018](ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)):**

- A plan that needs a change no longer means discarding the Build. The Build agent proposes the change with `propose_plan_change`, and Lokkit hands it to the planner, which saves a revision. The user approves it once, and the Build continues on the revised plan with its finished tasks and their commits kept. This replaces the point above.
- While a plan change waits, done signals are refused and the Build isn't ready to merge.
- A merge whose only conflict is the decisions index is resolved by rebuilding it, and duplicate ADR numbers show as a warning ([ADR-0009](ADR-0009-engineering-docs-module-and-cli.md), roadmap row 56).
- *Verified (2026-12-12; [live-session checklist](../../checklists/live-sessions.md) §11.2):* a plan change in both directions (PC2–PC5), except that Dismiss leaves the Build waiting (PC6, MF6, roadmap row 61); the index merge and the warning (M1, M2). Refusing done signals while a change waits is unit-tested only.

## To verify

Milestones are in the [roadmap](../../roadmap.md).

M4a's verdicts (2026-12-11) cite steps of the [live-session checklist](../../checklists/live-sessions.md), §10.1 and §10.2, run with Claude Code 2.1.341 and 2.1.345 and Codex 0.175.0.

- Row 17, in its new form: a merge is refused when the Build branch has moved since the review was shown. → M4a. **Verified in part:** a worktree with uncommitted changes was refused live (R1), as were a dirty main checkout (R4) and a conflict (R7). The branch moving after the review is covered by a unit test only ("invariant 4: a commit added after the review is refused" in `src/app/main/builds.test.ts`); no live step moved it.
- Row 31: task ids checked against the tracker; overlapping done signals give one commit each, in order. → M4a. **Verified for Claude Code:** a made-up id was refused with the current task named, and nothing was committed (A2). **Inconclusive for Codex:** its Build agent made no such call (A5; EF2). Both CLIs ran three tasks straight through, one commit each (A3, A4, S1). Overlapping signals are covered by a unit test only ("invariant 5: two overlapping signals give one commit each, in order").
- Row 35: sub-agents write in the same worktree without overwriting each other. → M4a. **Verified** for both CLIs: two sub-agents each wrote their own file, in one follow-up commit (R2, R5).
- Row 39: a daemon a Build session started ends when the session closes. → M4a. **Verified for Claude Code**, with a known escape: a detached `node` process was ended, and a detached Apple program survived (L2, S2a; EF3; [traps](../traps.md)). **Not run for Codex:** its Build agent declined to start one (EF2). Quitting left no process (S3).
- Row 46 is dropped: the done signal no longer waits on the user, so the MCP timeout variables aren't needed.
- The first message starts a turn in both CLIs, on start and on resume. → M4a. **Verified** (row 48; §10.1 B1; §10.2 A1, A4, S1, S2a, S3).
- "Needs you" shows and clears on the user's reply. **Verified for Claude Code** (A2, A3). **Not seen for Codex** (A5; EF2).
- Stop Build, closing the thread and quitting each pause a Build, and Resume continues the same conversation. **Verified:** Stop and Resume for Codex (S1), close and Resume for Claude Code (S2a), quit and Resume for Codex (S3).
- Review, Request changes, merge and discard. **Verified:** R1–R7 and D1.
- How a stopped Build reaches the user as a notification. → M6
- Added by M4a's findings, settled in M4b (2026-12-12, §11.2): "Needs you" for Codex **Verified**: it called `needs_user` on its own, and the answer reached it (row 52; Q1). A detached process a Codex Build started ended on Stop Build (row 39 for Codex; Q1). A made-up task id's refusal for Codex is unit-tested only. A Build's state shows whole at 1200 px and wider, and is cut in the live header at 900×600 (row 51; V1, MF11). The Plans pane shows the real Build state (row 54; V1).

**Amended for M8b (2026-12-15; [ADR-0024](ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md), [ADR-0025](ADR-0025-code-mode-edits-the-users-checkout-without-a-build.md)):**

- **A Build's model and effort are chosen at approval,** beside Approve Build, from the agent's last reported list, or the agent's default. The server accepts only a model and effort in that list. The native confirmation names them ("Model: Agent default." when none), and the second read compares them too. The Build's record keeps them, and every launch of its session uses them. A Build session's model can't be changed afterwards.
- **Merge is refused while a Code session is live in the project,** checked before the dialog and again after it. The uncommitted-changes refusal now says a Code conversation may have made the changes.

- **Amended on 2026-12-27 by [ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md)**: a conversation approves and merges on the user's order.
- **Amended on 2026-12-29 by [ADR-0048](ADR-0048-builds-ordered-ahead-merge-one-at-a-time.md)**: a finished Build can get update commits of Lokkit's, with two parents, and Review shows each as one row.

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
- `docs/engineering/conventions.md`
- `docs/engineering/dev-workflow.md`
- `docs/engineering/traps.md`
- `docs/checklists/live-sessions.md`

Code:

- `src/app/main/builds.ts` (M4a: start, the done signals and their commits, review, merge, discard)
- `src/app/main/git.ts` (M4a: every git call)
- `src/app/main/actions.ts` (M4a: the confirmed actions)
- `src/app/main/sessions.ts` (M4a: Build sessions, pause and resume)
- `src/app/main/tools.ts` and `src/mcp/tools.ts` (M4a: `request_build`, `get_build`, `task_done`, `changes_done`, `needs_user`)
- `src/app/main/store.ts` (M4a: Build records, ticks and follow-ups)
- `src/app/main/policy.ts` (M4a: the Build launch, the first messages, the confirmation texts)
- `src/app/main/main.ts` (M4a: the Build IPC handlers and the native confirmation)
- `src/app/prompts/build.md`
- `src/app/renderer/BuildReview.tsx`, `src/app/renderer/SessionPanel.tsx`, `src/app/renderer/PlansPane.tsx`, `src/app/renderer/ThreadList.tsx` and `src/app/renderer/App.tsx`

## Consequences

- Good: a Build doesn't wait for the user between tasks.
- Good: the user reviews once, with the whole branch in view, task by task.
- Good: agents still need no git write access, and nothing reaches the base branch unreviewed.
- Good: no dependence on an undocumented Claude Code timeout setting.
- Bad/risk: commits on the Build branch aren't reviewed one by one. A wrong turn in an early task is found at the merge review, after later tasks were built on it.
- Bad/risk: Lokkit commits whatever is in the worktree at a done signal, stray files included. The merge review shows them.
- Bad/risk: the user's commit hooks and commit signing don't apply to Lokkit's commits.
- Bad/risk: until notifications (M6), a stopped Build is seen only in Lokkit's window.
- Bad/risk: until M4b, a plan change mid-Build means discarding the Build and approving a revised plan. *M4b (2026-12-12):* no longer; see the amendment.
- Bad/risk (M4a, 2026-12-11; a known limit the user accepted): two Builds that each add an ADR both change the ADR index, so the second one's merge conflicts and is refused. Its design is M4b's (roadmap row 56). *M4b (2026-12-12):* resolved by rebuilding the index; the two records keep the same number until the user renumbers one.
- Bad/risk (M4a, 2026-12-11): at narrow widths a Build's state is cut off in its row and headers, and the Plans pane says "Building" for a Build that is ready or paused (EF1, EF4; roadmap rows 51 and 54). *M4b (2026-12-12):* fixed, except the live header at 900×600 (MF11).

## Read when

- changing the Build loop or what stops it
- changing the done signals, commits or ticks
- changing the merge review or Request changes
- adding notifications for a stopped Build

## Supersedes

- [ADR-0005](ADR-0005-lokkit-commits-after-per-task-review.md): the per-task review, in which a Build paused at every task until the user accepted its diff.

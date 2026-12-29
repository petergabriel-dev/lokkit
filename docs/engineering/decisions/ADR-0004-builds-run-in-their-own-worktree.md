---
id: ADR-0004
title: Each approved Build runs a fresh agent session in its own worktree until the plan is done
status: Active
date: 2026-12-09
readWhen: changing Build approval, worktrees, branches, merging or parallel Builds
---

# ADR-0004: Each approved Build runs a fresh agent session in its own worktree until the plan is done

## Decision

- A Build starts only when the user approves it in Lokkit.
- On approval, Lokkit creates a git worktree and branch for the plan, outside the main checkout, and starts a fresh agent session there with the saved plan.
- Approval is app state. It lasts until the plan's tasks are done or the user stops it. There is no timer and there are no lease files.
- One writer per worktree. Several Builds can run at once, each in its own worktree.
- At the end of the plan, the user reviews the branch and merges it from Lokkit. Conflicts surface at merge.

**Amended for M4a (user, 2026-12-10; the points marked "assistant default" were accepted with the M4a plan):**

- **Where worktrees live:** `~/.lokkit/worktrees/<project key>/<build id>`, with `<project key>` the key of the project's state folder ([ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md)). The path has no spaces, sits outside the project and outside temp folders, and has the shape M0 verified.
- **Branch:** `lokkit/<build id>` (assistant default), created from the main checkout's HEAD at approval. The branch the main checkout is on at that moment is the Build's base branch. A detached HEAD refuses the Build. Uncommitted changes in the main checkout aren't in the Build, and the confirmation says so.
- **Which CLI:** the planner thread's CLI by default. The user can name the other in the conversation, and the agent passes it when it requests the Build ([ADR-0006](ADR-0006-plans-tracker-and-mcp-plan-tools.md)). The approval confirmation shows the CLI.
- **Setup command** (roadmap row 23, brought forward from M6):
  - one command per project, set in Lokkit's UI and confirmed in the main process, stored only in Lokkit's app data, never in the repository, so no agent can change it;
  - run after each Build worktree is created, in the worktree and outside any sandbox, with `LOKKIT_PROJECT` (the main checkout) and `LOKKIT_WORKTREE` set; an empty command runs nothing;
  - a command that fails, or runs past 10 minutes, doesn't stop the Build: the Build shows a warning and the end of the command's output (assistant default).
- **Pause and resume:** Stop Build, closing the Build's thread and quitting all pause it. The worktree, branch, commits and approval stay, and Resume continues the same conversation in the worktree. If that conversation can't be resumed, a fresh one starts in the same worktree and reads the tracker from Lokkit (assistant default).
- **Discard** is a separate action, confirmed in the main process. It removes the worktree and the branch, and the plan becomes a draft again.
- **Merge:**
  - Lokkit fast-forwards the base branch when it hasn't moved. Otherwise the confirmation says so, and Lokkit makes a merge commit.
  - A merge that would conflict is refused before anything changes, with the conflicting files listed.
  - A merge is also refused when the main checkout isn't on the base branch or has uncommitted tracked changes (assistant default), when the worktree has uncommitted changes, or when the Build branch has moved since the review was shown ([ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md)).
  - After a merge, Lokkit rebuilds the generated docs files ([ADR-0009](ADR-0009-engineering-docs-module-and-cli.md)) and removes the worktree and the branch.
- **One Build per plan at a time.** Approving sets the plan to active; merging sets it to completed.

**Verified in M4a (2026-12-11;** [live-session checklist](../../checklists/live-sessions.md), §10.2, run with Claude Code 2.1.345 and Codex 0.175.0**):**

- The worktree's place and the branch name, and two Builds side by side in their own worktrees (A1, A4).
- Which CLI: a planner's request without a name, with the other CLI's name, and with its own (Q1–Q4); the confirmation showed the CLI (A1, A4, Q4).
- The setup command: saved only after its confirmation (U1, U2); it ran with `LOKKIT_PROJECT` (A1); a failing one warned and didn't stop the Build (Q4, R7). The fixture stayed clean, so the command is only in app data (After). Roadmap row 23.
- Pause and resume: Stop Build, closing the thread and quitting (S1, S2a, S3).
- Discard, after its confirmation: the worktree and branch were gone and the plan was a draft again (D1).
- Merge: a fast-forward (R3); a merge commit after the base moved (R6); a conflict refused with its file (R7); a dirty main checkout refused (R4); a worktree with uncommitted changes refused (R1). After each merge the worktree and branch were gone.
- Not run live: a main checkout on another branch, a detached HEAD, a setup command that runs past its time limit, and the docs rebuild after a merge (the fixture has no docs manifest). Unit tests in `src/app/main/builds.test.ts` cover them.

**Amended on 2026-12-30 by [ADR-0050](ADR-0050-a-large-feature-has-its-own-branch.md):** a Build that is a piece of a large feature starts from that feature's branch and merges into it. The feature has a worktree of its own beside the Builds', and a merged piece can be open again to fix something.

**Amended for M4b (2026-12-11; [ADR-0017](ADR-0017-scratch-worktrees-for-discuss-and-plan.md); assistant defaults accepted with the M4b plan):**

- The per-project setup command also runs for the scratch worktrees of Discuss and Plan sessions. It runs in a staging folder no agent can write, before the worktree is moved to where the session can write, with the same 10-minute limit. `LOKKIT_WORKTREE` names the staging folder.
- Scratch worktrees sit beside Build worktrees under `~/.lokkit/worktrees/<project key>/`, as `s-<thread id>`, detached and with no branch. Lokkit's cleanup of leftover scratch worktrees never removes a Build's.

**Amended for M6 (2026-12-12; the cap decision in the roadmap's M6 section; M6 plan, tasks 6 and 7):**

- **At most 3 open Builds per project** (`MAX_OPEN_BUILDS` in `policy.ts`), so at most 3 Build sessions per project. An open Build is one whose status is "active": building, paused, needs you, plan change or ready to review. One whose folder was deleted by hand counts until it's discarded. Merged and discarded Builds don't count, so merging or discarding one lifts the cap at once. There's no queue.
- **Checked twice:** `#preflight` refuses a 4th with "3 Builds of this project are open. Merge or discard one, then start this Build.", and `start` checks again right before `git worktree add`, counting starts already past that check, with no wait between the check and the count. So two Approve Builds at 2 open give one Build. A refused start leaves the plan a draft and makes no worktree, branch or record. The count is one pass over the saved Builds, with no git call (`buildCap`).
- **The window doesn't count:** `projectState` in `main.ts` sends `buildCap` with the reason, and the Plans pane disables Approve Build and shows the reason as text under the actions.
- An agent's `request_build` isn't capped; it only asks.

- **Amended on 2026-12-29 by [ADR-0048](ADR-0048-builds-ordered-ahead-merge-one-at-a-time.md):** Lokkit merges the base branch into a finished Build's worktree before a merge ordered ahead, and the setup command runs there again when that changed files.

## Why

- The one-writer-per-project rule existed because every agent shared one checkout. Separate worktrees remove that risk. The user: "Yes, I agree with the one per worktree" (`docs/interview-own-t3-code.md`, Working decisions).
- The worktree, the per-task review ([ADR-0005](ADR-0005-lokkit-commits-after-per-task-review.md)) and the user-owned merge already contain the risk the 4-hour lease limited, so the timer was dropped (same source).
  - *M4a (2026-12-10):* the per-task review was replaced by the review at merge ([ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md)). The worktree and the user-owned merge still contain that risk.
- With no lease files there's nothing for an agent to forge or restore, so the 2026-12-08 lease-integrity question no longer applies.
- A fresh session in the worktree is how the unmodified CLI gets its Build limits ([ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). Continuing the planning conversation across directories with `--resume` is unverified and not needed.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/invariants.md`
- `docs/Overview.md`
- `docs/engineering/dev-workflow.md`
- `docs/checklists/live-sessions.md`

Code:

- `src/app/main/builds.ts` (M4a: worktree, branch, setup command, merge, discard)
- `src/app/main/git.ts` (M4a)
- `src/app/main/actions.ts` (M4a: approve, merge and discard behind confirmations)
- `src/app/main/policy.ts` (M4a: `worktreesRoot`, `checkWorktree`)
- `src/app/main/store.ts` (M4a: Build records and the setup command)
- `src/app/renderer/Settings.tsx` (the setup command, since [ADR-0043](ADR-0043-settings-is-one-page-reached-by-the-projects-key.md))

## Consequences

- Good: several plans can build in parallel.
- Good: Build writes never touch the main checkout until the user merges.
- Bad/risk: a new worktree lacks dependencies and untracked files such as `.env`.
  - *M4a (2026-12-10):* the setup command is the way to install or copy them.
- Bad/risk (M4a, 2026-12-10): the setup command runs outside any sandbox, as the user. It's the user's own command, kept where agents can't write.
- Bad/risk (M4a, 2026-12-10): from `~/.lokkit/worktrees`, relative paths to folders beside the project (`../other-repo`) don't resolve.
- Bad/risk: the Build session gets the saved plan, not the planning conversation.
- Bad/risk: parallel Builds can conflict at merge.

**Deferred** (provisional, no ADR yet): a cap of 3 parallel Builds per project. *M4a (2026-12-10):* the per-project setup command is no longer deferred; see the amendment above. *M6 (2026-12-12):* the cap is no longer deferred either; see the M6 amendment.

## Read when

- changing how Builds are approved, started or stopped
- touching worktree, branch or merge handling
- changing how many Builds may run at once

## Supersedes

- No ADR. Replaces the pre-repo 2026-12-08 design: a 4-hour Build lease and one writer per project (`docs/Overview.md`, Earlier conclusions).

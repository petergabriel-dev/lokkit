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

## Why

- The one-writer-per-project rule existed because every agent shared one checkout. Separate worktrees remove that risk. The user: "Yes, I agree with the one per worktree" (`docs/interview-own-t3-code.md`, Working decisions).
- The worktree, the per-task review ([ADR-0005](ADR-0005-lokkit-commits-after-per-task-review.md)) and the user-owned merge already contain the risk the 4-hour lease limited, so the timer was dropped (same source).
- With no lease files there's nothing for an agent to forge or restore, so the 2026-12-08 lease-integrity question no longer applies.
- A fresh session in the worktree is how the unmodified CLI gets its Build limits ([ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). Continuing the planning conversation across directories with `--resume` is unverified and not needed.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/invariants.md`
- `docs/Overview.md`

Code:

- None yet.

## Consequences

- Good: several plans can build in parallel.
- Good: Build writes never touch the main checkout until the user merges.
- Bad/risk: a new worktree lacks dependencies and untracked files such as `.env`.
- Bad/risk: the Build session gets the saved plan, not the planning conversation.
- Bad/risk: parallel Builds can conflict at merge.

**Deferred** (provisional, no ADR yet): a cap of 3 parallel Builds per project; an optional per-project setup command run when a Build worktree is created, for example to install dependencies or copy `.env`.

## Read when

- changing how Builds are approved, started or stopped
- touching worktree, branch or merge handling
- changing how many Builds may run at once

## Supersedes

- No ADR. Replaces the pre-repo 2026-12-08 design: a 4-hour Build lease and one writer per project (`docs/Overview.md`, Earlier conclusions).

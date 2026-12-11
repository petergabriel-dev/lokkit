---
id: ADR-0009
title: Lokkit maintains the engineering docs through one module shared by the app and a docs-only CLI
status: Active
date: 2026-12-09
readWhen: changing docs init, check or update; the ADR index or pointer blocks; the lokkit docs CLI; or docs instructions in mode prompts
---

# ADR-0009: Lokkit maintains the engineering docs through one module shared by the app and a docs-only CLI

## Decision

- **The docs loop is part of the core workflow.** Discuss and Plan read `docs/engineering/`, Plan schedules docs tasks with the tags in [ADR-0007](ADR-0007-workflow-content-and-skills.md), and Build writes the docs back.
- **One docs module** serves both the app's main process and the CLI.
- **Rebuilding generated files:**
  - Lokkit rebuilds the ADR index and the `AGENTS.md`/`CLAUDE.md` pointer blocks when it prepares each task's review, so they're part of the diff the user reviews. What Lokkit then commits is set by [ADR-0005](ADR-0005-lokkit-commits-after-per-task-review.md).
  - It rebuilds them again after merges.
  - A merge that conflicts only in generated files is resolved by rebuilding them. When other files also conflict, the user resolves those, then Lokkit rebuilds.
  - *Amended (M4a, 2026-12-10):* there's no per-task review any more ([ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md)). Lokkit rebuilds the generated files when it commits each task at the agent's done signal, so they're in that task's commit and in the branch the user reviews at merge. After a merge it rebuilds them in the main checkout and, if anything changed, commits only those generated files on the base branch (assistant default, accepted with the M4a plan). In M4a every conflicting merge is refused; resolving generated-file conflicts by rebuilding stays in M6. *2026-12-11:* the user accepted this as a known limit and moved its design to M4b (roadmap row 56). The rebuild at each commit and after a merge is covered by unit tests only ("generated docs files are in the task's commit" and "the post-merge docs commit touches only generated files" in `src/app/main/builds.test.ts`): the live check's fixture has no docs manifest, so nothing was rebuilt there.
- **Check:**
  - It runs at each task's review and on demand, shows warnings in the review panel, and never blocks a commit.
  - *Amended (M4a, 2026-12-10):* it runs when the merge review is opened, on the Build's worktree, and its findings show in the review. It never blocks a commit or a merge. **Verified** (2026-12-11; [live-session checklist](../../checklists/live-sessions.md), §10.2): the review showed the check's one error (R1), and the Build merged with it showing (R3).
  - **It never writes** (user, 2026-12-09). Every write, pointer-block repair included, goes through update.
  - **Errors:**
    - `id`, `title`, `status` and `date` present; `status` one of Proposed, Active, Superseded or Deprecated; `id` matching `ADR-NNNN`, with four or more digits as `pi-docs` accepts ([ADR-0010](ADR-0010-pi-docs-compatible-format.md)); no duplicate IDs.
    - A stale or missing ADR index or `AGENTS.md`/`CLAUDE.md` pointer block, with a hint to run update (user, 2026-12-09).
    - A repository that isn't initialized: no `docs/engineering/`, or a missing or invalid manifest (version 1, kind `engineering-docs`, a `canonicalDocs` list). It points to init.
  - **Warnings:** a missing `readWhen`; a missing canonical doc, which also covers the pointer block's links.
  - **Not checked:** other frontmatter and the body sections.
- **Duplicate ADR IDs** are a check error, and Lokkit warns before completing a merge that would create one. The user renumbers, by hand or in a follow-up Build. There's no automatic renumbering, and the `ADR-NNNN` scheme stays.
- **Init** is offered for projects without `docs/engineering/`. It previews what it will create, never overwrites existing files, and commits only its own files after the user confirms.
- **CLI (v1)**, amended by the user on 2026-12-09:
  - `lokkit docs init [--dry-run]`: builds the same init plan as the app and applies it, creating only missing files and adding the pointer blocks. `--dry-run` lists the plan and writes nothing.
  - `lokkit docs check`: always read-only, and it exits non-zero on errors, for CI. The earlier `--check` flag is dropped.
  - `lokkit docs update`: rebuilds the ADR index and pointer blocks, writing only files whose bytes change.
  - Exit codes: 0 for no errors (warnings allowed), 1 for errors or a failed write, 2 for usage.
  - It's docs-only: there are no commands for plans, Builds, commits, ticks or merges, and it never runs git. The app's init flow adds the preview, the confirmation and the commit.
  - It ships in the npm package in M6. Until then it runs from source through the package's `bin` entry.
- **Agents** run the read-only check, using the CLI's absolute path, which Lokkit puts in each mode's prompt.
- **The MCP server** writes no project files and has no docs tool.
- **No docs-write gates.** The sandbox already covers agents, including an agent running the CLI ([invariants 2 and 3](../invariants.md), [ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). User actions aren't gated.
- **Build prompt** (assistant default, 2026-12-09): the ported prompt drops the `pi-extensions` step that asks the agent to regenerate the decision index, because Lokkit rebuilds it.
- **Later:** `lokkit doctor`, patch suggestions, design-docs tooling beyond what the v1 design rules need, and the Open Design pull. `new-adr` and `migrate` aren't in v1.

**Amended for M4b (2026-12-11, in the plan that also made [ADR-0017](ADR-0017-scratch-worktrees-for-discuss-and-plan.md) and [ADR-0018](ADR-0018-plan-changes-mid-build-through-a-planner-revision.md); assistant defaults accepted with the M4b plan, after the user asked for few clicks):**

- **Init from the app.**
  - The window offers init while `docs/engineering/manifest.json` is missing: in the Plans pane, and as File → Set Up Engineering Docs….
  - There's no separate preview dialog. The main process's native confirmation lists the files to create, the files left alone and the pointer blocks to add. Lokkit builds the init plan again after the confirmation and writes nothing if it changed.
  - Lokkit commits only the files it created, plus pointer-block files that had no uncommitted changes. One with the user's uncommitted changes is written and left for the user to commit. A project that isn't on a branch of a git repository gets the files without a commit.
  - This commit is [invariant 4](../invariants.md)'s second exception.
- **Generated-file conflicts at merge** (roadmap row 56), narrower than the rule above.
  - Lokkit resolves a merge only when the conflicted files are exactly `docs/engineering/decisions/README.md`, the one wholly generated file. It merges without committing, rebuilds the index, stages it, checks that nothing is unmerged, and commits. Any failure aborts the merge and leaves the main checkout as it was.
  - A conflict in `AGENTS.md` or `CLAUDE.md`, or in any other file, still refuses the merge.
  - ADR numbers that would exist twice after the merge, found on both branches, show as a warning in the merge confirmation, as decided above.
- *Verified (2026-12-12; [live-session checklist](../../checklists/live-sessions.md) §11.2):* setup from the Plans pane, with Cancel writing nothing, one commit `Lokkit-Docs: init` of the created files and `AGENTS.md`, and a `CLAUDE.md` with the user's changes left uncommitted (D1–D3); the File-menu item wasn't used live. Two Builds that each added ADR-0001: the second merge rebuilt the index, listed both records with no conflict markers, warned of the duplicate in the review and the confirmation, and `lokkit docs check` reported it (M1, M2).

## To verify

Milestones are in the [roadmap](../../roadmap.md).

- A live Claude Code run of the CLI under its sandbox. **Verified in M0** with a stub CLI (row 10; CDb8, CBb2). In Build, Claude needs the `Bash` rule from [ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md) to run it (F6).
- Sandbox tests in both agents: a Discuss or Plan agent's `lokkit docs update` fails to write to the project, and its read-only check runs. **Verified in M0** for both CLIs (row 10; CDb8, XD7, 2.4b XR6, §1 row 10). A Build agent's `update` writes inside its worktree (CBb2, XB5) ([M0 checklist](../../../spike/m0/CHECKLIST.md)).
- Merge tests: two worktrees adding different ADR numbers merge cleanly after the rebuild; two adding the same number trigger the check error and the merge warning. A scratch-repository test already showed that both cases conflict only in the index (`docs/interview-engineering-docs.md`, Assumption 2a: verified). → M6. *M4a (2026-12-11):* not built. Until then two Builds that each add an ADR conflict at merge and the second is refused; the design moved to M4b (roadmap row 56). *M4b (2026-12-12):* **Verified**: the same number gave the warning and the check error live (§11.2 M2), and `builds.test.ts` and `git.test.ts` cover different numbers merging after the rebuild.

## Why

- Rebuilding in Lokkit doesn't depend on the agent remembering. In `pi-extensions` the Build prompt asks the agent to regenerate the index, and its ADR-0016 records that "Hidden model extraction/tool compliance proved unreliable" (`~/Documents/Projects/pi-extensions/docs/engineering/decisions/ADR-0016-memory-engineering-docs-and-personal-memory.md`).
- Lokkit already commits every task ([ADR-0005](ADR-0005-lokkit-commits-after-per-task-review.md)), so rebuilding at review keeps the generated files inside the reviewed diff.
  - *M4a (2026-12-10):* Lokkit still commits every task ([ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md)), so rebuilding at each commit keeps the generated files inside the branch the user reviews.
- Keeping project writes out of the MCP server protects invariants 1 and 2, and keeps it to plan tools ([ADR-0006](ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
- A docs-only CLI has no route to approval or commits (invariant 1), and gives CI and agents the same check the app runs.
- A duplicate ID needs two parallel Builds that each add an ADR before either merges. Renumbering would rewrite the filename, `id`, heading and links in content the user already reviewed, and a "next number" command can't see other worktrees.
- A second gate on docs writes would duplicate the sandbox, which already sets each agent's limits at launch.
- The user chose to put the engineering docs in v1 (option (a); Brain: REVIEW.md LK-2026-12-09-02) and approved this design on 2026-12-09 (`docs/interview-engineering-docs.md`, W1–W3, W5–W7 and W9; W8 is recorded in ADR-0005).
- The M1 amendments (user, 2026-12-09, M1 discussion):
  - A check that never writes leaves update as the only command that writes. An agent in a read-only Discuss or Plan sandbox can then run a bare check without hitting a write error.
  - A stale generated file fails check, so CI catches an ADR edited without update. In Lokkit's own flow it never fires, because Lokkit rebuilds at review.
  - The interview's W2 wording (`--check` makes it read-only) is kept as history; this ADR is current.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/decisions/ADR-0005-lokkit-commits-after-per-task-review.md`
- `docs/engineering/decisions/ADR-0016-builds-run-straight-through-review-at-merge.md`
- `docs/engineering/decisions/ADR-0007-workflow-content-and-skills.md`
- `docs/Overview.md`

Code:

- `src/docs/format.ts`: the format as pure functions.
- `src/docs/docs.ts`: init, update and check on a repository.
- `src/cli/lokkit.ts`: the `lokkit docs` CLI.
- `src/app/main/builds.ts` (M4a): rebuilds the generated files before each Build commit and after a merge, and runs check for the review.
- `src/app/main/tools.ts` (M3): the `docs_check` tool.

## Consequences

- Good: the index and pointer blocks never depend on an agent remembering to rebuild them.
- Good: CI and agents get the same check the app runs.
- Good: the MCP server stays limited to plan tools.
- Bad/risk: Lokkit writes generated files in the Build worktree while the agent may still be running. ADR-0005's match check keeps those writes from reaching a commit unreviewed.
  - *M4a (2026-12-10):* the check is now at merge: Lokkit merges only the commit the review showed ([ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md)). Lokkit's docs writes into a worktree refuse a target whose folder resolves outside it, since the agent controls the worktree's contents.
- Good: M0 ran a stub of the CLI under both agents' sandboxes, in every mode.
- Bad/risk: duplicate ADR numbers are left for the user to fix.

## Read when

- changing docs init, check or update
- changing how or when the ADR index and pointer blocks are rebuilt
- changing the `lokkit docs` CLI
- changing docs instructions in a mode prompt

## Supersedes

- No ADR. Replaces the 2026-12-08 deferral of the engineering-docs generator (`docs/software-spec.md` §2 and §6.12; `docs/Overview.md`, v1 scope).

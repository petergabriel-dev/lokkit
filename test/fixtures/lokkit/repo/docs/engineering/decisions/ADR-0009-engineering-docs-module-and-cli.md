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
- **Check:**
  - It runs at each task's review and on demand, shows warnings in the review panel, and never blocks a commit.
  - **Errors:** `id`, `title`, `status` and `date` present; `status` one of Proposed, Active, Superseded or Deprecated; `id` matching `ADR-NNNN`; no duplicate IDs.
  - **Warning:** a missing `readWhen`.
  - **Not checked:** other frontmatter and the body sections.
- **Duplicate ADR IDs** are a check error, and Lokkit warns before completing a merge that would create one. The user renumbers, by hand or in a follow-up Build. There's no automatic renumbering, and the `ADR-NNNN` scheme stays.
- **Init** is offered for projects without `docs/engineering/`. It previews what it will create, never overwrites existing files, and commits only its own files after the user confirms.
- **CLI (v1):**
  - `lokkit docs init`;
  - `lokkit docs check`: read-only with `--check`, and it exits non-zero on errors, for CI;
  - `lokkit docs update`: rebuilds the ADR index and pointer blocks.
  - It's docs-only: there are no commands for plans, Builds, commits, ticks or merges. It ships in the npm package.
- **Agents** run the read-only check, using the CLI's absolute path, which Lokkit puts in each mode's prompt.
- **The MCP server** writes no project files and has no docs tool.
- **No docs-write gates.** The sandbox already covers agents, including an agent running the CLI ([invariants 2 and 3](../invariants.md), [ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). User actions aren't gated.
- **Build prompt** (assistant default, 2026-12-09): the ported prompt drops the `pi-extensions` step that asks the agent to regenerate the decision index, because Lokkit rebuilds it.
- **Later:** `lokkit doctor`, patch suggestions, design-docs tooling beyond what the v1 design rules need, and the Open Design pull. `new-adr` and `migrate` aren't in v1.

## To verify

Milestones are in the [roadmap](../../roadmap.md).

- A live Claude Code run of the CLI under its sandbox. **Verified in M0** with a stub CLI (row 10; CDb8, CBb2). In Build, Claude needs the `Bash` rule from [ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md) to run it (F6).
- Sandbox tests in both agents: a Discuss or Plan agent's `lokkit docs update` fails to write to the project, and its read-only check runs. **Verified in M0** for both CLIs (row 10; CDb8, XD7, 2.4b XR6, §1 row 10). A Build agent's `update` writes inside its worktree (CBb2, XB5) ([M0 checklist](../../../spike/m0/CHECKLIST.md)).
- Merge tests: two worktrees adding different ADR numbers merge cleanly after the rebuild; two adding the same number trigger the check error and the merge warning. A scratch-repository test already showed that both cases conflict only in the index (`docs/interview-engineering-docs.md`, Assumption 2a: verified). → M6

## Why

- Rebuilding in Lokkit doesn't depend on the agent remembering. In `pi-extensions` the Build prompt asks the agent to regenerate the index, and its ADR-0016 records that "Hidden model extraction/tool compliance proved unreliable" (`~/Documents/Projects/pi-extensions/docs/engineering/decisions/ADR-0016-memory-engineering-docs-and-personal-memory.md`).
- Lokkit already commits every task ([ADR-0005](ADR-0005-lokkit-commits-after-per-task-review.md)), so rebuilding at review keeps the generated files inside the reviewed diff.
- Keeping project writes out of the MCP server protects invariants 1 and 2, and keeps it to plan tools ([ADR-0006](ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
- A docs-only CLI has no route to approval or commits (invariant 1), and gives CI and agents the same check the app runs.
- A duplicate ID needs two parallel Builds that each add an ADR before either merges. Renumbering would rewrite the filename, `id`, heading and links in content the user already reviewed, and a "next number" command can't see other worktrees.
- A second gate on docs writes would duplicate the sandbox, which already sets each agent's limits at launch.
- The user chose to put the engineering docs in v1 (option (a); Brain: REVIEW.md LK-2026-12-09-02) and approved this design on 2026-12-09 (`docs/interview-engineering-docs.md`, W1–W3, W5–W7 and W9; W8 is recorded in ADR-0005).

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/decisions/ADR-0005-lokkit-commits-after-per-task-review.md`
- `docs/engineering/decisions/ADR-0007-workflow-content-and-skills.md`
- `docs/Overview.md`

Code:

- None yet.

## Consequences

- Good: the index and pointer blocks never depend on an agent remembering to rebuild them.
- Good: CI and agents get the same check the app runs.
- Good: the MCP server stays limited to plan tools.
- Bad/risk: Lokkit writes generated files in the Build worktree while the agent may still be running. ADR-0005's match check keeps those writes from reaching a commit unreviewed.
- Good: M0 ran a stub of the CLI under both agents' sandboxes, in every mode.
- Bad/risk: duplicate ADR numbers are left for the user to fix.

## Read when

- changing docs init, check or update
- changing how or when the ADR index and pointer blocks are rebuilt
- changing the `lokkit docs` CLI
- changing docs instructions in a mode prompt

## Supersedes

- No ADR. Replaces the 2026-12-08 deferral of the engineering-docs generator (`docs/software-spec.md` §2 and §6.12; `docs/Overview.md`, v1 scope).

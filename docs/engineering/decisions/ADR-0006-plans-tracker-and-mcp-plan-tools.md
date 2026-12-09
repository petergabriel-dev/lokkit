---
id: ADR-0006
title: Saved plans and the task tracker live outside agent sessions, reached through Lokkit's MCP plan tools
status: Active
date: 2026-12-09
readWhen: changing plan saving or validation, task seeding, ticks, plan statuses, or the agents' MCP plan tools
---

# ADR-0006: Saved plans and the task tracker live outside agent sessions, reached through Lokkit's MCP plan tools

## Decision

- Plans live outside agent sessions, so a fresh Build session gets the saved plan ([ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md)). Where they are stored is an open decision in [architecture](../architecture.md).
- A saved plan's body never changes. Its SHA-256 is recorded.
- **Saving:**
  - checks the plan template's Sections 1–5: Section 4 is required, and the others only warn;
  - checks docs tags ([ADR-0007](ADR-0007-workflow-content-and-skills.md)) and a 256 KiB size cap;
  - seeds the task list from the unchecked top-level checkboxes in Section 4;
  - saving text identical to the active plan returns that plan and changes nothing.
- **Statuses:** draft, active, completed and cleared. Clearing a plan deactivates it and never deletes its files.
- **Ticks:**
  - A tick names exactly one of a task id or a title. Titles match after whitespace is normalised; unknown or ambiguous references are rejected.
  - Ticking out of order is allowed but flagged. Re-ticking a completed task changes nothing and keeps the first tick's details.
  - Each tick stores the task's full commit SHA.
  - Lokkit writes the tick after the user accepts the task's diff ([ADR-0005](ADR-0005-lokkit-commits-after-per-task-review.md)).
- **The agents' MCP tools:** save a plan, read the plan and its tasks, signal a task done, and request a Build. Agents can't approve a Build, tick a task or commit.
- Exact tool names and schemas are decided when the MCP code is written.

**Not carried over** from the 2026-12-08 lease-and-hook design (`docs/software-spec.md` §6.6):

- ticks allowed only for the lease holder: Lokkit ticks instead;
- `activate_plan` refused while a lease is held: there are no leases;
- the `UserPromptSubmit` turn marker: there are no hooks ([ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md));
- the `start_mode` and `off` mode transitions: modes are set when Lokkit launches each session.

## Why

- The rules are carried from `pi-extensions`, where they are in use:
  - `~/Documents/Projects/pi-extensions/docs/engineering/decisions/ADR-0026-session-scoped-workflow-plan-files-and-task-tracking.md`: an immutable plan body, a 256 KiB cap, a tracker seeded from Section 4, and ticks that never rewrite the plan;
  - `.../ADR-0028-title-addressable-workflow-plan-task-ticks.md`: ticks by id or normalised title, out-of-order flagging and idempotent re-ticks;
  - `.../ADR-0020-durable-workflow-plan-store.md`: the earlier durable plan store, superseded there by ADR-0026, cited for history.
- `pi-extensions` stored plans per Pi session. Lokkit's Builds run in fresh sessions in a separate worktree, so plans can't belong to any one agent session.
- An immutable plan and a tracker that only Lokkit writes keep the user's review the only way a task is marked done.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/invariants.md`
- `docs/Overview.md`

Code:

- None yet.

## Consequences

- Good: a plan made with one agent can be built with the other, because neither agent session holds it.
- Good: task progress always points at a reviewed commit.
- Bad/risk: changing a saved plan means saving a new one.
- Bad/risk: the storage location and MCP tool schemas are still open.

## Read when

- changing how plans are saved, checked or stored
- changing task seeding, ticks or plan statuses
- adding or changing an MCP plan tool

## Supersedes

- None.

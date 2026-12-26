---
id: ADR-0006
title: Saved plans and the task tracker live outside agent sessions, reached through Lokkit's MCP plan tools
status: Active
date: 2026-12-09
readWhen: changing plan saving or validation, task seeding, ticks, plan statuses, or the agents' MCP plan tools
---

# ADR-0006: Saved plans and the task tracker live outside agent sessions, reached through Lokkit's MCP plan tools

## Decision

- Plans live outside agent sessions, so a fresh Build session gets the saved plan ([ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md)). Where they are stored is an open decision in [architecture](../architecture.md). *Settled in M3 (2026-12-10):* in the app's data folder, written only by the app ([ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **A project holds several plans** (M3, 2026-12-10): each saved plan belongs to the thread that saved it ([ADR-0015](ADR-0015-threads-notes-resume-and-relink.md)), and any number of threads can each have a draft.
  - **One draft per thread.** Saving in a thread that already has a draft clears that draft and marks it "replaced by" the new plan. Restoring a cleared plan clears its thread's current draft.
  - **Revisions:** a new plan may name the plan it revises (`basedOn`), in its own thread or another's. Only the agent names it; the store doesn't add it. A revision of another thread's plan leaves that plan as it is.
    - *Amended (M3 findings, 2026-12-10):* when the agent names no plan, the store bases the new plan on the thread's draft it replaces, so a same-thread revision always has "Based on" and Show changes. A plan the agent names still wins (finding F3).
  - **Own thread only:** an agent can clear or restore only its own thread's plans. The user can clear and restore any plan in the plans pane.
- A saved plan's body never changes. Its SHA-256 is recorded.
- **Saving:**
  - checks the plan template's Sections 1–5: Section 4 is required, and the others only warn;
  - checks docs tags ([ADR-0007](ADR-0007-workflow-content-and-skills.md)) and a 256 KiB size cap;
  - seeds the task list from the unchecked top-level checkboxes in Section 4;
  - saving text identical to the active plan returns that plan and changes nothing. *M3 (2026-12-10):* identical to any plan that isn't cleared, which returns that plan with `"saved": false`.
- **Statuses:** draft, active, completed and cleared. Clearing a plan deactivates it and never deletes its files.
  - *M3 (2026-12-10):* agents and the plans pane use only draft and cleared. No tool sets a plan to active or completed ([invariant 1](../invariants.md)); only Lokkit sets them, with Build in M4.
  - *M4a (2026-12-10):* Lokkit sets a plan to active when the user approves its Build and to completed when the user merges it. Discarding the Build returns the plan to draft. An active or completed plan can't be cleared or replaced by a revision. A plan has at most one Build at a time ([ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md)). **Verified** (2026-12-11; [live-session checklist](../../checklists/live-sessions.md), §10.2): active on approval (A1), completed at merge (R3, R6), a draft again after discard (D1).
- **Ticks:**
  - A tick names exactly one of a task id or a title. Titles match after whitespace is normalised; unknown or ambiguous references are rejected.
  - Ticking out of order is allowed but flagged. Re-ticking a completed task changes nothing and keeps the first tick's details.
  - Each tick stores the task's full commit SHA.
  - Lokkit writes the tick after the user accepts the task's diff ([ADR-0005](ADR-0005-lokkit-commits-after-per-task-review.md)).
  - *Amended (M4a, 2026-12-10):* Lokkit writes the tick when it commits the task at the agent's done signal, with no wait for the user ([ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md)). In a Build, ticks are in order only: a done signal must name the tracker's next task by its id, and a repeated signal for a ticked task returns its commit. Commits made for a change request are stored beside the ticks as follow-ups. **Verified** (2026-12-11, §10.2): one tick and one commit per task, in order (A1, A3, A4), a made-up id refused for Claude Code (A2), and a follow-up commit per change request (R2, R5). Codex's Build agent didn't make the made-up call (A5).
- **The agents' MCP tools:** save a plan, read the plan and its tasks, signal a task done, and request a Build. Agents can't approve a Build, tick a task or commit.
- Exact tool names and schemas are decided when the MCP code is written.
  - *M3 (2026-12-10):* ten tools, defined in `src/mcp/tools.ts`: `check_plan`, `save_plan`, `list_plans`, `get_plan`, `clear_plan`, `restore_plan`, `diff_plans`, `docs_check`, `add_notes` and `get_notes`. Each call acts for the session its relay was launched for, never for an id in its arguments. Signalling a task done and requesting a Build arrive with Build in M4.
  - *M4a (2026-12-10):* five more tools, fifteen in all: `request_build`, `get_build`, `task_done`, `changes_done` and `needs_user`. **Verified** live on 2026-12-11 (§10.2): `request_build` from both CLIs' planners (Q1–Q4), and the Build tools in Builds by both CLIs (A1–A4, R2, R5). `needs_user` was seen for Claude Code only (A2).
    - `request_build { plan, cli? }`, from Discuss and Plan sessions only: marks the calling thread's own draft as requested, with the CLI to build it (`claude` or `codex`; the thread's own when left out). It starts nothing: the user approves in the plans pane.
    - From Build sessions only, each acting on the caller's own Build: `get_build` (the plan, the tracker with task ids, the current task, any change request), `task_done { task, summary? }`, `changes_done { summary? }` for the follow-up to a change request, and `needs_user { reason }`.
    - `docs_check` runs on the folder the session runs in, so a Build checks its worktree.
    - No tool approves, merges or discards a Build, or names another Build in its arguments ([invariant 1](../invariants.md)).
  - *M3 findings (2026-12-10):* every plan the tools return also gives `cli` and `mode`: the CLI of the thread that saved it and that thread's current mode, left out for a thread Lokkit didn't save. An agent no longer has to search other folders to learn who saved a plan (finding F5).

**Not carried over** from the 2026-12-08 lease-and-hook design (`docs/software-spec.md` §6.6):

- ticks allowed only for the lease holder: Lokkit ticks instead;
- `activate_plan` refused while a lease is held: there are no leases;
- the `UserPromptSubmit` turn marker: there are no hooks ([ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md));
- the `start_mode` and `off` mode transitions: modes are set when Lokkit launches each session.

**Amended for M4b (2026-12-11; [ADR-0017](ADR-0017-scratch-worktrees-for-discuss-and-plan.md), [ADR-0018](ADR-0018-plan-changes-mid-build-through-a-planner-revision.md); the user's decisions there, with assistant defaults accepted with the M4b plan):**

- Two more tools, seventeen in all: `scratch` for Discuss and Plan sessions, and `propose_plan_change` for Build sessions.
- `get_plan` with no id also returns a plan whose Build has a plan change waiting for the session's thread, with the Build's finished tasks, its current task, the reason and the proposal.
- `save_plan` checks a revision of a Build's plan while a plan change waits: its task list must start with the Build's finished tasks, with the same ids and metadata in the same order, or the save is refused and nothing is written. A valid revision is linked to the proposal and stays a draft.
- `task_done` and `changes_done` are refused while a plan change waits.
- **Statuses at a switch**, which only the user makes ([invariant 1](../invariants.md)): the Build's old plan becomes cleared and replaced by the revision, and the revision becomes active. It's the one case where an active plan is replaced by a revision. Ticks carry over by task id, so finished tasks keep their commits.
- *Verified in the app (2026-12-12; [live-session checklist](../../checklists/live-sessions.md) §11.2):* seventeen tools listed (LCD1); `get_plan` gave each planner the proposal (PC2, PC5); a revision without the finished task was refused and nothing saved (PC3); at the switch the old plan read "Cleared" and the revision went on with task 1's commit kept (PC4). Refusing `task_done` and `changes_done` while a change waits is unit-tested only (`builds.test.ts`).

**Amended for M8b (2026-12-15; [ADR-0024](ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md)):**

- A seventeenth tool, `read_conversation`, for every session (M7 removed `scratch`, so the count is seventeen again). It reads the calling session's own conversation log only, from the session Lokkit launched, never from an argument: an index of the rows, newest first, up to 32 KiB, or one row's full text from an offset, 4,000 characters at a time. It's read-only.
- No tool starts Code mode or changes a session's agent, model, effort or mode ([ADR-0025](ADR-0025-code-mode-edits-the-users-checkout-without-a-build.md), [invariant 1](../invariants.md)).

**Amended for M8c (2026-12-16; [ADR-0026](ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md)):**

- An eighteenth tool, `propose`, for Discuss, Plan and Code sessions. Without arguments it returns what this session may propose; with `ui` it checks a card and shows it in the session's window. It changes nothing: only the user's click acts. A Build is refused.
- `request_build` may carry `model` and `effort`, from the saved model list of the agent that will build. They are saved on the plan's build request and only prefill the selects beside Approve Build; a model or effort outside that list is refused with the tool's error. The Build still gets its model only from the window's approve request.

**Amended 2026-12-26 (decided with the user; plan `p-881f3d6e557d`): a plan is written once, shown from storage and revised with edits.** The agent used to output the whole plan three times: to `check_plan`, in the chat and to `save_plan`.

- **A finished plan is saved at once,** as the thread's draft, with no question first. The planner no longer prints it or sends it to `check_plan`.
- **`save_plan` takes exactly one of `text` and `edits`** (1 to 100 `{ old, new }`). Each `old` must be in the text exactly once; edits apply in order, all or none, and make a new version. The body of a saved plan still never changes ([invariant 9](../invariants.md)). They change the plan `basedOn` names, else the text last refused in the thread, else its draft.
- **Refused text is kept in memory** for its thread, so it's fixed with edits. A restart of the server loses it, and the refusal then says to send the whole text.
- **The user reads and approves in the planner's chat.** A new save posts a notice with the plan's id, and the window draws the stored text there, with Approve Build at its end. A revision shows its changes first, and the version it replaces folds to one line. Approval is the window's request and the native confirmation, as before ([invariant 1](../invariants.md)). No tool was added: twenty-one.
- **A Build's revision is edits too,** with the Build's plan as `basedOn`, so finished tasks stay as they were ([ADR-0018](ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)).
- **"Plan ready"** marks a planner whose draft waits, and counts as needing the user until they approve, clear or reply; a new version counts again.
- **Rejected: a mutable draft file** that the agent edits with its own tools. Agents can't write Lokkit's data folder ([invariant 2](../invariants.md)), a file in the project would be a change made while planning, and the text the user reads could change before they approve it.
- Tested with fakes, static renders and a browser on fixtures. The live check with both agents is §30 of the [live-session checklist](../../checklists/live-sessions.md), **not run yet**.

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

- `src/app/main/plans.ts` (M3)
- `src/app/main/store.ts` (M3)
- `src/app/main/tools.ts` (M3; M4a: the five Build tools)
- `src/mcp/tools.ts` (M3; M4a)
- `src/app/main/builds.ts` (M4a: the done signals, ticks and follow-ups)

## Consequences

- Good: a plan made with one agent can be built with the other, because neither agent session holds it.
- Good: task progress always points at a reviewed commit.
- Bad/risk: changing a saved plan means saving a new one. *Eased (2026-12-26):* the agent sends only the edits.
- Bad/risk (2026-12-26): an agent may still print the plan, or lose the exact text after a context summary. The prompt and each `save_plan` answer say not to print it, a failed edit changes nothing, and `get_plan` gives the text back.
- Bad/risk: the storage location and MCP tool schemas are still open. *Settled in M3 (2026-12-10)*, by [ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md) and the ten tools above.
- Bad/risk (M3, 2026-12-10): a same-thread revision shows "Show changes" only when the agent passes `basedOn` (§9.2, finding F3). *Resolved (2026-12-10):* the store now links it (see Revisions above).
- Bad/risk (M3, 2026-12-10): a plan's title is its first heading of any level, so a plan with no `# ` title is listed by a `##` heading (§9.2, finding F4). *Mitigated (2026-12-10):* `check_plan` and `save_plan` warn when a plan has no `# ` title, and the Plan prompt asks for one.

## Read when

- changing how plans are saved, checked or stored
- changing task seeding, ticks or plan statuses
- adding or changing an MCP plan tool

## Supersedes

- None.

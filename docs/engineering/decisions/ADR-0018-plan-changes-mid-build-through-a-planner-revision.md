---
id: ADR-0018
title: A Build's plan changes through a revision its planner writes and the user approves once
status: Active
date: 2026-12-11
readWhen: changing how a Build proposes a plan change, how the planner is reopened, how a revision is checked or approved, or what a switch does to plans and ticks
---

# ADR-0018: A Build's plan changes through a revision its planner writes and the user approves once

## Decision

Points marked "user" are the user's decisions in the M4b discussion of 2026-12-11. Points marked "assistant default" were proposed by the assistant and accepted with the M4b plan (`m4b-scratch-plan-change-docs-init`, saved 2026-12-11).

- **The Build agent proposes; it doesn't revise** (user). When the plan is wrong, the Build agent calls a new Lokkit tool, `propose_plan_change`, with a reason (one line, at most 200 characters) and a proposal (at most 8,000 characters) saying what's wrong and what should change. The user, 2026-12-11: "The build agent has to send over like a revision proposal or something like that along with reasons why and what's wrong".
- **The proposal is held on the Build** (assistant default). The Build record gains `planChange: { reason, proposal, at, deliveredAt?, error?, revision? }`. One proposal can wait per Build. While it waits, `task_done` and `changes_done` are refused and the Build isn't ready to merge.
- **Lokkit reopens the planner by itself** (user: "Fully automatic"; the assistant had recommended one click to hand off).
  - The window reacts to the pushed state and asks the main process to deliver. The main process delivers only a proposal that exists and hasn't been delivered, so the request can't create or change one.
  - Lokkit opens the thread that saved the Build's plan with one fixed first message: "A Build proposes a change to your plan. Call Lokkit's get_plan tool to read it."
  - A live planner session is ended and started again with that message, as Request changes does for a Build. A closed one is resumed. If its conversation can't be resumed, a new Plan conversation starts in the same thread.
  - Claude Code planners open in Plan. Codex planners open in their saved mode, or Plan for a new conversation, because `codex resume` keeps a thread's first instructions ([ADR-0012](ADR-0012-discuss-to-plan-by-resume-relaunch.md)).
  - If delivery fails, the error is kept on the proposal and the user can send it again.
- **The planner writes the revision** (user). It reads the proposal through `get_plan`, which adds the Build's finished tasks, its current task, the reason, and the proposal as a separate block marked as written by the Build agent. It saves a whole revised plan with the existing `save_plan`, as a new plan based on the Build's plan ([invariant 9](../invariants.md)).
- **Finished tasks carry over unchanged** (assistant default). A revision's task list must start with the Build's finished tasks, with the same ids and metadata, in the same order. Tasks after them can be added, removed or changed. A revision that breaks this is refused when it's saved, with the tasks named, and nothing is written. It's checked again at approval.
- **The user approves once** (user: "one approval, at the end").
  - Approve revision… opens a confirmation in the main process ([invariant 10](../invariants.md)) that names both plans and lists the tasks kept, added and removed. Lokkit builds the list, confirms, then builds it again and refuses if it changed.
  - On approval, Lokkit ends the Build's session, switches the Build to the revised plan, and resumes the Build with the existing "Continue the Build…" first message. The old plan becomes cleared and replaced by the revision; the revision becomes active. Finished tasks keep their commits and ticks, and the next task is the first unfinished one.
- **Dismiss proposal** clears the proposal without a confirmation, because it changes nothing in the Build (assistant default). The Build agent can then go on or propose again.
  - *Live check (2026-12-12):* not so as built. The agent had been told to stop and wait, nothing told it of the dismissal, and the Build stayed idle (§11.2 PC6, MF6). You decided on 2026-12-12 to fix it in M4b, by restarting the Build's session on Dismiss as approval does (roadmap row 61).
  - *Fixed (2026-12-12, after the plan's last task):* Dismiss now also ends the Build's session and resumes it with a fixed first message, "The user dismissed your plan change. The plan stays as it is. Call Lokkit's get_build tool first." The Build agent then reads `get_build` and goes on or proposes again. The message follows the user's click, so it's the kind [ADR-0002](ADR-0002-users-sign-in-to-their-own-agents.md) already allows. Unit-tested (`actions.test.ts`, `sessions.test.ts`, `policy.test.ts`); not yet checked live (PC6 again).
- **Only the user switches a Build's plan** ([invariant 1](../invariants.md), wording approved 2026-12-11). No MCP tool, flag or renderer call can. `save_plan` only saves the revision as a draft linked to the proposal.
- **Seventeen tools.** `propose_plan_change` and `scratch` ([ADR-0017](ADR-0017-scratch-worktrees-for-discuss-and-plan.md)) join the fifteen of M4a ([ADR-0006](ADR-0006-plans-tracker-and-mcp-plan-tools.md)).

## To verify

Milestones are in the [roadmap](../../roadmap.md).

- The fixed first message starts a turn on a Plan launch, on start and on resume, in both CLIs. M4a verified it for Build launches only (row 48). → M4b, plan task 7. **Verified** (row 60; [live-session checklist](../../checklists/live-sessions.md) §11.1 L2, L3).
- End to end with a Codex Build and a Claude Code planner, then the other way round: no click to reach the planner, a revision that changes a finished task refused, one approval, the Build continuing with its finished tasks kept, Dismiss, and the planner both open and closed. → M4b, plan task 23. **Verified** in both directions (§11.2 PC2–PC5): the closed planner was resumed and the open one restarted in place, each with no click; a revision that dropped a finished task was refused; one approval switched the Build, which went on to 3/3 with its first commit kept. **Failed** for Dismiss (PC6, MF6; above); fixed afterwards in code, and PC6 is to be run again. → M5, in its live check (moved on 2026-12-12; roadmap row 61). **Verified** in M5's live check (§12.7 PC6): Dismiss resumes the Build with a fixed "dismissed" message, and it finishes its plan as written. The same run passed PC2–PC5 again, with one change: the open Codex planner took the proposal as a new turn in its running session, not a restart in place. Both planners asked the user a question before saving, which Lokkit doesn't show (MF4, roadmap row 65).

## Why

- The user, 2026-12-11: "if build finds out that the plan is wrong, it'll report back to the orchestrator agent, then the orchestrator agent calls on again the planning agent that their plan is wrong and give it revisions." Lokkit plays the orchestrator.
- The user, 2026-12-11: "I don't want friction and a lot of button clicking", and "since it's a revision, the user has to read and approve of that first". So the hand-off needs no click, and the one approval comes when there's a revision to read.
- The planner wrote the plan and has its reasoning, so it's better placed than the Build agent to revise it. The Build agent would also be tempted to propose the easy way out.
- Keeping finished tasks word for word keeps every tick pointing at a real commit made for that task ([ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md)).
- A revision is a new plan, so the plan the user first approved stays readable as it was ([invariant 9](../invariants.md)).

## Affects

Docs:

- `docs/engineering/invariants.md` (rule 1)
- `docs/engineering/architecture.md`
- `docs/roadmap.md`
- `docs/checklists/live-sessions.md`

Code (built in M4b; tests beside each file):

- `src/app/main/store.ts`, `src/app/main/plans.ts`: the proposal, the carry-over check and the switch
- `src/app/main/builds.ts`: propose, preflight, switch and dismiss
- `src/app/main/tools.ts`, `src/mcp/tools.ts`: `propose_plan_change`, and the proposal in `get_plan`, `save_plan` and `get_build`
- `src/app/main/sessions.ts`: opening the planner
- `src/app/main/policy.ts`: the planner's first message, the Build's dismissed message and the confirmation text
- `src/app/main/actions.ts`, `src/app/main/main.ts`, `src/app/preload/preload.ts`: delivery, approval and dismissal
- `src/app/prompts/plan.md`, `src/app/prompts/build.md`
- `src/app/renderer/SessionPanel.tsx`, `src/app/renderer/PlansPane.tsx`, `src/app/renderer/ThreadList.tsx`, `src/app/renderer/App.tsx`

## Consequences

- Good: a wrong plan no longer costs a Build its finished work.
- Good: the user acts once, with the revision and its changes in front of them.
- Good: the Build agent can't change its own plan, and the planner can't change finished work.
- Bad/risk: the planner starts without a click of the user's. This departs from [ADR-0002](ADR-0002-users-sign-in-to-their-own-agents.md)'s reading of the agents' policies, which allowed a fixed first message only after a click. The user chose it on 2026-12-11 after hearing the risk; it's added to the legal review due before Lokkit is distributed.
- Bad/risk: delivering a proposal restarts a planner session that's open, and anything it was doing stops.
- Bad/risk: while a proposal waits, the Build can't finish a task.
- Bad/risk: a Codex planner opened in Discuss revises in Discuss, because a Codex thread keeps its first mode.

## Read when

- changing `propose_plan_change`, `get_plan` or `save_plan`
- changing how Lokkit opens a planner
- changing what a switch does to plans, ticks or the Build session
- changing the revision confirmation

## Supersedes

- (none). It replaces [ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md)'s interim rule that a plan change meant discarding the Build and approving a revised plan; ADR-0016 is amended, not superseded.

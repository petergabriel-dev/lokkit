---
id: ADR-0028
title: Home is a Coordinator conversation that edits the checkout and hands off to Plan
status: Active
date: 2026-12-16
readWhen: touching Home (the home mode, home.md, StartHome, the pinned row), Sessions.planHandoff, start_plan, the PlanHandoff card, session:plan-handoff or session:opened, the checkout hold, the per-project defaults or the Defaults dialog
---

# ADR-0028: Home is a Coordinator conversation that edits the checkout and hands off to Plan

> 2026-12-19, approved by the user with the M10a plan ([ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md)): Several conversations can run together. The first message starts and names one; “plan this” authorizes the handoff. A turn claims the checkout before editing instead of reserving it for a whole session. Evidence: `sessions.test.ts` ("M10a T6: two conversations run in one checkout, in both orders, and neither start nor resume is refused for the other"; "M10a T12: the first message starts the agent and is the first user turn; a refused, failed or signed-out start saves no thread and no log"; "M10a T7: one conversation holds the checkout; a second is refused by name, and the first's second claim in its turn is granted") and `policy.test.ts` ("M10a T11: the conversation's prompt names claim_checkout before any edit, plan this as the yes, the planner as a row here, and its own workers; it keeps start_plan's once per message, never commits, and names no Build tool"). M9a's one-writer and refusal tests below ("M9a T4: Home runs…", "M9a T4: Home and Code…", both "M9a T5" tests and "M9a T2: a window may start Home…") were removed or replaced in M10a, the tool-count test now names twenty-one tools, and "M9a T2: the Home prompt…" reads "M9a T2: the conversation's prompt names start_plan, the card, its commit rule, and no Build tool".

## Decision

- **Home is a fifth mode and the project's one surface** (M9a, 2026-12-16). A project's window starts a fresh Home when it opens, with the project's Home default, once that agent's own status says it is signed in. Without a default, or signed out, the centre shows StartHome ("Start Home with" Claude Code / Codex), and a click there makes that agent the Home default. Manual Discuss, Plan and Code sessions stay in File → New Session; the "+ New thread" button is gone. The live Home row is pinned first in the thread list.
- **Home discusses, and makes small direct changes under Code's rules.** It runs in the project's checkout with its own prompt (`src/app/prompts/home.md`): it changes files, and never commits. Home is the checkout's writer as Code is: at most one live Home per project, Home is refused while Code is live, and Code (start, resume, Switch to Code) is refused while Home is live. Home may change agent, model and effort through the existing switch and stays Home; no switch, card or menu makes or leaves Home, and a window's `session:start` never uses Home as `from`.
- **Home hands its discussion to a Plan conversation in one place, `Sessions.planHandoff`**, reached two ways, each after the user said yes:
  - the user clicks Plan on Home's `PlanHandoff` card, after picking the agent, model and effort in its selects. The window sends `session:plan-handoff`, and on success the choice becomes the project's planner default;
  - the user says yes in words, and Home's agent calls `start_plan { cli?, model?, effort? }`, the relay's nineteenth tool, through a one-method sink for the calling session only. With no agent named it uses the planner default, else Home's own agent. The tool never saves a default.
- **The planner starts from Home's record with a fixed first message** (`PLANNER_FIRST_MESSAGES.handoff`), so it plans without the user typing. The window learns of it through the `session:opened` push and adds it to the list without focus; Home gets Lokkit's notice "Planning started with <agent> · <model>." and is otherwise unchanged. At most one handoff per user message: a click counts, and the tool is refused a second. A refusal or failed launch starts nothing and saves nothing.
- **Merge and docs setup wait for the checkout.** They are refused while Code is live or Home is in a turn (starting, working or waiting), before the native dialog and again after it. After the second check, with no await between, Lokkit holds the checkout until the merge or setup ends (released in `finally`): a message to Home or Code is refused with a notice, and a Home or Code start is refused.
- **Per-project defaults, version 4 of `state.json`:** `defaults: { home?, planner? }`, each `{ cli, model?, effort? }` from the saved lists. Settings → Defaults sets both through `settings:defaults` ([ADR-0043](ADR-0043-settings-is-one-page-reached-by-the-projects-key.md)) with no native confirmation, because a default grants nothing and every start checks it again. The Plan click updates the planner default; StartHome's click the Home default. No tool reaches a default.
- **The user's clicks stay Approve Build and Merge.** Home never approves, merges, discards or switches a Build's plan, and no tool starts anything but this one Plan conversation.

**Amended for M9b (2026-12-16; [ADR-0029](ADR-0029-home-shows-lokkit-written-rows-for-planners-and-builds.md)):** Home's transcript also shows Lokkit-written rows for every planner and Build in the project, and a card per Build a planner requested, derived in the window and never logged or sent to Home's agent. A planner's pending question can be answered from its row through the planner's own `session:answer`, and the requested Build can be approved from Home with the same native confirmation; Home's agent still approves nothing, and Merge stays in the review. StartHome lists the same open work. No tool is added.

**Amended by ADR-0030 for M9c (2026-12-17; [ADR-0030](ADR-0030-home-regathers-open-work-and-lokkit-asks-home-whats-next-on-return.md)):** Home has a twentieth tool, `get_work`, which lists the project's open Builds, live conversations and Build requests, or details one plan's Build. `read_conversation` takes `thread` to read another conversation of the project, under a fixed line that marks it as data. Both are Home-only and write nothing. Lokkit may send an idle Home one fixed message on a return ("Lokkit asked Home what's next."); `start_plan` is refused in that turn until the user's own next message. Settings → Defaults also sets the away time (`defaults.awayMinutes`, state version 4). Tests: `tools.test.ts` "M9c T5: get_work, and read_conversation with thread, are refused outside Home and reach nothing; without thread read_conversation is unchanged"; `sessions.test.ts` "M9c T4: Lokkit's message to an idle Home: the fixed text to the agent, its notice shown and logged, no user row, no user message counted, and start_plan waits for the user"; live, §20 N4, N8 and N10.

- **Amended on 2026-12-27 by [ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md)**: a conversation approves and merges on the user's order.

- **Amended on 2026-12-29 by [ADR-0049](ADR-0049-one-order-can-cover-several-pieces-of-work.md):** when one message orders several pieces, Lokkit starts one planner for each. `start_plan` still starts one for each message.

## Why

- The user asked for one surface: discuss with a coordinator, let it make small edits itself, and hand the agreed work to planning without changing windows or modes by hand, while still clicking only Approve Build and Merge. Recorded in the M9 discussion and the approved M9a plan (`m9a-home`).
- A handoff needs the user's yes, so it comes only after a typed yes or a click, once per user message. Verifying the yes in Lokkit would mean reading agent-chosen text as consent, so Lokkit limits what the tool can do instead: one Plan conversation from Home's own record, never a Build.
- Home edits the checkout, so the one-writer rule that already held for Code holds for Home. A merge or docs setup writing the same checkout while Home works would mix Lokkit's commits with unreviewed edits, so they wait for Home's turn to end and hold the checkout while they run.
- **Evidence (tests):**
  - `sessions.test.ts`: "M9a T4: Home runs in the project's checkout with the Home prompt; one per project, even when two start at once"; "M9a T4: Home and Code are the checkout's one writer, in both orders, for start, resume and Switch to Code"; "M9a T4: Home changes agent and stays Home; it never becomes Discuss, Plan or Code, and nothing starts from it"; "M9a T5: checkoutBusy names a live Code session or Home in a turn; a hold refuses Home's and Code's messages and starts until released"; "M9a T6: the window's handoff starts a Plan conversation from Home's record with the fixed message; the window is told, Home gets a notice and stays as it was"; "M9a T6: start_plan's path is once per user message, counted with the window's click; only a live Home of its own hands off"; "M9a T6: a failed planner launch starts nothing and saves nothing, and leaves the message's handoff unused".
  - `actions.test.ts`: "M9a T5: merge and docs setup are refused while Home is in a turn, before and after the dialog; allowed when Home is idle, under a hold released in finally".
  - `tools.test.ts`: "invariant 1: agents get exactly these nineteen tools, each with a handler, and none that approves, merges, discards, switches or commits"; "M9a T6: start_plan is refused in Discuss, Plan, Code and Build, and reaches nothing there"; "M9a T6: no tool but start_plan starts a session, and it starts only Plan from its own Home"; "M9a T10: no tool handler changes a default: only the window's settings:defaults and Plan handoff reach the store's setters".
  - `policy.test.ts`: "M9a T2: a window may start Home; no menu, card or switch does"; "M9a T6: parsePlanHandoff takes a session id and an agent, a model and an effort in their checked forms, with exact keys; an effort only with a model".
  - `api.test.ts`: "M9a T6: the window's Plan handoff starts the planner, tells the window, and saves the planner default; a refusal saves nothing"; "M9a T10: settings:defaults saves a project's defaults from the saved lists, refuses anything else without a write, and reaches the window in the state".
  - `store.test.ts`, `proposals.test.ts`, `chat.test.ts` and `App.test.ts`: the version 4 migration, `PlanHandoff`'s checks, the card's states and the window's wiring.

## Rejected

- **Auto-approving Builds, or merging without the user.** Approve Build and Merge stay the user's clicks (rule 1).
- **A Home that plans itself.** Planning stays a Plan conversation with its own prompt and tools; Home hands off.
- **A Code worker per edit.** Home makes small changes itself, under Code's rules, as the checkout's one writer.
- **Verifying the typed yes in Lokkit.** It would treat agent-relayed text as the user's consent. The tool is limited instead: one Plan conversation, at most once per user message.

## Amends

- [ADR-0025](ADR-0025-code-mode-edits-the-users-checkout-without-a-build.md): Home also edits the checkout and shares Code's one-writer rule and the merge guard.
- [ADR-0026](ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md): `PlanHandoff` is a sixth card action, Home only; `start_plan` is the one tool that starts a conversation.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1, 4 and 5)
- `docs/engineering/architecture.md`, `conventions.md`, `dev-workflow.md`, `traps.md`
- `docs/design/README.md`, `docs/design/components/Chat.md` (PlanHandoff), `ThreadList.md`, `SessionPanel.md` (Home's header, StartHome), `Settings.md` (Defaults)

Code:

- `src/app/prompts/home.md`
- `src/app/main/policy.ts` (the `home` mode, `PLANNER_FIRST_MESSAGES.handoff`, `parsePlanHandoff`, `parseStartRequest`, `session:plan-handoff`, `settings:defaults`)
- `src/app/main/sessions.ts` (`planHandoff`, `homeLive`, `checkoutBusy`, `holdCheckout`, the one-writer checks)
- `src/app/main/actions.ts` (the merge and docs setup guard and hold)
- `src/app/main/store.ts` (version 4, `defaults`, `setDefault`, `setDefaults`)
- `src/mcp/tools.ts` and `src/app/main/tools.ts` (`start_plan`, `PlanSink`)
- `src/app/main/proposals.ts` (`PlanHandoff`, `handoffChoice`, `handoffSummary`)
- `src/app/main/api.ts`, `src/app/main/main.ts`, `src/app/preload/preload.ts`
- `src/app/renderer/App.tsx`, `Proposal.tsx`, `SessionPanel.tsx` (`StartHome`), `ThreadList.tsx`, `Settings.tsx` (Defaults), `Chat.tsx`, `app.css`, `tokens.css`, `labels.ts`
- M9b ([ADR-0029](ADR-0029-home-shows-lokkit-written-rows-for-planners-and-builds.md)): `src/app/renderer/work.ts` and `Work.tsx` (Home's work rows), `PlansPane.tsx` (`ApproveBuild`), and the `work` props of `Chat.tsx`'s `Transcript` and `SessionPanel.tsx`'s `StartHome`
- M9c ([ADR-0030](ADR-0030-home-regathers-open-work-and-lokkit-asks-home-whats-next-on-return.md)): `src/app/main/tools.ts` (`get_work`, `read_conversation`'s `thread`), `sessions.ts` (`whatNow`, `liveSessions`), `src/app/prompts/home.md`, and `Settings.tsx` (Away time)

## Consequences

- Good: one place to start: the project opens on Home, and the step from discussion to a plan is a yes.
- Good: rule 1 still holds: the only thing a tool starts is a Plan conversation from Home's own record, after the user's yes, once per message.
- Bad/risk: an agent could call `start_plan` without a real yes. The cost is one Plan conversation the user can close; it can't start a Build or change a default.
- Bad/risk: a merge waits while Home is mid-turn. The refusal names it; the user waits for the turn or stops it.

## Read when

- touching Home, `home.md`, StartHome or the thread list's pinned row
- touching `planHandoff`, `start_plan`, the `PlanHandoff` card, `session:plan-handoff` or `session:opened`
- touching the merge or docs setup guard, or the checkout hold
- touching per-project defaults or the Defaults dialog

## Supersedes

- (none)

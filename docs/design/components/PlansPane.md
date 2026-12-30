# PlansPane

Saved plans, their tasks and lineage, and discussion notes, in the window's right column. Frozen in the M3 plan, task 10 (2026-12-10).

- **File path:** `src/app/renderer/PlansPane.tsx`.
- **Base component:** new.
- **Design delta:** not a redesign; existing tokens.
- **Props/types:** `{ state: ProjectState; activeThreadId?; onClear(id); onRestore(id) }`; it calls `window.lokkit.getPlan` and `diffPlan` itself.
- **Variants:** Plans tab (list, then detail) and Notes tab.
- **Plans list:**
  - Each row has the title, then "<Status> · saved <date> · <thread> · 0/7 tasks".
  - Drafts first.
  - A "Show cleared (n)" toggle.
- **Plan detail:**
  - A "← Plans" button.
  - Title, then "<Status> · saved <date> · <thread>".
  - "Based on <title>" and "Replaced by <title>" as buttons that open that plan.
  - A "Show changes" toggle listing each section as same, changed, added or removed, with `+`/`-` prefixed lines.
  - Warnings.
  - The tasks as an ordered list.
  - The body as wrapped monospace text.
  - Clear on a draft and Restore on a cleared plan.
- **Dates and threads** (M3 findings F1, F7, 2026-12-10): a plan shows one date, labelled "saved". A thread is named by its title, else "<CLI> · <Mode>" without its date; a thread Lokkit didn't save is "an unsaved thread". Times use a numeric hour ("Dec 10, 4:10 PM"), the same as the thread list.
- **Notes tab:** a "This thread / All threads" select; notes grouped under a heading per type with a count, each with its text and time.
- **States:**
  - **Default.**
  - **Hover:** `--color-text`. *Superseded by M10d (Clear Glass), below.*
  - **Focus-visible:** a 2 px `--color-focus` outline. *Superseded by M10d (Clear Glass), below.*
  - **Active (selected tab or row):** `--color-surface`. *Superseded by M10d (Clear Glass), below.*
  - **Disabled:** Clear and Restore while a request runs, with `aria-busy`.
  - **Loading:** "Loading…" while the body loads.
  - **Empty:** "No plans yet. In Plan, ask the agent to save the plan." and "No notes yet."
  - **Error:** the store's or the request's message with `role="alert"`.
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-focus`, `--color-mode-plan`, `--size-pane`, `--size-tab`, `--size-row`, `--font-ui`, `--font-mono`, `--text-sm`, `--space-1` to `--space-4`, `--radius-1`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** a fixed 360 px column with its own vertical scroll, the same at every viewport; long lines wrap. *Superseded by M10d (Clear Glass), below.*
- **Motion:** none.
- **Accessibility:**
  - `aside` with `aria-label="Plans and notes"`.
  - ARIA tabs with roving `tabindex`.
  - Lists of buttons; headings in order.
  - Status and changes in words and symbols, never colour alone.
  - ⇧F6 focuses the pane.
  - **Focus** (M3 findings F8, F9, 2026-12-10): opening a plan from the list, "Based on" or "Replaced by" focuses "← Plans". Moving between tabs keeps focus on the tab. "← Plans" returns focus to the closed plan's row, or to the first item in the list if that row is gone.
- **Agent text** (invariant 10): plan text, titles and notes render as text only; nothing in them is a link.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

## Build controls and progress

Approve Build on a draft, and real task progress on every plan. Frozen in the M4a plan, task 19 (2026-12-10).

- **File path:** `src/app/renderer/PlansPane.tsx`.
- **Base component:** reuse PlansPane.
- **Design delta:** not a redesign.
- **Props/types:** adds `builds`, `onApprove(planId)`, `busy?: planId` and `error?`.
- **Variants:**
  - Draft.
  - Draft with a Build request: "Build requested · Codex".
  - Active: "Building · 2/7".
  - Completed: "Built · merged <date>".
  - Cleared.
- **States:**
  - **Default.**
  - **Hover, focus-visible and active:** as `.button`.
  - **Disabled:** Approve while busy, or when the plan has no tasks; Clear on an active or completed plan.
  - **Loading:** "Starting…" with `aria-busy`, which also covers the setup command.
  - **Empty:** as today.
  - **Error:** the refusal, with `role="alert"`.
- **Tokens:** existing, plus `--color-mode-build` for the progress text. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** Approve Build is the first button in the plan's detail. The task list shows a check mark and the short commit for done tasks. Widths are unchanged. The plans list's "0/7 tasks" becomes the plan's real progress.
- **Motion:** none.
- **Accessibility:** native buttons; progress as text, "2 of 7 tasks done"; done tasks marked in words for screen readers.
- **Behaviour:** Approve only sends the request. The confirmation is the main process's dialog ([invariant 10](../../engineering/invariants.md)).
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

## A Build's real state, revisions and the docs offer

Status words that match the Build, a revision waiting for approval, and the offer to set up engineering docs. Frozen in the M4b plan, task 21 (2026-12-11). Settles roadmap row 54.

- **File path:** `src/app/renderer/PlansPane.tsx` and `app.css`.
- **Base component:** reuse PlansPane.
- **Design delta:** not a redesign; words and layout only.
- **Props/types:** adds `onApproveRevision(buildId, planId)`, `onInitDocs()`, `docsBusy` and `docsError`.
- **Variants:**
  - An active plan's status is one of "Building · 2/7" (session running), "Paused · 2/7", "Needs you · 2/7", "Plan change · 2/7" or "Ready to review · 3/3".
  - A draft linked to a Build reads "Revision for a Build · waiting for your approval".
- **States:**
  - **Default, hover, focus-visible and active:** as `.button`.
  - **Disabled:** while approving.
  - **Loading:** "Approving…" and "Setting up…" with `aria-busy`.
  - **Empty:** unchanged.
  - **Error:** with `role="alert"`.
- **Content:**
  - A revision's detail shows the Build agent's reason and proposal as plain text, the existing Changes section open, and Approve revision… in place of Approve Build.
  - While `docsMissing`, the Plans tab starts with "This project has no engineering docs." and Set up docs….
- **Tokens:** those the component uses now.
- **Layout per breakpoint:** unchanged.
- **Motion:** none.
- **Accessibility:** buttons are native; the docs offer and the revision status are text, not colour; results go through the existing `aria-live` regions.
- **Agent text** (invariant 10): the reason, the proposal and titles render only as React text.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M5 redesign (Signal), frozen in plan B

The pane in the Signal direction, and the Build agent's proposal shown only while its revision waits (row 66). Frozen in M5 plan B, task 3 (2026-12-12), for task 8. See the [design README](../README.md#direction-signal).

- **Superseded:** `--size-tab` → `--size-header` (M5). *Superseded by M10d (Clear Glass), below.*
- **File path:** `src/app/renderer/PlansPane.tsx` and its rules in `src/app/renderer/app.css`.
- **Base component:** restyle PlansPane.
- **Design delta (redesign, before → Signal):**
  - **Tabs:** `--size-tab` high → `--size-header` high, with a 2 px `--color-mode-plan` underline on the active tab. *Superseded by M10d (Clear Glass), below.*
  - **Rows:** `--size-row`, now Signal's value. *Superseded by M10d (Clear Glass), below.*
  - **Plan title:** `--text-sm` semibold → `--text-md` semibold. *Superseded by M10d (Clear Glass), below.*
  - **Meta and dates:** `--text-sm` muted → `--text-xs` muted. *Superseded by M10d (Clear Glass), below.*
  - **Plan text `pre`:** `--color-surface` with `--radius-1`. *Superseded by M10d (Clear Glass), below.*
  - **Proposal section:** "The Build agent's proposal" shows only while its revision waits for approval (`revisionFor` is defined), not after the approval (row 66).
  - **Notes headings:** `--text-sm` semibold → `--text-xs` semibold, `--color-text-muted`. *Superseded by M10d (Clear Glass), below.*
- **Props/types:** unchanged.
- **Variants:** Plans list, plan detail, revision detail, Notes tab and the docs offer.
- **States:**
  - **Default:** as above.
  - **Hover:** the text goes to `--color-text`. *Superseded by M10d (Clear Glass), below.*
  - **Focus-visible:** the 2 px `--color-focus` ring. *Superseded by M10d (Clear Glass), below.*
  - **Active:** the selected tab.
  - **Disabled:** Clear and Approve as now.
  - **Loading:** "Loading…" (`aria-live`).
  - **Empty:** the "No plans" and "No notes" texts.
  - **Error:** `role="alert"` in `--color-danger-text`. *Superseded by M10d (Clear Glass), below.*
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-focus`, `--color-mode-plan`, `--color-mode-build`, `--size-pane`, `--size-header`, `--size-row`, `--font-ui`, `--font-mono`, `--text-xs`, `--text-sm`, `--text-md`, `--space-1` to `--space-4` and `--radius-1`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** a fixed `--size-pane` column with its own vertical scroll at every viewport; long lines wrap.
- **Motion:** none.
- **Accessibility:** unchanged: tab roles and ←/→ between tabs (F8), focus return (F9), and agent text as text only (invariant 10).
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M6: Approve Build at the cap of 3 open Builds

Approve Build is disabled while 3 Builds of the project are open, and says why in words. Frozen in the M6 plan, task 1 (2026-12-12), for task 7. No token change.

- **File path:** `src/app/renderer/PlansPane.tsx` (the state type in `src/app/main/policy.ts`, `ProjectStateView`).
- **Base component:** reuse PlansPane's plan actions (`.plan-actions`).
- **Design delta (before → M6):**
  - **Approve Build:** enabled on a draft with tasks → disabled while the project's state carries `buildCap`.
  - **Reason:** none → a new muted line directly under the actions: "3 Builds of this project are open. Merge or discard one, then start this Build." The text comes from the main process (`buildCap`); the window never counts Builds on its own.
- **Props/types:** the pane receives `buildCap?: string` from the project state.
- **Variants:** capped and not capped. Approve revision… is not capped (a revision switches an existing Build).
- **States:**
  - **Default:** as today.
  - **Hover, focus-visible, active:** as `.button`.
  - **Disabled:** while capped, as well as the existing busy and no-tasks cases. Native `disabled`.
  - **Loading:** "Starting…" with `aria-busy`, unchanged.
  - **Empty:** not applicable.
  - **Error:** the approve error with `role="alert"`, unchanged. The cap reason is not an error and has no role.
- **Lifting the cap:** when a Build is merged or discarded, the pushed state drops `buildCap` and the button is enabled again with no reload.
- **Tokens:** `--color-text-muted`, `--text-sm`, `--space-1`, `--space-2`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the same at every width (a fixed `--size-pane` column); the reason wraps.
- **Motion:** none; `prefers-reduced-motion` not applicable.
- **Accessibility:** the button has `aria-describedby` pointing at the reason's `id`, so the reason is its accessible description. The disabled state is native `disabled`. The reason is visible text, not colour and not only a tooltip.
- **Verification viewports:** 900×600 and 1200×800, dark and light, plus the defaults 375, 768 and 1280 px wide.

## M8b: a Build's model and effort beside Approve Build

The model and effort a Build will run on, chosen before Approve Build. Frozen in the M8b plan (`m8b-conversations`), task T1 (2026-12-15), for T8. No token change. The native confirmation can't hold a picker, so the choice is made here and the confirmation names it.

- **File path:** `src/app/renderer/PlansPane.tsx` (in `PlanDetail`), rules in `app.css`.
- **Base component:** reuse `SessionPicker` from [SessionPanel](SessionPanel.md#sessionpicker).
- **Design delta (before → M8b):**
  - **Above the plan actions:** nothing → one line with the "Build model" and "Build effort" selects, for a draft that can be approved.
  - Approve Build, the cap reason and the approve error are unchanged.
- **Props/types:** `PlansPane` gains `models?: Partial<Record<"claude" | "codex", { id: string; label: string; efforts: string[] }[]>>`; `onApprove?(planId: string, model?: string, effort?: string): void`.
- **Variants:**
  - **A saved list for the plan's agent:** "Agent default" first, then the agent's models; the Effort select shows the chosen model's levels.
  - **No saved list:** one option, "Agent default", and a muted line "Start a <agent> session once to list its models."
  - **A revision for a Build:** no selects (Approve revision… switches an existing Build, which keeps its model).
- **States:**
  - **Default:** "Agent default" selected.
  - **Hover, focus-visible and active:** as the existing controls.
  - **Disabled:** while approving and while the Build cap holds, as Approve Build.
  - **Loading:** none: the lists come with the project state.
  - **Empty:** the no-list variant.
  - **Error:** the existing approve error line with `role="alert"`.
- **Tokens:** those of SessionPicker, plus `--space-3`.
- **Layout per breakpoint:** the selects sit on their own line above the Approve Build button, in the fixed `--size-pane` column; the same at every width. They wrap under each other when the line is too narrow.
- **Motion:** none.
- **Accessibility:** visible labels "Build model" and "Build effort"; the selects come before the button in tab order; native `select`.
- **Verification viewports:** 900×600 and 1280×800, light and dark.

## M8c: the planner's suggestion beside Approve Build

A model and effort the planner suggested with `request_build`, prefilled into the M8b selects. Frozen in the M8c plan (`m8c-proposal-cards`), task 2 (2026-12-16), for task 7. No token change.

- **File path:** `src/app/renderer/PlansPane.tsx` (in `PlanDetail`); the line reuses `.plan-choice-note` in `app.css`.
- **Base component:** reuse `SessionPicker` (the M8b selects) and the `.plan-choice-note` text style.
- **Design delta (M8b → M8c):**
  - **The selects' first value:** always "Agent default" → the suggested model and effort, when the suggested model is still in the agent's saved list.
  - **Under the selects:** nothing → one muted line, "Suggested by the planner: <model label> · <effort>", or "… <model label>" without an effort.
  - Approve Build, its native confirmation, the cap reason and the approve error are unchanged.
- **Props/types:** no new props. The suggestion arrives in `plan.buildRequest` as optional `model` and `effort`.
- **Variants:**
  - **A suggestion in the list:** prefilled selects and the line.
  - **No suggestion, or one no longer in the list:** as M8b; no line.
- **States:**
  - **Default:** the suggestion selected.
  - **Changed by the user:** the selects show the user's choice; the line stays, so the suggestion is still visible.
  - **Hover, focus-visible, active, disabled and error:** as M8b.
  - **Loading and empty:** none; the suggestion comes with the project state.
- **Tokens:** those `.plan-choice-note` already uses (`--text-xs`, and the muted colour of its parent). *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the line sits under the selects, full width of the `--size-pane` column, at every width.
- **Motion:** none.
- **Accessibility:** plain text, read after the selects; the selects keep their visible labels.
- **Agent text** (invariant 10): none. The model's label comes from Lokkit's saved list, never from the planner's text.
- **Verification viewports:** 900×600 and 1280×800, light and dark.

## M9b: the Agent select beside Approve Build

The agent that builds the plan, chosen with its model and effort, in one control shared with Home's [ApproveBuildCard](Chat.md#approvebuildcard-m9b). Frozen in the M9b plan (`m9b-home-work`), task 1 (2026-12-16), for task 6. No token change.

- **File path:** `src/app/renderer/PlansPane.tsx` (`ApproveBuild`, exported, used by `PlanDetail` and by Home's card), rules in `app.css`.
- **Base component:** the M8b `.plan-choice` block, its SessionPicker selects and the Approve Build button, moved into one component. The Agent select restyles the PlanHandoff card's Agent select (`.picker`).
- **Design delta (M8c → M9b):**
  - **The choice line:** "Build model", "Build effort" → "Agent", "Build model", "Build effort". *Superseded on 2026-12-27: one AgentPicker, [below](#lokkit-ui-2026-12-27).*
  - **The building agent:** fixed by the planner's request → the Agent select, starting on it.
  - Approve Build, its native confirmation (which already names the agent), the cap reason, the suggestion line and the approve error are unchanged.
- **Props/types:** `{ plan: PlanRecord; agent?: Cli; models?: ProjectStateView["models"]; connected: readonly Cli[]; approving?: string; error?: string; buildCap?: string; onApprove(planId: string, choice: { cli?: Cli; model?: string; effort?: string }): void }`.
- **Agent select:** the signed-in agents, plus the agent the planner requested, with Lokkit's labels ("Claude Code", "Codex"). It starts on the planner's request, else the planner's own agent. Changing it resets the model to "Agent default" and the effort with it.
- **Prefill:** the planner's suggested model and effort while the chosen agent is the one requested and its saved list still holds them, with the line "Suggested by the planner: …"; otherwise "Agent default". The project's planner default is not used for Builds.
- **Variants:** as M8b and M8c, plus the Agent select. A revision for a Build: no selects (unchanged).
- **States:**
  - **Default:** the requested agent and the suggestion, or "Agent default".
  - **Hover, focus-visible and active:** as the existing controls.
  - **Disabled:** while a Build is starting, while the Build cap holds, and Approve Build for a plan with no tasks.
  - **Loading:** "Starting…" with `aria-busy` on Approve Build.
  - **Empty:** the chosen agent has no saved list: "Agent default" alone and "Start a <agent> session once to list its models."
  - **Error:** the approve error with `role="alert"`.
- **Tokens:** those of SessionPicker and `.plan-choice`, and `--color-control-border` for the selects. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the three selects in one row that wraps, each with its label above, then the actions; in the `--size-pane` column they wrap under each other. The same at every width.
- **Motion:** none.
- **Accessibility:** visible labels "Agent", "Build model" and "Build effort"; native `select`s before the button in tab order.
- **Agent text** (invariant 10): none; every option label is Lokkit's or from Lokkit's saved list.
- **Verification viewports:** 900×600 and 1280×800, light and dark.

## M10a: a docs setup that waits (2026-12-19)

“Docs setup waits for the checkout” / “<name> is editing the checkout. The setup starts when its turn ends; nothing has changed yet.” / “Cancel setup”.

- **File path:** `src/app/renderer/BuildReview.tsx`, `src/app/renderer/PlansPane.tsx`, `src/app/renderer/App.tsx`, `src/app/renderer/app.css`
- **Base component:** reuse `BuildReview` and the Plans pane's docs setup line; the waiting block reuses the review's existing notice block
- **Design delta (redesign):** the review's action area while a merge waits: "Merging…" on the button → a notice block with a title, one line and a Cancel merge button, the action buttons disabled; the docs line while it waits: "Setting up…" → the same block with Cancel setup; all other states → unchanged
- **Props/types:** `BuildReview` gains `waiting?: { name: string }` and `onCancelMerge(): void`; the docs line gains `waiting?: { name: string }` and `onCancelSetup(): void`
- **Variants:** waiting for a conversation; waiting for another of Lokkit's own actions ("Lokkit is merging another Build. This merge starts when it ends; nothing has changed yet.")
- **States:** default (not waiting: as today); hover, focus-visible and active on the Cancel button as today's small buttons; disabled (Merge and Request changes while waiting); loading (after the wait: "Merging…" as today); empty none; error (a refusal after the wait shows as today's review error)
- **Tokens (by name):** `--color-warning-bg`, `--color-warning-text`, `--color-border`, `--color-control-border`, `--color-text`, `--color-focus`, `--text-sm`, `--space-2`, `--space-3`, `--radius-1` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the block spans the action area's width; the title and line stack, with the button under them; no change per viewport
- **Motion:** none
- **Accessibility:** the block is `role="status"`, so the wait is announced once; Cancel is a button of at least 24 × 24 px and takes focus when the wait starts only if Merge had it
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10b: Plans and notes, the library (2026-12-19)

Frozen in the M10b plan (`m10b-window`), task 1, for task 12. Matches the boards Main, PaneHidden, MinCollapse and Cleared. The right column becomes a read-only library of every plan and note in the project. It doesn't follow the selected conversation or worker. *Superseded on 2026-12-27: the plans of the conversation in view come first in each group, [below](#lokkit-ui-2026-12-27).* Every action on a plan moved to the planner's [WorkerModal](WorkerModal.md) Plan tab or the Build's row. Supersedes the sections above where they disagree.

- **File path:** `src/app/renderer/PlansPane.tsx`, `src/app/renderer/App.tsx` (visibility), `src/app/renderer/app.css`, `src/app/main/main.ts` (the View menu item)
- **Base component:** restyle `PlansPane`
- **Design delta (redesign):**
  - heading: tabs only → "Plans and notes", then the "Plans" and "Notes" tabs *Superseded on 2026-12-27: there are no tabs, [below](#lokkit-ui-2026-12-27).*
  - a plan row: "<Status> · saved <date> · <thread> · <done>/<total> tasks" → title, then "<state> · <conversation>", where state is the Build's words when the plan has a Build (Building · 3/7, Ready to review, Merged…), else the plan's ("Draft", "Build requested", "Asking you", "Planning…"); then "Open its Build" when the plan has a Build
  - a plan's detail actions (Approve Build with its selects, Clear, Restore, Approve revision…, Dismiss) → removed; opening a plan row opens the planner's WorkerModal on Plan (its own planner, else a read-only detail in place as today with "← Plans")
  - Notes: "This thread / All threads" select → removed; every note of the project, grouped by type as today, each with its conversation's name *Superseded on 2026-12-27: each note is under its plan, [below](#lokkit-ui-2026-12-27).*
  - "Show cleared (n)": cleared plans mixed in → a separate read-only list under the toggle; *Superseded on 2026-12-27: "Cleared" is a folded group, [below](#lokkit-ui-2026-12-27).* each cleared plan links "Open" to its planner's Plan tab, where Restore lives
  - narrow windows: a fixed column → hidden by default below 1,200 px; opened there it overlays the conversation's right side
- **Visibility:** pure `plansVisible(width, choice)`: `choice` is the user's last show or hide (`undefined` until they choose). With no choice, shown at 1,200 px and wider, hidden below, re-evaluated on resize. *Superseded on 2026-12-27: with no choice it is hidden at every width, [below](#lokkit-ui-2026-12-27).* A choice wins at any width until the window crosses 1,200 px again. "Hide plans and notes" / "Show plans and notes" in the conversation header, View → Show or Hide Plans and Notes (⌥⌘2) and ⇧F6 (show, then focus) set it.
- **Props/types:** `{ state: ProjectStateView; show?: { plan: string; at: number }; onOpenPlan(planId: string): void; onOpenBuild(buildId: string): void; overlay?: boolean; onClose?(): void }`; `activeThreadId`, `onApprove`, `onClear`, `onRestore` and the plan-change callbacks go
- **Variants:** column (≥ 1,200 px); overlay (< 1,200 px, opened); Plans tab; Notes tab; cleared list shown or hidden
- **States:** default; hover; focus-visible 2 px ring; active (selected tab); disabled none; loading (a plan detail loading, as today); empty ("No plans yet." / "No notes yet."); error (as today)
- **Tokens (by name):** `--color-bg`, `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-scrim` (no scrim on the overlay; the overlay has a 1 px `--color-border` left edge on `--color-bg`), `--size-pane`, `--text-xs`, `--text-sm`, `--text-md`, `--space-1` to `--space-4`, `--radius-2` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** ≥ 1,200 px: the third grid column, `--size-pane`. < 1,200 px: hidden; opened, an `--size-pane` wide panel positioned over the right of the centre column, full height, above the conversation; at 900×600 with it hidden the conversation keeps about 610 px
- **Motion:** none
- **Accessibility:** `aside aria-label="Plans and notes"`; tabs as today; the overlay closes with Esc and returns focus to what opened it; links are buttons with text; no Approve anywhere in it (rule: the library and the counts carry no Approve)
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10d: Clear Glass (2026-12-20)

Plans and notes in Clear Glass. Frozen in the M10d plan (`m10d-clear-glass`), task 2 (2026-12-20). Look only: copy, labels, behaviour, keyboard, layout logic and structure are unchanged. A line above marked *Superseded by M10d (Clear Glass), below.* is superseded for its look only; its words and behaviour stand. See the [design README](../README.md#direction-clear-glass).

- **File path:** the PlansPane rules in `src/app/renderer/app.css`; `src/app/renderer/PlansPane.tsx` only if a class is needed.
- **Base component:** restyle PlansPane: the column and its overlay, the heading, the tabs, the plan and note cards, "Open its Build", the cleared list, the read-only plan detail, and the M10a docs-setup wait.
- **Design delta (Signal → Clear Glass):**
  - **Column:** a 360 px column split from the centre by a `--color-border` line → a glass pane (as the [App shell](OpenProject.md#m10d-clear-glass-2026-12-20)), `--size-pane` 340 px.
  - **Heading "Plans and notes":** → `--type-title`.
  - **Tabs:** a 2 px `--color-mode-plan` underline → as the [WorkerModal](WorkerModal.md#m10d-clear-glass-2026-12-20)'s tabs: `--type-body-strong` in `--ink-muted`; the selected tab `--ink` with a 2 px `--ink` underline; a 1 px `--glass-stroke` hairline under the tablist. Height unchanged (`--size-header`).
  - **Plan and note cards:** `--size-row` rows and `--color-border` boxes → inset glass cards: 1 px `--glass-stroke`, `--radius-lg`, no fill, no sheen, padded as the [Chat](Chat.md#m10d-clear-glass-2026-12-20) cards.
  - **Card title:** `--text-md` semibold → `--type-body-strong`.
  - **Meta and dates** ("<state> · <conversation>", a note's conversation and time): `--text-xs` muted → `--type-caption`, `--ink-muted`.
  - **Notes headings:** `--text-xs` semibold muted → `--type-caption`, `--ink-muted`.
  - **"Open its Build" and "Open":** → underlined `--ink` text links, at least `--size-control` high.
  - **Progress and done marks:** `--color-mode-build` → `--build`, always with the words.
  - **"← Plans" and "Show cleared (n)":** as Button.
  - **Overlay below 1,200 px:** `--color-bg` with a 1 px `--color-border` left edge → a float pane: `--glass-fill-modal` over `--ambient-base` with the sheen, 1 px `--glass-stroke`, `--shadow-modal`, `--radius-lg`. Still no scrim.
  - **Header toggle** ("Hide plans and notes" / "Show plans and notes", in the conversation header): a quiet Button.
  - **Docs setup wait** (M10a): the warning block → the Alert in `--attention`: 1 px `--attention` border on `--attention-tint`, the title in `--attention`; Cancel setup a Button.
  - **Errors:** `--color-danger-text` → `--danger`.
  - **Motion:** none → card hover fills fade over `--duration-fade` with `--ease-out`; nothing moves under `prefers-reduced-motion`. The overlay opens without motion.
- **Tokens:** `--glass-fill`, `--glass-fill-strong`, `--glass-fill-modal`, `--glass-sheen`, `--glass-edge`, `--glass-stroke`, `--shadow-glass`, `--shadow-modal`, `--ambient-base`, `--ink`, `--ink-muted`, `--build`, `--attention`, `--attention-tint`, `--danger`, `--focus`, `--surface-solid`, `--surface-solid-raised`, `--type-title`, `--type-body-strong`, `--type-caption`, `--radius-lg`, `--size-pane`, `--size-header`, `--size-control`, `--space-2` to `--space-4`, `--duration-fade` and `--ease-out`, plus Button's.
- **States:**
  - **Default:** as above.
  - **Hover:** a card that opens something → `--glass-fill-strong`; a tab's text → `--ink`; buttons as Button.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on tabs, cards, links and buttons.
  - **Active:** the selected tab.
  - **Disabled:** none in the library.
  - **Loading:** "Loading…" in `--ink-muted`.
  - **Empty:** "No plans yet." / "No notes yet." in `--ink-muted`.
  - **Error:** `--danger` with `role="alert"`.
- **Reduce transparency:** the column → `--surface-solid`; the overlay (float) → `--surface-solid-raised`; a hovered card → `--surface-solid-raised`; the cards stay clear; buttons as Button.
- **Boards:** Main, PaneHidden, MinCollapse, Cleared and Reduced, each with its `Light-*` twin. The overlay has no board of its own.
- **The plan detail's body `pre`:** `--color-surface` with a `--color-border` box and `--radius-1` → no fill and no box: plan text on its pane, `--ink`, its font and wrapping unchanged (decided in the build, 2026-12-21: it is not code, and a box would add a fill layer, legibility rule 2).
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

## Lokkit UI (2026-12-27)

Frozen in the Lokkit UI plan (`p-2e712184b8fb`), task 3 (2026-12-27), from the handoff in [`reference/lokkit-ui/`](../reference/lokkit-ui/README.md). Everything not named here stays as above.

### Approve Build: "Build with"

- **The choice line:** "Build with" (`--type-caption`, `--ink-muted`) and the bordered [AgentPicker](AgentPicker.md), on one line that wraps; the caption describes the button. Under it, "Suggested by the planner: ‹model› · ‹effort›" when there is a suggestion. Then Approve Build, the cap reason and the error, unchanged. *The button's label and its layout in the worker window are superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
- It offers the signed-in agents plus the one the planner asked for. With none: "No agent signed in", disabled.
- Choosing sends nothing. Only Approve Build sends the request, with the fields it had before; the native confirmation doesn't change.

### Plans and notes: one list, hidden at the start (step 4)

Matches `plans-and-notes.png`. Supersedes M10b's tabs, "follows no selection" and "shown at 1,200 px".

- **Hidden** when a window opens, at every width. The header's button, ⌥⌘2, ⇧F6 and File → Set Up Engineering Docs… show it. Crossing 1,200 px hides it again (D12). The choice isn't saved. A new project finds the docs offer in the File menu, or once the pane is open.
- **Groups**, in this order, each heading in `--type-caption`, `--ink-muted`, with its count; an empty group isn't drawn:

| Group | Plans | At the start |
|---|---|---|
| Needs you | Any plan whose item the conversations' needs-you count includes | Open, can't fold |
| In progress | Other active plans: Building, Paused, or answered and working again | Open, can't fold |
| Drafts | Other drafts | Open, can't fold |
| Done | Completed | Folded |
| Cleared | Cleared, replaced versions included | Folded |
| Notes without a plan | Notes with no plan (below) | Folded |

- **Which plans need the user** (handoff 6.3) comes from what the conversation list counts, so the two can't disagree:

| Item that needs the user and isn't answered | Its plan |
|---|---|
| A Build | The Build's plan |
| A Build to approve | That plan |
| A planner | Its latest plan; with none yet, it isn't in the list (D11): its row in the chat shows it |

- **Order inside a group:** the plans of the conversation in view first, then the newest.
- **A plan's row,** in the group's inset card (1 px `--glass-stroke`, `--radius-lg`), split by hairlines: the title (`--type-body-strong`, wraps), then "‹state› · ‹conversation›" (`--type-caption`, `--ink-muted`; the state in `--attention` when it needs the user). Then the [task bar](Chat.md#lokkit-ui-2026-12-27) while its Build runs, then "2 notes". A plan with a Build has the `hammer` button, "Open its Build".
- **The state** is the plan's words as before. A plain draft whose planner waits for the user reads "Asking you" or "Plan ready" in place of "Draft".
- **Pressing the row** opens the plan as before: its planner's window, or, with no planner, the plan in place with "← Plans".
- **Which notes belong to a plan** (handoff 6.4): a note saved by a Build goes to the Build's plan; one saved by a planner to that planner's latest plan, so it moves when a revision replaces it; anything else is a note without a plan.
- **A plan's notes** are under a fold button, "2 notes" (named "2 notes on ‹title›"); no notes, no button. A note reads "‹Type› · ‹when›" in `--type-caption`, `--ink-muted`, then its text, newest first. A note without a plan also names its conversation, this conversation's first.
- **Read-only:** no Approve, Clear, Restore or Merge anywhere in the list. Titles and notes are plain text (invariant 10). What is folded isn't saved.
- **`NoteGroups`** stays for the planner's Notes tab.
- **States:** default; hover (the title underlined; a fold's text `--ink`); focus-visible (2 px `--focus`, offset 2 px); active as hover; folded and open; empty "No plans or notes yet."; error (`state.error`, as before); loading and disabled none.
- **Focus:** ⇧F6 goes to the first plan's row, else the first fold button, else the pane. "← Plans" returns to the plan's row, opening its folded group first.
- **Layout:** `--size-pane` wide; the list scrolls inside; long titles wrap and never widen the pane. From 1,200 px a column; below, a float pane over the chat with the `x`, "Hide plans and notes". Escape closes it there and returns the focus.
- **Motion:** a fold's `chevron-right` turns a quarter over `--duration-fade` with `--ease-out`; it doesn't move under `prefers-reduced-motion`.
- **Accessibility:** each group is a `section` named by its `h3`; folds are buttons with `aria-expanded`, at least `--size-control` high.
- **Tokens:** `--size-pane`, `--glass-stroke`, `--radius-lg`, `--radius-sm`, `--ink`, `--ink-muted`, `--attention`, `--build`, `--focus`, `--size-control`, `--size-icon-line`, `--type-body`, `--type-body-strong`, `--type-caption`, `--space-1` to `--space-4`, `--duration-fade` and `--ease-out`.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

## Worker window (2026-12-27)

Frozen in the worker window plan (`p-e0c76082914d`), task 2 (2026-12-27), for tasks 7 and 8, from the handoff in [`reference/worker-window/`](../reference/worker-window/README.md) (pictures `07`, `08`, `10`, `11`, `16`, `19`).

- **"Approve Build…"** wherever `ApproveBuild` appears: the window's Plan bar, `PlanCard` in the chat, the conversation's work row and the Plans pane (D7). "Starting…" while it runs. It opens the native confirmation, as before; `approveChoice` and what it sends are unchanged (invariants 1 and 9).
- **The bar layout** (`bar?: boolean`, its other props unchanged): the cap's reason, "Suggested by the planner" and errors (`p.error`) above one line of "Build with", the picker and **Approve Build…** (primary). At every width the messages sit above and the action line is one row; at 900×600 the picker shrinks before the buttons wrap. In the window's foot bar, with no height cap and no scroll. Disabled for the cap, no tasks or no agent, with the reason linked by `aria-describedby`.
- **The window's plan view** is `WorkerPlan` ([WorkerModal](WorkerModal.md#worker-window-2026-12-27)): it replaces `PlanDetail`'s use in the window. `PlanDetail` stays as the Plans pane's read-only view.
- **Clear draft and Restore:** inline buttons → Clear draft in the window's "…" while the Plan tab shows a draft; Restore in the Plan tab's bar when the plan is cleared (D9).
- **A plan change in the window:** Kept, Added and Removed lists with buttons inline → one sentence ("Adds N task(s). Removes N task(s). The N finished task(s) stay as they are.", each only when non-zero), with Dismiss and **Approve revision…** (primary) on the right; only Dismiss with no revised plan yet.
- **Variants:** Build requested; approvable without a request; capped (reason, button off); starting; error; revision with its sentence; plan change without a revision; cleared (Restore).
- **States:** default; hover (buttons as today); focus-visible (`--focus`); active; disabled (as above); loading ("Starting…", "Approving…", "Dismissing…"); empty (no bar); error (`p.error` in the bar).
- **Tokens:** `--glass-stroke`, `--type-body`, `--type-caption`, `--ink-muted`, `--danger`, `--space-3`, `--space-4`, `--space-6`, plus AgentPicker's and Button's.
- **Motion:** none new.
- **Accessibility:** the buttons keep their words; a native confirmation follows Approve Build…, Approve revision… and Discard; the bar's text is plain.
- **Verification viewports:** 900×600 and 1440×900, in light, dark and Reduce transparency.

### Cleanup (2026-12-28)

Worker window plan, task 12. `PlanDetail` is only the Plans pane's read-only view: its window path (`inModal`), its Approve Build, Clear and Restore, and their props are removed, and "← Plans" always shows. `ApproveBuild` loses its `children` slot (the Plans pane's Clear was its only user); `PlanCard`, the work row and the window's Plan bar keep it.

## Orders (2026-12-27)

Frozen in the Orders plan (`p-5f7496e2275b`), task 2 (2026-12-27), from the handoff's section 6.2 ([`reference/orders/`](../reference/orders/README.md)). Everything not named here stays as above.

- **The state words** (`planStatus`) are the rows' and the worker window's: a Build that is ready to review reads "Done" with an order in `open`, `next` or `checks`, "Waiting for you" with one in `waits`, and stays "Ready to review" with a stopped one.
- **Needs you:** a plan whose item has an order in `waits` or `stopped` is in "Needs you"; one whose order is `open`, `next` or `checks` isn't, because the conversations' count leaves it out.
- **No order line** here: the list stays read-only, with no Cancel order.
- **Tokens, layout, motion:** unchanged.

## A single order waits for its branch (2026-12-30)

Frozen in the plan "Git pane, piece 2" (`p-4000c2c089f0`), task 2 (2026-12-30). Everything not named here stays as above.

- **The state words** (`planStatus`): a Build that is ready to review reads "Waiting for you" with an order in `away` or `dirty` ([OrderLine](OrderLine.md#a-single-order-waits-for-its-branch-2026-12-30)), as with one in `waits`.
- **Needs you:** a plan whose item has an order in `away` or `dirty` is in "Needs you", ranked as one in `waits`.
- **No order line** here, as before. Tokens, layout and motion are unchanged.

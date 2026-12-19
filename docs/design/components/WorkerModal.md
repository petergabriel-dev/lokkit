# WorkerModal

A planner or a Build, opened in a large modal over the window so the user's attention is on that worker. The conversation stays where it was underneath. Frozen in the M10b plan (`m10b-window`), task 1 (2026-12-19), for tasks 9, 10 and 11. Matches the boards PlannerPlan, BuildReview, Bubble, Revision, Confirm and Cleared. Adds no token.

## M10b: the worker modal (2026-12-19)

- **File path:** `src/app/renderer/WorkerModal.tsx`, opened from `src/app/renderer/App.tsx`, rules in `src/app/renderer/app.css`
- **Base component:** new, on the native `<dialog>` pattern of `DefaultsDialog.tsx` (`showModal()`, `.dialog::backdrop` in `--color-scrim`); reuses `SessionPanel`, `Transcript`, the plan detail and `ApproveBuild` from `PlansPane.tsx`, and `BuildReview`
- **Design delta (redesign):** new. A worker used to replace the centre column; it now opens here.
- **When it opens:** a row's Open (Chat), Open review (Review), Read the plan (Plan), Show changes (Plan & tasks), the library's "Open its Build" (Build, Chat) or a plan row (Plan). One worker at a time: a modal never opens another modal. The native confirmations (Approve Build, Approve revision, Merge, Discard) are the only dialogs above it.
- **Header:**
  - line 1: the kind chip ("Planner" violet or "Build" green), the state in words (Planning…, Asking you, Build requested, Building · 3/7, Paused, Needs you, Plan change, Ready to review, Merged, Discarded, Ended), and "· from <conversation>" in `--color-text-muted`
  - line 2: the title, `--text-md` semibold, one line, ending in an ellipsis
  - right: "<n> others need you" (only when n > 0; "1 other needs you" for one), a quiet chip in `--color-warning-bg`/`--color-warning-text`, then "Close"
  - a Build adds, before the count: "Stop" (while its session runs; ends the session, which pauses the Build, no confirmation), "Resume" (while paused), "Discard" (while active; the native confirmation). Each shows only when it applies.
- **Tabs:**
  - **Planner:** Chat · Plan · Notes
    - **Chat:** the planner's live `SessionPanel` with its own composer; for a closed or ended planner, its saved transcript read-only (the window's `thread:log`), with "This planner has ended." in place of the composer.
    - **Plan:** the planner's latest plan: title, "<Status> · <Build requested>", the tasks, the body. While a Build is requested, `ApproveBuild` (Agent, Build model, Build effort, Approve Build) beside "Clear draft"; a cleared plan shows "Restore". With no plan yet: "No plan yet. The planner saves one when it's ready."
    - **Notes:** that planner's notes, grouped by type, as the library shows them.
  - **Build:** Chat · Plan & tasks · Review
    - **Chat:** the Build's live `SessionPanel`, or its saved transcript read-only when not running.
    - **Plan & tasks:** the plan's tasks, each with ✓ and its commit when done; while a revision waits: the Build's reason, then the revision's tasks in words as "Kept", "Added" and "Removed" lists, "Approve revision…" (native confirmation) and "Dismiss".
    - **Review:** [BuildReview](BuildReview.md#m10b-the-review-in-the-workermodal-2026-12-19).
- **Ended workers:** a merged or discarded Build, or an ended planner, opens read-only: no composer, no header actions; its state in words.
- **The bubble:** "<n> others need you" toggles a popover under it listing each waiting item as "<conversation> · <Planner|Build> · <title> · <state>", grouped by conversation. It only informs: no item is a button, and it switches nothing. Esc or a second click closes it.
- **Props/types:** `{ worker: { kind: "planner"; session?: string; thread: string } | { kind: "build"; build: string }; tab: WorkerTab; others: readonly WaitingItem[]; state: ProjectStateView; …the existing panel, review and approve callbacks; onTab(tab): void; onClose(): void }`, where `WorkerTab = "chat" | "plan" | "notes" | "tasks" | "review"`
- **Variants:** planner (live, closed with saved thread, ended); Build (running, paused, needs you, revision waiting, ready, merged, discarded)
- **States:** default; hover; focus-visible 2 px ring on tabs, buttons and inside panels; active (selected tab: `--color-text` with a 2 px bottom rule in `--color-text`); disabled (header actions while one runs, with `aria-busy`); loading ("Loading…" while a log or plan loads); empty (as each tab says above); error (a refusal under the header in `--color-danger-text`, `role="alert"`)
- **Tokens (by name):** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-scrim`, `--color-focus`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-mode-plan`, `--color-mode-plan-tint`, `--color-mode-build`, `--color-mode-build-tint`, `--font-ui`, `--text-xs`, `--text-sm`, `--text-md`, `--space-1` to `--space-6`, `--radius-2`
- **Layout per breakpoint:** the dialog is inset `--space-6` from the window on every side (so at 900×600 it is 852×552), `--color-bg` with a 1 px `--color-border` and `--radius-2`; header, then tabs, then the tab panel filling the rest and scrolling on its own. The same at every viewport.
- **Motion:** none; `prefers-reduced-motion` not applicable
- **Accessibility:** the dialog has `aria-labelledby` its title; focus moves to the selected tab on open and stays inside (native modal); Esc closes the bubble if open, else the modal; Close and Esc return focus to the control that opened it; tabs are `role="tablist"`/`tab`/`tabpanel` with Left/Right/Home/End; F6 and ⇧F6 do nothing while it is open; every state is in words
- **Agent text** (invariant 10): titles, plan bodies, notes, the Build's reason and the transcript are plain text as elsewhere; every label is Lokkit's
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

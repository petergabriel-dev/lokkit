# WorkerModal

A planner or a Build, opened in a large modal over the window so the user's attention is on that worker. The conversation stays where it was underneath. Frozen in the M10b plan (`m10b-window`), task 1 (2026-12-19), for tasks 9, 10 and 11. Matches the boards PlannerPlan, BuildReview, Bubble, Revision, Confirm and Cleared. Adds no token.

## M10b: the worker modal (2026-12-19)

- **File path:** `src/app/renderer/WorkerModal.tsx`, opened from `src/app/renderer/App.tsx`, rules in `src/app/renderer/app.css`
- **Base component:** new, on the native `<dialog>` pattern of `DefaultsDialog.tsx` (`showModal()`, `.dialog::backdrop` in `--color-scrim`); reuses `SessionPanel`, `Transcript`, the plan detail and `ApproveBuild` from `PlansPane.tsx`, and `BuildReview` *Superseded by M10d (Clear Glass), below.*
- **Design delta (redesign):** new. A worker used to replace the centre column; it now opens here.
- **When it opens:** a row's Open (Chat), Open review (Review), Read the plan (Plan), Show changes (Plan & tasks), the library's "Open its Build" (Build, Chat) or a plan row (Plan). One worker at a time: a modal never opens another modal. The native confirmations (Approve Build, Approve revision, Merge, Discard) are the only dialogs above it.
- **Header:**
  - line 1: the kind chip ("Planner" violet or "Build" green), the state in words (Planning…, Asking you, Build requested, Building · 3/7, Paused, Needs you, Plan change, Ready to review, Merged, Discarded, Ended), and "· from <conversation>" in `--color-text-muted` *Superseded by M10d (Clear Glass), below.*
  - line 2: the title, `--text-md` semibold, one line, ending in an ellipsis *Superseded by M10d (Clear Glass), below.*
  - right: "<n> others need you" (only when n > 0; "1 other needs you" for one), a quiet chip in `--color-warning-bg`/`--color-warning-text`, then "Close" *Superseded by M10d (Clear Glass), below.*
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
- **Ended workers:** a merged or discarded Build, or an ended planner, opens read-only: no composer, no header actions; its state in words. The §28 fixes, below, give an ended planner Resume.
- **The bubble:** "<n> others need you" toggles a popover under it listing each waiting item as "<conversation> · <Planner|Build> · <title> · <state>", grouped by conversation. It only informs: no item is a button, and it switches nothing. Esc or a second click closes it.
- **Props/types:** `{ worker: { kind: "planner"; session?: string; thread: string } | { kind: "build"; build: string }; tab: WorkerTab; others: readonly WaitingItem[]; state: ProjectStateView; …the existing panel, review and approve callbacks; onTab(tab): void; onClose(): void }`, where `WorkerTab = "chat" | "plan" | "notes" | "tasks" | "review"`
- **Variants:** planner (live, closed with saved thread, ended); Build (running, paused, needs you, revision waiting, ready, merged, discarded)
- **States:** default; hover; focus-visible 2 px ring on tabs, buttons and inside panels; active (selected tab: `--color-text` with a 2 px bottom rule in `--color-text`); disabled (header actions while one runs, with `aria-busy`); loading ("Loading…" while a log or plan loads); empty (as each tab says above); error (a refusal under the header in `--color-danger-text`, `role="alert"`) *Superseded by M10d (Clear Glass), below.*
- **Tokens (by name):** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-scrim`, `--color-focus`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-mode-plan`, `--color-mode-plan-tint`, `--color-mode-build`, `--color-mode-build-tint`, `--font-ui`, `--text-xs`, `--text-sm`, `--text-md`, `--space-1` to `--space-6`, `--radius-2` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the dialog is inset `--space-6` from the window on every side (so at 900×600 it is 852×552), `--color-bg` with a 1 px `--color-border` and `--radius-2`; header, then tabs, then the tab panel filling the rest and scrolling on its own. The same at every viewport. *Superseded by M10d (Clear Glass), below.*
- **Motion:** none; `prefers-reduced-motion` not applicable
- **Accessibility:** the dialog has `aria-labelledby` its title; focus moves to the selected tab on open and stays inside (native modal); Esc closes the bubble if open, else the modal; Close and Esc return focus to the control that opened it; tabs are `role="tablist"`/`tab`/`tabpanel` with Left/Right/Home/End; F6 and ⇧F6 do nothing while it is open; ⌘W closes it and ends nothing, and Session → Stop and Switch act on its worker, never on the conversation behind it (L28); every state is in words
- **Agent text** (invariant 10): titles, plan bodies, notes, the Build's reason and the transcript are plain text as elsewhere; every label is Lokkit's
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10d: Clear Glass (2026-12-20)

The worker modal in Clear Glass. Frozen in the M10d plan (`m10d-clear-glass`), task 2 (2026-12-20). Look only: copy, labels, behaviour, keyboard, layout logic and structure are unchanged. A line above marked *Superseded by M10d (Clear Glass), below.* is superseded for its look only; its words and behaviour stand. See the [design README](../README.md#direction-clear-glass).

- **File path:** `src/app/renderer/app.css` (the `.worker-modal` rules); `src/app/renderer/WorkerModal.tsx` only if a class is needed.
- **Base component:** restyle WorkerModal: the pane, its backdrop, header, tabs, tab panel and the "others need you" bubble.
- **Design delta (Signal → Clear Glass):**
  - **Pane:** `--color-bg` with a 1 px `--color-border` → modal glass: `--glass-fill-modal` with `--glass-sheen`, 1 px `--glass-stroke`, `--shadow-modal`. *Superseded on 2026-12-27: the pane is solid, [below](#lokkit-ui-2026-12-27).*
  - **Radius:** `--radius-2` → `--radius-xl`.
  - **Size:** inset `--space-6` on every side → `min(100%, --size-modal)` wide (920 px), centred; still inset `--space-6` from the window.
  - **Padding:** header and tab panel → `--space-6`.
  - **Backdrop:** `--color-scrim` → `--scrim`.
  - **Header:** a `--color-surface` band with a `--color-border` line → no fill of its own, on the modal pane.
  - **Kind chip:** mode colour on its tint → Badge: "Planner" `--planner` on `--planner-tint`, "Build" `--build` on `--build-tint`, `--radius-pill`, `--type-caption`.
  - **State and "· from <conversation>":** `--color-text-muted` → `--type-caption`; the state `--ink`, the "from" part `--ink-muted`.
  - **Title:** `--text-md` semibold → `--type-heading`, one line, ellipsis.
  - **"<n> others need you":** a chip in `--color-warning-bg` and `--color-warning-text` → still a button, its words in the attention Badge (`--attention` on `--attention-tint`, `--radius-pill`, `--type-caption`), at least `--size-control` high.
  - **Header actions:** Close a quiet Button; *(superseded on 2026-12-27: an icon button, [below](#lokkit-ui-2026-12-27))* Stop and Resume Buttons; Discard the danger Button.
  - **Tabs:** `--color-text` with a 2 px `--color-text` rule → `--type-body-strong` in `--ink-muted`; the selected tab `--ink` with a 2 px `--ink` underline; a 1 px `--glass-stroke` hairline under the tablist.
  - **Tab panel:** no fill of its own; cards inside it (commits, notes, questions, the plan) are inset glass, as [Chat](Chat.md#m10d-clear-glass-2026-12-20).
  - **Bubble:** → a float pane: `--glass-fill-modal` over `--ambient-base` with the sheen, 1 px `--glass-stroke`, `--shadow-modal`, `--radius-lg`, `--space-3` padding. Each item on `--glass-fill` with `--radius-sm`; its state `--type-caption`.
  - **Errors:** `--color-danger-text` → `--danger`.
  - **Motion:** none → the modal fades in and lifts 8 px over `--duration-modal` (200 ms) with `--ease-out`; nothing moves under `prefers-reduced-motion`. The bubble doesn't move.
- **Tokens:** `--glass-fill`, `--glass-fill-modal`, `--glass-sheen`, `--glass-edge`, `--glass-stroke`, `--shadow-modal`, `--scrim`, `--ambient-base`, `--ink`, `--ink-muted`, `--planner`, `--planner-tint`, `--build`, `--build-tint`, `--attention`, `--attention-tint`, `--danger`, `--focus`, `--surface-solid`, `--surface-solid-raised`, `--type-heading`, `--type-body-strong`, `--type-caption`, `--radius-pill`, `--radius-sm`, `--radius-lg`, `--radius-xl`, `--size-modal`, `--size-control`, `--space-3`, `--space-6`, `--duration-modal` and `--ease-out`, plus Button's.
- **States:**
  - **Default:** as above.
  - **Hover:** buttons as Button; a tab's text goes to `--ink`.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on tabs, buttons and inside panels.
  - **Active:** the selected tab, `--ink` with its 2 px `--ink` underline.
  - **Disabled:** header actions while one runs, as Button, with `aria-busy`.
  - **Loading:** "Loading…" in `--ink-muted`.
  - **Empty:** each tab's empty text in `--ink-muted`.
  - **Error:** the refusal under the header in `--danger`, `role="alert"`.
- **Reduce transparency:** the pane (modal) → `--surface-solid-raised`; the bubble (float) → `--surface-solid-raised`, its items `--surface-solid`; buttons as Button; inset cards stay clear; the `--scrim` stays.
- **Boards:** PlannerPlan, BuildReview, Bubble, Revision, Confirm (the window behind the native sheet), Cleared and MergeRefused, each with its `Light-*` twin.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

## §28 fixes (2026-12-22)

Frozen in the §28 plan (`lokkit-live-26`), task 1 (2026-12-22). Each line names its finding in the [live-session checklist](../../checklists/live-sessions.md), section 28. Everything not named here stays as above. No new token, no motion.

- **End planner (L29):** a planner's header has "End planner" (a Button, left of Close) while its session runs, the starting one included. It ends that planner's session and nothing else: not the conversation, another planner or a Build. There is no confirmation, since the planner can be resumed. While it ends, the button reads "Ending…" with `aria-busy`. The modal stays open on the saved transcript, and focus moves to Resume.
- **Resume a planner (L29):** a planner that ended or was closed, with a saved conversation, has "Resume" in the same place. It resumes in this modal, once; "Resuming…" with `aria-busy` while it starts; a refusal shows under the header with `role="alert"` and leaves Resume there, focused.
- **Hide or end:** ⌘W, Escape and Close hide the modal and end nothing, as above. Only End planner ends a planner.
- **States:** live (End planner), ending, ended or closed with a saved conversation (Resume), resuming, refused, and closed with nothing saved (neither button).
- **Accessibility:** both are native buttons of at least `--size-control`. "Planner ended." is announced once.

## Lokkit UI (2026-12-27)

Frozen in the Lokkit UI plan (`p-2e712184b8fb`), task 3 (2026-12-27), from the handoff in [`reference/lokkit-ui/`](../reference/lokkit-ui/README.md). Everything not named here stays as above.

- **The pane is solid:** `--ambient-base` is its last background layer, under `--glass-fill-modal` and the sheen, as a float pane has. Nothing behind it reads through. The same for every dialog (`.dialog`); the `--scrim` stays.
- **Close:** `x`, a quiet [IconButton](Icon.md) named "Close". End planner, Stop, Resume and Discard keep their words.
- **A picker or tooltip inside it** is in the top layer: the first Escape closes only that, the next one the window.
- **Its column** isn't centred: the conversation's widths are the main window's only.
- **Motion:** unchanged.
- **Verification viewports:** as above.

## Orders (2026-12-27)

Frozen in the Orders plan (`p-5f7496e2275b`), task 2 (2026-12-27), from the handoff in [`reference/orders/`](../reference/orders/README.md) (pictures `01`–`06`, `12`, `13`, `15`–`18`, `20`, `21`). Everything not named here stays as above; the worker-window redraw owns the rest.

- **The order line:** an [OrderLine](OrderLine.md) between the header and the tabs, on every tab: header → `.worker-error` (the refusal first) → order line → tabs. Margins `0 var(--space-6) var(--space-2)`. No order, no line.
- **The user's message:** the window shows “‹said›” beside the words, for every phase that has no text of its own (`open`, `next`, `checks`).
- **Focus:** after Cancel order or Open conversation removes the line, focus goes to the selected tab. Open conversation also closes the window.
- **The header's state word** (handoff 6.2): a Build that is ready to review reads "Done" with an order in `open`, `next` or `checks`, and "Waiting for you" with one in `waits`. With a stopped order it stays "Ready to review". Other states don't change.
- **Native confirmations** on Approve Build, Merge and Discard are unchanged, with or without an order.
- **Tokens:** OrderLine's, plus `--space-6` and `--space-2` for its margins.
- **Motion:** OrderLine's only.
- **Verification viewports:** 900 × 600 and 1440 × 900, dark and light, Reduce transparency and Reduce motion.

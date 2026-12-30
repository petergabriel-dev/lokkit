# WorkerModal

A planner or a Build, opened in a large modal over the window so the user's attention is on that worker. The conversation stays where it was underneath. Frozen in the M10b plan (`m10b-window`), task 1 (2026-12-19), for tasks 9, 10 and 11. Matches the boards PlannerPlan, BuildReview, Bubble, Revision, Confirm and Cleared. Adds no token.

## M10b: the worker modal (2026-12-19)

- **File path:** `src/app/renderer/WorkerModal.tsx`, opened from `src/app/renderer/App.tsx`, rules in `src/app/renderer/app.css`
- **Base component:** new, on the native `<dialog>` pattern (`showModal()`, `.dialog::backdrop` in `--color-scrim`); reuses `SessionPanel`, `Transcript`, the plan detail and `ApproveBuild` from `PlansPane.tsx`, and `BuildReview` *Superseded by M10d (Clear Glass), below.*
- **Design delta (redesign):** new. A worker used to replace the centre column; it now opens here.
- **When it opens:** a row's Open (Chat), Open review (Review), Read the plan (Plan), Show changes (Plan & tasks), the library's "Open its Build" (Build, Chat) or a plan row (Plan). One worker at a time: a modal never opens another modal. The native confirmations (Approve Build, Approve revision, Merge, Discard) are the only dialogs above it.
- **Header:**
  - line 1: the kind chip ("Planner" violet or "Build" green), the state in words (Planning…, Asking you, Build requested, Building · 3/7, Paused, Needs you, Plan change, Ready to review, Merged, Discarded, Ended), and "· from <conversation>" in `--color-text-muted` *Superseded by M10d (Clear Glass), below.* *Superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
  - line 2: the title, `--text-md` semibold, one line, ending in an ellipsis *Superseded by M10d (Clear Glass), below.* *Superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
  - right: "<n> others need you" (only when n > 0; "1 other needs you" for one), a quiet chip in `--color-warning-bg`/`--color-warning-text`, then "Close" *Superseded by M10d (Clear Glass), below.* *Superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
  - a Build adds, before the count: "Stop" (while its session runs; ends the session, which pauses the Build, no confirmation), "Resume" (while paused), "Discard" (while active; the native confirmation). Each shows only when it applies. *Superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
- **Tabs:**
  - **Planner:** Chat · Plan · Notes
    - **Chat:** the planner's live `SessionPanel` with its own composer; for a closed or ended planner, its saved transcript read-only (the window's `thread:log`), with "This planner has ended." in place of the composer.
    - **Plan:** the planner's latest plan: title, "<Status> · <Build requested>", the tasks, the body. While a Build is requested, `ApproveBuild` (Agent, Build model, Build effort, Approve Build) beside "Clear draft"; a cleared plan shows "Restore". With no plan yet: "No plan yet. The planner saves one when it's ready." *Superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
    - **Notes:** that planner's notes, grouped by type, as the library shows them. *Superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
  - **Build:** Chat · Plan & tasks · Review
    - **Chat:** the Build's live `SessionPanel`, or its saved transcript read-only when not running.
    - **Plan & tasks:** the plan's tasks, each with ✓ and its commit when done; while a revision waits: the Build's reason, then the revision's tasks in words as "Kept", "Added" and "Removed" lists, "Approve revision…" (native confirmation) and "Dismiss". *Superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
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
  - **Size:** inset `--space-6` on every side → `min(100%, --size-modal)` wide (920 px), centred; still inset `--space-6` from the window. *Superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
  - **Padding:** header and tab panel → `--space-6`. *Superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
  - **Backdrop:** `--color-scrim` → `--scrim`.
  - **Header:** a `--color-surface` band with a `--color-border` line → no fill of its own, on the modal pane.
  - **Kind chip:** mode colour on its tint → Badge: "Planner" `--planner` on `--planner-tint`, "Build" `--build` on `--build-tint`, `--radius-pill`, `--type-caption`.
  - **State and "· from <conversation>":** `--color-text-muted` → `--type-caption`; the state `--ink`, the "from" part `--ink-muted`.
  - **Title:** `--text-md` semibold → `--type-heading`, one line, ellipsis.
  - **"<n> others need you":** a chip in `--color-warning-bg` and `--color-warning-text` → still a button, its words in the attention Badge (`--attention` on `--attention-tint`, `--radius-pill`, `--type-caption`), at least `--size-control` high.
  - **Header actions:** Close a quiet Button; *(superseded on 2026-12-27: an icon button, [below](#lokkit-ui-2026-12-27))* Stop and Resume Buttons; Discard the danger Button. *Superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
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

- **End planner (L29):** a planner's header has "End planner" (a Button, left of Close) while its session runs, the starting one included. It ends that planner's session and nothing else: not the conversation, another planner or a Build. There is no confirmation, since the planner can be resumed. While it ends, the button reads "Ending…" with `aria-busy`. The modal stays open on the saved transcript, and focus moves to Resume. *Its place and focus are superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27): it is in "…", and focus goes to "…". What it ends is unchanged.*
- **Resume a planner (L29):** a planner that ended or was closed, with a saved conversation, has "Resume" in the same place. It resumes in this modal, once; "Resuming…" with `aria-busy` while it starts; a refusal shows under the header with `role="alert"` and leaves Resume there, focused. *Its place is superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27): "Resume planner" in "…".*
- **Hide or end:** ⌘W, Escape and Close hide the modal and end nothing, as above. Only End planner ends a planner.
- **States:** live (End planner), ending, ended or closed with a saved conversation (Resume), resuming, refused, and closed with nothing saved (neither button).
- **Accessibility:** both are native buttons of at least `--size-control`. "Planner ended." is announced once.

## Lokkit UI (2026-12-27)

Frozen in the Lokkit UI plan (`p-2e712184b8fb`), task 3 (2026-12-27), from the handoff in [`reference/lokkit-ui/`](../reference/lokkit-ui/README.md). Everything not named here stays as above.

- **The pane is solid:** `--ambient-base` is its last background layer, under `--glass-fill-modal` and the sheen, as a float pane has. Nothing behind it reads through. The same for every dialog (`.dialog`); the `--scrim` stays.
- **Close:** `x`, a quiet [IconButton](Icon.md) named "Close". End planner, Stop, Resume and Discard keep their words. *Superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27), for where they are: Pause Build, Discard Build…, End planner and Resume planner keep their words inside "…".*
- **A picker or tooltip inside it** is in the top layer: the first Escape closes only that, the next one the window.
- **Its column** isn't centred: the conversation's widths are the main window's only.
- **Motion:** unchanged.
- **Verification viewports:** as above.

## Worker window (2026-12-27)

Frozen in the worker window plan (`p-e0c76082914d`), task 2 (2026-12-27), for tasks 5 to 8, from the handoff in [`reference/worker-window/`](../reference/worker-window/README.md) (approved by Peter on 2026-12-27; pictures `07` to `20`). One header instead of two, rare actions behind "…", the plan as text beside one task list, and a bar at the foot for what decides something. Review is in [BuildReview](BuildReview.md#worker-window-the-split-review-2026-12-27). Everything not named here stays as above; a line above marked *Superseded by the worker window* is replaced by this section.

### Size and rows

- **Size:** `min(100% − 2 × --space-6, --size-modal)` wide (1120 px, was 920) and `min(100% − 2 × --space-6, --size-modal-height)` high (760 px), centred, the same on every tab so nothing jumps. At 900×600 it fills the window minus the inset, as before (D1).
- **Rows:** the header; `.worker-error` (`role="alert"`); the order line ([Orders](#orders-2026-12-27)), on every tab, once Orders merged; the tabs; the content, which takes what is left and scrolls; the bar. A tab with nothing to decide has no bar.
- **`WorkerBody { children; foot?: ReactNode }`** (exported from `WorkerModal.tsx`) is each tab's content: a scrolling area plus an optional foot bar (`.worker-foot`) with no height cap and no scroll of its own, `--space-3` `--space-6` padding over a 1 px `--glass-stroke` hairline. The tab panel is no longer the only scroller: a split tab scrolls each pane by itself. Chat, Notes and the saved logs use it too.

### Header

- **One row** (`.worker-head`), padding `--space-4` `--space-4` `--space-2` `--space-6` (16 / 16 / 8 / 24):
  - left: the Badge ("Planner" or "Build", `mode-word`), the title (an `h2`, `--type-heading`, one line, ellipsis) and the state in words (`--type-caption`; `--attention` when the worker needs the user, else `--ink-muted`);
  - right (`flex: none`, never wrapping): "N others need you" (unchanged), **Resume** (a Button, only while a Build is paused), "…" and Close.
- The title shrinks first; the tools never wrap.
- "· from <conversation>" and the limits line leave the header for "…".

### "…": details and actions

- **The button:** `IconButton icon="ellipsis"`, quiet, named and tooltipped "Details and actions", with `aria-haspopup`; it is the pane's invoker.
- **The pane** (`.worker-more`): a native `popover="auto"` float pane positioned like `.agent-pane` (`position-area`), so it is in the top layer and the first Escape closes only it. `--size-details` (320 px) wide, `--radius-lg`, `--glass-fill-modal` over `--ambient-base` with the sheen, 1 px `--glass-stroke`, `--shadow-modal`. A group labelled "Details and actions". Changing tab closes it.
- **Details:** a `dl`, `--type-body`, the terms in `--ink-muted` in a 64 px column, padded `--space-3` `--space-4`, rows `--space-2` apart:
  - **From:** the conversation.
  - **Agent:** name, version, model and effort.
  - **Branch:** a Build's only.
  - **Access:** the words of `MODE_LIMITS`, for a planner too (D17).
  - A row with no value is left out.
- **Actions:** under a `--glass-stroke` hairline, `--space-2` padding, rows `--space-1` `--space-2`, each a button in tab order, hover `--float-hover`. Only those that apply now:

| Worker | Actions |
|---|---|
| Build, running | Pause Build (D2), Discard Build… |
| Build, paused | Discard Build… (Resume is in the header) |
| Build, on the Review tab | Refresh changes, above the others (D13) |
| Planner, running | End planner |
| Planner, ended with a saved chat | Resume planner |
| Planner, on the Plan tab with a draft | Clear draft, too (D9) |
| Merged or discarded | None: the details only |

- Discard Build… is in `--danger`. While one runs it reads "Pausing…", "Discarding…", "Ending…", "Resuming…" (or "Refreshing…", "Clearing…"), and the others are off with `aria-disabled`. Discard is still confirmed natively in main (invariant 10).
- **Props/types:** `WorkerModalProps` replaces `actions` with `details: { from?; agent?; branch?; access? }`, `menu: ReactNode` (the pane's actions) and `resume?: ReactNode`, and adds `attention?: boolean`. `BuildActions` and `PlannerActions` become the pane's action lists; their busy logic stays.
- **Variants:** Build running, paused, on Review, merged or discarded; planner running, ended with a saved chat, ended without one.
- **States:** default; hover (rows `--float-hover`); focus-visible (`--focus`); active; disabled (actions off while another runs, `aria-disabled`); loading (the busy labels); empty ("…" with details only); error (`.worker-error`, `role="alert"`).

### Chat

Details in [SessionPanel](SessionPanel.md#worker-window-2026-12-27).

- No panel header in this window; the details are in "…".
- Messages and message box in one centred column, `min(100%, --size-composer)` (768 px).
- The message box: "Message the Build" or "Message the planner"; the square is "Stop this turn", and Send is beside it. A planner's has the bare AgentPicker (D8); a Build's none.
- One quiet `aria-live="polite"` line above the message box, only when it says more than the window's state (D15).
- With no live session: the saved chat, and today's line ("This Build is paused. Resume it to continue." / "This planner has ended.") in the bar.

### Plan, and Plan & tasks

`WorkerPlan` (`src/app/renderer/WorkerPlan.tsx`), in both tabs, read with `getPlan`. It replaces `PlanDetail`'s use in this window and `BuildTasks`' lists; `PlanDetail` stays as the Plans pane's read-only view.

- **Two panes** (`.worker-split`), each a focusable region (`tabIndex={0}`) that scrolls by itself, a 1 px `--glass-stroke` hairline between:
  - **Left, "Plan"** (`.worker-doc`): padding `--space-6`; its text at most `--size-reading` (66ch) wide and centred, `--type-reading` (14/22), headings `--type-title` (15/20 semibold). Above the text (D10): the status (`planStatus`), "Based on" and "Replaced by" (they switch the plan shown), "Show changes" (`Changes`), warnings and the Build agent's proposal. On a Build with a plan change, an attention alert above it: "The Build wants to change this plan", with the agent's reason (`role="alert"`). Then the plan's **whole saved text** through `PlanText` (`memo(AgentText)`), never cut or folded, its "Section 4 — Tasks" included (D16).
  - **Right, "Tasks"** (`.worker-tasks`): `--size-plan-side-narrow` (272 px) in a content box of 900 px or less, `--size-plan-side` (340 px) from 901 px (`@container`, with a literal width: container queries can't read custom properties). Padding `--space-4` `--space-3`. The heading "N tasks" and "N done" (`--type-caption`). Then an `ol`, one line each, `--space-2` gap: a `check` in `--build` and muted text when done ("done" hidden); `loader-circle` in `--build`, turning, on the first task without a tick, only while the session is working ("being built" hidden); its number in `--ink-muted` otherwise. No commit ids (D6).
- **With a revision:** the text and the list are the revised plan's; a new task has a "New" Badge (from `taskChanges`); removed tasks come last under "Removed" (D11). With no revised plan yet: the current plan.
- **The bar** (task 8): see [PlansPane](PlansPane.md#worker-window-2026-12-27) for Approve Build…. A planner's Plan: the ApproveBuild bar when approvable or a Build is requested; "Approve revision…" while a revision waits; "Restore" on a cleared plan (D9); otherwise none. A Build's Plan & tasks on a plan change: "Adds N task(s). Removes N task(s). The N finished task(s) stay as they are." (each only when non-zero), then Dismiss and **Approve revision…** (primary); with no revised plan yet, only Dismiss. Loading: "Starting…", "Approving…", "Dismissing…". An error is `p.error` in the bar. The bar has no height cap and no scroll; at 900×600 the picker shrinks before the buttons wrap.
- **The planner's Plan tab** shows an approve error only for the plan it shows.
- **Variants:** planner draft, saved, cleared; Build building, paused, with a plan change (revision, or none yet); no plan ("No plan yet. The planner saves one when it's ready.").
- **States:** default; hover (links as today); focus-visible (`--focus` on each pane and link); active; disabled n/a; loading ("Loading…" while `getPlan` runs); empty (the no-plan line, or "No tasks."); error (the read error, `role="alert"`).
- **Motion:** the spinner uses `--duration-spin` and stops under reduced motion, as the tab's ring does.

### Notes

- The window's own list (`PlannerNotes`): each note's text, then "<Type> · <when>" (e.g. "Decision · Today, 14:02", `--type-caption`, `--ink-muted`) under it, `--space-1` apart; 1 px `--glass-stroke` hairlines between notes, `--space-3` under each; newest first; "No notes yet." when empty. A list. `NoteGroups` stays for the Plans pane.

### Focus

| After | Focus goes to |
|---|---|
| Opening the window | The selected tab, as before |
| Escape in "…" | "…" |
| Pause Build | Resume in the header |
| Resume (Build or planner) | The message field (L29) |
| End planner | "…"; "Planner ended." is still said once |
| A refused action in "…" | The pane closes, the error shows in `.worker-error`, focus on "…" |
| Request changes… | The text box; Cancel: back to Request changes… |
| Refresh changes | "…", in every outcome (was L42) |
| All offers committed, the reload allows the merge | Merge (L40) |
| The same reload, still refused | The refusal's title |
| A merge that has to wait | Cancel merge, only if Merge had it |

A second Return after a refresh never reaches Merge. Escape closes "…" first, then the window. Close, Escape and ⌘W hide the window and end nothing; Session menu commands still act on this worker (L28); F6 does nothing. The bubble only informs.

### Decisions D8–D17

Approved by Peter as written (2026-12-27); none has a picture. If one looks crowded once built, ask Peter before adding a row.

- **D8:** a planner's model, effort and Switch move into its message box as the bare AgentPicker; a Build never gets one.
- **D9:** "Clear draft" goes in "…"; "Restore" is in the Plan tab's bar when the plan is cleared.
- **D10:** a plan's status, "Based on", "Replaced by", "Show changes", warnings and the Build agent's proposal stay, above the text.
- **D11:** a plan change that drops tasks lists them last, under "Removed", and the bar says "Removes 1 task."
- **D12:** Review's warnings, and every refusal besides uncommitted files, show at the top of the right pane.
- **D13:** "Refresh changes" goes in "…", only on the Review tab.
- **D14:** "Merge waits for the checkout" shows in the bar, above the buttons.
- **D15:** the panel's passing notices become one quiet line above the message box.
- **D16:** the plan's text is shown whole, its "Section 4 — Tasks" included.
- **D17:** "…" shows Access for a planner too.

### Common to the window

- **Tokens:** `--size-modal`, `--size-modal-height`, `--size-details`, `--size-plan-side`, `--size-plan-side-narrow`, `--size-reading`, `--size-composer`, `--radius-lg`, `--glass-fill-modal`, `--glass-sheen`, `--ambient-base`, `--glass-stroke`, `--shadow-modal`, `--float-hover`, `--type-heading`, `--type-title`, `--type-reading`, `--type-body`, `--type-caption`, `--attention`, `--build`, `--danger`, `--ink`, `--ink-muted`, `--focus`, `--duration-spin`, `--space-1` to `--space-4` and `--space-6`.
- **Motion:** "…" opens and closes like `.agent-pane`, with no new transition. The dialog's motion is unchanged, and so is reduced motion.
- **Reduce transparency:** the pane and "…" → `--surface-solid-raised`; every new glass selector joins the block.
- **Accessibility:** both panes of a split tab are labelled regions; "New", "Removed", "done" and "being built" are words; VoiceOver names on every icon button; room for the focus ring at the edges of each scroller (L32).
- **Agent text** (invariant 10): plan text, reasons, task titles and notes are React text or `AgentText`; no raw HTML, no `style` attribute.
- **Verification viewports:** 900×600 and 1440×900 (the window's smallest and a common desktop size; 375 and 768 px don't apply), in light, dark and Reduce transparency.

### Cleanup (2026-12-28)

Worker window plan, task 12. Removed: the old two-line header's rules (`.worker-header`, `.worker-heading`, `.worker-line`, `.worker-from`, `.worker-actions`, `.worker-revision`, `.worker-pad`) and the `HeaderBuild` type; `BuildActions` and `PlannerActions` are only the "…" pane's action lists. `BuildTasks`' Kept, Added and Removed lists and `TaskList` were already gone with `WorkerPlan`.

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

## A piece of a larger order (2026-12-29)

Frozen in the Part 3 plan (`p-5544a65368e4`), task 2 (2026-12-29). The window of a planner or a Build that is one feature of an order for several ([GroupCard](GroupCard.md)). Everything not named here stays as above.

- **Opened from** its row on the card: on Review when its Build is finished, on Chat otherwise. Close and Escape give the focus back to that row.
- **The order line** has the words of a piece and no Cancel order ([OrderLine](OrderLine.md#a-piece-of-a-larger-order-2026-12-29)). `held` says that the user has to decide; the question is answered on the card.
- **The header's state word** is the worker's own, as with a single order: "Done" for a finished Build whose order merges it, also while the piece is held.
- **The buttons stay:** Approve Build…, Merge…, Request changes… and Discard Build… act on this piece only, with their native confirmation. A discarded piece is left out of the order, and the others go on.
- **"‹n› others need you"** counts and lists the other pieces that need the user, as rows do ([Chat](Chat.md#several-features-2026-12-29)).
- **Tokens, motion:** none new.
- **Verification viewports:** 900 × 600 and 1440 × 900, light and dark.

## A piece of a large feature (2026-12-30)

Frozen in the Part 4 plan (`p-68f5f6ae6495`), task 2 (2026-12-30). For the task "Show a large feature on the group card and in a piece's window". The window of a planner or a Build that is one piece of a large feature ([GroupCard](GroupCard.md#one-large-feature-2026-12-30)). Everything not named here stays as above.

- **File path:** `src/app/renderer/WorkerModal.tsx`, `OrderLine.tsx`, `BuildReview.tsx`, `labels.ts`. **Base component:** reuse all three.
- **Design delta (redesign):** the "…" details: nothing → the row "Merges into"; the order line and Review's bar: the base branch → the feature's branch. Every visual property unchanged: only words.
- **Props/types:** `WorkerDetails` gains `mergesInto?: string`.
- **"Merges into":** the feature's branch, the last row of the details' `dl`. A long branch (40 characters) wraps anywhere. Anything that isn't a piece of a feature has no such row.
- **Opened from** its row on the card: on Review when its Build is finished, on Chat otherwise and once it is merged. A piece that waits for another has no window.
- **The order line** names the feature's branch ([OrderLine](OrderLine.md#a-piece-of-a-large-feature-2026-12-30)).
- **A Build discarded here** isn't left out by itself: the card asks whether to finish the feature without it.
- **"‹n› others need you":** a question about the whole feature stands there for its conversation. A piece without a planner has the kind "Piece", for separate features too, so that it isn't mistaken for the card's badge "Feature".
- **Variants:** a piece of a feature; anything else.
- **States:** default, hover, focus-visible, active, disabled, loading, empty and error as today.
- **Tokens, motion:** unchanged.
- **Accessibility:** the row is a term and its value in the same `dl`.
- **Verification viewports:** 900 × 600 and 1440 × 900.

## A single order waits for its branch (2026-12-30)

Frozen in the plan "Git pane, piece 2" (`p-4000c2c089f0`), task 2 (2026-12-30). Everything not named here stays as above.

- **The order line** has two more phases, `away` and `dirty`, and a longer `open`, each with “‹said›” beside the words ([OrderLine](OrderLine.md#a-single-order-waits-for-its-branch-2026-12-30)).
- **The header's state word:** a Build that is ready to review reads "Waiting for you" with an order in `away` or `dirty`, as with one in `waits`; the window's item needs the user, and ranks and is announced as `waits` is.
- **Focus:** after Cancel order removes the line, focus goes to the selected tab, as before.
- **Tokens, layout, motion:** unchanged.
- **Verification viewports:** 900 × 600 and 1440 × 900, dark and light, Reduce transparency and Reduce motion.

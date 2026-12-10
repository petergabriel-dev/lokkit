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
  - **Hover:** `--color-text`.
  - **Focus-visible:** a 2 px `--color-focus` outline.
  - **Active (selected tab or row):** `--color-surface`.
  - **Disabled:** Clear and Restore while a request runs, with `aria-busy`.
  - **Loading:** "Loading…" while the body loads.
  - **Empty:** "No plans yet. In Plan, ask the agent to save the plan." and "No notes yet."
  - **Error:** the store's or the request's message with `role="alert"`.
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-focus`, `--color-mode-plan`, `--size-pane`, `--size-tab`, `--size-row`, `--font-ui`, `--font-mono`, `--text-sm`, `--space-1` to `--space-4`, `--radius-1`.
- **Layout per breakpoint:** a fixed 360 px column with its own vertical scroll, the same at every viewport; long lines wrap.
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
- **Tokens:** existing, plus `--color-mode-build` for the progress text.
- **Layout per breakpoint:** Approve Build is the first button in the plan's detail. The task list shows a check mark and the short commit for done tasks. Widths are unchanged. The plans list's "0/7 tasks" becomes the plan's real progress.
- **Motion:** none.
- **Accessibility:** native buttons; progress as text, "2 of 7 tasks done"; done tasks marked in words for screen readers.
- **Behaviour:** Approve only sends the request. The confirmation is the main process's dialog ([invariant 10](../../engineering/invariants.md)).
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

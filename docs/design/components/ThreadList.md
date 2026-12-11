# ThreadList

The project's threads, live and past, in the window's left column. Frozen in the M3 plan, task 9 (2026-12-10). It replaced M2's SessionTabs, a 32 px top strip of sessions, deleted in M3's cleanup task.

- **File path:** `src/app/renderer/ThreadList.tsx`; layout in `App.tsx` and `app.css`.
- **Base component:** replaced M2's `SessionTabs`.
- **Design delta:** not a redesign; same tokens and type. Sessions move from a 32 px top strip to a 220 px left column.
- **Props/types:** `{ threads: { id; cli; mode; title?; lastActiveAt; live?: SessionStatus; planCount; noteCount; resumable }[]; activeId?; onSelect(id); onClose(id); onRename(id, title); onNew() }`.
- **Variants:** live thread (status suffix as in the old tabs) and past thread (muted, "ended").
- **Row content:**
  - The title, or "Claude Code · Discuss · Dec 10, 14:32" when unnamed, with the mode word in its mode colour.
  - A second line "2 plans · 5 notes" when non-zero.
  - A "+" New thread button sits at the top.
- **States:**
  - **Default:** `--color-text-muted`.
  - **Hover:** `--color-text`.
  - **Focus-visible:** a 2 px `--color-focus` outline.
  - **Active (selected):** `--color-surface`, `--color-text`, and a 3 px left rule in the mode colour.
  - **Disabled:** none.
  - **Loading:** "starting…".
  - **Empty:** "No threads yet. Start one: File → New Session (⌘T)."
  - **Error:** the "failed" suffix.
  - **Renaming:** an inline text field: Enter saves, Escape cancels.
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-mode-discuss`, `--color-mode-plan`, `--color-focus`, `--size-sidebar`, `--size-row`, `--font-ui`, `--text-sm`, `--space-1`, `--space-2`, `--space-3`, `--radius-1`.
- **Layout per breakpoint:**
  - A CSS grid of `--size-sidebar`, `minmax(320px, 1fr)` and `--size-pane`.
  - At window load, both side columns are open at 1100 px or wider; below that the plans pane starts closed.
  - Each toggles from the View menu.
  - The list scrolls vertically.
- **Motion:** none.
- **Accessibility:**
  - `nav` with `aria-label="Threads"`.
  - A list of buttons with roving `tabindex` and `aria-current` on the selected one.
  - Up/Down and Home/End move focus, Enter and Space select, F2 renames.
  - The close button is a sibling with `tabindex="-1"` and an `aria-label`.
  - ⌘W closes the selected live thread; F6 focuses the list.
- **Behaviour:** live sessions and saved threads merge by id, so a resumed thread shows once. Closing a live thread keeps its saved row.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

## Build rows

A Build thread's row: its mode, progress and state. Frozen in the M4a plan, task 18 (2026-12-10).

- **File path:** `src/app/renderer/ThreadList.tsx`, `labels.ts` and `app.css`.
- **Base component:** reuse ThreadList.
- **Design delta:** not a redesign; one new mode colour.
- **Props/types:** `ThreadRow.mode` accepts `"build"`; a new optional `build: { done; total; ready; needsUser?; status }`.
- **Variants:** Build row, live or paused.
- **States:**
  - **Default:** "Claude Code · Build · 2/7".
  - **Ready:** " · ready to review".
  - **Needs you:** " · needs you", in the warning tokens.
  - **Paused:** " · paused".
  - **Merged:** " · merged".
  - **Discarded:** " · discarded".
  - **Hover, focus-visible, active and selected:** as today.
  - **Loading, empty and error:** none of its own.
- **Tokens:** `--color-mode-build`, `--color-warning-bg`, `--color-warning-text`, and those already used.
- **Layout per breakpoint:** unchanged, 28 px rows. The title attribute carries the full label and the needs-you reason.
- **Motion:** none.
- **Accessibility:** the state is words, never colour alone; the row's accessible name includes it; keyboard as today.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

## Build rows that aren't cut off, and the plan-change state

A Build row keeps its progress and state visible at every width, and shows a waiting plan change. Frozen in the M4b plan, task 20 (2026-12-11). Settles roadmap row 51 for the thread list.

- **File path:** `src/app/renderer/ThreadList.tsx`, `labels.ts` and `app.css`.
- **Base component:** reuse ThreadList.
- **Design delta:** not a redesign; layout only.
- **Props/types:** `build` gains `planChange?: { reason; delivered; error?; revision? }`; `BuildState` adds "plan change".
- **Variants:** Build row.
- **States:**
  - **Plan change:** " · plan change", while a plan change is waiting.
  - **Hover, focus-visible and active:** as `.button`.
  - **Disabled:** none.
  - **Loading, empty and error:** none of their own.
  - Every other state as in [Build rows](#build-rows).
- **Tokens:** those the component uses now, with `--color-warning-bg` and `--color-warning-text`.
- **Layout per breakpoint:** the title shrinks with an ellipsis, and the progress and state ("2/7 · needs you") sit in their own element that never shrinks. The same at every viewport.
- **Motion:** none.
- **Accessibility:** the row's accessible name is unchanged; the state stays in words.
- **Agent text** (invariant 10): the reason goes through `plain()` and React escaping.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

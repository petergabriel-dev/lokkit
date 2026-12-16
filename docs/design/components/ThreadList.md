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

## M5 redesign (Signal), frozen in plan B

Rows, selection, the mode chip, Build progress and state, Close and Rename in the Signal direction. Frozen in M5 plan B, task 3 (2026-12-12), for task 6. See the [design README](../README.md#direction-signal).

- **Superseded:** the rename field's `--color-border` → `--color-control-border` (M5).
- **File path:** `src/app/renderer/ThreadList.tsx` and its rules in `src/app/renderer/app.css`.
- **Base component:** restyle ThreadList.
- **Design delta (redesign, before → Signal):**
  - **Row height:** `--size-row`, now Signal's value.
  - **Selection:** `--color-surface` fill and a 3 px mode rule → `--color-surface` fill and a 2 px rule in the row's mode colour.
  - **Mode word:** mode-colour semibold text, on untitled rows only → a chip: the mode colour (`--color-mode-discuss`, `--color-mode-plan`, `--color-mode-build`) on its tint (`--color-mode-discuss-tint`, `--color-mode-plan-tint`, `--color-mode-build-tint`), `--radius-2`, padding 0 `--space-1`, `--text-xs` semibold. Every row shows it, titled rows too ("<title> · Plan").
  - **Counts and meta:** `--text-sm` muted → `--text-xs` muted.
  - **"Needs you" mark:** warning fill with `--radius-1` → the same with `--radius-2`.
  - **Close button:** row height minus `--space-1` → exactly `--space-6` square (24×24 px).
  - **Rename field:** `--color-border` → `--color-control-border`.
- **Props/types:** unchanged.
- **Variants:** live row, past row, Build row, selected row and renaming row.
- **States:**
  - **Default:** `--color-text-muted` label with its mode chip.
  - **Hover:** the text goes to `--color-text`.
  - **Focus-visible:** a 2 px inset `--color-focus` outline.
  - **Active:** the selected row, as above, with `aria-current`.
  - **Disabled:** not applicable.
  - **Loading:** "starting…" status words.
  - **Empty:** `.threads-empty` text.
  - **Error:** `.threads-error` in `--color-danger-text`.
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-mode-discuss`, `--color-mode-plan`, `--color-mode-build`, `--color-mode-discuss-tint`, `--color-mode-plan-tint`, `--color-mode-build-tint`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--size-sidebar`, `--size-row`, `--radius-1`, `--radius-2`, `--space-1` to `--space-3`, `--space-6`, `--text-xs` and `--text-sm`.
- **Layout per breakpoint:** a fixed `--size-sidebar` column at every viewport. A row gives up width in a fixed order: first the date and state (`.thread-rest`, which takes only the width left over), then a title, by exactly what the row lacks. An untitled row's CLI name (`.thread-cli`), the mode chip (`.thread-mode`) and a Build row's progress and state never shrink (row 51). The order rests on flex bases, not shrink weights, which share a cut by base size (review fixes, 2026-12-12).
- **Motion:** none.
- **Accessibility:** unchanged: a `nav` list of buttons with roving `tabIndex`, F2 rename, F6 focus and `aria-current`. The mode chip is text, so rows are never colour-only, and the row's accessible name now includes the mode word. The close button is at least 24×24 px.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M6: a Build row on two lines

A Build row's progress and state move to their own line, so nothing on it is cut off or covered. Frozen in the M6 plan, task 1 (2026-12-12), for task 2. Settles M5F1 (§12.7: "3/3 · ready to review" and "plan change" cut off, and the × over the text, in the 220 px column) and row 51's remainder. No token change.

- **Superseded:** in [M5 redesign](#m5-redesign-signal-frozen-in-plan-b), a Build row's progress and state sitting on line 1 after the mode chip, where they never shrank and pushed the title down to nothing.
- **File path:** `src/app/renderer/ThreadList.tsx` and its rules in `src/app/renderer/app.css`.
- **Base component:** restyle ThreadList's Build row.
- **Design delta (before → M6):**
  - **Line 1:** title, mode chip, then `.thread-progress` ("· 3/3 · ready to review") → the title (`.thread-label`, shortening with an ellipsis) and the Build chip (`.thread-mode`) only.
  - **Line 2:** the plan and note counts (`.thread-counts`) → `.thread-progress` first ("3/3 · ready to review", no leading "·"), then the counts after " · " when there are any, all at `--text-xs`.
  - **Row height:** one line → two lines for Build rows only, from the content; the row's minimum stays `--size-row`. Discuss and Plan rows are unchanged.
  - **Title:** `flex: 0 1 auto` as now, with a `min-width` (not 0) so the chip, which stays `flex: none`, can never squeeze it to nothing.
  - Everything else is unchanged: Signal's chip, selection rule, "needs you" mark and close button.
- **Props/types:** unchanged (`ThreadRow.build`).
- **Variants:** Build row live (with the × close button) and Build row paused; non-Build rows unchanged.
- **States:**
  - **Default:** `--color-text-muted` label with its chip; line 2 `--color-text-muted`.
  - **Hover:** `--color-text`.
  - **Focus-visible:** the 2 px inset `--color-focus` outline, around both lines.
  - **Active:** the selected row with `aria-current`, `--color-surface` and the mode rule, as now.
  - **Disabled, loading, empty, error:** not applicable to the row (the list's own states are unchanged).
  - **Build states on line 2:** "" (building: just "2/7"), "paused", "needs you" and "plan change" in the `.thread-needs` mark (`--color-warning-text` on `--color-warning-bg`, `--radius-2`), "ready to review", "merged" and "discarded".
- **Only the title is ever cut.** Line 2 never shortens: the progress and state ("12/12 · ready to review") fit the column, and when the counts don't fit beside them they wrap to a line of their own rather than cut the state.
- **Tokens:** `--size-row`, `--size-sidebar`, `--space-1`, `--space-6`, `--text-xs`, `--text-sm`, `--color-text`, `--color-text-muted`, `--color-warning-text`, `--color-warning-bg`, `--color-focus`, `--color-surface`, `--radius-2`, and the mode tokens already used.
- **Layout per breakpoint:** the same at every width: a fixed `--size-sidebar` column. The × (`--space-6` square) sits beside both lines, vertically centred, and covers neither.
- **Motion:** none; `prefers-reduced-motion` not applicable.
- **Accessibility:** unchanged: a `nav` list of buttons with roving `tabIndex`, F2, F6 and `aria-current`. The row's accessible name and its `title` text are the same words as before (only their layout changes). The state stays words. The close button stays 24×24 px.
- **Verification viewports:** 900×600 and 1200×800, dark and light, plus the defaults 375, 768 and 1280 px wide.

## M8b: Code rows and a conversation's agent

Code, the fourth mode, in the thread list. Frozen in the M8b plan (`m8b-conversations`), task T1 (2026-12-15), for T13. No other change.

- **File path:** `src/app/renderer/ThreadList.tsx`, `src/app/renderer/labels.ts`, rules in `app.css`.
- **Base component:** reuse ThreadList's row.
- **Design delta:** not a redesign. A Code row is drawn as a Discuss or Plan row: its chip reads "Code" in `--color-mode-code` on `--color-mode-code-tint`, and when selected its 2 px left rule is `--color-mode-code`.
- **Agent name:** an untitled row names the conversation's current agent. After a switch the row names the new agent; the thread id stays the same.
- **Props/types:** `ThreadRow.mode` adds `"code"`.
- **Variants:** live Code row and past Code row; the other rows are unchanged.
- **States:** as the [M5 redesign](#m5-redesign-signal-frozen-in-plan-b): default, hover, focus-visible, active (selected), with disabled, loading, empty and error unchanged.
- **Tokens:** `--color-mode-code`, `--color-mode-code-tint`, and the tokens already used.
- **Layout per breakpoint:** unchanged: a fixed `--size-sidebar` column.
- **Motion:** none.
- **Accessibility:** unchanged; the chip is text, so the mode is never colour-only.
- **Verification viewports:** 900×600 and 1200×800, light and dark.

## M9a: Home pinned first, and no New thread button

Home, the fifth mode, in the thread list. Frozen in the M9a plan (`m9a-home`), task 1 (2026-12-16), for task 9. Where this section disagrees with those above, it wins.

- **Superseded:** the "+ New thread" button at the top of the list (M3) and `onNew`. Manual sessions start from File → New Session (⌘T).
- **File path:** `src/app/renderer/ThreadList.tsx`, `src/app/renderer/labels.ts`, rules in `app.css`; ordering in `threadRows` in `App.tsx`.
- **Base component:** reuse ThreadList's row.
- **Design delta:** not a redesign.
  - **Home row:** drawn as a Discuss row; its chip reads "Home" in `--color-mode-home` on `--color-mode-home-tint`, and when selected its 2 px left rule is `--color-mode-home`. An untitled Home row reads "<agent> · Home" with the date, as other rows.
  - **Order:** the live Home row is always first; every other row keeps today's order. A past Home is an ordinary row in that order.
  - **Top of the list:** the "+ New thread" button is removed; nothing replaces it.
- **Props/types:** `ThreadRow.mode` adds `"home"`; `onNew` is removed.
- **Variants:** live Home (pinned first), past Home, and the other rows unchanged.
- **States:**
  - **Default, hover, focus-visible, active (selected):** as the [M5 redesign](#m5-redesign-signal-frozen-in-plan-b).
  - **Disabled:** not applicable.
  - **Loading:** "starting…" status words, as other rows.
  - **Empty:** "No threads yet." The centre's Start Home buttons are the way in.
  - **Error:** `.threads-error` as today.
- **Tokens:** `--color-mode-home`, `--color-mode-home-tint`, and the tokens already used.
- **Layout per breakpoint:** unchanged: a fixed `--size-sidebar` column.
- **Motion:** none.
- **Accessibility:** unchanged list semantics. The pinned row is an ordinary row in the list, first in the roving order. F6 focuses the current row, or, when the list is empty, the first Start Home button in the centre. The chip is text, so the mode is never colour-only.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

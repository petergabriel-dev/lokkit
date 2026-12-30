# ThreadList

The project's threads, live and past, in the window's left column. Frozen in the M3 plan, task 9 (2026-12-10). It replaced M2's SessionTabs, a 32 px top strip of sessions, deleted in M3's cleanup task.

- **File path:** `src/app/renderer/ThreadList.tsx`; layout in `App.tsx` and `app.css`.
- **Base component:** replaced M2's `SessionTabs`.
- **Design delta:** not a redesign; same tokens and type. Sessions move from a 32 px top strip to a 220 px left column. *Superseded by M10d (Clear Glass), below.*
- **Props/types:** `{ threads: { id; cli; mode; title?; lastActiveAt; live?: SessionStatus; planCount; noteCount; resumable }[]; activeId?; onSelect(id); onClose(id); onRename(id, title); onNew() }`.
- **Variants:** live thread (status suffix as in the old tabs) and past thread (muted, "ended").
- **Row content:**
  - The title, or "Claude Code · Discuss · Dec 10, 14:32" when unnamed, with the mode word in its mode colour. *Superseded by M10d (Clear Glass), below.*
  - A second line "2 plans · 5 notes" when non-zero.
  - The new conversation action sits at the foot.
- **States:**
  - **Default:** `--color-text-muted`. *Superseded by M10d (Clear Glass), below.*
  - **Hover:** `--color-text`. *Superseded by M10d (Clear Glass), below.*
  - **Focus-visible:** a 2 px `--color-focus` outline. *Superseded by M10d (Clear Glass), below.*
  - **Active (selected):** `--color-surface`, `--color-text`, and a 3 px left rule in the mode colour. *Superseded by M10d (Clear Glass), below.*
  - **Disabled:** none.
  - **Loading:** "starting…".
  - **Empty:** "No threads yet. Start one: File → New Session (⌘T)."
  - **Error:** the "failed" suffix.
  - **Renaming:** an inline text field: Enter saves, Escape cancels.
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-mode-discuss`, `--color-mode-plan`, `--color-focus`, `--size-sidebar`, `--size-row`, `--font-ui`, `--text-sm`, `--space-1`, `--space-2`, `--space-3`, `--radius-1`. *Superseded by M10d (Clear Glass), below.*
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
  - ⌘W closes the selected live thread, or only the WorkerModal while it is open; F6 focuses the list.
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
  - **Needs you:** " · needs you", in the warning tokens. *Superseded by M10d (Clear Glass), below.*
  - **Paused:** " · paused".
  - **Merged:** " · merged".
  - **Discarded:** " · discarded".
  - **Hover, focus-visible, active and selected:** as today.
  - **Loading, empty and error:** none of its own.
- **Tokens:** `--color-mode-build`, `--color-warning-bg`, `--color-warning-text`, and those already used. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** unchanged, 28 px rows. The title attribute carries the full label and the needs-you reason. *Superseded by M10d (Clear Glass), below.*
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
- **Tokens:** those the component uses now, with `--color-warning-bg` and `--color-warning-text`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the title shrinks with an ellipsis, and the progress and state ("2/7 · needs you") sit in their own element that never shrinks. The same at every viewport.
- **Motion:** none.
- **Accessibility:** the row's accessible name is unchanged; the state stays in words.
- **Agent text** (invariant 10): the reason goes through `plain()` and React escaping.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M5 redesign (Signal), frozen in plan B

Rows, selection, the mode chip, Build progress and state, Close and Rename in the Signal direction. Frozen in M5 plan B, task 3 (2026-12-12), for task 6. See the [design README](../README.md#direction-signal).

- **Superseded:** the rename field's `--color-border` → `--color-control-border` (M5). *Superseded by M10d (Clear Glass), below.*
- **File path:** `src/app/renderer/ThreadList.tsx` and its rules in `src/app/renderer/app.css`.
- **Base component:** restyle ThreadList.
- **Design delta (redesign, before → Signal):**
  - **Row height:** `--size-row`, now Signal's value. *Superseded by M10d (Clear Glass), below.*
  - **Selection:** `--color-surface` fill and a 3 px mode rule → `--color-surface` fill and a 2 px rule in the row's mode colour. *Superseded by M10d (Clear Glass), below.*
  - **Mode word:** mode-colour semibold text, on untitled rows only → a chip: the mode colour (`--color-mode-discuss`, `--color-mode-plan`, `--color-mode-build`) on its tint (`--color-mode-discuss-tint`, `--color-mode-plan-tint`, `--color-mode-build-tint`), `--radius-2`, padding 0 `--space-1`, `--text-xs` semibold. Every row shows it, titled rows too ("<title> · Plan"). *Superseded by M10d (Clear Glass), below.*
  - **Counts and meta:** `--text-sm` muted → `--text-xs` muted. *Superseded by M10d (Clear Glass), below.*
  - **"Needs you" mark:** warning fill with `--radius-1` → the same with `--radius-2`. *Superseded by M10d (Clear Glass), below.*
  - **Close button:** row height minus `--space-1` → exactly `--space-6` square (24×24 px).
  - **Rename field:** `--color-border` → `--color-control-border`. *Superseded by M10d (Clear Glass), below.*
- **Props/types:** unchanged.
- **Variants:** live row, past row, Build row, selected row and renaming row.
- **States:**
  - **Default:** `--color-text-muted` label with its mode chip. *Superseded by M10d (Clear Glass), below.*
  - **Hover:** the text goes to `--color-text`. *Superseded by M10d (Clear Glass), below.*
  - **Focus-visible:** a 2 px inset `--color-focus` outline. *Superseded by M10d (Clear Glass), below.*
  - **Active:** the selected row, as above, with `aria-current`.
  - **Disabled:** not applicable.
  - **Loading:** "starting…" status words.
  - **Empty:** `.threads-empty` text.
  - **Error:** `.threads-error` in `--color-danger-text`. *Superseded by M10d (Clear Glass), below.*
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-mode-discuss`, `--color-mode-plan`, `--color-mode-build`, `--color-mode-discuss-tint`, `--color-mode-plan-tint`, `--color-mode-build-tint`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--size-sidebar`, `--size-row`, `--radius-1`, `--radius-2`, `--space-1` to `--space-3`, `--space-6`, `--text-xs` and `--text-sm`. *Superseded by M10d (Clear Glass), below.*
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
  - **Line 2:** the plan and note counts (`.thread-counts`) → `.thread-progress` first ("3/3 · ready to review", no leading "·"), then the counts after " · " when there are any, all at `--text-xs`. *Superseded by M10d (Clear Glass), below.*
  - **Row height:** one line → two lines for Build rows only, from the content; the row's minimum stays `--size-row`. Discuss and Plan rows are unchanged.
  - **Title:** `flex: 0 1 auto` as now, with a `min-width` (not 0) so the chip, which stays `flex: none`, can never squeeze it to nothing.
  - Everything else is unchanged: Signal's chip, selection rule, "needs you" mark and close button. *Superseded by M10d (Clear Glass), below.*
- **Props/types:** unchanged (`ThreadRow.build`).
- **Variants:** Build row live (with the × close button) and Build row paused; non-Build rows unchanged.
- **States:**
  - **Default:** `--color-text-muted` label with its chip; line 2 `--color-text-muted`. *Superseded by M10d (Clear Glass), below.*
  - **Hover:** `--color-text`. *Superseded by M10d (Clear Glass), below.*
  - **Focus-visible:** the 2 px inset `--color-focus` outline, around both lines. *Superseded by M10d (Clear Glass), below.*
  - **Active:** the selected row with `aria-current`, `--color-surface` and the mode rule, as now. *Superseded by M10d (Clear Glass), below.*
  - **Disabled, loading, empty, error:** not applicable to the row (the list's own states are unchanged).
  - **Build states on line 2:** "" (building: just "2/7"), "paused", "needs you" and "plan change" in the `.thread-needs` mark (`--color-warning-text` on `--color-warning-bg`, `--radius-2`), "ready to review", "merged" and "discarded". *Superseded by M10d (Clear Glass), below.*
- **Only the title is ever cut.** Line 2 never shortens: the progress and state ("12/12 · ready to review") fit the column, and when the counts don't fit beside them they wrap to a line of their own rather than cut the state.
- **Tokens:** `--size-row`, `--size-sidebar`, `--space-1`, `--space-6`, `--text-xs`, `--text-sm`, `--color-text`, `--color-text-muted`, `--color-warning-text`, `--color-warning-bg`, `--color-focus`, `--color-surface`, `--radius-2`, and the mode tokens already used. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the same at every width: a fixed `--size-sidebar` column. The × (`--space-6` square) sits beside both lines, vertically centred, and covers neither.
- **Motion:** none; `prefers-reduced-motion` not applicable.
- **Accessibility:** unchanged: a `nav` list of buttons with roving `tabIndex`, F2, F6 and `aria-current`. The row's accessible name and its `title` text are the same words as before (only their layout changes). The state stays words. The close button stays 24×24 px.
- **Verification viewports:** 900×600 and 1200×800, dark and light, plus the defaults 375, 768 and 1280 px wide.

## M10a: conversations and their workers (2026-12-19)

Live conversations in start order, then past ones newest first. Each is followed by its own workers newest first. Hide unadopted work. Line two: “Editing the checkout” or “Waiting for the checkout”.

- **File path:** `src/app/renderer/ThreadList.tsx`, `src/app/renderer/App.tsx` (`threadRows`), `src/app/renderer/labels.ts`, `src/app/renderer/app.css`
- **Base component:** restyle `ThreadList`
- **Design delta (redesign):** heading: none → "Conversations"; a conversation row: "<title> · Home chip", pinned first → the name alone on line 1, with no mode chip and no pin, and line 2 "<agent> · <model>" or the checkout words or "ended"; worker rows: siblings anywhere in the list → under their conversation, indented by `--space-3`, keeping their Plan or Build chip and today's lines; foot: nothing → "+ New conversation"; empty text: "No threads yet." → "No conversations yet. Your first message starts one."; selected rule, colours, row height and type → unchanged (Signal; a conversation keeps `--color-mode-home`) *Superseded by M10d (Clear Glass), below.*
- **Props/types:** `ThreadRow` gains `child?: boolean` and `checkout?: "holds" | "waits"`; `Props` gains `onNew(): void`
- **Variants:** conversation row (live, past); worker row (planner, Build), live or ended
- **States:** default; hover; focus-visible 2 px `--color-focus`; active (selected: `--color-surface` and the 3 px left rule); disabled none; loading "starting…"; empty (the line above, with the button); error (the "failed" suffix); renaming as today (F2) *Superseded by M10d (Clear Glass), below.*
- **Tokens (by name):** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-mode-home`, `--color-mode-plan`, `--color-mode-plan-tint`, `--color-mode-build`, `--color-mode-build-tint`, `--color-warning-bg`, `--color-warning-text`, `--color-focus`, `--size-sidebar`, `--size-row`, `--font-ui`, `--text-sm`, `--space-1` to `--space-3`, `--radius-1` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the left column of `--size-sidebar` at every size; the list scrolls and the button stays at the foot; a title shortens with an ellipsis and nothing else is cut
- **Motion:** none
- **Accessibility:** `nav` with `aria-label="Conversations"`; one list of buttons with roving `tabindex` and `aria-current`; a worker row's accessible name ends with "of <conversation>"; Up/Down, Home/End, Enter, Space and F2 as today; F6 focuses the list, or the button when the list is empty; the button is a 24 px high or taller target
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10b: the Conversations list (2026-12-19)

Frozen in the M10b plan (`m10b-window`), task 1, for tasks 5 and 6. The left column lists conversations only, live and past together, ordered by each conversation's own last activity (its messages and its agent's turns; a worker's event never reorders it). Workers leave the list: they show as rows in their conversation and open in the [WorkerModal](WorkerModal.md). Each row carries a count of the rows in that conversation that need the user. "+ New conversation" stays at the foot. *Superseded on 2026-12-27: it sits in the heading, [below](#lokkit-ui-2026-12-27).* Supersedes the M10a section's worker rows, its order (live first, then past) and the conversation's `--color-mode-home` rule.

- **File path:** `src/app/renderer/ThreadList.tsx`, the rows from `src/app/renderer/rows.ts` (`threadRows`, moved out of `App.tsx`), `src/app/renderer/app.css`
- **Base component:** restyle `ThreadList`
- **Design delta (redesign):** worker rows under a conversation → removed; order: live in start order then past newest first → one list by last activity, newest first; a conversation's colour (`--color-mode-home` selected rule) → none: the selected rule uses `--color-text-muted`; right side: nothing → a count chip "1 needs you" or "<n> need you" (no chip at 0); line 2: "<agent> · <model>", "Editing the checkout", "Waiting for the checkout" → unchanged, and "Ended" for a past conversation; the × on live rows, row height, type and heading "Conversations" → unchanged *Superseded by M10d (Clear Glass), below.*
- **Props/types:** `ThreadRow` loses `child` and `of`, gains `needs: number`; `Props` unchanged (`threads`, `activeId`, `error`, `onSelect`, `onNew`, `onClose`, `onRename`)
- **Variants:** live conversation; past (ended) conversation, muted; either with or without a count
- **States:** default; hover (`--color-surface`); focus-visible 2 px `--color-focus` ring; active (selected: `--color-surface` fill and the 3 px left rule in `--color-text-muted`); disabled none; loading "starting…" on line 2; empty "No conversations yet. Your first message starts one." with the button; error (the "failed" suffix, and the list's error line in `--color-danger-text`); renaming (F2) as today *Superseded by M10d (Clear Glass), below.*
- **Count chip:** `--color-warning-bg` fill, `--color-warning-text` text, `--text-xs` semibold, `--radius-2`, padding 0 `--space-1`, vertically centred on line 1, never cut; the title shortens first. It shows the same number as the conversation's needs-you rows: asking, Build needs you, plan change, revision waiting, Build requested, ready to review, not yet answered. Replied and paused add nothing. A conversation's own cards that wait for one click count too ([ApprovalCards](ApprovalCards.md), added 2026-12-28). *Superseded by M10d (Clear Glass), below.*
- **Tokens (by name):** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-focus`, `--size-sidebar`, `--size-row`, `--font-ui`, `--text-xs`, `--text-sm`, `--space-1` to `--space-3`, `--radius-1`, `--radius-2` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the left column of `--size-sidebar` at every size; the list scrolls, the button stays at the foot; only the title is ever cut
- **Motion:** none; a row never moves when a worker asks (only its count changes), and moves by last activity without animation
- **Accessibility:** `nav aria-label="Conversations"`; one list of buttons with roving `tabindex` and `aria-current`; the row's accessible name is "<title>, <line 2>" followed by ", <n> need(s) you" when counted; Up/Down, Home/End, Enter, Space and F2 as today; F6 focuses the list, or the button when it is empty; targets at least 24 px
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10d: Clear Glass (2026-12-20)

The Conversations list in Clear Glass, as the ConversationRow. Frozen in the M10d plan (`m10d-clear-glass`), task 2 (2026-12-20). Look only: copy, labels, behaviour, keyboard, layout logic and structure are unchanged. A line above marked *Superseded by M10d (Clear Glass), below.* is superseded for its look only; its words and behaviour stand. See the [design README](../README.md#direction-clear-glass).

- **File path:** the ThreadList rules in `src/app/renderer/app.css`; `src/app/renderer/ThreadList.tsx` only if a class is needed.
- **Base component:** restyle ThreadList: the column, the heading, the conversation rows, the count chip, the rename field, "+ New conversation", and the empty and error lines.
- **Design delta (Signal → Clear Glass):**
  - **Column:** 220 px, split from the centre by a `--color-border` line → a glass pane (as the [App shell](OpenProject.md#m10d-clear-glass-2026-12-20)), `--size-sidebar` 248 px.
  - **Heading "Conversations":** → `--type-title`.
  - **Row height:** `--size-row` 28 px → `--size-row` 44 px.
  - **Row shape and fill:** square, transparent → `--radius-md`, transparent, with a 1 px transparent border.
  - **Hover:** `--color-surface` → `--glass-fill`.
  - **Selected:** `--color-surface` fill and a 3 px `--color-text-muted` left rule → `--glass-fill-strong`, 1 px `--glass-stroke`, `--shadow-glass`; no left rule.
  - **Name:** `--text-sm` → `--type-body-strong`, `--ink`, one line with an ellipsis.
  - **Line 2** ("<agent> · <model>", "Ended"): `--text-xs` muted → `--type-caption`, `--ink-muted`. The checkout words ("Editing the checkout", "Waiting for the checkout") → `--type-caption`, `--ink-muted`, as the Main, ClaimHolder and ClaimWait boards show them (the plan said `--attention`; the boards are the target, decided in the build, 2026-12-21).
  - **Ended conversation:** muted row → the name at weight 400 in `--ink-muted`.
  - **Count chip:** `--color-warning-bg`, `--color-warning-text`, `--radius-2`, `--text-xs` → the attention Badge: `--attention` on `--attention-tint`, `--radius-pill`, `--type-caption`. Never cut.
  - **Rename field:** `--color-control-border` → the strong field: `--glass-fill-strong`, 1 px `--control-stroke`, `--radius-sm`.
  - **"+ New conversation":** `.button` → a full-width glass Button at the foot. *Superseded on 2026-12-27: an icon button in the heading, [below](#lokkit-ui-2026-12-27).*
  - **Empty and error lines:** `--color-text-muted` and `--color-danger-text` → `--ink-muted` and `--danger`.
  - **Focus ring:** a 2 px inset `--color-focus` outline → the 2 px `--focus` ring, offset 2 px.
  - **Motion:** none → hover and selection fills fade over `--duration-fade` (150 ms) with `--ease-out`; none under `prefers-reduced-motion`. A row still moves by last activity without animation.
- **Tokens:** `--glass-fill`, `--glass-fill-strong`, `--glass-sheen`, `--glass-edge`, `--glass-stroke`, `--shadow-glass`, `--control-stroke`, `--ink`, `--ink-muted`, `--attention`, `--attention-tint`, `--danger`, `--focus`, `--surface-solid`, `--surface-solid-raised`, `--type-title`, `--type-body-strong`, `--type-caption`, `--radius-pill`, `--radius-sm`, `--radius-md`, `--radius-lg`, `--size-sidebar`, `--size-row`, `--size-control`, `--space-1` to `--space-3`, `--duration-fade` and `--ease-out`, plus Button's.
- **States:**
  - **Default:** transparent rows.
  - **Hover:** `--glass-fill`.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px.
  - **Active (selected, `aria-current`):** `--glass-fill-strong`, the `--glass-stroke` hairline and `--shadow-glass`.
  - **Disabled:** none.
  - **Loading:** "starting…" on line 2 in `--ink-muted`.
  - **Empty:** "No conversations yet. Your first message starts one." in `--ink-muted`, with the button.
  - **Error:** the "failed" suffix, and the list's error line in `--danger`.
  - **Renaming (F2):** the strong field.
- **Reduce transparency:** the column → `--surface-solid`; the selected row → `--surface-solid-raised`; the rename field → `--surface-solid`; "+ New conversation" as Button (`--surface-solid`, hovered `--surface-solid-raised`); the count chip unchanged.
- **Boards:** Main, Start, StartSent, ClaimHolder, ClaimWait, WhatNow, SignedOut, PaneHidden, MinCollapse and Reduced, each with its `Light-*` twin; under the `--scrim` in the modal boards.
- **The × close button on live rows:** a quiet Button at `--size-control` (24 × 24 px): transparent, `--ink-muted`, hover `--glass-fill` and `--ink` (decided in the build, 2026-12-21).
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

## §28 fixes (2026-12-22)

Frozen in the §28 plan (`lokkit-live-26`), task 1 (2026-12-22). Each line names its finding in the [live-session checklist](../../checklists/live-sessions.md), section 28. Everything not named here stays as above. No new token, no motion.

- **Order (L24):** a conversation's last activity is the time of its own last message or the end of its agent's last turn. It is saved when it happens, so the order is the same after a restart, whatever order the conversations were closed in. Opening, viewing, closing or resuming one, quitting, and anything its workers do don't change it.

## Lokkit UI (2026-12-27)

Frozen in the Lokkit UI plan (`p-2e712184b8fb`), task 3 (2026-12-27), from the handoff in [`reference/lokkit-ui/`](../reference/lokkit-ui/README.md). Everything not named here stays as above.

- **New conversation:** `square-pen`, a quiet [IconButton](Icon.md) named "New conversation", at the right of the "Conversations" heading. The foot under the list is gone.
- **Keyboard:** Tab goes from New conversation to the rows, then to [Usage](UsagePanel.md). F6 with an empty list still lands on New conversation. The empty text doesn't change.
- **Everything else** (rows, counts, order, rename, close) is unchanged.
- **Motion:** none.
- **Verification viewports:** as above, with Reduce transparency.

## Git pane (2026-12-30)

In a repository's top folder the [Git pane](GitPane.md) sits above this list in the left column, with the column's `--space-2` gap. Tab goes from it to New conversation. F6 still goes to the conversations. The list itself doesn't change.

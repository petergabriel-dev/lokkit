# ProjectTabs

Projects open as tabs in one Lokkit window. The strip replaces macOS's title bar; closing a tab hides its project and leaves its agents working. Frozen in the project tabs plan (`p-6c648de9f7ce`), task 2 (2026-12-27), for tasks 4, 10, 11 and 12. From the approved handoff in [`reference/project-tabs/`](../reference/project-tabs/README.md) (Clear Glass, matched as drawn; approved 2026-12-26): its sections 1, 2 and 6, `images/1`–`15`, and `boards/lokkit.css` (`tb-` classes) and `boards/Main.dc.html` (words and widths). The pictures' names, agents and times are samples.

- **Pages:** the window's own page is `strip.html` (entry `stripPage.tsx`, styles `strip.css`, preload `strip.cjs`). It draws the strip and the window's field. Each project is its own view under the strip running `index.html`, see-through. The list and the note are drawn by a third, see-through view, `strip.html#overlay`, that exists only while one of them is open ([README](../README.md#layout)).
- **Text:** project names and agent labels are plain text ([invariant 10](../../engineering/invariants.md)). Agent labels come only from `CLI_LABELS`. Every other word is Lokkit's, below.

## Strip

- **File path:** `src/app/renderer/Strip.tsx`, with `strip.css`.
- **Base component:** new; reuses [Icon](Icon.md), `IconButton` and its `Tooltip`.
- **Design delta (redesign):** macOS's title bar ("‹project› — Lokkit") → a `--size-strip` (40 px) Lokkit strip. The field moves from each project page's `body` to the strip page. macOS still draws the window buttons, in the strip.
- **Props/types:** `{ view: TabsView; onSelect(id); onClose(id); onAdd(); onMenu(id) }`.
  - `TabsView`: `{ tabs: TabView[]; closed: { needs: number; working: number }; fullScreen: boolean; welcome: boolean }`.
  - `TabView`: `{ id: number; name: string; project: boolean; selected: boolean; mark: "folder" | "ring"; state: "" | "needs" | "finished"; back: boolean }`.
  - Task 10 adds `announce?: string`; task 11 the ProjectsButton's props.
- **Layout** (one layout at every width of 900 px or more):
  - Left to right: the space kept for the window buttons (`--size-window-buttons`, 76 px; `--space-4` in full screen, where macOS hides them), the tabs (gap `--space-1`), the + button, then the ProjectsButton, right-aligned.
  - The strip is padded `--space-1` at the top, `--space-2` at the right; tabs sit at its bottom-aligned centre, as drawn.
  - `app-region: drag` on the strip; `no-drag` on every tab and button.
- **Variants:** with project tabs; with only the "Open a project" tab; **Welcome** (first launch: Welcome and agents is showing): only the window-button space, no tabs and no buttons.
- **The field:** `strip.css` imports `tokens.css` and draws the field across the whole page, as `body` did in `app.css`: `--ambient-base` with `--ambient-pool-cool` from the top-left and `--ambient-pool-glow` from the bottom-right. The project views are see-through over it, so there is no seam under the strip.
- **Accessibility:** a `tablist` labelled "Projects". Roving tabindex: ← → move the focus between tabs, Home and End go to the first and last, Return and Space select. A polite live region (`aria-live="polite"`, cleared after each message) says each announcement once.
- **Motion:** fills fade over `--duration-fade` with `--ease-out`; none under `prefers-reduced-motion`.
- **Reduce transparency:** in the blocks at the end of `strip.css`: a hovered tab → `--surface-solid`, the selected tab → `--surface-solid-raised`. The field stays.

## Tab

- **Size:** `--size-tab` (30 px) high; it flexes between `--size-tab-min` (136 px) and `--size-tab-max` (212 px) by flex, never by a `style` attribute (the CSP refuses them). `--radius-md`, a 1 px border, transparent until selected.
- **Inside:** padded 7 px left (the board's, a local custom property) and `--space-1` right, gap `--space-2`: the mark (a `--size-icon` box holding a `--size-icon-line` icon), the name in `--type-body-strong`, then the state.
- **The name** shortens with an ellipsis; the full name, with its state, is the `title` ("tidepool · Needs you").
- **The mark:** `folder`; a turning `loader-circle` (the ring) while an agent works (task 10).
- **The close button:** `x` at `--size-icon-small` in a `--size-control` (24 px) box over the mark, `--radius-sm`, 2 px in from the tab's top-left. It shows, and the mark hides, on the selected tab, on hover, and while it has keyboard focus. Its own hover: `--glass-fill-strong` with `--ink`. Labelled "Close ‹name›". Only the selected tab's is in the Tab order.
- **Variants:** a project tab; the "Open a project" tab (`project: false`), whose name is "Open a project" and whose mark is `folder`. There is at most one.
- **States:**
  - **Default:** name `--ink-muted`, folder mark.
  - **Hover:** `--glass-fill` (light and dark alike), name `--ink`; the close button replaces the mark.
  - **Focus-visible:** a 2 px `--focus` ring **inset 2 px** (`outline-offset: -2px`), with the close button shown. This is a deliberate strip exception to the README's +2 px offset: tabs sit `--space-1` apart, so an outer ring would touch the next tab. The + button and the ProjectsButton use the same inset ring.
  - **Active and selected:** `--glass-fill-strong`, a `--glass-stroke` border and `--shadow-glass`, name `--ink`, close button shown.
  - **Disabled:** none. **Loading:** the ring (task 10). **Empty:** one "Open a project" tab. **Error:** none; main refuses quietly. An agent that stopped with an error shows as Needs you.
- **Out of view only:** the selected tab in a shown window shows no state, since the project itself does. Other tabs show at most one state; "Needs you" wins over working, and working over "Finished" (main decides, plan task 8).
- **State, wide** (task 10): a pill after the name, 20 px high (the board's, a local custom property), `--radius-pill`, `--type-caption`, padded `--space-1`–`--space-2`:
  - "Needs you": `--attention` on `--attention-tint` with a 1 px `--attention` border.
  - "Finished": `--build` on `--build-tint`.
  - A tab with a state draws its name in `--ink`.
- **State, slim:** **under 190 px wide** the pill becomes a 20 px mark in the same colours: "!" for Needs you, `check` (`--size-icon-small`) for Finished. The switch is CSS only, an `@container` query on the tab at the literal `190px`: `@container` can't read a custom property, so the number is written in `strip.css` and here.
- **Accessible name:** "‹name›" or "‹name›, needs you" or "‹name›, finished"; working adds ", working". The pills and marks are `aria-hidden`; colour is never the only signal.
- **Return** (task 10): a tab that comes back (`back`) rises from opacity 0 and 4 px down to rest over `--duration-reveal` with `--ease-out`, once. It never takes the focus or the selection.
- **The ring** turns once per `--duration-spin` (1,100 ms), linear, infinite, while working.
- **Under `prefers-reduced-motion`:** the ring is still and the return is instant.
- **The tab menu:** right-click, the context-menu key or ⇧F10 asks main for the native menu (`showTabMenu(id)`).

## The + button

- An `IconButton` (quiet, `plus`) named "Open another project", with its tooltip. Drawn in a 32 px slot after the last tab (the board's; it counts in the fit rule).
- It selects the "Open a project" tab, making one if there is none.
- **States:** as `IconButton`, with the inset focus ring.

## ProjectsButton

- **File path:** `src/app/renderer/Strip.tsx`, with its words from `projectsSummary` in `src/app/renderer/stripFit.ts` (task 11).
- **Base component:** new, on `.button` (quiet); reuses the Needs you pill.
- **Design delta:** no right-hand control → a right-aligned button.
- **Props/types:** `{ summary: { needs: number; more: number; background: number }; expanded: boolean; onToggle() }`.
- **Content, left to right:** the Needs you pill with "1 needs you" or "N need you"; then the words "N more · N working in background", each part only when it applies; then `chevron-down` at `--size-icon-line`. With nothing to say it is just the arrow.
  - Needs counts projects out of sight: closed tabs, and tabs that don't fit.
  - "N more" counts open tabs that don't fit.
  - "N working in background" counts closed tabs still working.
- **Size:** `--size-tab` high, padded `--space-2`, gap `--space-2`, `--radius-md`, `--type-caption`, no wrap.
- **Variants:** arrow only; with words.
- **States:** default `--ink-muted`; hover `--glass-fill`; focus-visible the inset `--focus` ring; active and expanded (`aria-expanded="true"`) `--glass-fill` with `--ink`; disabled, loading, error: none; empty: arrow only.
- **Accessibility:** `aria-haspopup="dialog"`, `aria-expanded`, and the accessible name from `projectsSummary`: "Projects", then each part, joined by ", ": "Projects, 1 needs you, 2 more, 1 working in background".
- **Motion:** fill over `--duration-fade`; none under `prefers-reduced-motion`.

## The gear (2026-12-28)

From the Settings plan (`p-e5c8ea570120`), step 1, and [`reference/settings/`](../reference/settings/README.md) `images/01`–`03`. It opens and closes the [Settings](Settings.md) page.

- **File path:** `src/app/renderer/Strip.tsx`, `strip.css`; the icon in `Icon.tsx`.
- **Base component:** reuses `IconButton` (quiet, `settings`).
- **Design delta:** the strip's end: the ProjectsButton only → the ProjectsButton, then the gear. Everything else is unchanged.
- **Props/types:** `TabsView.settings: boolean`; `onSettings()`. It sends `tabs:settings` with no payload.
- **Name** "Settings", tooltip "Settings ⌘,", `aria-pressed` while the page is open in the selected tab. While it is open no tab is drawn selected, as in the pictures: the tab reads as an unselected one, with its mark and state. `aria-selected` stays on it.
- **States:** default, hover, focus-visible (the inset ring), active, pressed (`--glass-fill` with `--ink`). Hidden on Welcome and agents. No disabled, loading, empty or error state.
- **Place:** always at the strip's right end, in the `no-drag` list, after the ProjectsButton in the Tab order. Its tooltip opens to its left, inside the strip: the project's page covers everything below the strip.
- **Motion:** the fill over `--duration-fade`; none under `prefers-reduced-motion`.
- **Verification viewports:** 900, 1280 and 1680 px wide.

## The fit rule (task 11)

From `boards/Main.dc.html`. Every number is named in `stripFit.ts` and here:

| Name | Value | What |
|---|---|---|
| window buttons | 76 px (`--size-window-buttons`; 16 px in full screen) | The space kept for macOS's buttons |
| + | 32 px | The + button's slot |
| end, with words | 168 px | The ProjectsButton when it has words |
| end, arrow only | 48 px | The ProjectsButton as the arrow alone |
| gear | 32 px | The gear's slot, `--size-button` and a `--space-1` gap (2026-12-28) |
| slot | 140 px | `--size-tab-min` plus the `--space-1` gap |

- `room = width − window buttons − + − (text ? 168 : 48) − gear`. *(The gear since 2026-12-28.)* `text` is true when there are tabs that don't fit or closed tabs.
- The number of tabs that fit is `⌊(room + 4) / 140⌋`.
- The tabs shown are the first that fit, in strip order. The selected tab is always shown: if it isn't among them, it takes the last slot.
- The tab width is `⌊min(212, (room − 4 × (n − 1)) / n)⌋`; under 190 px the tabs are slim.
- At 1,440 px with three tabs they are 212 px wide and wide; at 900 px with six they are slim (`images/12`).
- *Since 2026-12-28, with the gear:* at 900 px with six tabs, the first four fit (3 of them and the selected one when it is further on), and none is covered.

## ProjectsList

- **File path:** `src/app/renderer/Overlay.tsx`, drawn by `stripPage.tsx` for `#overlay` (task 12).
- **Base component:** new; reuses Button, [Icon](Icon.md), and the float pane rows' look.
- **Design delta:** no project list → a float pane at the top right, under the ProjectsButton.
- **Props/types:** `{ list?: { closed: ClosedRow[]; open: OpenRow[]; recent: RecentRow[] }; note?: { kind: "working" | "needs"; name: string; id: number }; short: boolean }`.
- **Look:** a float pane with **no blur**: `--glass-fill-modal` over `--ambient-base`, 1 px `--glass-stroke`, `--shadow-modal`, `--radius-lg`. `--size-pane` (340 px) wide, at the top right just under the strip, inset `--space-2`, padded `--space-2`, gap `--space-2`. Its maximum height is the page less `--space-8` and `--space-6`; it scrolls inside.
- **Sections,** each an h3 in `--type-caption` `--ink-muted`, split by `--glass-stroke` hairlines. A section with no rows is left out.
  1. **"Closed, not finished"**, in close order: the ring or folder, the name, under it the agents and time in `--type-caption` `--ink-muted` ("‹agent›, ‹agent› · 12 min"; "just now" under a minute, "N min" under an hour, then "N h"), or "Needs you" in `--attention` at the right; then a Stop button labelled "Stop agents in ‹name›".
  2. **"Open"**, in strip order: the ring or folder, the name, its state word at the right ("Needs you" `--attention`, "Working" `--ink-muted`, "Finished" `--build`), and `check` on the tab in view.
  3. **"Recent"**: idle closed tabs and the server's recents in no tab, newest first, each with `ago()`'s time in `--ink-muted`. 3 rows, or 1 when the window is under 700 px tall (`short`). Only with fewer than 6 open tabs.
  4. **Footer:** `plus` and "Open another project".
- **A row:** at least `--size-option` (32 px) high, `--radius-sm`, padded `--space-1`–`--space-2`, gap `--space-2`, name in `--type-body` `--ink`, its mark `--ink-muted`.
- **States:** default; hover `--float-hover`; focus-visible the 2 px `--focus` ring (inset, as in the strip); active `--float-selected`; disabled: none; loading: a pressed Stop reads as pressed until main answers; empty: as above; error: none.
- **Accessibility:** `role="dialog"` labelled "Projects", with h3 sections. Focus starts on the first row; ↑ ↓ move between rows. Escape or a click outside the pane asks main to dismiss; the focus then returns to the ProjectsButton.
- **Motion:** fills over `--duration-fade`; no entrance motion; none under `prefers-reduced-motion`.
- **Reduce transparency:** `--surface-solid-raised`.

## ClosedNote

- **File path:** `src/app/renderer/Overlay.tsx` (task 12).
- **Shows** after closing a project that is working or needs the user, in the list's place and look, padded `--space-4`, gap `--space-3`. Never with the list.
- **Words:**
  - Working: "**‹name› is still working.** Its tab comes back when the agent finishes or needs you." Buttons: [Stop agents] [Keep working].
  - Needs the user: "**‹name› still needs you.** It waits in the list of projects until you answer." Buttons: [Stop agents] [Keep waiting].
  - The first sentence is `--type-body-strong`, the rest `--type-body`.
- **Buttons:** Stop agents is a Button; Keep working or Keep waiting a quiet Button. Words stay on both: they end or keep work.
- **Closes** on Keep, a click outside, Escape, or when that tab comes back. The focus returns to the selected project.
- **Accessibility:** `role="dialog"` labelled by its first sentence; the focus starts on Keep working or Keep waiting.

## Announcements

Once each, politely:

| When | Words |
|---|---|
| A working tab is closed | "‹name› is closed and still working." |
| A tab that needs the user is closed | "‹name› is closed and still needs you." |
| A closed tab comes back needing the user | "‹name› needs you." |
| A closed tab comes back finished | "‹name› has finished." |

## Menus (native; macOS draws them)

- **A tab's menu:** Close Tab (⇧⌘W), Stop Agents and Close (⌥⇧⌘W), a separator, Close Other Tabs.
- **File menu** (`images/8-file-menu.png`, without its "New" labels): Open Project… ⌘O, Open Recent ▸ (a submenu of recent projects, rebuilt when the list changes), New Session ⌘T, Attach Files… ⇧⌘A, Save as Snippet… ⌥⌘S, Set Up Engineering Docs…, Re-link Moved Project… *(since 2026-12-28; Snippets…, Build Setup Command…, MCP Servers… and Defaults… moved to [Settings](Settings.md))*, and at its end Close Tab ⇧⌘W, Stop Agents and Close ⌥⇧⌘W, Close Window with no shortcut.
- **Lokkit menu** (2026-12-28, [`reference/settings/`](../reference/settings/README.md) `images/03`): About Lokkit, Settings… ⌘,, Services ▸, Hide Lokkit ⌘H, Hide Others ⌥⌘H, Show All, Quit Lokkit ⌘Q, with separators as drawn. On Welcome and agents Settings… does nothing.
- **Window menu:** Minimize, Zoom, Bring All to Front, plus Show Next Tab ⌃Tab and Show Previous Tab ⌃⇧Tab. ⌘1 to ⌘8 pick that tab in strip order, tabs that don't fit included; ⌘9 picks the last.
- ⌘T, ⌘W and ⇧⌘[ ] stay with conversations.

## Tokens

`--size-strip`, `--size-tab`, `--size-tab-min`, `--size-tab-max`, `--size-window-buttons`, `--duration-spin` (new, 2026-12-27), and `--size-control`, `--size-icon`, `--size-icon-line`, `--size-icon-small`, `--size-pane`, `--size-option`, `--space-1`, `--space-2`, `--space-3`, `--space-4`, `--space-6`, `--space-8`, `--radius-sm`, `--radius-md`, `--radius-lg`, `--radius-pill`, `--type-body`, `--type-body-strong`, `--type-caption`, `--ink`, `--ink-muted`, `--glass-fill`, `--glass-fill-strong`, `--glass-fill-modal`, `--glass-stroke`, `--shadow-glass`, `--shadow-modal`, `--float-hover`, `--float-selected`, `--attention`, `--attention-tint`, `--build`, `--build-tint`, `--focus`, `--ambient-base`, `--ambient-pool-cool`, `--ambient-pool-glow`, `--surface-solid`, `--surface-solid-raised`, `--duration-fade`, `--duration-reveal`, `--ease-out`. No new colour.

## Verification viewports

900×600, 1280×800 and 1440×900, in light, dark and Reduce transparency; Reduce motion for the ring and the return; 3, 7 and 12 tabs for the fit rule.

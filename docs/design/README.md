# Lokkit design

- **Status:** the M2 placeholder design, chosen by the user on 2026-12-09: "Just do something minimal. I'll do a visual redesign afterwards when we get this functional." A later redesign replaces this page, the tokens and the component specs.
- **Source:** the M2 plan (`m2-discuss-in-lokkit`), Section 4, Design direction and Design tokens.
- **Tokens:** [`src/app/renderer/tokens.css`](../../src/app/renderer/tokens.css), declared in [`manifest.json`](manifest.json).

## Surface

- **Kind:** Operate. Lokkit is a tool you work in, not a page you read.
- **Primary path:** open a project → start or resume a thread → discuss → plan → save (M3) → approve → build → (plan change) → review → merge (M4a, 2026-12-10; the plan change added in M4b, 2026-12-11).
- **Impression:** the terminal is the product. The chrome only says which agent is running, in which mode, and with which limits, and shows the threads, plans and notes around it.

## Direction: Quiet Native

- **Type:**
  - Chrome: `--font-ui` (the macOS system font), 13 px regular and semibold, with a 20 px semibold empty-state title.
  - Terminal: `--font-mono` (SF Mono), 13 px.
- **Colour:** cool neutrals that follow the OS light or dark theme, plus one colour per mode: blue for Discuss, violet for Plan, green for Build (M4a, 2026-12-10). Mode is always also shown in words.
- **Layout** (M3, 2026-12-10):
  - One window per project, at least 900×600.
  - Three columns, a CSS grid: the [ThreadList](components/ThreadList.md) on the left (`--size-sidebar`, 220 px), the selected thread's panel in the centre (`minmax(320px, 1fr)`), and the [PlansPane](components/PlansPane.md) on the right (`--size-pane`, 360 px).
  - At window load both side columns are open when the window is 1100 px wide or wider; below that the plans pane starts closed. View → Toggle Threads (⌥⌘1) and Toggle Plans & Notes (⌥⌘2) open and close each.
  - The centre is a 28 px panel header (`--size-header`), then the terminal fills the rest. A past thread shows [PastThreadPanel](components/SessionPanel.md#pastthreadpanel) instead.
  - M4a (2026-12-10): a Build's review view replaces its terminal in the centre column while it's open. The terminal stays mounted, and a button switches back to it.
  - Lists use 28 px rows (`--size-row`).
  - The ThreadList replaced M2's top tab strip (SessionTabs), deleted in M3's cleanup task.
- **Motion:** only the CLI-version warning fades in (`--duration-fade`, `--ease-out`), and not at all under `prefers-reduced-motion`.
- **Verification viewports** (a desktop app): 900×600, 1280×800 and 1680×1050, in light and dark. M4b's components (2026-12-11) add 1200×800, the narrowest width at which both side columns open at load.

## Token rules

- Two layers: `/* @primitive */` holds raw values; `/* @semantic */` maps them to roles. Components use semantic tokens, plus the spacing, size, type and motion primitives.
- Light values sit in `:root`. Dark values override them in `@media (prefers-color-scheme: dark)`, so the app follows the OS with no script.
- No colour value appears outside `tokens.css`.
- Terminal colours (`--color-terminal-*`) feed xterm.js through `getComputedStyle`, so they stay plain `var()` references, never `light-dark()`: a custom property holding `light-dark()` isn't resolved by `getComputedStyle`.

## Contrast

WCAG 2.2 AA: 4.5:1 for text, 3:1 for the focus ring. Computed on 2026-12-09 from the token values with the WCAG relative-luminance formula, by a one-off script that isn't committed. The `--color-mode-build` rows were computed the same way on 2026-12-10.

| Pair | Light | Dark |
|---|---|---|
| `--color-text` on `--color-bg` | 15.46 | 15.46 |
| `--color-text` on `--color-surface` | 16.83 | 12.80 |
| `--color-text-muted` on `--color-bg` | 4.66 | 6.54 |
| `--color-text-muted` on `--color-surface` | 5.07 | 5.42 |
| `--color-mode-discuss` on `--color-bg` | 5.11 | 6.41 |
| `--color-mode-discuss` on `--color-surface` | 5.57 | 5.31 |
| `--color-mode-plan` on `--color-bg` | 5.76 | 6.62 |
| `--color-mode-plan` on `--color-surface` | 6.27 | 5.48 |
| `--color-mode-build` on `--color-bg` | 5.30 | 7.94 |
| `--color-mode-build` on `--color-surface` | 5.77 | 6.58 |
| `--color-warning-text` on `--color-warning-bg` | 6.76 | 9.48 |
| `--color-danger-text` on `--color-bg` | 5.53 | 6.06 |
| `--color-danger-text` on `--color-surface` | 6.02 | 5.02 |
| `--color-terminal-fg` on `--color-terminal-bg` | 16.83 | 15.46 |
| `--color-terminal-fg` on `--color-terminal-selection` | 11.28 | 6.46 |
| `--color-focus` on `--color-bg` (3:1) | 5.11 | 6.41 |
| `--color-focus` on `--color-surface` (3:1) | 5.57 | 5.31 |

Every pair passes. The terminal's own ANSI colours come from the agent CLIs and xterm.js defaults; they are out of scope until the redesign.

## Components

- [OpenProject](components/OpenProject.md): the empty window, before a project is open.
- [ThreadList](components/ThreadList.md): the project's threads, live and past, in the left column (M3).
- [SessionPanel](components/SessionPanel.md): one session's header, version warning and terminal, and PastThreadPanel for a thread that isn't running (M3).
- [PlansPane](components/PlansPane.md): saved plans, their tasks and lineage, and discussion notes, in the right column (M3).
- [BuildReview](components/BuildReview.md): a Build's commits, task by task, with Merge and Request changes, in the centre column (M4a).
- [SetupCommandDialog](components/SetupCommandDialog.md): the project's setup command, run in each new Build or scratch worktree (M4a; scratch named in M5).
- [McpServersDialog](components/McpServersDialog.md): the project's MCP server allowlist (M5).

## Accessibility (non-negotiable)

- AA contrast in both themes (table above) and a visible `:focus-visible` ring.
- Every action is reachable from the macOS menu with accelerators, including leaving a focused terminal: F6 focuses the threads list and ⇧F6 the plans pane (M3).
- Agent-written text (plan bodies, titles, notes, diff lines) is shown only as text: no raw HTML and no links ([invariant 10](../engineering/invariants.md)).
- Mode and limits are shown in words, never by colour alone.
- xterm.js screen reader mode follows macOS accessibility.
- Motion respects `prefers-reduced-motion`.

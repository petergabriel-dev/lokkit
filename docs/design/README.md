# Lokkit design

- **Status:** the M5 redesign: Signal, picked by the project owner on 2026-12-12 from plan B's prototype. It replaces Quiet Native, the M2 placeholder (2026-12-09). M7 adds the chat style Worklog inside Signal, picked by the project owner on 2026-12-14; it replaces the terminal in the centre column. M9a adds Home, a fifth mode, and the Defaults dialog (2026-12-16), with no redesign. M9b adds Home's work rows, the mirrored question, the Approve Build card and the Agent select beside Approve Build (2026-12-16), with no redesign and no token.
- **Source:** M5 plan B (`p-3a25b7cb78de`), Section 4, Redesign target and Directions (Signal); the M7 plan (`m7-chat-view`), Redesign target and Frontend Component Specs (Worklog); the M9a plan (`m9a-home`), tasks 1 and 8–10 (Home); the M9b plan (`m9b-home-work`), tasks 1 and 6–8 (Home's work rows).
- **Tokens:** [`src/app/renderer/tokens.css`](../../src/app/renderer/tokens.css), declared in [`manifest.json`](manifest.json). Contrast is checked by [`tokens.test.ts`](../../src/app/renderer/tokens.test.ts).

## Surface

- **Kind:** Operate. Lokkit is a tool you work in, not a page you read.
- **Primary path:** open a project → start or resume a thread → discuss → plan → save (M3) → approve → build → (plan change) → review → merge (M4a, 2026-12-10; the plan change added in M4b, 2026-12-11).
- **From M9a (2026-12-16):** open a project → Home starts → discuss in Home (Home may make a small change itself) → confirm the handoff on a card or by a typed yes → a Plan conversation starts → save → approve → build → review → merge. Manual sessions stay under File → New Session.
- **From M9b (2026-12-16):** after the handoff, Home lists each planner and Build as a live row: the user answers a planner's card questions there, approves the requested Build on Home's card (agent, model and effort), and opens the review from the Build's row. Merge stays in the review.
- **Impression:** the conversation is the product. The chrome only says which agent is running, in which mode, and with which limits, and shows the threads, plans and notes around it (M7, 2026-12-14; until M7 it read "the terminal is the product").

## Direction: Signal

- **Concept:** the mode leads. The chrome's one job is to say which agent is running, in which mode and with which limits, without crowding the conversation.
- **Type:**
  - Chrome: `--font-ui` (the macOS system font). `--text-xs` (12 px) semibold for mode chips and meta (counts, dates, status), `--text-sm` (13 px) for body, `--text-md` (15 px) semibold for titles (plan, review, dialog), and `--text-lg` (20 px) semibold for the empty-state title.
  - Code, tool lines and tool output: `--font-mono` (SF Mono). It set the terminal at 13 px until M7.
- **Colour:** cool slate neutrals that follow the OS light or dark theme, plus one colour per mode: blue for Discuss, violet for Plan, green for Build, orange for Code (M8b, 2026-12-15), and teal for Home (M9a, 2026-12-16). Each mode also has a tint (`--color-mode-<mode>-tint`) for its chip and the header band. Mode is always also shown in words.
- **Lines and chips:**
  - 1 px `--color-border` between columns.
  - The centre header is a band filled with the active mode's tint, with a bottom border and no left rule.
  - Every `.mode-word`, in rows and in the header, is a chip: mode-colour text on the mode tint, `--radius-2`, padding 0 `--space-1`, `--text-xs` semibold.
  - A selected row is filled with `--color-surface` and has a 2 px left rule in its mode colour.
  - Inside a panel, the user's messages carry a 2 px left rule in the mode colour (Worklog, M7; until then the terminal cursor took it).
- **Layout** (M3, 2026-12-10; kept in M5):
  - One window per project, at least 900×600.
  - Three columns, a CSS grid: the [ThreadList](components/ThreadList.md) on the left (`--size-sidebar`, 220 px), the selected thread's panel in the centre (`minmax(320px, 1fr)`), and the [PlansPane](components/PlansPane.md) on the right (`--size-pane`, 360 px).
  - At window load both side columns are open when the window is 1100 px wide or wider; below that the plans pane starts closed. View → Toggle Threads (⌥⌘1) and Toggle Plans & Notes (⌥⌘2) open and close each.
  - The centre is a panel header at least `--size-header` (32 px) high, then the chat view fills the rest (the terminal until M7). The CLI and mode always show in full; only the limits shorten. When the centre is narrow, the progress, state and buttons wrap to a second line before the mode would be cut, so nothing else is cut off (MF11). The page itself never scrolls (`html` and `body` clip): each column scrolls on its own, and the narrowest columns add up to the 900 px minimum window width (review fix, 2026-12-12). A past thread shows [PastThreadPanel](components/SessionPanel.md#pastthreadpanel) instead.
  - A Build's review view replaces its session panel in the centre column while it's open (M4a). The panel stays mounted, so its conversation and draft survive, and Back to conversation switches back to it (M7).
  - Lists use 28 px rows (`--size-row`). Small buttons are 24 px high.
- **Motion:** only the header band's background crossfades on a mode change (Switch to Plan), over `--duration-fade` with `--ease-out`. The version warning doesn't fade. Nothing moves under `prefers-reduced-motion`.
- **Verification viewports** (a desktop app): 900×600, 1200×800, 1280×800 and 1680×1050, in light and dark.

## Chat: Worklog

The centre column's chat view, from M7 (2026-12-14). It replaces the terminal and sits inside Signal: the mode colours and tints, chips, `--font-ui` and `--font-mono`, the three columns and the header band are pinned by Signal and don't vary.

- **Concept:** a log of work, not a messenger. Dense, flat, full-width rows separated by hairlines, read top to bottom like a worklog; no bubbles, no avatars, no alignment by speaker.
- **Speakers:**
  - The user's messages carry a 2 px left rule in the active mode's colour, plain text with its line breaks kept.
  - The agent's text is Markdown rendered as React elements in `--font-ui` `--text-sm`, prose capped at 88ch and left-aligned. Links and images show as plain text.
  - Lokkit's own notices are muted lines; an error notice is `--color-danger-text` with `role="alert"`.
- **Tool calls:** one compact `--size-row` line each, in `--font-mono`: the tool's name, a one-line summary that ends in an ellipsis, then its state in words ("running", "ok" or "failed"). The line is a button that expands to the output or diff, shown as a `pre` on `--color-code-bg` that scrolls sideways.
- **Questions:** an agent's question is a card row in the transcript ([Chat](components/Chat.md#questioncard)), with native radios or checkboxes.
- **Composer:** docked at the bottom of the centre column above a hairline; the field grows to `--size-composer-max`, then scrolls. Enter sends; Shift+Enter adds a line.
- **Motion:** none. The transcript follows new rows only while it's already at the bottom.
- **Components:** [Chat](components/Chat.md) (Transcript, Composer, QuestionCard), mounted in [SessionPanel](components/SessionPanel.md#m7-chat-view).

## Token rules

- Two layers: `/* @primitive */` holds raw values, named by hue and step (`--slate-600`, `--blue-300`); `/* @semantic */` maps them to roles. Components use semantic tokens, plus the spacing, size, type and motion primitives.
- Light values sit in `:root`. Dark values override them in `@media (prefers-color-scheme: dark)`, so the app follows the OS with no script.
- No colour value appears outside `tokens.css`.
- `--color-control-border` is for input, checkbox and button borders; `--color-border` is for hairlines between areas.
- `--color-mode-<mode>-tint` is the background for that mode's chip and header band.
- `--color-scrim` dims the window behind a modal dialog (`.dialog::backdrop`).
- `--color-code-bg` is the background of code blocks and expanded tool output in the chat view (M7).
- `--size-composer-max` is the tallest the Composer's field grows before it scrolls (M7).
- The terminal's `--color-terminal-*` tokens and the primitives only they used went with the terminal in M7 (2026-12-14).

## Contrast

WCAG 2.2 AA: 4.5:1 for text and the mode colours; 3:1 for the focus ring and control borders. `tokens.test.ts` computes every pair below from the base tokens with the WCAG relative-luminance formula and fails if one drops under its minimum; this table is copied from its output (2026-12-12; the `--color-code-bg` rows added and the terminal's rows removed 2026-12-14; the Code mode rows added 2026-12-15; the Home mode rows added 2026-12-16).

| Pair | Light | Dark |
|---|---|---|
| `--color-text` on `--color-bg` | 16.25 | 16.44 |
| `--color-text` on `--color-surface` | 17.75 | 15.07 |
| `--color-text` on `--color-mode-discuss-tint` | 15.21 | 13.51 |
| `--color-text` on `--color-mode-plan-tint` | 15.01 | 13.71 |
| `--color-text` on `--color-mode-build-tint` | 15.54 | 12.65 |
| `--color-text` on `--color-mode-code-tint` | 15.50 | 13.30 |
| `--color-text` on `--color-mode-home-tint` | 15.39 | 12.75 |
| `--color-text-muted` on `--color-bg` | 5.68 | 7.56 |
| `--color-text-muted` on `--color-surface` | 6.20 | 6.94 |
| `--color-text-muted` on `--color-mode-discuss-tint` | 5.32 | 6.21 |
| `--color-text-muted` on `--color-mode-plan-tint` | 5.25 | 6.31 |
| `--color-text-muted` on `--color-mode-build-tint` | 5.43 | 5.82 |
| `--color-text-muted` on `--color-mode-code-tint` | 5.42 | 6.12 |
| `--color-text-muted` on `--color-mode-home-tint` | 5.38 | 5.87 |
| `--color-mode-discuss` on `--color-bg` | 5.33 | 7.55 |
| `--color-mode-discuss` on `--color-surface` | 5.82 | 6.92 |
| `--color-mode-discuss` on `--color-mode-discuss-tint` | 4.99 | 6.20 |
| `--color-mode-plan` on `--color-bg` | 5.85 | 7.65 |
| `--color-mode-plan` on `--color-surface` | 6.39 | 7.02 |
| `--color-mode-plan` on `--color-mode-plan-tint` | 5.41 | 6.38 |
| `--color-mode-build` on `--color-bg` | 5.64 | 9.56 |
| `--color-mode-build` on `--color-surface` | 6.16 | 8.77 |
| `--color-mode-build` on `--color-mode-build-tint` | 5.39 | 7.36 |
| `--color-mode-code` on `--color-bg` | 5.38 | 9.00 |
| `--color-mode-code` on `--color-surface` | 5.88 | 8.26 |
| `--color-mode-code` on `--color-mode-code-tint` | 5.14 | 7.28 |
| `--color-mode-home` on `--color-bg` | 5.74 | 9.64 |
| `--color-mode-home` on `--color-surface` | 6.27 | 8.84 |
| `--color-mode-home` on `--color-mode-home-tint` | 5.44 | 7.48 |
| `--color-danger-text` on `--color-bg` | 5.33 | 7.28 |
| `--color-danger-text` on `--color-surface` | 5.83 | 6.67 |
| `--color-warning-text` on `--color-warning-bg` | 7.08 | 9.55 |
| `--color-text` on `--color-code-bg` | 15.79 | 15.07 |
| `--color-text-muted` on `--color-code-bg` | 5.52 | 6.94 |
| `--color-danger-text` on `--color-code-bg` | 5.18 | 6.67 |
| `--color-focus` on `--color-bg` (3:1) | 5.33 | 7.55 |
| `--color-focus` on `--color-surface` (3:1) | 5.82 | 6.92 |
| `--color-control-border` on `--color-bg` (3:1) | 3.37 | 3.90 |
| `--color-control-border` on `--color-surface` (3:1) | 3.69 | 3.58 |

Every pair passes.

## Components

- [OpenProject](components/OpenProject.md): the empty window, before a project is open.
- [ThreadList](components/ThreadList.md): the project's threads, live and past, in the left column (M3).
- [SessionPanel](components/SessionPanel.md): one session's header, version warning and chat view (a terminal until M7), and PastThreadPanel for a thread that isn't running (M3).
- [Chat](components/Chat.md): the chat view's Transcript, Composer and QuestionCard (M7); since M9b also Home's WorkRow and ApproveBuildCard.
- [PlansPane](components/PlansPane.md): saved plans, their tasks and lineage, and discussion notes, in the right column (M3).
- [BuildReview](components/BuildReview.md): a Build's commits, task by task, with Merge and Request changes, in the centre column (M4a).
- [SetupCommandDialog](components/SetupCommandDialog.md): the project's setup command, run in each new Build worktree (M4a; scratch worktrees, named in M5, went in M7).
- [McpServersDialog](components/McpServersDialog.md): the project's MCP server allowlist (M5).
- [DefaultsDialog](components/DefaultsDialog.md): the project's default agent, model and effort for Home and for planners (M9a).

## Accessibility (non-negotiable)

- AA contrast in both themes (table above, enforced by `tokens.test.ts`) and a visible 2 px `:focus-visible` ring in `--color-focus` with a 2 px offset.
- Every pointer target is at least 24×24 px (WCAG 2.2 SC 2.5.8). The impeccable playbook's 44 px touch-target gate doesn't apply: Lokkit is a pointer-and-keyboard macOS app with a 900×600 minimum window (constraint recorded 2026-12-12).
- Every action is reachable from the macOS menu with accelerators: F6 focuses the threads list and ⇧F6 the plans pane (M3), from anywhere, the Composer included. File → Defaults… opens the DefaultsDialog (M9a); File → New Session keeps the manual Discuss, Plan and Code sessions.
- Agent-written text (plan bodies, titles, notes, diff lines, errors, and from M7 chat messages, tool output and questions) is shown only as text: no raw HTML and no links ([invariant 10](../engineering/invariants.md)). Chat Markdown becomes React elements, with links and images as plain text.
- Mode, limits and Build state are shown in words, never by colour alone. Every thread row shows its mode word, titled rows included (M5).
- The conversation is native text: a screen reader reads it with no special mode (M7; xterm.js's screen reader mode is gone).
- Motion respects `prefers-reduced-motion`.

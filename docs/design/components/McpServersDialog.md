# McpServersDialog

The project's MCP allowlist: the user-level MCP servers from Claude Code and Codex that Lokkit lets this project's sessions run, in every mode (roadmap row 43). Opened from File → MCP Servers…. Frozen in the M5 plan A, task 0 (2026-12-12).

- **File path:** `src/app/renderer/McpServersDialog.tsx`.
- **Base component:** new, on the native `<dialog>` element, like [SetupCommandDialog](SetupCommandDialog.md).
- **Design delta:** not a redesign; existing tokens.
- **Props/types:** `{ open; servers: { name: string; clis: ("claude" | "codex")[]; command: string }[]; allowed: string[]; error?: string; onSave(names: string[]); onClose() }`.
- **Variants:** one.
- **States:**
  - **Default.**
  - **Hover and active:** the native checkbox and button looks.
  - **Focus-visible:** the `--color-focus` ring. *Superseded by M10d (Clear Glass), below.*
  - **Disabled:** Save while unchanged or saving.
  - **Loading:** "Loading servers…", then "Saving…".
  - **Empty:** "No MCP servers in your Claude Code or Codex user settings."
  - **Error:** with `role="alert"`, in `--color-danger-text`. *Superseded by M10d (Clear Glass), below.*
- **Tokens:** `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-danger-text`, `--color-warning-bg`, `--color-warning-text`, `--font-mono`, `--text-sm` and the spacing tokens. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** centred, at most 520 px wide:
  - the heading "MCP servers for this project";
  - a warning line in the warning colours: "Servers you tick run outside the agent's sandbox with your permissions, in conversations, planners and Builds, and can write wherever you can." (the §28 fixes replaced "in Discuss, Plan and Build"); *Superseded by M10d (Clear Glass), below.*
  - a fieldset of checkboxes, one per server: its name, the CLIs that define it (Claude Code, Codex) and its command in `--font-mono`, cut with an ellipsis and shown in full in `title`. The list scrolls past 8 rows;
  - Cancel and Save.
- **Motion:** none.
- **Accessibility:**
  - `showModal()`, labelled by its heading, with a fieldset and legend.
  - Each checkbox has its own label.
  - Esc cancels, and focus returns to where it was.
- **Behaviour:**
  - The list comes from the main process: names, CLIs and commands only, never env, args or headers.
  - Save sends the ticked names only. The confirmation is the main process's dialog.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

## M5 redesign (Signal), frozen in plan B

The dialog in the Signal direction, with a scrim dimming the window behind it. Frozen in M5 plan B, task 3 (2026-12-12), for task 10. See the [design README](../README.md#direction-signal).

- **Superseded:** the border of the checkboxes and the list, `--color-border` → `--color-control-border` (M5). *Superseded by M10d (Clear Glass), below.*
- **File path:** `src/app/renderer/McpServersDialog.tsx` and the `.dialog*` rules in `src/app/renderer/app.css`.
- **Base component:** restyle McpServersDialog.
- **Design delta (redesign, before → Signal):**
  - **Backdrop:** Chromium's default, barely visible → `.dialog::backdrop` filled with `--color-scrim`, in both themes. *Superseded by M10d (Clear Glass), below.*
  - **Corners:** `--radius-1`, now Signal's value. *Superseded by M10d (Clear Glass), below.*
  - **Padding:** `--space-4` → `--space-inset`. *Superseded by M10d (Clear Glass), below.*
  - **Title:** `--text-sm` semibold → `--text-md` semibold. *Superseded by M10d (Clear Glass), below.*
  - **Field and checkbox borders:** `--color-border` → `--color-control-border`. *Superseded by M10d (Clear Glass), below.*
  - **Open motion:** none.
- **Props/types:** unchanged.
- **Variants:** the warning band, then the server rows with checkboxes, then the actions.
- **States:**
  - **Default:** as above.
  - **Hover and active:** on buttons, as Button.
  - **Focus-visible:** the 2 px `--color-focus` ring on fields, checkboxes and buttons. *Superseded by M10d (Clear Glass), below.*
  - **Disabled:** Save while unchanged or busy.
  - **Loading:** busy labels.
  - **Empty:** the MCP dialog's "no servers" text; none for the setup command.
  - **Error:** `role="alert"` in `--color-danger-text`. *Superseded by M10d (Clear Glass), below.*
- **Tokens:** `--color-surface`, `--color-bg`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-scrim`, `--font-ui`, `--font-mono`, `--text-sm`, `--text-md`, `--size-row`, `--space-1` to `--space-3`, `--space-6`, `--space-inset` and `--radius-1`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** `min(520px, 100vw − 2 × --space-6)` wide and inside the window at every viewport; past 8 rows, the MCP list scrolls.
- **Motion:** none.
- **Accessibility:** a native `<dialog>` opened with `showModal()` (focus trap, Esc cancels), `aria-labelledby` its title, the warning band's text unchanged. Saving still goes through the main-process confirmation.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M10d: Clear Glass (2026-12-20)

The dialog in Clear Glass. Frozen in the M10d plan (`m10d-clear-glass`), task 2 (2026-12-20). Look only: copy, labels, behaviour, keyboard, layout logic and structure are unchanged. A line above marked *Superseded by M10d (Clear Glass), below.* is superseded for its look only; its words and behaviour stand. See the [design README](../README.md#direction-clear-glass).

- **File path:** `src/app/renderer/McpServersDialog.tsx` and the `.dialog*` rules in `src/app/renderer/app.css`.
- **Base component:** restyle McpServersDialog: the dialog pane as [SetupCommandDialog](SetupCommandDialog.md#m10d-clear-glass-2026-12-20), the warning line, the server list and its rows, and the buttons.
- **Derived (no board):** the pane takes the [WorkerModal](WorkerModal.md#m10d-clear-glass-2026-12-20)'s modal pane, and the buttons take [Button](OpenProject.md#m10d-clear-glass-2026-12-20).
- **Design delta (Signal → Clear Glass):**
  - **Pane, backdrop, title, buttons and motion:** as SetupCommandDialog's M10d section: `--glass-fill-modal` with the sheen, `--radius-xl`, `--shadow-modal`, `--space-6` padding, over `--scrim`; title `--type-title`; fades in and lifts 8 px over `--duration-modal`.
  - **Legend:** → `--type-caption`, `--ink-muted`.
  - **Server rows:** 28 px (`--size-row`) → `--size-button` high, split by 1 px `--glass-stroke` hairlines; checkboxes native.
  - **List:** a `--color-control-border` box → no box; it scrolls past 8 rows, at most 8 × `--size-button` high.
  - **Server name:** → `--type-body-strong`. The CLIs and the command → `--ink-muted`; the command stays `--font-mono`, cut with an ellipsis.
  - **Empty and loading text:** → `--ink-muted`.
  - **Error:** `--color-danger-text` → `--danger`.
- **Tokens:** SetupCommandDialog's M10d tokens, plus `--type-body-strong` and `--size-button`.
- **States:**
  - **Default:** as above.
  - **Hover and active:** on buttons, as Button; checkboxes native.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on checkboxes and buttons.
  - **Disabled:** Save while unchanged or saving.
  - **Loading:** "Loading servers…", then "Saving…".
  - **Empty:** "No MCP servers in your Claude Code or Codex user settings." in `--ink-muted`.
  - **Error:** `--danger` with `role="alert"`.
- **Reduce transparency:** the pane → `--surface-solid-raised`; buttons as Button; the list and rows have no fill and stay clear.
- **Boards:** derived (no board).
- **The warning line** ("Servers you tick run outside the agent's sandbox…"): Decided in the build (2026-12-21), from the Clear Glass rule that `--attention` marks what needs the user: Signal's warning colours map one to one, `--color-warning-text` → `--attention` and `--color-warning-bg` → `--attention-tint`, drawn as the attention Alert (`--attention` border on `--attention-tint`, `--radius-md`). Their words stay.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

## §28 fixes (2026-12-22)

Frozen in the §28 plan (`lokkit-live-26`), task 1 (2026-12-22). Each line names its finding in the [live-session checklist](../../checklists/live-sessions.md), section 28. Everything not named here stays as above. No new token, no motion.

- **Warning copy (L33):** "Servers you tick run outside the agent's sandbox with your permissions, in conversations, planners and Builds, and can write wherever you can." The look, the confirmation and what Save does are unchanged.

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
  - **Focus-visible:** the `--color-focus` ring.
  - **Disabled:** Save while unchanged or saving.
  - **Loading:** "Loading servers…", then "Saving…".
  - **Empty:** "No MCP servers in your Claude Code or Codex user settings."
  - **Error:** with `role="alert"`, in `--color-danger-text`.
- **Tokens:** `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-danger-text`, `--color-warning-bg`, `--color-warning-text`, `--font-mono`, `--text-sm` and the spacing tokens.
- **Layout per breakpoint:** centred, at most 520 px wide:
  - the heading "MCP servers for this project";
  - a warning line in the warning colours: "Servers you tick run outside the agent's sandbox with your permissions, in Discuss, Plan and Build, and can write wherever you can.";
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

- **Superseded:** the border of the checkboxes and the list, `--color-border` → `--color-control-border` (M5).
- **File path:** `src/app/renderer/McpServersDialog.tsx` and the `.dialog*` rules in `src/app/renderer/app.css`.
- **Base component:** restyle McpServersDialog.
- **Design delta (redesign, before → Signal):**
  - **Backdrop:** Chromium's default, barely visible → `.dialog::backdrop` filled with `--color-scrim`, in both themes.
  - **Corners:** `--radius-1`, now Signal's value.
  - **Padding:** `--space-4` → `--space-inset`.
  - **Title:** `--text-sm` semibold → `--text-md` semibold.
  - **Field and checkbox borders:** `--color-border` → `--color-control-border`.
  - **Open motion:** none.
- **Props/types:** unchanged.
- **Variants:** the warning band, then the server rows with checkboxes, then the actions.
- **States:**
  - **Default:** as above.
  - **Hover and active:** on buttons, as Button.
  - **Focus-visible:** the 2 px `--color-focus` ring on fields, checkboxes and buttons.
  - **Disabled:** Save while unchanged or busy.
  - **Loading:** busy labels.
  - **Empty:** the MCP dialog's "no servers" text; none for the setup command.
  - **Error:** `role="alert"` in `--color-danger-text`.
- **Tokens:** `--color-surface`, `--color-bg`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-scrim`, `--font-ui`, `--font-mono`, `--text-sm`, `--text-md`, `--size-row`, `--space-1` to `--space-3`, `--space-6`, `--space-inset` and `--radius-1`.
- **Layout per breakpoint:** `min(520px, 100vw − 2 × --space-6)` wide and inside the window at every viewport; past 8 rows, the MCP list scrolls.
- **Motion:** none.
- **Accessibility:** a native `<dialog>` opened with `showModal()` (focus trap, Esc cancels), `aria-labelledby` its title, the warning band's text unchanged. Saving still goes through the main-process confirmation.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

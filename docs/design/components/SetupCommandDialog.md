# SetupCommandDialog

The project's setup command: one command Lokkit runs in each new Build worktree. Opened from File → Build Setup Command…. Frozen in the M4a plan, task 19 (2026-12-10); the help line changed in the M5 plan A, task 0 (2026-12-12, roadmap row 63), because the command also ran in scratch worktrees from M4b; M7 removed them, and the help line names Build worktrees only.

- **File path:** `src/app/renderer/SetupCommandDialog.tsx`.
- **Base component:** new, on the native `<dialog>` element.
- **Design delta:** not a redesign; existing tokens.
- **Props/types:** `{ open; value: string; error?; onSave(command: string); onClose() }`.
- **Variants:** one.
- **States:**
  - **Default.**
  - **Focus-visible.**
  - **Disabled:** Save while unchanged or saving.
  - **Loading:** "Saving…".
  - **Empty:** an empty field means no command runs, said in the help line.
  - **Error:** with `role="alert"`.
- **Tokens:** `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-danger-text`, `--font-mono`, `--text-sm` and the spacing tokens. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** centred, at most 520 px wide:
  - a label;
  - one single-line monospace field, at most 2,000 characters;
  - a help line: "Runs in each new Build worktree, outside any sandbox. LOKKIT_PROJECT is your project's folder.";
  - Cancel and Save.
- **Motion:** none.
- **Accessibility:** `showModal()`, labelled by its heading; Esc cancels; focus returns to where it was.
- **Behaviour:** Save only sends the request. The confirmation is the main process's dialog.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

## M5 redesign (Signal), frozen in plan B

The dialog in the Signal direction, with a scrim dimming the window behind it. Frozen in M5 plan B, task 3 (2026-12-12), for task 10. See the [design README](../README.md#direction-signal).

- **Superseded:** the border of the command field, `--color-border` → `--color-control-border` (M5). *Superseded by M10d (Clear Glass), below.*
- **File path:** `src/app/renderer/SetupCommandDialog.tsx` and the `.dialog*` rules in `src/app/renderer/app.css`.
- **Base component:** restyle SetupCommandDialog.
- **Design delta (redesign, before → Signal):**
  - **Backdrop:** Chromium's default, barely visible → `.dialog::backdrop` filled with `--color-scrim`, in both themes. *Superseded by M10d (Clear Glass), below.*
  - **Corners:** `--radius-1`, now Signal's value. *Superseded by M10d (Clear Glass), below.*
  - **Padding:** `--space-4` → `--space-inset`. *Superseded by M10d (Clear Glass), below.*
  - **Title:** `--text-sm` semibold → `--text-md` semibold. *Superseded by M10d (Clear Glass), below.*
  - **Field and checkbox borders:** `--color-border` → `--color-control-border`. *Superseded by M10d (Clear Glass), below.*
  - **Open motion:** none.
- **Props/types:** unchanged.
- **Variants:** the setup command field, its help line and the actions.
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

- **File path:** the `.dialog*` rules in `src/app/renderer/app.css`, shared with [McpServersDialog](McpServersDialog.md) and [DefaultsDialog](DefaultsDialog.md).
- **Base component:** restyle SetupCommandDialog: the dialog pane, its backdrop, title, label, command field, help line and buttons.
- **Derived (no board):** the pane takes the [WorkerModal](WorkerModal.md#m10d-clear-glass-2026-12-20)'s modal pane, the field takes the [Composer](Chat.md#m10d-clear-glass-2026-12-20)'s strong field, and the buttons take [Button](OpenProject.md#m10d-clear-glass-2026-12-20).
- **Design delta (Signal → Clear Glass):**
  - **Pane fill and border:** `--color-surface` with a 1 px `--color-border` → modal glass: `--glass-fill-modal` with `--glass-sheen`, 1 px `--glass-stroke`, `--shadow-modal`.
  - **Radius:** `--radius-1` → `--radius-xl`.
  - **Padding:** `--space-inset` → `--space-6`.
  - **Backdrop:** `--color-scrim` → `--scrim`.
  - **Title:** `--text-md` semibold → `--type-title`.
  - **Label:** → `--type-caption`, `--ink-muted`.
  - **Command field:** `--color-control-border`, `--radius-1` → the strong field: `--glass-fill-strong`, 1 px `--control-stroke`, `--radius-sm`, at least 36 px high. Its text stays `--font-mono`.
  - **Help line:** `--text-sm` muted → `--type-body`, `--ink-muted`.
  - **Buttons:** Cancel and Save as Button.
  - **Error:** `--color-danger-text` → `--danger`.
  - **Width:** unchanged, `min(520px, 100vw − 2 × --space-6)`.
  - **Motion:** none → the dialog fades in and lifts 8 px over `--duration-modal` with `--ease-out`, as the WorkerModal; nothing moves under `prefers-reduced-motion`.
- **Tokens:** `--glass-fill-modal`, `--glass-fill-strong`, `--glass-sheen`, `--glass-edge`, `--glass-stroke`, `--shadow-modal`, `--scrim`, `--control-stroke`, `--ink`, `--ink-muted`, `--danger`, `--focus`, `--surface-solid`, `--surface-solid-raised`, `--type-title`, `--type-body`, `--type-caption`, `--font-mono`, `--radius-sm`, `--radius-xl`, `--space-6`, `--duration-modal` and `--ease-out`, plus Button's.
- **States:**
  - **Default:** as above.
  - **Hover and active:** on buttons, as Button.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on the field and buttons.
  - **Disabled:** Save while unchanged or saving, as Button.
  - **Loading:** "Saving…".
  - **Empty:** an empty field; the help line says no command runs.
  - **Error:** `--danger` with `role="alert"`.
- **Reduce transparency:** the pane (modal) → `--surface-solid-raised`; the field → `--surface-solid`; buttons as Button; the `--scrim` stays.
- **Boards:** derived (no board).
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

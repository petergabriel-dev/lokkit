# SetupCommandDialog

The project's setup command: one command Lokkit runs in each new Build or scratch worktree. Opened from File → Build Setup Command…. Frozen in the M4a plan, task 19 (2026-12-10); the help line changed in the M5 plan A, task 0 (2026-12-12, roadmap row 63), because the command also runs in scratch worktrees since M4b.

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
- **Tokens:** `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-danger-text`, `--font-mono`, `--text-sm` and the spacing tokens.
- **Layout per breakpoint:** centred, at most 520 px wide:
  - a label;
  - one single-line monospace field, at most 2,000 characters;
  - a help line: "Runs in each new Build or scratch worktree, outside any sandbox. LOKKIT_PROJECT is your project's folder.";
  - Cancel and Save.
- **Motion:** none.
- **Accessibility:** `showModal()`, labelled by its heading; Esc cancels; focus returns to where it was.
- **Behaviour:** Save only sends the request. The confirmation is the main process's dialog.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

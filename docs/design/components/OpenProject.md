# OpenProject

The window's content before a project is open. Frozen in the M2 plan, task 5.

- **File path:** `src/app/renderer/App.tsx` (an `OpenProject` component inside it).
- **Base component:** new.
- **Props/types:** `{ busy: boolean; error?: string; onOpen(): void }`.
- **Variants:** none.
- **States:**
  - **Default:** an h1 "Open a project"; one line, "Lokkit runs Claude Code and Codex read-only in Discuss and Plan."; a primary button "Open Project…" with the hint "⌘O".
  - **Hover:** the button background changes to `--color-surface` and its border to `--color-text-muted`.
  - **Focus-visible:** a 2 px `--color-focus` outline with a 2 px offset.
  - **Active:** the button gets an inset `--color-border` shadow.
  - **Disabled and loading:** while the dialog is open the button is disabled, with `aria-busy="true"`.
  - **Empty:** same as default.
  - **Error:** the message shows below the button in `--color-danger-text` with `role="alert"`.
- **Tokens:** `--color-bg`, `--color-surface`, `--color-text`, `--color-text-muted`, `--color-border`, `--color-focus`, `--color-danger-text`, `--font-ui`, `--text-sm`, `--text-lg`, `--space-2`, `--space-4`, `--space-6` and `--radius-1`.
- **Layout per breakpoint:** a centered column, max-width 480 px, the same at every viewport.
- **Motion:** none.
- **Accessibility:** an h1, a native button, Enter and Space, ⌘O through the menu, and an error alert.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

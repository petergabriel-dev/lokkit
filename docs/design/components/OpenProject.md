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

## M5 redesign (Signal), frozen in plan B

The empty window, the app shell and the shared Button in the Signal direction. Frozen in M5 plan B, task 3 (2026-12-12), for task 5. See the [design README](../README.md#direction-signal).

- **Superseded:** the button's hover border `--color-text-muted` and active inset `--color-border` → `--color-control-border` (M5).
- **File path:** `src/app/renderer/app.css` (shell and shared rules) and `src/app/renderer/App.tsx` (OpenProject markup, only if a class is needed).
- **Base component:** restyle the App shell, Button and OpenProject.
- **Design delta (redesign, before → Signal):**
  - **Column separators:** a 1 px `--color-border` hairline → unchanged.
  - **Button:** `--color-bg` fill and `--color-border` border → `--color-surface` fill and `--color-control-border` border, `--radius-1` corners.
  - **Small button height:** `--size-header` minus `--space-2` → `--space-6`, the 24 px minimum target.
  - **Button hover:** `--color-surface` fill → `--color-bg` fill.
  - **Empty-state title:** `--text-lg` semibold, unchanged.
  - **`.error`:** breaks anywhere → `overflow-wrap: break-word`.
  - **Grid:** unchanged (the layout is kept).
- **Props/types:** unchanged.
- **Variants:** button (default, small); OpenProject.
- **States:**
  - **Default:** as above.
  - **Hover:** `--color-bg` fill.
  - **Focus-visible:** a 2 px `--color-focus` outline with a 2 px offset.
  - **Active:** an inset 1 px `--color-control-border` shadow.
  - **Disabled:** `--color-text-muted` text.
  - **Loading:** `aria-busy` with the existing "…ing" labels.
  - **Empty:** OpenProject itself.
  - **Error:** `.app-alert` in `--color-danger-text`.
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-danger-text`, `--size-header`, `--radius-1`, `--space-inset`, `--space-2`, `--space-4`, `--space-6`, `--text-sm`, `--text-lg`, `--font-ui`, `--duration-fade` and `--ease-out`.
- **Layout per breakpoint:**
  - 900×600 with both side columns open: `--size-sidebar` + the 320 px centre minimum + `--size-pane`, with no sideways scroll.
  - 1200, 1280 and 1680 px: the centre takes the rest.
  - OpenProject stays centred, at most 480 px wide.
- **Motion:** none.
- **Accessibility:** native buttons with the focus ring kept; every target at least 24×24 px; the error and alert roles unchanged.
- **Verification viewports:** 900×600 (both side columns open), 1200×800, 1280×800 and 1680×1050, light and dark.

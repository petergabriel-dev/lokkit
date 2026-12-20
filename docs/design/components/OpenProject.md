# OpenProject

The window's content before a project is open. Frozen in the M2 plan, task 5.

- **File path:** `src/app/renderer/App.tsx` (an `OpenProject` component inside it).
- **Base component:** new.
- **Props/types:** `{ busy: boolean; error?: string; onOpen(): void }`.
- **Variants:** none.
- **States:**
  - **Default:** an h1 "Open a project"; one line, "Lokkit runs Claude Code and Codex read-only in Discuss and Plan."; a primary button "Open Project…" with the hint "⌘O".
  - **Hover:** the button background changes to `--color-surface` and its border to `--color-text-muted`. *Superseded by M10d (Clear Glass), below.*
  - **Focus-visible:** a 2 px `--color-focus` outline with a 2 px offset. *Superseded by M10d (Clear Glass), below.*
  - **Active:** the button gets an inset `--color-border` shadow. *Superseded by M10d (Clear Glass), below.*
  - **Disabled and loading:** while the dialog is open the button is disabled, with `aria-busy="true"`.
  - **Empty:** same as default.
  - **Error:** the message shows below the button in `--color-danger-text` with `role="alert"`. *Superseded by M10d (Clear Glass), below.*
- **Tokens:** `--color-bg`, `--color-surface`, `--color-text`, `--color-text-muted`, `--color-border`, `--color-focus`, `--color-danger-text`, `--font-ui`, `--text-sm`, `--text-lg`, `--space-2`, `--space-4`, `--space-6` and `--radius-1`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** a centered column, max-width 480 px, the same at every viewport.
- **Motion:** none.
- **Accessibility:** an h1, a native button, Enter and Space, ⌘O through the menu, and an error alert.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

## M5 redesign (Signal), frozen in plan B

The empty window, the app shell and the shared Button in the Signal direction. Frozen in M5 plan B, task 3 (2026-12-12), for task 5. See the [design README](../README.md#direction-signal).

- **Superseded:** the button's hover border `--color-text-muted` and active inset `--color-border` → `--color-control-border` (M5). *Superseded by M10d (Clear Glass), below.*
- **File path:** `src/app/renderer/app.css` (shell and shared rules) and `src/app/renderer/App.tsx` (OpenProject markup, only if a class is needed).
- **Base component:** restyle the App shell, Button and OpenProject.
- **Design delta (redesign, before → Signal):**
  - **Column separators:** a 1 px `--color-border` hairline → unchanged. *Superseded by M10d (Clear Glass), below.*
  - **Button:** `--color-bg` fill and `--color-border` border → `--color-surface` fill and `--color-control-border` border, `--radius-1` corners. *Superseded by M10d (Clear Glass), below.*
  - **Small button height:** `--size-header` minus `--space-2` → `--space-6`, the 24 px minimum target. *Superseded by M10d (Clear Glass), below.*
  - **Button hover:** `--color-surface` fill → `--color-bg` fill. *Superseded by M10d (Clear Glass), below.*
  - **Empty-state title:** `--text-lg` semibold, unchanged. *Superseded by M10d (Clear Glass), below.*
  - **`.error`:** breaks anywhere → `overflow-wrap: break-word`.
  - **Grid:** unchanged (the layout is kept).
- **Props/types:** unchanged.
- **Variants:** button (default, small); OpenProject.
- **States:**
  - **Default:** as above.
  - **Hover:** `--color-bg` fill. *Superseded by M10d (Clear Glass), below.*
  - **Focus-visible:** a 2 px `--color-focus` outline with a 2 px offset. *Superseded by M10d (Clear Glass), below.*
  - **Active:** an inset 1 px `--color-control-border` shadow. *Superseded by M10d (Clear Glass), below.*
  - **Disabled:** `--color-text-muted` text. *Superseded by M10d (Clear Glass), below.*
  - **Loading:** `aria-busy` with the existing "…ing" labels.
  - **Empty:** OpenProject itself.
  - **Error:** `.app-alert` in `--color-danger-text`. *Superseded by M10d (Clear Glass), below.*
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-danger-text`, `--size-header`, `--radius-1`, `--space-inset`, `--space-2`, `--space-4`, `--space-6`, `--text-sm`, `--text-lg`, `--font-ui`, `--duration-fade` and `--ease-out`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:**
  - 900×600 with both side columns open: `--size-sidebar` + the 320 px centre minimum + `--size-pane`, with no sideways scroll.
  - 1200, 1280 and 1680 px: the centre takes the rest.
  - OpenProject stays centred, at most 480 px wide.
- **Motion:** none.
- **Accessibility:** native buttons with the focus ring kept; every target at least 24×24 px; the error and alert roles unchanged.
- **Verification viewports:** 900×600 (both side columns open), 1200×800, 1280×800 and 1680×1050, light and dark.

## M10d: Clear Glass (2026-12-20)

The App shell, the shared Button and OpenProject in Clear Glass. Frozen in the M10d plan (`m10d-clear-glass`), task 2 (2026-12-20). Look only: copy, labels, behaviour, keyboard, layout logic and structure are unchanged. A line above marked *Superseded by M10d (Clear Glass), below.* is superseded for its look only; its words and behaviour stand. See the [design README](../README.md#direction-clear-glass).

- **File path:** `src/app/renderer/app.css` (shell and shared rules); `src/app/renderer/App.tsx` only if a class is needed.
- **Base component:** restyle the App shell (the field and the three columns), Button and OpenProject.
- **Derived (no board):** OpenProject has no board. It is a glass pane on the field, built from GlassSurface and Button. The shell and Button follow the boards.
- **Design delta (Signal → Clear Glass):**
  - **Window ground:** flat `--color-bg` → the ambient field: `--ambient-base` with `--ambient-pool-cool` and `--ambient-pool-glow`.
  - **Columns:** touching, split by a 1 px `--color-border` → three glass panes (`--glass-fill` with `--glass-sheen`, 1 px `--glass-stroke`, `--radius-lg`, `--shadow-glass`) with `--space-2` gutters and a `--space-2` margin.
  - **Column widths:** `--size-sidebar` 220 → 248 px; `--size-pane` 360 → 340 px. The centre stays `minmax(320px, 1fr)`.
  - **Button fill and border:** `--color-surface` and `--color-control-border` → `--glass-fill`, 1 px `--glass-stroke` and `--shadow-glass`.
  - **Button radius:** `--radius-1` → `--radius-md`.
  - **Button height:** 24 px (`--space-6`) for small buttons → `--size-button` (28 px) for every button; never under `--size-control`.
  - **Button type:** `--font-ui` `--text-sm` → `--type-body-strong`.
  - **Button hover:** `--color-bg` → `--glass-fill-strong`.
  - **Primary:** → `--action` fill with `--on-action` text, no border; one per view.
  - **Quiet:** → transparent, no border or shadow, `--ink-muted` text; hover `--glass-fill` with `--ink`.
  - **Danger:** → `--danger` text, for Discard only.
  - **Disabled:** `--color-text-muted` text → `--ink-muted`, no fill, no shadow.
  - **Text links** (such as "Open its Build"): → underlined `--ink`, at least `--size-control` high.
  - **Focus ring:** 2 px `--color-focus`, offset 2 px → 2 px `--focus`, offset 2 px.
  - **Motion:** none → button fills fade over `--duration-fade` with `--ease-out`.
  - **OpenProject:** a bare centred column → a glass pane on the field (`--glass-fill` with the sheen, 1 px `--glass-stroke`, `--radius-lg`, `--shadow-glass`, `--space-6` padding), still at most 480 px wide and centred. The line and the "⌘O" hint `--ink-muted`; "Open Project…" the primary Button.
  - **Error:** `.app-alert` in `--color-danger-text` → `--danger`, `role="alert"` unchanged.
- **Tokens:** `--ambient-base`, `--ambient-pool-cool`, `--ambient-pool-glow`, `--glass-fill`, `--glass-fill-strong`, `--glass-sheen`, `--glass-edge`, `--glass-stroke`, `--shadow-glass`, `--ink`, `--ink-muted`, `--action`, `--on-action`, `--danger`, `--focus`, `--surface-solid`, `--surface-solid-raised`, `--type-title`, `--type-body`, `--type-body-strong`, `--radius-md`, `--radius-lg`, `--size-sidebar`, `--size-pane`, `--size-button`, `--size-control`, `--size-header`, `--space-2`, `--space-4`, `--space-6`, `--duration-fade` and `--ease-out`.
- **States:**
  - **Default:** as above.
  - **Hover:** `--glass-fill-strong`; quiet buttons `--glass-fill`.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on glass too.
  - **Active:** the hover fill. The Clear Glass Button has no pressed style of its own.
  - **Disabled:** `--ink-muted` text, no fill, no shadow.
  - **Loading:** `aria-busy` with the existing "…ing" labels.
  - **Empty:** OpenProject itself.
  - **Error:** `--danger` with `role="alert"`.
- **Reduce transparency:** the columns, buttons and OpenProject's pane → `--surface-solid`; a hovered button → `--surface-solid-raised`; the primary button stays `--action`; quiet and disabled buttons stay transparent, and a hovered quiet button → `--surface-solid-raised`.
- **Motion:** none under `prefers-reduced-motion`.
- **Boards:** the shell and Button match every board and its `Light-*` twin, and Reduced and Light-Reduced for Reduce transparency. OpenProject: derived, no board.
- **The h1 "Open a project":** `--text-lg` semibold → `--type-title` (decided in the build, 2026-12-21: `--type-display` is kept for the empty project's greeting).
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

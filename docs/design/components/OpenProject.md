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

## First run and Recents (2026-12-23)

The window before a project is open becomes two screens. **First run** shows when Lokkit has no saved projects, **Recents** when it has some. Frozen in the plan `p-d4093453d188` ("Open a project: First run, Recents and reopening the last project"), task 2, from the approved boards.

- **Reference:** [`reference/open-project/`](../reference/open-project/README.md): `boards/OpenBoth.dc.html` (Recents), `boards/OpenFirst.dc.html` (First run) and six images. The boards win on look, this section on behaviour.
- **Superseded above:** M10d's "Derived (no board)", "OpenProject: derived, no board" and the h1 in `--type-title` no longer hold: both screens have boards. So do the 480 px card, the one button, the access line and the plain error line. The shell and the shared Button stand.
- **File path:** `src/app/renderer/OpenProject.tsx`, moved out of `App.tsx`; styles in `src/app/renderer/app.css`.
- **Props/types (both screens):** `{ recents: { projects: RecentProject[]; selected?: string; error?: string }; busy?: string; alert?: { title?: string; text: string }; onOpen(); onOpenRecent(key, conversation?); onLocate(key); onDrop(items) }`.
- **Copy:** nothing about agents or access. Names, paths and titles are untrusted plain text, through `plain` ([invariant 10](../../engineering/invariants.md)).

### Recents

- **Base component:** replaces OpenProject. Reuses Button, the conversation row (`.thread-item`, `.thread`), the count chip's shape, and `.review-refused`'s rules for the alert.
- **Design delta (M10d → now):**
  - **Card width:** 480 px → `--size-open` (800 px). Fill, border, radius, shadow and `--space-6` padding are unchanged.
  - **Title:** `--type-title` → `--type-heading`.
  - **Access line:** removed.
  - **Content:** one button → a list, a preview, then a footer under a `--glass-stroke` hairline with a plain "Open Project… ⌘O".
  - **Error:** a line of text → a bordered alert above the footer: 1 px `--danger`, `--radius-md`, the title in `--danger`, then the reason. A message that isn't a refusal has no title.
  - **Hint on a primary button:** `--ink-muted` (1.66:1 dark, 2.47:1 light) → `--on-action` (17.41 and 17.22). `--ink-muted` stays on a plain button.
- **Variants:**
  - **Project found:** the name (`--type-title`), the badge, the path, "Recent conversations" and up to three rows, each a name and a time, then the primary "Open <name> ↩".
  - **Folder not found:** the row says "Folder not found" in `--attention` in place of the time. The preview says it again, then "It may have been moved, renamed or deleted. If you moved it, locate it to bring back its conversations, plans and notes." The primary button is "Locate Folder…". No badge and no conversations.
- **States:**
  - **Default:** as the board; the selected row is strong glass.
  - **Hover and active:** `--glass-fill` on rows; buttons as the shared Button.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px.
  - **Disabled and loading:** every button is `aria-disabled` and keeps its focus. The one pressed reads "Opening…" with `aria-busy`; a pressed conversation row keeps its name and its time reads "Opening…".
  - **Empty:** a project with no conversations says "No conversations yet." in `--ink-muted`.
  - **Error:** the alert, until the next attempt.
- **Badge:** "1 Build ready to review" or "2 Builds ready to review", `--build` on `--build-tint`; none at zero.
- **Behaviour:**
  - The last project's row is selected and focused when the screen appears, or the first row.
  - A click selects a row and shows its preview. Double-click, Return on a row, or Open opens the project on its newest conversation. A click on a conversation opens the project on that one.
  - ↑ ↓ Home End move the selection; Space selects. Return and double-click do nothing on a row whose folder is missing.
  - A drop does nothing here.
- **Tokens:** `--size-open`, `--size-recents`, `--size-row`, `--size-button`, `--space-1` to `--space-6`, `--type-heading`, `--type-title`, `--type-body`, `--type-body-strong`, `--type-caption`, `--ink`, `--ink-muted`, `--on-action`, `--action`, `--attention`, `--build`, `--build-tint`, `--danger`, `--focus`, `--glass-fill`, `--glass-fill-strong`, `--glass-sheen`, `--glass-stroke`, `--shadow-glass`, `--radius-md`, `--radius-lg`, `--radius-pill`, `--surface-solid`, `--surface-solid-raised`, `--duration-fade` and `--ease-out`.
- **Layout per breakpoint:** one layout, since the window is never under 900×600. The list is `--size-recents` wide, pulled out by `--space-3` so its text lines up with the title. The preview takes the rest behind a `--glass-stroke` hairline. The two are at least as tall as six rows with their gaps, so the card doesn't change height from one project to the next. The card scrolls if it is ever taller than the window. Long names, paths and titles shorten with an ellipsis, with the full text in `title`; a long name never pushes the badge or a button out.
- **Motion:** `--duration-fade` on row and button fills only; none under `prefers-reduced-motion`.
- **Accessibility:** an h1, an h2 for the project and an h3 "Recent conversations". A list labelled "Recent projects" of buttons with `aria-current` and one Tab stop. The locate button is labelled "Locate the folder of <name>". The alert is `role="alert"`. The ↩ and ⌘O hints are `aria-hidden`.
- **Reduce transparency:** the card → `--surface-solid`; the selected and hovered rows → `--surface-solid-raised`; buttons as the shared Button.
- **Verification viewports:** 900×600, 1280×800, 1440×900 and 1680×1050, in light, dark and Reduce transparency.

### First run

- **Base component:** new (FirstRun and its picture). Reuses Button and Recents' alert.
- **Design delta (M10d → now):**
  - **Card:** none; the content sits on the field, so its text is checked on the bare field ([Contrast](../README.md#contrast)).
  - **Title:** "Open a project", `--type-title` → `--type-display` with `--tracking-display`.
  - **Access line:** → "Choose a folder, or drop one here.", `--type-title` at weight 400, `--ink-muted`.
  - **Button:** `--size-button` → `--size-button-large` high, with `--space-4` side padding.
  - **Picture:** new, below.
- **Variants:** none.
- **States:**
  - **Default:** nothing is focused, so the cards start at rest.
  - **Hover, focus-visible, drag-over and opening:** the cards lift and fan. They stay up while a drag crosses child elements.
  - **Disabled and loading:** the button reads "Opening…", with `aria-disabled` and `aria-busy`.
  - **Empty:** this screen.
  - **Error:** Recents' alert under the button, at most `--size-alert` wide.
- **Behaviour:** one folder dropped anywhere in the window opens. More than one item says "Drop one folder at a time."; a file says "It isn't a folder."; a drop with no path says "Drop a folder from Finder."
- **The picture:** 340 × 250 px, `aria-hidden`, plain elements and tokens, no image file. Its geometry is the board's and belongs to nothing else, so it stays in local custom properties on the picture's own elements (`--x`, `--y`, `--w`, `--h`, and the transforms `--rest` and `--lift`) instead of in `tokens.css`. Back to front:

  | Part | `--x`, `--y` | `--w` × `--h` | Look | `--rest` → `--lift` |
  |---|---|---|---|---|
  | Back panel | 30, 82 | 280 × 160 | `--surface-solid-raised`, `--glass-stroke`; `--radius-xl`, square at the top left | still |
  | Tab | 30, 62 | 112 × 21 | as the back panel, `--radius-lg` on top, no bottom border | still |
  | Conversation | 52, 44 | 132 × 150 | `--surface-solid`, `--glass-stroke`; lines in `--ink` and `--ink-muted` | `rotate(-8deg)` → `translate(-10px, -12px) rotate(-12deg)` |
  | Build | 156, 44 | 132 × 150 | `--build-tint` on `--surface-solid`, `--build` border and lines | `rotate(8deg)` → `translate(10px, -12px) rotate(12deg)` |
  | Plan | 104, 24 | 132 × 160 | `--planner-tint` on `--surface-solid`, `--planner` border, lines and five boxes | `none` → `translateY(-18px)` |
  | Front pane | 18, 128 | 304 × 120 | `--glass-fill-strong` under a `--glass-edge` sheen fading out by 42%, `--glass-edge` border, `--radius-xl`, `--shadow-modal` | still |

  The three cards have `--radius-md`, `--space-3` padding, `--shadow-glass`, and lines 4 px high (the first 6 px) with 9 px between them.
- **Tokens:** `--type-display`, `--tracking-display`, `--type-title`, `--ink`, `--ink-muted`, `--danger`, `--size-button-large`, `--size-alert`, `--space-2` to `--space-8`, `--surface-solid`, `--surface-solid-raised`, `--glass-stroke`, `--glass-edge`, `--glass-fill-strong`, `--build`, `--build-tint`, `--planner`, `--planner-tint`, `--shadow-glass`, `--shadow-modal`, `--radius-md`, `--radius-lg`, `--radius-xl`, `--duration-modal` and `--ease-out`.
- **Layout per breakpoint:** one centred column at every size, with `--space-8` between the picture, the words and the button. It scrolls if the alert makes it taller than 900×600.
- **Motion:** `transform` only, over `--duration-modal` with `--ease-out`. Under `prefers-reduced-motion` the cards don't move at all.
- **Accessibility:** one h1; one button, the keyboard path for the drop; the picture is skipped; the alert is `role="alert"`.
- **Reduce transparency:** the front pane → `--surface-solid`; the back panel and the cards are already solid.
- **Verification viewports:** 900×600, 1280×800, 1440×900 and 1680×1050, in light, dark, Reduce transparency and Reduce Motion.

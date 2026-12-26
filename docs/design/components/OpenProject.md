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

## First launch: agents, then First run (2026-12-26)

A new first screen, **Welcome and agents**, shows before First run while Lokkit has no saved project. It finds the agents, helps install or sign in to one, and says what they can do. Frozen in the plan `p-ce2d96d533b2` ("Onboarding for Claude Code and Codex, and the Keystone app icon"), task 2, from the approved boards.

- **Reference:** [`reference/onboarding/`](../reference/onboarding/README.md): `boards/Onboarding.dc.html` holds the words, sizes and timings, `images/` every state. This section and the plan win where they differ. The boards' "Show more", Grok Build, OpenCode and Antigravity CLI are not built.
- **What stands:** Recents, and First run's words, layout, button, drop and errors. First run's rule, nothing about agents or access, still holds for First run itself: agents are named only on the new screen, and there only in their own row, help and buttons.
- **Order:** no project ever saved → Welcome and agents → First run. A saved project → Recents, as before. Nothing is stored: quitting before a project is opened shows the new screen again.

### Welcome and agents

- **File path:** `src/app/renderer/Agents.tsx`, chosen by `OpenProject.tsx`; styles in `src/app/renderer/app.css`.
- **Base component:** new. Reuses the shared Button, First run's three folder cards, and `.panel-signin-lines` for a login's lines.
- **Design delta:** the first window with nothing saved: First run → this screen, then First run. The folder's cards: fanned in a folder → the same three in a row, 160 px high, with no folder. Button, card colours and glass: unchanged.
- **Props/types:** `{ agents: per agent, its status or none yet; logins; onSignIn(cli); onCancel(cli); onCheckAgain(cli); onCopy(command); onContinue() }`.
- **Variants:** before a project; over an open project, from "Set up an agent" ([SessionPanel](SessionPanel.md#first-message-agents-suggestions-and-git-2026-12-26)). The same screen.
- **Copy:**
  - "Welcome to Lokkit" / "Discuss, plan and build with your own coding agents."
  - Under the cards: Discuss "Talk the work through." · Plan "Agree the tasks first." · Build "Review it, then merge."
  - The card: "Your agents" / "One is enough. You can add more later."
  - The notice: "Agents have full access to your Mac" / "They run as you, and can change any file or run any command without asking first. Only Lokkit's own data is protected."
- **A row's states:**

  | State | Line | Line's colour | Right side | Opened below |
  |---|---|---|---|---|
  | Checking | Checking… | `--ink-muted` | | |
  | Ready | the version, or "Found on this Mac" when it can't be read | `--ink-muted` | Signed in | |
  | Signed out | Not signed in | muted, or `--attention` with no agent ready | Sign in… | |
  | Signing in | Finish in your browser | as signed out | Cancel (quiet) | the login's lines |
  | Didn't finish | Still not signed in | `--danger` | Sign in… | the login's lines |
  | Can't start here | Sign-in couldn't start from Lokkit | `--danger` | Check again | "Run this in Terminal, then check again." and the sign-in command |
  | Can't start here, checked again | Still not signed in | `--danger` | Check again | as above: the command stays |
  | Not installed | Not found on this Mac | as signed out | How to install; open: Hide, Check again | "Paste this into Terminal. When it finishes, check again." and the install command |
  | Still missing | Still not found | `--danger` | How to install; open: Hide, Check again | "Lokkit looked in every folder on your shell's PATH. Run this in a new Terminal window to see if it installed." and `<cli> --version` |

- **The footer:**

  | When | Line | Button |
  |---|---|---|
  | An agent is ready | Nothing starts until you send a message. | Continue, primary |
  | None ready, all checked once | Your first message needs an agent. | Set up later |
  | None ready, one not yet checked for the first time | none | Continue, disabled |

- **States:**
  - **Hover, focus-visible, active and disabled:** the shared Button's.
  - **Loading:** while checking again the line reads "Checking…" and the pressed button stays, with `aria-disabled` and `aria-busy`.
  - **Empty:** not possible: both agents always have a row.
  - **Error:** the row's line in `--danger`.
  - **Copy:** reads "Copied" for 1.6 s, or stays "Copy" if nothing was copied.
- **Behaviour:**
  - The first signed-out agent's Sign in… is primary only while no agent is ready or signing in.
  - One help section is open at a time, scrolled into view. An agent that is found closes its help.
  - A canceled sign-in goes back to "Not signed in".
  - ⌘O works and skips this screen; a refused folder, or any message for the open screen, moves on to First run, which shows it. A dropped folder does nothing here.
- **Tokens:** `--size-setup`, `--size-setup-small`, `--size-button`, `--size-button-large`, `--space-1` to `--space-8`, `--type-display`, `--tracking-display`, `--type-title`, `--type-body`, `--type-body-strong`, `--type-caption`, `--type-code-caption`, `--ink`, `--ink-muted`, `--attention`, `--danger`, `--action`, `--on-action`, `--focus`, `--code-ground`, `--glass-fill`, `--glass-sheen`, `--glass-stroke`, `--shadow-glass`, `--surface-solid`, `--radius-sm`, `--radius-md`, `--radius-lg`, `--duration-fade` and `--ease-out`.
- **Layout per breakpoint:** two columns, centred both ways; the split is at 1,000 px wide.

  | Window | Cards | Gap | Agent card |
  |---|---|---|---|
  | from 1,000 px | 0.9 of the folder's size, 396 px in all | 72 px | `--size-setup` (472 px) |
  | below | 0.75, 330 px in all | 40 px | `--size-setup-small` (440 px) |

  The left column's parts have fixed heights, so First run's cards know where they start: 110 px of words, the cards (160 px, scaled), 12 px, then 60 px of captions. This geometry is the board's and stays in local custom properties, as the folder's does. The agent card is never taller than the window less `--space-2` at each end; only its list scrolls, so the notice and the footer always show. A long command wraps inside its box.
- **Motion:** `--duration-fade` on button fills only; none under `prefers-reduced-motion`.
- **Accessibility:** an h1 "Welcome to Lokkit", an h2 "Your agents" and a list of agents. Each row's line is `role="status"`. A button's name includes its agent ("Sign in: Codex", "How to install Codex"). How to install and Hide carry `aria-expanded`. When a focused button is replaced, focus goes to the row's next button, or to Continue. The cards are `aria-hidden`.
- **Reduce transparency:** the agent card → `--surface-solid`; buttons as the shared Button; the folder cards are already solid.
- **Verification viewports:** 900×600, 1200×800, 1440×900 and 1680×1050, in light, dark and Reduce transparency.

### First run, arriving from Welcome and agents

- **File path:** `src/app/renderer/OpenProject.tsx`, `src/app/renderer/app.css`.
- **Base component:** reuse FirstRun and its picture.
- **Design delta:** arrival from Welcome and agents: none → the slide below. Everything else is unchanged (approved on 2026-12-23), and First run shown any other way doesn't move.
- **Props/types:** FirstRun gains `arriving?: boolean`.
- **Variants:** arriving; at rest.
- **States:** unchanged. After the slide the cards lift over `--duration-modal`, as before.
- **Motion:** triggered by Continue or "Set up later"; none of it under `prefers-reduced-motion`.

  | Part | Property | Time |
  |---|---|---|
  | The three cards, from their row into the folder | `transform` | `--duration-slide`, `--ease-out` |
  | Folder back, tab and front | `opacity` | `--duration-reveal` after `--delay-reveal`, `--ease-out` |
  | Words and button, rising `--space-2` | `transform`, `opacity` | `--duration-modal`, `--ease-out` |

- **Tokens:** `--duration-slide`, `--duration-reveal`, `--delay-reveal`, `--duration-modal`, `--ease-out` and `--space-2`.
- **Layout per breakpoint:** unchanged. No script measures anything: both screens are centred, so the cards' start offsets are fixed, one set on each side of 1,000 px.
- **Accessibility:** on arrival focus goes to the h1, which takes no Tab stop and no ring, so the screen is announced and the cards don't start lifted. The picture stays `aria-hidden`.
- **Verification viewports:** 900×600, 1200×800, 1440×900 and 1680×1050, and Reduce Motion.

## Project tabs (2026-12-27)

From the project tabs plan (`p-6c648de9f7ce`), task 2, and the handoff in [`reference/project-tabs/`](../reference/project-tabs/README.md) (`images/2-open-another.png`). See [ProjectTabs](ProjectTabs.md).

- **Where:** the open screen lives in an "Open a project" tab, the one tab with no project; there is at most one. + and ⌘O from a project select it, or make it. Closing the last tab leaves one. Opening a project from it binds that tab; opening a project that already has a tab selects that tab and removes this one.
- **Welcome and agents** shows the strip with only the window buttons: no tabs, no + and no Projects button, until it leaves.
- **Height:** the page area is at least 900×560 (the 900×600 window less the 40 px strip). Every screen here (Recents, First run, Welcome and agents, and the first-message screen) scrolls inside when it doesn't fit; the page itself never scrolls.
- **The field** is drawn once, by the strip's page. This page is see-through over it.
- Everything else here is unchanged.

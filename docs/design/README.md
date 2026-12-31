# Lokkit design

- **Status:** Clear Glass, from M10d (2026-12-20). It replaces Signal, the M5 redesign picked by the project owner on 2026-12-12 from plan B's prototype, which had replaced Quiet Native, the M2 placeholder (2026-12-09). The chat style Worklog (M7, 2026-12-14) stays, inside Clear Glass. M9a added Home and the Defaults dialog (2026-12-16) and M9b Home's work rows, the mirrored question, the Approve Build card and the Agent select (2026-12-16), with no redesign. M10a turned Home into conversations, with the bare composer and the checkout claim (2026-12-19). M11a added attachments and the @ list (2026-12-21), inside Clear Glass with no new colour. M11b adds inline skill and object pills, the object preview and the grouped `@` and `/` lists (2026-12-21), with no new token. M11c adds the agent's own commands and the user's snippets to the `/` list, the CommandPrompt, a command's transcript row and the SnippetsDialog (2026-12-21), with no new token. M10b laid out the prototype's window in Signal (2026-12-19): the Conversations list with needs-you counts, worker rows with Reply, the WorkerModal, and Plans and notes as a read-only library that hides below 1,200 px. M10c added the CommitOfferCard and the merge refusal's offers. M10d draws all of it in Clear Glass, in light, dark and Reduce transparency, with no change to copy or behaviour. First launch (2026-12-26) adds Welcome and agents before First run, the cards' slide into First run's folder, and the first message's suggestions and notes, with no new colour or type token. The Usage panel (2026-12-26) joins Conversations in the left column, with no new token. The Lokkit UI plan (2026-12-27) adds icons for everyday controls, one centred column, one picker for agent, model and effort, and Plans and notes as one list that starts hidden, inside Clear Glass; its two new fills are `--float-selected` and `--float-hover`. Project tabs (2026-12-27) put projects in tabs in one window, under a Lokkit-drawn strip, with a list of projects and a note after closing, inside Clear Glass with no new colour. The Settings page (2026-12-28) puts four dialogs and the new options on one page, opened by a gear in the strip, with two approval cards in the chat, inside Clear Glass with no new colour.
- **Source:** the M10d plan (`m10d-clear-glass`), Redesign target and tasks 1–3, from the Lokkit Clear Glass design system and the prototype boards in the [workflow redesign](../research/workflow-redesign/README.md) (`clear-glass/`, `prototype/boards/`). Before it: M5 plan B (`p-3a25b7cb78de`, Signal); the M7 plan (`m7-chat-view`, Worklog); the M9a plan (`m9a-home`), tasks 1 and 8–10; the M9b plan (`m9b-home-work`), tasks 1 and 6–8; the M10a plan (`m10a-conversations`); the M10b plan (`m10b-window`), task 1. First launch: the plan `p-ce2d96d533b2`, from the approved boards in [`reference/onboarding/`](reference/onboarding/README.md). Lokkit UI: the plan `p-2e712184b8fb`, from the approved handoff in [`reference/lokkit-ui/`](reference/lokkit-ui/README.md). Project tabs: the plan `p-6c648de9f7ce`, from the approved handoff in [`reference/project-tabs/`](reference/project-tabs/README.md). Settings: the plan `p-e5c8ea570120`, from the approved handoff in [`reference/settings/`](reference/settings/README.md).
- **Tokens:** [`src/app/renderer/tokens.css`](../../src/app/renderer/tokens.css), declared in [`manifest.json`](manifest.json). Contrast is checked by [`tokens.test.ts`](../../src/app/renderer/tokens.test.ts).

## Surface

- **Kind:** Operate. Lokkit is a tool you work in, not a page you read.
- **Primary path (M10a, 2026-12-19):** open a project on its conversations → resume the latest past conversation or compose a first message. Nothing starts automatically. Sending creates and names a new conversation. Discuss, claim the checkout for a small edit, or hand off to a planner → save → approve Build → review → merge. Each conversation shows only its own workers.
- **Impression:** the conversation is the product. The chrome only says which agent is running and with which limits, and shows the conversations, workers, plans and notes around it (M7, 2026-12-14; until M7 it read "the terminal is the product").

## Direction: Clear Glass

- **Concept:** transparent panes floating on a quiet field, seen by their lit edges and never frosted. The window is calm; what needs you is said in words and marked in one colour.
- **The field:** the window is painted with the ambient field: `--ambient-base` with two broad radial pools, `--ambient-pool-cool` from the top-left and `--ambient-pool-glow` from the bottom-right. Nothing busy goes behind glass: no photo, wallpaper, video or strong gradient.
- **Glass:** every surface is clear glass on the field, never frosted: `--blur-glass` is 0 and no rule blurs. A pane is seen by a 1 px `--glass-stroke` hairline and `--shadow-glass`, whose inset top line is the lit edge (`--glass-edge`), plus a faint `--glass-sheen` from its top-left corner fading out by 45%. Five treatments:
  - **Glass:** `--glass-fill` with the sheen. The three columns and buttons.
  - **Strong:** `--glass-fill-strong`, no sheen. What you act on: the selected conversation, the composer, a text field, a hovered control. The one fill allowed on top of a column.
  - **Inset:** a pane inside a pane (worker rows, plan and note cards, commit cards, question and proposal cards, the Reply box): hairline only, no fill and no sheen, so the text ground stays one layer deep.
  - **Modal:** `--glass-fill-modal` with the sheen and `--shadow-modal`, always over `--scrim`. The WorkerModal and the dialogs.
    - *Since 2026-12-27:* the modal also carries the field: `--ambient-base` is its last background layer, as a float pane's is, so nothing behind it reads through. The `--scrim` stays.
  - **Float:** a pane over content, not over the field (the needs-you bubble, the "needs you ↓" marker, Plans and notes laid over the conversation below 1,200 px): `--glass-fill-modal` over `--ambient-base`, so it carries the field with it and nothing reads through behind its text.
    - *Since 2026-12-27* the float panes are also the `@` and `/` lists, the [agent picker](components/AgentPicker.md) and an icon's [tooltip](components/Icon.md), and since 2026-12-30 the Git pane's branch list and its [two panels](components/GitPanels.md). A selected or hovered row on a float pane fills with `--float-selected` or `--float-hover`: `--glass-fill-strong` is white on white there in light.
- **Colour:** neutral ink on glass, plus one colour per worker and one for what needs you. Conversations carry no colour.
  - `--ink` for text, `--ink-muted` for meta, and `--control-stroke` for field borders and the user's rule.
  - `--planner` (violet) and `--build` (green) mark workers only, each on its tint (`--planner-tint`, `--build-tint`): their chips, their rows' kind word and their modal header. Always beside the word Planner or Build.
  - `--attention` on `--attention-tint` marks what needs the user: the count on a conversation row, a worker row that is asking, the "needs you ↓" marker, and an Alert that waits on the user (a sign-in, a wait for the checkout). It also marks a plan limit that is low or reached, without the tint: the words "Low · 18% left" or "Limit reached", and the bar (2026-12-26).
  - `--danger` is for refusals and errors (an Alert, `role="alert"`) and the Discard label.
  - `--action` on `--on-action` is the one primary button in a view.
  - `--focus` is the focus ring.
  - State is always said in words; colour only repeats the word.
- **Type:** the macOS system font (`--font-sans`) and SF Mono (`--font-mono`), with no font files. Seven roles, each a `font` shorthand token:
  - `--type-display` (28/34, 600): once per view, for an empty view's title: the empty project's greeting, "What are we working on?", First run's "Open a project", and "Welcome to Lokkit" on Welcome and agents.
  - `--type-heading` (20/26, 600): the modal title, and Recents' title.
  - `--type-title` (15/20, 600): column titles, the conversation's name, dialog titles.
  - `--type-body` (13/20, 400): transcript text and body copy.
  - `--type-body-strong` (13/20, 600): names, row titles and button labels.
  - `--type-caption` (12/16, 600): chips, counts, states, times and meta.
  - `--type-code` (13/20, SF Mono): tool lines, output and diffs (tool lines at 12/16).
- **Space and radius:**
  - Columns and cards pad with `--space-4`, rows and controls with `--space-3`, and the modal with `--space-6`.
  - Radii grow with the surface: `--radius-pill` for chips, `--radius-sm` for fields, code and tool lines, `--radius-md` for buttons and conversation rows, `--radius-lg` for worker rows, cards and columns, `--radius-xl` for the composer, the modal and the dialogs.
  - Pointer targets are at least `--size-control` (24 px). Buttons are `--size-button` (28 px) high, conversation rows `--size-row` (44 px).
- **Layout** (M3, 2026-12-10; M10b, 2026-12-19; M10d, 2026-12-20):
  - One window per project, at least 900×600. The page itself never scrolls (`html` and `body` clip): each column scrolls on its own. *Superseded on 2026-12-27 ([ProjectTabs](components/ProjectTabs.md)): one window with project tabs, at least 900×600. A `--size-strip` (40 px) strip replaces the title bar, and each project is its own page under it, with a page area of at least 900×560. The page itself still never scrolls; every screen that doesn't fit scrolls inside. The field is drawn once, by the strip's page, which fills the whole window; project pages are see-through over it, so there is no seam under the strip. The list of projects and the note after closing float over the project with no blur: a blur can't reach another page.*
  - Three glass columns on the field, a CSS grid with `--space-2` gutters and a `--space-2` margin: [Conversations](components/ThreadList.md) (`--size-sidebar`, 248 px) | the selected conversation (`minmax(320px, 1fr)`) | [Plans and notes](components/PlansPane.md) (`--size-pane`, 340 px).
  - The left column holds two glass panes with a `--space-2` gap: Conversations, which takes the free height, and [Usage](components/UsagePanel.md) under it, as tall as its rows and at most half of the column. With no agent connected there is no Usage pane (2026-12-26). *Since 2026-12-30 the column holds three panes: the [Git pane](components/GitPane.md) first, two rows high, then Conversations, then Usage, which takes at most 40% of the column while the Git pane is there and half without it. Outside a repository's top folder there is no Git pane. Its branch list is a float pane, `--size-pane` wide, over the chat, and so are its [two panels](components/GitPanels.md): the uncommitted files, `--size-files` wide, and push and pull, `--size-sync` wide.*
  - Plans and notes is hidden below a window width of 1,200 px, on load and on resize, unless the user showed it; opened there, it lies over the right side of the conversation as a float pane instead of taking a column. *Superseded on 2026-12-27: it starts hidden at every width, and hides again whenever the window crosses 1,200 px; until the user shows it, the conversation has the room. Opened, it takes the third column from 1,200 px and lies over the conversation below that, as before.* The conversation header's "Hide plans and notes" / "Show plans and notes" button and View → Show or Hide Plans and Notes (⌥⌘2) toggle it at any size. At 900×600 the conversation keeps about 610 px and worker rows stay on one line.
  - A worker (planner or Build) never takes the centre: it opens in the [WorkerModal](components/WorkerModal.md).
  - *Since 2026-12-27, one centred column:* in the main window a conversation's messages are at most `--size-transcript` (720 px) wide and its message box `--size-composer` (768 px), both centred. The transcript itself stays full width, so its scrollbar is at the pane's edge. The WorkerModal is unchanged.
  - The centre column is the conversation's header, at least `--size-header` (32 px) high with a `--glass-stroke` hairline under it and no fill, then the chat view, then the composer. The name and agent always show in full; only the limits shorten. *Since 2026-12-27 a live conversation's header holds its name, state, limits text, checkout chip and the Plans and notes button; its agent is in the picker. An ended one keeps its agent there.* When the centre is narrow, the state and buttons wrap to a second line before anything is cut (MF11). A past conversation shows [PastThreadPanel](components/SessionPanel.md#pastthreadpanel).
- **Focus, states, motion:**
  - Focus is one ring: 2 px solid `--focus`, offset 2 px, on every control. The composer takes it as a whole (`:focus-within`). *Since 2026-12-27 the strip's tabs and buttons, and the list of projects' rows, draw it inset 2 px ([ProjectTabs](components/ProjectTabs.md)).*
  - Hover raises a pane from `--glass-fill` to `--glass-fill-strong`. Selection adds `--shadow-glass` and the hairline.
  - Fills fade over `--duration-fade` (150 ms) with `--ease-out`. The modal and the dialogs fade in and lift 8 px over `--duration-modal` (200 ms). Under `prefers-reduced-motion` nothing moves.
  - One entrance, from Welcome and agents to First run (2026-12-26), in three steps: the three cards slide into the folder over `--duration-slide` (480 ms), the folder fades in over `--duration-reveal` (320 ms) after `--delay-reveal` (120 ms), and the words and button rise `--space-2` over `--duration-modal`. `transform` and `opacity` only.
- **Reduce transparency:** under `@media (prefers-reduced-transparency: reduce)`, which follows macOS's setting, columns, buttons and fields become `--surface-solid`, and what you act on (strong, modal and float panes, the selected conversation, a hovered button) becomes `--surface-solid-raised`. Inset panes stay clear: they already sit on a solid pane. The primary button stays `--action`; quiet and disabled buttons stay transparent.
- **Theme:** light and dark follow macOS through `prefers-color-scheme`, with no script, no in-app switch, no transparent window and no vibrancy. The glass sits on Lokkit's own field. *Since 2026-12-28 Settings → Appearance can override macOS for all of Lokkit: Match the Mac (the start value), Light or Dark. The Electron process sets it, so `prefers-color-scheme` still decides in CSS and no rule changes.*
- **The dialog shell** (`.dialog*` in `app.css`: the object preview, the CommandPrompt, the WorkerModal, the [SwitchDialog](components/SwitchDialog.md); no board of its own): the [WorkerModal](components/WorkerModal.md#m10d-clear-glass-2026-12-20)'s modal glass over `--scrim`, `min(520px, 100vw − 2 × --space-6)` wide unless a dialog says otherwise, `--radius-xl`, padding `--space-6`; the title `--type-title`, labels `--type-caption` in `--ink-muted`, fields the Composer's strong field, at least 36 px high in `--type-code`, and Button. It fades in and lifts 8 px over `--duration-modal`; nothing moves under `prefers-reduced-motion`. The four settings dialogs that first used it were removed on 2026-12-28 for the [Settings](components/Settings.md) page. What no board shows is marked "not drawn" there and in [ApprovalCards](components/ApprovalCards.md).
- **Verification viewports** (a desktop app): 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency. M10d's visual check against the boards is the live check (§24 of the [live-session checklist](../checklists/live-sessions.md)).

### Signal, retired (M10d)

Signal (M5–M10c) was cool slate neutrals with a tinted header band per mode, 28 px rows, `--radius-1`/`--radius-2` and four text sizes (`--text-xs` to `--text-lg`). M10d's cleanup (task 11, 2026-12-21) deleted it from `tokens.css` once no rule used it, and its contrast pairs from `tokens.test.ts`:

- **Semantic:** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-mode-plan`, `--color-mode-plan-tint`, `--color-mode-build`, `--color-mode-build-tint`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-scrim`, `--color-code-bg`, in both themes.
- **Scale:** `--text-xs`, `--text-sm`, `--text-md`, `--text-lg`, `--radius-1`, `--radius-2`, `--space-inset` and `--font-ui`. The `--mode-color` and `--mode-tint` custom properties in app.css went with the rules that set them.
- **Primitives:** `--slate-0` to `--slate-950`, `--slate-900-a36`, `--black-a55`, `--blue-300`, `--blue-600`, `--violet-50`, `--violet-300`, `--violet-600`, `--violet-900`, `--green-50`, `--green-300`, `--green-700`, `--green-900`, `--amber-50`, `--amber-250`, `--amber-800`, `--amber-950`, `--red-300` and `--red-600`.

None was kept. A test fails if any of these names comes back in `app.css` or `tokens.css`. Signal's `--size-row` (28 px) is not retired but redefined: it is Clear Glass's 44 px conversation row, and the rows that were 28 px use `--size-button`.

## Chat: Worklog

The centre column's chat view, from M7 (2026-12-14), kept in Clear Glass. It replaces the terminal.

- **Concept:** a log of work, not a messenger. Dense, flat, full-width rows separated by `--glass-stroke` hairlines, read top to bottom like a worklog; no bubbles, no avatars, no alignment by speaker.
- **Speakers:**
  - The user's messages carry a 2 px `--control-stroke` rule on the left, plain text with its line breaks kept. What the user attached shows under the text as inset pills, each with its kind in words; an image pill carries its thumbnail and expands to a preview (M11a).
  - The agent's text is Markdown rendered as React elements in `--type-body`, prose capped at 88ch and left-aligned. Links and images show as plain text.
  - Lokkit's own notices are `--ink-muted` lines; an error notice is `--danger` with `role="alert"`.
- **Tool calls:** one compact line each, at least `--size-control` high, in SF Mono 12/16 `--ink-muted` on `--code-ground` with `--radius-sm`: the tool's name, a one-line summary that ends in an ellipsis, then its state in words ("running", "ok" or "failed"). *Since 2026-12-27 an icon stands for a tool that reads, edits or runs a command, with its name as hidden text; any other tool keeps its name in view beside a wrench. "ok" is a check with hidden text; "running" and "failed" stay words.* The line is a button that expands to the output or diff, shown as a `pre` on `--code-ground` that scrolls sideways. *Superseded on 2026-12-27 by [Chat previews](components/Chat.md#chat-previews-2026-12-27): every command, edit, read and code block is one closed row that opens in place, wraps instead of scrolling sideways, shows edits as a diff with real line numbers, and has a Copy button.*
- **Cards:** an agent's question, a proposal, a commit offer and a worker row are inset panes in the transcript ([Chat](components/Chat.md)), with native radios or checkboxes in questions.
- **Composer:** a strong glass pane docked at the bottom of the centre column, `--radius-xl`; the field grows to `--size-composer-max`, then scrolls. Enter sends; Shift+Enter adds a line. The agent picker sits at its lower left and Send, the primary button, at its lower right at every width. *Since 2026-12-27 the paperclip and the [picker's button](components/AgentPicker.md) sit at its lower left, and Send and Stop are round icon buttons at its lower right.*
- **Attachments (M11a):** a file, folder or image dropped on the chat column, pasted, or picked with Attach… becomes an inset pill in a row above the field; Attach… sits left of the picker. *Since 2026-12-27 Attach… is the paperclip.* Typing `@` opens the list of project files as a float pane above the composer, and a pick stays in the sentence as text.
- **Commands and snippets (M11c):** `/` also lists the user's snippets and the live agent's own commands, each group in words. A snippet pick is plain text in place of the token; a command runs once, natively, and shows as a tool-like row; a shared name is never picked by Enter alone.
- **Skills, objects and actions (M11b):** the field holds text and inline pills in order. `/` lists the active agent's skills and Lokkit's actions; `@` also lists plans, conversations and Builds, grouped. A skill or object pick is an inset pill in the sentence; an object pill opens its snapshot; an action runs and leaves no pill.
- **Motion:** none. The transcript follows new rows until the user scrolls up, and again from the bottom or after they send; a change of its size never stops it.
- **Components:** [Chat](components/Chat.md) (Transcript, Composer, QuestionCard, WorkRow, CommitOfferCard, and since M11a AttachmentPills and MentionList), mounted in [SessionPanel](components/SessionPanel.md#m7-chat-view).

## Token rules

- Two layers: `/* @primitive */` holds raw values, named by hue and step, with an alpha suffix for translucent ones (`--slate-600`, `--white-a06`); `/* @semantic */` maps them to roles. Components use semantic tokens, plus the spacing, radius, size, type and motion primitives.
- Light values sit in `:root`. Dark values override them in `@media (prefers-color-scheme: dark)`, so the app follows the OS with no script. Clear Glass's own `tokens.css` switches on `[data-theme]` with dark first; Lokkit translates it rather than copying it.
- No colour value appears outside `tokens.css`.
- The semantic roles are Clear Glass's names:
  - The field: `--ambient-base`, `--ambient-pool-cool`, `--ambient-pool-glow`.
  - Glass: `--glass-fill`, `--glass-fill-strong`, `--glass-fill-modal`, `--glass-sheen`, `--glass-edge`, `--glass-stroke`; `--scrim` dims the window behind the WorkerModal and the dialogs (`::backdrop`).
  - Rows on a float pane: `--float-selected` and `--float-hover` (2026-12-27).
  - Solid grounds: `--surface-solid` and `--surface-solid-raised`, for Reduce transparency only; `--code-ground` for code, tool lines and diffs.
  - Text and controls: `--ink`, `--ink-muted`, `--control-stroke` (field borders and the user's rule; `--glass-stroke` is for hairlines between areas), `--focus`, `--action`, `--on-action`.
  - Roles: `--planner`, `--planner-tint`, `--build`, `--build-tint`, `--attention`, `--attention-tint`, `--danger`.
  - Diffs: `--diff-add` and `--diff-add-mark` (`--build`'s colour at 11% and 26%), `--diff-del` and `--diff-del-mark` (`--danger`'s), for a diff's added and removed lines and their changed words ([Chat previews](components/Chat.md#chat-previews-2026-12-27), 2026-12-27).
  - The worker window's diff ([DiffView](components/DiffView.md#contrast), 2026-12-27) lays its lines on `--diff-add` and `--diff-del` and marks a changed word with `--diff-add-word` and `--diff-del-word`: the same 11% again over its line's, since 26% there missed AA for `--ink-muted`, `--build` and `--danger`.
  - Shadows: `--shadow-glass`, `--shadow-modal`.
- `--blur-glass` stays 0. `--size-composer-max` is the tallest the Composer's field grows before it scrolls (M7).
- `--size-thumb` (28 px) is an attachment's thumbnail, `--size-preview` (320 px) its preview's long side, and `--size-menu-max` the tallest the `@` and `/` lists grow before they scroll (M11a): 240 px at first, 392 px since 2026-12-27, so the first few of the `/` list's four groups fit without scrolling.
- `--size-open` (800 px) is Recents' card, `--size-recents` (280 px) its list, `--size-alert` (480 px) the widest First run's alert grows, and `--size-button-large` (36 px) First run's one button ([OpenProject](components/OpenProject.md), 2026-12-23).
- `--size-setup` (472 px) is Welcome and agents' card, and `--size-setup-small` (440 px) the same card below a window width of 1,000 px. `--duration-slide`, `--duration-reveal` and `--delay-reveal` time the cards' slide into First run's folder ([OpenProject](components/OpenProject.md#first-launch-agents-then-first-run-2026-12-26), 2026-12-26).
- `--size-transcript` (720 px) and `--size-composer` (768 px) are the centred column. `--size-picker` (420 px), `--size-picker-agents` (184 px) and `--size-option` (32 px) are the agent picker's pane, its agents column and one option. `--size-icon` (16 px), `--size-icon-line` (14 px) and `--size-icon-small` (12 px) are an icon in a button, in a line or pill, and in a small button (2026-12-27).
- `--size-strip` (40 px) is the strip, `--size-tab` (30 px) a tab's height, `--size-tab-min` (136 px) and `--size-tab-max` (212 px) its narrowest and widest, `--size-window-buttons` (76 px) the space kept for macOS's window buttons, and `--duration-spin` (1,100 ms) one turn of the working ring ([ProjectTabs](components/ProjectTabs.md), 2026-12-27). The strip's focus ring is inset 2 px, a deliberate exception to the +2 px rule, because tabs sit 4 px apart.
- The worker window (2026-12-27, [WorkerModal](components/WorkerModal.md#worker-window-2026-12-27)): `--size-modal` 1120 px (was 920) and `--size-modal-height` 760 px; `--size-details` (320 px) the "…" pane; `--size-plan-side` (340 px) and `--size-plan-side-narrow` (272 px) the Plan tabs' task list; `--size-review-side` (300 px) and `--size-review-side-narrow` (240 px) Review's list, narrow in a content box of 900 px or less; `--size-reading` (66ch) a line of plan text; `--type-reading` (14/22) the plan's text and `--type-code-line` (12/18 mono) a diff's line.
- `--space-half` (2 px) is an open preview row's top-line inset, `--radius-xs` (3 px) a changed word's mark, `--type-code-line` (12/18, SF Mono) a line in an open preview row, and `--type-note` (12/18, 400) "N unchanged lines" ([Chat previews](components/Chat.md#chat-previews-2026-12-27), 2026-12-27).
- The Settings page (2026-12-28, [Settings](components/Settings.md)): `--size-setting-row` (52 px) a row in a settings list, `--size-select-min` (148 px) the Project select's narrowest, `--size-row-menu` (160 px) and `--size-row-menu-wide` (240 px) a server's menu, `--size-server-form` (520 px) the server form and the sign-ins dialog, `--size-away` (88 px) the away time's field, `--size-setting-copy` (60ch) and `--size-setting-note` (64ch) a line of help, `--radius-segment` (7 px) and `--space-segment` (10 px) one choice in a segmented control, and `--type-detail` (12/16, 400) the lines under a row's name. `--size-mail-label` (56 px) is the email card's labels ([ApprovalCards](components/ApprovalCards.md)).
- `--size-files` (520 px) is the files panel and `--size-sync` (400 px) the push and pull panel ([GitPanels](components/GitPanels.md), 2026-12-30).
- Signal's names (`--color-*`, `--text-xs` to `--text-lg`, `--radius-1`, `--radius-2`, `--space-inset`, `--font-ui`) were deleted in M10d; see [Signal, retired](#signal-retired-m10d).

### Legibility rules for clear glass

1. Glass with text on it sits over the field, or over content dimmed by `--scrim`, never over readable text. A pane that has to sit over content is a float pane: it carries the field's colour with it. *Since 2026-12-27 a modal carries it too, over the `--scrim`.*
2. One fill deep. Text sits on at most a column plus one `--glass-fill-strong`. Each extra fill lightens the ground: in dark, a third layer drops muted text under 3:1.
3. Content that scrolls under a glass bar fades out before it reaches the bar's text.
4. Content that shows through a pane you read on stays under 1.3:1 against that pane's ground, a primary button behind the modal included. The `--scrim` and `--glass-fill-modal` values are set for that. *Since 2026-12-27 nothing shows through a modal or a float pane at all: `--ambient-base`, its last layer, is opaque. The rule still holds for any pane without that layer.*
5. Under Reduce transparency, columns, buttons and fields become `--surface-solid`, and what you act on becomes `--surface-solid-raised`. Every text token holds 4.5:1 on `--surface-solid` and 6.4:1 on `--surface-solid-raised`.

## Contrast

WCAG 2.2 AA: 4.5:1 for text and the role colours; 3:1 for the focus ring and control strokes. Glass is translucent, so a pair's ground is what the eye sees: `tokens.test.ts` composites each fill over the field (`--ambient-base` and each pool, keeping the worst) and measures every pair on these grounds, in both themes, with the WCAG relative-luminance formula:

- a column over the field;
- a column plus `--glass-fill-strong` (the selected row, the composer, a field);
- a button;
- a modal or float pane (`--glass-fill-modal` over `--ambient-base`), and a modal's sheen on it (since 2026-12-27; until then the modal was measured over a primary button under `--scrim`, which it no longer shows);
- `--surface-solid` and `--surface-solid-raised` (Reduce transparency).

Each field is taken at `--ambient-base` and at each pool's centre, and a column's sheen counts as a ground too. It also checks legibility rule 4 (since 2026-12-27, that `.dialog`'s last layer is the opaque field colour) and rule 5's floors. This table is copied from its output (2026-12-27); each cell is the worst ratio and the ground it falls on.

| Pair | Light | Dark |
|---|---|---|
| `--ink` | 14.45 (a column on pool-cool) | 8.84 (a strong fill on a column on pool-cool) |
| `--ink-muted` | 5.85 (a column on pool-cool) | 5.32 (a strong fill on a column on pool-cool) |
| `--danger` | 5.20 (a column on pool-cool) | 5.12 (a strong fill on a column on pool-cool) |
| `--ink` on `--code-ground` | 16.62 (a column on pool-cool) | 11.84 (a strong fill on a column on pool-cool) |
| `--ink-muted` on `--code-ground` | 6.73 (a column on pool-cool) | 7.12 (a strong fill on a column on pool-cool) |
| `--build` on `--code-ground` | 7.29 (a column on pool-cool) | 8.62 (a strong fill on a column on pool-cool) |
| `--danger` on `--code-ground` | 5.98 (a column on pool-cool) | 6.86 (a strong fill on a column on pool-cool) |
| `--planner` on `--planner-tint` | 5.58 (a column on pool-cool) | 5.16 (a strong fill on a column on pool-cool) |
| `--build` on `--build-tint` | 5.30 (a column on pool-cool) | 5.40 (a strong fill on a column on pool-cool) |
| `--attention` on `--attention-tint` | 5.52 (a column on pool-cool) | 5.65 (a strong fill on a column on pool-cool) |
| `--attention` | 6.61 (a column on pool-cool) | 6.77 (a strong fill on a column on pool-cool) |
| `--focus` (3:1) | 5.10 (a column on pool-cool) | 6.00 (a strong fill on a column on pool-cool) |
| `--control-stroke` (3:1) | 3.77 (a column on pool-cool) | 3.79 (a strong fill on a column on pool-cool) |
| `--on-action` on `--action` | 17.22 | 17.41 |

First run has no card, so its text sits on the bare field (2026-12-23), as do the words beside Welcome and agents' card (2026-12-26). Each cell is the worst ratio and the field colour it falls on, copied from the same test's output:

| Pair on the bare field | Light | Dark |
|---|---|---|
| `--ink` | 13.01 (`--ambient-pool-cool`) | 14.41 (`--ambient-pool-cool`) |
| `--ink-muted` | 5.27 (`--ambient-pool-cool`) | 8.67 (`--ambient-pool-cool`) |
| `--danger` | 4.68 (`--ambient-pool-cool`) | 8.34 (`--ambient-pool-cool`) |
| `--focus` (3:1) | 4.60 (`--ambient-pool-cool`) | 9.79 (`--ambient-pool-cool`) |

Under Reduce transparency (rule 5), on `--surface-solid` / `--surface-solid-raised`: `--ink` 16.64 / 18.18 light, 14.56 / 12.98 dark; `--ink-muted` 6.74 / 7.36 light, 8.76 / 7.81 dark; `--danger` 5.98 / 6.54 light, 8.43 / 7.52 dark.

A selected or hovered row on a float pane (2026-12-27), measured over the pane, its sheen and `--surface-solid-raised`, copied from the same test's output:

| Pair on a float pane's row | Light | Dark |
|---|---|---|
| `--ink` on `--float-selected` | 15.28 (a float pane) | 9.35 (its sheen) |
| `--ink-muted` on `--float-selected` | 6.19 (a float pane) | 5.63 (its sheen) |
| `--attention` on `--float-selected` | 6.99 (a float pane) | 7.16 (its sheen) |
| `--danger` on `--float-selected` | 5.50 (a float pane) | 5.42 (its sheen) |
| `--focus` on `--float-selected` (3:1) | 5.40 (a float pane) | 6.36 (its sheen) |
| `--control-stroke` on `--float-selected` (3:1) | 3.99 (a float pane) | 4.01 (its sheen) |
| `--ink` on `--float-hover` | 15.93 (a float pane) | 10.66 (its sheen) |
| `--ink-muted` on `--float-hover` | 6.45 (a float pane) | 6.41 (its sheen) |
| `--attention` on `--float-hover` | 7.29 (a float pane) | 8.16 (its sheen) |
| `--danger` on `--float-hover` | 5.73 (a float pane) | 6.17 (its sheen) |
| `--focus` on `--float-hover` (3:1) | 5.63 (a float pane) | 7.24 (its sheen) |
| `--control-stroke` on `--float-hover` (3:1) | 4.16 (a float pane) | 4.57 (its sheen) |

The project strip (2026-12-27): tabs sit on the field, not on a column. A hovered tab is `--glass-fill` over it, the selected tab `--glass-fill-strong`. Each cell is the worst over the field, a hovered tab and the selected tab, at each field colour, copied from the same test's output (the last row is the list's "Finished" word on its float pane, its sheen and `--surface-solid-raised`):

| Pair in the strip | Light | Dark |
|---|---|---|
| `--ink` | 13.01 (the field at pool-cool) | 10.62 (the selected tab on pool-cool) |
| `--ink-muted` | 5.27 (the field at pool-cool) | 6.39 (the selected tab on pool-cool) |
| `--attention` on `--attention-tint` | 5.00 (the field at pool-cool) | 6.71 (the selected tab on pool-cool) |
| `--build` on `--build-tint` | 4.80 (the field at pool-cool) | 6.41 (the selected tab on pool-cool) |
| `--focus` (3:1) | 4.60 (the field at pool-cool) | 7.21 (the selected tab on pool-cool) |
| `--build` on the list | 7.72 (a float pane) | 9.33 (its sheen) |

The Settings page (2026-12-28): its lists have no fill, so their text sits on a column, in the first table. The current section, a quiet choice and a hovered row fill with `--float-selected` or `--float-hover` there. Measured over a column, its sheen and Reduce transparency's grounds, copied from the same test's output:

| Pair in Settings | Light | Dark |
|---|---|---|
| `--ink` on `--float-selected` | 12.58 (a column on pool-cool) | 7.86 (its sheen on pool-cool) |
| `--ink-muted` on `--float-selected` | 5.09 (a column on pool-cool) | 4.73 (its sheen on pool-cool) |
| `--focus` on `--float-selected` (3:1) | 4.44 (a column on pool-cool) | 5.34 (its sheen on pool-cool) |
| `--ink` on `--float-hover` | 13.10 (a column on pool-cool) | 8.91 (its sheen on pool-cool) |
| `--ink-muted` on `--float-hover` | 5.30 (a column on pool-cool) | 5.36 (its sheen on pool-cool) |
| `--focus` on `--float-hover` (3:1) | 4.63 (a column on pool-cool) | 6.05 (its sheen on pool-cool) |

Every pair passes with Clear Glass's own values; none was changed. Signal's pairs left the test with its tokens (M10d task 11); the table holds only Clear Glass pairs, and the test's two `--on-action` lines (light, dark) are its last row.

## Components

- [OpenProject](components/OpenProject.md): the window before a project is open: Recents when Lokkit has saved projects (2026-12-23); otherwise Welcome and agents, then First run (2026-12-26).
- [GitPane](components/GitPane.md): the project folder's branch, what is uncommitted, what there is to push or pull, and the list where the user picks or creates a branch, above Conversations in the left column (2026-12-30).
- [SwitchDialog](components/SwitchDialog.md): the files in the way of a switch to another branch, or the open work that would wait for the one being left (2026-12-30).
- [ThreadList](components/ThreadList.md): the project's conversations in the left column (M3; conversations only since M10b).
- [UsagePanel](components/UsagePanel.md): how much of each connected agent's plan limit is left, under Conversations in the left column (2026-12-26).
- [SessionPanel](components/SessionPanel.md): a conversation's header, version warning and chat view, and PastThreadPanel for one that isn't running (M3); the first message's suggestions, no-agent note and git notes (2026-12-26).
- [Chat](components/Chat.md): the chat view's Transcript, Composer and QuestionCard (M7); each conversation's WorkRow and ApproveBuildCard (M9b); the CommitOfferCard (M10c); attachments and the @ list (M11a); inline pills, the object preview and the grouped `@` and `/` lists (M11b); commands and snippets in `/`, the CommandPrompt and a command's row (M11c).
- [PlansPane](components/PlansPane.md): saved plans, their tasks and lineage, and discussion notes: the right column, a read-only library since M10b, one list hidden at the start since 2026-12-27.
- [BuildReview](components/BuildReview.md): a Build's commits, task by task, with Merge and Request changes: the WorkerModal's Review tab since M10b.
- [Settings](components/Settings.md): the one page for every setting: General, Notifications, Agents, Connections, Defaults, Builds and Snippets (2026-12-28). It replaced four dialogs: the setup command, MCP servers, the defaults and the snippets.
- [ApprovalCards](components/ApprovalCards.md): an email to send, a change to the connections, a refused change and a server's sign-in, in the chat (2026-12-28); a large feature's split, a switch that leaves open work waiting (SwitchCard), the merge of a pull that clashed (MergeCard), and the lines for what a conversation did with git (2026-12-30).
- [WorkerModal](components/WorkerModal.md): a planner or Build opened over the window, with its tabs, header actions and the "others need you" bubble (M10b); one header with "…", the plan beside its tasks, and a bar at the foot since 2026-12-27.
- [DiffView](components/DiffView.md): one file of a git diff, with numbers, signs, tints, changed words and Copy, shared by Review and later the chat (2026-12-27).
- [Icon](components/Icon.md): the icons, the icon button and its tooltip, and which controls have one (2026-12-27).
- [AgentPicker](components/AgentPicker.md): the button and pane that choose an agent, its model and its effort, and show what is left (2026-12-27).
- [ProjectTabs](components/ProjectTabs.md): the strip, its tabs, the + button, the Projects button, the list of projects and the note after closing (2026-12-27).
- [OrderLine](components/OrderLine.md): what the user ordered a conversation to do with a plan or Build, under the worker window's header and on its row in the chat, with Cancel order (2026-12-27).
- [GroupCard](components/GroupCard.md): one order for several features, above the message box: each piece's state, its question, and Cancel order (2026-12-29).
- [DmgWindow](components/DmgWindow.md): the Finder window the download opens in, with Lokkit, an arrow and Applications (2026-12-31). It's a picture and a Finder layout file, not part of the app.

## Accessibility (non-negotiable)

- AA contrast on every real ground in both themes and under Reduce transparency (Contrast, enforced by `tokens.test.ts`), and a visible 2 px `:focus-visible` ring in `--focus` with a 2 px offset, on glass too.
- Every pointer target is at least 24×24 px (WCAG 2.2 SC 2.5.8), text links such as "Open its Build" included. The impeccable playbook's 44 px touch-target gate doesn't apply: Lokkit is a pointer-and-keyboard macOS app with a 900×600 minimum window (constraint recorded 2026-12-12).
- Every action is reachable from the macOS menu with accelerators: F6 focuses the conversations list and ⇧F6 Plans and notes (M3), from anywhere, the Composer included. Lokkit → Settings… (⌘,) opens [Settings](components/Settings.md) (2026-12-28); File → New Session (⌘T) focuses the bare composer. File → Attach Files… (⇧⌘A) opens the native file dialog for the active composer (M11a). File → Save as Snippet… (⌥⌘S) opens a new snippet in Settings with the active composer's selection or text (M11c). View → Show or Hide Plans and Notes (⌥⌘2); ⇧F6 shows a hidden Plans and notes, then focuses it; while the WorkerModal is open, F6 and ⇧F6 do nothing (focus stays in the modal until Esc or Close).
- Agent-written text (plan bodies, titles, notes, diff lines, errors, chat messages, tool output and questions) is shown only as text: no raw HTML and no links ([invariant 10](../engineering/invariants.md)). Chat Markdown becomes React elements, with links and images as plain text.
- Limits, Build state, a worker's kind ("Planner", "Build") and "needs you" are shown in words, never by colour alone.
- The conversation is native text: a screen reader reads it with no special mode (M7).
- Motion respects `prefers-reduced-motion`; transparency respects `prefers-reduced-transparency`.
- Everything a drag does has a keyboard path (M11a): the Attach… button and File → Attach Files… (⇧⌘A), pasting a copied file or image, and the @ list, which is a listbox driven from the field with ↑, ↓, Enter, Tab and Escape. M11b's `/` list works the same way, and an object pill's preview is a button reached with Tab.
- Lokkit uses no emoji and no icons. An attached image's thumbnail is the user's own content, not an icon, and its kind is still said in words. The only glyph is the text arrow "↓" in the needs-you marker; pickers are native selects with the system's own arrow, and a row that expands (Usage) is a native `details` with the system's own disclosure triangle. *Superseded on 2026-12-27 by the next lines, except that there is still no emoji and a thumbnail's kind is still said in words.*
- **Icons** (2026-12-27): 21 line icons, drawn by [Icon](components/Icon.md), stand for everyday controls: Attach, Send, Stop the turn, New conversation, Plans and notes, Close, Remove, Open, Reply, and Open its Build. They also stand for an attachment's kind, a tool's kind and a finished tool. There is still no emoji.
  - **Every icon button has a name**, as its accessible name and in a tooltip that shows after 350 ms of hover and on keyboard focus. The tooltip can be pointed at, and Escape hides it before it does anything else. An icon that isn't a button has hidden text, or the words beside it.
  - **Words stay** on anything that starts, ends, sends work on or can't be undone: Approve Build, Approve revision…, Merge, Request changes, Discard, Resume, End planner, Stop on a Build, Open review, Submit, Reply in your own words, Plan, Commit, Not now, Sign in…, Switch to ‹agent›, and every button inside a settings dialog. "running", "failed" and every state stay words.
- **Pickers** (2026-12-27): agent, model and effort are chosen in one [AgentPicker](components/AgentPicker.md), a button and its pane, in the conversation, the new conversation, "Plan with" and "Build with". Native selects stay in Settings → Defaults.

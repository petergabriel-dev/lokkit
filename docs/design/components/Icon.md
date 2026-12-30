# Icon

Icons for everyday controls, the button that holds one, and its tooltip. Frozen in the Lokkit UI plan (`p-2e712184b8fb`), task 3 (2026-12-27), for tasks 6 and 7. From the handoff's sections 4.1 and 4.2 ([`reference/lokkit-ui/`](../reference/lokkit-ui/README.md)) and its `chat.png`. It ends the rule "no icons"; there is still no emoji ([README](../README.md#accessibility-non-negotiable)).

- **File path:** `src/app/renderer/Icon.tsx`, with its rules in `src/app/renderer/app.css`.
- **Base component:** new `Icon`; new `IconButton` on `.button`.
- **Design delta:** new; matches `chat.png`. Row heights, order and colours stay as they are.
- **Props/types:**
  - `Icon { name: IconName; size?: "button" | "line" | "small" }`.
  - `IconButton { icon: IconName; name: string; tone?: "quiet" | "primary"; round?: boolean; small?: boolean }`, and the native button's props.
  - `IconName` is one of 17: `arrow-up`, `check`, `chevron-down`, `chevron-right`, `file`, `folder`, `hammer`, `maximize-2`, `panel-right`, `paperclip`, `pencil`, `reply`, `square`, `square-pen`, `square-terminal`, `wrench`, `x`.
  - *Since 2026-12-27 ([ProjectTabs](ProjectTabs.md)):* also `plus` (Feather-derived, so it joins that licence's list) and `loader-circle`, from [`reference/project-tabs/icons/`](../reference/project-tabs/icons/): 19 in all.
  - *Since 2026-12-27 ([Chat previews](Chat.md#chat-previews-2026-12-27)):* also `copy` (Lucide, ISC) and `code` (Feather-derived, so it joins the MIT list), from [`reference/chat-previews/icons/`](../reference/chat-previews/icons/): 21 in all.

  - *Since 2026-12-27 ([OrderLine](OrderLine.md)):* also `git-merge`, `clock` and `circle-alert` (Lucide, ISC), from [`reference/orders/icons/`](../reference/orders/icons/): three more than the total above. Only their shapes are copied; the `<metadata>` block is a content credential, not part of the icon.

  - *Since the worker window (2026-12-27, [WorkerModal](WorkerModal.md#worker-window-2026-12-27)):* also `ellipsis` (Lucide, from [`reference/worker-window/icons/`](../reference/worker-window/icons/); Feather drew it as `more-horizontal`, so it joins that licence's list): one more. Review's diff ([DiffView](DiffView.md)) uses the same `copy`.

  - *Since the Settings page (2026-12-28, [Settings](Settings.md)):* also `settings` and `external-link` (Lucide, from [`reference/settings/icons/`](../reference/settings/icons/); Feather drew both, so they join that licence's list): two more. Only their shapes are copied.
  - *Since the Git pane (2026-12-30, [GitPane](GitPane.md)):* also `git-branch` and `arrow-down` (Lucide; Feather drew both, so they join that licence's list): two more.
  - *Since 2026-12-28* `IconButton` also takes `shortcut?: string`, shown in the tooltip after the name and nowhere else, and `tip?: string`, the tooltip where the name says more than the row beside it needs ("More for ‹name›" shows "More").

## Icon

- Inline SVG from the handoff's paths, `aria-hidden`, drawn in `currentColor` with a stroke width of 1.75. The icons' ISC licence text is in the file. No package.
- **Sizes:** `button` `--size-icon` (16 px), `line` `--size-icon-line` (14 px), `small` `--size-icon-small` (12 px).
- An icon says nothing by itself: a button's name, hidden text or the words beside it do.

## IconButton

- **Size:** `--size-button` (28 px) square at every window size; `small` is `--size-control` (24 px).
- **Variants:** quiet (the default: transparent, `--ink-muted`); primary (`--action` with `--on-action`); round (`--radius-pill` in place of `--radius-md`; `small` uses `--radius-sm`).
- **States:**
  - **Default:** as its variant.
  - **Hover:** `--glass-fill-strong` with `--ink`, as quiet buttons already have; after 350 ms, the tooltip.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px, with the tooltip.
  - **Active:** as hover.
  - **Pressed (`aria-pressed`):** `--glass-fill` with `--ink`.
  - **Disabled:** as Button; the native `title` keeps the reason it has today.
  - **Loading:** `aria-busy`, and `name` says what is happening ("Sending…").
  - **Empty, error:** none.
- **Accessibility:** a native `button` whose `aria-label` is `name`.

## Tooltip

- **Content:** the button's name, and nothing else. *Since 2026-12-28 a button with a `shortcut` shows it after the name: "Settings ⌘,". The accessible name stays the name alone.*
- **When:** the pointer rests on the button for 350 ms, or the keyboard focuses it. The pointer can move onto the tooltip and it stays; 150 ms after the pointer leaves both, it hides ([WCAG 1.4.13](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus)).
- **Escape** hides an open tooltip and does nothing else: the agent keeps working, and an open dialog or pane stays open, wherever the focus is. The next Escape does what it does without a tooltip.
- **Place:** in the top layer, so no scrolling pane clips it: `--space-1` above the button, or below when there is no room above. It never leaves the window.
- **Look:** a float pane: `--glass-fill-modal` over `--ambient-base`, 1 px `--glass-stroke`, `--shadow-modal`, `--radius-sm`, padded `--space-1` by `--space-2`, `--type-caption` in `--ink`.
- **Motion:** none, only the wait. Nothing to reduce.
- **Reduce transparency:** `--surface-solid-raised`.
- **Hidden from screen readers' second reading:** it repeats the button's name, so it isn't announced as a description.

## Which controls (handoff 4.1)

| Control | Icon | Name |
|---|---|---|
| Attach, in every composer | `paperclip` | Attach files |
| Send, also in a worker's chat | `arrow-up`, primary, round | Send |
| Stop the turn, in a composer | `square`, filled, round | Stop |
| New conversation, at the right of the "Conversations" heading | `square-pen` | New conversation |
| Show or hide Plans and notes | `panel-right`, with `aria-pressed` | Show plans and notes; Hide plans and notes |
| Close, in the worker window and on the narrow Plans and notes | `x` | Close; Hide plans and notes |
| Remove an attachment | `x`, small | Remove ‹name› |
| Open, on a worker's row | `maximize-2` | Open |
| Reply, on a worker's row | `reply` | Reply |
| Open its Build, in Plans and notes | `hammer` | Open its Build |
| Open another project, in the strip (2026-12-27, [ProjectTabs](ProjectTabs.md)) | `plus` | Open another project |
| Copy, on a preview row and on a block (2026-12-27, [Chat previews](Chat.md#chat-previews-2026-12-27)), quiet | `copy`; `check` in `--build` for 1.6 s after a copy | Per the Copy table: Copy command, Copy new code, Copy code, Copy text, Copy output; then Copied, or Couldn't copy |
| Copy a file's new code, in a diff block (2026-12-27, [DiffView](DiffView.md)) | `copy`; `check` once copied | Copy new code; Copied; Couldn't copy |
| Details and actions, in the worker window's header (2026-12-27, [WorkerModal](WorkerModal.md#worker-window-2026-12-27)) | `ellipsis`, with `aria-haspopup` | Details and actions |
| Settings, at the strip's end (2026-12-28, [ProjectTabs](ProjectTabs.md#the-gear-2026-12-28)) | `settings`, with `aria-pressed` | Settings |
| Close, on the Settings page (2026-12-28, [Settings](Settings.md)) | `x` | Close settings |
| A server's menu, in Settings (2026-12-28) | `ellipsis`, with `aria-haspopup` | More for ‹name›; its tooltip reads More |
| Remove a variable, in the server form (2026-12-28) | `x` | Remove variable |
| Stop the turn, in the worker window's message box (2026-12-27) | `square`, filled, round | Stop this turn |

While a send is pending the button keeps `aria-busy`, and "Starting…" or "Sending…" is its name.

In place of words that aren't buttons:

| Where | Icon | Rule |
|---|---|---|
| An attachment's kind | `file`, `folder`, line size | An image keeps its thumbnail. The kind stays as hidden text. |
| A tool's line | `file` for a read, `pencil` for an edit, `square-terminal` for a command, else `wrench` | The tool's name stays as hidden text, or in view beside `wrench` (D9). |
| A tool that finished | `check` | "ok" is hidden text. "running" and "failed" stay words, never an icon. |
| Code in a reply or a plan (2026-12-27, [Chat previews](Chat.md#chat-previews-2026-12-27)) | `code`, line size | The row's line and "N lines" say what it is. |
| A project tab while an agent works (2026-12-27, [ProjectTabs](ProjectTabs.md)) | `loader-circle`, the working ring, turning | In place of `folder`. "working" is in the tab's accessible name. Still under Reduce motion. |
| A button that leaves Lokkit (2026-12-28, [Settings](Settings.md)) | `external-link`, line size, after the words | The words say where it goes: "Open claude.ai", "Open macOS settings". |
| A refused change and a sign-in line (2026-12-28, [ApprovalCards](ApprovalCards.md)) | `circle-alert`; `check` once signed in, line size | The words say it. |
| An order line (2026-12-27, [OrderLine](OrderLine.md)) | `git-merge` (open, next), `loader-circle` turning (checks), `clock` (waits), `circle-alert` (stopped), line size | The phase is in the line's words. The ring is still under Reduce motion. |
| The Git pane (2026-12-30, [GitPane](GitPane.md)) | `git-branch` before the branch, `arrow-down` and `arrow-up` before what there is to pull or push, `check` on the current branch, line size | The words say it: "3 to pull", "2 to push". |

`chevron-down` is the agent picker's and the Git pane's branch button's, and also marks a preview row as open or closed (it turns 180° when open), `chevron-right` a fold's arrow, and `check` also a chosen option's.

**Words stay on** Approve Build, Approve revision…, Merge, Request changes, Discard, Resume, End planner, Stop on a Build, Open review, Submit, Reply in your own words, Plan, Commit, Not now, Sign in…, Switch to ‹agent›, and every button inside a settings dialog (D8). *Since the worker window (2026-12-27): the words stay, now as Approve Build…, Merge…, Request changes…, Pause Build (was Stop on a Build), Discard Build…, Resume planner and Refresh changes. Those that moved behind "…" keep their words inside it, so ADR-0039's rule is met.*

- **Tokens:** `--size-button`, `--size-control`, `--size-icon`, `--size-icon-line`, `--size-icon-small`, `--radius-md`, `--radius-pill`, `--radius-sm`, `--ambient-base`, `--glass-fill`, `--glass-fill-strong`, `--glass-fill-modal`, `--glass-stroke`, `--shadow-modal`, `--surface-solid-raised`, `--action`, `--on-action`, `--ink`, `--ink-muted`, `--focus`, `--type-caption`, `--space-1` and `--space-2`.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

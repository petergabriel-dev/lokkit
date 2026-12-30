# GitPane

Which branch the project folder is on, what is uncommitted there, and what there is to push or pull: a small glass pane above Conversations in the window's left column, with a list of the branches. Frozen in the Git pane plan (`p-aa0bff567d78`), task 2 (2026-12-30), for tasks 8 and 9. From the approved handoff in [`reference/git/`](../reference/git/README.md), sections 3 and 10. No new token.

Piece 1 of 5 only showed. Since piece 3 (2026-12-30, `p-4e3da30c771f`) the user picks and creates branches here: [Switch and create](#switch-and-create-2026-12-30) says how, and wins over what stands above it. Since piece 4 (2026-12-30, `p-b18624a0c75c`) the user commits, pushes and pulls here too: [The second row's buttons](#the-second-rows-buttons-2026-12-30) says how, and wins over what stands above it. The panels they open are [GitPanels](GitPanels.md).

- **File path:** `src/app/renderer/GitPane.tsx` (`GitPane`, `BranchList`), with its rules in `src/app/renderer/app.css` and two icons in [Icon](Icon.md); mounted by `App.tsx` before [ThreadList](ThreadList.md).
- **Base component:** `GitPane` is new, on Clear Glass's column pane; its branch button restyles `.button-quiet`. `BranchList` is new, on the [AgentPicker](AgentPicker.md)'s native `popover="auto"` float pane, with `.dialog-input` for the field and `.pane-fold` for the fold.
- **Design delta:** the left column goes from two panes to three. [Usage](UsagePanel.md)'s most goes from 50% to 40% of the column while this pane is there. Conversations and Usage are otherwise unchanged.
- **Props/types,** with the types from `policy.ts`:
  - `GitPane { git: GitState | { unread: true }; onRead(): void; onCheck(asked: boolean): void; onCancelCheck(): void; branches(query: string): Promise<GitBranchesResult> }`.
  - `BranchList { git: GitState; branches(query: string): Promise<GitBranchesResult>; now: Date; onCheck(asked: boolean): void; onCancelCheck(): void }`.
  - `useGitReads(project)`, in the same file, asks for the reads: on open, on focus, when shown again, and every 15 seconds while the page is shown and has the focus. They go on while Conversations is hidden.

## The words "GitHub" and "main"

- **GitHub** below is the remote's word: "GitHub" when its host is `github.com`, else the remote's own name ("Not on upstream", "Checked upstream just now").
- **main** in "not in main" and "Already in main" is the default branch's name.

## The pane

Two rows: the branch, then what is uncommitted and what there is to push or pull. Without a repository, or below a repository's top folder, there is no pane.

### First row

| Variant | Shows | Opens the list |
|---|---|---|
| On a branch | `git-branch`, the name, `chevron-down` | yes |
| No branch (detached) | `git-branch`, "No branch" and the first 7 characters of the commit, `chevron-down` | yes |
| Something under way | `git-branch` and the name (or "No branch" and the commit), as plain text | no |
| No commits yet | `git-branch` and the name, as plain text | no |
| Not read | "Couldn't read git here." and a Try again button, in place of both rows. Never an old branch | no |

### Second row

| State | Left | Right |
|---|---|---|
| Files uncommitted | "1 uncommitted", "3 uncommitted"; above 5000, "5000+ uncommitted" | |
| None | "Nothing to commit" | |
| Commits to pull, also with some to push | | `arrow-down` "3 to pull" |
| Commits to push | | `arrow-up` "2 to push" |
| The branch isn't on the remote | | "Not on GitHub" |
| Nothing to send or get, no remote, or no branch | | nothing |
| Under way | only "Merge in progress", "Rebase in progress", "Cherry-pick in progress" or "Revert in progress" | nothing |
| No commits yet | only "No commits yet" | nothing |

Since piece 4 "3 uncommitted", "3 to pull", "2 to push" and "Not on GitHub" are [buttons](#the-second-rows-buttons-2026-12-30); on no branch and while something is under way the counts stay plain text. While a switch waits or runs, [its own words](#the-second-row-while-a-switch-waits-or-runs) take this row's place.

### States

- **Default:** the branch button is transparent.
- **Hover, active, and open:** `--glass-fill` on the branch button.
- **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on the branch button and Try again.
- **Disabled:** no button at all while there is no list: plain text, no chevron.
- **Loading:** no pane until the first read answers.
- **Empty:** no pane outside a repository's top folder.
- **Error:** the not-read variant. After Try again works, the focus goes to the branch button.

### Look

- **Pane:** the column glass: `--glass-fill` with `--glass-sheen`, 1 px `--glass-stroke`, `--radius-lg`, `--shadow-glass`, padded `--space-2`. It never scrolls and never shrinks.
- **Branch button:** the pane's full inner width, at least `--size-option` high, `--radius-md`, padded `--space-3` and `--space-2`, `--space-2` between its parts. The name is `--type-title`, `--ink`; the icons are line size, `--ink-muted`; the short commit is `--type-caption`, `--ink-muted`.
- **Second row:** at least `--size-button` high, `--type-caption`, `--ink-muted`, starting under the branch icon. An arrow is line size, `--space-1` before its words.
- **Cutting:** the branch name is one line and ends in an ellipsis; its full name is in the list. A remote's long name is cut the same way. The count of uncommitted files is never cut.

## The branch list

A float pane under the Git pane, over the chat, opened by the branch button: a field, the groups, and a foot. The field and the foot stay put, and the groups scroll between them.

- **Field:** placeholder "Find or create a branch", focused on open ("Find a branch" until piece 3).
- **Groups,** each with at most 50 rows. A group with no row isn't drawn. One that is cut ends with "and 12 more. Search to find them."
  1. **"Recent":** the current branch, the default branch, then the rest by last commit.
  2. **"On GitHub only":** the remote's branches with no local one.
  3. **"Already in main":** folded, with its count after its name. A search opens it.
- **Left out:** Lokkit's own `lokkit/…` branches (D6).

### A row

The name, and under it one line:

| Row | Second line |
|---|---|
| Any | The day of its last commit: "Today", "Yesterday", else the date in the user's own format, "24 Dec" |
| With commits the default branch doesn't have | The same, plus " · 1 commit not in main" or " · 4 commits not in main" |
| Open in another worktree | Only "Open in another folder: ~/Projects/tidepool-pricing", and the name is muted |
| Open in one of Lokkit's own worktrees | Only "Lokkit is working on it", and the name is muted |

The current branch has `check` at its end and `--float-selected`. Since piece 3 a row can be picked, except the muted ones.

### The foot

| State | Words | Button |
|---|---|---|
| Checked | "Checked GitHub just now" in the first minute, "Checked GitHub 2 min ago", from an hour "Checked GitHub 3 h ago" | Check now |
| Checking | "Checking GitHub…" | Cancel |
| Failed or canceled | "Couldn't check GitHub" | Check now |
| Not checked yet | none | Check now |
| No remote | no foot | |

### States

- **Default:** as above.
- **Hover and active:** `--float-hover` on a row that can be picked, but not on the current one, which keeps `--float-selected`. The fold turns `--ink`; the foot's button is a quiet Button.
- **Focus-visible:** the 2 px `--focus` ring, on the field, a row, the fold and the foot's button.
- **Disabled:** the muted rows.
- **Loading:** the field and the foot at once, the groups when they arrive. A later read keeps the old rows until its answer.
- **Empty:** "No branch matches “tide”.", only when nothing can be created either.
- **Error:** "Couldn't list the branches." and a Try again button. The field and the foot stay.
- **No longer applies:** the list closes, such as when a merge begins elsewhere or the folder can't be read.

### Look

- **Pane:** `--glass-fill-modal` over `--ambient-base`, 1 px `--glass-stroke`, `--shadow-modal`, `--radius-lg`. The field and the foot are split from the groups by a `--glass-stroke` hairline.
- **Field:** `.dialog-input` in `--type-body`: `--glass-fill-strong`, 1 px `--control-stroke`, `--radius-sm`, `--size-button` or taller.
- **Group names, the fold and the foot's words:** `--type-caption`, `--ink-muted`.
- **Row:** `--radius-sm`, padded `--space-1` and `--space-2`. The name is `--type-body`, `--ink`, and `--type-body-strong` on the current branch. The second line is `--type-caption` at weight 400, `--ink-muted`.
- **Cutting:** names, folders and the remote's word stay on one line and end in an ellipsis. "Lokkit is working on it" and the button's words are never cut.

## Tokens

`--glass-fill`, `--glass-fill-strong`, `--glass-fill-modal`, `--glass-sheen`, `--glass-stroke`, `--ambient-base`, `--shadow-glass`, `--shadow-modal`, `--float-selected`, `--float-hover`, `--control-stroke`, `--ink`, `--ink-muted`, `--focus`, `--surface-solid`, `--surface-solid-raised`, `--radius-lg`, `--radius-md`, `--radius-sm`, `--space-1` to `--space-4`, `--size-sidebar`, `--size-pane`, `--size-option`, `--size-button`, `--size-control`, `--size-icon-line`, `--type-title`, `--type-body`, `--type-body-strong`, `--type-caption`, `--duration-fade` and `--ease-out`, plus Button's.

- **Contrast:** `--ink` and `--ink-muted` on a column, a button's fill, a float pane and `--float-selected`: pairs [`tokens.test.ts`](../../../src/app/renderer/tokens.test.ts) already measures ([Contrast](../README.md#contrast)).
- **Reduce transparency:** the pane and the field → `--surface-solid`; the hovered or open branch button and the list → `--surface-solid-raised`.

## Layout per breakpoint

- **The pane:** `--size-sidebar` wide at every window size, two rows, above Conversations with the column's `--space-2` gap.
- **The list:** `--size-pane` (340 px) wide, its left edge on the pane's, `--space-1` under it, by CSS anchor positioning. It is never taller than the room below it.
- At 900×600 with both Usage rows open, New conversation and at least three conversations stay in sight, Usage scrolls inside, and the page doesn't scroll.
- Hiding Conversations (⌥⌘1) hides this pane too.

## Motion

- The branch button's hover fill, over `--duration-fade` with `--ease-out`, and the fold's chevron, as `.pane-fold` has it. The list opens at once. None under `prefers-reduced-motion`.

## Accessibility

- The pane is a `section` named "Git". The branch button reads "Branch: main", with `aria-haspopup="dialog"` and `aria-expanded`; with no branch it reads as its own words.
- The arrows and icons are hidden: the words carry the meaning. A count that changes isn't announced; a switch that waits or runs is, and so is a refusal.
- Tab goes from the pane to Conversations. F6 still goes to the conversations.
- The list is a `role="dialog"` named "Branches". Each group is a list with its name; the current row has `aria-current="true"`; the fold is a button with `aria-expanded`; the foot's words are `role="status"`. The minutes that pass aren't announced: only a check that starts, ends or fails is.
- Escape or a click outside closes the list, and the focus goes back to the branch button. Tab goes field, fold, foot.
- Every target is at least 24 px high.
- Branch names, folders and remote names are untrusted: plain text through React's escaping, on one line ([invariant 10](../../engineering/invariants.md)).

## Where this differs from the drawing

- **Until piece 4** the counts were plain text: "3 uncommitted", "2 to push", "3 to pull" and "Not on GitHub". Since then they are the drawing's buttons.
- **"On GitHub only" rows** also say how many commits they have that the default branch doesn't.
- **The project, branches and numbers** in the pictures are samples.

## Switch and create (2026-12-30)

Frozen in the plan "Git pane, piece 3" (`p-4e3da30c771f`), task 2 (2026-12-30), for the task "Pick and create branches in the list, and show a switch that waits". From section 5 of the handoff and its pictures [`03`](../reference/git/images/03-new-branch.png) and [`07`](../reference/git/images/07-switch-waits.png). No new token and no new icon.

- **File path:** `src/app/renderer/GitPane.tsx` (`Folder`, `BranchList`, `BranchGroups`, `Row`), with rules in `app.css` and words in `labels.ts`.
- **Base component:** restyle the rows and the second row of this pane; the rest is reused.
- **Design delta (redesign):**
  - rows: plain text → buttons with a hover fill;
  - field: "Find a branch" → "Find or create a branch";
  - new: a create row above the groups;
  - second row: the counts → the waiting block, or "Switching to map-tiles…", while a switch waits or runs;
  - new: an alert under the second row.
  - The pane, groups, foot, sizes and type are unchanged, because the drawing leaves them as they are.
- **Props/types:** `GitPane` and `BranchList` gain `onSwitch(target: { to: string; how: "here" | "remote" | "new" }): void`. `GitPane` also gains `onCancelSwitch(): void`, `checkout?: CheckoutView` and `alert?: { text: string; onRetry?(): void; onClose(): void }`. `GitState.switching` and the list's `create` come from `policy.ts`.

### Picking a branch

- A row is a button. Picking one closes the list, puts the focus on the branch button, and starts the switch with its checks. What stands in the way opens the [SwitchDialog](SwitchDialog.md).
- The current branch's row only closes the list.
- A branch open elsewhere stays muted plain text.

### The create row

Above the groups, whenever the text in the field is no branch's exact name:

| Case | Shows |
|---|---|
| It can be created | "Create “tide-chart”" with `plus` at its end, and under it "From main. Your uncommitted files come along." |
| The same, one file or none uncommitted | "From main. Your uncommitted file comes along." or "From main." |
| The same, on no branch | "From 1a2b3c4." in place of "From main." |
| git doesn't accept the name | That isn't a name git accepts. |
| The name is taken, also in other letters | There is already a branch named Tide-Chart. |
| A branch below or above it | There is already a branch named tide/chart, so git can't have tide too. |
| Lokkit's own names | Lokkit keeps names that start with lokkit/ for itself. |

Spaces become dashes. A reason is plain text in the row's place. A branch whose name is the text exactly is the first row of its group, and nothing can be created.

### The second row while a switch waits or runs

- **Waits:** a block in place of the counts: "**Switching to map-tiles** when Launch 2.4 stops editing." and Cancel at its end. The branch button still opens the list, and another pick takes the waiting one's place.
  - **A new branch:** "**Creating tide-chart** when …".
  - **After Commit and switch:** "**Committing, then switching to harbor-notes** when …".
  - **Lokkit is what it waits for:** "… when Lokkit has merged a Build.", "… when Lokkit has set up the docs." or "… when Lokkit has committed."
- **Runs:** "Switching to map-tiles…", and the branch button is plain text.

### The alert

Under the second row, when a switch was refused or stopped, or when files or open work turned up while it waited: the reason, Try again when it can be tried again, and Close. Try again starts at the first check. It goes when a new switch starts.

- **Files turned up:** "Nothing was switched: files on main are in the way of map-tiles."
- **Work turned up:** "Nothing was switched: open work goes into main."

### States

- **Default:** as above.
- **Hover:** `--float-hover` on a row. **Active:** as hover. **Focus-visible:** the 2 px `--focus` ring.
- **The row that Enter would take** has `--float-hover` while there is text in the field.
- **Disabled:** the muted rows, which are text.
- **Loading:** as before. Enter does nothing until the answer to the text in the field is there.
- **Empty and error:** as before, and the alert.

### Look

- **Waiting block:** `--attention-tint`, 1 px `--attention`, `--radius-md`, padded `--space-2` and `--space-3`. The words are `--type-caption` at weight 400, `--ink`, and their strong part `--attention` at the type's own weight. Cancel is the quiet Button in `--type-caption`.
- **Alert:** the words are `--type-caption` at weight 400, `--danger`, over quiet Buttons.
- **Create row:** a row, with `plus` at line size, `--ink-muted`.
- **Tokens (by name):** `--float-hover`, `--float-selected`, `--attention`, `--attention-tint`, `--danger`, `--ink`, `--ink-muted`, `--focus`, `--radius-sm`, `--radius-md`, `--type-body`, `--type-body-strong`, `--type-caption`, `--space-1`, `--space-2`, `--space-3`, `--size-control`, `--size-button`, `--size-icon-line`, `--surface-solid`, `--duration-fade` and `--ease-out`.
- **Reduce transparency:** the waiting block has `--attention-tint` laid over `--surface-solid`.

### Layout, motion, accessibility

- **Layout per breakpoint:** the pane stays `--size-sidebar` wide and the list `--size-pane` at every window size. The block and the alert wrap, and the pane grows by what they need while Conversations shrinks. Cancel, Try again and Close are never cut. A branch or conversation name breaks. At 900×600 with both Usage rows open and a switch that waits, New conversation and three conversations stay in sight.
- **Motion:** the rows' hover fill over `--duration-fade` with `--ease-out`; none under `prefers-reduced-motion`.
- **Keyboard:** the rows are native buttons outside the Tab order. Down goes from the field to the first row and on, and Up goes back to the field. Tab goes field, fold, foot, as before. Enter in the field picks the first match that can be picked, or creates; never with an empty field or during text composition.
- **Screen readers:** the waiting block and "Switching to …" are `role="status"`; the alert and a refused name are `role="alert"`.
- **While Conversations is hidden** a dialog still opens, and a refusal is shown by the button that asked.

## The second row's buttons (2026-12-30)

Frozen in the plan "Git pane, piece 4" (`p-b18624a0c75c`), task 2 (2026-12-30), for its tasks 11 and 12. From sections 3.2, 6 and 7 of the handoff and its pictures [`08`](../reference/git/images/08-commit.png) and [`09`](../reference/git/images/09-push.png). No new token and no new icon. What the buttons open is [GitPanels](GitPanels.md).

- **File path:** `src/app/renderer/GitPane.tsx` (`Folder`), with its words in `labels.ts` and its rules in `app.css`.
- **Base component:** restyle the quiet and the default Button, small.
- **Design delta (redesign):** "3 uncommitted" plain text → a small quiet button; "2 to push", "3 to pull" and "Not on GitHub" plain text → the small buttons "Push 2", "Pull 3" and "Push", with their arrow. The branch row, the list and the pane's size are unchanged, because the drawing leaves them as they are.

### Variants

| State | Left | Right |
|---|---|---|
| Files uncommitted | button "3 uncommitted"; above 5000, "5000+ uncommitted" | |
| Only agent settings files | the text "Nothing to commit" | |
| None | the text "Nothing to commit" | |
| Commits to pull, also with some to push | | `arrow-down` "Pull 3" |
| Commits to push | | `arrow-up` "Push 2" |
| The branch isn't on the remote | | `arrow-up` "Push" |
| A push or a pull runs | | `loader-circle`, turning, "Pushing…" or "Pulling…": a button that opens the panel again |
| Nothing to send or get, no remote, or no branch | | nothing |

**While one waits,** a block takes the row's place, as for a switch, with Cancel:

- "**Committing 3 files** when Launch 2.4 stops editing."
- "**Pulling 3 commits** when Launch 2.4 stops editing."; before Commit and pull's commit, "**Committing, then pulling** when …".
- What else it can wait for: "… when Lokkit has merged a Build.", "… has set up the docs.", "… has committed.", "… has switched branches." or "… has pulled."

**While a commit runs:** "Committing 3 files…" in the row's place.

**"Show files" on an order line** also opens the panel when only agent settings files are uncommitted, though the row has no button for it then. The focus goes to the pane when it closes.

### The alert

Also what a commit, a push or a pull came to when its panel was closed. The words and the buttons, "Show files", "Try again" or "Show", are in [GitPanels](GitPanels.md#after-a-wait-or-with-the-panel-closed). It goes when a new git action starts.

**A pull that clashed** (2026-12-30, piece 5) has "Show" and Close in place of Close alone. "Show" opens the push and pull panel with the same clash, where the button is ["Ask the conversation"](GitPanels.md#ask-the-conversation-2026-12-30). The focus goes to that button.

### States

- **Default:** "3 uncommitted" has no fill; the button at the end has Button's.
- **Hover and active:** Button's own. **Focus-visible:** the 2 px `--focus` ring.
- **Open:** `--glass-fill-strong` while its panel is open.
- **Disabled:** plain text on no branch, and while something is under way elsewhere.
- **Loading:** the turning loader and its word.
- **Empty:** "Nothing to commit" and nothing at the end. **Error:** the alert.

### Look

- Both buttons are `--size-button` high in `--type-caption`, `--radius-md`. The left one is `--ink-muted`, and its words start under the branch's icon. The arrow and the loader are line size, `--space-1` before their words.
- "5000+ uncommitted" and "Pull 1200" fit side by side in the pane, uncut. The loader and its word are never cut.
- **Tokens (by name):** `--glass-fill`, `--glass-fill-strong`, `--glass-stroke`, `--ink`, `--ink-muted`, `--attention`, `--attention-tint`, `--danger`, `--focus`, `--radius-md`, `--type-caption`, `--space-1` to `--space-3`, `--size-button`, `--size-icon-line`, `--surface-solid`, `--surface-solid-raised`, `--duration-fade`, `--duration-spin` and `--ease-out`.
- **Reduce transparency:** the button at the end → `--surface-solid`; an open or hovered one → `--surface-solid-raised`.

### Layout, motion, accessibility

- **Layout per breakpoint:** the pane stays `--size-sidebar` wide and two rows high at every window size. The waiting block and the alert wrap, as for a switch.
- **Motion:** the hover fill over `--duration-fade` with `--ease-out`; the loader turns once per `--duration-spin`. Under `prefers-reduced-motion` neither moves, and the word carries the meaning.
- **Names:** "3 uncommitted files", "Push 2 commits to GitHub", "Push tide-chart to GitHub" for a new branch, "Pull 3 commits from GitHub", "Pushing to GitHub" and "Pulling from GitHub". Each has `aria-haspopup="dialog"` and `aria-expanded`.
- **Announced** (`role="status"`): the wait, "Committing 3 files…", "Pushing…", "Pulling…", and what worked: "Committed 3 files", "Pushed 2 commits to GitHub", "Pulled 3 commits from GitHub". A refusal is `role="alert"`.
- Tab goes branch, "3 uncommitted", the button at the end, then Conversations.

## Verification viewports

900×600, 1280×800 and 1440×900 (a desktop app, at least 900×600), in light, dark and Reduce transparency.

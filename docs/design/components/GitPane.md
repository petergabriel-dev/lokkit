# GitPane

Which branch the project folder is on, what is uncommitted there, and what there is to push or pull: a small glass pane above Conversations in the window's left column, with a list of the branches. Frozen in the Git pane plan (`p-aa0bff567d78`), task 2 (2026-12-30), for tasks 8 and 9. From the approved handoff in [`reference/git/`](../reference/git/README.md), sections 3 and 10. No new token.

This is piece 1 of 5, and it only shows. Nothing here switches, commits, pulls or pushes.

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

All of it is plain text in this piece.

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

- **Field:** placeholder "Find a branch", focused on open. It searches; it doesn't create.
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

The current branch has `check` at its end and `--float-selected`. Rows can't be picked in this piece.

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
- **Hover and active:** none on rows. The fold turns `--ink`; the foot's button is a quiet Button.
- **Focus-visible:** the 2 px `--focus` ring, on the field, the fold and the foot's button.
- **Disabled:** the muted rows.
- **Loading:** the field and the foot at once, the groups when they arrive. A later read keeps the old rows until its answer.
- **Empty:** "No branch matches “tide”."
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
- The arrows and icons are hidden: the words carry the meaning. No live region in the pane, so a count that changes isn't announced.
- Tab goes from the pane to Conversations. F6 still goes to the conversations.
- The list is a `role="dialog"` named "Branches". Each group is a list with its name; the current row has `aria-current="true"`; the fold is a button with `aria-expanded`; the foot's words are `role="status"`. The minutes that pass aren't announced: only a check that starts, ends or fails is.
- Escape or a click outside closes the list, and the focus goes back to the branch button. Tab goes field, fold, foot.
- Every target is at least 24 px high.
- Branch names, folders and remote names are untrusted: plain text through React's escaping, on one line ([invariant 10](../../engineering/invariants.md)).

## Where this differs from the drawing

- **Plain text, not buttons:** "3 uncommitted", "2 to push" and "3 to pull" (the drawing's "Push 2" and "Pull 3"), and "Not on GitHub" (the drawing's "Push"). Piece 4 turns them into buttons.
- **Rows can't be picked,** and the field reads "Find a branch". Piece 3 makes the rows buttons and the field "Find or create a branch".
- **"On GitHub only" rows** also say how many commits they have that the default branch doesn't.
- **The project, branches and numbers** in the pictures are samples.

## Verification viewports

900×600, 1280×800 and 1440×900 (a desktop app, at least 900×600), in light, dark and Reduce transparency.

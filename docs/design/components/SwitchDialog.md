# SwitchDialog

What stands between the user and another branch: files that a switch would overwrite, or open work that would have to wait. One dialog with two faces, opened by the answer to a switch. Frozen in the plan "Git pane, piece 3" (`p-4e3da30c771f`), task 2 (2026-12-30), for the task "Draw the two dialogs of a switch". From sections 5.2 and 5.3 of the approved handoff in [`reference/git/`](../reference/git/README.md) and its pictures [`04`](../reference/git/images/04-warning.png), [`06`](../reference/git/images/06-files-in-the-way.png), [`18`](../reference/git/images/18-light-warning.png) and [`22`](../reference/git/images/22-small-warning.png). No new token and no new icon.

- **File path:** `src/app/renderer/SwitchDialog.tsx` (`SwitchDialog`, and the hook `useSwitch`, which `App.tsx` calls once for the [Git pane](GitPane.md) and the [order lines](OrderLine.md)), with its rules in `src/app/renderer/app.css` and its words in `labels.ts`.
- **Base component:** new, on the [dialog shell](../README.md) (`.dialog`), `.dialog-input` and Button. A file with a diff is the chat's [preview row](Chat.md) (`ToolPreview`).
- **Design delta (redesign):** new. The shell, the field, the buttons and the file rows are unchanged, because the drawing uses them as they are.
- **Props/types,** with the types from `policy.ts`:
  - `SwitchDialog { ask: SwitchAsk; from: string | null; pending: boolean; onSwitch(): void; onCommit(message: string): void; onClose(): void }`. `SwitchAsk` is the branch and either the files or the work.
  - `useSwitch` gives `{ go(target), ask, alert, pending }` and what the pane and the dialog need to end them.

It is a dialog in the page, not a native one: it protects nothing that switching back wouldn't undo.

## When it opens

- **Only as the answer to a press** that was answered at once. An answer that comes after the switch has waited opens no dialog, because the user may be typing by then: it is the pane's [alert](GitPane.md#the-alert) with Try again.
- **When its button's switch has to wait,** the dialog closes and the pane shows the wait.
- **One at a time.** While a request runs, another press does nothing.

Below, *‹branch›* is the one to switch to and *main* the one being left.

## Files that can be committed

> **Commit before you switch to harbor-notes**
> harbor-notes has its own version of a file you haven't committed, so switching would overwrite your changes. Nothing has changed yet.

1. **Title:** "Commit before you switch to ‹branch›".
2. **Words:** as above. With more than one file, "2 files" in place of "a file".
3. **The files,** at most 50, then "and 12 more".
4. **The field,** labelled "Commit message, on main".
5. **What comes along:** "Your other 2 uncommitted files don't clash and come along."; for one, "Your other uncommitted file doesn't clash and comes along."; for none, no line. Above 5000, "Your other 5000+ uncommitted files…".
6. **Buttons:** Cancel, and Commit and switch (primary).

## Files that can't be committed

The same title and the files, with no field, no line about the others, and only Close. All the files in the way are listed, the ones that can't be committed first. The words, one paragraph for each that applies:

| Why | Words |
|---|---|
| git ignores it | "map-tiles has its own .env, which git ignores here, so switching would overwrite yours. Move or rename it first." |
| It is an agent settings file | "map-tiles has its own .claude/settings.json, which Lokkit never commits, so switching would overwrite yours. Commit or move it with git first." |
| No branch is checked out | The words of the first variant, then "You're on no branch, so Lokkit can't commit here. Create a branch first." |

With several of one kind the first is named, "map-tiles has its own .env and 2 more, which…", and "them" stands in place of "it".

### A file's row

- **With a diff:** `pencil`, the path, "+1 −1", the chevron and Copy new code. Closed at first; open, its lines. The row's "ok" mark isn't shown here: nothing ran.
- **Without one:** `file`, the path, and one word at the end, as plain text: "Binary", "Empty", or "Too long to show". No toggle and no Copy.
- **Ignored or an agent settings file:** `file` and the path alone. Lokkit doesn't read what it holds.

## Open work

> **Switch to map-tiles?**
> These go into main, so they can't merge until you're back on it. Builds that are running keep going.

1. **Title:** "Switch to ‹branch›?".
2. **Words:** as above. With planners only: "These work in the project folder, and its files change when you switch." After a commit both begin with "Committed on main."
3. **One row for each piece of work:** its title, its state at the end, and one line under them.

   | Row | State | Line |
   |---|---|---|
   | A Build with an order | its state words and tasks, "Building · 2/5" | You asked to merge it when it's done. That waits until you're back. |
   | Any other open Build | the same | You can review it from any branch. |
   | Ordered work with no Build yet | "Not built yet" | You asked to build it. That waits until you're back. |
   | A large feature | "1 of 4 merged" | It goes into main once, when you're back. |
   | A planner at work | "Planning…" | It reads the project folder, so it sees map-tiles from now on. |
   | An ordered planner at work | "Planning…" | Both lines: the order's, then the planner's |

   An order for several pieces is one row for those that have no Build yet, named by the first: "Quiet hours and 2 more".
4. **What follows:** "New plans and Builds start from map-tiles while you're on it. Your 3 uncommitted files come along."; for one, "Your uncommitted file comes along."; for none, only the first sentence.
5. **Buttons:** "Stay on main" ("Stay here" on no branch), and Switch (primary).

## States

- **Default:** as above.
- **Hover, focus-visible, active:** Button's, the field's and the preview row's own.
- **Disabled:** Commit and switch is `aria-disabled` without a message.
- **Loading:** while the request runs both buttons are `aria-disabled` and the pressed one is `aria-busy`. They keep the focus, and Escape does nothing.
- **Empty:** never opened without a file or a row.
- **Error:** one line above the buttons, `--danger`, `role="alert"`, such as "Nothing was committed: files changed since you opened this. Check them, then press Commit and switch again." The files are the new ones, and the message stays.

## Look

- **Shell:** `.dialog` as it is: `--glass-fill-modal` with `--glass-sheen` over `--ambient-base`, 1 px `--glass-stroke`, `--radius-xl`, `--shadow-modal`, padded `--space-6`, over `--scrim`.
- **Title:** `--type-title`, `--ink`. **Words:** `--type-body`, `--ink`. **What comes along, and what follows:** `--type-body`, `--ink-muted`.
- **Files:** preview rows, `--space-1` apart. The path wraps instead of being cut.
- **Work rows:** padded `--space-2` above and below, with a `--glass-stroke` hairline above each and under the last. The title is `--type-body-strong`, `--ink`; the state `--type-caption`, `--ink-muted`; the line `--type-caption` at weight 400, `--ink-muted`.
- **Field:** `.dialog-input` in `--type-body`, at least `--size-button-large` high: `--glass-fill-strong`, 1 px `--control-stroke`, `--radius-sm`. Its label is `.dialog-field`'s.
- **Buttons:** at the end, `--space-2` apart, `--size-button` high.
- **Reduce transparency:** the shell → `--surface-solid-raised`; the field → `--surface-solid`.

## Tokens (by name)

`--glass-fill-modal`, `--ambient-base`, `--glass-sheen`, `--glass-stroke`, `--glass-fill-strong`, `--shadow-modal`, `--scrim`, `--radius-xl`, `--radius-sm`, `--control-stroke`, `--ink`, `--ink-muted`, `--danger`, `--focus`, `--type-title`, `--type-body`, `--type-body-strong`, `--type-caption`, `--space-1`, `--space-2`, `--space-3`, `--space-4`, `--space-6`, `--size-button`, `--size-button-large`, `--surface-solid`, `--surface-solid-raised` and `--duration-modal`, plus Button's and the preview row's.

## Layout per breakpoint

- One column, the shell's width (520 px at most) at every window size, and never higher than the window.
- The files or the rows scroll between the words above them and the field and buttons below. The page doesn't scroll.
- A work row's title is cut to one line with "…", and its state never is. A long path or branch name breaks.

## Motion

The shell's fade and lift over `--duration-modal`. Under `prefers-reduced-motion` nothing moves.

## Accessibility

- `showModal()`. The work variant is `role="alertdialog"`. Both are named by their title and described by the words under it.
- **Focus on opening:** the message field, else Stay or Close. **On closing:** back to the branch button or the order line's button.
- Enter in the field is Commit and switch, never during text composition. Escape is Cancel, Stay or Close.
- The files and the work are lists. Every target is at least 24 px high.
- Branch names, paths, titles and git's words are untrusted: plain text through React's escaping ([invariant 10](../../engineering/invariants.md)).

## Where this differs from the drawing

- **Planners at work** are listed too (handoff D3), and so is ordered work with no Build yet.
- **The project, branches, files and titles** in the pictures are samples.

## The pull (2026-12-30)

Frozen in the plan "Git pane, piece 4" (`p-b18624a0c75c`), task 2 (2026-12-30), for its task 12. From section 7.2 of the handoff, which uses this dialog with "pull" for "switch". Not drawn on its own.

- **File path:** `src/app/renderer/SwitchDialog.tsx`, opened by `useGitWork` ([GitPanels](GitPanels.md)) as the answer to a pull that was answered at once. After a wait it is the pane's alert.
- **Base component:** reuse SwitchDialog.
- **Design delta (redesign):** the title, the words and the main button → the pull's. The look is unchanged, because the handoff uses the same dialog.
- **Props/types:** `ask` also takes the pull's files. There is no open-work face: a pull leaves the branch where it is.

| Part | Words |
|---|---|
| Title | "Commit before you pull" |
| Files that can be committed | "GitHub has its own version of a file you haven't committed, so pulling would overwrite your changes. Nothing has changed yet." With more than one, "2 files" in place of "a file" |
| git ignores it | "GitHub has its own .env, which git ignores here, so pulling would overwrite yours. Move or rename it first." |
| An agent settings file | "GitHub has its own .claude/settings.json, which Lokkit never commits, so pulling would overwrite yours. Commit or move it with git first." |
| Buttons | Cancel and "Commit and pull" (primary), or only Close |
| Files changed meanwhile | "Nothing was committed: files changed since you opened this. Check them, then press Commit and pull again." |
| After a wait, in the pane | "Nothing was pulled: files on main are in the way." |

- After a commit the words begin with "Committed on main."
- The field, "Your other 2 uncommitted files…", the rows, the states, the look, the tokens, the layout, the motion and the rest of the accessibility are as above. **On closing** the focus goes back to the pane's button.

## Verification viewports

900×600, 1280×800 and 1440×900 (a desktop app, at least 900×600), in light, dark and Reduce transparency.

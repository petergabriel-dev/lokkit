# GitPanels

The two panels that open under the [Git pane](GitPane.md): the uncommitted files with a commit message, and what a push would send or a pull would bring in. Frozen in the plan "Git pane, piece 4" (`p-b18624a0c75c`), task 2 (2026-12-30), for its tasks 11 and 12. From sections 6, 7 and 10 of the approved handoff in [`reference/git/`](../reference/git/README.md) and its pictures [`08`](../reference/git/images/08-commit.png), [`09`](../reference/git/images/09-push.png), [`10`](../reference/git/images/10-pull.png), [`11`](../reference/git/images/11-pull-clash.png), [`12`](../reference/git/images/12-push-refused.png), [`13`](../reference/git/images/13-lfs.png), [`17`](../reference/git/images/17-light-commit.png), [`21`](../reference/git/images/21-small-commit.png), [`24`](../reference/git/images/24-solid-commit.png) and [`25`](../reference/git/images/25-solid-light-pull.png). Two sizes get names, `--size-files` and `--size-sync`. No other token and no new icon.

- **File path:** `src/app/renderer/GitPanels.tsx` (`FilesPanel`, `SyncPanel`, and the hook `useGitWork`, which `App.tsx` calls once), with its words in `labels.ts` and its rules in `src/app/renderer/app.css`. The buttons that open them are in [GitPane](GitPane.md#the-second-rows-buttons-2026-12-30).
- **Base component:** new, on the branch list's native `popover="auto"` float pane. A file is the chat's [preview row](Chat.md) (`ToolPreview`), or the [SwitchDialog](SwitchDialog.md)'s row for a file without changes. The command is `CodePreview`. The field is `.dialog-input`, and the buttons are Button.
- **Design delta (redesign):** new. The float pane, the preview rows, the field and the buttons are unchanged, because the drawing uses them as they are.

Below, *main* is the branch checked out, and *GitHub* is the [remote's word](GitPane.md#the-words-github-and-main): "GitHub", or the remote's own name.

## Both panels

- **Place:** under the Git pane with a `--space-1` gap, their left edge on the pane's, over the chat. Never taller than the room below: the middle scrolls, and the title and the buttons stay in sight.
- **They open only by a press,** on the pane's button or "Show files" on an [order line](OrderLine.md). Nothing opens by itself after a wait.
- **Escape or a click outside** closes the panel and ends nothing. The focus goes back to its button, or to the pane when that is gone.
- **One at a time,** and one git request at a time: while one runs, another press does nothing.
- **Hiding Conversations** hides them with the pane.

## The files panel

`FilesPanel { branch: string; files: GitFilesResult | undefined; remote?: string; ticked: ReadonlySet<string>; message: string; pending?: "commit" | "push"; error?: string; onTick(path: string): void; onMessage(text: string): void; onCommit(push: boolean): void; onRetry(): void }`, with `GitFilesResult` from `policy.ts`.

1. **Title:** "Uncommitted on main".
2. **The files,** by path, at most 200. Then "and 48 more. Commit these first."
3. **Agent settings files,** when some are uncommitted: "Lokkit never commits agent settings files. Commit .claude/settings.json with git." With several: "Commit .claude/settings.json and 2 more with git."
4. **The field,** labelled "Commit message".
5. **Buttons:** "Commit and push", only with a remote, then the primary "Commit 3 files", "Commit 1 file", or "Commit" with none ticked.

### A file's row

- **A checkbox,** then the file: `pencil`, the path, "+1 −1", the chevron and Copy new code. Closed at first; open, its changes. The row's "ok" mark isn't shown: nothing ran.
- **Without changes to show:** `file`, the path, and "Binary", "Empty" or "Too long to show" at the end.
- **Who changed it,** under the row: "Changed by Tide alerts", "Changed by Tide alerts and Launch 2.4", or "Changed by Tide alerts and 2 more". Only when Lokkit knows. Otherwise nothing.
- **Being edited:** "Launch 2.4 is editing this. You can commit it when it's done." in that line's place. The file isn't ticked and can't be.

### Ticks

- Every file that can be ticked is ticked when the panel opens.
- The list is read again while the panel is open when the branch, the commit, the number of files or the conversation that edits changes, and after a commit was refused for changed files.
- A file keeps its tick only while it holds what was shown. A new or a changed one comes unticked.
- The message stays until a commit worked, also when the panel closes.

### States

- **Default:** as above.
- **Hover, focus-visible, active:** Button's, the preview row's and the field's own. The checkbox is the system's, with the 2 px `--focus` ring.
- **Disabled:** both commit buttons are `aria-disabled` without a message or a tick; the checkbox of a file being edited is disabled.
- **Loading:** the title and "Reading the files…" until the first answer. While its request runs the pressed button is `aria-busy`, both are `aria-disabled`, and the checkboxes and the field don't change.
- **Empty:** "Nothing to commit.", with the settings line if it applies. No field and no buttons.
- **Error:** the refusal above the buttons, `--danger`, `role="alert"`; or "Couldn't read the files." with Try again.
- **It has to wait:** the panel closes, and the pane says what waits ([GitPane](GitPane.md#the-second-rows-buttons-2026-12-30)).
- **It worked:** the panel closes. "Committed 3 files" is announced, not drawn: the pane's count shows it.

## The push and pull panel

`SyncPanel { side: "push" | "pull"; branch: string; remote: string; commits: GitCommitsResult | undefined; result?: PushResult | PullResult; committed?: number; pending: boolean; onGo(): void; onCancel(): void; onClose(): void }`, with the types from `policy.ts`.

After "Commit and push" every variant begins with "Committed 3 files on main."

### Push

| Variant | Shows | Buttons |
|---|---|---|
| Commits to push | "Push main to GitHub", the commits | Cancel, "Push 2 commits" |
| A new branch | The same title, "tide-chart isn't on GitHub yet. This puts it there.", its commits if it has some of its own | Cancel, "Push 2 commits", or "Push" with none |
| The project has a pre-push hook of its own | Also "This project has a check that runs before a push. Lokkit doesn't run it." | as above |
| The remote has new commits | The [pull](#pull), in the same panel. Nothing was sent | as there |
| Refused, or it failed | The [refusal](#a-refusal) | Close, Try again |
| Lokkit can't push it | "Lokkit can't push this project", the reason, and the command with Copy | Close |

**Why Lokkit can't push:**

- **Git LFS:** "This project keeps large files in Git LFS. Lokkit can't send those yet, so push from Terminal:"
- **Anything else:** "git is set up to send main somewhere else, or to more than one place. Lokkit doesn't do that, so push from Terminal:"

**The command** is `git push`, or `git push -u origin HEAD` for a new branch. A branch's name is never in it. The remote's name is, only when it is letters, digits, ".", "_" and "-"; otherwise the command is `git push`.

### Pull

| Variant | Shows | Buttons |
|---|---|---|
| Commits to pull | "Pull into main", "New on GitHub", the commits | Cancel, "Pull 3 commits" |
| Both sides have new commits | Also "You also have 2 commits that GitHub doesn't. Lokkit merges the two. If they clash, nothing changes and you see which files." | as above |
| They clash | The same title. In the box: "Pull stopped. Nothing was changed.", then "You and GitHub both changed src/alerts/copy.ts." Under it "The conversation can merge the two versions and show you the result before it commits." ([Ask the conversation](#ask-the-conversation-2026-12-30)) | Close, "Ask the conversation" |
| Refused, or it failed | The [refusal](#a-refusal) | Close, Try again |

- **A clash in several files:** "You and GitHub both changed these files:", then at most 10 and "and 3 more".
- **Files in the way** open the [SwitchDialog](SwitchDialog.md#the-pull-2026-12-30) with the pull's words, and the panel closes.

### The commits

Newest first, at most 20: the short id and the title on one line. Then "and 14 more".

### A refusal

A box: what happened, in one line that says what was sent or changed, then git's words when there are some.

| What happened | Words |
|---|---|
| The remote couldn't be checked | "Lokkit couldn't reach GitHub. Nothing was sent.", or "… Nothing was changed." for a pull |
| The remote refused the push | "GitHub refused the push. Nothing was sent." |
| The push was cut off, and the remote doesn't have the commits | "The push didn't go through. Nothing was sent." |
| The same, and the remote can't be checked | "Lokkit can't tell whether the push arrived. Try again: sending the same commits twice changes nothing." |
| The branch moved since the panel opened | "Nothing was sent: main has moved since you opened this. Check the commits, then press Push again." It stands above the new commits, with Cancel and Push |
| Anything else | The server's own words, which say that nothing was sent or changed |

- **It looks like a sign-in:** "Lokkit uses the GitHub sign-in that git has on this Mac." With another remote: "Lokkit uses the sign-in that git has on this Mac."
- **git's words:** "Git said:", then at most 4 lines in `--font-mono`.

### States

- **Default:** as above.
- **Hover, focus-visible, active:** Button's own, and the command's Copy.
- **Disabled and loading:** while it runs the main button is `aria-disabled` and `aria-busy`, with "Pushing…" or "Pulling…", and Cancel ends it. Once the branch is being moved, a pull goes on. Closing the panel ends nothing: the pane says so, and pressing that opens the panel again.
- **Until the first answer:** the title and "Reading the commits…".
- **Empty:** "Nothing to push." or "Nothing to pull.", with Close.
- **Error:** the refusals above, or "Couldn't read the commits." with Close and Try again.
- **A pull has to wait:** the panel closes, and the pane says what waits.
- **It worked:** the panel closes. "Pushed 2 commits to GitHub", "Pushed tide-chart to GitHub" for a new branch with no commits of its own, or "Pulled 3 commits from GitHub" is announced, not drawn: the pane's counts show it.

## After a wait, or with the panel closed

No panel and no dialog opens. The result is the [pane's alert](GitPane.md#the-second-rows-buttons-2026-12-30): its first line, with Close and one more button.

| Result | Button |
|---|---|
| A commit that was refused for its files or a branch that moved | Show files |
| Any other refused commit | Try again, which opens the panel with the message still there |
| A refused or failed push | Try again, which opens the push panel |
| Something to pull, found by a push | "Nothing was sent: GitHub has new commits." with Try again, which opens the pull |
| A pull with files in the way: "Nothing was pulled: files on main are in the way." | Try again, which pulls again |
| A pull that clashes: "Pull stopped. Nothing was changed. You and GitHub both changed src/alerts/copy.ts.", or "… and 3 more files." | Show, which opens the panel with the clash |
| Any other refused pull | Try again, which pulls again |

## Ask the conversation (2026-12-30)

Frozen in the plan "Git, piece 5" (`p-3456ba0023a7`), task 2 (2026-12-30), for the task that adds it to a pull that clashes. From section 8.2 of the handoff and picture [`11`](../reference/git/images/11-pull-clash.png). It puts a request in the message box. The user sends it.

- **File path:** `src/app/renderer/GitPanels.tsx` (the clash part of `SyncPanel`), the alert in `GitPane.tsx`, words in `labels.ts`, the field in `SessionPanel.tsx` and `Chat.tsx` (`FieldHandle`), wired in `App.tsx`.
- **Base component:** reuse `SyncPanel`, the pane's alert and Button.
- **Design delta (redesign):** the clash's last line "To merge the two versions yourself, run git pull in Terminal." → "The conversation can merge the two versions and show you the result before it commits."; Close alone → Close and "Ask the conversation" (primary). The pane's alert: Close only → "Show" and Close. The rest is unchanged, because piece 4 drew it from `11`.
- **Props/types:** `SyncPanel` gains `onAsk?(text: string): void`, and `asking?: true` while a fix is open; `FieldHandle` gains `append(text: string): void`.

**The request,** by the files that clash:

| Files | Words |
|---|---|
| One | Pull main and merge the two versions of src/alerts/copy.ts. Show me the result before you commit. |
| Two or three | "… of a.ts and b.ts. …", "… of a.ts, b.ts and c.ts. …" |
| More | "… of a.ts, b.ts, c.ts and 4 more files. …" |

**Where it goes:**

- The panel closes, and the message box of the conversation in view holds the request, with the cursor at its end. Nothing is sent.
- A box that already holds text or attachments keeps them, and the request goes after them on a line of its own. Undo takes only the request back.
- With no conversation in view, the box that starts a new one gets it.
- Paths go in as plain text, never as a mention or a command.

**An agent settings file in the clash** (not drawn): Lokkit can't merge it, so the last line is "To merge the two versions yourself, run git pull in Terminal." and there is no button.

**States:** default, hover, focus-visible and active are Button's own. **Disabled** (not drawn) while a fix is open: `aria-disabled`, with "A conversation is merging this already." in place of the last line. **Loading, empty, error:** not applicable, because nothing is asked of the server; the agent answers in the chat.

**Layout per breakpoint:** the two buttons at the panel's end, as in `11`, at every window size. **Motion:** none. **Tokens:** those of `SyncPanel` and Button.

**Accessibility:** the panel's focus on opening goes to "Ask the conversation". After it the focus is in the message box, whose value is announced. Escape still closes the panel and gives the focus back.

## Look

- **Pane:** `--glass-fill-modal` over `--ambient-base`, 1 px `--glass-stroke`, `--shadow-modal`, `--radius-lg`.
- **Title:** `--type-title`, `--ink`, padded `--space-3` and `--space-4`. A long branch name breaks.
- **Files:** `--space-2` apart, padded `--space-4` at the sides; the checkbox is `--size-icon`, `--space-3` before the row and in the middle of its first line. The line under a row is `--type-caption`, `--ink-muted`, and starts under the path.
- **Path:** one line with "…" while the row is closed, whole when it is open.
- **Field and buttons:** under a `--glass-stroke` hairline, padded `--space-3` and `--space-4`. The field is `.dialog-input` in `--type-body`, at least `--size-button-large` high, `--control-stroke`, `--radius-sm`; its label is `.dialog-field`'s.
- **Buttons:** at the end, `--space-2` apart, `--size-button` high. In the push and pull panel Cancel and Close are quiet.
- **Commits:** the id in `--font-mono` at `--type-caption`'s size, `--ink-muted`; the title in `--type-body`, `--ink`, cut to one line. "New on GitHub" and "and 14 more" are `--type-caption`, `--ink-muted`.
- **Explanations** ("You also have…", "This project has a check…", "The conversation can merge…"): `--type-body`, `--ink-muted`. What a variant says first ("This project keeps…", "tide-chart isn't on GitHub yet…"): `--type-body`, `--ink`.
- **A refusal's box:** 1 px `--danger`, `--radius-md`, padded `--space-3` and `--space-4`, no fill. Its first line is `--type-body-strong`, `--danger`; the rest `--type-body`, `--ink`; git's words `--font-mono` at `--type-caption`'s size, `--ink-muted`. Paths, names and git's words break anywhere.
- **Reduce transparency:** the panes → `--surface-solid-raised`; the field → `--surface-solid`.

## Tokens (by name)

`--size-files`, `--size-sync`, `--glass-fill`, `--glass-fill-strong`, `--glass-fill-modal`, `--ambient-base`, `--glass-stroke`, `--shadow-modal`, `--control-stroke`, `--ink`, `--ink-muted`, `--danger`, `--attention`, `--attention-tint`, `--focus`, `--font-mono`, `--radius-lg`, `--radius-md`, `--radius-sm`, `--type-title`, `--type-body`, `--type-body-strong`, `--type-caption`, `--space-1` to `--space-4`, `--size-button`, `--size-button-large`, `--size-icon`, `--size-icon-line`, `--surface-solid`, `--surface-solid-raised`, `--duration-fade`, `--duration-spin` and `--ease-out`, plus Button's and the preview row's.

## Layout per breakpoint

- One column at every window size: the files panel `--size-files` (520 px) wide, the push and pull panel `--size-sync` (400 px).
- At 900×600 with both Usage rows open, the title and the buttons stay in sight, the middle scrolls, and the page doesn't.

## Motion

- The hover fills over `--duration-fade` with `--ease-out`. The panels open at once. The [pane's loader](GitPane.md#the-second-rows-buttons-2026-12-30) turns once per `--duration-spin`. Under `prefers-reduced-motion` nothing moves, and the words carry the meaning.

## Accessibility

- Each panel is a `role="dialog"` named by its title.
- **Focus on opening:** the message field, else the panel's first control; in the push and pull panel the main button, or Close. When the variant changes, the focus stays inside.
- Each checkbox is named "Commit src/alerts/copy.ts" and described by the line under its file. The files and the commits are lists.
- Enter in the field is Commit, never during text composition.
- A refusal and a clash are `role="alert"`. "Pushing…", "Pulling…", the wait, and what worked are `role="status"`.
- Every target is at least 24 px high.
- Paths, names, titles, branch names and git's words are untrusted: plain text through React's escaping ([invariant 10](../../engineering/invariants.md)).

## Where this differs from the drawing

- **`08`** shows a file being edited while other conversations are idle. In the app it appears only while a conversation holds the checkout, and Commit then waits for it.
- **`11`** says "in the same lines" and offers "Ask the conversation". Here it says only which files both sides changed, since a clash can also be a deleted file. The button is [above](#ask-the-conversation-2026-12-30).
- **Not drawn:** the settings line, the pre-push hook's line, what else sends the user to Terminal, and the loading and empty states.
- **The project, branches, files, commits and names** in the pictures are samples.

## Verification viewports

900×600, 1280×800 and 1440×900 (a desktop app, at least 900×600), in light, dark and Reduce transparency.

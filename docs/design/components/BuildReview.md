# BuildReview

A Build's commits, task by task, with Merge and Request changes. It replaces the Build's terminal in the centre column while it's open. Frozen in the M4a plan, task 21 (2026-12-10).

- **File path:** `src/app/renderer/BuildReview.tsx`.
- **Base component:** new.
- **Design delta:** not a redesign; existing tokens.
- **Props/types:** `{ build; review?: ReviewData; loading; error?; busy?: "merge" | "changes"; onBack(); onRefresh(); onMerge(head); onRequestChanges(note) }`.
- **Variants:**
  - In progress: the commits so far, with Merge and Request changes disabled and the reason shown.
  - Ready.
  - Merge refused: the reason and the files.
- **States:**
  - **Default.**
  - **Hover, focus-visible and active:** as `.button`.
  - **Disabled:** as in the variants above.
  - **Loading:** "Loading review…".
  - **Empty:** "No commits yet."
  - **Error:** with `role="alert"`.
- **Content**, in order:
  - A header with the plan title, "<base> ← <branch>", the commit count, and either "Fast-forward" or "<base> has moved: Lokkit will make a merge commit".
  - Warnings for uncommitted files, docs check findings and a failed setup command, with its output tail.
  - One section per commit: the task title, the short commit, the file list with status letters, and the diff as plain monospace text in a scrolling block, marked "truncated" when cut.
  - A Request changes field, multi-line and at most 2,000 characters, with its button.
  - Merge.
  - Back to terminal.
- **Tokens:** `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-mode-build`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-focus`, `--font-ui`, `--font-mono`, `--text-sm`, the spacing tokens and `--size-header`.
- **Layout per breakpoint:** fills the centre column: a 28 px header, then one scrolling region. Diff blocks scroll sideways on their own. The same at every viewport.
- **Motion:** none.
- **Accessibility:**
  - `main` labelled "Review: <plan title>".
  - Each commit is a `section` with a heading.
  - Diff blocks are focusable for keyboard scrolling.
  - Buttons are native.
  - Merge reports its result in an `aria-live` region.
- **Behaviour:** a per-Build "terminal or review" toggle keeps the terminal mounted, so its buffer survives. Merge sends the `head` the review showed. Merge and Request changes only send the request; the confirmation is the main process's dialog.
- **Agent text** (invariant 10): diffs and every agent-written string render only as React text; no raw HTML.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

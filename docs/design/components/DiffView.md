# DiffView

The shared diff view and its Copy: one file of a git diff as a block with line numbers, signs, tints, changed words and "N unchanged lines", and a Copy button for the file's new code. Frozen in the worker window plan (`p-e0c76082914d`), task 2 (2026-12-27), for task 4, from the handoffs in [`reference/worker-window/`](../reference/worker-window/README.md) (§2 "Review", §5) and [`reference/chat-previews/`](../reference/chat-previews/README.md) (§2 "Diff" and "Copy", §4.3), and their `sp-` and `wk-file` rules in `boards/lokkit.css`. Review uses it first ([BuildReview](BuildReview.md#worker-window-the-split-review-2026-12-27)).

**For the chat previews plan:** reuse `Diff.tsx`, `diff.ts`, `copyText` and the `copy` icon as they are. Add only a reader for chat diffs, which feeds the same `DiffFile`, and "Show all N lines". Don't build a second diff view. *Not as built: chat previews merged first with its own `DiffView.tsx` and `copyText` ([Chat](Chat.md#chat-previews-2026-12-27)). Since the merge (2026-12-28) `Diff.tsx` copies through `Preview.tsx`'s `copyText`; the two views stay apart until a later plan joins them.*

## The reader (`src/app/renderer/diff.ts`)

- `readCommitDiff(commit)` turns a `ReviewCommit` (`files`, `diff`, `truncated`) into files, or `raw` with the whole text when the diff can't be paired with `files`. Pure: no DOM, no React, plain strings and numbers, never HTML. Its rules are the handoff's §5; its tests run on real git output.
- A `DiffFile` has `path` and `status` (from `files`, never from the diff text), a label ("New file" for A, "Deleted" for D), parts of lines (`add`, `del`, `ctx`, each with its number, its text and its indent width, a tab counting 2) and the unchanged-line gaps between them, `adds` and `dels`, and `copy`: the unchanged and added lines joined with `\n`, `\r` kept. A file with no hunks has a note ("Binary file", "File mode changed" or "Empty file") in place of lines. A cut file is marked cut and has no `adds` or `dels`; a file the cut left out is marked missing.
- `wordMarks(old, new)` marks the changed middle between the common token prefix and suffix, only when at least 40% of the line's characters are the same.
- `commitStats(read)` gives the number of files, plus `adds` and `dels`, which are undefined when the diff is cut.
- Parse once per commit sha, never on every render.

## The view (`src/app/renderer/Diff.tsx`)

- **File path:** `src/app/renderer/Diff.tsx`, with its rules in `src/app/renderer/app.css` under `.diff-` classes.
- **Base component:** new. It replaces Review's `<pre className="review-diff">`. The chat's rows stay as they are until the chat previews plan.
- **Exports:** `DiffFileView` (one file's block), `RawDiff` (the wrapped fallback block), and `CopyButton`, which copies with `copyText` from `Preview.tsx`.
- **Design delta:**
  - **Container:** one raw `pre` per commit, `--radius-sm`, `--type-code` 13/20, scrolling sideways → one block per file on `--code-ground`, `--radius-md`, `--type-code-line` 12/18. Blocks in a list sit `--space-4` apart.
  - **Head:** none → the path, "New file" or "Deleted", `+n −n` (`+n` in `--build`, `−n` in `--danger`) and Copy, over a 1 px `--glass-stroke` hairline. The path wraps anywhere; the label and counts are `--type-caption` (sans).
  - **Lines:** raw `+`/`-` text → the number (3ch, right-aligned, `--ink-muted`), the sign (1ch, semibold) and the text, in a grid of `3ch 1ch minmax(0, 1fr)` with a `--space-2` gap, padded `--space-3` at the sides.
  - **Tints:** none → an added line on `--diff-add` with its sign in `--build`; a removed line on `--diff-del` with its sign in `--danger`; a changed word a `<mark>` in `--diff-add-word` or `--diff-del-word`, laid over its line's fill, text `inherit`, corners 3 px. The text of added and removed lines is `--ink`.
  - **Unchanged lines:** text in `--ink-muted`.
  - **Hunk headers:** `@@`, `---` and `+++` shown → none; between parts, and before the first, "1 unchanged line" or "N unchanged lines" in `--type-caption`, `--ink-muted`, padded `--space-1` above and below. Nothing after the last part.
  - **Wrap:** `white-space: pre` and a sideways scroll → `pre-wrap`, `overflow-wrap: anywhere`, `tab-size: 2`; a wrapped line continues 2ch in from its own indent (`padding-left` of (indent + 2)ch and a matching negative `text-indent`).
- **Props/types:**
  - `DiffFileView { file: DiffFile; copyName?: string }`; `copyName` defaults to "Copy new code".
  - `RawDiff { text: string }`.
  - `CopyButton { text: string; name: string }`.
- **Variants:**
  - modified;
  - new file ("New file");
  - deleted ("Deleted", no Copy);
  - note only: "Binary file", "File mode changed" or "Empty file", in `--ink-muted`, no Copy;
  - cut: no `+n −n`, and "Diff truncated." under the block;
  - missing: "Diff left out: truncated at the size limit." in place of the lines;
  - raw: the whole text in one wrapped block on `--code-ground`, no numbers, no Copy.
- **States:**
  - **Default:** as above.
  - **Hover:** Copy is the quiet [IconButton](Icon.md).
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on Copy.
  - **Active:** as IconButton.
  - **Copied:** the icon is `check` and the tooltip and name "Copied" for 1.6 s; a visually hidden `role="status"` says "Copied" once.
  - **Copy failed:** the icon stays `copy`, and the tooltip and name say "Couldn't copy" for 1.6 s.
  - **Disabled, loading:** not applicable.
  - **Empty:** the note-only variants.
  - **Error:** the raw variant.
- **Copy** runs only in the page: `copyText` adds a one-time `copy` listener that calls `preventDefault()` and `clipboardData.setData("text/plain", text)`, calls `document.execCommand("copy")`, removes the listener in `finally`, and returns whether the copy worked. `navigator.clipboard` is refused in Lokkit, and `copy:command` takes only fixed names; both stay as they are (chat previews §4.3). It is the only way the page copies text.
- **Long files:** the lines go in blocks of at most 500, each `content-visibility: auto` with `contain-intrinsic-block-size: auto calc(attr(data-rows type(<number>)) * 1lh)`.
- **No `style` attribute:** per-line values come from data attributes read with a typed `attr()`: the indent from `data-in` (`attr(data-in type(<number>), 0)`), a block's rows from `data-rows`. *Fallback, only if the browser check finds typed `attr()` unsupported: `data-in` 0–24 with one rule each, larger indents capped at 24.*
- **Tokens:** `--code-ground`, `--radius-md`, `--type-code-line`, `--type-caption`, `--ink`, `--ink-muted`, `--build`, `--danger`, `--diff-add`, `--diff-add-word`, `--diff-del`, `--diff-del-word`, `--glass-stroke`, `--focus`, `--space-1`, `--space-2`, `--space-3`, `--space-4`, plus IconButton's.
- **Layout per breakpoint:** one layout at every width; no sideways scroll down to a 240 px pane.
- **Motion:** none. The Copy icon changes at once, so `prefers-reduced-motion` has nothing to turn off.
- **Reduce transparency:** `--code-ground` stays, on the modal's `--surface-solid-raised`; Copy as IconButton. Any new selector that uses glass joins the Reduce transparency block.
- **Accessibility:**
  - the path is the block's heading;
  - Copy is an IconButton, whose name is its tooltip;
  - numbers and signs are `user-select: none`, so a selection copies only code;
  - a sign carries the meaning without colour;
  - marks are `<mark>` elements around text.
- **Agent text** (invariant 10): paths and lines are React text only; no raw HTML.
- **Verification viewports:** 900×600 and 1440×900 (the worker window; 375 and 768 px don't apply), in light, dark and Reduce transparency.

## Contrast

`tokens.test.ts` ("worker window: every colour on a diff's added and removed lines…") lays `--code-ground` on the modal (`--glass-fill-modal` over `--ambient-base`), its sheen and `--surface-solid-raised`, then the line's fill, then for a changed word its mark, and keeps the worst ground. Every pair meets 4.5:1:

| Pair | Light | Dark |
|---|---|---|
| `--ink` on `--diff-add` | 15.08 (the modal) | 11.57 (its sheen) |
| `--ink-muted` on `--diff-add` | 6.10 (the modal) | 6.96 (its sheen) |
| `--build` on `--diff-add` | 6.61 (the modal) | 8.42 (its sheen) |
| `--danger` on `--diff-add` | 5.42 (the modal) | 6.70 (its sheen) |
| `--ink` on `--diff-add-word` | 12.78 (the modal) | 8.85 (its sheen) |
| `--ink-muted` on `--diff-add-word` | 5.17 (the modal) | 5.33 (its sheen) |
| `--build` on `--diff-add-word` | 5.60 (the modal) | 6.45 (its sheen) |
| `--danger` on `--diff-add-word` | 4.60 (the modal) | 5.13 (its sheen) |
| `--ink` on `--diff-del` | 15.00 (the modal) | 12.01 (its sheen) |
| `--ink-muted` on `--diff-del` | 6.07 (the modal) | 7.23 (its sheen) |
| `--build` on `--diff-del` | 6.57 (the modal) | 8.75 (its sheen) |
| `--danger` on `--diff-del` | 5.39 (the modal) | 6.96 (its sheen) |
| `--ink` on `--diff-del-word` | 12.66 (the modal) | 9.55 (its sheen) |
| `--ink-muted` on `--diff-del-word` | 5.13 (the modal) | 5.75 (its sheen) |
| `--build` on `--diff-del-word` | 5.55 (the modal) | 6.95 (its sheen) |
| `--danger` on `--diff-del-word` | 4.55 (the modal) | 5.53 (its sheen) |

**The marks' alpha was lowered:** the handoff tints a line 11% and a changed word 26% of `--build` or `--danger`. At 26% over the line's 11%, `--ink-muted`, `--build` and `--danger` fall to 3.53–4.42, so the mark lays the same 11% again over its line's, about 21% in all: the most that keeps every pair at 4.5:1 in both themes. The fills keep the handoff's 11%.

## A conflict's fix (2026-12-29)

Frozen in the Part 2 plan (`p-846681066274`), task 2 (2026-12-29), for Review's update rows ([BuildReview](BuildReview.md#brought-up-to-date-2026-12-29)). The diff is git's `--remerge-diff`: what the Build changed in the files as git's own merge had left them, markers included. Everything not named here stays as above.

- **File path:** `src/app/renderer/diff.ts`. `Diff.tsx` is unchanged.
- **Base component:** reuse the reader and `DiffFileView`.
- **Design delta:** none. The markers `<<<<<<<`, `=======` and `>>>>>>>` are ordinary removed lines, with their sign, number and tint.
- **The reader:** a line that starts with `remerge ` (such as `remerge CONFLICT (content): Merge conflict in a.txt`) is a header line, dropped like `index …`.
- **A section with no matching file** (a conflict the Build left as git had it has a section and no entry in `files`) gives the raw view of the whole diff. Nothing is ever left out.
- **States:** default, hover, focus-visible, active, copied, disabled and loading as above; empty is Review's "Nothing was changed by hand."; error is the raw variant.
- **Layout, motion, accessibility:** unchanged; no motion.
- **Tokens:** those above. No new token.
- **Verification viewports:** as BuildReview's.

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
  - One section per commit: the task title, the short commit, the file list with status letters, and the diff as plain monospace text in a scrolling block, marked "truncated" when cut. *Superseded on 2026-12-27: the commits fold, [below](#lokkit-ui-2026-12-27).*
  - A Request changes field, multi-line and at most 2,000 characters, with its button.
  - Merge.
  - Back to terminal.
- **Tokens:** `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-mode-build`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-focus`, `--font-ui`, `--font-mono`, `--text-sm`, the spacing tokens and `--size-header`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** fills the centre column: a 28 px header, then one scrolling region. Diff blocks scroll sideways on their own. The same at every viewport. *Superseded by M10d (Clear Glass), below.*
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

## A header that isn't cut off, and a rebuilt decisions index

The header shows the title alone, with how the Build will merge on a line that wraps; the action area can't crowd out the commits. Frozen in the M4b plan, task 21 (2026-12-11). Settles roadmap row 51 for the review, and shows row 56's rebuild.

- **File path:** `src/app/renderer/BuildReview.tsx` and `app.css`.
- **Base component:** reuse BuildReview.
- **Design delta:** not a redesign; words and layout only.
- **Props/types:** the review data gains `regenerate: boolean` and `duplicateAdrs: string[]`.
- **Variants:** as above.
- **States:**
  - **Default, hover, focus-visible and active:** as `.button`.
  - **Disabled:** as above.
  - **Loading:** as above.
  - **Empty:** unchanged.
  - **Error:** with `role="alert"`.
- **Content:** the header shows the plan title only. A summary line under it, which wraps, carries "<base> ← <branch>", the commit count and how it will merge, including "Lokkit will rebuild the decisions index" and any duplicate decision numbers.
- **Tokens:** those the component uses now.
- **Layout per breakpoint:** the action area is at most 40% of the column's height and scrolls on its own; the Request changes field is two rows. The same at every viewport. *Superseded by the §28 fixes (L43), below.*
- **Motion:** none.
- **Accessibility:** buttons are native; the merge note is text, not colour; results go through the existing `aria-live` regions.
- **Agent text** (invariant 10): titles render only as React text.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M5 redesign (Signal), frozen in plan B

The review in the Signal direction. Frozen in M5 plan B, task 3 (2026-12-12), for task 9. See the [design README](../README.md#direction-signal).

- **Superseded:** the note field's `--color-border` → `--color-control-border` (M5). *Superseded by M10d (Clear Glass), below.*
- **File path:** `src/app/renderer/BuildReview.tsx` and its rules in `src/app/renderer/app.css`.
- **Base component:** restyle BuildReview.
- **Design delta (redesign, before → Signal):**
  - **Header:** inherits the SessionPanel header ([SessionPanel](SessionPanel.md#m5-redesign-signal-frozen-in-plan-b)): the Build band in `--color-mode-build-tint`. *Superseded by M10d (Clear Glass), below.*
  - **Commit sections:** plain stacked text → a 1 px `--color-border` box with `--radius-1` corners and `--space-inset` padding. *Superseded by M10d (Clear Glass), below.*
  - **Commit title:** `--text-sm` semibold → `--text-md` semibold. *Superseded by M10d (Clear Glass), below.*
  - **Short SHA and meta:** `--text-sm` muted → `--text-xs` muted, `--font-mono` for the SHA. *Superseded by M10d (Clear Glass), below.*
  - **Diff `pre`:** unchanged colours (plain text), `--radius-1` corners, scrolling sideways on its own as now. *Superseded by M10d (Clear Glass), below.*
  - **Action area:** the top border kept, with `--space-inset` padding. *Superseded by M10d (Clear Glass), below.*
- **Props/types:** unchanged.
- **Variants:** a review with commits, with no commits, with warnings (uncommitted, left out, shared ADRs, setup) and with a requested change.
- **States:**
  - **Default:** as above.
  - **Hover and active:** on buttons, as Button.
  - **Focus-visible:** the ring, and the diff `pre` with `tabIndex=0`.
  - **Disabled:** Merge while refused.
  - **Loading:** "Loading review…".
  - **Empty:** "No commits yet.".
  - **Error:** `.review-error` as `role="alert"`.
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-mode-build`, `--color-mode-build-tint`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-focus`, `--font-ui`, `--font-mono`, `--text-xs`, `--text-sm`, `--text-md`, `--space-1` to `--space-3`, `--space-inset`, `--radius-1` and `--size-header`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the centre column at every viewport. The action area takes at most 40% of the column and scrolls on its own (row 54); long lines wrap, and diffs scroll sideways inside themselves. *The action area's height and scroll are superseded by the §28 fixes (L43), below.*
- **Motion:** none.
- **Accessibility:** unchanged: `main` labelled "Review: <title>", the `aria-live` notice, native buttons; agent text and diff lines stay text only (invariant 10).
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M7: back to the conversation

The review now replaces a chat view, not a terminal (M7 plan `m7-chat-view`, task 15, 2026-12-14). The sections above stay as history; where they disagree, this one wins.

- **Design delta:** the "Back to terminal" button → "Back to conversation". Nothing else changes.
- **Behaviour:** the session panel stays mounted under an open review, so its conversation and the Composer's draft survive the toggle.

## M10a: a merge that waits (2026-12-19)

“Merge waits for the checkout” / “<name> is editing the checkout. The merge starts when its turn ends; nothing has changed yet.” / “Cancel merge”.

- **File path:** `src/app/renderer/BuildReview.tsx`, `src/app/renderer/PlansPane.tsx`, `src/app/renderer/App.tsx`, `src/app/renderer/app.css`
- **Base component:** reuse `BuildReview` and the Plans pane's docs setup line; the waiting block reuses the review's existing notice block
- **Design delta (redesign):** the review's action area while a merge waits: "Merging…" on the button → a notice block with a title, one line and a Cancel merge button, the action buttons disabled; the docs line while it waits: "Setting up…" → the same block with Cancel setup; all other states → unchanged
- **Props/types:** `BuildReview` gains `waiting?: { name: string }` and `onCancelMerge(): void`; the docs line gains `waiting?: { name: string }` and `onCancelSetup(): void`
- **Variants:** waiting for a conversation; waiting for another of Lokkit's own actions ("Lokkit is merging another Build. This merge starts when it ends; nothing has changed yet.")
- **States:** default (not waiting: as today); hover, focus-visible and active on the Cancel button as today's small buttons; disabled (Merge and Request changes while waiting); loading (after the wait: "Merging…" as today); empty none; error (a refusal after the wait shows as today's review error)
- **Tokens (by name):** `--color-warning-bg`, `--color-warning-text`, `--color-border`, `--color-control-border`, `--color-text`, `--color-focus`, `--text-sm`, `--space-2`, `--space-3`, `--radius-1` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the block spans the action area's width; the title and line stack, with the button under them; no change per viewport
- **Motion:** none
- **Accessibility:** the block is `role="status"`, so the wait is announced once; Cancel is a button of at least 24 × 24 px and takes focus when the wait starts only if Merge had it
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10b: the review in the WorkerModal (2026-12-19)

Frozen in the M10b plan (`m10b-window`), task 1, for task 10. Matches the board BuildReview. The review is the Build's [WorkerModal](WorkerModal.md) Review tab; it no longer replaces anything in the centre.

- **File path:** `src/app/renderer/BuildReview.tsx`, `src/app/renderer/WorkerModal.tsx`, `src/app/renderer/app.css`
- **Base component:** reuse `BuildReview`
- **Design delta (redesign):** container: the centre column's `main.panel.review` → a `section` inside the modal's tab panel; "Back to conversation" → removed (the modal's Close and Esc); intro line → "Task by task, oldest first. Merging takes the reviewed commits into main."; commits, warnings, Request changes, Merge, Refresh, the M10a waiting block → unchanged
- **Props/types:** `onBack` goes; everything else unchanged
- **Variants:** ready (Merge enabled); not ready (Merge disabled, with its reason); waiting for the checkout (M10a); merged or discarded (read-only: no actions, the final state in words)
- **States:** as today
- **Tokens (by name):** as today
- **Layout per breakpoint:** the modal's width; the commits list scrolls inside the tab panel; the actions stay at its foot *Superseded by the §28 fixes (L43), below.*
- **Motion:** none
- **Accessibility:** as today; Merge's confirmation is the native sheet, the only dialog above the modal
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10c: merge refused with the open offers (2026-12-20)

Frozen in the M10c plan (`m10c-commits`), task 1, for task 8. Matches the board MergeRefused. When the merge is refused for uncommitted changes in the checkout (the refusal carries `uncommitted: true`), the review lists every open commit offer, so the user can commit them without leaving the review. Other refusals stay as today.

- **File path:** `src/app/renderer/BuildReview.tsx`, `src/app/renderer/Offer.tsx` (`OfferRow`), `src/app/renderer/WorkerModal.tsx`, `src/app/renderer/app.css`
- **Base component:** reuse `BuildReview`'s refusal block; `OfferRow` is new, sharing `CommitOfferCard`'s states ([Chat](Chat.md), "M10c: CommitOfferCard")
- **Design delta (redesign):** the uncommitted refusal: one muted line and a file list → a block with a 1 px `--color-danger-text` border and `--radius-2` corners: the title "Merge refused. Nothing was changed." in `--color-danger-text` semibold, the line "The checkout has changes that aren't committed. Commit them here or in each conversation, or with git, then merge again.", then the offer rows; every other refusal → unchanged *Superseded by M10d (Clear Glass), below.*
- **Offer rows:** one `OfferRow` per open offer (offered or declined, with files left), newest first: the conversation's name (semibold), its files (monospace, comma-separated), the quoted message ("“<message>”", first line), and Commit on the right. Commit commits the stored message; editing stays on the card. A row shows the card's waiting, committing, committed ("Committed <sha7> · on <branch>"), empty and error states inline. Committing here or on the card updates both, from the pushed state.
- **Files in no offer:** when a refused file is in no open offer: "Not in any offer, so commit them with git:" and the list (monospace).
- **All committed:** when no open offer is left and every refused file went in with an offer: "Everything is committed now. Merge again when you're ready." in place of the rows.
- **Props/types:** `BuildReview` gains `offers: OfferView[]` (the project's open and just-committed offers), `offerWaits?: Record<string, { line: string }>`, `offerBusy?: string`, `offerErrors?: Record<string, string>`, `onCommitOffer(id: string, message: string): void` and `onCancelOfferWait(id: string): void`; `MergeState`'s refusal gains `uncommitted?: true`
- **Variants:** refused with offers; refused with only files in no offer; refused with both; everything committed
- **States:** default; hover, focus-visible and active on each Commit as `.button`; disabled (a row's Commit while it waits or commits); loading ("Committing…"); empty (no offers: only the files line); error (the row's reason in `--color-danger-text`, `role="alert"`) *Superseded by M10d (Clear Glass), below.*
- **Tokens (by name):** `--color-danger-text`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-warning-bg`, `--color-warning-text`, `--radius-2`, `--space-2`, `--space-3`, `--text-sm`, `--text-xs`, `--font-mono` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the block spans the review's width; each row's name, files and message stack on the left with Commit on the right; below a 550 px panel, Commit moves under the text
- **Motion:** none
- **Accessibility:** the block is `role="alert"` when it first shows; each row is `role="group"` labelled "<conversation>: <n> files"; each Commit is a native button of at least 24 × 24 px with the focus ring
- **Agent text** (invariant 10): conversation names, files and messages are plain React text
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10d: Clear Glass (2026-12-20)

The review in Clear Glass, inside the WorkerModal's Review tab. Frozen in the M10d plan (`m10d-clear-glass`), task 2 (2026-12-20). Look only: copy, labels, behaviour, keyboard, layout logic and structure are unchanged. A line above marked *Superseded by M10d (Clear Glass), below.* is superseded for its look only; its words and behaviour stand. See the [design README](../README.md#direction-clear-glass).

- **File path:** the review rules in `src/app/renderer/app.css`; `src/app/renderer/BuildReview.tsx` and `src/app/renderer/Offer.tsx` only if a class is needed.
- **Base component:** restyle BuildReview: the intro and summary lines, the commit boxes, the diff, the Request changes field, the action area, the merge-refused block with its OfferRows, and the M10a checkout wait.
- **Design delta (Signal → Clear Glass):**
  - **Header:** the SessionPanel's Build band (`--color-mode-build-tint`) → none of its own: since M10b the review sits under the [WorkerModal](WorkerModal.md#m10d-clear-glass-2026-12-20)'s header.
  - **Commit boxes:** 1 px `--color-border`, `--radius-1`, `--space-inset` padding → inset glass: 1 px `--glass-stroke`, `--radius-lg`, no fill, no sheen, `--space-3` `--space-4` padding.
  - **Commit title:** `--text-md` semibold → `--type-body-strong`.
  - **Short SHA, files and counts:** `--text-xs` muted and `--font-mono` → `--font-mono`, `--ink-muted`.
  - **Meta and the summary line:** `--text-xs` muted → `--type-caption`, `--ink-muted`.
  - **Diff `pre`:** plain, `--radius-1` → `--code-ground`, `--radius-sm`, `--type-code`; it still scrolls sideways on its own.
  - **Request changes field:** `--color-control-border` → the strong field: `--glass-fill-strong`, 1 px `--control-stroke`, `--radius-sm`, at least 36 px high.
  - **Buttons:** Merge the primary Button; Request changes and Refresh Buttons.
  - **Action area:** a `--color-border` top border → a 1 px `--glass-stroke` hairline; padding unchanged.
  - **Merge refused** (M10c): a 1 px `--color-danger-text` box with `--radius-2` → the Alert: 1 px `--danger` border, transparent, `--radius-md`, `--space-3` `--space-4` padding; the title `--type-body-strong` in `--danger`; the line `--ink`. Offer rows split by `--glass-stroke` hairlines: the name `--type-body-strong`, the files `--font-mono` caption in `--ink-muted`, the message `--ink`, Commit a Button. "Not in any offer…" and its list: `--font-mono` caption in `--ink-muted`.
  - **Checkout wait** (M10a): the warning block in `--color-warning-bg` and `--color-warning-text` → the Alert in `--attention`: 1 px `--attention` border on `--attention-tint`, the title in `--attention`; Cancel merge a Button.
  - **Errors:** `--color-danger-text` → `--danger`.
- **Tokens:** `--glass-fill-strong`, `--glass-stroke`, `--code-ground`, `--control-stroke`, `--ink`, `--ink-muted`, `--danger`, `--attention`, `--attention-tint`, `--focus`, `--surface-solid`, `--type-body`, `--type-body-strong`, `--type-caption`, `--type-code`, `--font-mono`, `--radius-sm`, `--radius-md`, `--radius-lg`, `--space-3` and `--space-4`, plus Button's.
- **States:**
  - **Default:** as above.
  - **Hover and active:** on buttons, as Button.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on buttons, the field and the diff `pre` (`tabIndex=0`).
  - **Disabled:** Merge while refused, not ready or waiting; a row's Commit while it waits or commits; as Button.
  - **Loading:** "Loading review…", "Merging…" and "Committing…".
  - **Empty:** "No commits yet." in `--ink-muted`.
  - **Error:** `.review-error` and a row's reason in `--danger`, `role="alert"`.
- **Reduce transparency:** the commit boxes and the Alerts stay as they are (inset and transparent; the attention Alert keeps `--attention-tint`); the field → `--surface-solid`; buttons as Button; the primary Merge stays `--action`; the modal around it is `--surface-solid-raised`.
- **Boards:** BuildReview and MergeRefused, each with its `Light-*` twin.
- **Warnings** (uncommitted files, docs check findings, shared ADRs, a failed setup command): Decided in the build (2026-12-21), from the Clear Glass rule that `--attention` marks what needs the user: Signal's warning colours map one to one, `--color-warning-text` → `--attention` and `--color-warning-bg` → `--attention-tint`, drawn as the attention Alert (`--attention` border on `--attention-tint`, `--radius-md`). Their words stay.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

## §28 fixes (2026-12-22)

Frozen in the §28 plan (`lokkit-live-26`), task 1 (2026-12-22). Each line names its finding in the [live-session checklist](../../checklists/live-sessions.md), section 28. Everything not named here stays as above. No new token, no motion.

- **Each file once (L25):** the refusal lists a file in one place only. A file in two conversations' offers shows in the one whose contents match the checkout now, else in the newest; the other row leaves it out, and a row left with no file isn't shown. A file in no row is under "Not in any offer, so commit them with git:".
- **No dead Commit (L25):** an offer whose files are all committed or clean shows its settled state without a button.
- **Changed files (L25):** a row whose files changed after the offer says "Changed after this offer: <files>." in `--ink-muted`, and its Commit behaves as the card's ([Chat](Chat.md#28-fixes-2026-12-22), "CommitOfferCard"): the first press commits nothing and asks for a fresh look.
- **States:** pending, changed, waiting, committing, declined (still listed, with Commit), committed, empty, refused.
- **Focus after Commit (L37, added 2026-12-23):** when a Commit settles its offer and its button goes, the focus moves to what says how it ended: the offer's row, or "Everything is committed now. Merge again when you're ready." after the last. It never moves to another offer's Commit, and it stays where it is if the user has moved it. The 2 px `--focus` ring, offset 2 px.
- **Reload when all is committed (L40, added 2026-12-23):** when the last open offer settles and no refused file is left, the review reloads by itself, once, as Refresh does. If it allows the merge now, the refusal goes and Merge is enabled; the focus the refusal held goes to Merge. Nothing merges without the press and the native confirmation. If it's refused again, the block lists what is left, and the focus goes to Refresh. Files in no offer still need Refresh after the commit with git.
- **Refresh keeps the focus (L42, added 2026-12-23):** a Refresh the user presses leaves the focus on Refresh, whether the reload allows the merge, refuses it or fails. While the review loads or a request runs, the button looks disabled, says so with `aria-disabled`, keeps the focus and does nothing. A second press never reaches Merge. The reload Lokkit makes by itself still follows L40.
- **One scroll (L43, added 2026-12-23):** the Review tab scrolls as a whole. The actions follow the commits at their full height, with no cap and no scroll of their own, so the refusal's box shows in full and nothing empty sits under the buttons. In a long review, Merge is reached by scrolling to the end.
- **A settled row's name (L45, added 2026-12-23):** a row's accessible name is "<conversation>: <n> files". Once its offer is committed, or has nothing left to commit, the outcome follows, in the words the transcript announces: "login: 1 file. Committed 1234567 on main." The visible text is unchanged.
- **Focus ring (L32):** the tab panel's scroll edges leave room for the whole 2 px ring and its 2 px offset, on Refresh and on every other control there.

## Lokkit UI (2026-12-27)

Frozen in the Lokkit UI plan (`p-2e712184b8fb`), task 3 (2026-12-27), from the handoff in [`reference/lokkit-ui/`](../reference/lokkit-ui/README.md). Everything not named here stays as above.

- **The commits fold.** A commit's title is a button with its short commit and "Show" or "Hide" at the right, in `--type-caption`, `--ink-muted`; under it, when open, its files and diff. One is open at a time (D3).
- **At first** the first commit is open. When the merge is refused, all start folded, so the refusal is in view.
- **Merge doesn't wait** for every commit to be opened, as before (D4). Its confirmation doesn't change.
- **States:** the title's hover and active as its row; focus-visible the 2 px `--focus` ring, offset 2 px; loading, empty and error unchanged.
- **Accessibility:** the title is a native button in the commit's heading, with `aria-expanded`; "Show" and "Hide" are `aria-hidden`. At least `--size-control` high.
- **The dialog behind it is solid:** see [WorkerModal](WorkerModal.md#lokkit-ui-2026-12-27).
- **Motion:** none.
- **Verification viewports:** as above.

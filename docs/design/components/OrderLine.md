# OrderLine

One line that says what the user ordered a conversation to do with a plan or a Build: build it, merge it, or both. No order, no line. Frozen in the Orders plan (`p-5f7496e2275b`), task 2 (2026-12-27), for tasks 12, 13 and 16. From the handoff's section 6.1 ([`reference/orders/`](../reference/orders/README.md), pictures `01`–`21`), approved as drawn on 2026-12-27. Adds one token, `--order-fill`.

The snapshot's `boards/lokkit.css` (`.od`, `.wk-order`) is visual input only. Every value below is a token; no raw value from the boards reaches code.

## Where

- **[WorkerModal](WorkerModal.md#orders-2026-12-27):** between the header (with `.worker-error` first) and the tabs, so it shows on every tab. A refusal and an order can show together, the refusal first. The window shows the user's message beside the words.
- **[WorkRow](Chat.md#orders-2026-12-27):** the last line inside the planner's, the Build's or the Build request's card. The Reply box opens under it. The row leaves the message out, because it is right above it.
- **Not in Plans and notes** ([PlansPane](PlansPane.md#orders-2026-12-27)).
- **Matching:** an order belongs to a planner by `planner`, to a Build request or a plan window by `plan`, and to a Build by `buildId`.

## Phases

Main says which phase it is (`OrderView.phase`); the window never works one out.

| Phase | Icon | Words | Beside them | Buttons |
|---|---|---|---|---|
| `open`, planner, build only | `git-merge` | Builds when the plan is saved | “‹said›” (window only) | Cancel order |
| `open`, planner, build and merge | `git-merge` | Builds when the plan is saved, then merges when it's done | “‹said›” (window only) | Cancel order |
| `open`, Build | `git-merge` | Merges when it's done | “‹said›” (window only) | Cancel order |
| `next` (D11) | `git-merge` | ‹conversation› checks it next | “‹said›” (window only) | Cancel order |
| `checks`, Build | `loader-circle`, turning | ‹conversation› is checking it before it merges | “‹said›” (window only) | Cancel order |
| `checks`, plan (D12) | `loader-circle`, turning | ‹conversation› is checking the plan before it builds | “‹said›” (window only) | Cancel order |
| `behind`, Build (2026-12-29) | `clock` | Waits to merge into ‹branch› | After ‹title› | Cancel order |
| `line`, Build (2026-12-29) | `clock` | Next to merge into ‹branch› | After ‹title› | Cancel order |
| `update`, Build (2026-12-29) | `loader-circle`, turning | Bringing it up to date | With ‹branch› | Cancel order |
| `conflict`, Build (2026-12-29) | `loader-circle`, turning | Fixing a conflict before it merges | With ‹title›, in ‹file›. Then ‹conversation› checks it. | Cancel order |
| `tests`, Build (2026-12-28) | `loader-circle`, turning | Lokkit is running the tests before it merges | “‹said›” (window only) | Cancel order |
| `open`, Build at work, the folder on another branch (2026-12-30) | `git-merge` | Merges when it's done and you're back on ‹branch› | “‹said›” (window only) | Cancel order |
| `away`, Build or plan (2026-12-30) | `clock` | Waits until you're back on ‹branch› | “‹said›” (window only) | Switch to ‹branch›, Cancel order |
| `dirty`, Build (2026-12-30) | `clock` | Waits until the files on ‹branch› are committed | “‹said›” (window only) | Show files, Cancel order |
| `waits`, Build | `clock` | Waits until you open ‹conversation› | It checks the Build there, then merges it. | Open conversation, Cancel order |
| `waits`, plan | `clock` | Waits until you open ‹conversation› | It checks the plan there, then builds it. | Open conversation, Cancel order |
| `stopped` | `circle-alert` | Order stopped | ‹reason› Nothing was merged. | none: it's over (D1) |

- **Tests** (2026-12-28, the Settings plan, step 3; not drawn): only in a project with a test command, and only for a merge ordered ahead, after the conversation has checked the Build. Cancel order ends the command. It doesn't need the user. When the tests don't pass the order stops with one of "The test command failed (exit ‹code›)", "The test command took longer than 10 minutes" or "Lokkit couldn't run the test command", and the conversation gets a row with the end of the output ([Chat](Chat.md#settings-and-connections-2026-12-28)).
- **The line** (2026-12-29, [below](#the-merge-line-2026-12-29)): `line`, `behind`, `update` and `conflict`, only for a merge ordered ahead.
- **Stopped:** for an order to build only, "Nothing was built." in place of "Nothing was merged." A reason that lacks a full stop gets one.
- `waits`, `stopped`, `line`, `behind`, `update` and `conflict` show their own text beside the words in both places; the other phases show “‹said›” there in the window, and nothing on a row.
- **Waits (D10)**, **away**, **dirty** and **stopped** count as needing the user; the other phases don't ([Chat](Chat.md#orders-2026-12-27)).
- **`away`, `dirty` and the longer `open`** (2026-12-30, [below](#a-single-order-waits-for-its-branch-2026-12-30)): a single order only.

## Look

- **The line:** one flex row, `gap: var(--space-2)`, at least `--size-button-large` (36 px) high, `align-items: center`, padded `0 var(--space-1) 0 var(--space-3)`, a 1 px `--glass-stroke` border, `--radius-md`, `--order-fill` behind (light `--steel-950-a04`, dark `--white-a06`).
- **Icon:** [Icon](Icon.md) at `line` size (`--size-icon-line`, 14 px), `--ink-muted`.
- **Words:** `--type-body-strong`, `--ink`. They wrap anywhere and are never cut.
- **Beside them:** `--type-body`. They fill the rest of the row. For `open`, `next`, `checks`, `tests`, `line`, `behind`, `update` and `conflict`: `--ink-muted`, one line, cut with "…". For `waits`, `stopped`, `away` and `dirty`: `--ink`, wrapping, so a reason is never cut.
- **Text padding:** the words and the text beside them are padded `var(--space-1)` top and bottom, so wrapped text keeps clear of the border while a one-line row stays 36 px.
- **Buttons:** at the end (`margin-left: auto`), `gap: var(--space-1)`, the quiet text button (`button button-quiet`, `--size-button` high) with visible words. Never icons alone.
- **Waits, stopped, away and dirty:** the border, the icon and the words are `--attention`, with `--attention-tint` behind in place of `--order-fill`.
- **At 900 × 600:** the same row; the text beside the words is cut first, then the words wrap.
- **On a row:** the line spans the card's inner width.
- **Reduce transparency:** the line joins `app.css`'s block: `--surface-solid` behind; for `waits`, `stopped`, `away` and `dirty`, `--attention-tint` laid over `--surface-solid`.

## Behaviour

- **Cancel order** acts at once, with no confirmation: it takes nothing away, the order can be given again, and the Build or the planner keeps working. It calls `window.lokkit.cancelOrder(id)`, the window request `order:cancel { id }` for the window's own project. No tool reaches it. It is never called just "Cancel", which next to a Build reads as canceling the Build.
- **Open conversation** closes the worker window, selects that conversation, and resumes it if it isn't live. Lokkit then wakes it.
- **Focus:** after a button removes the line, focus goes to the selected tab (window) or the row's Open button (row). It never falls to the page.

## States

- **Default:** as its phase.
- **Hover, focus-visible, active:** the buttons as the quiet Button, with the 2 px `--focus` ring offset 2 px. The line itself takes no focus.
- **Disabled:** Cancel order is `aria-disabled="true"` while its request is pending, so it keeps focus; a second press does nothing.
- **Loading:** the turning `loader-circle` in `checks`, `tests`, `update` and `conflict`.
- **Empty:** no order renders nothing.
- **Error:** a refused Cancel shows its one-line refusal under the line, `--type-body` in `--danger`, plain text, `role="alert"`, `margin-top: var(--space-1)`. The line and Cancel order stay.

## Motion

- `loader-circle` turns once per `--duration-spin`, linear, infinite, in `checks`, `tests`, `update` and `conflict` only: a new `@keyframes` in `app.css`, the same as `strip.css`'s `tab-spin`.
- `prefers-reduced-motion: reduce` sets `animation: none`; the rule joins `app.css`'s reduced-motion block.
- No other motion: the line appears, changes and goes without a transition.

## Accessibility

- The line is `role="status"`, so a change is read out once.
- The whole message is in the line's `title` and in an `aria-describedby` text, "From your message: “‹said›”", in both places (on a row too, where it isn't shown).
- Native buttons with visible labels "Cancel order" and "Open conversation"; the tab order is the buttons in reading order.
- The icon is `aria-hidden`. Every phase is in words, never colour alone.
- `said`, `reason` and conversation names are plain React text on one line: never markup, never a link (invariant 10).
- AA contrast in both themes, composited over the worker window and over a card on a column: `--ink`, `--ink-muted` and `--attention` on `--order-fill`, and `--ink`, `--ink-muted` (its buttons) and `--attention` on `--attention-tint` (`tokens.test.ts`, "the order line…").

## Frontend Component Spec (task 13)

- **File path:** `src/app/renderer/OrderLine.tsx` (new), placed by `WorkerModal.tsx` (after `.worker-error`) and `Work.tsx` (`WorkRow`: after `TaskBar`, after `.work-preview`, after `ApproveBuild`); styles in `src/app/renderer/app.css`; wiring in `App.tsx`.
- **Base component:** new. Buttons reuse `button button-quiet`; icons reuse `Icon` with `size="line"`.
- **Design delta (redesign):** OrderLine: nothing → the drawn line. WorkerModal: header → error → tabs becomes header → error → order line → tabs. WorkRow: the card's last line (TaskBar, preview or ApproveBuild) is followed by the order line, and ReplyBox moves under it. Everything else unchanged.
- **Props/types:** `order: OrderView`; `withSaid: boolean` (true in the window); `onCancel(id): Promise<string | undefined>` (a refusal or nothing); `onOpen(conversationId): void`; `focusAfter(): void`.
- **Variants:** the rows of the phase table.
- **States:** as above.
- **Tokens (by name):** `--order-fill`, `--glass-stroke`, `--radius-md`, `--attention`, `--attention-tint`, `--ink`, `--ink-muted`, `--danger`, `--focus`, `--space-1`, `--space-2`, `--space-3`, `--space-6`, `--size-button-large`, `--size-button`, `--size-icon-line`, `--type-body`, `--type-body-strong`, `--duration-spin`, `--surface-solid`.
- **Layout per breakpoint:** as Look; the window is desktop only.
- **Motion:** as Motion.
- **Accessibility:** as Accessibility.
- **No `style` attribute.** Colours, spacing, radius, type and motion come only from tokens.
- **Verification viewports:** 900 × 600 and 1440 × 900 (a desktop-only window, drawn at these sizes), dark and light, Reduce transparency and Reduce motion.

## The merge line (2026-12-29)

Frozen in the Part 2 plan (`p-846681066274`), task 2 (2026-12-29), from the handoff's section 7.3 ([`reference/several-builds/images/08-window-fixing.png`](../reference/several-builds/images/08-window-fixing.png) and [`09-window-next.png`](../reference/several-builds/images/09-window-next.png)). The pictures' feature branch and `git merge` row are samples from later parts. Everything not named here stays as above.

Builds ordered ahead merge one at a time, each brought up to date first. The order line says where a Build is in that line.

- **File path:** `src/app/renderer/OrderLine.tsx`; the state words in `labels.ts` (`buildWords`), used by `work.ts`; `app.css` only where the loader's rule lists phases.
- **Base component:** reuse OrderLine.
- **Design delta:** icon, words and the text beside them → the four new rows; a Build's state words "Done" and "Building" → the words below. Size, colour, spacing, border, radius and type unchanged.
- **Props/types:** `OrderView` gains the phases `line`, `behind`, `update` and `conflict`, and with them `branch` (the branch it merges into), `after` (a title), `files` (the conflicting paths) and `with` (the titles of the Builds on the other side). The component's props stay.

### Words

- **`line`:** first behind the one that merges now. **`behind`:** further back. "After" names the order just before it in the line.
- **`update`:** Lokkit itself is at work: the merge, the generated docs, the commit, the setup command.
- **`conflict`:** the Build fixes a conflict. It stays while the Build makes a correction the conversation asked for.
- **Beside `conflict`,** by what is known:

  | Case | Beside the words |
  |---|---|
  | One Build, one file | With ‹title›, in ‹file›. Then ‹conversation› checks it. |
  | Two or more files | With ‹title›, in ‹file› and N more. Then ‹conversation› checks it. |
  | Several Builds on the other side | With ‹title› and N more, in ‹file›. Then ‹conversation› checks it. |
  | No Build known | In ‹file›. Then ‹conversation› checks it. |
  | No file known (a correction) | Then ‹conversation› checks it. |

- **The state words** beside a Build's title, in the window and on a row (`buildWords`): `line` "Next to merge"; `behind` "Waits to merge"; `conflict` "Fixing a conflict" while the Build runs; `update` stays "Done". A paused Build stays "Paused", and one that asks stays "Needs you".
- **None of the four needs the user:** no `--attention`, no count, no announcement in the chat's status region. A row in one of them ranks with a Build that is building.
- **The project's tab** shows work under way in `update`, as in `tests`. In `conflict` the running Build already does.

### States

- **Default:** as its phase.
- **Hover, focus-visible, active:** Cancel order as the quiet Button; the line itself takes no focus.
- **Disabled:** Cancel order is `aria-disabled="true"` while its request is pending.
- **Loading:** the turning loader in `update` and `conflict`.
- **Empty:** not applicable: no order, no line.
- **Error:** a refused Cancel under the line, as above.

### Layout, motion, accessibility

- **Layout per breakpoint:** one row; at 900 × 600 the text beside the words is cut first with "…", then the words wrap. On a row the line spans the card's inner width. A title of 100 characters or a path of 200 never widens it.
- **Motion:** the existing loader at `--duration-spin`; `prefers-reduced-motion: reduce` sets `animation: none`. `line` and `behind` don't move.
- **Accessibility:** `role="status"`, read once for each change; the user's message stays in the `title` and the description; the icon is `aria-hidden`; every phase is in words; Cancel order works by keyboard, with the focus rule above.
- **Agent text** (invariant 10): titles, paths, branch and conversation names are plain React text on one line.
- **Contrast:** the pairs of the order line's tests in `tokens.test.ts` cover the four phases: `--ink` and `--ink-muted` on `--order-fill`.
- **Tokens (by name):** `--order-fill`, `--glass-stroke`, `--radius-md`, `--ink`, `--ink-muted`, `--danger`, `--focus`, `--space-1`, `--space-2`, `--space-3`, `--size-button-large`, `--size-icon-line`, `--type-body`, `--type-body-strong`, `--duration-spin`, `--surface-solid`. No new token.
- **Verification viewports:** 900 × 600 and 1440 × 900 (a desktop-only window), light, dark, Reduce transparency and Reduce motion.

## A piece of a larger order (2026-12-29)

Frozen in the Part 3 plan (`p-5544a65368e4`), task 2 (2026-12-29), from the handoff's section 7.3. For the task "Send each group's state to the window". A *piece* is one feature of an order for several ([GroupCard](GroupCard.md)); its order line shows in its own window only, since its row isn't in the transcript. A single order doesn't change.

- **File path:** `src/app/renderer/OrderLine.tsx`.
- **Base component:** reuse OrderLine.
- **Design delta:** words and Cancel order for a piece as here; every other phase and all visual properties unchanged.
- **Props/types:** `OrderView` gains `group?: string` and the phases `held` and `place`, and a piece's always has `branch`.
- **No Cancel order on a piece's line:** it would end the whole order, so it is on the card. `waits` keeps Open conversation.

| Phase of a piece | Icon | Words | Beside them |
|---|---|---|---|
| `open`, planner, build only | `git-merge` | Builds when the plan is saved | “‹said›” |
| `open`, planner, build and merge | `git-merge` | Builds when the plan is saved, then merges into ‹branch› | “‹said›” |
| `open`, Build | `git-merge` | Merges into ‹branch› when it's done | “‹said›” |
| `place` | `clock` | Builds when another is done | “‹said›” |
| `held`, before a Build | `circle-alert` | Can't build until you decide | ‹the question or the reason› |
| `held`, with a Build | `circle-alert` | Can't merge until you decide | ‹the question or the reason› |

- `held` has the `waits` look: `--attention` border, icon and words on `--attention-tint`, and the text beside it in `--ink`, wrapping. It has no buttons: the answer is given on the card.
- Every other phase (`next`, `checks`, `line`, `behind`, `update`, `conflict`, `tests`, `waits`) reads as for a single order.
- **States:** default as its phase; hover, focus-visible and active on "Open conversation" as today; disabled none, since there is no Cancel order; loading the turning icon as today; empty no order, no line; error `held` in words.
- **Tokens:** `--order-fill`, `--attention`, `--attention-tint`, `--ink`, `--ink-muted`, `--type-body`, `--type-body-strong`, `--size-button-large`. No new token.
- **Layout per breakpoint:** unchanged at every size; the text beside the words is cut first.
- **Motion:** `--duration-spin` for the existing loader, none under `prefers-reduced-motion`.
- **Accessibility:** `role="status"` as today, the state in words. Question and reason are plain React text (invariant 10).
- **Verification viewports:** 900 × 600 and 1440 × 900.

## A piece of a large feature (2026-12-30)

Frozen in the Part 4 plan (`p-68f5f6ae6495`), task 2 (2026-12-30). For the task "Show a large feature on the group card and in a piece's window".

- **File path:** `src/app/renderer/OrderLine.tsx`. **Base component:** reuse OrderLine.
- **Design delta (redesign):** the base branch → the feature's branch, wherever a piece's line names ‹branch›; every visual property unchanged. Main sends that branch in `OrderView.branch`; the component's props stay.
- **No line for the whole feature:** its last steps are on the [GroupCard](GroupCard.md#one-large-feature-2026-12-30) only.
- **A merged piece that fixes something** has the phases of any piece: `conflict` while its Build fixes ("Fixing a conflict before it merges"), then `line`, `behind`, `checks` and `tests`.
- **A piece that waits for another** has no planner and no window, so it has no line.
- **States:** default, hover, focus-visible, active, loading, empty and error as for a piece of a larger order; disabled none.
- **Tokens, layout, motion, accessibility:** unchanged. A branch has at most 40 characters and wraps with the words.
- **Verification viewports:** 900 × 600 and 1440 × 900.

## A single order waits for its branch (2026-12-30)

Frozen in the plan "Git pane, piece 2" (`p-4000c2c089f0`), task 2 (2026-12-30), from section 4 of the Git handoff ([`05`](../reference/git/images/05-orders-wait.png), [`19`](../reference/git/images/19-light-orders-wait.png), [`23`](../reference/git/images/23-small-orders-wait.png) and [`26`](../reference/git/images/26-back-with-files.png)). For the task "Show on the order line what the order waits for". The pictures' Git pane, their "You switched to …" notices and the buttons "Switch to ‹branch›" and "Show files" are from other pieces: [piece 3](#switch-to-branch-2026-12-30) adds "Switch to ‹branch›", and [piece 4](#show-files-2026-12-30) "Show files", each before Cancel order. Everything not named here stays as above.

- **File path:** `src/app/renderer/OrderLine.tsx` (`orderWords`), with `labels.ts` (`buildWords`) and `work.ts` (`orderCovers`, `orderAsks`, `workAnnouncement`).
- **Base component:** reuse OrderLine. No new CSS rule, token or icon.
- **Design delta:** words → the three phrases of the phase table; icon → `clock` for `away` and `dirty`, `git-merge` for `open`; border, icon and words → `--attention` with `--attention-tint` behind for `away` and `dirty`, plain for `open`; the row's state word "Done" → "Waiting for you" for `away` and `dirty`. Type, spacing, radius, height and place unchanged.
- **Props/types:** `OrderView.phase` gains `away` and `dirty`. `OrderView.branch` goes with both, and with `open` for a single order whose Build is at work while the folder is on another branch. The component's props stay.
- **Variants:** on a row (no text beside the words) and in the worker window (“‹said›” beside them).

### When each applies

- **`away`:** the project folder is on another branch than the order's, and the plan is saved or the Build is finished. ‹branch› is the order's own.
- **`dirty`:** the folder is on the order's branch, the Build is finished, and tracked files there have uncommitted changes. They hold up a merge only, never the start of a Build.
- **`open` with a branch:** the Build is still at work and the folder is on another branch. While its planner is still at work, the line keeps today's words.
- **Which phase wins,** first to last:
  1. `stopped`, `tests`, `checks`;
  2. `conflict`, `update`, and `waits` (its conversation is closed), as before;
  3. `away` or `dirty`;
  4. the rest, as before.
- **Not for a piece** of a larger order or of a large feature: its [GroupCard](GroupCard.md) keeps its own words.

### States

- **Default:** as its phase.
- **Hover, focus-visible, active:** Cancel order as the quiet Button; the line itself takes no focus.
- **Disabled:** Cancel order is `aria-disabled="true"` while its request is pending.
- **Loading:** none.
- **Empty:** no order, no line.
- **Error:** a refused Cancel under the line, `role="alert"`, as above.

### Layout, motion, accessibility

- **Layout per breakpoint:** one flex row at both sizes. At 900 × 600 the words wrap and Cancel order stays at the end. The words are never cut, and a branch name of 255 characters breaks and never widens the card.
- **Motion:** none, so nothing changes under `prefers-reduced-motion`.
- **Accessibility:** `role="status"`, read once for each change, with the user's message as its description; the icon is `aria-hidden`, and the words say the state without the color. Cancel order works by keyboard, and focus then goes to the row's Open button or the selected tab. The transcript says "An order is waiting for you" once.
- **Branch names** are plain React text (invariant 10).
- **Contrast:** at least 4.5:1, by the order line's pairs in `tokens.test.ts`.
- **Tokens (by name):** `--attention`, `--attention-tint`, `--order-fill`, `--glass-stroke`, `--ink`, `--ink-muted`, `--surface-solid`, `--space-1`, `--space-2`, `--space-3`, `--radius-md`, `--size-button-large`, `--size-icon-line`, `--type-body-strong`, `--type-body`. No new token.
- **Verification viewports:** 900 × 600 and 1440 × 900 (a desktop window, no phone layout), each in light and dark, with Reduce transparency and Reduce motion.

## Switch to ‹branch› (2026-12-30)

Frozen in the plan "Git pane, piece 3" (`p-4e3da30c771f`), task 2 (2026-12-30), for the task "Offer “Switch to ‹branch›” on an order that waits for its branch". From the handoff's section 4 and the same pictures as above. Everything not named here stays as above.

- **File path:** `src/app/renderer/OrderLine.tsx`, given its new prop by `Work.tsx`, `WorkerModal.tsx` and `App.tsx`.
- **Base component:** reuse OrderLine and the quiet Button.
- **Design delta (redesign):** phase `away`: one button → two, "Switch to ‹branch›" before Cancel order. Everything else unchanged, because piece 2 drew the line from the same pictures.
- **Props/types:** `OrderLineProps` gains `onSwitch(branch: string): Promise<string | undefined>`, which resolves to a refusal in words, or to nothing once the switch worked, waits or asks. The branch is the one main sent in `OrderView.branch`.
- **Variants:** only phase `away` has the button, on the chat's row and in the worker window. `dirty` has "Show files" since [piece 4](#show-files-2026-12-30). A piece of an order for several or of a large feature keeps its card's own words.
- **What it does:** starts the same switch as the [branch list](GitPane.md#switch-and-create-2026-12-30), with the same checks and the same [dialogs](SwitchDialog.md).

### States

- **Default, hover, focus-visible, active:** the quiet Button's.
- **Disabled and loading:** `aria-disabled` and `aria-busy` while the request runs, so it keeps the focus; a second press does nothing.
- **Empty:** no order, no line.
- **Error:** a refusal under the line, `role="alert"`, as for Cancel order.

### Layout, motion, accessibility

- **Layout per breakpoint:** at 900 × 600 the words wrap, and the two buttons go to a line of their own when they don't fit beside them. A long branch name breaks inside its button, and Cancel order is never cut.
- **Motion:** none, so nothing changes under `prefers-reduced-motion`.
- **Accessibility:** a native button that says the branch. After the switch the line changes, and the focus goes to the row's Open button or the selected tab, as after Cancel order. A dialog opens over the worker window, and Escape closes only that dialog.
- **Tokens (by name):** those of the line and the quiet Button: `--attention`, `--attention-tint`, `--glass-stroke`, `--ink`, `--ink-muted`, `--danger`, `--space-1`, `--space-2`, `--space-3`, `--radius-md`, `--size-button-large`, `--type-body`, `--type-body-strong`. No new token.
- **Verification viewports:** 900 × 600 and 1440 × 900.

## Show files (2026-12-30)

Frozen in the plan "Git pane, piece 4" (`p-b18624a0c75c`), task 2 (2026-12-30), for the task "Offer “Show files” on an order that waits for uncommitted files". From the handoff's section 4 and [`26`](../reference/git/images/26-back-with-files.png). Everything not named here stays as above.

- **File path:** `src/app/renderer/OrderLine.tsx`, given its new prop by `Work.tsx`, `WorkerModal.tsx` and `App.tsx`.
- **Base component:** reuse OrderLine and the quiet Button.
- **Design delta (redesign):** phase `dirty`: one button → two, "Show files" before Cancel order. Everything else unchanged, because piece 2 drew the line from the same pictures.
- **Props/types:** `OrderLineProps` gains `onShowFiles(): void`.
- **Variants:** only phase `dirty` has the button, on the chat's row and in the worker window. A piece of an order for several or of a large feature keeps its card's own words.
- **What it does:** closes the worker window, shows the left column if it is hidden, and opens the [files panel](GitPanels.md#the-files-panel). With only an agent settings file changed, the panel says that Lokkit doesn't commit it.

### States

- **Default, hover, focus-visible, active:** the quiet Button's.
- **Disabled and loading:** only while Cancel order runs, `aria-disabled`.
- **Empty:** no order, no line. **Error:** the panel's own.

### Layout, motion, accessibility

- **Layout per breakpoint:** as in phase `away`: at 900 × 600 the words wrap, and the buttons go to a line of their own when they don't fit. Cancel order is never cut.
- **Motion:** none, so nothing changes under `prefers-reduced-motion`.
- **Accessibility:** a native button. The focus goes into the panel, and on Escape to the pane's button. After the commit the line changes as `role="status"`.
- **Tokens (by name):** those of the line and the quiet Button: `--attention`, `--attention-tint`, `--glass-stroke`, `--ink`, `--ink-muted`, `--focus`, `--space-1`, `--space-2`, `--space-3`, `--radius-md`, `--size-button-large`, `--type-body`, `--type-body-strong`. No new token.
- **Verification viewports:** 900 × 600 and 1440 × 900.

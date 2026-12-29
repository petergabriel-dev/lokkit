# GroupCard

One order for several pieces of work, above the message box: separate features, or the parts of one large feature. Every *piece* with its state, the questions that need the user, and Cancel order. Frozen in the Part 3 plan (`p-5544a65368e4`), task 2 (2026-12-29), for the tasks "Send each group's state to the window" and "Show the group card above the message box". From the handoff's sections 7.2 to 7.4 and its pictures in [`reference/several-builds/images/`](../reference/several-builds/images/): `10-separate-features` is this card for separate features. The others show one large feature: what differs is in [One large feature](#one-large-feature-2026-12-30), and everything not named there is as here. Adds one token, `--size-group-list`.

## Where

- **A conversation with an open group,** between the transcript and the message box ([SessionPanel](SessionPanel.md#the-group-card-2026-12-29)). An ended conversation shows it above its bar.
- **Several open groups** of one conversation stack, oldest first, `--space-2` apart; only the newest starts open.
- **It goes** when every piece is finished or left out, and after Cancel order. The pieces' rows then come back in the transcript ([Chat](Chat.md#several-features-2026-12-29)).
- **Whose words:** main says each piece's state (`GroupView`). The window works none out, except that what a planner asks or last said comes from that planner's own chat.

## The head

- "‹n› separate features" (`--type-body-strong`, `--ink`), n being every piece ordered.
- "‹done› of ‹n› merged" (`--type-caption`, `--ink-muted`), n being the pieces not left out. "built" in place of "merged" for an order to plan and build: it counts Builds with every task committed. "planned" for an order to plan only.
- One [IconButton](Icon.md) at the end, `chevron-down`, named "Show less" when open and "Show all ‹n›" when folded; the chevron points up when open.
- No badge for separate features.

## The rows

An `ol`, in the order the pieces were ordered. Each row is one button: the mark, the title, the state, and `maximize-2` at the end. It opens the piece's window ([WorkerModal](WorkerModal.md)): on Review when its Build is finished, on Chat otherwise. A piece that has no planner and no Build yet can't be opened: no open icon, and `aria-disabled="true"`.

`PieceState` is what main sends. Each has exactly one row here:

| `state` | When | Mark | Words | Under it |
|---|---|---|---|---|
| `place` | not started, or its plan waits for a free place | its number | Starts when another is done | |
| `planning` | its planner works | its number | Planning… | |
| `plan-check` | its plan is saved and is checked, or is next to be | `loader-circle`, turning | Checking the plan | |
| `building` | its Build works | its number | [TaskBar](Chat.md#lokkit-ui-2026-12-27), "Building · 4/6" | |
| `paused` | its planner or Build stopped by itself or was closed | its number | Paused | Open it to go on. |
| `next` | next in the line, or holding it with nothing begun | `clock` | Next to merge | |
| `behind` | further back, or finished while the conversation is closed | `clock` | Waits to merge | |
| `update` | Lokkit brings it up to date | `loader-circle`, turning | Bringing it up to date | |
| `conflict` | its Build fixes a conflict | `loader-circle`, turning | Fixing a conflict | With Smoother map zoom, in src/map.ts |
| `fixing` | the conversation sent it back | `loader-circle`, turning | Fixing it | |
| `check` | the conversation checks it, or its merge is under way | `loader-circle`, turning | Being checked | |
| `tests` | Lokkit runs the tests | `loader-circle`, turning | Running the tests | Together with Smoother map zoom, which is already on main |
| `ready` | built, with no merge ordered | `circle-alert` | Ready to review | |
| `needs` | it waits for the user | `circle-alert` | Needs you | its question or reason, [below](#needs-you) |
| `done` | finished | `check` | Merged, Built or Planned, by what was ordered | |
| `out` | left out | its number | Left out | |

- **In an order to plan and build,** a started Build keeps showing its own state while the card is open (`building`, `paused`, `needs`, `ready`); once the user merged it, it reads Built.
- **With the conversation closed** nobody checks a plan, so `plan-check` has the `clock` in place of the loader.
- **Under a conflict,** by what is known: "With ‹title›, in ‹file›"; more of either reads "‹first› and N more"; without a Build on the other side "In ‹file›"; with neither, nothing.
- **Under the tests:** the pieces and Builds this one was brought together with: "Together with ‹title›, which is already on ‹branch›", "Together with ‹title› and ‹title›, which are already on ‹branch›", from three "‹first› and N more, which are…". With none, nothing.

## Needs you

Under the row, in the title's column. What shows, in this order of what is there:

- **A question from the conversation** (`question`): its text, its options as radios (label in `--ink`, note in `--ink-muted`), then Submit and "Reply in your own words". Without options: the text and "Reply in your own words".
- **A hold without a question** (`reason`): the reason, then "Try again" and "Reply in your own words".
- **What its own planner or Build asks,** as its row in the transcript shows it today ([WorkRow](Chat.md#workrow-m9b)): a planner's QuestionCard; a Build's reason with Reply; a plan change's reason with "Approve revision…", "Show changes" and "Dismiss". A revision that waits needs no other place.
- **A planner that ended its turn without a plan:** its last lines (WorkRow's preview) and Reply.

"Reply in your own words" opens a box in place of the two buttons, under the question: the label "Your answer about ‹title›", a text field, Send and Cancel. It is the answer to the conversation's question or hold, at most 2,000 characters ("This answer is too long."). Reply to a planner or a Build is WorkRow's own box, unchanged.

`ready` also needs the user, but asks nothing on the card: its row opens Review.

## The order line

The card's last line, in [OrderLine](OrderLine.md#look)'s look, with the user's message in its `title` and description:

| When | Icon | Words | Buttons |
|---|---|---|---|
| The order merges | `git-merge` | One at a time into ‹branch›, as each is ready | Cancel order |
| The order builds | `git-merge` | Each one builds when its plan is saved | Cancel order |
| The order plans | `git-merge` | Each one gets its own plan | Cancel order |
| The conversation is closed | `clock` | Waits until you open ‹conversation› | Cancel order |
| The project folder isn't ready | `circle-alert` | Lokkit's reason, as a sentence | Try again, Cancel order |

- The closed conversation comes first: nothing looks at the folder until it is open. Both have the `waits` look (`--attention`, `--attention-tint`). There is no "Open conversation": the card is in that conversation, and Resume is under it.
- **Cancel order** cancels the whole order, at once and without a confirmation, as on a single order.
- A closed conversation and a folder that isn't ready count nowhere as a piece that needs the user.

## Folded

- **Shown:** the head; one summary line (`--type-body`, `--ink-muted`); every piece that is `needs`, with what it asks; and the order line, but not while a piece needs the user.
- **The summary:** the piece Lokkit is on first, as "‹title›: ‹its words, lower case›", then the others counted, joined by " · ": "Quiet hours: running the tests · 1 building". The piece it is on is the first of `tests`, `check`, `update`, `conflict`, `fixing`, `next`, `plan-check`. The counts, in this order: "N building", "N planning", "N to review" (`ready`), "N paused", "N waiting" (`place`, `behind`, and any other piece of the first list). What is finished, left out or needs the user isn't in it. With nothing to say there is no line.
- **Starts folded** in a window 700 px high or less, else open; an older card in a stack starts folded. What the user picked stays while Lokkit runs, for each group, and a resize never changes it.

## Look

- **The card:** glass, `--space-4` padding (`--space-3` top and bottom), a 1 px `--glass-stroke` border, `--glass-fill`, `--shadow-glass`, `--radius-lg`, `--space-2` between its parts; as wide as the message box (`--size-composer`), centred, `--space-2` above it.
- **While a piece needs the user** (`needs` or `ready`): the border is `--attention`.
- **A row:** a grid of mark (`--size-icon`), title, state and open icon (`--size-icon-line`), `--space-2` gap, at least `--size-option` high, `--space-1` `--space-2` padding, `--radius-md`; it reaches `--space-2` past the card's text on both sides, so marks line up with the head.
- **The mark:** an icon at `line` size, or the number in `--type-body`; `--ink-muted`, `--build` when done, `--attention` for `needs` and `ready`.
- **The title:** `--type-body-strong`, `--ink`, one line cut with "…"; `--type-body` in `--ink-muted` for `done`, `out` and `place`.
- **The state:** `--type-caption`, `--ink-muted`, never cut and never wrapped; `--ink` while Lokkit is on it (the turning states); `--attention` for `needs` and `ready`.
- **Under a row:** in the title's column. The two muted lines `--type-caption` at weight 400 in `--ink-muted`; what needs the user in `--type-body` and `--ink`, wrapping.
- **The rows scroll inside the card** above `--size-group-list` (40vh, the same in both themes), folded or open. The head and the order line stay in view. The stack of cards gives way before the message box does and then scrolls by itself, so the message box is always whole.
- **Reduce transparency:** the card → `--surface-solid`; the hovered row → `--surface-solid-raised`; the order line as OrderLine's.

## Behaviour

- **Submit, Send** (`group:answer`), **Try again** (`group:retry`) and **Cancel order** (`order:cancel` with the group's id) are window requests; no tool reaches them. While one is pending its button is `aria-disabled` and keeps the focus; Submit and Send read "Sending…" with `aria-busy`.
- **A refusal** shows under what was pressed, `--danger`, `role="alert"`; the choice and the typed text stay.
- **What the user typed or chose survives every state update** for as long as the same question or hold is open.
- **Focus** never moves by itself. After Submit or a sent answer: that piece's row. After Try again: the same button while it's there, else the piece's row. After Cancel order: the message box, or Resume in an ended conversation. Cancel or Escape in the box: "Reply in your own words".

## Accessibility

- `role="group"`, named by its title ("3 separate features"). The rows are an `ol`; a row's button is named by its title and its state ("Quiet hours, Running the tests").
- The fold button has `aria-expanded`. Tab goes in reading order: fold, each row and what is under it, Try again, Cancel order.
- One polite live region in the card says only: "‹title› merged." and "‹title› needs you.", once each, never for what was already so when the card appeared. The order line has no live region of its own here.
- Every state is in words. Marks are `aria-hidden`; a number is too, since the list counts.
- AA in light, dark and Reduce transparency: `--ink`, `--ink-muted`, `--build`, `--attention` and `--danger` on the card over a column, and on a hovered row (`tokens.test.ts`).
- **Agent text** (invariant 10): titles, reasons, questions, options and paths are plain React text: never markup, never a link. Every other word is Lokkit's.

## Frontend Component Spec

- **File path:** `src/app/renderer/GroupCard.tsx` (new), placed by `SessionPanel.tsx` between `Transcript` and `Composer`, and in `PastThreadPanel` above `.past-bar`; styles in `src/app/renderer/app.css`.
- **Base component:** new. Reuses `Icon`, `IconButton`, `TaskBar`, `QuestionCard` and `ReplyBox`. What a worker's row shows under its line moves out of `WorkRow` into one part that both use.
- **Design delta (redesign):** between the transcript and the message box: nothing → the card. `WorkRow`: unchanged, only its inner part moves. The message box and the bar of an ended conversation: unchanged.
- **Props/types:** `group: GroupView`; `items` (its pieces' work items); `folded: boolean`; `onFold(folded)`; `onOpen(item, tab?)`; `onAnswer(piece, answer)`, `onRetry(piece?)` and `onCancel()`, each resolving to a refusal in words or nothing; and what `WorkRow` needs for a worker's own question.
- **Variants:** open, folded; plan, build, merge; one card, stacked cards.
- **States:**
  - **Default:** as above.
  - **Hover:** `--glass-fill` behind a row that can be opened; buttons as the quiet Button.
  - **Focus-visible:** the 2 px `--focus` ring, inside the row (offset -2 px) and around the buttons (offset 2 px).
  - **Active:** as the quiet Button.
  - **Disabled:** a piece that hasn't started, and any button while its request is pending (`aria-disabled`).
  - **Loading:** the turning loader in the states that have one; "Sending…".
  - **Empty:** no open group renders nothing.
  - **Error:** a refusal, as above.
- **Tokens (by name):** `--glass-stroke`, `--glass-fill`, `--shadow-glass`, `--surface-solid`, `--surface-solid-raised`, `--attention`, `--attention-tint`, `--build`, `--ink`, `--ink-muted`, `--danger`, `--focus`, `--order-fill`, `--radius-lg`, `--radius-md`, `--space-1` to `--space-4`, `--type-body`, `--type-body-strong`, `--type-caption`, `--size-composer`, `--size-option`, `--size-icon`, `--size-icon-line`, `--size-group-list`, `--duration-fade`, `--ease-out`, `--duration-spin`.
- **Layout per breakpoint:** one column at every width, as wide as the message box. At 900 × 600 it starts folded.
- **Motion:** the chevron turns in `--duration-fade` on a click, and the loader in `--duration-spin`. Under `prefers-reduced-motion` both stand still. The card opens, changes and goes without a transition.
- **No `style` attribute.**
- **Verification viewports:** 900 × 600, 900 × 701 and 1440 × 900 (a desktop window, no phone layout), in light, dark, Reduce transparency and Reduce motion.

## One large feature (2026-12-30)

Frozen in the Part 4 plan (`p-68f5f6ae6495`), task 2 (2026-12-30), for the task "Show a large feature on the group card and in a piece's window". From the handoff's section 7.2 and the pictures `02-shared-base`, `03-side-by-side`, `04-merge-line`, `05-stuck`, `06-all-merged`, `07-on-main` (the card is gone), `13`, `14`, `16` to `20`. A feature's pieces merge into its own branch, and the branch goes into the base branch once. "Not drawn" marks a state no picture shows; its words are frozen here.

### Head

- The badge "Feature", then the feature's title with a capital first letter ("Trip planner"), then "2 of 4 merged".
- **The badge:** `--ink-muted` on `--order-fill`, `--radius-pill`, `--type-caption`, padded as every Badge, `--space-2` before the title.
- The title is cut with "…" before the count is.

### Rows

Every state of the table above, with ‹branch› the feature's branch, and these differences:

| `state` | When | Mark | Words | Under it |
|---|---|---|---|---|
| `after` | it waits for other pieces to be in the feature | its number | Starts after 1 (Starts after 1 and 2; Starts after 1, 2 and 3) | |
| `conflict`, a merged piece opened again | it fixes a conflict with the base branch | `loader-circle`, turning | Fixing a conflict | In src/trips/trip.ts |
| `fixing`, a merged piece opened again | the conversation sent it back | `loader-circle`, turning | Fixing it | |
| `needs`, discarded (not drawn) | the user discarded its Build | `circle-alert` | Needs you | You discarded its Build. Finish the ‹title› without it? |

- **`after`** can't be opened (`aria-disabled="true"`, no open icon); its title is as `place`'s. In an order for plans only it waits until those plans are saved.
- **A merged row** opens the piece's window on Chat: a merged Build has nothing to review.
- **A merged piece that fixes something** counts as not merged until it is in again. In the line it reads `next`, `behind`, `update`, `check` and `tests` as any piece.
- **A discarded piece** is Lokkit's own question, with the options "Finish without it" and "Build it again", Submit and "Reply in your own words". The others go on.

### The whole feature needs the user (not drawn)

Between the rows and the order line, when `whole.state` is `needs`. The same parts as a row and what is under it:

- `circle-alert`, "The whole feature" (`--type-body-strong`, `--ink`, a heading), "Needs you" at the end in `--attention`. It isn't a button and has no open icon.
- Under it its question with its options, Submit and "Reply in your own words"; or its reason with "Try again" and "Reply in your own words". The box's label is "Your answer about the whole feature".
- It is shown folded too, and the order line is then hidden, as while a piece needs the user. Open, the order line stays, with Cancel order.
- The card's border is `--attention`.

### The order line

`whole.state` is what main sends; without it, pieces are at work.

| `whole.state` | When | Icon | Words |
|---|---|---|---|
| none | pieces are at work, with merging | `git-merge` | One at a time into ‹branch›, then all of it into ‹base› |
| none | ordered without merging | `git-merge` | as for separate features |
| `next` | every piece is in, another Build merges first | `clock` | Next to go into ‹base› |
| `update` | the base branch is brought in, or the setup command runs | `loader-circle`, turning | Bringing in the latest ‹base› |
| `check` | the conversation checks the whole | `loader-circle`, turning | ‹conversation› is checking all 4 together before ‹base› |
| `tests` | the tests run on the whole | `loader-circle`, turning | Lokkit is testing all 4 together before ‹base› |
| `merge` | it waits for the project folder, or merges | `loader-circle`, turning | Merging all 4 into ‹base› |
| `needs` | the whole feature waits for the user | `git-merge` | as with none; hidden while folded |

- **The number** is the pieces kept. With two: "both" in place of "all 4". With one: "is checking it before ‹base›", "is testing it before ‹base›", "Merging it into ‹base›".
- A closed conversation, a folder that isn't ready (the project's or the feature's), and Cancel order read as for separate features.
- **It goes** when the feature is in the base branch.

### Folded

- `after` counts under "N waiting". With every piece in, there is no summary: the order line says where the whole is.

### Frontend Component Spec

- **File path:** `src/app/renderer/GroupCard.tsx`; styles in `src/app/renderer/app.css`.
- **Base component:** restyle GroupCard.
- **Design delta (redesign):** head: no badge → the badge "Feature" before the title; title: "4 separate features" → the feature's title; rows: one more state, "Starts after 1"; above the order line: nothing → the whole feature's question; order line: today's words → the table's, with the loader at the end; a merged row opens Chat in place of Review. Size, spacing, border, radius and type unchanged.
- **Props/types:** `GroupView` gains `feature?: { title, base }` and `whole?: { state, reason?, question?, options?, at? }`; `branch` is where the pieces merge. `PieceView` gains the state `after` with the numbers it waits for. `onAnswer(piece | undefined, answer)` and `onRetry(piece?)`: no piece means the whole feature.
- **Variants:** feature, separate features; open, folded; plan, build, merge.
- **States:** default, hover, focus-visible, active and error as above; disabled: a piece that waits for another; loading: the turning loader in the order line at the end; empty: no open group renders nothing.
- **Tokens (by name):** GroupCard's, and for the badge `--ink-muted`, `--order-fill`, `--radius-pill`, `--type-caption`, `--space-1`, `--space-2`. No new token.
- **Layout per breakpoint:** as above. At 900 × 600 the message box stays fully visible.
- **Motion:** `--duration-spin` for the loader; it stands still under `prefers-reduced-motion`.
- **Accessibility:** the group is named "‹Title›, feature". The whole feature's question has a heading of its own. The live region also says once "‹Title› needs you.". After its answer is sent, the focus goes to the card's order line.
- **Counting:** the whole feature's question counts once in the conversation, the tab and "‹n› others need you", and stands for its conversation.
- **Agent text** (invariant 10): the title, the branch, questions and options are plain React text.
- **Verification viewports:** 900 × 600, 900 × 701 and 1440 × 900 (a desktop window, no phone layout), in light, dark, Reduce transparency and Reduce motion.

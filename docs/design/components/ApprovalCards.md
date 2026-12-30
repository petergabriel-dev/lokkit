# ApprovalCards

Five cards in a conversation that wait for one click, and two lines beside them: an email the agent wants to send, a change it proposes to the user's connections, a large feature it proposes to split, a switch to another branch that leaves open work waiting, and the merge of a pull that clashed; then a change Lokkit refused, and a server that needs a sign-in. Frozen in the Settings plan (`p-e5c8ea570120`), task 2 (2026-12-28), from the approved handoff in [`reference/settings/`](../reference/settings/README.md): `images/11`–`14`, `24`, `30`, `31`, `43`–`45`, `48`, `52` and `boards/App.dc.html` (`isMail`, `isAsk`, `isStop`, `isAuth`).

- **Lokkit builds each card** from the exact message, change, split, switch or merge it holds. The click names only the card's id. There is no second dialog ([invariant 10](../../engineering/invariants.md)).
- **Agent text is plain text:** names, commands, addresses, email fields and messages. Never markup, never a link. Every other word is Lokkit's, below.
- **"Not drawn"** marks a state no picture shows. Its words are frozen here.

## The shell

- **File path:** `src/app/renderer/ApprovalCards.tsx`, drawn by `Transcript` in `src/app/renderer/Chat.tsx`; rules in `src/app/renderer/app.css`.
- **Base component:** new, on the inset card and badge that QuestionCard uses.
- **Look:** an inset pane as wide as the transcript's column, 1 px `--attention` border while it waits and `--glass-stroke` once it has ended, `--radius-lg`, padded `--space-3`, its parts `--space-2` apart.
- **Head:** a badge (`--attention` on `--attention-tint` while it waits, quiet once ended), the title in `--type-body-strong`, and how it ended in `--type-caption`, `--ink-muted`.
- **Buttons** come last: the primary one, then a quiet one. Native buttons with words; nothing is bound to Return alone.
- **Motion:** none.
- **Accessibility:** a `section` with the name given below. Its arrival is announced as a question's is; the focus isn't taken. When the buttons go, the focus moves to the card's head (`tabindex="-1"`), never to the page.
- **Replayed** (a saved transcript, or a card whose session has ended): how it ended, and no buttons.
- **Needs you:** while a card waits, the tab says "Needs you" and the conversation's row "1 needs you". An email's agent waits with it, so the conversation's status is `waiting`; a settings change is answered after the agent's turn, so there the card alone counts.
- **Reduce transparency:** the card stays clear on the solid column; the badge keeps its border.

## EmailCard (step 5)

A `section` named "Email to send", badge "Email".

- **Props/types:** `{ id; kind: "send" | "reply" | "forward"; fields: { label; value }[]; body; html?; state; reason?; onAnswer(id, send) }`.
- **Titles,** without the question mark once it has ended:

| Kind | Recipient given | None given |
|---|---|---|
| send | Send this email? | Send this email? |
| reply | Reply to ‹first recipient›? | Send this reply? |
| forward | Forward to ‹first recipient›? | Forward this email? |

- **Between two hairlines:** the fields, then the message.
  - **Fields** are a `dl`: labels `--size-mail-label` (56 px) wide in `--ink-muted`, values `--type-body-strong`, wrapping anywhere. To and Subject; Cc, Bcc and Attachments when given; then every other field the call has, by its own name, on a line of its own label's width. A value that isn't text shows as JSON. A long label wraps above its value (not drawn).
  - **No recipient given** (not drawn): "Gmail picks the recipients from the conversation."
  - **A forward** (not drawn): "The original message and its attachments go with it."
  - **The message** is plain text in `--type-body` with its line breaks, whole, wrapping anywhere.
  - **HTML** (not drawn): under the message, the label "HTML source" and the source in `--type-code`, never drawn as HTML.
  - Hidden and text-direction characters show as their code, such as "[U+202E]".
- **States:**

| State | Beside the title | Buttons |
|---|---|---|
| waiting | none | Send, Don't send |
| sending | Sending… | none |
| sent | Sent | none |
| not sent | Not sent, with the reason under the message when there is one | none |
| unknown (not drawn) | Lokkit can't tell if it was sent. Check Gmail. | none |

- **An answer that couldn't be delivered** (not drawn): the reason under the buttons, `--danger`, `role="alert"`, and the buttons come back.
- **Declined without a card** (not drawn), as Lokkit's notices: "Lokkit didn't send an email: it was a saved draft, and Lokkit can't show you its text." and "Lokkit didn't send an email: it's too long to show you whole."
- **Limits:** an email over 50,000 characters is declined. Nothing is ever cut.
- **A message sent while it waits** (not drawn) waits behind it, as behind a question, and says under it: "This message waits for your answer to the email above."
- **What it promises:** these sending tools of this connector, and no more. An agent with a terminal could send email another way.

## ConnectionCard (step 6)

A `section` named "Settings change", badge "Settings", title "Change your connections?".

- **Props/types:** `{ id; changes: { what; where; note }[]; state; needs?; signIn?; onApprove(id); onDecline(id); onOpenSettings(); onSignIn(server) }`.
- **The changes** are a `ul`, 1 to 8 rows split by hairlines: what in `--type-body-strong`; where (the project's name or "All projects") at the right in `--type-caption`, under it when narrow; and what it means in `--type-detail`, `--ink-muted`, wrapping anywhere, never cut.

| Change | What | What it means |
|---|---|---|
| Turn on a connector | Turn on ‹name› | "All its tools, in conversations only." and, for a connector in the email table, "You see each email before it's sent." |
| Turn on a server | Turn on ‹name› | "Runs ‹command› in conversations, planners and Builds, outside the sandbox, with your permissions." |
| Add a server on this Mac | Add ‹name› and turn it on | As above |
| Add a server at an address | Add ‹name› and turn it on | "Connects to ‹address› in conversations, planners and Builds, with your permissions." |
| Turn off (not drawn) | Turn off ‹name› | "Agents can't use it from your next message." |
| Remove a server (not drawn) | Remove ‹name› | "Lokkit also deletes its saved keys.", or for one at an address without a token "Lokkit also signs out of it." |

- **Buttons:** "Approve" for one, "Approve both" for two, "Approve all" for more; "Don't change". All or nothing.
- **States:**

| State | Beside the title | Buttons |
|---|---|---|
| waiting | none | Approve…, Don't change |
| applying (not drawn) | Applying… | none |
| approved | Approved | Open Settings |
| approved, needs a key (not drawn) | Approved | Open Settings, with "Needs ‹VARIABLE›. Add it in Settings." above it in `--attention` |
| approved, needs a sign-in (step 7) | Approved. It needs you to sign in. | Sign in to ‹name›… (primary), Open Settings |
| not changed | Not changed | none |
| no longer fits (not drawn) | Not changed, with "Your connections changed since this was shown. Ask again." in `--danger`, `role="alert"` | none |

- **Several sign-ins** (not drawn): "Approved. They need you to sign in.", one button each, the first primary. Each goes once its server is signed in to, and with the last the card reads "Approved".
- **Its sign-in** (step 7): the card shows "Approved" at once, and the rest once Lokkit has asked the agent. The next launch gives those servers no line of their own.
- A new user message, a switch of agent and closing the conversation end a waiting card as "Not changed".

## SplitCard (2026-12-30)

A large feature, split into pieces, before anything has started. Frozen in the Part 4 plan (`p-68f5f6ae6495`), task 2 (2026-12-30), for the task "Show the split card in the chat". From the handoff's section 7.1 and its pictures in [`reference/several-builds/images/`](../reference/several-builds/images/): `01-split`, `12-light-split` and `15-small-split` while it asks, `02-shared-base` once approved.

A `section` named "Split to approve", badge "Split", in the shell above. The email card and the connection card don't change.

- **File path:** `src/app/renderer/ApprovalCards.tsx` (`SplitCard`), drawn by `Transcript` in `Chat.tsx`; its events in `chat.ts`; rules in `app.css`.
- **Base component:** reuse the `ApprovalCard` shell and `ReplyBox`; the card itself is new.
- **Design delta (redesign):** in the transcript: nothing → the card.
- **Props/types:** `{ id; title; branch; base; build: boolean; merge: boolean; pieces: { title; line; after: number[] }[]; state: "waiting" | "approving" | "approved" | "notStarted"; error?; onApprove(id); onReply(text) }`. `title` is as one writes it after "the", such as "trip planner". `onReply` sends a message as the message box does, and answers with a refusal or nothing.
- **Title:** "Split the ‹title› into ‹n› pieces?" while it asks and while it starts. Once ended: "The ‹title›, in ‹n› pieces".
- **The pieces** are an `ol`, 2 to 8 rows split by `--glass-stroke` hairlines, `--space-2` above and below each:
  - "‹number›. ‹title›" in `--type-body-strong`, wrapping anywhere;
  - at its right "First" when it waits for none, else "After 1", "After 1 and 2" or "After 1, 2 and 3", in `--type-caption`, `--ink-muted`, never cut and never wrapped;
  - its line below, in `--type-detail`, `--ink-muted`, wrapping anywhere.
- **Below them,** in `--type-body`, `--ink`: "They come together on their own branch, ‹branch›. It goes into ‹base› once, when all ‹number in words› are in and the tests pass." With two pieces: "when both are in and the tests pass."
- **While it asks,** under that, in `--type-body`, `--ink-muted`:

| Order | Words |
|---|---|
| plan, build and merge | You already asked to build and merge, so this starts it. You're asked again only if tests fail or two plans disagree. |
| plan and build | This starts the planning, and each Build when its plan is ready. Nothing is merged until you say so. |
| plan | This starts the planning. Nothing is merged until you say so. |

- **Buttons:** "Approve split" (primary), "Reply in your own words" (quiet). The second opens a box under the text, in place of the two buttons: the label "What should change?", a text field, Send and Cancel. Send ends the card as "Not started" and sends the text as the user's next message.
- **States:**

| `state` | Beside the title | Buttons |
|---|---|---|
| `waiting` | none | Approve split, Reply in your own words |
| `waiting`, the box open | none | Send, Cancel |
| `approving` (not drawn) | Starting… | both `aria-disabled` |
| `waiting` with `error` (not drawn) | none | both work again, the refusal under them |
| `approved` | Approved | none |
| `notStarted` | Not started | none |

  - **Default:** `waiting`. **Hover, focus-visible, active:** the shell's buttons. **Disabled:** both buttons `aria-disabled` while one is carried out. **Loading:** "Starting…"; Send reads "Sending…". **Empty:** not applicable, a split has 2 pieces or more. **Error:** the refusal under the buttons, `--danger`, `role="alert"`; a refused reply keeps the typed text.
- **What ends it as "Not started":** any new message of the user, a new split card, a switch of agent, closing the conversation, and quitting. A second click does nothing.
- **Needs you:** a waiting split counts as the connection card does.
- **Tokens (by name):** `--attention`, `--attention-tint`, `--glass-stroke`, `--ink`, `--ink-muted`, `--danger`, `--action`, `--on-action`, `--focus`, `--type-body`, `--type-body-strong`, `--type-caption`, `--type-detail`, `--radius-lg`, `--radius-pill`, `--space-1` to `--space-3`, `--size-button`. No new token.
- **Layout per breakpoint:** one column, as wide as the transcript. "After 1 and 2" stays at the right of the title's first line. The same at 900×600, where the transcript scrolls.
- **Motion:** none, so nothing changes under `prefers-reduced-motion`.
- **Accessibility:** "First" and "After 1" are read with their piece; the number is text. Its arrival is announced as a question's is and the focus isn't taken. When the buttons go, the focus goes to the card's head. Escape or Cancel in the box gives it back to "Reply in your own words".
- **Agent text** (invariant 10): the title, the pieces, their lines and the branch are plain React text.
- **Verification viewports:** 900×600, 1280×800 and 1440×900 (a desktop window, no phone layout), in light, dark and Reduce transparency. Stress: eight pieces with 80-character titles and 200-character lines.

## SwitchCard (2026-12-30)

The user asked the conversation for another branch, and open work goes into the one being left. Frozen in the plan "Git, piece 5" (`p-3456ba0023a7`), task 2 (2026-12-30), for the task "Draw the switch card". From sections 5.3 and 8.1 of the approved handoff in [`reference/git/`](../reference/git/README.md) and its picture [`15`](../reference/git/images/15-warning-in-chat.png). No new token and no new icon.

A `section` named "Branch switch to approve", badge "Git", in the shell above.

- **File path:** `src/app/renderer/ApprovalCards.tsx` (`SwitchCard`), drawn by `Transcript` in `Chat.tsx`; its events in `chat.ts`; words in `labels.ts`; rules in `app.css`; the click in `App.tsx`, beside the split's.
- **Base component:** reuse the `ApprovalCard` shell, and the work rows and words of [SwitchDialog](SwitchDialog.md#open-work).
- **Design delta (redesign):** in the transcript: nothing → the card. The shell and the dialog are unchanged, because the drawing uses them as they are.
- **Props/types:** `{ id: string; from: string; to: string; isNew: boolean; work: OpenWork; state: "waiting" | "switching" | "switched" | "notSwitched"; error?: string; onAnswer(id: string, yes: boolean): void }`, with `OpenWork` as the switch dialog gets it: the rows, and how many files come along.
- **Title:** "Switch to map-tiles?", or for a new branch "Create map-tiles and switch to it?". Once ended: "Switch to map-tiles", or "Create map-tiles and switch to it".
- **The words** under it are the dialog's: "These go into main, so they can't merge until you're back on it. Builds that are running keep going." With planners only, the dialog's other sentence.
- **The rows** are a `ul`, one for each piece of work, with the dialog's title, state and line. All are shown: the transcript scrolls.
- **Under them** (not drawn), as in the dialog: "New plans and Builds start from map-tiles while you're on it. Your 3 uncommitted files come along." Only while it waits.
- **Buttons:** "Switch" (primary), then "Stay on main" (quiet). On no branch, "Stay here" (not drawn).
- **States:**

| `state` | Beside the title | Buttons |
|---|---|---|
| `waiting` | none | Switch, Stay on main |
| `switching` (not drawn) | Switching… | both `aria-disabled` |
| `waiting` with `error` (not drawn) | none | both work again, the reason under them |
| `switched` (not drawn) | Switched | none |
| `notSwitched` (not drawn) | Not switched | none |

  - **Default:** `waiting`. **Hover, focus-visible, active:** the shell's buttons. **Disabled and loading:** `switching`, also while the switch waits for the checkout: the [Git pane](GitPane.md#the-second-row-while-a-switch-waits-or-runs) says what it waits for, and has Cancel. **Empty:** not applicable, because the card exists only with open work. **Error:** the reason under the buttons, `--danger`, `role="alert"`.
- **Why a click switched nothing** (not drawn). The card takes a click again:

| What happened | Words |
|---|---|
| Files are in the way | "Nothing was switched: files on main are in the way of map-tiles." |
| Other open work than the card showed | "Nothing was switched: the open work has changed. Look at it again.", and the rows are the new ones |
| Anything else, such as another branch in the folder | The server's own words, which say that nothing was switched |

- **What ends it as "Not switched":** Stay, any new message of the user, a new switch card, a switch of agent, closing the conversation, and quitting. A click that is being carried out is finished first. A second click does nothing.
- **Needs you:** a waiting card counts as the split card does.
- **Tokens (by name):** `--attention`, `--attention-tint`, `--glass-stroke`, `--ink`, `--ink-muted`, `--danger`, `--action`, `--on-action`, `--focus`, `--type-body`, `--type-body-strong`, `--type-caption`, `--type-detail`, `--radius-lg`, `--radius-pill`, `--space-1` to `--space-3`, `--size-button`.
- **Look:** the words in `--type-body`, `--ink`; a hairline (`--glass-stroke`) above each row, `--space-2` above and below it. A row's title is `--type-body-strong`, `--ink`; its state `--type-caption`, `--ink-muted`; its line `--type-detail`, `--ink-muted`. What follows the rows is `--type-body`, `--ink-muted`.
- **Layout per breakpoint:** one column, as wide as the transcript. A row's state stays at the right of its title's first line and goes under it when the title is long. Names and titles wrap anywhere. The same at 900×600, where the transcript scrolls.
- **Motion:** none, so nothing changes under `prefers-reduced-motion`.
- **Accessibility:** the rows are a list named "Open work". Its arrival is announced as the split card's is, and the focus isn't taken. When the buttons go, the focus moves to the card's head.
- **Agent text** (invariant 10): branch names and titles are plain React text.

## MergeCard (2026-12-30)

A pull clashed, the user asked the conversation to merge the two versions, and it has. Frozen in the same plan and task, for the task "Draw the card of a merged clash". **Not drawn:** section 8.2 of the [handoff](../reference/git/README.md) describes it, "made like the commit offer". Its words are frozen here. No new token and no new icon.

A `section` named "Merge to commit", badge "Git", in the shell above.

- **File path:** `src/app/renderer/ApprovalCards.tsx` (`MergeCard`), drawn by `Transcript` in `Chat.tsx` from the project's state, as a commit offer is; words in `labels.ts`; rules in `app.css`.
- **Base component:** reuse the `ApprovalCard` shell, the chat's [preview row](Chat.md) (`ToolPreview`) for a file's changes, and the file row of [SwitchDialog](SwitchDialog.md#a-files-row).
- **Design delta (redesign):** in the transcript: nothing → the card. The commit offer and the shell are unchanged.
- **Props/types:** `{ fix: PullFixView; current: boolean; files?: GitFixResult; pending?: "commit" | "throwAway"; waits?: string; error?: string; onAnswer(id: string, yes: boolean): void; onRead(id: string): void }`, with both types from `policy.ts`. `current` is false for an earlier card of the same fix, and `waits` is the line below while a commit waits for the checkout. The page never gets the fix's folder.
- **Title:** "Merge main from GitHub", with the [remote's word](GitPane.md#the-words-github-and-main).
- **The line** under it: "Both versions are merged. Nothing is on main until you press Commit." Only while it waits.
- **The files** are a `ul`: those that clashed first, then what else the conversation changed. At most 200, then "and 48 more files".

| File | Row |
|---|---|
| Merged by hand | the preview row with the hand-made changes, closed at first |
| Taken whole from the user's side | `file`, the path, "Kept yours" |
| Taken whole from the other side | the same, "Took GitHub's" |
| Deleted | the same, "Deleted" |
| Changes it can't show | the same, "Binary", "Empty" or "Too long to show" |
| Outside the clash | its row, with "Also changed" under it |

- **Buttons:** "Commit" (primary), then "Throw away" (quiet).
- **States:**

| State | Beside the title | Buttons |
|---|---|---|
| waiting | none | Commit, Throw away |
| waiting, the files not read yet | none, and "Reading the files…" in their place | both |
| the files couldn't be read | none, and "Couldn't read the files." with Try again in their place | both |
| committing | Committing… | both `aria-disabled` |
| committing, while the checkout is held | "Commits when Launch 2.4 stops editing." | both `aria-disabled` |
| throwing away | Throwing away… | both `aria-disabled` |
| waiting, with an error | none | both work again, the reason under them |
| an earlier card of the same fix | "A newer version is below." | none |
| committed | Committed | none |
| thrown away | Thrown away | none |

  - **Default:** waiting. **Hover, focus-visible, active:** the shell's buttons, and the file row's own. **Empty:** not applicable, because a clash has a file.
  - **Ended,** and an earlier card: the names of the files that clashed stay, without their changes.
  - **While it waits for the checkout,** the Git pane shows the same wait, with Cancel.
- **Why a click committed nothing.** The card takes a click again:

| What happened | Words |
|---|---|
| The branch moved | "main has moved since. Throw this away and pull again." |
| Another branch is checked out | "Switch back to main first." |
| Files in the way | "Commit src/alerts/copy.ts first. This merge has its own version of it." With several: "Commit src/alerts/copy.ts and 2 more files first. This merge has its own versions of them." |
| Files in the way that Lokkit never commits, or that git ignores | "Move or rename .env first. This merge has its own version of it." |
| Anything else | The server's own words, which say that nothing was changed |

- **No longer kept** (Lokkit keeps the last 20 ended ones): the muted line "This merge is no longer kept."
- **Needs you:** a waiting card counts as the split card does.
- **Tokens (by name):** those of SwitchCard, and `--type-code`, `--font-mono`, `--radius-md`, `--size-icon-line`, `--duration-fade` and `--ease-out`.
- **Look:** the files are `--space-1` apart. "Also changed" is `--type-detail`, `--ink-muted`, under the path. The line and the words are the shell's.
- **Layout per breakpoint:** one column, as wide as the transcript. A path is cut to one line in its row and whole when open. The buttons are under the files, and wrap at 900×600 before they are cut.
- **Motion:** the row's hover fill over `--duration-fade` with `--ease-out`; none under `prefers-reduced-motion`.
- **Accessibility:** the files are a list named "Merged files", and each that opens has a button with `aria-expanded`. Its arrival is announced, and the focus isn't taken. When the buttons go, the focus moves to the card's head. The wait is `role="status"`, and the error `role="alert"`.
- **Agent text** (invariant 10): paths and changes are plain React text.
- **From a saved transcript** it works like a live one, because the project's state answers for it.

## What the conversation did with git (2026-12-30)

Picture [`14`](../reference/git/images/14-asked-in-chat.png). Lokkit's own muted line, a `notice` as the [order's](OrderLine.md) is, one for each action that worked, in the order they happened. The user's words come after it, on one line of at most 200 characters, cut with "…": `From your message: “Push main, then switch to map-tiles.”`

| Action | Words |
|---|---|
| push | Pushed 2 commits from main to GitHub. |
| push, a new branch with no commits of its own | Pushed tide-chart to GitHub. |
| switch, also after a click on its card | Switched to map-tiles. Your 3 uncommitted changes came along. |
| create | Created tide-chart and switched to it. Your uncommitted change came along. |
| commit | Committed 3 files on main. |
| pull | Pulled 3 commits from GitHub into main. |

- **No line** when nothing had to be done (nothing to push or to pull, already on the branch), and none for a refusal that the agent got in time.
- **After "still at it"** (not drawn) the end is a line in any case. A refusal has the server's words: "GitHub refused the push. Nothing was sent. From your message: “…”"
- **A fix** has no line of its own: its card says it. One that Lokkit's restart cut off (not drawn): "Lokkit closed before the two versions were merged. Nothing was changed on main. Ask again to start over."
- Plain text, `--type-caption`, `--ink-muted`, wrapping anywhere. No button.

## The refusal line (step 6)

The [order line](OrderLine.md)'s stopped style: `circle-alert`, "Settings not changed" in `--attention`, 600, then its text in `--ink`, wrapping. A `status`, with no button.

- **Words:** "The agent tried to add ‹name›, but your message didn't name it." With "turn on", "turn off" or "remove" in place of "add". (D3; picture 14 says "but you didn't ask for that".)

## SignInLine (step 7)

The order line's shape: icon, words, text, and at most one button, which wraps under the words when narrow, the WorkerModal included. A `status`.

- **Props/types:** `{ server; state: "needed" | "signedIn"; onSignIn(server) }`.
- **Needed:** `circle-alert`, "‹name› needs you to sign in", "It won't work here until you do.", in the attention style, with "Sign in…" (accessible name "Sign in to ‹name›…"). It opens Settings with the sign-in dialog; Done goes back to the chat.
- **Signed in:** `check`, "Signed in to ‹name›", "It works from your next message.", in the order line's plain style, no button.
- **In a Build** (not drawn), signed in: "It works when this Build's agent next starts.", as its agent isn't started again between messages.
- **Before the first message** of a conversation, the line waits and comes after it.
- **From an earlier run's log** the line keeps its words and has no button; so does the card.
- **The dialog** may still be checking when it opens: the focus waits on it, then goes to its first button. "Edit server…" and a server with nothing to sign in to leave the user in Settings.
- **Once** per launch and server, in conversations, planners and Builds. It isn't "Needs you" and sends no notification (D17).
- **Focus** coming back goes to the line or, once its button is gone, to the Composer.

## Tokens

New (2026-12-28): `--size-mail-label`, `--type-detail`. Reused: `--attention`, `--attention-tint`, `--glass-stroke`, `--order-fill`, `--ink`, `--ink-muted`, `--danger`, `--action`, `--on-action`, `--focus`, `--type-body`, `--type-body-strong`, `--type-caption`, `--type-code`, `--radius-lg`, `--radius-md`, `--radius-pill`, `--space-1` to `--space-3`, `--size-icon-line`, `--size-button`, `--size-button-large`, `--surface-solid`. No new colour.

## Verification viewports

900×600, 1280×800 and 1680×1050, in light, dark and Reduce transparency, and the WorkerModal's width for the line. Stress: an email of 50,000 characters, 40 recipients, one 400-character word, right-to-left text and HTML source; one, two and eight changes, and a 500-character command. The two Git cards: 900×600, 1280×800 and 1440×900 (a desktop app, at least 900×600). Stress: twelve rows with 80-character titles, a branch of 200 characters, 200 files and a path of 300 characters.

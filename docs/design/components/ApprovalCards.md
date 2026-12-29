# ApprovalCards

Three cards in a conversation that wait for one click, and two lines beside them: an email the agent wants to send, a change it proposes to the user's connections, a large feature it proposes to split, a change Lokkit refused, and a server that needs a sign-in. Frozen in the Settings plan (`p-e5c8ea570120`), task 2 (2026-12-28), from the approved handoff in [`reference/settings/`](../reference/settings/README.md): `images/11`–`14`, `24`, `30`, `31`, `43`–`45`, `48`, `52` and `boards/App.dc.html` (`isMail`, `isAsk`, `isStop`, `isAuth`).

- **Lokkit builds each card** from the exact message, change or split it holds. The click names only the card's id. There is no second dialog ([invariant 10](../../engineering/invariants.md)).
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

900×600, 1280×800 and 1680×1050, in light, dark and Reduce transparency, and the WorkerModal's width for the line. Stress: an email of 50,000 characters, 40 recipients, one 400-character word, right-to-left text and HTML source; one, two and eight changes, and a 500-character command.

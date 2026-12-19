# Workflow redesign: the M10 handoff

> Written on 2026-12-19 from the design work done in Claude from 2026-12-17 to 2026-12-19. Read this brief first, then [design-doc.md](design-doc.md). Nothing in it is built yet.

M10 turns Lokkit's modes into conversations. Several conversations run at once, each coordinating its own planners and Builds. A worker opens in a modal, a conversation offers to commit its own small edits, and a new look, Clear Glass, replaces Signal. Approve Build, Merge and accepting a commit stay the user's clicks.

## What's in this folder

| Path | What it is |
| --- | --- |
| `README.md` | This brief: the four plans, the rules each one follows, the states to check and the one open question. |
| `design-doc.md` | The decisions, exported from the Claude doc "Lokkit workflow redesign" (revision 29). |
| `window-diagram.png` | The design doc's diagram of the window. |
| `prototype/boards/` | An image of every prototype board, 46 in all: each state in dark, and again as `Light-*`. |
| `prototype/Main.dc.html` | The prototype's source. It runs only inside Claude Design. Its `Component` class holds the rules the prototype follows: the claim handoff, a merge that waits or is refused, commit offers and shared files. |
| `prototype/canvas.json` | The list of boards with their titles, and the notes written beside them. |
| `clear-glass/` | The Lokkit Clear Glass design system: its rules (`README.md`), tokens, component CSS, and a README and a preview for each component. Each preview opens in a browser. |

**Which one wins.** `design-doc.md` holds the decisions. This brief adds the plan split and the repository's rules. The boards show states, copy and behaviour, and Clear Glass shows the look. Where they disagree, the design doc wins. Where it says nothing, ask the user.

**The living copies.** The doc, the prototype and the design system are private pages on claude.ai, which agents can't open. The files here are copies made on 2026-12-19. For the user: [design doc](https://claude.ai/artifact/NaH9gaC2oskpJancAvLSzX), [prototype](https://claude.ai/artifact/LmM1hbUztmnv7e5y5jp11h), [design system](https://claude.ai/artifact/5N6jFcdJa6by6PvUupqYri).

**The prototype is a reference, not code.** It uses fake data and timers, in Claude Design's own format. Lokkit's window is React ([ADR-0011](../../engineering/decisions/ADR-0011-app-shell-and-ui-stack.md)), so build its states in Lokkit's components.

## Decided for the build

Decided by the user on 2026-12-19:

- Lokkit builds M10 itself, from the pinned copy (`~/Documents/Projects/lokkit-app`), as it built M5 and M6.
- M10 is four plans, in this order: M10a conversations, M10b the window, M10c commits, M10d Clear Glass.
- Each plan is planned only after the previous one has merged, in the pinned copy moved forward to it.
- Clear Glass is part of M10, as its last plan.
- Today's Home becomes the first conversation and keeps its planners and Builds.
- The checkout claim is released however a turn ends: finished, stopped, failed or with the agent's process gone.

Still open: the claim tool's name and its refusal text. Proposed: `claim_checkout`, refused with "Busy: <conversation> is editing." M10a's plan settles it.

## Rules every M10 plan follows

Each comes from the repository, and each is how M9a to M9c were run.

- **It ends usable.** Every plan leaves an app the user can run and test ([roadmap](../../roadmap.md), Rules).
- **Task 1 changes the records.** It rewords the ADRs and invariants the plan changes, and freezes the design specs it touches in `docs/design/`, as M9a's task 1 did. New ADRs take the next numbers, from ADR-0031. The user approves each change with the plan, as the invariants record it ("approved by the user with the M9a plan").
- **Tests grow.** Each plan adds tests for the invariants it brings in, named in `invariants.md`. No test starts a real agent ([roadmap](../../roadmap.md), Rules); a check that needs one goes into the live check.
- **It is checked live.** Each plan adds a section to the [live-session checklist](../../checklists/live-sessions.md) in §20's form: Purpose, Written, Rules, Apps, Before you start, Fixture, then rows. M10a's is §21, then §22 to §24. Proposed rows are below; their prefixes (CV, WN, CM, GL) aren't used in the checklist yet.
- **The user starts the app.** Lokkit is started from Terminal.app: inside an agent's sandbox its sessions won't start, because sandboxes can't nest ([dev-workflow](../../engineering/dev-workflow.md)). Prompts are bundled at build time, so a prompt change needs a new `npm start`.
- **It ends with docs.** The last task updates the plan's roadmap rows and the ADR pointers. `npm test`, `npm run typecheck` and `lokkit docs check` pass before the merge, as they did for M9c.
- **State changes are announced.** A plan that changes `state.json` says so in its live check's "Before you start", with a backup of the data folder. An older Lokkit refuses a newer state file ([dev-workflow](../../engineering/dev-workflow.md), state versions 3 and 4).

### Between plans

1. Review and merge in the pinned copy. A merge never changes the running app.
2. Quit the pinned copy, then back up `~/Library/Application Support/Lokkit`, as `Lokkit-before-m10a` and so on.
3. Run the plan's live check on the dev build: `npm start` in this repository, from Terminal.app.
4. Move the pinned copy forward ([dev-workflow](../../engineering/dev-workflow.md), "Moving it forward"), then plan the next one in it.

Merge before the live check. The first run of new code can leave the data unreadable to the older pinned copy, and the merge happens in that copy's review.

## M10a: Conversations

**Goal:** several live conversations replace Home, Discuss and Code. The window changes only where it must.

**What it builds:**

- **Conversations.** A conversation is today's Home, generalised. It runs in the project's checkout, discusses, hands work to planners and makes small edits. Several can be live at once, with no cap. Each runs its own agent process; past ones end and can be resumed.
- **Starting one.** New conversation (File → New Session) shows a bare composer with an agent and model picker that starts on the project's default. The conversation is created, and its agent started, when the first message is sent. Only then is it listed.
- **The modes go.** Discuss and Code go, with Switch to Plan, Switch to Code and the `SwitchToPlan`, `SwitchToCode` and `NewThread` cards. `PlanHandoff`, `SwitchAgent` and `SetModel` stay. Planners start only from a conversation's handoff.
- **"Plan this" is the yes.** A message that asks to plan now ("plan this", "plan this with Codex") makes the conversation hand off at once, with no question or card. With no agent named, the planner starts on the project's planner default. After a discussion, the PlanHandoff card works as it does today.
- **Each conversation owns its workers.** Lokkit records which conversation started each planner, and so each Build. A conversation's rows show only its own workers, and `get_work` and `read_conversation`'s `thread` cover only them.
- **Coming back.** After the away time, Lokkit asks only the conversation the user lands on what's next.
- **The checkout claim.** Before editing, a conversation calls the claim tool. It grants the checkout for the rest of that turn, or refuses with "Busy: <conversation> is editing." It is released however the turn ends. The tool grants a lock and nothing else: it approves, merges and starts nothing.
- **Merges wait.** Merge and docs setup wait while a claim is held, and the review says so, with Cancel merge. Lokkit still holds the checkout while they run.
- **Data.** Today's Home becomes the first conversation, keeping its planners and Builds. Old Discuss, Plan and Code threads aren't shown; suggested: keep them in the state file rather than delete them. A Build started from an old Plan thread's plan must stay reachable; the plan says how. From M10b, Plans and notes links each plan to its Build. `STATE_VERSION` in `src/app/main/store.ts` (4 today) probably goes to 5.
- **The window.** Today's layout stays. The thread list shows conversations where it showed Home, and still lists their planners and Builds so they can be opened. New conversation and the composer's picker are new (boards Start and StartSent). Everything else in the window is M10b.

**Records it changes:**

- ADR-0012 and ADR-0025: Switch to Plan and Code mode go.
- ADR-0026: `SwitchToPlan`, `SwitchToCode` and `NewThread` go.
- ADR-0028: several conversations instead of one Home, a claim instead of one writer, the agent starting on the first message, and "plan this" as the yes.
- ADR-0029: rows show only the conversation's own workers.
- ADR-0030: Lokkit asks only the conversation the user lands on, and the two reads cover only its own workers.
- Invariant 1: the claim tool joins the agents' tools ("exactly these twenty-one tools"), still none that approves, merges, discards, switches or commits. Claiming the checkout joins the list of what agents change through their tools.
- Invariant 4: "a Code or Home session" becomes "a conversation", and merge and docs setup wait while a conversation holds the claim. Lokkit still never commits a conversation's changes; M10c changes that.
- Invariant 5: one conversation at a time edits the project checkout, under the claim.

**Prompts:** `src/app/prompts/home.md` becomes the conversation's prompt. It gains three rules: claim the checkout before editing, "plan this" is the yes, and a planner shows as a row in this conversation. `discuss.md` and `code.md` go.

**Where it lands:** `src/app/main/sessions.ts` (today's `homeLive`, `codeLive`, `checkoutBusy`, `#writerRefusal` and `holdCheckout`), `src/app/main/tools.ts`, `src/mcp/tools.ts`, `actions.ts`, `store.ts`, `proposals.ts` and `policy.ts`, and in the window `ThreadList.tsx`, `SessionPanel.tsx` and `BuildReview.tsx`.

**Watch for:**

- [traps](../../engineering/traps.md), "Home counts as the checkout's writer": every guard on the checkout moves to the claim. A hold is still taken with no `await` after the last check and released in `finally`.
- The claim relies on the agent's prompt, like every mode rule, because Lokkit can't see a write as it happens ([ADR-0022](../../engineering/decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)).
- Both agents get the tool. Check the claim with Claude Code and with Codex.

**Boards:** Start, StartSent, ClaimHolder, ClaimWait, WhatNow.

**Live check (§21):**

| ID | Step | Expected |
|---|---|---|
| CV1 | Back up the data folder. Open a project that has today's Home with a planner and a Build. | Home is the first conversation, with its planner and Build rows. Old Discuss, Plan and Code threads aren't shown. |
| CV2 | Choose New conversation. Look at the list, then send a first message. | A bare composer, its picker on the project's default. Nothing is listed until the message is sent; then the conversation is. |
| CV3 | Start a planner from each of two conversations. Ask each conversation what's running. | Each conversation shows only its own planner's row, and `get_work` returns only its own. |
| CV4 | Ask conversation A to edit a file, and conversation B to edit another while A works. | B is refused with "Busy: A is editing." and makes its edit once A's turn ends. |
| CV5 | Stop A in the middle of an edit, then ask B to edit. | B claims the checkout: A's claim was released. |
| CV6 | Merge a ready Build while a conversation holds the claim. On a second Build, choose Cancel merge while it waits. | The first merge waits and goes ahead once the claim is released. Cancel merge leaves the second Build ready to review. |
| CV7 | Type "plan this with Codex" in a conversation. | A Codex planner starts at once, with no card or question, and its row shows in that conversation only. |
| CV8 | With two conversations, go away past the away time while a worker asks. Return to one of them. | Lokkit's message goes only to the conversation you land on. |
| CV9 | Repeat CV4 with Codex as conversation A. | Same result: the claim works for both agents. |

## M10b: The window

**Goal:** the window from the prototype, still in the Signal look.

**What it builds:**

- **The Conversations list.** It lists conversations only, ordered by last activity, with New conversation at the foot. Each row has a "needs you" count. Only rows that need the user add to it, and rows don't move when a worker asks.
- **Rows in the chat.** A worker's row moves to the end only when it turns into something that needs the user; "replied" and "paused" update in place. A row never lands inside the conversation's reply. If the user has scrolled up, the view stays put and a "needs you ↓" marker appears. An answered row stays where it is and reads "answered".
- **Reply.** Each worker row has Reply, which opens a box labelled "Reply to Planner · <title>" or "Reply to Build · <title>". The reply goes to that worker's own session; the conversation's agent isn't involved.
- **The worker modal.** Clicking a row opens the worker in a large modal. A planner's tabs are Chat · Plan · Notes. A Build's are Chat · Plan & tasks · Review, with Stop, Resume and Discard in the header. "Open review" opens the Review tab. A modal never opens another; the native confirmations are the only dialogs above it. Esc or Close returns to the conversation, and ended workers open read-only.
- **Others waiting.** The modal's header shows a quiet count, such as "2 others need you", across all conversations. It opens a bubble listing what waits; the bubble only informs.
- **Approve Build** sits on the planner's row card and in its Plan tab. Both send the same request and lead to the same native confirmation. Plans and notes and the counts carry no Approve.
- **Clear and Restore** move from the Plans pane to the planner's Plan tab, beside Approve Build. The library keeps a read-only list of cleared plans behind "Show cleared (n)".
- **Plans and notes** is a read-only library of every plan and note in the project, and doesn't follow the selected worker. A header button and View → Show and Hide Plans and Notes toggle it at any size. Below a window width of 1,200 px it hides by itself; opened then, it lies over the conversation. At 900 × 600 the conversation keeps about 610 px.
- **Plan changes** ([ADR-0018](../../engineering/decisions/ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)) show on the Build's row, with Approve revision…, Show changes and Dismiss, and in its Plan & tasks tab, with Kept, Added and Removed in words.
- **Sign-in.** A signed-out agent shows in its conversation, with Sign in… and a switch to the other agent.
- **Colour.** Five mode colours become two worker colours: violet for planners, green for Builds. Home's teal, Discuss's blue and Code's orange go, and conversations carry no colour.

**Records it changes:** ADR-0029 (Reply, the modal, and Approve Build leaving the Plans pane). Design specs:

- `ThreadList.md` becomes the Conversations list.
- `Chat.md`: the WorkRow gains Reply and the answered state.
- `PlansPane.md`: the library, show and hide, and the cleared list; Clear and Restore move out.
- `SessionPanel.md`, and `BuildReview.md` inside the modal's Review tab.
- A new spec for the worker modal and its bubble.
- `docs/design/README.md`: the layout, colour and menu.

**Watch for:**

- New pieces use semantic tokens only, and no colour value appears outside `tokens.css` ([design README](../../design/README.md), Token rules). M10d then changes tokens, not components.
- Pointer targets stay at least 24 × 24 px, with the 2 px focus ring, and every state shows in words, never by colour alone (design README, Accessibility).
- Agent text stays plain text ([invariant 10](../../engineering/invariants.md)).
- F6 and ⇧F6 keep working. The plan settles what ⇧F6 does while Plans and notes is hidden; suggested: show it, then focus it.

**Boards:** Main, Reply, Marker, PlannerPlan, BuildReview, Bubble, PlanChange, Revision, WhatNow, BuildNeeds, SignedOut, Confirm, PaneHidden, MinCollapse, Cleared.

**Live check (§22),** at the design README's viewports (900×600, 1200×800, 1280×800 and 1680×1050) in light and dark:

| ID | Step | Expected |
|---|---|---|
| WN1 | Have workers ask in two conversations. | The list is ordered by last activity. Each count is the rows that need you, and no row moves when a worker asks. |
| WN2 | Reply to a planner from its row. | The box names the planner, the answer reaches the planner's session, the conversation's agent gets nothing, and the row reads "answered". |
| WN3 | Scroll up while a worker starts asking. | The view stays put and "needs you ↓" appears; it scrolls to the row. |
| WN4 | Open a planner's row, then press Esc. | A modal with Chat, Plan and Notes; Esc returns to the conversation where it was. |
| WN5 | Choose Open review on a ready Build, then Merge. | The modal opens on Review. Merge's confirmation is the only dialog above it. |
| WN6 | In a modal, choose "N others need you". | A bubble lists them; choosing it switches no worker. |
| WN7 | Approve one Build from its row card and another from its Plan tab. | The same native confirmation both times. Plans and notes has no Approve. |
| WN8 | Clear a draft in its Plan tab, show the cleared list, open the plan and Restore it. | It leaves the library, shows read-only under "Show cleared", and comes back on Restore. |
| WN9 | Hide and show Plans and notes with the button and the View menu. Narrow the window below 1,200 px and open it; then try 900 × 600. | It hides by itself below 1,200 px and opens over the conversation. At 900 × 600 the conversation keeps about 610 px. |
| WN10 | Have a Build propose a plan change. | Its row shows the revision; Approve revision… lists kept, added and removed tasks in words. |
| WN11 | Sign Codex out, then write to a Codex conversation. | The conversation shows Sign in… and Switch to Claude Code. |
| WN12 | Look at every kind of row in both themes. | Planners violet, Builds green, conversations uncoloured, and every state also in words. |

## M10c: Commits

**Goal:** a conversation offers to commit its own edits, and a refused merge lists those offers.

**What it builds:**

- **The offer.** After every turn that changed files, the conversation shows a commit card, a proposal under [ADR-0026](../../engineering/decisions/ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md). It lists the files and a message the conversation wrote, with Commit and Not now. Only the click acts.
- **Committing.** Commit makes Lokkit commit exactly those files, with that message, and the card then reads "Committed <hash> · on main". Not now leaves a Commit button on the card.
- **A shared file.** A file two conversations changed goes in with the first commit. The other offer drops it and says "<file> already went in with <conversation>'s commit <hash>." An offer with no files left reads "Nothing left to commit".
- **A refused merge.** A merge refused for uncommitted changes lists every open offer: the conversation, files, message and its own Commit. They are the same offers as the cards, so committing in either place updates both. Once all are committed, it reads "Everything is committed now. Merge again when you're ready." Committing moves main, so the merge becomes a merge commit, "Merge Build: <title>".
- **Suggested, for the plan to settle:** Lokkit can tell which files a conversation changed by comparing the checkout's changed files when its claim is taken and when it's released.

**Records it changes:**

- Invariant 4: Lokkit commits a conversation's edits only when the user accepts its offer, with the files and message the card showed. Agents still never commit.
- ADR-0026 gains the commit card.
- The conversation's prompt offers to commit its own edits, where it now says never to commit.
- `conventions.md` keeps "An agent never commits": Lokkit commits, on the user's click.

**Where it lands:** `proposals.ts`, `Proposal.tsx`, `git.ts`, `actions.ts` (the merge refusal), `BuildReview.tsx` and `Chat.tsx`.

**Watch for:** the merge rules in [architecture](../../engineering/architecture.md) stay as they are, the refusal for uncommitted changes to tracked files included. Files the user changed by hand belong to no offer, so the refusal still says to commit them with git. Commit only files that are still uncommitted at the click.

**Boards:** CommitOffer, MergeRefused, SharedFile, and the offer in Main.

**Live check (§23):**

| ID | Step | Expected |
|---|---|---|
| CM1 | Ask a conversation for a small edit. | After its turn, a card lists the file and a message. `git status` shows the change uncommitted. |
| CM2 | Choose Not now, then Commit. | `git log` shows one commit with exactly those files and that message; the card reads "Committed <hash>". |
| CM3 | Ask a question that changes no files. | No card. |
| CM4 | Have two conversations change the same file, one after the other. Commit the first. | The second card drops the file and says which commit took it. |
| CM5 | Merge a ready Build while two offers are open. Commit one from the refusal. | The merge is refused and lists both offers. The card in that conversation reads "Committed" too. |
| CM6 | Commit the other offer and merge again. | A merge commit, "Merge Build: <title>", since main moved. |
| CM7 | Change a tracked file by hand, then merge. | Refused. No offer lists the file, and the refusal says to commit it with git. |

## M10d: Clear Glass

**Goal:** the Clear Glass look replaces Signal, in light and dark, with Reduce transparency.

**What it builds:**

- **Tokens.** `src/app/renderer/tokens.css` takes Clear Glass's values, kept to the repository's token rules: primitives and semantic roles, light values in `:root`, and dark ones in `@media (prefers-color-scheme: dark)`. Clear Glass's own `tokens.css` switches on `[data-theme]` with dark first, so translate it rather than copy it.
- **The field and the glass.** The window paints the ambient field (`lk-ambient`), and the three columns and every surface are clear glass on it, never frosted (`blur-glass` stays 0). The glass sits on Lokkit's own background, so no transparent window or vibrancy is needed.
- **Reduce transparency.** `@media (prefers-reduced-transparency: reduce)` turns glass into solid surfaces (Clear Glass README, legibility rule 5). Electron 45's Chromium has the query, which shipped in Chrome 118, and it follows macOS's Reduce transparency setting.
- **Components.** Clear Glass's GlassSurface, Badge, Button, Composer, ConversationRow, WorkerRow, WorkerModal and Alert map onto the components M10b and M10c built. `clear-glass/components/bundle.css` already uses tokens only.
- **The design README.** Clear Glass replaces the Signal direction in `docs/design/README.md`, and its legibility rules join Token rules and Contrast.

**Watch for:**

- `tokens.test.ts` keeps AA contrast in both themes. Add Clear Glass's own checks: text at 4.5:1 or more on its ground, and content showing through a pane under 1.3:1.
- The Worklog chat style stays: dense rows, no bubbles.
- Keep pointer targets at 24 × 24 px or more; Clear Glass's text links, such as "Open its Build", need checking. Motion respects reduced motion.

**Boards:** every board, dark and `Light-*`. Reduced and Light-Reduced show Reduce transparency.

**Live check (§24):**

| ID | Step | Expected |
|---|---|---|
| GL1 | Switch macOS between light and dark. | Lokkit follows with no restart: clear panes on the field. |
| GL2 | Turn on Reduce transparency. | Surfaces turn solid, text stays readable, and the primary button stays distinct. |
| GL3 | Open the worker modal and its bubble. | The scrim dims the window, and nothing readable shows through. |
| GL4 | Check the four viewports in both themes. | No clipped text; three columns at 1200 × 800; Plans and notes hidden at 900 × 600. |
| GL5 | Tab through a conversation and the modal. | The focus ring shows on every control, on glass. |
| GL6 | Run `npm test`. | `tokens.test.ts` passes in both themes. |

## The boards

Every board has a `Light-*` twin in `prototype/boards/`. "Main" is the default state the other boards start from.

| Board | Title | What it shows | Plan |
| --- | --- | --- | --- |
| Main | Conversations · live | Auth refactor: a Build row, a commit offer, a requested Build's card, a planner's question, and counts in the list | M10a, M10b, M10c |
| Reply | Reply from the worker's row | The Reply box under a planner's row | M10b |
| Marker | Needs you ↓ while scrolled up | The marker over a scrolled-up chat | M10b |
| PlannerPlan | Planner modal · Plan and Approve Build | The Plan tab with Approve Build and Clear draft | M10b |
| BuildReview | Build modal · Review and Merge | The Review tab, task by task, with Merge | M10b |
| Bubble | Others need you · bubble | "3 others need you" open over a Build | M10b |
| Start | Empty project · bare composer | "What are we working on?" with the agent picker | M10a |
| StartSent | Empty project · first message sent | The conversation, listed once its first message is sent | M10a |
| PlanChange | Plan change · revision waiting on the Build | Approve revision…, Show changes and Dismiss on the Build's row | M10b |
| Revision | Plan change · the revised plan | Kept, Added and Removed in the Plan & tasks tab | M10b |
| ClaimHolder | Checkout · held by Docs cleanup | The conversation that holds the claim | M10a |
| ClaimWait | Checkout · Release notes waits | "Busy: Docs cleanup is editing." Press Play and it takes the claim about 8 s in. | M10a |
| CommitOffer | Commit offer after a conversation's edits | The card with two files and the conversation's message | M10c |
| WhatNow | Coming back · What now? | Open rows gathered on return, and the conversation's answer | M10a, M10b |
| BuildNeeds | A Build needs you | A Build asking for a staging URL | M10b |
| SignedOut | Agent signed out | Sign in… and Switch to Claude Code in a Codex conversation | M10b |
| MergeRefused | Merge refused | Three offers, each with its own Commit | M10c |
| Confirm | Approve Build · macOS confirmation | The sheet: plan, tasks, agent, base branch, worktree, setup command | M10b |
| Reduced | Reduce transparency | Main with solid surfaces | M10d |
| PaneHidden | Plans and notes hidden · full size | The header's Show plans and notes | M10b |
| MinCollapse | 900 × 600 · Plans and notes hidden | The smallest window: Plans and notes hidden by itself | M10b |
| SharedFile | Shared file: the first commit takes it | An offer that lost a file to an earlier commit | M10c |
| Cleared | Cleared plan, and Restore in the Plan tab | A cleared plan's row and the cleared list | M10b |

The images show each board's opening state. Some boards change when played: the prototype's notes in `prototype/canvas.json` say how.

## For the roadmap

Proposed entry, which M10a's docs task adds to `docs/roadmap.md`:

```markdown
### M10 — Conversations and Clear Glass

- **Goal:** several conversations, each coordinating its own planners and Builds, replace Home, Discuss and Code. Workers open in a modal, a conversation offers to commit its own edits, and Clear Glass replaces Signal. Approve Build, Merge and accepting a commit stay the user's clicks.
- **Decided by you on 2026-12-19:** four plans, in order, each planned in the pinned copy after the previous one merges. M10a: conversations. M10b: the window. M10c: commits. M10d: Clear Glass. Design and handoff: [workflow redesign](research/workflow-redesign/README.md).
```

## Sources

- The design work, on claude.ai and private to the user: [design doc](https://claude.ai/artifact/NaH9gaC2oskpJancAvLSzX), [prototype](https://claude.ai/artifact/LmM1hbUztmnv7e5y5jp11h), [Lokkit Clear Glass](https://claude.ai/artifact/5N6jFcdJa6by6PvUupqYri).
- This repository: [roadmap](../../roadmap.md) (Rules, M9), [dev-workflow](../../engineering/dev-workflow.md) (the pinned copy, state versions), [invariants](../../engineering/invariants.md), [architecture](../../engineering/architecture.md) (the merge rules), [traps](../../engineering/traps.md), [design README](../../design/README.md) and the [live-session checklist](../../checklists/live-sessions.md).
- Chrome: [CSS prefers-reduced-transparency](https://developer.chrome.com/blog/css-prefers-reduced-transparency), available from Chrome 118.

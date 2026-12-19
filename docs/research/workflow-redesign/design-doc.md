# Lokkit workflow redesign

> Exported on 2026-12-19 from the Claude doc "Lokkit workflow redesign" (revision 29). The doc on claude.ai is the living copy; this file is the copy the planner reads. Start with [README.md](README.md).

Dec 17, 2026 · @Peter

## Summary

Lokkit becomes a set of conversations, each coordinating its own workers. You talk to a conversation, it hands work to planners and Builds, and whatever needs you comes back into that conversation.

It covers feel and workflow first. A new look, Clear Glass, replaces Signal in the last of four plans (see Build plan).

- **Models:** T3 Code’s sidebar of threads, where each thread is a coordinator in the style of Infinitary’s first mate, delegating to workers.
- **Kept:** three columns, the Worklog chat style, colour by kind of work, and Approve Build and Merge as the user’s own clicks.
- **Builds on:** M9a to M9c (Home, its work rows, and “What now?”).

## The window

![You work in a conversation; its workers report back into it (Lokkit's window · three columns)](window-diagram.png)

The window keeps three columns, each with one job.

- **Left, Conversations:** live and past conversations, ordered by last activity, each row with a “needs you” count, and New conversation at the foot. Rows don’t move when a worker asks something; the count shows it.
- **Centre, the selected conversation:** its chat, its workers’ rows and its composer.
- **Right, plans and notes:** every plan and note in the project, as a read-only library. It doesn’t change with the selected worker.

A worker’s details open in a modal (see The worker modal), so no column switches to show them.

### Small windows

Plans and notes is the column that gives way when the window is small.

- A Plans and notes button in the conversation’s header shows or hides it at any window size. The View menu has Show and Hide Plans and Notes too.
- Below a window width of 1,200 px it hides by itself, so the 1200 × 800 check size keeps three columns. The left list, Plans and notes and the gaps take about 640 px, and worker rows wrap once the conversation is narrower than about 550 px.
- Opened while the window is that narrow, it lies over the right side of the conversation instead of squeezing it.
- At the smallest window, 900 × 600, the conversation keeps about 610 px and worker rows stay on one line.
- Not chosen: three columns with a narrow left list. It left the conversation about 424 px wide, and worker buttons wrapped onto two lines.

## Conversations

A conversation discusses, delegates to workers, and makes small edits in the checkout. It replaces Home, Discuss and Code, so there are no modes to pick.

| Kind | Started by | Runs in | Colour |
| --- | --- | --- | --- |
| Conversation | You, with your first message | Your checkout, editing under a claim | None |
| Planner | A conversation’s handoff | Your checkout, reading only | Violet |
| Build | Your Approve Build | Its own worktree | Green |

### Starting

- A project with no conversations, and New conversation (File → New Session), show a bare composer.
- The composer has an agent and model picker that starts on the project’s default.
- The conversation is created, and its agent started, when the first message is sent. Only then does it appear in the left list.
- There is no cap on live conversations for now. Each runs its own agent process; past ones end and can be resumed.

### Kept apart

- Several conversations can be live at once.
- Each one sees and shows only the workers it started, in its chat and in what `get_work` returns to it.
- Lokkit records which conversation started each planner, and so each Build.

### Editing the checkout

- Before editing, a conversation claims the checkout from Lokkit. If another conversation holds it, the answer is “Busy: \<conversation> is editing”.
- The claim is released however the turn ends: finished, stopped, failed or with the agent’s process gone. A merge waits only while a claim is held.
- Lokkit can’t see a write as it happens (no hooks, full access, ADR-0022). The claim relies on the agent’s prompt, like every mode rule.
- The claim tool grants a lock and nothing else. It approves, merges and starts nothing.
- A conversation offers to commit the small edits it made, and nothing is committed until you accept. Lokkit refuses a merge while tracked files have uncommitted changes, so a merge after a conversation’s edit fails until the edit is committed.
- When a merge is refused for uncommitted changes, the refusal lists each conversation’s offer with its files, message and own Commit button. They are the same offers as the cards in the conversations, so committing in either place updates both. Committing first moves main, so the merge becomes a merge commit instead of a fast-forward.
- The offer is a proposal card that only your click acts on (ADR-0026), and it comes after every turn that changed files. If two conversations changed the same file, the first commit takes it and the other offer says so.

### Handing off to a planner

- Planners start only from a conversation’s handoff.
- A message that asks to plan now (“plan this”, “plan this with Codex”) is the yes. The conversation hands off at once, with no confirmation question or card.
- With no agent named, the planner starts on the project’s planner default.
- After a discussion, the PlanHandoff card works as it does today.

Today’s Home becomes the first conversation and keeps its planners and Builds. Old Discuss, Plan and Code threads are not shown in the new layout.

## When a worker needs you

Anything a worker needs from you shows in two places: as a row in its conversation’s chat, and in the count on that conversation’s row in the left list. They are the same item, so answering in either place settles both.

A worker needs you when it is asking, needs you, has a plan change, has a revision waiting, has requested a Build, or is ready to review.

### Rows in the chat

- A worker’s row moves to the end of the chat only when it turns into something that needs you. “Replied” and “paused” update in place.
- A row never lands inside the conversation’s reply. It waits for the turn to end, then appears below it.
- If you have scrolled up, the view stays put and a “needs you ↓” marker appears.
- Once answered, the row stays where it is, reads “answered”, and does not move again.
- Only rows that need you add to the conversation’s count. Replied and paused update their row and add nothing.

### Replying without opening the worker

- Each worker row has a Reply button. It opens a box labelled “Reply to Planner · \<title>” or “Reply to Build · \<title>”.
- The reply goes straight to that worker’s own session. The conversation’s agent is not involved, as with planner answers today (ADR-0029).

### Approve Build

- Approve Build appears in two places: the card on the planner’s row in the chat, and the planner’s Plan tab.
- The card suits a quick yes. The Plan tab suits approving after reading the plan.
- Both send the same request and lead to the same native confirmation. The right column and the counts carry no Approve.

### Coming back

- On return after the project’s away time, with something changed, Lokkit gathers the open rows under “What now?”.
- Lokkit asks only the conversation you land on what’s next. The other conversations show their counts.

## The worker modal

Clicking a worker’s row opens it in a large modal over the window, so your attention is on that worker. The conversation stays where it was underneath.

| Worker | Tabs | Header actions |
| --- | --- | --- |
| Planner | Chat · Plan · Notes | None |
| Build | Chat · Plan & tasks · Review | Stop, Resume, Discard |

- **Chat:** the worker’s conversation in the Worklog style, with its own composer.
- **Plan:** the draft plan, with Approve Build when the planner has requested one.
- **Review:** the Build’s commits task by task, with Merge and Request changes. “Open review” on a Build’s row opens the modal on this tab.
- **One layer only:** a modal never opens another modal. The native Approve and Merge confirmations are the only dialogs that appear above it.
- **Others waiting:** the header shows a quiet count, such as “2 others need you”, across all conversations. Clicking it opens a bubble that lists what is waiting. The bubble only informs and does not switch workers.
- **Switching:** close the modal (Esc or Close) and pick another worker. You return to the conversation where you were.
- **Ended workers:** they stay in their conversation’s chat with their final state, such as Merged or Discarded, and open read-only in the modal. Plans in the right column link to their Build.
- Clear (on a draft) and Restore (on a cleared plan) sit in the planner’s Plan tab, beside Approve Build. The library keeps a read-only list of cleared plans.

## What this changes

Six decision records, invariants 4 and 5 and most of the design specs change. Approve Build, Merge and accepting a commit stay the user’s clicks, so invariant 1 still holds, with the claim tool added to its list.

| Record | Change |
| --- | --- |
| ADR-0012 Switch to Plan | Removed |
| ADR-0025 Code mode | Removed; small edits happen in conversations under the checkout claim |
| ADR-0026 Proposal cards | SwitchToPlan, SwitchToCode and NewThread go; PlanHandoff, SwitchAgent and SetModel stay |
| ADR-0028 Home | Several live conversations instead of one Home; a checkout claim instead of one writer; the agent starts on the first message, not when the window opens; “plan this” is the yes |
| ADR-0029 Work rows | Rows show only the conversation’s own workers, gain a Reply box and open the worker modal; Approve Build leaves the Plans pane |
| ADR-0030 What now? | Asks only the conversation you land on; `get_work` and `read_conversation` cover only the conversation’s own workers |
| Invariant 4 (commits) | Lokkit commits a conversation’s small edits when you accept its offer; today it never commits what Home or Code changed. Merge and docs setup wait while a claim is held, where today they’re refused while Home is mid-turn |
| Invariant 5 (one writer) | One conversation edits the checkout at a time, under the claim; today at most one Home or Code session runs in it |

- **Design specs:**
  - ThreadList becomes the Conversations list, with a count on each row.
  - PlansPane becomes a read-only library.
  - New pieces: the worker modal, the “others need you” bubble and the composer’s agent picker.
  - Work rows gain Reply.
  - PlansPane hides below a window width of 1,200 px, with a show/hide button in the header and in the View menu.
  - New: the commit offer card in the chat, also listed with its own Commit button in a refused merge.
  - Clear and Restore move from PlansPane to the planner modal’s Plan tab.
- **Colour:** five mode colours become two worker colours, violet for planners and green for Builds. Home’s teal, Discuss’s blue and Code’s orange go.
- **Prompt (`home.md`):**
  - “Plan this” counts as the yes.
  - A rule to claim the checkout before editing.
  - The planner shows as a row in this conversation, not in a thread list.
  - Offer to commit the conversation’s own edits, where today it says never to commit.
- **Tools:** one new tool for the checkout claim, so the tool-count tests change.
- **Data:** `state.json` records the conversations and which conversation started each worker. An older Lokkit may refuse that file, as with state version 4, so the data folder is backed up first.
- **Look:** Clear Glass replaces Signal in `docs/design/README.md` and `src/app/renderer/tokens.css`.

## Build plan

Lokkit builds this itself, from its pinned copy, as milestone M10. It has four plans, each planned after the previous one merges, and every plan ends with an app you can run. The planner’s inputs are in the repository, in `docs/research/workflow-redesign/`.

| Plan | What it builds | Records it changes |
| --- | --- | --- |
| M10a Conversations | Several live conversations replace Home, Discuss and Code. Each owns its workers, and the checkout claim replaces the one-writer rule. Today’s Home becomes the first conversation. The window changes only where it must: the thread list, the bare composer and a merge that waits. | ADR-0012, ADR-0025, ADR-0026, ADR-0028, ADR-0029, ADR-0030; invariants 1, 4 and 5 |
| M10b The window | The Conversations list with counts, worker rows with Reply, the worker modal and its bubble, Plans and notes as a library that hides below 1,200 px, and two worker colours. | ADR-0029 |
| M10c Commits | The commit offer card, the refused merge listing the offers, and the shared-file rule. | Invariant 4, ADR-0026 |
| M10d Clear Glass | The [Lokkit Clear Glass](https://claude.ai/artifact/5N6jFcdJa6by6PvUupqYri) look replaces Signal, in light and dark, with Reduce transparency. | `docs/design/README.md` and the tokens |

Each plan’s first task rewords its records and freezes the design specs it touches, as M9a’s did. M10b and M10c style their new pieces only through tokens, so M10d swaps the tokens and adds the glass surfaces.

Between plans:

1. Review and merge in the pinned copy. A merge never changes the running app.
2. Quit the pinned copy and back up `~/Library/Application Support/Lokkit`. New code can leave the data unreadable to an older copy.
3. Run the plan’s live check on the dev build, started from Terminal.app.
4. Move the pinned copy forward, then plan the next one in it.

## Not decided yet

One question remains open. The clickable prototype is the [Lokkit workflow prototype](https://claude.ai/artifact/LmM1hbUztmnv7e5y5jp11h), in Claude Design.

- What are the claim tool’s name and its refusal text? Proposed: `claim_checkout`, refused with “Busy: \<conversation> is editing.” To settle in M10a’s plan.

**Sources:** [Infinitary repository](https://github.com/infinitary-labs/infinitary-apps) · Infinitary docs: [Cards and decisions](https://docs.getinfinitary.com/cards-and-decisions/), [Tasks and crewmates](https://docs.getinfinitary.com/tasks-and-crewmates/), [The first mate](https://docs.getinfinitary.com/the-first-mate/) · Lokkit’s own docs: `docs/design/README.md` and ADR-0022 and ADR-0026 to ADR-0030, plus invariants 4 and 5 (invariants.md), the merge rules (architecture.md), and the roadmap and dev-workflow notes for the build plan.

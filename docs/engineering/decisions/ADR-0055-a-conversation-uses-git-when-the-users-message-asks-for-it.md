---
id: ADR-0055
title: A conversation uses git when the user's message asks for it
status: Active
date: 2026-12-31
readWhen: touching the git tool, takeGit, holdFor, postSwitch, takeSwitch or postFix in sessions.ts, act, ask, look, answer or #answerFix in gitActions.ts, fixes.ts, moved in offers.ts, startFix, lookAtFix, commitFix, filesOfFix or dropFix in git.ts, git:answer, git:fix, SwitchCard, MergeCard, "Ask the conversation", or rules 1, 4, 5 and 10
---

# ADR-0055: A conversation uses git when the user's message asks for it

## Decision

The user writes "push main" or "switch to map-tiles", and the conversation's agent does it through one tool, `git`. Lokkit runs git. The agent still never does.

**The gate**

- Every action needs a live conversation, in the turn of a message the user sent in Lokkit's window. A turn that Lokkit started gives none, and the tool is refused in Plan and Build. The read without `action` works in any turn.
- **Each action works once for one message.** The check and the mark are one step without a wait, so two calls at once can't both pass. An action that did nothing gives its turn back. An order in the same message still works.
- **It can't know what the message meant.** Lokkit knows that the user wrote, not that they asked for a push. That is the agent's reading. So each action that worked is a line in the chat with the user's own words.

**One path**

- The tool goes through the same `GitActions` functions as the window, with the same checks and one git action at a time for each project. `commit` takes only files that Lokkit lists as uncommitted, and its commit names the conversation. A branch must exist, or pass git's own name check.
- **Busy in place of waiting.** The window's switch, commit and pull wait for the checkout. The tool's answer Busy at once and join no line. A push needs no checkout.
- **45 seconds.** The tool has answered by then. A longer action goes on, the answer says "Lokkit is still at it", and its end is a line in the chat, also when it is a refusal.
- Stop ends what that conversation asked for as Cancel does, and starts nothing that hadn't begun.

**Lokkit's hold under a conversation's own claim**

- A conversation that has the checkout may still ask. Lokkit then holds it on top of the claim, and the claim stays. If the turn ends during the move, the claim ends, the hold doesn't, and what the turn changed is worked out only after the move.
- **What a switch or a pull itself left uncommitted isn't the conversation's edit.** The claim learns only that. The conversation's earlier edits stay in its commit offer.

**The switch card**

- When open work would have to wait for the branch being left, nothing is switched and a card asks. Lokkit holds the exact switch and the work the card shows. The click sends the card's id and yes or no.
- The click is the window's own switch, so it may wait for the checkout. If other work is open by then, nothing is switched and the card shows the new rows.
- A new message, a new card, a switch of agent, a close or a quit ends it as "Not switched". A click that is being carried out is finished first.

**A pull that clashes: the fix**

1. "Ask the conversation" on the clash only writes the request in the message box. The user sends it.
2. `pull` with `fix` starts the merge in a worktree of its own on `lokkit/pull-<id>`. The project folder isn't touched. The record is saved before the folder is made.
3. The agent edits there and calls `fixed`. Lokkit takes everything in that folder as one tree, checks that tree, and commits that tree on its own branch, with both sides as parents.
4. A card shows every file that clashed, also those taken whole from one side, and any other file the agent changed. Commit moves the user's branch forward to that one commit, as a pull does. Throw away removes the folder and the branch.

- **A clash without markers has to be decided.** A binary file, or one that a side deleted, has none, and would pass as the user's side. `fixed` is refused until the agent changed or deleted it, or named it in `files`.
- **Agent settings files are never merged.** A clash in one is refused before anything is made, and the panel keeps the line about Terminal. One that the agent changes in the folder goes back to how git merged it.
- One open fix at a time for each project. A correction makes a new commit and a new card, and the earlier card is over.
- If the branch moved, another branch is checked out, or a file is in the way, the click moves nothing and the card says what helps.

**A restart**

- A switch card and a fix that wasn't finished are over. The fix's conversation gets a line. Its folder and branch go.
- A finished fix keeps its card. If its commit is in the branch already, it counts as committed.

Rules 1, 4, 5 and 10 were approved with the handoff on 2026-12-30 ("Approve all of it"). These details of it are defaults that the user hasn't confirmed one by one:

- **D4:** a commit, a pull and a switch wait while a conversation edits. The tool doesn't wait: it answers Busy.
- **D5:** a file that git ignores counts as in the way.
- **D7:** Lokkit checks the remote before each push and pull.
- **D10:** after "Merge it, then push" the conversation merges, and may say that the user can ask for the push.
- **D12:** a clash is fixed in a folder of its own, never in the project folder.

## Why

- **The gate is code, not wording.** A plan, a file, a page and a tool's answer can all hold "now push". None of them is a message from the window.
- **One path,** because two would drift apart, and the window's is the one that was tried against real repositories.
- **No waiting, and 45 seconds,** because Lokkit's relay gives up after 60 and tells the agent that nothing was saved. A push may take 10 minutes.
- **A folder of its own for the fix.** Conflict marks in the project folder would be in the way of every open conversation.
- **The commit is made before the click,** so that the card stands for exactly one commit. An edit that comes later can't slip in.

**Different from the handoff,** in the approved plan:

| Handoff | Here | Why |
|---|---|---|
| The tool answers when the action is done | Within 45 seconds; the end is a line in the chat | The relay's limit |
| The claim's fingerprint is taken again after a move | Only what the move left uncommitted is added | Taking it again would drop the conversation's own earlier edits from its offer |
| Lokkit commits the merge at the click | `fixed` commits it on Lokkit's own branch, and the click moves the user's | One card, one commit |
| `fixed` is refused while a marker is left | Also while a clash without markers is undecided | "Yours" would win without anyone choosing |
| The card shows what was changed by hand | Every file that clashed, and any other changed one | The user sees which side won |
| A restart finds the worktree | Only a finished fix is kept | The turn that worked on the other is gone |
| `git:answer` for the card | The same for both cards, and one read, `git:fix` | A fix's changes are too large for every state the page gets |

- Rejected: a phrase list that decides whether a message asks for a push. It would refuse real requests and still miss misreadings.
- Rejected: a card before every push. The user asked for it in their own words a moment before.

## Amends

- [ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md): Lokkit may hold the checkout for the conversation that has it, on top of its claim. A claim's end waits for such a move.
- [ADR-0032](ADR-0032-a-conversation-offers-to-commit-its-own-edits.md): a conversation's edits are also committed when the user's message asks for it. Its offer leaves out what a switch or a pull left uncommitted.
- [ADR-0053](ADR-0053-lokkit-switches-the-project-folder-when-the-user-picks-a-branch.md): a switch can come from a conversation. Open work then asks on a card in the chat.
- [ADR-0054](ADR-0054-lokkit-commits-pushes-and-pulls-when-the-user-clicks-it.md): a commit, a push and a pull can come from a conversation. A clash can be merged without Terminal, except in an agent settings file.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1, 4, 5 and 10), `architecture.md`, `conventions.md`, `traps.md`, `docs/checklists/live-sessions.md` §45
- `docs/design/components/` `ApprovalCards.md`, `GitPanels.md` and `GitPane.md`; `docs/design/reference/git/`

Code:

- `src/mcp/tools.ts` and `src/app/main/tools.ts` (`git`), `src/app/prompts/home.md`
- `src/app/main/sessions.ts` (`takeGit`, `holdFor`, `postSwitch`, `takeSwitch`, `releaseSwitch`, `endSwitch`, `postFix`)
- `src/app/main/gitActions.ts` (`look`, `act`, `ask`, `answer`, `halt`), `offers.ts` (`moved`), `fixes.ts`
- `src/app/main/git.ts` (`startFix`, `lookAtFix`, `commitFix`, `filesOfFix`, `dropFix`), `store.ts` (version 15, `fixes`), `policy.ts`, `handoff.ts`, `api.ts`, `src/app/preload/preload.ts`
- `src/app/renderer/` `ApprovalCards.tsx` (`SwitchCard`, `MergeCard`, `MergeSlot`), `GitPanels.tsx`, `Chat.tsx`, `chat.ts`, `labels.ts` and `App.tsx`

Evidence (tests, with real git, a bare repository in a temp folder as the remote, and fake agents; none reaches a network):

- `api.test.ts`: the tests that start with "ADR-0055"; `fixes.test.ts`; `git.test.ts`: those that start with "fix"
- `gitActions.test.ts`: those that start with "a conversation", "the tool's act" and "the tool's read", and "invariant 1: a switch that leaves open work waiting shows a card…"
- `sessions.test.ts`: "git, rule 5: a turn that ends during the move…" and those that start with "ADR-0055"; `offers.test.ts`: those that start with "git, rule 4"
- `store.test.ts`: "fixes: each step is saved…" and "version 15 round-trips…"; `tools.test.ts` and `policy.test.ts`: the tool list, the prompt and the two cards' events
- `ApprovalCards.test.ts`, `GitPanels.test.ts` and `chat.test.ts`, and `test/ui/composer/git.js` in a browser
- Not checked yet: real agents, GitHub itself, and VoiceOver ([§45](../../checklists/live-sessions.md)). Codex's own limit for a tool's answer wasn't measured.

## Consequences

- Good: "commit this and push" works, and the chat shows what was done and why.
- Good: a clash can be settled without Terminal, and nothing half-merged reaches the user's branch.
- Cost: a card and a line are more to read in the chat than an agent that runs git.
- Bad/risk: an agent that misreads a message can push, and a push can't be taken back.
- Bad/risk: nothing stops an agent that runs git itself, or that edits the project folder in place of the fix's. The answer and the prompt name the one folder, and `fixed` takes nothing from anywhere else.
- Bad/risk: a finished fix blocks another one until the user answers its card.
- Bad/risk: after a reload of the page, a commit that waits shows on its card as not pressed. The Git pane still shows the wait, and a second click is refused.

## Read when

- adding an action to the `git` tool, or another way for an agent to reach git
- changing what a message from the window gives an agent
- changing how a clash is merged, or what a restart does with it

## Supersedes

- None.

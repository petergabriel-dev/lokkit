---
id: ADR-0049
title: One order can cover several pieces of work
status: Active
date: 2026-12-29
readWhen: touching groups.ts, GroupRecord, PieceRecord or Hold in store.ts, order_several, ask_about_piece, stop_order's group, send_back for a piece, Orders' several, ask, answer, retry, #hold, #startPieces or #askWhy, startPiece or revisePiece, goesOn, the PIECE_ messages, group:answer or group:retry, GroupCard.tsx, the places for planners and Builds, or rules 1 and 4
---

# ADR-0049: One order can cover several pieces of work

## Decision

- **One message, one order, 2 to 8 pieces.** `order_several` records a *group*: what was ordered (plan, build, merge), the branch the project folder is on, and each *piece* with its title and one line. It uses up that message's order and its `start_plan`. A piece is new, or names a planner, plan or Build the conversation already has.
- **Each piece has an ordinary order of its own,** with `group` on it. So the wakes, the gates, the line and the merge of a single order do the work here too, and every difference hangs on that one field.
- **Lokkit starts the planners,** one for each new piece, from the conversation's record plus a block that names the piece and the others.
- **Three at a time in a project:** open Builds, plus started pieces that have no Build yet. A piece that is held gives its place up.
- **Trouble holds one piece.** What stops a single order puts a *hold* on the piece: its reason, and a question if there is one. Its order stays open, and nothing goes on with it until the user acts. The others go on.
- **The conversation asks the user** through `ask_about_piece`, on the card and never in the chat. After a hold of Lokkit's own, one fixed message has it find out why first.
- **The answer reaches the agent only through `get_work`,** as the user's words. It gives no order: nothing unverified and no commit whose tests failed merges because of it. It allows one `send_back` without a conflict, or two more corrections, until the conversation's next decision.
- **A project folder that isn't ready holds nothing.** The whole order waits with the reason. Lokkit looks again at the next change in the project, a commit made in Lokkit, or Try again.
- **The line stays one for each project.** A piece that was stuck joins it again at the end.
- **A piece's state is worked out, never saved.** `state.json` version 11 keeps only the records.
- **Decided by the user (2026-12-29):** the answer about a plan may go to that piece's planner; discarding a piece's Build leaves the piece out without asking; the wording of rules 1 and 4.
- **Amended on 2026-12-30 by [ADR-0050](ADR-0050-a-large-feature-has-its-own-branch.md):** the pieces of a large feature can depend on each other and merge into its own branch, and a discarded one is asked about.
- **Amended on 2026-12-30 by [ADR-0051](ADR-0051-single-orders-wait-for-their-branch.md):** a wrong branch or uncommitted files no longer stop a single order either: it waits as a piece does. While a group waits for the folder, it doesn't hold the line.

What differs from the handoff:

- **No saved `kind` or `after` yet.** Every group is of separate pieces. One large feature with parts that depend on each other is a later part, with its approval card and its own branch.
- **No `PIECE_ANSWERED` message.** An answer makes the piece due again, with the same message as before; that message says to read the answer first.
- **One message for every hold,** `PIECE_STUCK`, in place of one for failed tests.
- **A discarded piece is left out,** where the handoff asks first.
- **An answer may go to the planner,** not only to a Build.

## Why

- "Build these three and merge each one" used to take a message for each feature, and the conversation could start only one planner for each.
- One stuck feature shouldn't stop the ones that have nothing to do with it.
- One order for each piece keeps every gate in one place. A second path to a merge would need its own check for each rule.
- Rejected: `take_order` several times in one turn. One message would give several orders, and nothing would say that they belong together.
- Rejected: the agent starts the planners with a tool. Then a tool, not the recorded order, would decide how many sessions run.
- Rejected: saving each piece's state. It could disagree with the plan, the Build or the order it stands for.
- Rejected: ending the order at the first problem, as a single order does. The user would have to order the rest again.
- Rejected: a timer that looks at the project folder.

## Amends

- [ADR-0028](ADR-0028-home-is-a-coordinator-conversation.md): on an order for several pieces, Lokkit starts more than one planner for one message.
- [ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md): an order can cover several pieces; there are seven order tools; an undecided turn is asked about once more before a piece is held; a conversation closed and opened in the same run is asked again.
- [ADR-0047](ADR-0047-lokkit-tells-a-conversation-when-its-work-finishes-or-gets-stuck.md): a piece's saved plan or finished Build isn't told as finished while its order is open, also while it waits for a place.
- [ADR-0048](ADR-0048-builds-ordered-ahead-merge-one-at-a-time.md): for a piece, a problem holds it in place of stopping its order; a held piece, or one whose Build waits for the user, has no place in the line; the answer resets the two corrections.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1 and 4), `architecture.md` ("Orders for several pieces"), `traps.md`, `docs/Overview.md`
- `docs/design/components/` `GroupCard.md`, `OrderLine.md`, `Chat.md`, `SessionPanel.md` and `WorkerModal.md`; `docs/checklists/live-sessions.md` §40

Code:

- `src/app/main/groups.ts`, `orders.ts`, `line.ts`, `actions.ts`, `builds.ts`, `store.ts` (`STATE_VERSION` 11), `sessions.ts`, `notify.ts`, `api.ts`
- `src/app/main/policy.ts` (the `PIECE_` messages, `group:answer`, `group:retry`), `tools.ts`, `src/mcp/tools.ts`, `src/app/prompts/home.md`
- `src/app/renderer/` `GroupCard.tsx`, `work.ts`, `Work.tsx`, `OrderLine.tsx`, `SessionPanel.tsx`, `App.tsx`

Evidence (tests, with fake agents and real git):

- `api.test.ts`: the tests that start with "several, end to end", through the real server, with git's log of main, the saved state and every message each session got. They cover quitting, and a kill with the disk as it was at that moment.
- `line.test.ts`: the tests that start with "pieces"; `orders.test.ts`: those that start with "several" or "pieces"
- `groups.test.ts`: the places and each state of the card; `store.test.ts`: "version 11: files of version 1 to 10 read as 11 with no groups and nothing else changed, and refuse groups"
- `GroupCard.test.ts`, and `test/ui/composer/groups.js` in a browser
- Not checked yet: real agents, and the real app ([§40](../../checklists/live-sessions.md)).

## Consequences

- Good: one message starts several features, and each reaches the branch without another one. The user is asked only about the piece that needs them.
- Cost: each piece is a planner, a Build and at least two turns of the conversation, on the user's own plan.
- Bad/risk: up to eight changes can reach the branch that no person read. The conversation's check and the project's tests stand in for the review, so few tests give little protection.
- Bad/risk: Lokkit can't tell what the message meant. The notice, the card and Cancel order are how a wrong list is caught.
- Bad/risk: three stuck Builds take every place. The user answers, merges or discards one.
- Bad/risk: planners stay open after their plan is saved, so eight pieces can leave eight idle agents.
- Bad/risk: an earlier Lokkit refuses a version 11 `state.json`.

## Read when

- touching what one message may order, or what starts a planner
- adding something that can stop a piece, or a way for one to go on
- touching the card's states, or what is saved for a group

## Supersedes

- None.

---
id: ADR-0047
title: Lokkit tells a conversation when its work finishes or gets stuck
status: Active
date: 2026-12-29
readWhen: touching Orders.look, #tellWork, #covered, workNotice, buildStopped or buildStarted, Sessions.workWake, #wakeable, #untold, the summary mark or the free event, the drivers' onTurnEnd, WORK_CHANGED or WORK_TURN, markTold, recordStop, clearStop, workEvents or the told and stopped fields in store.ts, or get_work's drafts and changed
---

# ADR-0047: Lokkit tells a conversation when its work finishes or gets stuck

## Decision

- **Without an order too:** when a conversation's planner saves a plan, or its Build finishes or needs the user, Lokkit starts one turn in that conversation. Its agent says in a line or two what changed and what the user can do next. Before, only an order did this, so after a clicked Approve Build the user had to ask.
- **What counts:** a planner's current draft, once the planner's turn has ended; a finished Build, by its last recorded commit; a Build's question or proposed plan change; and a Build whose agent stopped by itself. A planner's question alone, a save in the middle of a turn, a close, a quit, a merge and a Discard don't count.
- **Who hears:** only the conversation the work belongs to (`conversationOf`), and only while it is live, idle and has nothing queued. Lokkit never opens a closed one: that work waits until the user opens it. What changed meanwhile is one message, and what no longer stands is dropped.
- **The message is fixed** (`WORK_CHANGED`) and carries no title, id or reason. The agent reads its work with `get_work`, where what this turn is about is marked `changed`. `get_work` now lists saved drafts too. The chat shows one muted notice with the titles as plain text, then the answer; it shows no user message.
- **It gives no authority.** In that turn `claim_checkout`, `take_order`, `start_plan`, `propose` and a change to the connections are refused before they do anything (`WORK_TURN`). `approve_build` and `merge_build` need an open order, as always. The user's own clicks work as before.
- **Merge doesn't wait for it.** The turn can't hold the checkout or a place in its queue, so a confirmed Merge finishes while the answer is still being written.
- **An order comes first.** What an open order is due for gets the order's own message, and no summary, also not after the order ends. An order that isn't due, that only built or that ended silences nothing else.
- **Once, recorded before it is sent.** `state.json` version 9 keeps a receipt on the plan, the Build or its marker: the plan's id, the commit, the marker's time or the stop's id. One write covers the whole message, and then it is sent. A receipt never decides an order.
- **An older project tells nothing old.** Reading a version 1 to 8 file counts its plans, finished Builds and open markers as told. What finishes later is told.
- **A failure is said once.** If the receipt can't be saved, or the agent can't be started again, nothing is sent and the chat says so. Lokkit doesn't try again for the same work until the user writes or opens the conversation again. Newer work gets a try of its own.

## What this doesn't promise

- **Every summary arrives.** If Lokkit ends after the record and before the agent has the message, that one summary is lost. The work, its row, the notification and `get_work` stay.
- **The agent changes no files.** The message asks it not to, and Lokkit refuses the claim. An agent still has full access ([ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md)).
- **A Build was checked.** The message asks the agent to say so when it hasn't.

- **Amended on 2026-12-29 by [ADR-0049](ADR-0049-one-order-can-cover-several-pieces-of-work.md):** a piece's saved plan or finished Build isn't told as finished while its order is open, also while it waits for a place.

## Why

- Peter's handoff for several Builds asked for this as its first part: work that finishes or gets stuck shouldn't wait until the user asks.
- A write and a message can't be one step. Peter chose losing a summary in a crash over paying for the same one twice.
- [ADR-0030](ADR-0030-home-regathers-open-work-and-lokkit-asks-home-whats-next-on-return.md) kept Lokkit's turns away from a ready Build because any turn blocked Merge then. Since [ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md) only a claim does, so a turn that can't claim is safe.
- Rejected: a poll or a timer. Lokkit already hears each event.
- Rejected: titles or reasons in the message. Other agents wrote them (rule 10).
- Rejected: one message for each event. It would spend a turn on each.
- Rejected: trying a failed one again on a timer. It would repeat the error.

## Amends

- [ADR-0030](ADR-0030-home-regathers-open-work-and-lokkit-asks-home-whats-next-on-return.md): its reason that a conversation's turn would block Merge no longer holds. What it decides stays: on a return, the message is still skipped while a Build is ready to review.
- [ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md): Lokkit now messages a conversation without an order too. Orders themselves are unchanged.

## Affects

Docs:

- `docs/engineering/architecture.md`, `traps.md`, `docs/Overview.md`
- `docs/design/components/Chat.md` ("Finished and stuck work"), `docs/checklists/live-sessions.md` §38

Code:

- `src/app/main/store.ts` (`told`, `stopped`, `workEvents`, `markTold`, `recordStop`, `clearStop`, `STATE_VERSION` 9)
- `src/app/main/orders.ts` (`workNotice`, `#tellWork`, `#untold`, `#covered`, `buildStopped`, `buildStarted`)
- `src/app/main/sessions.ts` (`workWake`, `#wakeable`, `summary`, `unwakeable`, `free`), `claude.ts` and `codex.ts` (`onTurnEnd`), `api.ts`
- `src/app/main/policy.ts` (`WORK_CHANGED`, `WORK_TURN`), `tools.ts` (`get_work`, `ACTS`), `src/mcp/tools.ts`, `src/app/prompts/home.md`

Evidence (tests, with fake agents; the merges use real git):

- `api.test.ts`:
  - "told: the user's Merge finishes while the conversation is still writing its summary: a Build started with Approve Build, over real git", and the same with "an order that only builds"
  - "told: during a summary turn a merge still waits for a conversation that really holds the checkout, can be canceled, and is refused once the Build is no longer at the reviewed commit"
  - "told: Lokkit started again from disk tells what finished while the conversation was closed, once; what it recorded isn't told again, sent or not, and stays in get_work"
  - "told: Lokkit started again on a project from before version 9 wakes a reopened conversation for its open order, and tells nothing old"
- `orders.test.ts`: "told: what changes together is one message for each conversation, in one save, in every project"; "told: what an order is due for gets the order's message only, before other work, and no summary after the order ends, however it ends"
- `sessions.test.ts`: "told: the summary turn never takes the checkout or a place in its queue, even with the user's next message waiting; that message's own turn has its ordinary rights"; "told: a receipt that can't be saved sends nothing, says so once, and isn't tried again for the same work until the user writes; other work is"
- `store.test.ts`: "told: a version 5 to 8 file reads as 9 with its plans, finished Builds and open markers told, writes nothing on read, and tells what finishes later"
- `tools.test.ts`: "told: in the turn that tells the user what changed, no tool claims, takes an order, starts a plan or shows a card, before anything of it runs; the reads and an order's own tools stay"
- Not checked yet: a real agent's answer, and the notice in the real app ([§38](../../checklists/live-sessions.md)).

## Consequences

- Good: the user hears that a Build is ready, whether it was checked and what to do next, without asking.
- Good: no new tool, window request or permission.
- Cost: each message is one turn on the user's plan with that agent.
- Bad/risk: an earlier Lokkit refuses a version 9 `state.json`.
- Bad/risk: a summary can be lost in a crash, as above.

## Read when

- touching what counts as finished or stuck, who hears of it, or when
- adding a turn that Lokkit starts, or a tool that such a turn could call
- touching what a conversation was told, or the next version of `state.json`

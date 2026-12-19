---
id: ADR-0031
title: Conversations replace Home, Discuss and Code, and one edits the checkout at a time under a claim
status: Active
date: 2026-12-19
readWhen: changing conversation startup, worker ownership, checkout claims, merge or docs setup
---

# ADR-0031: Conversations replace Home, Discuss and Code, and one edits the checkout at a time under a claim

> 2026-12-20, approved by the user with the M10c plan ([ADR-0032](ADR-0032-a-conversation-offers-to-commit-its-own-edits.md)): a conversation now offers to commit its own edits, and Lokkit commits them on the user's Commit. That replaces this record's "Users still commit conversation edits themselves" (Consequences); they still may, with git. Commit waits for the claim like merge and docs setup, with Cancel, and Lokkit holds the checkout while it commits. A fresh claim is fingerprinted before `claim_checkout` answers, and its release is reported once (`SessionEvents.released`), however the turn ends. Evidence: `offers.test.ts` ("M10c T5: commit waits for a held claim, commits under the hold, releases in finally, and Cancel leaves the offer unchanged") and `sessions.test.ts` ("M10c T5: claim says fresh only on a new grant; released fires once per claim, however the turn ends").

## Decision

- 2026-12-19, approved by the user with the M10a plan. A project can run any number of conversations (internal id `home`). Sending the first message creates and names one and starts its agent. Opening a project starts nothing.
- Only a conversation's handoff starts a planner. “Plan this” is consent. The planner's `startedBy` identifies the conversation for its plans and Builds, worker reads and rows.
- Before editing, call `claim_checkout`. One conversation holds the checkout until the turn finishes, stops or fails, or the process or session ends or is replaced. The claim grants no approval. A refused caller ends its turn; Lokkit tells it once when free. Serve waiters in order, giving merge and docs setup priority. Both wait cancelably and hold the checkout while running.
- State v5 gives the most recent Home each unmerged, undiscarded Build, requested draft and corresponding planner. Without a Home the first new conversation adopts them. Keep other historical work hidden, not deleted.

## Why

The user's decisions of 2026-12-19 and the [workflow design](../../research/workflow-redesign/design-doc.md) allow parallel discussion without competing edits. An open claim call would hit the relay's 60-second limit. Putting conversations ahead of a waiting merge delays confirmed work. Adopting all old threads would bring unrelated history into the conversation.

## Affects

Docs:

- `docs/engineering/invariants.md`
- `docs/design/components/SessionPanel.md`
- `docs/design/components/ThreadList.md`

Code:

- `src/app/main/store.ts`, `src/app/main/sessions.ts`, `src/app/main/actions.ts`
- `src/app/main/tools.ts`, `src/mcp/tools.ts`, `src/app/prompts/home.md`
- `src/app/renderer/App.tsx`, `src/app/renderer/work.ts`

## Consequences

A claim is a prompt rule, not a filesystem sandbox. Users still commit conversation edits themselves. Older copies refuse v5.

## Evidence

- Migration, `store.test.ts`: "M10a T3: versions 1 to 4 read as 5 without loss; startedBy comes only with version 5"; "M10a T3: the latest Home adopts open Builds, requested drafts and their planners, and nothing else"; "M10a T3: a project's first conversation adopts its open work; a second adopts nothing"; "M10a T3: startedBy is checked: a plan thread only, naming a home thread, and never changed once set".
- Startup:
  - `sessions.test.ts`: "M10a T6: a conversation is saved by its first message and named from it; a rename is kept"; "M10a T6: two conversations run in one checkout, in both orders, and neither start nor resume is refused for the other"; "M10a T6: a handoff's planner carries its conversation in the session, the saved thread and the window's push"; "M10a T12: the first message starts the agent and is the first user turn; a refused, failed or signed-out start saves no thread and no log".
  - `policy.test.ts`: "M10a T4: a window starts only a conversation; no request, menu or card names Discuss, Code or a mode switch"; "M10a T12: session:start takes exactly an agent and a message, with a model and an effort in their checked forms".
  - `App.test.ts`: "M10a T12: no agent starts on open: the latest conversation is selected as past, and with none the bare composer shows".
- Claims, `sessions.test.ts`: "M10a T7: one conversation holds the checkout; a second is refused by name, and the first's second claim in its turn is granted"; "M10a T7: the claim is released when the turn finishes, is stopped, fails, when the process ends, and when the session is closed or switched"; "M10a T7: a waiter in a turn is told when its turn ends; one that ended is dropped; one that doesn't claim hands on to the next"; "M10a T7: on release a waiting merge goes before a waiting conversation, and waiters are told in order, one at a time"; "M10a T7: NFR a claim answers in under 50 ms and a waiting merge starts within 1 s of the release".
- Tool boundary and worker reads, `tools.test.ts`: "invariant 1: agents get exactly these twenty-one tools, each with a handler, and none that approves, merges, discards, switches or commits"; "M10a T8: claim_checkout is refused in Plan and Build, and reaches nothing there"; "M10a T9: get_work lists only the calling conversation's Builds, planners and Build requests"; "M10a T9: read_conversation reads a planner or a Build of its own conversation under the fixed record line, and refuses another conversation's".
- Waiting actions:
  - `actions.test.ts`: "M10a T10: a merge confirmed while a conversation holds the claim waits, then merges the shown commit under Lokkit's hold, released in finally"; "M10a T10: Cancel merge while waiting changes nothing and leaves the Build ready; a closed window cancels its waits"; "M10a T10: docs setup waits and cancels the same way".
  - `App.test.ts`: "M10a T15: a waiting merge shows its title, who is editing and Cancel merge, with Merge and Request changes disabled; Cancel sends the one request for that Build".
- The prompt, `policy.test.ts`: "M10a T11: the conversation's prompt names claim_checkout before any edit, plan this as the yes, the planner as a row here, and its own workers; it keeps start_plan's once per message, never commits, and names no Build tool".
- Live: §21 of the live-session checklist, CV1 to CV12, run by the user after the merge.

## Read when

- Changing conversation startup, worker ownership, checkout claims, merge or docs setup.

## Supersedes

- [ADR-0025](ADR-0025-code-mode-edits-the-users-checkout-without-a-build.md)

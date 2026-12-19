---
id: ADR-0031
title: Conversations replace Home, Discuss and Code, and one edits the checkout at a time under a claim
status: Active
date: 2026-12-19
readWhen: changing conversation startup, worker ownership, checkout claims, merge or docs setup
---

# ADR-0031: Conversations replace Home, Discuss and Code, and one edits the checkout at a time under a claim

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

- Migration: added in task 3. Startup and claims: added in task 6 and added in task 7.
- Tool boundary and worker reads: added in task 8 and added in task 9. Waiting actions: added in task 10.

## Read when

- Changing conversation startup, worker ownership, checkout claims, merge or docs setup.

## Supersedes

- [ADR-0025](ADR-0025-code-mode-edits-the-users-checkout-without-a-build.md)

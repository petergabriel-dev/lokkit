---
id: ADR-0052
title: A single order remembers its branch, and waits for it
status: Active
date: 2026-12-30
readWhen: touching homeBranch or OrderRecord.branch in store.ts, takeOrder, approveOrdered, mergeOrdered, waitsText or advance in actions.ts, recheck, later, the folder marks or a turn that decides nothing in orders.ts, away in line.ts, folder in builds.ts, the order phases away and dirty, the orderFolder notification, last:set, or rules 1 and 4
---

# ADR-0052: A single order remembers its branch, and waits for it

## Decision

- **An order to build keeps the branch it was given on.** `take_order` reads the project folder's branch once, and the order records it (`OrderRecord.branch`, `state.json` version 13).
- **Once there is a Build, its base branch decides.** So an order only to merge records no branch, and an older order with a Build waits too. `homeBranch` in `store.ts` is the one place that says which branch an order waits for.
- **A project folder that isn't ready makes the order wait.** Before a Build starts, that means another branch. Before a merge, another branch or tracked files that aren't committed. Nothing is started from, updated for or merged into another branch meanwhile, and the order goes on by itself once the folder is ready.
- **What still stops the order:** failed tests, a task marked unverified, two sides that contradict each other, a conflict on "merge it", an update git refuses, as many open Builds as Lokkit allows, and a turn that decides nothing about work that is due.
- **A waiting order never holds the line.** It stands last, unless Lokkit is at work on it or its agent is fixing it. Orders for the branch that is checked out go ahead. This also goes for groups and whole features.
- **Orders look at the folder when something happens, with no timer of their own:** a change in the project, the end of a turn, a commit made in Lokkit, Try again, and each time Lokkit's window gets the focus or a tab is chosen. The Git pane (ADR-0051), which reads the folder while it's in sight, calls the same `recheck` when it finds a change. One look is one `git status` for each branch that orders wait for, and none without such an order.
- **The user sees it, the conversation isn't messaged.** The order line says "Waits until you're back on ‹branch›" or "Waits until the files on ‹branch› are committed", the row says "Waiting for you", and one notification is sent for each wait. If the conversation tries anyway, the tool's answer says that the order stays open.
- **An order without a branch behaves as before:** given with a detached HEAD, outside a git repository, for a piece of a large feature that isn't in its base branch, or before version 13 without a Build.
- **The user's own Merge doesn't change.**

This replaces a part of what the user decided on 2026-12-29 for [ADR-0048](ADR-0048-builds-ordered-ahead-merge-one-at-a-time.md): that uncommitted files and the wrong branch stop a single order. The Git handoff and its split into pieces, which the user approved on 2026-12-30, are newer.

## Why

- Switching branches is ordinary work, not a problem with the order. After a stop, the user had to find it and give the same order again.
- Before this, an order given on main could start its Build from whatever branch was checked out when the plan was saved.
- Pieces of a larger order already waited for the folder ([ADR-0049](ADR-0049-one-order-can-cover-several-pieces-of-work.md)). A single order now uses the same marks, so there is one way to wait.
- Rejected: stop, as before. It costs the user a message for something that solves itself.
- Rejected: Lokkit switches the branch by itself. The folder is the user's, and may hold work.
- Rejected: merge without the project folder. git would move a branch that the user may have checked out, or the merge would need a folder of its own.
- Rejected: a timer for orders, or a file watcher. The user comes back to Lokkit's window anyway.
- Rejected: a message to the conversation as the wait starts. It costs a turn each time and says what the line already shows.

## Amends

- [ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md): an order also holds a branch, and a turn that decides nothing doesn't stop an order that waits for the folder.
- [ADR-0048](ADR-0048-builds-ordered-ahead-merge-one-at-a-time.md): uncommitted files and the wrong branch no longer stop an order, and what waits for the folder stands last in the line.
- [ADR-0049](ADR-0049-one-order-can-cover-several-pieces-of-work.md): the wait for the folder is no longer for pieces alone, and a group that waits for it no longer holds the line.

## Affects

Docs:

- `docs/engineering/architecture.md` ("Orders", "The line", "Orders for several pieces"), `invariants.md` (tests under rules 1 and 4 only), `traps.md`, `docs/Overview.md`
- `docs/design/components/` `OrderLine.md`, `Chat.md`, `PlansPane.md` and `WorkerModal.md`; `docs/design/reference/git/images/`; `docs/checklists/live-sessions.md` §39.5

Code:

- `src/app/main/store.ts` (`STATE_VERSION` 13, `OrderRecord.branch`, `homeBranch`), `orders.ts` (`take`, `later`, `recheck`, `views`), `actions.ts` (`takeOrder`, `approveOrdered`, `mergeOrdered`, `advance`), `line.ts` (`away`), `builds.ts` (`mergePreflight` and `merge` report `folder`), `tools.ts`, `api.ts` (`last:set`), `notify.ts` (`orderFolder`), `policy.ts` (`OrderPhase`, `OrderView`)
- `src/app/renderer/` `OrderLine.tsx`, `labels.ts` and `work.ts`

Evidence (tests, with fake agents and real git):

- `api.test.ts`: "invariants 1 and 4: "build it and merge it" given on main, end to end: …", also with Lokkit started again from disk at each wait; "an open order from a version 12 state.json: with a Build it waits for the Build's branch; without one it starts where the project is, as before"
- `line.test.ts`: the tests that start with "waits for its branch"; "while one order waits for main, an order for the other branch, another conversation's order and a large feature's piece each go ahead"; "invariant 1: Cancel order while it waits for its branch ends it; after the switch back nothing is asked, started or merged"
- `orders.test.ts`: the tests that start with "waiting for the folder", with the reads of the folder counted
- `actions.test.ts`: "invariant 4: an order's Build starts only from the branch it was given on: …"; `store.test.ts`: the tests that start with "version 13" or "homeBranch"
- `OrderLine.test.ts`, `labels.test.ts`, `work.test.ts`, and `test/ui/composer/orders.js` in a browser
- Not checked yet: real agents, and the real app ([§39.5](../../checklists/live-sessions.md)).

## Consequences

- Good: the user can work on another branch while an order is open, and never gives the same order twice for that.
- Good: a Build never starts from a branch the user didn't order it on.
- Cost: up to one `git status` for each such branch at each look.
- Bad/risk: Lokkit sees a switch made in a terminal only at its next look, so the line can be out of date until its window gets the focus or the Git pane reads again.
- Bad/risk: a branch that was renamed or deleted never comes back. The order waits until the user presses Cancel order. The line names the branch.
- Bad/risk: the marks live in memory. As a conversation opens after a restart, it can be asked once in vain about a saved plan or a "merge it". Nothing is started or merged, and the order then waits. The line looks at the folder first, so a Build given ahead isn't asked about in vain.
- Bad/risk: the notification can come again after a restart, for the same reason.
- Bad/risk: an earlier Lokkit refuses a version 13 `state.json`.

## Read when

- touching when an order starts, merges, waits or stops
- adding a reason for an order to wait, or something that looks at the project folder
- adding a field to an order, or a phase to the order line

## Supersedes

- None. It replaces one point of ADR-0048 (above).

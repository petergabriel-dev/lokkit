---
id: ADR-0048
title: Builds ordered ahead merge one at a time, each brought up to date first
status: Active
date: 2026-12-29
readWhen: touching line.ts, Orders.look, the order phases, actions.ts' advance, update, fix, sendBack or mergeOrdered, Builds.update or changesDone, git.ts' startUpdate, undoUpdate, leftoverMarkers, commitAll, commits or fastForward, pendingUpdate, followUps' update, setupDue, pendingChange.by or sentBack in store.ts, send_back, get_work's from and conflicts, or rules 1, 4 and 5
---

# ADR-0048: Builds ordered ahead merge one at a time, each brought up to date first

## Decision

- **One line per project.** Orders to merge that were given before the Build was finished merge one after another. At most one Build is updated, checked, tested or merged at a time.
- **Up to date first.** Before the check, Lokkit merges the tip of the Build's base branch into the Build's worktree and commits it there. The check and the tests cover the combined code, and the merge that follows is only ever a fast-forward to the commit that was checked. If the branch moves again, the Build goes back to the line.
- **The Build fixes its own conflict.** The agent that wrote the code continues its own conversation with one fixed message, and reads the files through `get_build`. It never runs, commits or aborts the merge. The same decision number on both sides counts as a conflict.
- **The conversation checks the fix,** and compares each conflicted file with both parents of the update commit. `send_back { plan, note }` returns a wrong fix, **at most twice for one order**. The third time the order stops and the user is told.
- **A closed conversation doesn't block the line.** An order holds it only while its conversation is open, or while its Build's agent is at a fix. Otherwise the next one goes ahead, and this Build is updated again when its turn comes. The handoff had the line wait; that suits one group, but here the orders can belong to different conversations.
- **Updates are kept in `followUps`,** each with its `update`, not in a list of their own as in the handoff. One ordered list keeps the last recorded commit, what was told, the Discard count and the repair's numbering right without comparing times.
- **Review shows an update with `--remerge-diff`,** in place of the handoff's `--cc`, which prints nothing when a Build kept only its own side.
- **Saved before each git step** (`state.json` version 10): `pendingUpdate`, `setupDue` and `sentBack`. Quitting at any step loses no work and merges nothing twice.
- **What still stops the order:** failed tests, a task marked unverified, two sides that contradict each other (the agent calls `needs_user`), uncommitted files, the wrong branch, and an update git refuses.
- **What doesn't change:** "merge it" on a finished Build, the Merge button and an order to build only.
- **Decided by the user (2026-12-29):** two corrections at most, what still stops the order, version 10 for this part, and the wording of rules 1, 4 and 5.

- **Amended on 2026-12-29 by [ADR-0049](ADR-0049-one-order-can-cover-several-pieces-of-work.md):** a problem holds one piece in place of stopping its order, a held piece has no place in the line, and the user's answer allows two more corrections.
- **Amended on 2026-12-30 by [ADR-0050](ADR-0050-a-large-feature-has-its-own-branch.md):** a whole large feature has one place in the line, after its last piece.
- **Amended on 2026-12-30 by [ADR-0052](ADR-0052-single-orders-wait-for-their-branch.md):** uncommitted files and the wrong branch no longer stop the order, which replaces that part of what the user decided on 2026-12-29. The order waits and goes on by itself, and while it waits it stands last in the line.

## Why

- Two Builds that change the same lines used to end in a stopped order and a conflict for the user to resolve outside Lokkit.
- Two Builds can each pass alone and break each other. Only a check and tests on the combined code find that.
- The agent that wrote the code knows what its side is for. The conversation knows what both were asked for.
- Rejected: updating every finished Build at once. Each merge would make the others old again, and several agents could be at conflicts together.
- Rejected: the conversation fixes conflicts. It must not write in a Build's worktree (rule 5).
- Rejected: a rebase. It rewrites the commits the tasks are ticked with.
- Rejected: a timer or a poll. The line moves on store changes, turn ends, opens and exits.

## Amends

- [ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md): Lokkit merges the base branch into a finished Build's worktree, and the setup command can run there again.
- [ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md): a finished Build can get update commits of Lokkit's, with two parents.
- [ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md): a conflict no longer stops an order given ahead, and there is a fifth order tool.
- [ADR-0044](ADR-0044-lokkit-runs-the-test-command-before-a-merge-ordered-ahead.md): the tests run on the Build brought up to date.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1, 4 and 5), `architecture.md` ("The line"), `conventions.md`, `traps.md`, `docs/Overview.md`
- `docs/design/components/` `OrderLine.md`, `BuildReview.md`, `DiffView.md` and `Chat.md`; `docs/checklists/live-sessions.md` §39

Code:

- `src/app/main/line.ts`, `orders.ts`, `actions.ts` (`advance`, `update`, `fix`, `sendBack`, `mergeOrdered`), `builds.ts` (`update`, `changesDone`, `review`), `git.ts`, `store.ts` (`STATE_VERSION` 10), `sessions.ts`
- `src/app/main/policy.ts` (`FIRST_MESSAGES`, `ORDER_BUILD_READY`), `tools.ts`, `src/mcp/tools.ts`, `src/app/prompts/home.md` and `build.md`
- `src/app/renderer/` `OrderLine.tsx`, `BuildReview.tsx`, `diff.ts`, `labels.ts` and `work.ts`

Evidence (tests, with fake agents and real git):

- `line.test.ts`: the whole line, such as "a conflict goes to the Build that wrote the code, in the conversation's window; the fix is checked, and one agent at most has a conflict"; "a closed conversation's order lets another conversation's Build go ahead, and merges once it's opened"; "quit during the setup command, the fix, the check and the tests: opened again, each is done again from what is saved, and it merges once"
- `api.test.ts`: "the line, end to end: three Builds ordered in three messages finish together and change the same line; …", over the socket with each session's own token
- `builds.test.ts` and `git.test.ts`: the tests that start with "update"
- `store.test.ts`: "version 10: files of version 1 to 9 read as 10 with nothing changed and nothing written, and refuse each field that came with it"
- `BuildReview.test.ts`, with git's own output; `test/ui/composer/orders.js` and `updates.js`, in a browser
- Not checked yet: real agents, and the real app ([§39](../../checklists/live-sessions.md)).

## Consequences

- Good: two Builds that change the same lines both reach the base branch from two orders, with no further message from the user.
- Good: the user can see in Review how each conflict was fixed.
- Cost: each conflict and each correction is a turn of the Build's agent, and each new check a turn of the conversation, on the user's own plan.
- Bad/risk: whether both sides still do what they are for is an agent's judgement. Only tests find some mistakes, and without a test command the agent says whether they passed.
- Bad/risk: a setup command that changes tracked files, such as `npm install` rewriting a lock file, stops the order. `npm ci` doesn't.
- Bad/risk: an earlier Lokkit refuses a version 10 `state.json`.

## Read when

- touching who is next, the update, a conflict's fix or its check
- adding a way to merge, or a step between a finished Build and its merge
- adding a field to `state.json`, or a tool for orders

## Supersedes

- None.

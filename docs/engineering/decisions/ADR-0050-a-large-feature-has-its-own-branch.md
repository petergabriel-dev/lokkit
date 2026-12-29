---
id: ADR-0050
title: A large feature has its own branch, and reaches the base branch as one commit
status: Active
date: 2026-12-30
readWhen: touching Feature or FeatureGroup in store.ts, order_several's feature or group, split:approve, SplitCard, approveSplit, makeFeature, featureFolder, bringIn, reopen, landWhole, runWhole, mergeWhole or removeWhole, a piece's after, a planner's folder, the FEATURE_ messages, a question about the whole, or rules 1, 4, 5 and 10
---

# ADR-0050: A large feature has its own branch, and reaches the base branch as one commit

## Decision

- **The user approves the split once, on a card.** For something too large for one plan, the conversation calls `order_several` with a `feature` (a title and a branch name) and 2 to 8 new pieces, each with the pieces it needs. That is the message's one order, and it starts nothing. The card shows the pieces, what waits for what, and both branches. One click on Approve split starts it, with no second dialog. A message in place of the click closes the card as Not started.
- **The feature has a branch and a folder of its own.** Lokkit makes both at the project's commit: the branch by the name on the card, the folder beside the Builds' as `g-` and 12 hex. The project folder isn't touched until the last merge, so it may have uncommitted work or another branch checked out meanwhile.
- **Pieces are ordinary pieces of an order** ([ADR-0049](ADR-0049-one-order-can-cover-several-pieces-of-work.md)). Only the branch differs: each starts from the feature's branch and merges into it, through the same line.
- **A piece starts once the pieces it needs are in:** merged into the feature, or left out. In an order for plans only, once their plans are saved. Until then it takes none of the three places.
- **A piece's planner runs in the feature's folder,** in Plan, so it reads the code of the pieces before it. Once the feature is in the base branch, or its folder is gone, that planner starts from its record in the project folder.
- **The base branch comes in when it fits.** Before each piece's turn Lokkit merges it into the feature, if that has no conflict. A conflict waits until every piece is in. Then the merged piece that last changed those files opens again, and its agent fixes them in its own conversation. The fix is checked and merged as any piece's.
- **The whole is checked once every piece is in,** with the latest of the base branch in it. Lokkit runs the setup command in the feature's folder, asks the conversation to check, and runs the test command at that exact commit. If the base branch moves in any of these steps, they start again.
- **One merge commit.** Its files are exactly the checked commit's. Its parents are the base branch and the feature. `git revert -m 1` takes the whole feature out again. Then its planners end, and its folder and branch go.
- **Something wrong with the whole is one question about the whole.** The user's answer lets the conversation send one merged piece back. An answer merges nothing by itself.
- **After Cancel order the branch and the folder stay,** with what is merged there. "Finish it" goes on from there, with the same pieces and no new card. So does "merge it" after an order for plans, or for plans and Builds.
- **Ordered without a merge, nothing merges by itself.** The user's Merge on a piece puts it on the feature's branch, and the pieces that need it start then.
- **Decided by the user (2026-12-30):** the split is approved once, on its card. A discarded piece makes the card ask whether to finish without it, the others go on, and nothing reaches the base branch until the answer. After Cancel order the branch and the folder stay, with no button to remove them. The wording of rules 1, 4, 5 and 10.

**A discarded piece** is Lokkit's own question, asked at once and without a turn of the agent: Finish without it, or Build it again. Finish without it leaves the piece out, and the pieces that need it start. Build it again builds the same plan. Any other words go to the conversation, which may have the planner change the plan first.

What differs from the handoff:

| Handoff | Here | Why |
|---|---|---|
| A merged piece keeps its folder until the end (D7) | Its folder goes at its merge. If it must fix something later, Lokkit makes it again at the same place, and the same agent goes on | Less disk space |
| A conflict with the base branch is fixed as soon as it appears | It waits until every piece is in | It is fixed once, and never while other pieces merge |
| `split:decline` | No such request: any message the user sends closes the card | "Reply in your own words" is such a message |
| `kind`, `title` and `branch` in `order_several` | One optional `feature: { title, name }` | One field in place of three |

## Why

- A large feature merged piece by piece leaves the base branch half done, and taking it out again means finding every commit.
- Pieces that build on each other need each other's code before the user wants any of it on the base branch.
- The user decides once, before anything costs a turn, and sees what will run and in which order.
- The conversation can't start one: a click is the user's own yes to exactly those pieces, which no message proves.
- The merge commit is made first, from the files that were tested, and only then does the branch move to it, as a fast-forward. If the base branch has moved meanwhile, git refuses. An ordinary `git merge` would work the files out again.

## Amends

- [ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md): a Build's base branch may be a large feature's, and Lokkit keeps one more worktree for each open one. A merged Build can be open again, in a folder made again at the same place.
- [ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md): `merge_build`, `ask_about_piece` and `send_back` also work on a whole feature. An order that was canceled or was for less goes on after a new message.
- [ADR-0046](ADR-0046-an-email-waits-for-a-click-on-its-own-card.md): approving a split is a third click that counts without a second dialog.
- [ADR-0048](ADR-0048-builds-ordered-ahead-merge-one-at-a-time.md): a whole feature has one place in the line, after its last piece.
- [ADR-0049](ADR-0049-one-order-can-cover-several-pieces-of-work.md): pieces can depend on each other. A discarded piece of a large feature is asked about, where a separate one is left out.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1, 4, 5 and 10), `architecture.md` ("Large features"), `conventions.md`, `traps.md`, `docs/Overview.md`
- `docs/design/components/` `ApprovalCards.md`, `GroupCard.md`, `OrderLine.md`, `Chat.md`, `WorkerModal.md` and `BuildReview.md`; `docs/checklists/live-sessions.md` §41

Code:

- `src/app/main/store.ts` (`STATE_VERSION` 12), `builds.ts`, `git.ts`, `actions.ts`, `orders.ts`, `groups.ts`, `line.ts`, `sessions.ts`, `handoff.ts`, `api.ts`
- `src/app/main/policy.ts` (the `split` event, `split:approve`, the `FEATURE_` messages), `tools.ts`, `src/mcp/tools.ts`, `src/app/prompts/home.md`
- `src/app/renderer/` `ApprovalCards.tsx`, `GroupCard.tsx`, `work.ts`, `WorkerModal.tsx`, `App.tsx`

Evidence (tests, with fake agents and real git):

- `api.test.ts`: the group "a feature, end to end", through the real server, from the user's message to git's log of main. It covers clashes between pieces and with main, failing tests, discards, a cancel in every state, and a kill with the disk as it was at that moment.
- `line.test.ts`, `builds.test.ts` and `git.test.ts`: the tests that name a feature; `store.test.ts`: "version 12: files of version 1 to 11 read as 12 with no features and nothing else changed, and refuse every field that came with it"
- `GroupCard.test.ts`, `chat.test.ts`, and `test/ui/composer/` `split.js` and `groups.js` in a browser
- Not checked yet: real agents, and the real app ([§41](../../checklists/live-sessions.md)).

## Consequences

- Good: one message and one click take a large feature to the base branch, and one revert takes it out.
- Cost: merging is one at a time, with one test run for each piece and one for the whole. Each piece is a planner, a Build and at least two turns.
- Bad/risk: two pieces can merge cleanly and still break each other. Only the project's tests find that.
- Bad/risk: an earlier Lokkit refuses a version 12 `state.json`.

Known limits:

- A canceled feature leaves its branch and folder. The user removes them with git.
- The split can't change once it is approved. Other pieces need a new split.
- git won't check out the feature's branch in the project folder while the feature's own folder has it.
- A piece's planner sees the folder change as other pieces merge. What it reads is always committed code.
- If Lokkit is killed between making the branch and recording the split, the branch and the folder stay, and nothing was started. The next split needs another name.
- If Lokkit is killed right after a merge, while it removes a folder and a branch, they stay behind, as for any Build. The merge stands.

## Read when

- touching where a piece starts, runs or merges
- adding a step between the last piece and the base branch
- touching what a user's click on a card in the chat may start

## Supersedes

- None.

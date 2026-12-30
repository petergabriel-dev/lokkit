---
id: ADR-0053
title: Lokkit switches the project folder when the user picks a branch
status: Active
date: 2026-12-30
readWhen: touching gitActions.ts, switchTo, inTheWay, cantSwitch, printOf or stranded in git.ts, git:switch, the switch in the checkout's wait, onBranch or #message in sessions.ts, branchLine, ThreadRecord.branch, SwitchDialog, useSwitch, or rules 1, 4, 5 and 10
---

# ADR-0053: Lokkit switches the project folder when the user picks a branch

## Decision

- **One request, `git:switch`, and one sequence.** Picking a branch, a branch on the remote only, creating one, "Switch to ‹branch›" on an order and Try again all go through `GitActions.switch`. It is the window's request only: no tool reaches it, and Lokkit never switches by itself.
- **The sequence:**
  1. Refuse what can't work: a merge, rebase, cherry-pick or revert under way, no commit yet, a folder that is no longer on the branch the user left, a taken or refused name, a branch open in another folder, or a commit that is on no branch. A folder that is there already is done.
  2. Files in the way: show them. The user commits them on the branch they are leaving, or cancels.
  3. Open work that would have to wait: list it. The user presses Switch, or stays.
  4. Take the checkout, or wait for it.
  5. Under that hold, check 1 to 3 again, then switch.
- **What is in the way is Lokkit's own question.** An uncommitted, new, deleted or ignored file counts when the other branch would write, change or remove its path. Everything else uncommitted comes along.
- **Lokkit is stricter than git in two cases:** a file the user deleted, and a staged file whose content is already the other branch's. It is also wider: a plain `git switch` overwrites an ignored file. git's own refusal stays the last word, and its line is shown.
- **Commit and switch commits only the files in the way,** only while they hold what the page showed (a print of their contents), and with the message the user typed. It commits no ignored file and no agent settings file. If one is in the way, or no branch is checked out, there is nothing to press but Close.
- **A switch that git stops part-way is put back.** Then `git status` is as before, and Lokkit says that nothing was switched. If the put-back fails, it names the files to check and never says that nothing changed.
- **The warning has one row for each piece of open work:** a Build that goes into the branch being left, ordered work with no Build yet, a large feature, and a planner at work in the project folder. Nothing of it stops: orders wait for their branch ([ADR-0052](ADR-0052-single-orders-wait-for-their-branch.md)).
- **A switch waits for the checkout claim** like a merge or a commit. The pane says for whom, with Cancel. Another pick takes the place of one that waits. After a wait no dialog opens: what turned up is an alert with Try again.
- **Agents hear of it with their next message.** One line stands in front of it: "Lokkit: the project folder is now on ‹branch›. It was on ‹branch›. Read files again before you rely on them." The conversation keeps the branch of its last message (`ThreadRecord.branch`, `state.json` version 14), so a switch in Terminal or a restart is noticed too. The user's row and the record hold only the user's words. `home.md` says that what follows the line is still the user's message. Builds aren't told: they work in a folder of their own.
- **The chat of the conversation in view gets one line,** such as "You switched to map-tiles. Your 3 uncommitted changes came along."

The handoff was approved on 2026-12-30. These details of it are defaults that the user hasn't confirmed one by one:

- **D3:** a planner at work in the project folder is listed in the warning.
- **D4:** a switch waits while a conversation edits.
- **D5:** an ignored file counts as in the way when the other branch has a file at its path.
- **D6:** `lokkit/…` branches stay hidden, and none can be created under that name. A branch open in another folder is shown but can't be picked.

## Why

- **It checks twice** because the first look is for the user and the second is for the files. A switch can wait for minutes, and a dialog can stay open longer. Files are edited and orders are given meanwhile. Only the look under Lokkit's hold says what the switch meets.
- **Stricter than git,** because git brings a deleted file back without a word, and the deletion would be lost.
- **A put-back,** because git leaves files of both branches when a required filter fails, such as Git LFS offline. HEAD then still names the old branch.
- **The claim,** because an agent in the middle of an edit would go on in other files.
- **A line in front of the next message, and no message for it alone.** A message costs a turn for each open conversation, and most have nothing to do. The agent only needs to know before it acts again.
- **No dialog after a wait,** because the user may be typing by then, and a key press could answer it.
- Rejected: `git stash`. It hides work in a list that agents and worktrees share, and putting it back can conflict.
- Rejected: `--force` or `--merge`. The first loses work, the second leaves conflicts.
- Rejected: two requests, for switching and creating. Every check and the wait are the same.
- Rejected: git's test alone, for the two cases above and because its refusal doesn't list every file with its changes.
- Rejected: stopping the orders of the branch being left. They wait already.

## Comes later

- **Piece 4:** committing ticked files, pull and push, and "Show files" on an order line.
- **Piece 5:** a conversation that switches, commits, pulls or pushes when the user's message asks for it, and the card for a switch with open work.

## Amends

- [ADR-0051](ADR-0051-the-git-pane-reads-the-project-folder-and-checks-its-remote.md): the pane no longer only shows. Its rows are buttons.
- [ADR-0052](ADR-0052-single-orders-wait-for-their-branch.md): the order line of an order that waits for its branch has "Switch to ‹branch›".

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 4 and 10), `architecture.md`, `conventions.md`, `traps.md`, `docs/Overview.md`, `docs/checklists/live-sessions.md` §43
- `docs/design/components/` `SwitchDialog.md`, `GitPane.md` and `OrderLine.md`; `docs/design/reference/git/`

Code:

- `src/app/main/gitActions.ts` (`GitActions`, `openWork`, `switchNotice`)
- `src/app/main/git.ts` (`inTheWay`, `changesOf`, `printOf`, `cantSwitch`, `stranded`, `switchTip`, `switchTo`, `gitSays`, `BranchList.create`)
- `src/app/main/sessions.ts` (the wait `{ switch: true }`, `onBranch`, `#message`), `store.ts` (`STATE_VERSION` 14, `ThreadRecord.branch`), `repos.ts` (`GitState.switching`), `policy.ts` (`parseGitSwitch`, `branchLine`), `api.ts` (`git:switch`), `src/app/prompts/home.md`, `src/app/preload/preload.ts`
- `src/app/renderer/` `SwitchDialog.tsx` (`useSwitch`), `GitPane.tsx`, `OrderLine.tsx` and `labels.ts`

Evidence (tests, with real git in temp folders and fake agents):

- `git.test.ts`: the tests that start with "in the way" and "switch", with every file compared byte for byte, and the two timed ones
- `gitActions.test.ts`: every step of the sequence, the commit, the wait and the rows of the warning
- `sessions.test.ts`: the tests that start with "branch:"; `store.test.ts`: "version 14: …"
- `api.test.ts`: the tests that start with "ADR-0053", from the request to the next message, an order that waits, and a restart
- `SwitchDialog.test.ts`, `GitPane.test.ts`, `OrderLine.test.ts`, and `test/ui/composer/` `git.js` and `orders.js` in a browser
- Not checked yet: real agents, the real app and VoiceOver ([§43](../../checklists/live-sessions.md)).

## Consequences

- Good: the user looks at, runs and plans on any branch without Terminal, and loses no uncommitted work.
- Good: nothing on the branch being left is lost or stopped, and the user sees what waits.
- Cost: every look compares two commits and reads `git status`, once before the hold and again under it.
- Bad/risk: an agent that ignores the claim can edit while git switches. The last look is right before git, and git looks again.
- Bad/risk: a file that git was told not to report (`skip-worktree`, `assume-unchanged`) isn't in the dialog. git refuses such a switch, and Lokkit shows its line.
- Bad/risk: filters named in the project's git config run at a switch outside the sandbox rule, as at a merge.
- Bad/risk: an earlier Lokkit refuses a version 14 `state.json`.

## Read when

- adding a way to change the project folder's branch or files
- changing what waits for the checkout, or what stands in front of an agent's message
- building pieces 4 and 5 of the Git pane

## Supersedes

- None.

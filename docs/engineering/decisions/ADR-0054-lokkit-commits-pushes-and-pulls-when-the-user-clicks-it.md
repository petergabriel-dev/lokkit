---
id: ADR-0054
title: Lokkit commits, pushes and pulls in the project folder when the user clicks it
status: Active
date: 2026-12-30
readWhen: touching commit, pull or push in gitActions.ts, uncommitted, pull, pullTo, push, pushable, arrived, commitList or #talk in git.ts, git:files, git:commits, git:commit, git:pull, git:push, the commit's or the pull's wait for the checkout, GitPanels, useGitWork, the pull's SwitchDialog, "Show files", or rules 2, 4, 5 and 10
---

# ADR-0054: Lokkit commits, pushes and pulls in the project folder when the user clicks it

## Decision

- **What the user saw is what is committed and sent.** The page names the branch and the commit it showed, each ticked file with a print of its contents, and a message. Lokkit looks again right before it acts. If anything is different, it does nothing and says so.
- **The window's requests only.** `git:files`, `git:commits`, `git:commit`, `git:pull` and `git:push` all go through `GitActions`, which runs one git action at a time for each project. No tool reaches them, and none starts by itself. The page never names a command, a folder, a remote or an address.

**Commit**

- It waits for the checkout, looks again under the hold, and commits exactly the ticked files with the user's words. What else is staged stays staged. There is no `Lokkit-Conversation` line: the user made this commit.
- **A file is said to be changed by a conversation** only when the file is in that conversation's open offer, or its last claim left the file exactly as it is now. For any other file Lokkit names nobody. A file that changed since the claim under way began is being edited, and can't be ticked. If Lokkit couldn't read the folder at that moment, that goes for every file.
- Agent settings files are never committed. The panel names them, because a changed one also keeps an order waiting.

**Pull**

1. Check the remote.
2. Work out the result without touching the folder: nothing new, the remote's commit, a merge commit, or the files that clash.
3. Files in the way: show them. The user commits them, or cancels.
4. Take the checkout, or wait for it. Then do 2 and 3 again.
5. Move the branch forward with `merge --ff-only`.

- **With new commits on both sides, the merge commit is made before the branch moves,** with `merge-tree` and `commit-tree`. Nothing points to it until then. So the last step is always a move forward, which leaves staged files alone and refuses ignored ones that are in the way.
- **A clash changes nothing.** The panel names the files, and sends the user to `git pull` in Terminal.
- A move that git stops part-way is put back by the function that a switch uses.

**Push**

- **One full commit id goes to `refs/heads/` and the branch's own name.** It is never forced, and brings no tags. A new branch then follows its new remote branch.
- It takes no checkout and waits for no conversation: it touches no file of the project.
- It is Lokkit's second use of the network. It starts git exactly as the check does ([ADR-0051](ADR-0051-the-git-pane-reads-the-project-folder-and-checks-its-remote.md)): under the agents' data-folder rule, in a process group that is always ended, with 10 minutes and a Cancel.
- **Lokkit doesn't push, and gives the command for Terminal, when** the project uses Git LFS, the remote is a mirror or has several push addresses, or git would send the branch to another remote or under another name.
- **Hooks stay off.** If the project has a pre-push hook that would run, the panel says that Lokkit doesn't run it.
- **An unknown end is settled by asking.** When git ends without a word on the branch, also after Cancel, Lokkit checks the remote again. The push worked if the remote has the commit. It says "Nothing was sent" only if the remote doesn't. Otherwise it says that it can't tell, and that trying again is safe.

**git's words**

- After a failed check or push the page gets at most 4 lines and 500 characters: a line about signing in, the server's own lines, the reason. Names and secrets in addresses, and local paths, are taken out first. The text is never logged.

The handoff was approved on 2026-12-30. These details of it are defaults that the user hasn't confirmed one by one:

- **D4:** a commit and a pull wait while a conversation edits. A push doesn't.
- **D5:** an ignored file counts as in the way of a pull.
- **D7:** Lokkit checks the remote before each push and pull.
- **D8:** the words say "GitHub" for a remote on `github.com`, else the remote's name.
- **D9:** a push goes to the branch's own remote, or to `origin` for a new branch, and never to a branch of another name.

## Why

- **A push can't be taken back,** so it sends the commit that the panel listed, not whatever the branch holds by then.
- **To the same name only.** A branch made in Terminal from `origin/main` follows `main`. Pushing to what it follows would put its commits there. git's own default refuses that too.
- **No real merge in the folder.** In a scratch repository, `git merge` overwrote an ignored `.env`, even with `--no-overwrite-ignore`, and refused because of an unrelated staged file.
- **A second look at the remote,** because a push that was cut off had arrived in a test, although git printed nothing.
- **The user's settings are turned off for the pull.** `merge.autoStash` stashed a file and left it in conflict. `branch.<name>.mergeOptions` can make git skip the move, or drop the other side's changes with `-s ours`, and still exit with 0. So Lokkit also checks where the branch ended up.
- **Git LFS and hooks go together.** Git LFS uploads its files in its pre-push hook. Without hooks, a push would send pointers to files that the remote doesn't have.
- Rejected: naming the conversation that worked last. The user may have edited the file since.
- Rejected: running the project's pre-push hook. It is the project's code, outside the agents' sandbox.
- Rejected: `--force-with-lease`. Nothing in the pane needs a push that rewrites.
- Rejected: a push that starts by itself after a commit, a merge or a pull. Commit and push is one button that says both.
- Rejected: leaving a clash in the folder for the user or an agent to finish. Every open conversation would then work among conflict marks.

## Comes later

- **Piece 5:** a conversation that switches, commits, pulls or pushes when the user's message asks for it, and "Ask the conversation" on a clash.

## Amends

- [ADR-0051](ADR-0051-the-git-pane-reads-the-project-folder-and-checks-its-remote.md): the check is no longer Lokkit's only use of the network, and the counts in the pane's second row are buttons. The count of uncommitted files leaves out what git can't commit from there: a nested repository, and a file that was added and is gone.
- [ADR-0053](ADR-0053-lokkit-switches-the-project-folder-when-the-user-picks-a-branch.md): what piece 4 was to bring is here. Files in the way, their commit and the put-back are shared by a switch and a pull. Only a switch takes the place of a switch that waits. Any other second action is refused in words.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 2 and 4), `architecture.md`, `conventions.md`, `traps.md`, `docs/Overview.md`, `docs/checklists/live-sessions.md` §44
- `docs/design/components/` `GitPanels.md`, `GitPane.md`, `SwitchDialog.md` and `OrderLine.md`; `docs/design/reference/git/`

Code:

- `src/app/main/git.ts` (`uncommitted`, `pull`, `pullTo`, `push`, `pushable`, `arrived`, `commitList`, `#talk`)
- `src/app/main/gitActions.ts` (`commit`, `pull`, `push`), `offers.ts` (`whose`), `repos.ts` (`check`, `GitState.working`), `sessions.ts` (the waits `{ commit: true }` and `{ pull: true }`)
- `src/app/main/policy.ts` (the five parsers), `api.ts`, `src/app/preload/preload.ts`
- `src/app/renderer/` `GitPanels.tsx` (`FilesPanel`, `SyncPanel`, `stepWork`, `useGitWork`), `GitPane.tsx`, `SwitchDialog.tsx`, `OrderLine.tsx`, `App.tsx` and `labels.ts`

Evidence (tests, with real git, a bare repository in a temp folder as the remote, and fake agents; none reaches a network):

- `git.test.ts`: the tests that start with "to commit", "pull", "push", "pushable", "arrived" and "the commits to push and to pull"
- `gitActions.test.ts`: the tests that start with "commit", "pull" and "push"; `repos.test.ts`: "a check answers whether it worked, …"
- `sessions.test.ts`: the waits of a commit and a pull; `policy.test.ts` and `api.test.ts`: the tests that start with "ADR-0054"
- `sandbox.test.ts`: "invariant 2: a program the project's git config names can't write …", which runs only outside another sandbox
- `GitPanels.test.ts`, `GitPane.test.ts`, `SwitchDialog.test.ts`, `OrderLine.test.ts`, and `test/ui/composer/` `git.js` and `orders.js` in a browser
- Not checked yet: GitHub itself, the Mac's git sign-in from the packaged app, real agents and VoiceOver ([§44](../../checklists/live-sessions.md)).

## Consequences

- Good: the user commits, pushes and pulls without Terminal, and knows what reached the remote.
- Good: no refusal, clash or Cancel changes a file, a branch or the index.
- Cost: every push and pull checks the remote first, so it takes as long as that check.
- Bad/risk: a clash still needs Terminal until piece 5.
- Bad/risk: a clone of one branch only has no place for a new branch's state. The push works, but the pane keeps offering it. After an unknown end Lokkit can't tell there, and says so.
- Bad/risk: a server can finish a push just after Lokkit's second look. "Nothing was sent" was then true only when it was said.
- Bad/risk: a single `pushurl` that differs from the address the check reads is followed, as git does. After an unknown end Lokkit can't tell there either.
- Bad/risk: filters named in the project's git config run outside the sandbox rule at a commit and a pull, as at a switch.

## Read when

- changing what Lokkit commits, sends or brings in, or the words for how it ended
- adding a way to reach the network, or a git action in the project folder
- building piece 5 of the Git pane

## Supersedes

- None.

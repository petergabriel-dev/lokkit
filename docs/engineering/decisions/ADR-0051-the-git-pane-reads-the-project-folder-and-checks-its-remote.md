---
id: ADR-0051
title: The Git pane reads the project folder and checks its remote
status: Active
date: 2026-12-30
readWhen: touching Git.summary, Git.branches, Git.fetch or plain in git.ts, repos.ts, git:view, git:branches, git:fetch or git:cancel, GitPane.tsx, when Lokkit reads the project folder or uses the network, or a later piece of the Git feature
---

# ADR-0051: The Git pane reads the project folder and checks its remote

## Decision

- **A pane above Conversations shows the project folder's branch,** how many files are uncommitted, and what there is to push or pull. Its list shows the branches. This is piece 1 of 5, and it only shows: it doesn't switch, commit, pull or push.
- **An answer is never trusted for long.** The branch can change in Terminal or by an agent, so nothing is saved and Lokkit reads again:
  - when the page opens, gets the focus or is shown again, and every 15 seconds while it is shown and has the focus;
  - when a conversation's claim or Lokkit's own hold of the folder ends, and when a check of the remote ends.
- **One read at a time for each project.** One asked for meanwhile runs once, after it. None runs while Lokkit itself holds the folder. The page hears only of a change, and a failed read says so in place of the old branch.
- **A change moves waiting work on.** If the branch, the commit or the number of files is another than at the last read, `orders.recheck` and `offers.reconcile` run once each.
- **The check of the remote is `git fetch`,** and only refs under `refs/remotes/` change. A remote whose `fetch` settings write anywhere else, a mirror for one, is refused before git starts. So is a remote whose name is also a group's (`remotes.<name>`).
- **The check runs under the agents' data-folder rule** ([ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md), [invariant 2](../invariants.md)), in a process group of its own. Without the rule it refuses to run. Cancel, 10 minutes or a quit ends git and what it started.
- **It never asks for anything:** no terminal, no askpass, SSH in batch mode, and credential helpers told not to ask. A failure says only "Couldn't check GitHub". git's own words go nowhere, since an address can hold a token.
- **The page names a search text or nothing,** never a remote, a folder or a command. No tool reaches the four requests ([invariant 1](../invariants.md)).
- **Any branch name git accepts works,** `fix/#12` too, except one that starts with `-`. That holds for Builds and merges as well (`plain` in `git.ts`).

**Defaults from the handoff that the user hasn't confirmed one by one:**

| | Default |
|---|---|
| D6 | `lokkit/…` branches aren't in the list. A branch open in another folder is shown and marked. |
| D7 | Lokkit checks the remote when a project opens, when the list opens, and when the window comes back after 10 minutes or more. There is no timer. After a failure only Check now checks again. This plan added that a check nobody asked for is skipped within a minute of the last one. |
| D8 | The words say "GitHub" when the remote's host is `github.com`, else the remote's own name. |

## Why

- A plan or a Build starts from the branch the folder is on, and nothing in the window showed it.
- Watching the folder wouldn't show everything: a push from another computer changes nothing here. Reading again is simple and can't be missed for long.
- `git fetch` starts programs that the project's `.git/config` names, and an agent can write that file. Outside the rule such a program could write Lokkit's data.
- With `--prune`, a mirror setting deletes local branches, also ones that were never pushed ([traps](../traps.md)).
- An SSH agent may ask for the user's approval at each check. So there are few of them, and none by itself after a failure.

## Affects

Docs:

- `docs/engineering/architecture.md` ("The Git pane" and Trust boundaries), `conventions.md`, `traps.md`; no rule in `invariants.md` changed
- `docs/design/components/GitPane.md`, `docs/design/reference/git/`; `docs/checklists/live-sessions.md` §42

Code:

- `src/app/main/git.ts`, `repos.ts`, `policy.ts`, `api.ts`, `src/app/preload/preload.ts`
- `src/app/renderer/GitPane.tsx`, `App.tsx`

Evidence (tests, on real git with a local repository as the remote; none uses the network):

- `git.test.ts`: the tests that start with "summary", "branches" and "fetch"
- `repos.test.ts`; `api.test.ts` and `policy.test.ts`: the tests that name ADR-0051
- `GitPane.test.ts`, and `test/ui/composer/git.js` in a browser
- `sandbox.test.ts`: "invariant 2: a program the project's git config names can't write inside the protected folder when Lokkit checks a remote". It is skipped inside a Lokkit session, where sandboxes can't nest, so it **hasn't run yet**.
- Not checked yet: the packaged app, a check of the real GitHub with the Mac's own sign-in, and VoiceOver ([§42](../../checklists/live-sessions.md)).

## Consequences

- Good: the user sees which branch work starts from and whether the remote has something new, without Terminal.
- Good: an order that waits for a clean folder goes on by itself once the folder is clean.
- Cost: a few short git reads every 15 seconds while the window has the focus.
- Bad/risk: "3 to pull" is as old as the last check. The list says how old that is.
- Bad/risk: a sign-in that can only ask fails here. The user has to sign in with git in Terminal first.

Known limits:

- Tags aren't fetched, and only one remote is checked: the branch's own, else `origin`, else the only one.
- There is no pane in a folder below a repository's top one.
- The count stops at 5,000 files ("5000+ uncommitted"), and the list at 50 branches a group, with search for the rest.
- When the last check ran is kept in memory only.
- `git status` runs a filter program from the project's settings outside the rule, as it did before the pane ([traps](../traps.md)).

The later pieces, which switch, commit, pull and push, add to this decision.

## Read when

- adding a git call that reads the project folder for the page, or one that uses the network
- changing when Lokkit reads the folder or checks the remote
- building a later piece of the Git feature

## Supersedes

- None.

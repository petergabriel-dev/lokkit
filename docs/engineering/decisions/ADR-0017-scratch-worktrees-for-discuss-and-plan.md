---
id: ADR-0017
title: Discuss and Plan sessions get a throwaway scratch worktree, made on first use and prepared where no agent can write
status: Superseded
date: 2026-12-11
readWhen: changing what Discuss or Plan agents can write, scratch worktrees, the setup command, or how Lokkit cleans up worktrees
---

# ADR-0017: Discuss and Plan sessions get a throwaway scratch worktree, made on first use and prepared where no agent can write

> **Superseded on 2026-12-14 by [ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md).** With full access, Discuss and Plan need no scratch worktree, and the `scratch` tool is removed. The text below is kept as the record of the earlier design.

## Decision

Points marked "user" are the user's decisions in the M4b discussion. Points marked "assistant default" were proposed by the assistant and accepted with the M4b plan (`m4b-scratch-plan-change-docs-init`, saved 2026-12-11).

- **A scratch worktree for each Discuss and Plan session** (user, 2026-12-10). It's a throwaway copy of the project at its last commit, where the agent can run commands that write, such as tests and builds. [Invariant 2](../invariants.md)'s new wording, approved on 2026-12-10, takes effect with this record.
- **The session stays in the main checkout** (user, 2026-12-11). Its working folder is the project, read-only as before ([ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). The scratch worktree is one extra writable folder in the session's limits.
- **Made when first needed** (user, 2026-12-11). Starting a session runs no git. The agent asks for the scratch worktree through a Lokkit MCP tool, `scratch`; no approval is asked, because nothing it holds reaches the project.
- **Paths** (assistant default):
  - Final: `~/.lokkit/worktrees/<project key>/s-<thread id>`.
  - Staging: `~/.lokkit/worktrees/<project key>/staging/s-<thread id>`.
  - Folders are made with mode 0700. Only the final path appears in a session's launch.
- **Prepared where no agent can write** (assistant, found while planning on 2026-12-11; accepted with the plan).
  - The final path is in the session's writable limits from launch, so the agent could change files there before or during setup. The setup command runs outside any agent sandbox, so running it there would run files the agent chose.
  - Lokkit therefore makes the worktree in the staging folder with `git worktree add --detach` at HEAD, runs the project's setup command there ([ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md); at most 10 minutes; `LOKKIT_WORKTREE` names the staging folder), and only then moves it to the final path.
  - **The move is Lokkit's own, never `git worktree move`** (user, 2026-12-11, M4b task 8). After its rename, git rewrites the worktree's `.git` file in place, at the final path, where the agent can write. A link swapped in for that file made Lokkit's git, which runs outside every sandbox, overwrite the link's target in 30 of 30 tries. So Lokkit refuses a final path that holds anything, renames the staging folder onto it in one step, which never follows a link there, replaces git's record of the worktree's place in the project's `.git/worktrees/<id>/gitdir`, and checks that git lists the worktree at the final path. Every call sets `worktree.useRelativePaths=false`, so the worktree's `.git` file holds an absolute path that no move changes.
  - After the move Lokkit never writes into the scratch worktree and runs nothing from it.
- **The tool never blocks** (assistant default). A tool call has 60 seconds (`src/mcp/server.ts`), and setup can take 10 minutes. `scratch` answers within 2 seconds with `preparing`, `ready` (with the path and the commit) or `failed` (with the reason). While it's preparing, the agent calls again.
- **A failed or slow setup command still gives a scratch worktree** (assistant default). The answer carries the warning and the output's tail.
- **`fresh: true`** throws the old copy away and makes a new one from the current HEAD (assistant default).
- **Lifetime** (assistant default):
  - The scratch worktree lasts while its thread is open, including across Switch to Plan ([ADR-0012](ADR-0012-discuss-to-plan-by-resume-relaunch.md)).
  - Closing the thread, the session's process ending, closing the window and quitting Lokkit each remove it. A resumed thread gets a new one when it first asks.
  - Opening a project removes scratch and staging worktrees left by a crash, except those of live threads. It never removes a Build's worktree.
  - Removal is only `git worktree remove --force`, never a recursive delete.
- **State lives only in the main process's memory** (assistant default). The store gains no record; leftovers are found from git's worktree list.
- **A folder at the final path that git doesn't know is refused** and left alone, with a message telling the user to delete it themselves (assistant default).
- **Commands only** (assistant default). Claude Code's file-editing tools stay off in Discuss and Plan; the agent writes in the scratch worktree through commands.
- **Nothing in a scratch worktree is committed or merged** (user, 2026-12-10). It has no branch.
- **Launch limits** (assistant default; to be probed, see To verify):
  - Claude Code: `sandbox.filesystem = { allowWrite: [<scratch>], denyWrite: [<project>] }`.
  - Codex: one more `"<scratch>"="write"` entry in the `lokkit_ro` permission profile, beside the temp folders.
  - Fallbacks if a probe fails: `--add-dir <scratch>` if Claude Code prompts on `cd`; if a CLI ignores a writable path that doesn't exist at launch, Lokkit makes the empty folder at launch and moves the worktree to `tree` inside it.

## To verify

Milestones are in the [roadmap](../../roadmap.md). The probes ran in the M4b plan's task 7, before any scratch code was written; verdicts cite the [live-session checklist](../../checklists/live-sessions.md), §11.1 (2026-12-11) and §11.2 (2026-12-12).

- Codex's `lokkit_ro` profile accepts an absolute path as a writable entry. → M4b. **Verified** (row 57; §11.1 S0d, L1, L2).
- Both CLIs honour a writable path that doesn't exist at launch. → M4b. **Verified** (row 58; §11.1 S0c, L1). The fallback isn't needed. Limit found: the agent can make the absent folder itself (SF1); Lokkit then refuses it as a folder it didn't make (§11.2 SC7).
- Claude Code runs `cd <scratch> && …` in Discuss and Plan without a prompt. → M4b. **Verified** (row 59; §11.1 L1). `--add-dir` isn't needed.
- In a scratch session, writes inside the scratch folder succeed, and writes to the project, a sibling scratch folder, the staging folder and the home folder are denied, in both CLIs, on start and on a resume in Plan. → M4b. **Verified** (§11.1 L1, L2).
- ~~`git worktree move` writes nothing inside the moved worktree.~~ False on git 2.51.1 (M4b task 8); replaced by Lokkit's own move, whose unit test checks the worktree's `.git` file keeps its bytes, inode and times.
- Row 42: a planner runs the project's tests in its scratch worktree and the project stays unchanged. → M4b, live check. **Verified** for Claude Code in Discuss and Plan and Codex in Plan: `preparing` then `ready`, the setup command run in staging, a test run there with the main checkout clean, a fresh copy, kept across Switch to Plan, removed on close, a crash's leftover swept on reopening, and a planted folder refused (§11.2 SC1–SC7). An empty `staging` folder stays behind (MF9, roadmap row 68).

## Why

- A planner that can run the tests checks its assumptions before the user approves a plan, instead of finding them wrong in the Build.
- Keeping the session in the main checkout leaves Discuss and Plan launches as verified in M2 and M3, with one writable path added.
- Making it on first use keeps session start fast and makes no worktree for sessions that never run a command.
- Preparing in staging closes the one way the agent could run code outside its sandbox: by editing files a Lokkit-run command then executes.
- Removing through git keeps a mistaken path from deleting anything git doesn't track as that worktree.

## Affects

Docs:

- `docs/engineering/invariants.md` (rule 2)
- `docs/engineering/architecture.md`
- `docs/engineering/dev-workflow.md`
- `docs/engineering/conventions.md`
- `docs/roadmap.md` (row 42)
- `docs/checklists/live-sessions.md`

Code (built in M4b; tests in `scratch.test.ts`, `git.test.ts`, `policy.test.ts` and `sessions.test.ts` beside each file):

- `src/app/main/policy.ts`: the scratch path in Discuss and Plan launches
- `src/app/main/git.ts`: the detached worktree and the checked move
- `src/app/main/scratch.ts`: prepare, move, remove and sweep
- `src/app/main/sessions.ts`, `src/app/main/main.ts`: lifetime
- `src/app/main/tools.ts`, `src/mcp/tools.ts`: the `scratch` tool
- `src/app/prompts/discuss.md`, `src/app/prompts/plan.md`

## Consequences

- Good: Discuss and Plan can run tests, builds and scripts without any write to the project.
- Good: the setup command never runs files an agent could have changed.
- Good: nothing in a scratch worktree can reach the base branch.
- Bad/risk: making a scratch worktree writes git bookkeeping under the project's `.git/worktrees` during Discuss and Plan. No file, branch or index of the main checkout changes.
- Bad/risk (known limit): tools that record their own folder during setup, such as Python virtual environments, may not work after the move.
- Bad/risk: the scratch worktree is the last commit; uncommitted changes in the main checkout aren't in it.
- Bad/risk: a crash leaves scratch worktrees until the project is next opened.

## Read when

- changing what Discuss or Plan agents can write
- changing scratch worktrees, their paths or their lifetime
- changing where or how the setup command runs
- changing how Lokkit removes worktrees

## Supersedes

- (none)

## Architecture

> **Partly built.** Built so far: the docs module and the `lokkit docs` CLI (M1), the app window with Discuss and Plan sessions (M2), the MCP relay, the project store, saved plans, threads and notes (M3), Builds with their worktrees, commits, tracker, review and merge (M4a), and scratch worktrees for Discuss and Plan, plan changes, docs setup from the app and the merge that rebuilds the decisions index (M4b), Lokkit's skills with their prompt rules and the per-project MCP allowlist (M5 plan A), and notifications, the cap of 3 open Builds, the login shell's PATH and local packaging (M6), each under its own heading below. M6's live check is §13.5–§13.8 of the [live-session checklist](../checklists/live-sessions.md). Rewrite each part from the code as it changes.

### Components

- **Lokkit app**, built with Electron ([ADR-0001](decisions/ADR-0001-electron-app-running-unmodified-agent-clis.md)):
  - **Main process:**
    - opens projects, one per window (built in M2);
    - creates a git worktree and branch for each Build, commits each task its agent signals done, and merges the branch after the user's review (built in M4a; [ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0016](decisions/ADR-0016-builds-run-straight-through-review-at-merge.md));
    - runs the docs module: rebuilds the ADR index and the `AGENTS.md`/`CLAUDE.md` pointer blocks before each Build commit and after a merge, and runs check for the review (built in M4a); sets up a project's docs from the Plans pane, and rebuilds the decisions index to finish a merge whose only conflict is that index (built in M4b; [ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md));
    - launches the agent CLIs in terminal panels with each mode's flags, and warns when an installed CLI version differs from the last verified one ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). Built in M2 for Discuss and Plan, and in M4a for Build;
    - is the only writer of Lokkit's state, and serves the agents' tool calls over a Unix socket (built in M3, [ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md));
    - owns Build approval, merge and discard, each behind a native confirmation (built in M4a), and a revision's approval and docs setup, likewise (built in M4b). It posts notifications from its own Build state (built in M6, [ADR-0019](decisions/ADR-0019-notifications-from-lokkits-own-build-state.md));
    - makes, keeps and removes each Discuss or Plan thread's scratch worktree (built in M4b; [ADR-0017](decisions/ADR-0017-scratch-worktrees-for-discuss-and-plan.md)).
  - **Renderer:** the sandboxed UI. It shows the thread list, terminal panels, and the plans and notes pane (built in M2 and M3), Build rows, Build panels, the review and the setup-command dialog (built in M4a), the plan-change line, a revision's view and the docs offer (built in M4b), and the MCP Servers dialog (built in M5). It treats everything agents write as untrusted ([invariant 10](invariants.md)).
- **Lokkit's skills** (`src/app/plugin/`, built in M5): a Claude Code plugin folder holding only `.claude-plugin/plugin.json` and the 23 skills in `skills/`, with their notices ([ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md)). The packaged app ships it as real files at the same place relative to `out/main/`, with asar off, so `PLUGIN_DIR` is the same in a dev run (built in M6, [ADR-0020](decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md)).
- **Agent processes:** the unmodified `claude` and `codex` CLIs, signed in by the user ([ADR-0002](decisions/ADR-0002-users-sign-in-to-their-own-agents.md)).
- **Lokkit MCP server** (`src/mcp/server.ts`, built in M3 as `out/main/mcp.js`): a stdio relay that each agent CLI launches on Electron's Node. It holds no state, offers the seventeen tools in `src/mcp/tools.ts` (ten in M3, five for Builds in M4a, and `scratch` and `propose_plan_change` in M4b), and forwards each call to the main process over the socket. It writes nothing anywhere ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md), [ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **`lokkit docs` CLI** (`src/cli/lokkit.ts`, built in M1):
  - docs-only `init`, `check` and `update`, calling the same docs module the main process will use (`src/docs/`);
  - writes the `pi-docs`-compatible format ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md), [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md));
  - runs from source in a checkout, and ships as built JavaScript in a local npm tarball beside the ad-hoc signed app (built in M6, [ADR-0020](decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md)).
- **State:** saved plans, threads and notes (built in M3), and each Build's record with its tracker, plus the project's setup command (built in M4a) and MCP allowlist (built in M5; [ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)). It lives in the app's data folder, one folder per project ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **Build worktrees:** `~/.lokkit/worktrees/<project key>/<build id>`, outside the project and outside Lokkit's state ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)).
- **Scratch worktrees:** `~/.lokkit/worktrees/<project key>/s-<thread id>`, made in `~/.lokkit/worktrees/<project key>/staging/s-<thread id>` ([ADR-0017](decisions/ADR-0017-scratch-worktrees-for-discuss-and-plan.md)).

```text
┌──────────────────────── Lokkit app (Electron) ────────────────────────┐
│  renderer (sandboxed UI)            main process                      │
│   threads, terminal panels,   ◀──▶   projects, worktrees, commits,    │
│   plans + notes, tracker,            merges, agent launch, approvals, │
│   diff review, approvals             notifications, state (store)     │
└──────────────────────────────────────┬────────────────────────────────┘
                                       │ launches in terminal panels
                     ┌─────────────────┴─────────────────┐
                     ▼                                   ▼
            claude (unmodified)                 codex (unmodified)
                     │ stdio                             │ stdio
                     ▼                                   ▼
          Lokkit MCP relay (one per session) ── Unix socket ──▶ main process
```

### Sessions (built in M2)

The app window and its Discuss and Plan sessions, verified live on 2026-12-10 ([live-session checklist](../checklists/live-sessions.md), §7). M2's session tabs became the thread list in M3 (below).

```text
renderer (sandboxed)          preload                 main process
 OpenProject, ThreadList,   ──▶ window.lokkit ──IPC──▶ main.ts: checks sender and payload
 SessionPanel (xterm),      ◀── onData, onExit, ◀─IPC── sessions.ts ──▶ node-pty ──▶ claude / codex
 PlansPane                      onState                policy.ts: buildLaunch, prompts
```

1. **Open a project:** File → Open Project… (⌘O). The main process shows the folder dialog itself and checks the choice with `checkProject`, which refuses temp folders, folders that contain one, paths with `*`, `?`, `[`, `]`, `{` or `}`, and anything that isn't a folder. Each window has one project. A second project opens in a new window, and a project that's already open has its window focused.
2. **Start a session:** File → New Session (⌘T, ⇧⌘T, or "+ New thread") sends the command to the focused window, whose renderer calls `startSession`. The main process then:
   - resolves the real binary: `LOKKIT_CLAUDE_BIN` or `LOKKIT_CODEX_BIN`, else the first one on PATH outside cmux's shim folders (`pickBin`);
   - reads its `--version` and sends it with `EXPECTED_VERSIONS`, so the panel can warn;
   - for Codex, lists the configured MCP servers with `codex --disable plugins --disable apps mcp list --json`, and launches nothing if that fails;
   - runs the launch checks before every launch, a resume included (`#preflight`). The folder must pass `checkProject` again and resolve to the same path. Then `checkEscapes` refuses Claude while user or managed settings list `sandbox.excludedCommands`, and Codex while a `.rules` file has content ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md), M2 review fixes);
   - refuses a launch begun before its window was reloaded or closed: each window has a generation number, bumped by both;
   - builds the arguments with `buildLaunch`, which carries the limits in [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md), and spawns the CLI in node-pty in the project folder. Electron's variables are removed from its environment (`childEnv`), and `LOKKIT_SESSION=<session id>` is added;
   - since M3, makes a new 32-byte token for each spawn and puts Lokkit's relay in the arguments with it (below).
3. **Terminal I/O:** PTY output goes over IPC to the owner window's xterm. Output for a session the page has closed, or seen exit, is dropped. Keystrokes go back through `write`, at most 64 KiB per message. While a CLI runs, Lokkit writes nothing into its terminal; its own messages go in the panel header.
4. **Switch to Plan, Claude Code · Discuss only:** the main process runs the launch checks first, then ends the Discuss session as in step 6 and waits for it to exit. Then it starts `claude --resume` with the same conversation id and the Plan prompt, so two processes never share a conversation (row A). Before the first message, during another switch, or when a check fails, the switch is refused and Discuss keeps running ([ADR-0012](decisions/ADR-0012-discuss-to-plan-by-resume-relaunch.md)). Since M4b, keys typed during the switch reach Plan (below).
5. **Codex · Discuss** gets one combined prompt: Discuss, then Plan when the user asks. Codex has no Switch to Plan, because `codex resume` keeps a thread's first prompt (row B, [traps](traps.md)).
6. **Ending:** closing a thread (⌘W, or its ×) or a window ends its sessions; a thread's row stays, as a past thread, or as a paused Build (below). `ps` finds the session's other processes: those below the CLI, and those whose environment carries its `LOKKIT_SESSION` tag, orphans included. The CLI's process group and theirs get SIGHUP, SIGKILL for the CLI after 3 s, and SIGKILL for them all once it exits. Quitting waits for every session to exit, then exits. A detached orphan of Apple's own programs isn't found ([traps](traps.md)).

Discuss and Plan launches have the same limits: the project is read-only, and since M4b the thread's scratch worktree and the temp folders are writable. Only the prompt differs (`launchPrompt` in `src/app/main/policy.ts`).

### Plans, threads and notes (built in M3)

Verified live on 2026-12-10 ([live-session checklist](../checklists/live-sessions.md), §9.1–§9.2; [ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md), [ADR-0015](decisions/ADR-0015-threads-notes-resume-and-relink.md)).

```text
claude / codex ──stdio──▶ relay (out/main/mcp.js) ──Unix socket──▶ channel.ts ──▶ tools.ts ──▶ store.ts ──▶ <userData>/projects/<key>/
                         ELECTRON_RUN_AS_NODE=1,      {v:1, token, tool,     token → session     plans.ts: check,
                         LOKKIT_SOCKET, LOKKIT_TOKEN   arguments, thread?}                        title, diff
```

1. **The relay** (`src/mcp/server.ts`, built to `out/main/mcp.js`): each session's CLI starts it from the launch arguments, as Lokkit's own binary in Node mode. It lists the tools in `src/mcp/tools.ts` and sends each call as one JSON line to the socket, with the token from its environment and, for Codex, the thread id from the call's `_meta`. It keeps no state and writes no files.
2. **The channel** (`src/app/main/channel.ts`): the main process listens on `<userData>/run/mcp.sock`, folder 0700, socket 0600, and removes it on quit. It refuses a path over 100 bytes, a line over 1 MiB, more than 64 connections, and a connection idle for 10 s. A call whose token doesn't name a live session is refused. A token is 32 random bytes, new for every spawn, and dies with its session.
3. **The tools** (`src/app/main/tools.ts`): each call acts for the token's session, its project, thread and CLI, never for ids in its arguments. `check_plan`, `diff_plans` and the title come from `src/app/main/plans.ts`; `docs_check` runs the docs module on the project read-only.
4. **The store** (`src/app/main/store.ts`): one folder per project, keyed by the first 32 hex characters of the SHA-256 of its real path, with `project.json`, `state.json` (threads, plans, notes) and `plans/<id>.md`. A plan's file is written once and checked against its SHA-256 on every read ([invariant 9](invariants.md)). `state.json` is replaced through a temp file and a rename. An unreadable file or unknown version stops all writes. Only the main process writes, and the single-instance lock keeps it to one process. Limits: 2000 plans, 5000 notes, 20 notes and 1000 characters a note per call, 80-character titles.
5. **Plans:** a project holds several; each belongs to the thread that saved it, which has at most one draft. A save that repeats any plan that isn't cleared returns that plan. Agents clear and restore only their own thread's plans, the user any ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
6. **Threads:** a session's thread is saved at its first message, after Switch to Plan, when Codex's id is learned, and at exit. Closing keeps its row. Resume relaunches it in its saved mode with `claude --resume <id>` or `codex resume <id>`, through the same launch checks ([ADR-0012](decisions/ADR-0012-discuss-to-plan-by-resume-relaunch.md)). Codex's id comes from its tool calls, else from the one matching session file begun in that launch's window. Only the user renames a thread.
7. **Notes:** typed notes per thread (requirement, decision, constraint, question, preference, implementation, lesson), added with `add_notes` and read with `get_notes`.
8. **The window:** threads on the left (`ThreadList.tsx`), the terminal in the centre (`SessionPanel.tsx`), plans and notes on the right (`PlansPane.tsx`). The main process pushes the project's state on every change (`onState`); the pane shows a plan's text and section diffs as plain text, never HTML ([invariant 10](invariants.md)).
9. **Re-link:** a project opened at a new path starts empty. File → Re-link Moved Project… lists saved state whose folder no longer exists and, after confirmation, merges one into the open project and forgets the old folder. Claude Code threads begun in the old folder may not resume ([traps](traps.md)).

### Builds (built in M4a)

Verified live on 2026-12-10 and 2026-12-11 ([live-session checklist](../checklists/live-sessions.md), §10.1–§10.2; [ADR-0016](decisions/ADR-0016-builds-run-straight-through-review-at-merge.md), [ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)).

```text
renderer ──IPC──▶ main.ts ──▶ actions.ts ──confirm (native dialog)──▶ builds.ts ──▶ git.ts ──▶ git
 Approve, Review,              approve, merge,                         start, task commits,     worktree, commit,
 Merge, Discard                discard, setup command                  review, merge, discard   merge
                                    │
                                    ▼
                               sessions.ts ──▶ claude / codex in ~/.lokkit/worktrees/<key>/<build id>
                                                    │ task_done, changes_done, needs_user, get_build
                                                    ▼
                               relay ──socket──▶ tools.ts ──▶ builds.ts ──▶ store.ts
```

1. **A planner asks:** a Discuss or Plan agent calls `request_build` for its thread's saved draft, with or without a CLI name. The plan shows "Build requested" in the pane. Nothing starts: no tool starts, merges or discards a Build ([invariant 1](invariants.md)).
2. **The user approves:** Approve Build in the Plans pane. `BuildActions.approve` (`src/app/main/actions.ts`) reads what it's about to do, shows it in a native confirmation, and reads it again afterwards; it starts only if the CLI, base branch and commit, setup command, plan title and task count are unchanged. The confirmation names the plan, its task count, the CLI, the base branch, the worktree and the setup command.
3. **Starting** (`Builds.start` in `src/app/main/builds.ts`): the project must be a repository's top folder, on a branch, with a commit and a git identity, and the CLI must be installed. Lokkit then makes the worktree at `~/.lokkit/worktrees/<project key>/<build id>` on the new branch `lokkit/<build id>` at the project's HEAD, records the worktree's git directory before anything runs there, runs the setup command if the project has one, and writes the Build's record and its thread. A failure before the record removes the worktree and branch.
4. **The setup command:** one line per project, saved from File → Build Setup Command… after its own confirmation, and stored only in `state.json`. It runs as `/bin/sh -c` in the new worktree, outside any sandbox, with `LOKKIT_PROJECT` and `LOKKIT_WORKTREE` set, for at most 10 minutes. Its exit code and the last 4 KiB of its output are recorded. A failure warns in the Build's panel and review and doesn't stop the Build.
5. **The session** (`startBuild` in `src/app/main/sessions.ts`): the CLI runs in the worktree with Build's flags from `buildLaunch`: it can write only the worktree and temp folders, not the main checkout, another Build's worktree, the worktree's git data, or the agent settings files in the worktree ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). The launch checks run first, on the worktree too (`checkWorktree`, `checkEscapes`). Its first message is an argument of the launch, so the first turn starts with nothing typed. A Build has one session, its own thread ([invariant 5](invariants.md)).
6. **Straight through:** the agent calls `get_build` for the plan and tracker, works the tasks in order with no stop between them, and calls `task_done` with the task's id after each. Lokkit then rebuilds the generated docs in the worktree, commits everything there except agent settings files on the Build's branch, and ticks the task. The agent never commits ([invariant 4](invariants.md)).
   - Signals for one Build are handled one at a time. Only the tracker's next task is accepted; any other id is refused with the current task's name, and nothing is committed. A repeat for a committed task returns its commit.
   - A commit's subject is the task's title, cut to 72 characters, with the trailers `Lokkit-Build` and `Lokkit-Task`. The author and committer are the user's git identity.
   - If the branch isn't at the last commit Lokkit recorded, Lokkit commits nothing more on it. The one exception is a single commit of Lokkit's own that the app made but didn't get to record, which it records.
7. **Needs you:** `needs_user` marks the Build with a one-line reason, shown on its row and under its header. It clears when the user presses Enter in the Build's session, or at the next commit.
8. **Pausing:** Stop Build, closing the thread, closing the window and quitting each end the session and leave the Build as it is. The row then shows Resume, Review and Discard Build. Resume relaunches the CLI in the same worktree with `claude --resume` or `codex resume`, and the turn "Continue the Build…" starts by itself. An active Build with no running session is what the UI calls paused; the store has no paused status.
9. **Review** (`Builds.review`): the Build's commits, oldest first, each with its files and diff; what's uncommitted in the worktree; agent settings files that changed and were left out; the docs check's findings; a failed setup command's output; and whether a merge would be a fast-forward, a merge commit or refused. A commit's diff is cut at 256 KiB and a review at 2 MiB. Everything is shown as plain text ([invariant 10](invariants.md)).
10. **Request changes:** the user's note, at most 2000 characters, is stored on the Build. A running session is ended and relaunched, a paused one is started, and the turn "The user asked for changes…" starts by itself. `changes_done` makes one follow-up commit with the trailer `Lokkit-Change`. The Build isn't ready again until then.
11. **Merge** (`BuildActions.merge`, then `Builds.merge`): after a native confirmation, Lokkit ends the Build's session and merges the commit the user reviewed into the base branch in the main checkout: a fast-forward when the base hasn't moved, else a merge commit "Merge Build: <title>". Then it records the Build as merged and the plan as completed, rebuilds the generated docs on the main checkout and commits them alone if they changed, and removes the worktree and branch. A merge is refused, and changes nothing, when:
    - a task or a requested change isn't committed yet;
    - the branch changed outside Lokkit, or after the review the user saw;
    - the worktree has uncommitted changes other than agent settings files;
    - the project is on another branch, or has uncommitted changes to tracked files;
    - the merge would conflict. The review lists the files.
12. **Discard:** after a native confirmation, Lokkit ends the session, removes the worktree through `git worktree remove` and deletes the branch. It removes only the folder it recorded, checked again to be Lokkit's own ([invariant 3](invariants.md)). The plan becomes a draft again.
13. **Lokkit's git** (`src/app/main/git.ts`): the only code that runs git. It runs outside every sandbox on a worktree an agent wrote, so it trusts nothing there: each call names the git directory Lokkit recorded, hooks and fsmonitor are off, no diff runs an external driver, there's no shell, and each call has a time limit and an output cap ([traps](traps.md)).

Since M4b a merge whose only conflict is the decisions index is finished by rebuilding the index, and the review warns of a duplicate ADR number (below).

### Scratch worktrees, plan changes and docs setup (built in M4b)

Verified live on 2026-12-11 and 2026-12-12 ([live-session checklist](../checklists/live-sessions.md), §11.1–§11.2; [ADR-0017](decisions/ADR-0017-scratch-worktrees-for-discuss-and-plan.md), [ADR-0018](decisions/ADR-0018-plan-changes-mid-build-through-a-planner-revision.md), [ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).

**Scratch worktrees** (`src/app/main/scratch.ts`): a throwaway copy of the project at HEAD, with no branch, where a Discuss or Plan agent can run commands that write, such as tests and builds.

1. **In the launch:** every Discuss and Plan launch makes the thread's scratch path writable (`scratchPaths` in `src/app/main/policy.ts`). Nothing is there until the agent asks.
2. **Asking:** the agent calls `scratch`. The first call starts a preparation and answers `preparing`; later calls answer `preparing`, then `ready` with the path and the head commit, or `failed` once, after which the next call tries again. `fresh: true` replaces a ready one with a new copy of the current HEAD.
3. **Preparing:** the project must be a git repository with a commit. Lokkit adds a detached worktree at HEAD in the staging folder, which no agent can write, runs the project's setup command there as for a Build, then moves it to the scratch path with `Git.moveWorktree` ([traps](traps.md)). So Lokkit never runs anything in a folder the agent can write. A folder at either path that git doesn't list is refused, "…holds something Lokkit didn't make. Ask the user to delete it.", and left alone; one that git lists, left by a crash, is removed first.
4. **Lifetime:** one per thread, kept across Switch to Plan, removed when the thread's session ends for good, such as on closing it. Which worktrees are ready is kept only in the main process's memory.
5. **Removal and leftovers:** only through `git worktree remove`, never a recursive delete. When a window opens a project, `sweep` removes the scratch and staging worktrees git lists under that project's folder, except those of its running sessions. A Build's `b-…` worktree never matches.

**Keys during a restart** (`sessions.ts`, `held`): while Switch to Plan, an approved revision, Request changes or a planner's hand-off restarts a session, what the user types is held, at most 64 KiB, and written to the new process at its first output. If the restart fails, the keys are dropped and the error says so.

**A plan change** ([ADR-0018](decisions/ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)):

1. **The Build proposes:** a Build agent whose plan is wrong calls `propose_plan_change` with a reason and a proposal. It's taken only from an active Build with no change waiting, in the Build's queue, and the agent is told to stop and wait. While a change waits, `task_done` and `changes_done` are refused, and so is a merge. The Build's line reads "Plan change proposed: <reason>. Waiting for the planner's revision."
2. **The planner is reached:** the window opens the planner thread that wrote the Build's plan, with no click: a closed thread is resumed, an open one restarts in place. Its first turn is "A Build proposes a change to your plan. Call Lokkit's get_plan tool to read it." `get_plan` then includes the proposal. A failed delivery is recorded on the change, and the line offers Send to planner again.
3. **The planner revises:** it saves the whole revised plan with `save_plan`, `basedOn` the Build's plan. The store refuses a revision that doesn't start with the Build's finished tasks, unchanged and in order, and links an accepted one to the change. Nothing in the Build changes yet.
4. **The user decides:** the line offers Read revision, Approve revision… and Dismiss proposal. Approve shows a native confirmation, "Switch the Build to “<title>”?", with the tasks kept, added and removed; after it Lokkit reads the same again, ends the Build's session, switches the Build to the revision (the old plan is cleared), and resumes the session with "Continue the Build…". Dismiss clears the change in the store, then ends the Build's session and resumes it with "The user dismissed your plan change. The plan stays as it is…", because the agent was told to wait (MF6, fixed after the live check; not yet checked live again).

**Docs setup** (`BuildActions.initDocs` in `src/app/main/actions.ts`): a project with no engineering docs gets "This project has no engineering docs." and Set up docs… at the top of the Plans pane. The native confirmation lists the files Lokkit would create, those already there, and the pointer-block files; Lokkit reads the same again after it. It never overwrites a file. It commits the files it created and the pointer-block files that had no uncommitted changes in one commit, "Set up engineering docs" with the trailer `Lokkit-Docs: init`, hooks and signing off. A pointer-block file with the user's own changes gets the block and is left for them to commit.

**The decisions index at merge** (`#mergeState` in `src/app/main/builds.ts`, `#mergeRegenerating` and `duplicateDecisions` in `src/app/main/git.ts`):

- When a merge's only conflict is `docs/engineering/decisions/README.md`, the review says "Lokkit will rebuild the decisions index". The merge then stops at the conflict, the index is rebuilt from the merged records and staged, and the merge is committed. Any failure aborts it and leaves the checkout as it was. Any other conflict is still refused, and so is the rebuild while the decisions folder holds files git doesn't track.
- Before any merge, Lokkit reads the merged tree for ADR numbers that two record files would share, and the review says "ADR-0001 would be used by two decision records: renumber one afterwards"; the merge confirmation says it too. It doesn't block the merge; `lokkit docs check` reports the duplicate afterwards.

### Skills and the MCP allowlist (built in M5 plan A)

Built and unit-tested on 2026-12-12; the live check is M5's §12.4 and §12.7 ([ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md), [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)).

**Skills in every launch:**

1. **At app start,** `main.ts` reads the skills' front matter once (`readSkills` in `src/app/main/policy.ts`). If that fails, every launch is refused with a message that names the file.
2. **Claude Code** gets `--plugin-dir <src/app/plugin>` on every launch, so the skills are `lokkit:<name>`, and `Skill` is in Discuss and Plan's `--tools` list.
3. **Each mode's prompt** ends with a "Lokkit's skills" section (`skillsSection`, appended by `launchPrompt`). For Claude Code it names the `lokkit:` skills and each SKILL.md's path as a fallback. For Codex it lists the 23 skills with their descriptions and absolute paths, and says to read a skill's SKILL.md before using it. Both say to use Lokkit's skills rather than same-named ones, and to tag plan tasks with bare names.
4. **The prompts' rules:** Plan carries the frontend, design-direction and reference rules, and Build the verification, design-aware and reference rules. A frontend task ticks `unverified: <reason>` while the Build sandbox blocks browsers.

**The MCP allowlist** (row 43): the user-level MCP servers a project's sessions may run, outside the sandbox, in every mode, auto-approved. This is the exception to [invariants 2 and 3](invariants.md).

```text
File → MCP Servers… ─▶ mcp-servers:get ─▶ Sessions.userMcpServers ─▶ mcpServerViews (name, CLIs, command)
Save ─▶ mcp-servers:set { names } ─▶ actions.setMcpAllowlist: read, confirm (native), read again ─▶ store
launch ─▶ #spawn: store's list ─▶ user-level definitions ─▶ Claude: 0600 file + --mcp-config; Codex: approve, not disabled
```

1. **The dialog** (`src/app/renderer/McpServersDialog.tsx`) lists the servers from the user's Claude Code and Codex settings, with ticks for the saved list. The window sees each server's name, CLIs and command only.
2. **Saving** goes through `actions.setMcpAllowlist`, behind a native confirmation that names each new server's command. The list is stored in `state.json` as `mcpAllowlist`.
3. **At each launch** `#spawn` reads the project's list. When it's empty, nothing more runs and the arguments are as before. Otherwise, for Claude Code it reads the top-level `mcpServers` of the user's `.claude.json`. It writes the allowlisted definitions to a 0600 file in `<userData>/run`, passes that file as a second `--mcp-config` value, and removes it when the process ends. For Codex it lists the servers again from `<userData>/run`, refuses a project that redefines an allowlisted name, and leaves the allowlisted ones on and approved.

### Notifications, the cap, the login PATH and packaging (built in M6)

Built and unit-tested on 2026-12-12; the live check is §13.5–§13.8 ([ADR-0019](decisions/ADR-0019-notifications-from-lokkits-own-build-state.md), [ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0020](decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md)).

```text
Builds.needsUser / taskDone / changesDone / proposePlanChange, Store.savePlan, Sessions onExit
  ─▶ onBuildEvent / buildStopped (after the write; errors caught) ─▶ main.ts notifyBuild (setImmediate)
  ─▶ project open in a window? ─▶ Notifier (notify.ts): nothing while a window is focused, else banner + bounce + badge
```

1. **Notifications** (`src/app/main/notify.ts`): five events from Lokkit's own seams: needs you, ready to review, stopped (a Build session that exited on its own and now reads "paused"), plan change and revision. The text is "Lokkit" and `<folder>: “<plan title>” <fixed words>`, through `plain()`, with the title cut to 80 characters. A click only brings that project's window forward. Focusing any window clears the badge. Discuss and Plan never notify, and nothing replays at start.
2. **The cap** (`MAX_OPEN_BUILDS = 3`, `buildCap` in `policy.ts`): `Builds.#preflight` refuses a 4th open Build of a project, and `start` checks again right before `git worktree add`, counting starts already past that check. `projectState` sends the reason as `buildCap`, and the Plans pane disables Approve Build and shows the reason under the actions.
3. **The login shell's PATH** (packaged app only): before the first window, `readLoginPath` (`sessions.ts`) runs `$SHELL -lic` with a 5 s limit and a minimal environment, and `parseLoginPath` (`policy.ts`) takes the last marked line. On success it replaces `process.env.PATH`; otherwise `pickBin`'s not-found message says why and names the PATH it searched (`pathNote`).
4. **Packaging** (`scripts/package.ts`, `npm run package`, dev only): `electron-vite build`, `@electron/packager` for darwin/arm64 with asar off and bundle id `dev.lokkit.app`, the fuses (RunAsNode on, the inspector arguments off, ad-hoc signature redone), a `ditto` zip, and the CLI built with `tsc` and packed with `npm pack`. Both land in `dist/` ([dev-workflow](dev-workflow.md)).
5. **Closing a session** also ends its detached orphans that `ps -E` can't tag, by a fenced cwd match: parent 1, started after the CLI, cwd inside this session's own Build or scratch worktree and never the project, read with one `lsof` per candidate (`cwdOrphans` in `sessions.ts`; [traps](traps.md)).
6. **Claude Code's escape check** (`checkEscapes`, `sandboxEscape` in `policy.ts`) reads every user, remote and managed settings source, and the managed profile converted by `/usr/bin/plutil` ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). Every Claude Code launch denies writes to `~/.npm/_logs` ([traps](traps.md)).

### Flow

1. **Discuss and Plan** (built in M2 and M3): the agent runs read-only in the project's main checkout ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)), runs commands that write in its scratch worktree (built in M4b), and saves the plan through an MCP plan tool ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
2. **Build approval** (built in M4a): the planner asks for a Build, and the user approves it in the UI. Lokkit creates a worktree and branch and starts a fresh agent session there with the saved plan ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)).
3. **Per task** (built in M4a): the agent signals the task is done, and Lokkit rebuilds the generated docs files, commits the worktree and ticks the task, with no stop for the user ([ADR-0016](decisions/ADR-0016-builds-run-straight-through-review-at-merge.md), which supersedes [ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md)).
4. **A plan change** (built in M4b): the Build agent proposes, its planner revises, and the user approves the revision or dismisses the proposal ([ADR-0018](decisions/ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)).
5. **End of plan** (built in M4a): the user reviews the branch, may ask for changes, and merges it from Lokkit or discards it ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)). Lokkit rebuilds the generated docs after the merge ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).

### Trust boundaries

- **Agents to Lokkit's state:** only through the MCP tools ([invariant 1](invariants.md)). Since M3 these reach the store only through the socket, with a token that names the calling session. The store's folder is outside the project, and agents' sandboxes don't grant it ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)). Any same-user process that reads a token from the process list can call as that session ([traps](traps.md)).
- **Renderer to main process (built in M2):** only through the typed `window.lokkit` API. The main process checks each message's sender and payload, and a window reaches only its own sessions ([conventions](conventions.md)).
- **Agent-written content to the renderer:** untrusted, so it can't trigger privileged actions ([invariant 10](invariants.md)). In M2 it reaches the page only as xterm terminal data, and its OSC 8 links do nothing when clicked.
- **Approvals** (built in M4a): only from a user action in the UI, confirmed in the main process in a native dialog whose text comes from the main process's own data ([invariants 1 and 10](invariants.md)). Starting, merging and discarding a Build, saving the setup command, and since M4b switching a Build to a revision and setting up docs each wait for it. No MCP tool reaches any of them: `request_build` only marks a plan, and `propose_plan_change` and a revision's `save_plan` change nothing in the Build.
- **Discuss and Plan agents to their scratch worktree** (built in M4b): they can write only it and the temp folders. Lokkit makes it, and runs the setup command, in a staging folder they can't write, moves it with its own rename, and removes only worktrees git lists ([invariant 2](invariants.md), [ADR-0017](decisions/ADR-0017-scratch-worktrees-for-discuss-and-plan.md)).
- **Build agents to the project** (built in M4a): a Build agent writes only its worktree and temp folders, and never commits; the sandbox denies it the worktree's git data ([invariants 3 and 4](invariants.md)). Its work reaches the base branch only through Lokkit's merge, after the user's review.
- **Lokkit's git to a Build worktree** (built in M4a): Lokkit's git runs with the user's rights on files an agent wrote, so `git.ts` never reads the worktree's own `.git` file and runs no hook or diff driver.
- **The setup command:** runs outside any sandbox with the user's rights. Only the user sets it, behind a confirmation that shows it, and the Approve confirmation shows it again. It isn't read from the project, so an agent can't change it.
- **Allowlisted MCP servers** (built in M5): they run outside the agents' sandboxes with the user's rights, in every mode. Only the user adds one, in the MCP Servers dialog, behind a confirmation that names its command. Only the user's own definitions are used, never a project's ([invariants 2 and 3](invariants.md), [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)).
- **MCP server to project files:** none; the relay writes nothing, and `docs_check` only reads ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).
- **Network:** no listener; the channel is a Unix socket ([invariant 7](invariants.md), [ADR-0008](decisions/ADR-0008-no-network-listener.md)). The main process takes SIGUSR1, so the signal can't open Node's inspector port. The packaged app also has Electron's `EnableNodeCliInspectArguments` fuse off; that no port opens after `--inspect` and SIGUSR1 is checked at the M6 merge gate, step 7 ([traps](traps.md), [ADR-0020](decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md)).

### Open decisions

- **(a) Where Lokkit's state lives:** *resolved in M3 (2026-12-10).* The app's own data folder, one folder per project, written only by the main process ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **(b) The channel from the MCP server to the app:** *resolved in M3 (2026-12-10).* A Unix socket in the app's data folder, with a per-spawn token ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **(c) Where notifications come from:** *resolved in M6 (2026-12-12).* From Lokkit's own Build state, at the points where it writes it or where a Build session exits, never from the agents' terminals ([ADR-0019](decisions/ADR-0019-notifications-from-lokkits-own-build-state.md)).
- **(d) How each agent gets the MCP server at launch:** *resolved in M0 (2026-12-09).* Claude gets `--strict-mcp-config --mcp-config` with only Lokkit's server, plus `--no-chrome`. Codex gets `-c mcp_servers.lokkit.*` with `default_tools_approval_mode="approve"`; the user's other servers and the TUI's `codex_tui` server are turned off. Since M5, the user-level servers on the project's MCP allowlist run too (above). The flags are in [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md#verified-mechanism).

**Prototype questions** are listed in each ADR's To verify section: [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md#to-verify) (launch limits), [ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md#to-verify) (review wait and notifications), [ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md#to-verify) (skills loading), [ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md#to-verify) (the docs CLI inside the agents' sandboxes), and [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md#to-verify) (golden tests). The [roadmap](../roadmap.md) schedules each item, and each open or deferred item here, in a milestone.

### Deferred (not decided)

- (none). The cap of 3 open Builds per project was built in M6 (above; [ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)).

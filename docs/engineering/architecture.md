## Architecture

> **Partly built.** Built so far: the docs module and the `lokkit docs` CLI (M1), the app window with Discuss and Plan sessions (M2), and the MCP relay, the project store, saved plans, threads and notes (M3), each under its own heading below. Builds, worktrees, commits, the tracker and review are the approved design, with no code yet. Rewrite each part from the code as it lands.

### Components

- **Lokkit app**, built with Electron ([ADR-0001](decisions/ADR-0001-electron-app-running-unmodified-agent-clis.md)):
  - **Main process:**
    - opens projects, one per window (built in M2);
    - creates git worktrees and branches, and makes commits and merges, committing only the changes the user reviewed ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md));
    - runs the docs module: rebuilds the ADR index and the `AGENTS.md`/`CLAUDE.md` pointer blocks when it prepares each task's review and after merges, runs check, and offers init ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md));
    - launches the agent CLIs in terminal panels with each mode's flags, and warns when an installed CLI version differs from the last verified one ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). Built in M2 for Discuss and Plan;
    - is the only writer of Lokkit's state, and serves the agents' tool calls over a Unix socket (built in M3, [ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md));
    - owns Build approval and notifications.
  - **Renderer:** the sandboxed UI. It shows the thread list, terminal panels, and the plans and notes pane (built in M2 and M3), and later the tracker, diff review and approvals. It treats everything agents write as untrusted ([invariant 10](invariants.md)).
- **Agent processes:** the unmodified `claude` and `codex` CLIs, signed in by the user ([ADR-0002](decisions/ADR-0002-users-sign-in-to-their-own-agents.md)).
- **Lokkit MCP server** (`src/mcp/server.ts`, built in M3 as `out/main/mcp.js`): a stdio relay that each agent CLI launches on Electron's Node. It holds no state, offers the ten tools in `src/mcp/tools.ts`, and forwards each call to the main process over the socket. It writes nothing anywhere ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md), [ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **`lokkit docs` CLI** (`src/cli/lokkit.ts`, built in M1):
  - docs-only `init`, `check` and `update`, calling the same docs module the main process will use (`src/docs/`);
  - writes the `pi-docs`-compatible format ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md), [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md));
  - runs from source until M6, then ships in the npm package of the approved distribution, an npm package plus an unsigned app ([Overview](../Overview.md#unchanged-from-2026-12-08)).
- **State:** saved plans, threads and notes (built in M3), and later the task tracker and Build approvals ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)). It lives in the app's data folder, one folder per project ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).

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
4. **Switch to Plan, Claude Code · Discuss only:** the main process runs the launch checks first, then ends the Discuss session as in step 6 and waits for it to exit. Then it starts `claude --resume` with the same conversation id and the Plan prompt, so two processes never share a conversation (row A). Before the first message, during another switch, or when a check fails, the switch is refused and Discuss keeps running ([ADR-0012](decisions/ADR-0012-discuss-to-plan-by-resume-relaunch.md)).
5. **Codex · Discuss** gets one combined prompt: Discuss, then Plan when the user asks. Codex has no Switch to Plan, because `codex resume` keeps a thread's first prompt (row B, [traps](traps.md)).
6. **Ending:** closing a thread (⌘W, or its ×) or a window ends its sessions; a thread's row stays, as a past thread. `ps` finds the session's other processes: those below the CLI, and those whose environment carries its `LOKKIT_SESSION` tag, orphans included. The CLI's process group and theirs get SIGHUP, SIGKILL for the CLI after 3 s, and SIGKILL for them all once it exits. Quitting waits for every session to exit, then exits. A detached orphan of Apple's own programs isn't found ([traps](traps.md)).

Discuss and Plan launches are equally read-only: only the prompt differs (`launchPrompt` in `src/app/main/policy.ts`).

### Plans, threads and notes (built in M3)

Verified live on 2026-12-10 ([live-session checklist](../checklists/live-sessions.md), §9.1–§9.2; [ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md), [ADR-0015](decisions/ADR-0015-threads-notes-resume-and-relink.md)).

```text
claude / codex ──stdio──▶ relay (out/main/mcp.js) ──Unix socket──▶ channel.ts ──▶ tools.ts ──▶ store.ts ──▶ <userData>/projects/<key>/
                         ELECTRON_RUN_AS_NODE=1,      {v:1, token, tool,     token → session     plans.ts: check,
                         LOKKIT_SOCKET, LOKKIT_TOKEN   arguments, thread?}                        title, diff
```

1. **The relay** (`src/mcp/server.ts`, built to `out/main/mcp.js`): each session's CLI starts it from the launch arguments, as Lokkit's own binary in Node mode. It lists the ten tools in `src/mcp/tools.ts` and sends each call as one JSON line to the socket, with the token from its environment and, for Codex, the thread id from the call's `_meta`. It keeps no state and writes no files.
2. **The channel** (`src/app/main/channel.ts`): the main process listens on `<userData>/run/mcp.sock`, folder 0700, socket 0600, and removes it on quit. It refuses a path over 100 bytes, a line over 1 MiB, more than 64 connections, and a connection idle for 10 s. A call whose token doesn't name a live session is refused. A token is 32 random bytes, new for every spawn, and dies with its session.
3. **The tools** (`src/app/main/tools.ts`): each call acts for the token's session, its project, thread and CLI, never for ids in its arguments. `check_plan`, `diff_plans` and the title come from `src/app/main/plans.ts`; `docs_check` runs the docs module on the project read-only.
4. **The store** (`src/app/main/store.ts`): one folder per project, keyed by the first 32 hex characters of the SHA-256 of its real path, with `project.json`, `state.json` (threads, plans, notes) and `plans/<id>.md`. A plan's file is written once and checked against its SHA-256 on every read ([invariant 9](invariants.md)). `state.json` is replaced through a temp file and a rename. An unreadable file or unknown version stops all writes. Only the main process writes, and the single-instance lock keeps it to one process. Limits: 2000 plans, 5000 notes, 20 notes and 1000 characters a note per call, 80-character titles.
5. **Plans:** a project holds several; each belongs to the thread that saved it, which has at most one draft. A save that repeats any plan that isn't cleared returns that plan. Agents clear and restore only their own thread's plans, the user any ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
6. **Threads:** a session's thread is saved at its first message, after Switch to Plan, when Codex's id is learned, and at exit. Closing keeps its row. Resume relaunches it in its saved mode with `claude --resume <id>` or `codex resume <id>`, through the same launch checks ([ADR-0012](decisions/ADR-0012-discuss-to-plan-by-resume-relaunch.md)). Codex's id comes from its tool calls, else from the one matching session file begun in that launch's window. Only the user renames a thread.
7. **Notes:** typed notes per thread (requirement, decision, constraint, question, preference, implementation, lesson), added with `add_notes` and read with `get_notes`.
8. **The window:** threads on the left (`ThreadList.tsx`), the terminal in the centre (`SessionPanel.tsx`), plans and notes on the right (`PlansPane.tsx`). The main process pushes the project's state on every change (`onState`); the pane shows a plan's text and section diffs as plain text, never HTML ([invariant 10](invariants.md)).
9. **Re-link:** a project opened at a new path starts empty. File → Re-link Moved Project… lists saved state whose folder no longer exists and, after confirmation, merges one into the open project and forgets the old folder. Claude Code threads begun in the old folder may not resume ([traps](traps.md)).

### Flow (planned)

1. **Discuss and Plan** (built in M2 and M3): the agent runs read-only in the project's main checkout ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)) and saves the plan through an MCP plan tool ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
2. **Build approval:** the user approves the Build in the UI. Lokkit creates a worktree and branch and starts a fresh agent session there with the saved plan ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)).
3. **Per task:** the agent signals the task is done, Lokkit rebuilds the generated docs files and shows the diff with any check warnings, and after the user accepts, Lokkit commits, if the worktree still matches what was reviewed, and ticks the task ([ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md), [ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).
4. **End of plan:** the user reviews the branch and merges it from Lokkit ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)). Lokkit warns before a merge that would duplicate an ADR ID, resolves conflicts limited to generated docs files by rebuilding them, and rebuilds them after the merge ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).

### Trust boundaries

- **Agents to Lokkit's state:** only through the MCP tools ([invariant 1](invariants.md)). Since M3 these reach the store only through the socket, with a token that names the calling session. The store's folder is outside the project, and agents' sandboxes don't grant it ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)). Any same-user process that reads a token from the process list can call as that session ([traps](traps.md)).
- **Renderer to main process (built in M2):** only through the typed `window.lokkit` API. The main process checks each message's sender and payload, and a window reaches only its own sessions ([conventions](conventions.md)).
- **Agent-written content to the renderer:** untrusted, so it can't trigger privileged actions ([invariant 10](invariants.md)). In M2 it reaches the page only as xterm terminal data, and its OSC 8 links do nothing when clicked.
- **Approvals:** only from a user action in the UI, confirmed in the main process ([invariants 1 and 10](invariants.md)).
- **MCP server to project files:** none; the relay writes nothing, and `docs_check` only reads ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).
- **Network:** no listener; the channel is a Unix socket ([invariant 7](invariants.md), [ADR-0008](decisions/ADR-0008-no-network-listener.md)). The main process takes SIGUSR1, so the signal can't open Node's inspector port. M6 turns off the inspector at build time ([traps](traps.md)).

### Open decisions

- **(a) Where Lokkit's state lives:** *resolved in M3 (2026-12-10).* The app's own data folder, one folder per project, written only by the main process ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **(b) The channel from the MCP server to the app:** *resolved in M3 (2026-12-10).* A Unix socket in the app's data folder, with a per-spawn token ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **(c) Where notifications come from:** terminal bells and notification escape sequences, or Lokkit's own MCP calls. → M6
- **(d) How each agent gets the MCP server at launch:** *resolved in M0 (2026-12-09).* Claude gets `--strict-mcp-config --mcp-config` with only Lokkit's server, plus `--no-chrome`. Codex gets `-c mcp_servers.lokkit.*` with `default_tools_approval_mode="approve"`; the user's other servers and the TUI's `codex_tui` server are turned off. The flags are in [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md#verified-mechanism).

**Prototype questions** are listed in each ADR's To verify section: [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md#to-verify) (launch limits), [ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md#to-verify) (review wait and notifications), [ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md#to-verify) (skills loading), [ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md#to-verify) (the docs CLI inside the agents' sandboxes), and [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md#to-verify) (golden tests). The [roadmap](../roadmap.md) schedules each item, and each open or deferred item here, in a milestone.

### Deferred (not decided)

- A cap of 3 parallel Builds per project. → M6
- A per-project setup command run when a Build worktree is created. → M6

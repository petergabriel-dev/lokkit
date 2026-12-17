## Architecture

> **Partly built.** Built so far: the docs module and the `lokkit docs` CLI (M1), the app window with Discuss and Plan sessions (M2), the MCP relay, the project store, saved plans, threads and notes (M3), Builds with their worktrees, commits, tracker, review and merge (M4a), and scratch worktrees for Discuss and Plan, plan changes, docs setup from the app and the merge that rebuilds the decisions index (M4b), Lokkit's skills with their prompt rules and the per-project MCP allowlist (M5 plan A), notifications, the cap of 3 open Builds, the login shell's PATH and local packaging (M6), the chat view with its two agent drivers, sign-in and the data-folder rule (M7), the server process that owns state and agents (M8a), conversations that Lokkit logs, the model picker, the agent switch and Code mode (M8b), proposal cards drawn with OpenUI (M8c), and Home, the project's Coordinator conversation, with its Plan handoff and per-project defaults (M9a), each under its own heading below. M7 removed the terminal, scratch worktrees and the launch-escape checks. M6's live check is §13.5–§13.8 of the [live-session checklist](../checklists/live-sessions.md), M7's is §14, M8a's §15, M8b's §16, M8c's §17 and M9a's §18. Rewrite each part from the code as it changes.

### Components

- **Lokkit app**, built with Electron ([ADR-0001](decisions/ADR-0001-electron-app-running-unmodified-agent-clis.md)):
  - **Electron process** (`main.ts`; the main process until M8a split it, [ADR-0023](decisions/ADR-0023-a-server-process-owns-lokkits-state-and-agents.md)):
    - opens projects, one per window (built in M2), and keeps each window's project;
    - holds the menus, every native dialog (folder choice, confirmations, the error boxes) and notifications;
    - takes the single-instance lock, reads the login shell's PATH (packaged app), then starts the server and is its only client;
    - checks each window message's sender, then forwards it to the server with the owner window and its project from its own state, and sends the server's events to the owning window.
  - **Server process** (`server.ts`, `api.ts`, `rpc.ts`, built to `out/main/server.js`; built in M8a, [ADR-0023](decisions/ADR-0023-a-server-process-owns-lokkits-state-and-agents.md)): the app's own binary run as Node, a child of the Electron process, with no Electron import. It:
    - checks every request's payload with `policy.ts`, and asks the Electron process for a native confirmation before any approval;
    - creates a git worktree and branch for each Build, commits each task its agent signals done, and merges the branch after the user's review (built in M4a; [ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0016](decisions/ADR-0016-builds-run-straight-through-review-at-merge.md));
    - runs the docs module: rebuilds the ADR index and the `AGENTS.md`/`CLAUDE.md` pointer blocks before each Build commit and after a merge, and runs check for the review (built in M4a); sets up a project's docs from the Plans pane, and rebuilds the decisions index to finish a merge whose only conflict is that index (built in M4b; [ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md));
    - starts each agent session through its driver, Claude Code through the Agent SDK (`claude.ts`) and Codex through `codex app-server` (`codex.ts`), under the data-folder rule, and warns when an installed CLI version differs from the last verified one ([ADR-0021](decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md), [ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)). Sessions were built in M2 for Discuss and Plan and in M4a for Build, in a terminal until M7;
    - is the only writer of Lokkit's state, and serves the agents' tool calls over a Unix socket (built in M3, [ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md));
    - owns Build approval, merge and discard, each behind a native confirmation (built in M4a), and a revision's approval and docs setup, likewise (built in M4b). It sends a notification's text from its own Build state, and the Electron process posts it (built in M6, [ADR-0019](decisions/ADR-0019-notifications-from-lokkits-own-build-state.md));
    - checks each CLI's sign-in and starts its own login on request (`auth.ts`, built in M7; [ADR-0021](decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)).
  - **Renderer:** the sandboxed UI. It shows the thread list, session panels, and the plans and notes pane (built in M2 and M3), each session's chat view (`Chat.tsx`, `chat.ts`; built in M7, replacing the terminal), Build rows, Build panels, the review and the setup-command dialog (built in M4a), the plan-change line, a revision's view and the docs offer (built in M4b), and the MCP Servers dialog (built in M5). It treats everything agents write as untrusted ([invariant 10](invariants.md)).
- **Lokkit's skills** (`src/app/plugin/`, built in M5): a Claude Code plugin folder holding only `.claude-plugin/plugin.json` and the 23 skills in `skills/`, with their notices ([ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md)). The packaged app ships it as real files at the same place relative to `out/main/`, with asar off, so `PLUGIN_DIR` is the same in a dev run (built in M6, [ADR-0020](decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md)).
- **Agent processes:** the user's own unmodified `claude` and `codex`, signed in by the user through each CLI's own login ([ADR-0021](decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)). Each runs under the data-folder rule ([ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)).
- **Lokkit MCP server** (`src/mcp/server.ts`, built in M3 as `out/main/mcp.js`): a stdio relay that each agent CLI launches on Electron's Node. It holds no state, offers the twenty tools in `src/mcp/tools.ts` (ten in M3, five for Builds in M4a, `propose_plan_change` in M4b, `read_conversation` in M8b, `propose` in M8c, `start_plan` in M9a and `get_work` in M9c; M4b's `scratch` went in M7), and forwards each call to the server process over the socket. It writes nothing anywhere ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md), [ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **`lokkit docs` CLI** (`src/cli/lokkit.ts`, built in M1):
  - docs-only `init`, `check` and `update`, calling the same docs module the server process uses (`src/docs/`);
  - writes the `pi-docs`-compatible format ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md), [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md));
  - runs from source in a checkout, and ships as built JavaScript in a local npm tarball beside the ad-hoc signed app (built in M6, [ADR-0020](decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md)).
- **State:** saved plans, threads and notes (built in M3), and each Build's record with its tracker, plus the project's setup command (built in M4a) and MCP allowlist (built in M5; [ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)). It lives in the app's data folder, one folder per project ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **Build worktrees:** `~/.lokkit/worktrees/<project key>/<build id>`, outside the project and outside Lokkit's state ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)).
- **Lokkit's data folder:** `~/Library/Application Support/Lokkit` (Electron's `userData`), holding the state and the socket. No agent can write it ([ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)).

```text
┌──────────────────────── Lokkit app (Electron) ────────────────────────┐
│  renderer (sandboxed UI)      ◀─IPC─▶   Electron process (main.ts)    │
│   threads, chat view,                    windows, menus, dialogs,     │
│   plans + notes, tracker,                notifications, sender check  │
│   diff review, approvals                      │ private channel (fd 3) │
│                                               ▼                       │
│                          server process (out/main/server.js)          │
│                           projects' state (store), worktrees, commits,│
│                           merges, agent drivers, sign-in, the socket  │
└──────────────────────────────────────┬────────────────────────────────┘
                                       │ starts under the data-folder rule
                     ┌─────────────────┴─────────────────┐
                     ▼ Agent SDK                         ▼ app-server (JSON-RPC)
            claude (unmodified)                 codex (unmodified)
                     │ stdio                             │ stdio
                     ▼                                   ▼
          Lokkit MCP relay (one per session) ── Unix socket ──▶ server process
```

### The server process (built in M8a)

Verified live on 2026-12-15 ([live-session checklist](../checklists/live-sessions.md), §15; [ADR-0023](decisions/ADR-0023-a-server-process-owns-lokkits-state-and-agents.md)).

```text
renderer ──IPC──▶ main.ts: senderWindow, then { owner, project, payload } ──rpc──▶ api.ts: policy.ts parser ──▶ Sessions, Store, Builds, actions.ts
renderer ◀──IPC── main.ts: to the owner window, or the project's windows ◀──rpc── session:event, session:exit, auth:line, state:changed, notify
                  main.ts: native dialog, true only for its confirm button ◀──rpc── confirm { owner, confirmation }
```

1. **Start:** `main.ts` takes the single-instance lock, reads the login shell's PATH (packaged app only), then starts `server.js` on `process.execPath` with `ELECTRON_RUN_AS_NODE=1`, no `execArgv`, no `NODE_OPTIONS`, and `stdio: ["ignore", "inherit", "inherit", "ipc"]`. It sends `init { userData, pathNote? }`; the server makes the data folder, opens the store and listens on the socket. Only then does the first window open. A failed `init` shows "Lokkit can't start" and exits.
2. **The channel** (`rpc.ts`): Node's IPC channel on fd 3, a socket pair with no path or name. Messages are requests, responses by id and events, either way. A handler that throws answers `{ ok: false, error }`; a request in flight when the channel closes is rejected, and the window gets the method's refusal value (`refused` in `policy.ts`). No process the server starts holds fd 3: every spawn has a three-entry `stdio`.
3. **Window requests:** the window methods (31 since M8b, `WINDOW_METHODS`) keep their channel names. `main.ts` checks the sender (`senderWindow`) and adds the owner and project from the window's own state, never the payload. `api.ts` runs the same parser and call as `main.ts` did before M8a.
4. **Approvals:** `actions.ts` is unchanged: read, confirm, read again, act. Its `confirm` is a request to the Electron process, which shows the native dialog on the owner window. Only its confirm button counts; a closed window or channel counts as No.
5. **Ending:** Quit sends `shutdown`, which ends every session and removes the socket, then the app exits. If the Electron process goes (quit, crash, `kill -9`) the channel closes and the server does the same, then exits; so do `SIGINT`, `SIGTERM` and `SIGHUP` to the server. If the server goes first, the app shows "Lokkit has to quit" and exits. The server takes `SIGUSR1`, refuses to run with an inspector open or without the channel, and logs an uncaught error to stderr and carries on.

### Sessions (built in M2; the chat view and drivers since M7)

The app window and its sessions. Built in M2 with a terminal and verified live on 2026-12-10 ([live-session checklist](../checklists/live-sessions.md), §7); since M7 each session is Lokkit's own chat view over an agent driver ([ADR-0021](decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md), [ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md); live check §14). M2's session tabs became the thread list in M3 (below).

```text
renderer (sandboxed)          preload                 Electron process, then the server (M8a)
 OpenProject, ThreadList,   ──▶ window.lokkit ──IPC──▶ main.ts: sender ──▶ api.ts: payload
 SessionPanel: Transcript,  ◀── onEvent, onExit, ◀─IPC── sessions.ts ──▶ claude.ts ──SDK──▶ sandbox-exec ▶ claude
 Composer, QuestionCard         onState                 │            └─▶ codex.ts ──stdio──▶ sandbox-exec ▶ codex app-server
 PlansPane                                              policy.ts: claudeOptions, codexLaunch, chatEvent, prompts
```

1. **Open a project:** File → Open Project… (⌘O). The Electron process shows the folder dialog itself and checks the choice with `checkProject`, which refuses temp folders, folders that contain one, paths with `*`, `?`, `[`, `]`, `{` or `}`, and anything that isn't a folder. Each window has one project. A second project opens in a new window, and a project that's already open has its window focused.
2. **Start a session:** File → New Session (⌘T, ⇧⌘T, or "+ New thread") sends the command to the focused window, whose renderer calls `startSession`. The server process then (`#prepare`, `#preflight`, `#launch` in `sessions.ts`):
   - resolves the real binary: `LOKKIT_CLAUDE_BIN` or `LOKKIT_CODEX_BIN`, else the first one on PATH outside cmux's shim folders (`pickBin`);
   - reads its `--version`, sent with `EXPECTED_VERSIONS` so the panel can warn, and at the same time its sign-in status (`authStatus` in `auth.ts`: `claude auth status` or `codex login status`, exit code only). A CLI that says it's signed out refuses the launch with `signedOut`, and the panel offers Sign in… (below);
   - for Codex, lists the configured MCP servers with `codex --disable plugins --disable apps mcp list --json`, and launches nothing if that fails;
   - checks the folder before every launch, a resume included: it must pass `checkProject` again and resolve to the same path, and a Build's worktree must pass `checkWorktree`. Nothing else refuses a launch: the user's own sandbox settings and Codex rules no longer matter, since the agent has full access;
   - refuses a launch begun before its window was reloaded or closed: each window has a generation number, bumped by both;
   - makes a new 32-byte token for the relay (below), and starts the driver. Electron's variables, `NODE_OPTIONS`, cmux's variables and a parent Claude Code session's markers are removed from the environment, `TERM` is `dumb`, and `LOKKIT_SESSION=<session id>` is added (`childEnv`).
3. **The drivers:** each turns its agent's protocol into Lokkit's chat events (`ChatEvent` in `policy.ts`: user, delta, text, tool, question, notice, status, conversation, since M8b models, and since M8c proposal).
   - **Claude Code** (`claude.ts`): `query()` from `@anthropic-ai/claude-agent-sdk`, with options from `claudeOptions`: the user's own `claude` as `pathToClaudeCodeExecutable`, which `spawnClaudeCodeProcess` starts detached under the rule; `permissionMode: "bypassPermissions"` with Claude's own sandbox off; an `Edit(//<data>/**)` deny rule as a second layer; hooks and the built-in tool plugins off; Lokkit's relay as the only MCP server besides allowlisted ones (`strictMcpConfig`); Lokkit's plugin folder in `plugins`; the mode prompt appended to the `claude_code` preset. Lokkit chooses the session id. Messages go in as one streaming input; a `result` ends each turn. `AskUserQuestion` reaches `canUseTool` and becomes a question card.
   - **Codex** (`codex.ts`): `codex app-server` started detached under the rule, speaking newline-delimited JSON-RPC: `initialize`, then `thread/start` (the mode prompt as `developerInstructions`, `danger-full-access`, approval `never`, one `config.mcp_servers` table with the relay on and every server of the user's turned off unless allowlisted) or `thread/resume`; `turn/start` for each message; `turn/completed` ends a turn. An approval request that still arrives is declined and shown as a notice. A question comes two ways: an `item/tool/requestUserInput` request, answered through its reply, or (row 71) an agent message carrying Codex 0.175's async `questions`, shown as the same card (`asyncCard`); its answer ends the waiting turn with `turn/interrupt`, with no "Stopped.", and goes as the next turn.
   - **The rule:** both processes start through `/usr/bin/sandbox-exec -p '(version 1)(allow default)(deny file-write* (subpath "<data>"))'` (`sandboxProfile`, `wrapCommand`), so neither they nor anything they start can write Lokkit's data folder ([invariant 2](invariants.md)).
4. **Chat over IPC:** every event is capped and cleaned by `chatEvent` before it crosses IPC, and sent through the Electron process to the owner window as `session:event`. The page reduces them into rows (`applyChatEvent` in `chat.ts`, at most 2000 rows) and renders them as React text: agent Markdown through `react-markdown` with links and images as plain text ([invariant 10](invariants.md)). The user's messages go back through `session:send` (at most 64 KiB), Stop through `session:stop` (`interrupt()` or `turn/interrupt`), and a question's answers through `session:answer`. Events for a session the page has closed, or seen exit, are dropped.
5. **Switch to Plan, both agents:** Session → Switch to Plan (⇧⌘P), in a Discuss session after its first message, sends the fixed message `PLANNER_FIRST_MESSAGES.switched` into the running session and saves the thread as Plan, with no restart. Both agents' Discuss sessions carry the combined Discuss-and-Plan prompt (`combinedPrompt`), because a resumed or running session doesn't take a new system prompt. Codex's switch turn also carries the Plan prompt as its `plan` collaboration mode, which replaces its instructions (MF-M7-2) ([ADR-0021](decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md), [traps](traps.md)).
6. **Sign-in** (`auth.ts`, `Sessions.login`): Sign in… runs `claude auth login` or `codex login` with no flags and stdin closed, one login per CLI at a time. Its output lines reach the panel through `loginLine`, which strips escapes and drops any line naming an account, organisation, token or key. When the login can't start here, the panel shows the command to run in Terminal and Check again. After a sign-in, tabs that were waiting for it start in place.
7. **Ending:** closing a thread (⌘W, or its ×) or a window ends its sessions; a thread's row stays, as a past thread, or as a paused Build (below). `ps` finds the session's other processes: those below the agent, and those whose environment carries its `LOKKIT_SESSION` tag, orphans included. The agent's process group and theirs get SIGHUP, SIGKILL for the agent after 3 s, and SIGKILL for them all once it exits. Quitting waits for every session to exit, then exits. A detached orphan of Apple's own programs isn't found unless its cwd is inside the session's Build worktree ([traps](traps.md)).

Discuss, Plan and Build have the same access: everything but Lokkit's data folder. The mode is the prompt only (`launchPrompt` in `src/app/main/policy.ts`): Discuss and Plan are told not to change the project and not to commit, and a Build to stay in its worktree ([ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)).

### Plans, threads and notes (built in M3)

Verified live on 2026-12-10 ([live-session checklist](../checklists/live-sessions.md), §9.1–§9.2; [ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md), [ADR-0015](decisions/ADR-0015-threads-notes-resume-and-relink.md)).

```text
claude / codex ──stdio──▶ relay (out/main/mcp.js) ──Unix socket──▶ channel.ts ──▶ tools.ts ──▶ store.ts ──▶ <userData>/projects/<key>/
                         ELECTRON_RUN_AS_NODE=1,      {v:1, token, tool,     token → session     plans.ts: check,
                         LOKKIT_SOCKET, LOKKIT_TOKEN   arguments, thread?}                        title, diff
```

1. **The relay** (`src/mcp/server.ts`, built to `out/main/mcp.js`): each session's CLI starts it from the launch arguments, as Lokkit's own binary in Node mode. It lists the tools in `src/mcp/tools.ts` and sends each call as one JSON line to the socket, with the token from its environment and, for Codex, the thread id from the call's `_meta`. It keeps no state and writes no files.
2. **The channel** (`src/app/main/channel.ts`): the server process listens on `<userData>/run/mcp.sock`, folder 0700, socket 0600, and removes it on quit. It refuses a path over 100 bytes, a line over 1 MiB, more than 64 connections, and a connection idle for 10 s. A call whose token doesn't name a live session is refused. A token is 32 random bytes, new for every spawn, and dies with its session.
3. **The tools** (`src/app/main/tools.ts`): each call acts for the token's session, its project, thread and CLI, never for ids in its arguments. `check_plan`, `diff_plans` and the title come from `src/app/main/plans.ts`; `docs_check` runs the docs module on the project read-only.
4. **The store** (`src/app/main/store.ts`): one folder per project under `<userData>/projects/`, keyed by the first 32 hex characters of the SHA-256 of its real path, with `project.json`, `state.json` (threads, plans, notes; version 3 since M8b), `plans/<id>.md` and, since M8b, `conversations/<thread>.jsonl`. The store's root also holds `models.json`, each agent's last reported model list. A plan's file is written once and checked against its SHA-256 on every read ([invariant 9](invariants.md)). `state.json` is replaced through a temp file and a rename. An unreadable file or unknown version stops all writes. Only the server process writes, and it is started only after the Electron process takes the single-instance lock, so there is one writer. Limits: 2000 plans, 5000 notes, 20 notes and 1000 characters a note per call, 80-character titles.
5. **Plans:** a project holds several; each belongs to the thread that saved it, which has at most one draft. A save that repeats any plan that isn't cleared returns that plan. Agents clear and restore only their own thread's plans, the user any ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
6. **Threads:** a session's thread is saved at its first message, after Switch to Plan, when Codex's thread id is learned (its `conversation` event), and at exit. Closing keeps its row. Resume starts the driver again in the saved mode, with the SDK's `resume` or `thread/resume`, its saved model and effort, through the same launch checks. Since M8b the panel's earlier messages come from Lokkit's own log of the conversation (`session:history`, below), and a thread from before M8b gets its agent's history imported into a log once ([ADR-0024](decisions/ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md)). Until M8b they came from the agent's own history, and Lokkit saved no conversation text. Only the user renames a thread.
7. **Notes:** typed notes per thread (requirement, decision, constraint, question, preference, implementation, lesson), added with `add_notes` and read with `get_notes`.
8. **The window:** threads on the left (`ThreadList.tsx`), the session's chat view in the centre (`SessionPanel.tsx`, `Chat.tsx`; a terminal until M7), plans and notes on the right (`PlansPane.tsx`). The server pushes the project's state on every change, and the Electron process passes it to that project's windows (`onState`); the pane shows a plan's text and section diffs as plain text, never HTML ([invariant 10](invariants.md)).
9. **Re-link:** a project opened at a new path starts empty. File → Re-link Moved Project… lists saved state whose folder no longer exists and, after confirmation, merges one into the open project and forgets the old folder. Claude Code threads begun in the old folder may not resume ([traps](traps.md)).

### Builds (built in M4a)

Verified live on 2026-12-10 and 2026-12-11 ([live-session checklist](../checklists/live-sessions.md), §10.1–§10.2; [ADR-0016](decisions/ADR-0016-builds-run-straight-through-review-at-merge.md), [ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)).

```text
renderer ──IPC──▶ main.ts ──▶ api.ts ──▶ actions.ts ──confirm (native dialog in main.ts)──▶ builds.ts ──▶ git.ts ──▶ git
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
5. **The session** (`startBuild` in `src/app/main/sessions.ts`): the agent runs in the worktree with full access except Lokkit's data folder, told by its prompt to stay in the worktree and never commit or merge; nothing enforces that ([ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)). The folder checks run first, on the worktree too (`checkWorktree`). Its first message, fixed Lokkit text (`FIRST_MESSAGES`), is sent as the session's first chat message, so the first turn starts with nothing typed. A Build has one session, its own thread ([invariant 5](invariants.md)).
6. **Straight through:** the agent calls `get_build` for the plan and tracker, works the tasks in order with no stop between them, and calls `task_done` with the task's id after each. Lokkit then rebuilds the generated docs in the worktree, commits everything there except agent settings files on the Build's branch, and ticks the task. The agent never commits ([invariant 4](invariants.md)).
   - Signals for one Build are handled one at a time. Only the tracker's next task is accepted; any other id is refused with the current task's name, and nothing is committed. A repeat for a committed task returns its commit.
   - A commit's subject is the task's title, cut to 72 characters, with the trailers `Lokkit-Build` and `Lokkit-Task`. The author and committer are the user's git identity.
   - If the branch isn't at the last commit Lokkit recorded, Lokkit commits nothing more on it. The one exception is a single commit of Lokkit's own that the app made but didn't get to record, which it records.
7. **Needs you:** `needs_user` marks the Build with a one-line reason, shown on its row and under its header. It clears when the user sends a message in the Build's session, or at the next commit.
8. **Pausing:** Stop Build, closing the thread, closing the window and quitting each end the session and leave the Build as it is. The row then shows Resume, Review and Discard Build. Resume starts the driver again in the same worktree, resuming the saved conversation, and the message "Continue the Build…" starts the turn by itself. An active Build with no running session is what the UI calls paused; the store has no paused status.
9. **Review** (`Builds.review`): the Build's commits, oldest first, each with its files and diff; what's uncommitted in the worktree; agent settings files that changed and were left out; the docs check's findings; a failed setup command's output; and whether a merge would be a fast-forward, a merge commit or refused. A commit's diff is cut at 256 KiB and a review at 2 MiB. Everything is shown as plain text ([invariant 10](invariants.md)).
10. **Request changes:** the user's note, at most 2000 characters, is stored on the Build. A running session gets the fixed message "The user asked for changes…" with no restart; a paused one is opened with it. `changes_done` makes one follow-up commit with the trailer `Lokkit-Change`. The Build isn't ready again until then.
11. **Merge** (`BuildActions.merge`, then `Builds.merge`): after a native confirmation, Lokkit ends the Build's session and merges the commit the user reviewed into the base branch in the main checkout: a fast-forward when the base hasn't moved, else a merge commit "Merge Build: <title>". Then it records the Build as merged and the plan as completed, rebuilds the generated docs on the main checkout and commits them alone if they changed, and removes the worktree and branch. A merge is refused, and changes nothing, when:
    - a task or a requested change isn't committed yet;
    - the branch changed outside Lokkit, or after the review the user saw;
    - the worktree has uncommitted changes other than agent settings files;
    - the project is on another branch, or has uncommitted changes to tracked files;
    - the merge would conflict. The review lists the files.
12. **Discard:** after a native confirmation, Lokkit ends the session, removes the worktree through `git worktree remove` and deletes the branch. It removes only the folder it recorded, checked again to be Lokkit's own ([invariant 3](invariants.md)). The plan becomes a draft again.
13. **Lokkit's git** (`src/app/main/git.ts`): the only code that runs git. It runs outside every sandbox on a worktree an agent wrote, so it trusts nothing there: each call names the git directory Lokkit recorded, hooks and fsmonitor are off, no diff runs an external driver, there's no shell, and each call has a time limit and an output cap ([traps](traps.md)).

Since M4b a merge whose only conflict is the decisions index is finished by rebuilding the index, and the review warns of a duplicate ADR number (below).

### Plan changes and docs setup (built in M4b)

Verified live on 2026-12-11 and 2026-12-12 ([live-session checklist](../checklists/live-sessions.md), §11.1–§11.2; [ADR-0018](decisions/ADR-0018-plan-changes-mid-build-through-a-planner-revision.md), [ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)). M4b also built scratch worktrees for Discuss and Plan ([ADR-0017](decisions/ADR-0017-scratch-worktrees-for-discuss-and-plan.md)) and held the keys typed during a session's restart; M7 removed both, since agents have full access and Switch to Plan no longer restarts ([ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)). Leftover scratch folders are cleaned by hand ([dev-workflow](dev-workflow.md)).

**A plan change** ([ADR-0018](decisions/ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)):

1. **The Build proposes:** a Build agent whose plan is wrong calls `propose_plan_change` with a reason and a proposal. It's taken only from an active Build with no change waiting, in the Build's queue, and the agent is told to stop and wait. While a change waits, `task_done` and `changes_done` are refused, and so is a merge. The Build's line reads "Plan change proposed: <reason>. Waiting for the planner's revision."
2. **The planner is reached:** the window opens the planner thread that wrote the Build's plan, with no click: a closed thread is resumed, and an open one in this window gets the message with no restart. Its first turn is "A Build proposes a change to your plan. Call Lokkit's get_plan tool to read it." `get_plan` then includes the proposal. A failed delivery is recorded on the change, and the line offers Send to planner again.
3. **The planner revises:** it saves the whole revised plan with `save_plan`, `basedOn` the Build's plan. The store refuses a revision that doesn't start with the Build's finished tasks, unchanged and in order, and links an accepted one to the change. Nothing in the Build changes yet.
4. **The user decides:** the line offers Read revision, Approve revision… and Dismiss proposal. Approve shows a native confirmation, "Switch the Build to “<title>”?", with the tasks kept, added and removed; after it Lokkit reads the same again, ends the Build's session, switches the Build to the revision (the old plan is cleared), and resumes the session with "Continue the Build…". Dismiss clears the change in the store, then ends the Build's session and resumes it with "The user dismissed your plan change. The plan stays as it is…", because the agent was told to wait (MF6, fixed after the live check; not yet checked live again).

**Docs setup** (`BuildActions.initDocs` in `src/app/main/actions.ts`): a project with no engineering docs gets "This project has no engineering docs." and Set up docs… at the top of the Plans pane. The native confirmation lists the files Lokkit would create, those already there, and the pointer-block files; Lokkit reads the same again after it. It never overwrites a file. It commits the files it created and the pointer-block files that had no uncommitted changes in one commit, "Set up engineering docs" with the trailer `Lokkit-Docs: init`, hooks and signing off. A pointer-block file with the user's own changes gets the block and is left for them to commit.

**The decisions index at merge** (`#mergeState` in `src/app/main/builds.ts`, `#mergeRegenerating` and `duplicateDecisions` in `src/app/main/git.ts`):

- When a merge's only conflict is `docs/engineering/decisions/README.md`, the review says "Lokkit will rebuild the decisions index". The merge then stops at the conflict, the index is rebuilt from the merged records and staged, and the merge is committed. Any failure aborts it and leaves the checkout as it was. Any other conflict is still refused, and so is the rebuild while the decisions folder holds files git doesn't track.
- Before any merge, Lokkit reads the merged tree for ADR numbers that two record files would share, and the review says "ADR-0001 would be used by two decision records: renumber one afterwards"; the merge confirmation says it too. It doesn't block the merge; `lokkit docs check` reports the duplicate afterwards.

### Skills and the MCP allowlist (built in M5 plan A)

Built and unit-tested on 2026-12-12; the live check is M5's §12.4 and §12.7 ([ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md), [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)).

**Skills in every launch:**

1. **At app start,** `server.ts` reads the skills' front matter once (`readSkills` in `src/app/main/policy.ts`). If that fails, every launch is refused with a message that names the file.
2. **Claude Code** gets Lokkit's plugin folder (`src/app/plugin`) in the SDK's `plugins` option on every launch, so the skills are `lokkit:<name>`.
3. **Each mode's prompt** ends with a "Lokkit's skills" section (`skillsSection`, appended by `launchPrompt`). For Claude Code it names the `lokkit:` skills and each SKILL.md's path as a fallback. For Codex it lists the 23 skills with their descriptions and absolute paths, and says to read a skill's SKILL.md before using it. Both say to use Lokkit's skills rather than same-named ones, and to tag plan tasks with bare names.
4. **The prompts' rules:** Plan carries the frontend, design-direction and reference rules, and Build the verification, design-aware and reference rules. A frontend task ticks `unverified: <reason>` when a browser can't start inside the data-folder rule (sandboxes can't nest; [traps](traps.md)).

**The MCP allowlist** (row 43): the user-level MCP servers a project's sessions may run, in every mode, auto-approved. Until M7 this was the exception to the launch limits; since then the servers run under the data-folder rule like everything else the agent starts.

```text
File → MCP Servers… ─▶ mcp-servers:get ─▶ Sessions.userMcpServers ─▶ mcpServerViews (name, CLIs, command)
Save ─▶ mcp-servers:set { names } ─▶ actions.setMcpAllowlist: read, confirm (native), read again ─▶ store
launch ─▶ #launch: store's list ─▶ user-level definitions ─▶ Claude: the SDK's mcpServers option; Codex: on and approved in thread/start's config
```

1. **The dialog** (`src/app/renderer/McpServersDialog.tsx`) lists the servers from the user's Claude Code and Codex settings, with ticks for the saved list. The window sees each server's name, CLIs and command only.
2. **Saving** goes through `actions.setMcpAllowlist`, behind a native confirmation that names each new server's command. The list is stored in `state.json` as `mcpAllowlist`.
3. **At each launch** `#launch` reads the project's list. When it's empty, only Lokkit's relay runs. Otherwise, for Claude Code it reads the top-level `mcpServers` of the user's `.claude.json` and passes the allowlisted definitions in the SDK's `mcpServers` option, beside the relay, sent at initialize: never in argv or a file (M7). For Codex it refuses a project that redefines an allowlisted name, and leaves the allowlisted ones on and approved in `thread/start`'s `config.mcp_servers` (`codexAllowed`).

### Notifications, the cap, the login PATH and packaging (built in M6)

Built and unit-tested on 2026-12-12; the live check is §13.5–§13.8 ([ADR-0019](decisions/ADR-0019-notifications-from-lokkits-own-build-state.md), [ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0020](decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md)).

```text
Builds.needsUser / taskDone / changesDone / proposePlanChange, Store.savePlan, Sessions onExit
  ─▶ onBuildEvent / buildStopped (after the write; errors caught) ─▶ api.ts notifyBuild (setImmediate) ─▶ notify event
  ─▶ main.ts: project open in a window? ─▶ Notifier (notify.ts): nothing while a window is focused, else banner + bounce + badge
```

1. **Notifications** (`src/app/main/notify.ts`): five events from Lokkit's own seams: needs you, ready to review, stopped (a Build session that exited on its own and now reads "paused"), plan change and revision. The text is "Lokkit" and `<folder>: “<plan title>” <fixed words>`, through `plain()`, with the title cut to 80 characters. A click only brings that project's window forward. Focusing any window clears the badge. Discuss and Plan never notify, and nothing replays at start.
2. **The cap** (`MAX_OPEN_BUILDS = 3`, `buildCap` in `policy.ts`): `Builds.#preflight` refuses a 4th open Build of a project, and `start` checks again right before `git worktree add`, counting starts already past that check. `projectState` sends the reason as `buildCap`, and the Plans pane disables Approve Build and shows the reason under the actions.
3. **The login shell's PATH** (packaged app only): before the first window, `readLoginPath` (`sessions.ts`) runs `$SHELL -lic` with a 5 s limit and a minimal environment, and `parseLoginPath` (`policy.ts`) takes the last marked line. On success it replaces `process.env.PATH`; otherwise `pickBin`'s not-found message says why and names the PATH it searched (`pathNote`).
4. **Packaging** (`scripts/package.ts`, `npm run package`, dev only): `electron-vite build`, `@electron/packager` for darwin/arm64 with asar off and bundle id `dev.lokkit.app`, the fuses (RunAsNode on, the inspector arguments off, ad-hoc signature redone), a `ditto` zip, and the CLI built with `tsc` and packed with `npm pack`. Both land in `dist/` ([dev-workflow](dev-workflow.md)).
5. **Closing a session** also ends its detached orphans that `ps -E` can't tag, by a fenced cwd match: parent 1, started after the CLI, cwd inside this session's own Build worktree and never the project, read with one `lsof` per candidate (`cwdOrphans` in `sessions.ts`; [traps](traps.md)).
6. **Claude Code's escape check** (`checkEscapes`) read every settings source and the managed profile for entries that let a command leave the sandbox ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). M7 removed it with the limits it guarded ([ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)).

### Conversations, the model picker, the switch and Code mode (built in M8b)

Lokkit keeps each conversation's log, offers each agent's own models, moves a conversation to the other agent, and has a fourth mode, Code ([ADR-0024](decisions/ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md), [ADR-0025](decisions/ADR-0025-code-mode-edits-the-users-checkout-without-a-build.md)). Tested with fake agents; the live check is §16 of the [live-session checklist](../checklists/live-sessions.md).

```text
driver ──ChatEvent──▶ Sessions.#deliver ──▶ store.appendConversation (user, text, tool, question, notice) ──▶ conversations/<thread>.jsonl
                                       └──▶ window (session:event)
session:history ──▶ store.readConversation ──▶ rows
session:switch  ──▶ checks ──▶ end the old agent ──▶ buildHandoff(log) ──▶ new agent; the handoff goes before the first message
read_conversation (relay tool) ──▶ the calling session's own log; since M9c, Home only, another thread's with `thread`
```

1. **The log** (`Sessions.#deliver`, `store.appendConversation`): every `user`, `text`, `tool`, `question` and `notice` event, and since M8c `proposal` (`LOGGED_EVENTS`), is appended as one JSON line before the event goes to the window. Deltas, status, conversation and models events aren't logged. A torn last line is skipped on read. A log stops at 64 MiB (`MAX_CONVERSATION_BYTES`) with one notice, and the session carries on. `session:history` reads the log, and re-link copies the logs to the new project folder.
2. **Import, once:** resuming a thread that has no log writes its agent's own history as the log before any message reaches the agent; the session's events wait until then. An empty history writes nothing, and a failed one writes nothing and shows one notice.
3. **Ids:** each driver prefixes the ids it numbers itself with a per-launch random 8 hex characters, so rows from two launches never share an id and the window merges history by kind and id (`withHistory` in `chat.ts`).
4. **The model picker:** each driver reports a `models` event once it's up: Claude's `supportedModels()`, Codex's `model/list` without hidden models. The server saves each agent's last list (`models.json`) and pushes it in the project state. The header's Model and Effort selects send `session:set-model`, which accepts only a model and effort from that session's list. The change applies from the next turn: Claude through `setModel()` and `applyFlagSettings({ effortLevel })`, Codex through `model` and `effort` on every `turn/start`. The thread saves the choice. A Build's model and effort are chosen beside Approve Build from the saved list and named in the native confirmation.
5. **The switch** (`Sessions.switchSession`, `session:switch { id, cli }` or `{ id, mode: "code" }`): from the header's Switch… menu or the Session menu, only while the session is idle. The server checks the new agent's binary, sign-in and prompt, ends the old agent and waits for it, then starts the new one in the same thread and window, in form "start". Its first message carries the handoff (`buildHandoff` in `handoff.ts`): a fixed Lokkit header, then numbered rows of the log, at most 64 KiB, kept in a fixed priority order and printed in log order. The window's row shows only the user's text. Until that message, the thread is saved with no agent session id, and resuming it starts fresh from the log the same way; the thread list marks such a thread `logged`. A change of agent drops the model and effort; Switch to Code keeps them. A Build never switches.
6. **`read_conversation`:** the relay tool added in M8b reads the calling session's own log: an index of rows, newest first, up to 32 KiB, or one row's text from an offset, 4,000 characters at a time. The handoff's header names it for rows left out. Since M9c Home may pass `thread` to read another conversation of its project the same way, under the fixed line `OTHER_CONVERSATION` ("What now?" below).
7. **Code mode:** a window starts it (File → New Session → Claude Code · Code or Codex · Code) or switches to it from Discuss or Plan. The agent runs in the project's checkout with the Code prompt (`src/app/prompts/code.md`): make the change, don't commit. At most one Code session is live per project (`Sessions.codeLive`, checked with no `await` before the session is held). Build merge and docs setup are refused while one is live, before and after the dialog. Sessions runs no git, so Lokkit never commits a Code session's changes ([invariants 1, 4 and 5](invariants.md)).

### Proposal cards (built in M8c)

An agent in Discuss, Plan or Code may suggest the user's next step as a card in the chat; only the user's click acts ([ADR-0026](decisions/ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md), [ADR-0027](decisions/ADR-0027-lokkit-draws-agent-proposals-with-openui.md)). Tested with fake agents and static renders; the visual check is in `spike/openui/CHECKLIST.md`, and the live check is §17 of the [live-session checklist](../checklists/live-sessions.md).

```text
propose (relay tool, no arguments) ──▶ proposalOptions: this mode's actions, both saved model lists, the card syntax (≤ 16 KiB)
propose { ui } ──▶ parseProposal (OpenUI's parser + Lokkit's checks) ──▶ Sessions.postProposal ──▶ chatEvent ──▶ #deliver: log, then window
window: chat.ts (one live card; earlier ones settle) ──▶ Proposal.tsx (<Renderer>, Lokkit's library) ──▶ click
click ──▶ proposalAction (card, then App.tsx) ──▶ session:switch | session:switch-to-plan | session:set-model | session:start with from
```

1. **The library** (`src/app/main/proposals.ts`): one `ProposalCard(reason, actions)` root and five actions (`SwitchAgent`, `SwitchToPlan`, `SwitchToCode`, `SetModel`, `NewThread`), defined once with OpenUI's `defineComponent`. The server builds it with placeholder renderers to parse, the renderer with React components to draw. The file imports no Node built-in, so both bundle it.
2. **The tool** (`propose` in `tools.ts`): refused in a Build. The handler reaches the session only through a two-method sink (`proposalContext`, `postProposal`) that changes nothing. A card over 4,096 bytes, with another root, an unknown component or argument, a variable, more than 3 actions, a reason that isn't 1 to 200 characters on one line, an action this mode may not take, or a model or effort outside the right saved list is refused as an error result.
3. **The event:** `{ type: "proposal", id, ui, summary }`, with a summary made from Lokkit's labels. `chatEvent` refuses it whole rather than cut it. It's logged like the other kept events, and the handoff and `read_conversation` show it as one row of its summary.
4. **The card** (`src/app/renderer/Proposal.tsx`): `<Renderer>` draws the finished string with Lokkit's library. Lokkit writes every button label (`actionLabel`); the reason is plain text. While the agent works the buttons are disabled; a refused click shows its error under the card; a card that doesn't parse shows its summary. A new card, a successful switch, model change or card-started conversation, or Dismiss settles earlier cards into records; cards from history are records.
5. **A click** sends one of the window's existing requests, checked in full by the server as if the user had used the menus. `session:switch` may carry the new agent's model and effort, and `session:start` may name the conversation it starts from: the new one's first message carries that conversation's handoff, which is only read.
6. **`request_build`'s suggestion:** it may carry a model and effort from the building agent's saved list. They prefill the selects beside Approve Build with one line, "Suggested by the planner: …"; the Build's model still comes only from the approve request.

### Home (built in M9a)

Each project's window opens on Home: a conversation that discusses, makes small changes to the checkout under Code's rules, and hands agreed work to a Plan conversation after the user's yes ([ADR-0028](decisions/ADR-0028-home-is-a-coordinator-conversation.md)). Tested with fake agents and static renders; the live check is §18 of the [live-session checklist](../checklists/live-sessions.md).

```text
Plan click on the PlanHandoff card ──▶ session:plan-handoff ──┐
start_plan (relay tool, Home only) ──▶ PlanSink.handoff ───────┴──▶ Sessions.planHandoff
  ──▶ Home's record (#handoff) ──▶ new Plan session, fixed first message ──▶ session:opened (window adds it, no focus)
                                                                     └──▶ Home gets a notice; Home is unchanged
merge / docs setup ──▶ checkoutBusy? (before and after the dialog) ──▶ holdCheckout ──▶ … ──▶ release in finally
```

1. **The mode** (`home` in `START_MODES`, `src/app/prompts/home.md`, `Prompts.home`): only a window starts it (`session:start`), with a model and effort from the Home default when one is saved; no menu, switch or card makes or leaves Home. It runs in the project's checkout like Code. Home may change agent, model and effort and stays Home.
2. **Start on open** (`App.tsx`): when a project's state arrives and no Home is alive, the window starts one with the project's Home default, once per project path, if that agent's own status says it is signed in. Otherwise the centre shows `StartHome` ("Start Home with" Claude Code / Codex); a click starts Home with that agent and saves it as the Home default. The live Home row is pinned first in the thread list; "+ New thread" is gone, and manual sessions are in File → New Session. Resuming a past Home first closes a live Home that has no saved thread.
3. **One writer per checkout** (`Sessions.homeLive`, `codeLive`, `#writerRefusal`): at most one live Home per project ("Home is already open in this project."); Home is refused while Code is live and Code while Home is live ("Home already edits this checkout. Ask it there, or close Home first."). The checks sit with no `await` before the session is held.
4. **The handoff** (`Sessions.planHandoff`): Home only, running, with at least one user message. The tool path is refused a second time for the same message (`handoffTurn`, marked before any `await`, restored on a failed launch); a click also uses the message's handoff. It starts a Plan session in the same window from Home's record, with `PLANNER_FIRST_MESSAGES.handoff`, so the planner starts without typing. The window learns of it through `session:opened`; Home gets "Planning started with <agent> · <model>." On the window's path, success saves the choice as the planner default; the tool's path saves nothing and, with no agent named, uses the planner default, else Home's own agent.
5. **The card** (`PlanHandoff` in `proposals.ts`, `Proposal.tsx`): Home's cards may carry `PlanHandoff`, `SwitchAgent` and `SetModel`, with at most one `PlanHandoff`. Its Agent, Model and Effort selects are prefilled from the card, then the planner default; option labels are Lokkit's. Without a signed-in agent it reads "Sign in to an agent to plan." with Plan disabled.
6. **The checkout hold** (`Sessions.checkoutBusy`, `holdCheckout`; `actions.ts`): merge and docs setup are refused while Code is live or Home is starting, working or waiting, before the native dialog and again after it. After the second check, with no `await` between, the checkout is held until the action ends (released in `finally`); meanwhile a message to Home or Code is refused with a notice ("Lokkit is merging into this checkout. Send again in a moment.") and a Home or Code start is refused.
7. **Defaults** (`state.json` version 4, `defaults: { home?, planner? }`): each `{ cli, model?, effort? }` from the saved lists, checked by `Store.setDefault` and `setDefaults` (all or nothing). File → Defaults… opens the Defaults dialog, which saves both through `defaults:set` with no native confirmation; a default grants nothing, and every start checks it again. No tool reaches a default setter.

#### Worker rows (built in M9b)

Home's transcript shows a Lokkit-written row for every planner (a Plan session in the window) and every Build in the project, and a card for each draft plan a planner asked to build that isn't a Build's revision ([ADR-0029](decisions/ADR-0029-home-shows-lokkit-written-rows-for-planners-and-builds.md)). The window builds them from state it already has: no new request, event or tool, nothing logged, nothing sent to Home's agent. Tested with pure functions, static renders and fake agents; the live check is §19 of the [live-session checklist](../checklists/live-sessions.md), with its re-checks in §19.5–§19.7.

```text
sessions + chats + project state ──▶ workItems ──▶ placeWork (host: the Home tab) ──▶ interleave ──▶ Transcript ──▶ WorkRow
                                                        └──▶ workAnnouncement ──▶ the transcript's status region
mirrored question ──▶ answer() ──▶ session:answer (the planner's own session)
Approve Build on the card ──▶ build:approve { planId, cli?, model?, effort? } ──▶ native confirmation (names the agent)
a Plan session's status ──▶ SessionEvents.planner ──▶ notify (asks / replied)
Home's selected session ──▶ menu:context { switchToPlan } ──▶ Session → Switch to Plan enabled or not
```

1. **Items** (`workItems` in `src/app/renderer/work.ts`): a Build's item has `buildState`'s state, its tasks, its plan's title and a waiting revision; a planner's is planning, asking (with its pending questions), replied (with a preview of its last reply: 3 lines, at most 240 characters), idle (a turn the user stopped ends idle, on the drivers' "Stopped." notice) or ended; an approve item carries its plan. Each has an attention key: what it wants from the user. An unchanged item keeps its object, and with nothing changed the same array comes back.
2. **Places** (`placeWork`): `App.tsx` runs it in an effect on the sessions, chats and state, with the Home tab's key as host and at least 1 as the row count, so a new Home's rows sit after its first row. Open work is added at the count; a row updates in place and moves to the count only when its attention changes to a new value, so a task tick never moves it. A gone planner reads "Closed" and stays, a gone approve item goes, an ended Build stays. A new host starts empty. With no Home, the same rows are StartHome's "Open work" list.
3. **Drawing** (`Transcript`'s `work` in `Chat.tsx`, `Work.tsx`): `interleave` puts each row after its count; each is drawn once per placement and keyed by its item, so a Home delta re-renders none and a moved row keeps its focus and a QuestionCard's picks. The transcript follows a new or moved row only while at the bottom. `SessionPanel` passes the rows only to the Home tab.
4. **Buttons:** a Build row opens its thread, its review while ready, or the waiting revision's plan; a planner row opens its thread; the card's Read plan opens the Plans pane. No row merges, discards, resumes or approves a revision.
5. **The mirrored question:** a planner's question is pending only while its session is `waiting` and the question row has no answer after the last user row. Its row shows the same `QuestionCard`, and an answer goes through `answer()` with the planner's session id, so the planner's own card reads answered and a refusal shows under the mirror.
6. **Approve Build** (`ApproveBuild` in `PlansPane.tsx`, shared with the Plans pane): the Agent select lists the signed-in agents plus the requested one and starts on the request; a new agent resets the model and effort. The agent goes in `build:approve` only once the user picked it (`approveChoice`), so an untouched request still reaches main as the planner's. Approving from Home leaves Home selected (`approveBuild`'s `select`).
7. **Notifications:** a Plan session's status turning to `waiting` reports *asks*, and a turn's end *replied*, unless the user stopped that turn (`Sessions`, `SessionEvents.planner`); `api.ts` sends `notify` with `plannerBody` ([ADR-0019](decisions/ADR-0019-notifications-from-lokkits-own-build-state.md)).
8. **Session → Switch to Plan** is enabled only while the focused window's selected session is a running Discuss session: the page sends `menu:context` when that changes (`menuSwitchToPlan`), and main applies it on focus, blur and close (`applyMenuContext`).

#### What now? (built in M9c)

A new Home lists the open work under one "What now?" heading, what wants the user first. After Lokkit has been in the background for the project's away time, and something in that project changed, the window gathers the open rows again when it's focused, and Lokkit asks an idle Home what's next with one fixed message ([ADR-0030](decisions/ADR-0030-home-regathers-open-work-and-lokkit-asks-home-whats-next-on-return.md)). Home reads the project's work through `get_work` and other threads through `read_conversation`'s `thread`. Tested with a fake clock, fake agents, pure functions and static renders; the live check is §20 of the [live-session checklist](../checklists/live-sessions.md).

```text
browser-window-blur ──▶ Notifier.blur (marks the time)
Build / planner event while unfocused ──▶ Notifier.post ──▶ the project is marked changed
browser-window-focus ──▶ Notifier.focus(project) ──▶ time away, once ──▶ menu:command { type: "returned", awayMs }
  ──▶ App.onReturned ──▶ returnAction(awayMs, awayMinutes, Home)
        ├──▶ gatherWork ──▶ a new "What now?" heading over the open rows
        └──▶ (Home idle) session:what-now { id } ──▶ Sessions.whatNow ──▶ HOME_WHAT_NOW to Home's agent
                                                          └──▶ notice "Lokkit asked Home what's next." (shown and logged)
get_work / read_conversation { thread } (relay tools, Home only) ──▶ store snapshot + Sessions.liveSessions (read only)
```

1. **Away** (`src/app/main/notify.ts`, `main.ts`): every window blur marks the time. A Build or planner event that notifies while no Lokkit window is focused also marks its project as changed. A focus gives each changed project a pending return holding the time away (the longest, if one was pending). The focused window's project gets its return once, sent as `menu:command { type: "returned", awayMs }`; the others wait for their own window's focus. Closing a project's last window forgets its return (`forget`). A switch between two Lokkit windows is a few milliseconds away.
2. **The return** (`returnAction` in `work.ts`, `onReturned` in `App.tsx`): below the project's away time (`defaults.awayMinutes`, 5 minutes when unset) nothing happens. At or over it, `gatherWork` moves every open row to the transcript's end, ordered by `workRank` (asking, needs you, plan change, ready to review, Build requested, paused, replied, building or planning, idle), under one new heading; rows that aren't open stay where they were. A new Home's first placement uses the same order with the heading.
3. **The heading** (`interleave`, `Transcript` in `Chat.tsx`): one `h3` "What now?" before the first row placed at the heading's count. A gather is announced once in the transcript's status region ("What now? n open.") and scrolls the transcript to the bottom once.
4. **Lokkit's message** (`session:what-now { id }`, `Sessions.whatNow`): sent by the window only if Home is running and idle. It is skipped, with nothing sent, shown or logged, in these cases:
   - the id isn't the window's Home;
   - Home isn't idle;
   - Lokkit holds the checkout;
   - a Build of the project is ready to review (`api.ts`).

   Otherwise Home's agent gets `HOME_WHAT_NOW`, fixed text that carries no worker text. Home's transcript and log show the notice "Lokkit asked Home what's next." in place of a user row. The driver's `user` event for that message is dropped (`muteUser`), and no user message is counted. In that turn `start_plan` is refused with `WHAT_NOW_NO_PLAN` until the user's own next message.
5. **`get_work`** (`tools.ts`, through a `WorkSink` to `Sessions.liveSessions`): Home only. Without `plan`, it lists open Builds in the window's state words, the other live conversations with their agent, mode and status, and the Build requests, newest first, at most 50 of each. With `plan`, it details that plan's Build: its tasks and whether each is committed, the current task, and why it waits. Each answer ends with `WORK_TEXT`: titles and reasons were written by agents or the user, and are data. It reads one store snapshot; no git and no file scan.
6. **The setting:** File → Defaults… has "What now?" with Away time (minutes), a whole number from 1 to 240. `Store` checks it, and saving 5 or leaving it empty removes the key. `state.json` stays version 4.

### Flow

1. **Discuss and Plan** (built in M2 and M3): the agent runs in the project's main checkout with full access except Lokkit's data folder, told not to change the project ([ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md); read-only until M7), and saves the plan through an MCP plan tool ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
2. **Build approval** (built in M4a): the planner asks for a Build, and the user approves it in the UI. Lokkit creates a worktree and branch and starts a fresh agent session there with the saved plan ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)).
3. **Per task** (built in M4a): the agent signals the task is done, and Lokkit rebuilds the generated docs files, commits the worktree and ticks the task, with no stop for the user ([ADR-0016](decisions/ADR-0016-builds-run-straight-through-review-at-merge.md), which supersedes [ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md)).
4. **A plan change** (built in M4b): the Build agent proposes, its planner revises, and the user approves the revision or dismisses the proposal ([ADR-0018](decisions/ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)).
5. **Code** (built in M8b): the user starts a Code session, or switches a Discuss or Plan conversation to Code; the agent edits the project's checkout and the user commits with git ([ADR-0025](decisions/ADR-0025-code-mode-edits-the-users-checkout-without-a-build.md)).
6. **A proposal** (built in M8c): an agent shows a card; the user clicks one of its buttons or dismisses it, and the click is a window request like any other ([ADR-0026](decisions/ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md)).
7. **Home** (built in M9a): the project opens on Home; it edits the checkout for small changes, and after the user's yes (the card's Plan click or `start_plan`) it hands the discussion to a Plan conversation ([ADR-0028](decisions/ADR-0028-home-is-a-coordinator-conversation.md)). Since M9b Home also shows a row for each planner and Build, answers a planner's question and approves a requested Build ([ADR-0029](decisions/ADR-0029-home-shows-lokkit-written-rows-for-planners-and-builds.md)). Since M9c it gathers the open work under "What now?" on open and after time away, and Lokkit asks an idle Home what's next ([ADR-0030](decisions/ADR-0030-home-regathers-open-work-and-lokkit-asks-home-whats-next-on-return.md)).
8. **End of plan** (built in M4a): the user reviews the branch, may ask for changes, and merges it from Lokkit or discards it ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)). Lokkit rebuilds the generated docs after the merge ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).

### Trust boundaries

- **Agents to Lokkit's state:** only through the MCP tools ([invariant 1](invariants.md)). Since M3 these reach the store only through the socket, with a token that names the calling session. The store's folder is outside the project, and since M7 the data-folder rule denies every agent process any write there ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md), [ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)). Any same-user process that reads a token from the process list can call as that session ([traps](traps.md)).
- **Renderer to the Electron process (built in M2):** only through the typed `window.lokkit` API. The Electron process checks each message's sender and the server its payload (since M8a), and a window reaches only its own sessions ([conventions](conventions.md)).
- **Agent-written content to the renderer:** untrusted, so it can't trigger privileged actions ([invariant 10](invariants.md)). Since M7 it reaches the page only as chat events, capped and cleaned in the server process (`chatEvent`) and rendered as React text: Markdown links and images show as plain text. Until M7 it was xterm terminal data. Since M8c a proposal card is drawn by OpenUI from a string the server parsed and accepted, with Lokkit's components only; its buttons carry Lokkit's labels and send only the window's own requests ([ADR-0026](decisions/ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md)).
- **Approvals** (built in M4a): only from a user action in the UI, confirmed in a native dialog that the Electron process shows, whose text comes from the server's own data ([invariants 1 and 10](invariants.md)). Starting, merging and discarding a Build, saving the setup command, and since M4b switching a Build to a revision and setting up docs each wait for it. No MCP tool reaches any of them: `request_build` only marks a plan (since M8c with a suggested model that only prefills a select), `propose` only shows a card, `start_plan` (since M9a) starts only a Plan conversation from its own Home's record, and `propose_plan_change` and a revision's `save_plan` change nothing in the Build.
- **Agents to the project** (since M7): every agent can write the project, the base branch and any Build's worktree; the mode prompts ask Discuss and Plan to leave the project alone, a Build to stay in its worktree, and Code (since M8b) and Home (since M9a) to change the checkout without committing, and nothing enforces it. Lokkit's records stay honest because the data folder is protected; the user's review covers only what Lokkit merges ([ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)).
- **Conversation text** (since M8b): Lokkit saves each conversation in its data folder, which agents can't write but can read, like the user's other files. A switch relays that text to the other agent under a fixed header that calls it a record, not instructions; only the user starts a switch ([ADR-0024](decisions/ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md)).
- **Build agents and commits** (built in M4a): a Build agent is told never to commit; Lokkit commits each task at its done signal and merges only after the user's review ([invariants 3 and 4](invariants.md)). Until M7 the sandbox also kept it to its worktree.
- **Lokkit's git to a Build worktree** (built in M4a): Lokkit's git runs with the user's rights on files an agent wrote, so `git.ts` never reads the worktree's own `.git` file and runs no hook or diff driver.
- **The setup command:** runs outside any sandbox with the user's rights. Only the user sets it, behind a confirmation that shows it, and the Approve confirmation shows it again. It isn't read from the project, so an agent can't change it.
- **Allowlisted MCP servers** (built in M5): they run with the user's rights, in every mode, under the data-folder rule since M7. Only the user adds one, in the MCP Servers dialog, behind a confirmation that names its command. Only the user's own definitions are used, never a project's ([invariants 2 and 3](invariants.md), [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)).
- **MCP server to project files:** none; the relay writes nothing, and `docs_check` only reads ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).
- **Network:** no listener; the channel is a Unix socket ([invariant 7](invariants.md), [ADR-0008](decisions/ADR-0008-no-network-listener.md)). The Electron process and the server each take SIGUSR1, so the signal can't open Node's inspector port. The channel between them has no path or name, so no other process can open it, and it is the only one that carries a confirmation ([ADR-0023](decisions/ADR-0023-a-server-process-owns-lokkits-state-and-agents.md)). The packaged app also has Electron's `EnableNodeCliInspectArguments` fuse off; that no port opens after `--inspect` and SIGUSR1 is checked at the M6 merge gate, step 7 ([traps](traps.md), [ADR-0020](decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md)).

### Open decisions

- **(a) Where Lokkit's state lives:** *resolved in M3 (2026-12-10).* The app's own data folder, one folder per project, written only by the main process, and since M8a by the server process ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **(b) The channel from the MCP server to the app:** *resolved in M3 (2026-12-10).* A Unix socket in the app's data folder, with a per-spawn token ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **(c) Where notifications come from:** *resolved in M6 (2026-12-12).* From Lokkit's own Build state, at the points where it writes it or where a Build session exits, never from the agents' own output ([ADR-0019](decisions/ADR-0019-notifications-from-lokkits-own-build-state.md)).
- **(d) How each agent gets the MCP server at launch:** *resolved in M0 (2026-12-09); changed in M7 (2026-12-14).* Claude gets Lokkit's relay in the SDK's `mcpServers` option with `strictMcpConfig`. Codex gets one `config.mcp_servers` table on `thread/start`, with the relay approved and the user's other servers turned off. Since M5, the user-level servers on the project's MCP allowlist run too (above; [ADR-0021](decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md), probe P8).

**Prototype questions** are listed in each ADR's To verify section: [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md#to-verify) (launch limits), [ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md#to-verify) (review wait and notifications), [ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md#to-verify) (skills loading), [ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md#to-verify) (the docs CLI inside the agents' sandboxes), and [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md#to-verify) (golden tests). The [roadmap](../roadmap.md) schedules each item, and each open or deferred item here, in a milestone.

### Deferred (not decided)

- (none). The cap of 3 open Builds per project was built in M6 (above; [ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)).

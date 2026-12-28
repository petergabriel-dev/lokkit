---
id: ADR-0014
title: Lokkit's state lives in the app data folder, written only by the app, and the MCP relay reaches it over a Unix socket
status: Active
date: 2026-12-10
readWhen: changing where or how plans, threads or notes are stored; changing the MCP relay, the socket or its protocol; adding a writer of Lokkit's state; packaging the app
---

# ADR-0014: Lokkit's state lives in the app data folder, written only by the app, and the MCP relay reaches it over a Unix socket

## Decision

- **Where state lives (settles open decision (a)):** in the app's own data folder, never in the project. Each project has a folder `<userData>/projects/<key>/`, where `<key>` is the first 32 hex characters of the SHA-256 of the project's real path. It holds:
  - `project.json`: `version` and `path`;
  - `state.json`: `version`, `threads`, `plans` and `notes`;
  - `plans/<id>.md`: each plan's text, written once and never rewritten. Its SHA-256 is kept in `state.json`, and a body that no longer matches fails the read.

  Folders are 0700 and files 0600. `state.json` is written to a temp file and renamed. If it can't be read or has an unknown `version`, Lokkit refuses to write that project's state, shows the error and leaves the file alone. The limits are in `store.ts`: 2,000 plans and 5,000 notes per project, 20 notes per call, 1,000 characters per note.
- **One writer:** only the app's main process writes this state. Agents, the relay and the renderer change it only by asking the main process: agents through the MCP tools, the renderer through IPC. `app.requestSingleInstanceLock()` keeps one Lokkit running, so there is one writer; a second start focuses the first window.
- **The channel (settles open decision (b)):** a Unix socket at `<userData>/run/mcp.sock`, in a 0700 folder, with the socket at 0600. It is Lokkit's only listener ([invariant 7](../invariants.md), [ADR-0008](ADR-0008-no-network-listener.md)). The path must be at most 100 bytes; a stale socket file is removed at start, and the socket is removed on quit.
- **The relay:** each session's CLI starts its own MCP server, `out/main/mcp.js`, on Electron's own Node (`ELECTRON_RUN_AS_NODE=1`), with `LOKKIT_SOCKET` and `LOKKIT_TOKEN` set inline at launch. It holds no state. It answers `initialize`, `ping` and `tools/list` itself and forwards each `tools/call`. It writes nothing anywhere: if the app can't be reached, the call returns an error result the agent sees.
- **The protocol:** one connection per call. The relay writes one JSON line, `{ v: 1, token, tool, arguments }`, plus `thread` when Codex passes its thread id in `_meta`, and reads one JSON line back: the tool result. The app refuses an unknown token, extra keys, invalid JSON, a line over 1 MiB, a 65th open connection, and a connection idle for 10 s.
- **Tokens:** `Sessions` makes a random 32-byte token for each process it spawns, maps it to that session, and drops it when the process exits; Switch to Plan gets a new one. The token is the only way a call names its session. The session's project, CLI and mode come from the app, never from a tool argument ([invariant 1](../invariants.md)). Tokens are never logged or written to disk.
- **Amended for M6 (2026-12-12):** the packaged app keeps Electron's `RunAsNode` fuse on, so the relay still runs on the app's own binary. That's an accepted risk: any local process can run code as the Lokkit binary ([traps](../traps.md)). The inspector arguments fuse is off. See [ADR-0020](ADR-0020-local-distribution-fuses-and-start-up-path.md).
- **Amended for M8a (2026-12-15; [ADR-0023](ADR-0023-a-server-process-owns-lokkits-state-and-agents.md)):** the one writer is now Lokkit's server process (`out/main/server.js`), not the Electron main process. It opens the store and listens on the socket (`api.ts`, through `channel.ts`). The renderer asks it through the Electron process, which checks the sender and forwards the request. The Electron process starts the server only after `app.requestSingleInstanceLock()`, so there is still one writer, and only `api.ts` makes a `Store` (asserted in `policy.test.ts`). The socket's path, modes and protocol are unchanged.
- **Amended for M8b (2026-12-15; [ADR-0024](ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md)):** state version 3. Each project's folder also holds `conversations/<thread>.jsonl`, one log per thread, one JSON line per event, at most 64 MiB each. The store root holds `models.json`, each agent's last reported model list. Folders are 0700 and files 0600, as before. A thread id is checked as a UUID before it becomes a file name. Re-link copies the logs. The store reads versions 1, 2 and 3 and writes 3, so an older Lokkit can't read a project that M8b has written.
- **Rejected alternatives:**
  - **A per-project `.lokkit/` folder**, as the v1 [software spec](../../software-spec.md) proposed (§6.2).
  - **Files written by the MCP server**, with the app watching them.

- **Amended on 2026-12-27 by [ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md)**: a conversation approves and merges on the user's order.

## Why

- **The app data folder is outside every agent's writable places.** The Discuss and Plan sandboxes ([ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)) block a shell write there, and from M4, Build agents will write only their worktree ([ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md)). A `.lokkit/` folder sits in the tree the agents work in: a Build agent could edit it directly, and keeping it out of reach would need hooks, which ADR-0003 rules out. It would also need a `.gitignore` so it's never committed, and it would be copied or missing in each worktree.
- **One writer keeps the rules in one place.** Revisions, own-thread-only changes, statuses and limits are checked in the main process, which knows each caller's session from its token. With files written by the MCP server, there would be one writer per session, each needing the same checks, racing on `state.json`, and the app would have to watch files for changes.
- **A socket answers each call at once**, so an agent sees a refusal or a validation error as its tool result. Watched files would make every result asynchronous.
- **Electron's Node runs the relay**, so Lokkit installs no other runtime. The first `node` on the PATH was 22.17.0, too old; Electron's is 24.23.0.
- **Evidence:**
  - Tests: `store.test.ts`, `channel.test.ts` (the relay too), `tools.test.ts`, `sessions.test.ts`. They cover a real-socket round trip with the relay run by `process.execPath`, the 256 KiB round trip under 200 ms, each refusal, an identical save writing nothing, a corrupt `state.json` surviving a refused write, and the invariant-7 test that only `channel.ts` calls `listen`.
  - Live, [live-session checklist](../../checklists/live-sessions.md):
    - §9.1 M1–M5, M8 and M12–M14: the relay reaches the socket from both CLIs; Claude can't write the store; no TCP or UDP listener; one instance; the socket is removed on quit.
    - §9.2 X1–X2, L1–L4: Codex saves through the socket; Codex's sandbox, run with `lokkit_ro`, blocks writes to the store.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/invariants.md`
- `docs/engineering/traps.md`
- `docs/engineering/decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md`
- `docs/engineering/decisions/ADR-0008-no-network-listener.md`
- `docs/checklists/live-sessions.md`
- `docs/roadmap.md`

Code:

- `src/app/main/store.ts`
- `src/app/main/channel.ts`
- `src/app/main/tools.ts`
- `src/app/main/sessions.ts`
- `src/app/main/policy.ts`
- `src/app/main/main.ts`
- `src/app/main/api.ts` (M8a)
- `src/app/main/server.ts` (M8a)
- `src/mcp/server.ts`
- `src/mcp/tools.ts`
- `electron.vite.config.ts`

## Consequences

- Good: every change to plans, threads and notes passes the same checks in one process, and the agents can't reach the files themselves.
- Good: the project folder stays clean; nothing to ignore, commit or copy into worktrees.
- Good: M4 can add the tracker, ticks and Build approvals to the same store and channel. Approval stays out of the channel ([ADR-0008](ADR-0008-no-network-listener.md)).
- Bad/risk: a process running as the same user can read a session's token from the process list, because it is passed in the launch arguments, and act as that session. It can only save, clear or restore that thread's drafts and add notes, all reversible. Accepted; it belongs in `traps.md`.
- Bad/risk: the store is keyed by the project's real path, so a moved or renamed project starts with empty state until the user re-links it (ADR-0015).
- Bad/risk: state isn't carried with the project to another machine, and isn't in its git history.
- Bad/risk: a packaged app needs Electron's `RunAsNode` fuse on for the relay, or a separate helper binary (M6).
- Bad/risk: while Lokkit isn't running, every Lokkit tool call fails.

## Read when

- changing where or how plans, threads or notes are stored
- changing the MCP relay, the socket or its protocol
- adding a writer of Lokkit's state
- packaging the app

## Supersedes

- None. It settles open decisions (a) and (b) in `architecture.md`, and replaces the v1 software spec's proposed `.lokkit/` layout (§6.2), which was never adopted.

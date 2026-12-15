---
id: ADR-0023
title: A server process owns Lokkit's state and agents
status: Active
date: 2026-12-15
readWhen: adding a window request, an event or a process; touching main.ts, api.ts, server.ts or rpc.ts; considering a WebSocket, remote or mobile client
---

# ADR-0023: A server process owns Lokkit's state and agents

## Decision

- **Two Lokkit processes** (M8a, 2026-12-15). A server process, `out/main/server.js`, owns the store, Sessions, Builds, git, the Build actions and the Unix socket `<userData>/run/mcp.sock`, and it is the parent of every agent. The Electron process keeps windows, menus, native dialogs, notifications, the single-instance lock and the login shell's PATH.
- **How the server starts.** After the single-instance lock, the Electron process runs the server on the app's own binary with `ELECTRON_RUN_AS_NODE=1`, no `NODE_OPTIONS` and `stdio: ["ignore", "inherit", "inherit", "ipc"]`. Then it sends `init { userData, pathNote? }` and waits for the answer before it opens the first window. If the server can't start, or exits first, the app shows an error box and quits.
- **The Electron process is the server's only client.** They talk over Node's IPC channel on fd 3, a socket pair that only those two processes hold. No other process can open it.
- **The protocol is transport-agnostic** (`rpc.ts`): requests `{ t: "req", id, method, params }`, responses `{ t: "res", id, ok, result | error }` and events `{ t: "evt", event, payload }`. `Peer` runs over any `Port` (`send`, `onMessage`, `onClose`). Window methods keep their old IPC channel names (`WINDOW_METHODS` in `policy.ts`). Their params are `{ owner, project?, payload }`.
- **Where the checks run.** `main.ts` checks each sender with `senderWindow`, then forwards the request with the owner and project from that window's own state, never from the payload. The server (`api.ts`) checks the payload with `policy.ts`'s parsers and refuses before `init`, during shutdown and for any bad payload (`refused(method)`).
- **Approval stays a native dialog.** The server asks with a `confirm { owner, confirmation }` request. The Electron process shows the dialog, and only a literal `true` counts (`confirmOver`).
- **Invariant 7 is reworded** (user, 2026-12-15): no TCP or UDP listener while remote access is deferred, and no channel that another process can open ever carries approval.

## Why

- M8 makes Lokkit an orchestration server that the user talks to agents through (M8b conversations, M8c coordinator). The work that outlives a window (the store, agents, Builds) needs a home that windows don't own. M8a moves it there first, with no change in behaviour.
- The server imports no Electron, so `api.test.ts` drives every window method under plain Node with fake agents.
- The old wording of rule 7 ("a same-user local channel never carries approval") would forbid the confirm request between Lokkit's own two processes. What the rule protects against is another process reaching approval. A private parent-to-child channel can't be opened by another process. The socket can, and it carries no approval.
- **Evidence:**
  - **Probe, 2026-12-15, Electron 45.6.2 as Node 24.23.0.** fd 3 is a Unix socket pair. A process the server spawns holds only fds 0–2, and `NODE_CHANNEL_FD` isn't in its environment.
  - **Hand check, M8a task 4.** `init` answered in 268, 76, 73, 74 and 74 ms (median 74). The socket's mode was 0600. There was no TCP or UDP listener, before or after `SIGUSR1`. Closing the channel, and `SIGINT`, each made the server exit 0 and remove the socket. Without a channel, and with `--inspect`, it exited 1.
  - **Live, M8a task 5, dev build.** A Claude Code turn and a Codex turn completed. Both agents and their relays were children of the server. The server held no TCP or UDP socket. After Quit, no app, server, agent or relay process was left, and the socket was gone.

## What a WebSocket client would need

- A superseding ADR and the user's approval, since it is a network listener (rule 7).
- Authentication, and the server checking owner ids and project paths itself. Today it trusts its parent and only type-checks them.
- No approval over it. `confirm` would still have to reach a native dialog, or another channel that no other process can open.
- A second `Port` adapter. `Peer` and the methods would stay as they are.

## Affects

Docs:

- `docs/engineering/invariants.md` (rule 7)
- `docs/engineering/architecture.md`
- `docs/engineering/conventions.md`
- `docs/engineering/dev-workflow.md`
- `docs/engineering/traps.md`
- `docs/checklists/live-sessions.md` (§15)

Code:

- `src/app/main/rpc.ts`
- `src/app/main/api.ts`
- `src/app/main/server.ts`
- `src/app/main/main.ts`
- `src/app/main/policy.ts` (`WINDOW_METHODS`, `refused`)
- `electron.vite.config.ts`
- `test/package.test.ts`

## Consequences

- Good: the store and the socket keep one writer, now the server, started only after the single-instance lock.
- Good: the window methods are tested end to end without Electron.
- Good: a later client needs only a new port adapter and a new ADR, not a rewrite.
- Bad/risk: one more process, started on every launch.
- Bad/risk: if the server crashes, nothing ends its agents (they're started detached), as when the Electron main process crashed before M8a. The app shows an error box and quits.
- Bad/risk: the Agent SDK still loads in the Electron process, for the login-PATH read (a `ponytail:` note in `main.ts`).

## Read when

- adding a window request, an event or a process
- changing where a check runs, or how approval is asked
- considering a WebSocket, remote or mobile client

## Supersedes

- None. Amends [ADR-0008](ADR-0008-no-network-listener.md) and [ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md).

---
id: ADR-0008
title: Lokkit runs no network listener, and local channels never carry approval
status: Active
date: 2026-12-09
readWhen: adding IPC, servers or sockets; considering remote or mobile access
---

# ADR-0008: Lokkit runs no network listener, and local channels never carry approval

## Decision

- Lokkit opens no TCP or UDP listener while remote and mobile access are deferred.
- A local channel that only the user's own account can reach, such as a Unix socket or watched files, is allowed between Lokkit's MCP server and the app. Which one is still an open decision in [architecture](../architecture.md). *Settled in M3 (2026-12-10):* a Unix socket at `<userData>/run/mcp.sock`, in a 0700 folder, mode 0600, listened on only in `src/app/main/channel.ts` ([ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md)). Live: no TCP or UDP listener, and the socket is removed on quit ([live-session checklist](../../checklists/live-sessions.md) §9.1 M12 and M14, §9.2 L3–L4).
- That channel never carries Build approval. Approval comes only from a user action in Lokkit's UI.
- Adding any network listener, including for remote access, needs a superseding ADR.
- **Amended for M8a (2026-12-15; [ADR-0023](ADR-0023-a-server-process-owns-lokkits-state-and-agents.md)):** the approval rule now covers every channel another process can open, not only same-user ones ([invariant 7](../invariants.md), reworded with the user's approval). The socket is such a channel and carries no approval. Lokkit's server process asks for confirmation over its private parent-to-child channel with the Electron process, which no other process can open, and the user still answers in a native dialog. The socket now listens in the server process.

- **Amended on 2026-12-27 by [ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md)**: a conversation approves and merges on the user's order.

## Why

- No network listener was approved on 2026-12-08 and kept on 2026-12-09 as a provisional assumption while remote access is deferred (`docs/Overview.md`, Provisional assumptions).
- Lokkit's MCP server is started by the agent CLI, not by the app, so it needs a channel to reach the app. On 2026-12-09 the user chose to allow a same-user local channel rather than files only, which keeps the review handshake ([ADR-0005](ADR-0005-lokkit-commits-after-per-task-review.md)) simple.
- T3 Code runs a WebSocket server for remote and mobile access. Lokkit defers that (`docs/interview-own-t3-code.md`, Evidence).

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/invariants.md`
- `docs/Overview.md`

Code:

- `src/app/main/channel.ts` (M3)
- `src/app/main/main.ts` (M3)
- `src/mcp/server.ts` (M3)
- `src/app/main/api.ts`, `src/app/main/rpc.ts`, `src/app/main/server.ts` (M8a)

## Consequences

- Good: no remote process can reach Lokkit or trigger an approval.
- Good: the MCP server can reach the app without polling state files.
- Bad/risk: other processes running as the same user can reach the local channel. It must expose only agent-side operations. *M3 (2026-12-10):* the socket serves only the ten agent tools, each acting for the session a valid token names. A same-user process that reads a token from the process list can act as that session ([ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- Bad/risk: no remote or mobile access in v1.

## Read when

- adding IPC, a server or a socket
- considering remote or mobile access

## Supersedes

- No ADR. Narrows the pre-repo 2026-12-08 rule of no listener of any kind (`docs/software-spec.md` §5, P1).

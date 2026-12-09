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
- A local channel that only the user's own account can reach, such as a Unix socket or watched files, is allowed between Lokkit's MCP server and the app. Which one is still an open decision in [architecture](../architecture.md).
- That channel never carries Build approval. Approval comes only from a user action in Lokkit's UI.
- Adding any network listener, including for remote access, needs a superseding ADR.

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

- None yet.

## Consequences

- Good: no remote process can reach Lokkit or trigger an approval.
- Good: the MCP server can reach the app without polling state files.
- Bad/risk: other processes running as the same user can reach the local channel. It must expose only agent-side operations.
- Bad/risk: no remote or mobile access in v1.

## Read when

- adding IPC, a server or a socket
- considering remote or mobile access

## Supersedes

- No ADR. Narrows the pre-repo 2026-12-08 rule of no listener of any kind (`docs/software-spec.md` §5, P1).

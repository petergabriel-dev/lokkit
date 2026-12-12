# Lokkit — software specification (v1)

- **Status:** draft for the user's review, written 2026-12-08.
- **Basis:**
  - the approved design in the [Lokkit overview](Overview.md) and the interview record (Brain: notes/pi-extensions-separation-from-pi.md#conclusions--lokkit);
  - `pi-extensions@0.16.0` source and engineering docs at `~/Documents/Projects/pi-extensions`, read 2026-12-08: `README.md`, `docs/engineering/{architecture,invariants,traps}.md`, ADR-0033, ADR-0045, `agent/extensions/workflow-modes/plan-template.md`, `agent/harness-commands/claude/pi-build.md`, `agent/extensions/harness-setup/setup.ts`, and the MCP tool list in `agent/claude-bridge-client/pi-bridge-mcp.js`.
- **Labels used throughout:**
  - **Decided:** approved by the user on 2026-12-08.
  - **Inherited:** existing `pi-extensions` behaviour that Lokkit keeps. It falls under the approved decision to carry the hooks, leases, one-writer rule and security corpus forward.
  - **Proposed:** the assistant's design choice in this spec. It needs the user's review and is not adopted until reviewed.
  - **Open:** unresolved.
- Writing this spec does not start implementation.

> **Superseded in part (2026-12-09).** The user approved a revised design: see the [Lokkit overview](Overview.md#conclusions) and [the interview](interview-own-t3-code.md). Until this spec is rewritten, which the user hasn't requested yet, the revised conclusions win wherever the two conflict.
>
> - **No longer holds:**
>   - **§1, §2 and the glossary (§4)**, on not launching or driving agents and on time-limited leases. Lokkit now runs the real CLIs in terminal panels.
>   - **§3 Flow B.** A Build is a fresh session in its own worktree, approved until the plan is done.
>   - **§5.** There are no hooks.
>   - **§6.5.** The gate is now launch flags and each agent's sandbox.
>   - **§6.7.** There are no lease files, no 4-hour lease and no signing, and the rule is one writer per worktree.
>   - **§6.9.** Hooks are replaced by launch flags.
>   - **§6.10.** The manager becomes the main workspace with terminal panels.
>   - **§6.11.** There is no hook installation.
>   - **§7.** Hook and lease threats are replaced by sandbox threats.
>   - **§11.2.** The security corpus is replaced by sandbox tests.
>   - **§14.** The switchover bar is revised.
>   - **§16.** Lease integrity no longer applies.
> - **Partly holds; needs revising:**
>   - **§6.1–6.4:** package, state and sessions.
>   - **§6.8:** the MCP tools stay, but `request_build` and `start_mode` change meaning.
>   - **§8, §9, §12 and §13.**
> - **Still holds in substance:**
>   - **§6.6:** plans and the task tracker.
>   - **§6.12:** workflow content, skills and design rules, except for the engineering-docs change below.
> - **Changed later on 2026-12-09** (Brain: REVIEW.md, LK-2026-12-09-02): the engineering docs are now in v1. This affects the §2 non-goal "Engineering-docs generator: spokes and indexes" and the line in §6.12 that puts the generator out of scope. The design is in [ADR-0009](engineering/decisions/ADR-0009-engineering-docs-module-and-cli.md).
>   - **Now in v1:** init, check, the ADR index and the `AGENTS.md`/`CLAUDE.md` pointer blocks.
>   - **Still Later:** patch suggestions, extra design-docs tooling and the Open Design pull.

## 1. Summary

**What it is:**
- Lokkit enforces a discuss → plan → build workflow across coding agents. Agents can read and plan freely, but they can't change a project until the user approves a time-limited Build lease for one agent session.
- An Electron desktop manager shows every agent session across the user's projects and is the only place a lease can be approved.
- v1 supports Claude Code and Codex with strict enforcement. **Decided.**

**What it isn't:**
- It is not an agent harness, and it does not launch or drive agents. **Decided.**
- It has no dependency on Pi. **Decided.**

## 2. Goals and non-goals

### Goals (v1)

1. **G1. Plan before writing.** A session in Discuss or Plan mode can't modify the project, and a session in Build can write only under a lease the user approved.
2. **G2. One writer per project.** At most one agent session holds write access to a project at a time.
3. **G3. Saved plan and task tracker.** A plan is saved once and stays immutable. Tasks are worked and ticked one at a time, each with its commit.
4. **G4. Handoff through shared state.** A plan made in one agent (for example Claude Code) can be built in another (for example Codex), because plans live in the project, not in an agent's session. **Proposed.** This is a consequence of project-scoped plans.
5. **G5. A control tower.** The user sees sessions, modes, plans, progress and leases across projects, approves or revokes leases there, and is notified when an agent is waiting.
6. **G6. Works without Pi,** and can be installed by someone who has never used Pi, from the README alone.
7. **G7. Skills and design rules.** All 23 skills and the frontend design rules ship and work in Claude Code and Codex.

### Non-goals (v1)

| Item | Status |
|---|---|
| Cursor and OpenCode enforcement | Later. **Decided** (option B). |
| Review mode (ADR-0055) | Later. **Decided.** |
| Engineering-docs generator: spokes and indexes | Later. Docs-tag validation stays. **Decided.** |
| Personal memory, the discussion-notes store, peer chat between agents | Dropped. Memory and notes are **Decided**; dropping peer chat is **Proposed**, because it existed only to talk to Pi. |
| Pi support and every Pi-only extension: subagents, browser, ask-user-question, filechanges, notify, ccc-search | Dropped. **Decided.** |
| Launching or driving agents, and editing plans in the manager (manager tiers 2 and 3) | Later. **Decided.** |
| Signed and notarised app builds; auto-update | Later. **Decided** for signing. Auto-update is **Proposed** to follow signing. |
| Caveman style mode | Not carried over. **Proposed.** |
| Budgeted, ranked recall of docs and memory | Not in v1. Agents search docs themselves. **Proposed.** |

## 3. Users and primary flows

**Actors:**
- **The user:** a developer who owns the projects, runs the agents and approves leases.
- **Agent sessions:** Claude Code or Codex sessions, each identified by its host session id.
- **The manager:** the desktop app.

### Flow A — discuss and plan

1. The user types `/lokkit-discuss` in Claude Code (`$lokkit-discuss` in Codex). The session registers with Lokkit in Discuss mode and becomes read-only.
2. The agent explores and talks with the user. The user then moves to `/lokkit-plan`.
3. The agent writes a plan in the plan-template format and shows it in chat. Once the user confirms, it calls `save_plan`.
4. The plan becomes the project's active plan, and the manager shows it.

### Flow B — build under a lease

1. The user types `/lokkit-build`. The MCP server records a lease request and returns `lease_pending` with a short id such as `claude:1a2b3c4d`.
2. The manager notifies the user. The user opens the request, checks:
   - the short id;
   - which agent and session is asking;
   - the plan and its progress;
   - the four-hour expiry;

   and confirms in a native dialog.
3. The user reruns `/lokkit-build`. The agent now holds the lease and works one task at a time:
   1. load the task's context;
   2. implement it;
   3. run its verification gate;
   4. commit;
   5. tick the task with the commit;
   6. stop for the user's go-ahead.
4. The final tick completes the plan and releases the lease.

### Flow C — handoff between agents

A plan saved from Claude Code is built from Codex. The plan and tracker are read from the project's state. Only the lease holder can tick.

### Flow D — leaving the workflow

The user ends a session's workflow from the manager or with `lokkit off` in their own terminal. The agent itself can't loosen its restrictions (§6.5).

## 4. Glossary

| Term | Meaning |
|---|---|
| **Project** | A directory tree whose root contains `.lokkit/project.json`. |
| **Session** | One agent conversation, keyed `<harness>:<hostSessionId>`. |
| **Mode** | `off`, `discuss`, `plan` or `build`. |
| **Gate** | The hook's verdict for a session in a project: `free`, `gated` or `lease`. |
| **Lease** | A signed, time-limited grant letting one session write in one project for one plan. |
| **Writer claim** | A fresh session holding a valid lease. It gates every other session in that project. |
| **Fresh** | A session heartbeat no older than 5 s. **Inherited** value. |
| **Tracker** | A plan's task list, with completion ticks. |

## 5. System overview

```text
            ┌───────────────────────── user's machine ─────────────────────────┐
            │                                                                  │
 Claude Code│  PreToolUse / UserPromptSubmit / SessionEnd hooks ──┐            │
  session ──┼─ stdio ─> lokkit mcp (MCP server, 1 per session) ───┤            │
            │                                                     ▼            │
 Codex      │  PreToolUse hook ───────────────────────────> <project>/.lokkit/ │
  session ──┼─ stdio ─> lokkit mcp ───────────────────────>   sessions/       │
            │                                                 plans/          │
            │                                                 requests/       │
            │                                                 lease.json (signed)
            │                                                     ▲            │
            │  Lokkit Manager (Electron) ── watches, approves, signs┘          │
            │      main process: core lib, fs watch, signing, dialogs, tray    │
            │      renderer: sandboxed UI, no Node, IPC via preload only       │
            │                                                                  │
            │  ~/.lokkit/: projects.json, manager.pub, install.json            │
            └──────────────────────────────────────────────────────────────────┘
```

**Principles:**
- **P1. No background service besides the manager, and no local network listener anywhere.** **Decided.**
- **P2. Hooks read local files only.** They never call the manager, the MCP server or the network. **Inherited.**
- **P3. State lives in each project.** The user-level folder holds only a registry, the public key and the install stamp. **Decided** (per-project state plus a user-level registry).
- **P4. One shared TypeScript core library.** The CLI, MCP server, hooks and manager main process all use it. **Proposed.**
- **P5. Fail closed** for gated sessions whenever state is missing, malformed, unreadable or ambiguous. **Inherited.**

## 6. Components

### 6.1 Package and runtime

**Proposed:**
- **Packages:**
  - One npm package, **`lokkit`**: the CLI, MCP server, hooks, core library, prompts, plan template, skills and notices.
  - A separate Electron app, **Lokkit Manager**, distributed as downloads.
- **Runtime:** Node ≥ 22.19 (**Inherited**). Written in TypeScript and compiled to ESM JavaScript.
- **No runtime dependencies for the hook entry point,** to keep start-up fast. Other entry points keep dependencies minimal and lockfile-pinned.
- **Package layout:**
  ```text
  bin/lokkit                 # CLI entry
  dist/core/                 # state, gate, leases, plans, validation
  dist/mcp/                  # MCP stdio server
  dist/hooks/{claude,codex}/ # hook entry points
  dist/install/              # installer
  prompts/{discuss,plan,build}.md, plan-template.md
  harness/claude/commands/lokkit-{discuss,plan,build}.md
  harness/codex/skills/lokkit-{discuss,plan,build}/{SKILL.md,agents/openai.yaml}
  skills/<23 skills>/        # with THIRD_PARTY_NOTICES.md
  ```
- **npm name:** publish as the unscoped `lokkit`, which was free on npm when checked on 2026-12-08. The fallback is `@lopezpetergabriel/lokkit`. Publishing is an outward action that needs the user's approval.

### 6.2 Project state: `<project>/.lokkit/`

**Proposed layout.** The permission rules are **Inherited** from the bridge namespace.

```text
.lokkit/                      0700
  project.json                { schemaVersion, projectId: "lk-<uuid>", createdAt }
  .gitignore                  "*"  (state is never committed)
  sessions/<harness>-<id>.json   session presence (§6.4)
  plans/<planId>/plan.md      immutable plan body, ≤ 256 KiB
  plans/<planId>/meta.json    { title, createdAt, createdBy, planSha256, tasks:[{id,title,order}], status }
  plans/<planId>/ticks.jsonl  append-only ticks
  active-plan.json            { planId, activatedAt, activatedBy }
  requests/<requestId>.json   pending lease requests (written by the MCP server)
  lease.json                  the signed lease (written only by the manager)
  log/events.jsonl            bounded audit ring, 500 entries, no plan or payload text
```

**Rules:**
- Directories are `0700` and files `0600`. State paths are checked with `lstat`; a symlink, wrong owner or wrong mode makes the state invalid, and gated sessions fail closed. **Inherited.**
- Writes are atomic: write a temporary file, `fsync`, then rename. `ticks.jsonl` is append-only, one JSON line per tick.
- Size caps: plan 256 KiB (**Inherited**); request and lease files 64 KiB; other files 1 MiB, rejected without being read. **Inherited.**
- Project discovery uses the nearest ancestor of the hook's `cwd` that contains `.lokkit/project.json`. The user-level `~/.lokkit` never marks a project. **Inherited** (the rule for `~/.pi`).
- `lokkit init` creates `.lokkit/` and adds the project to the registry. Lokkit never creates `.lokkit/` implicitly in any other directory.

### 6.3 User-level state: `~/.lokkit/`

**Proposed.**

```text
~/.lokkit/                  0700
  projects.json             [{ projectId, path (realpath), addedAt, lastSeenAt }]
  manager.pub               Ed25519 public key + keyId (used to verify leases)
  install.json              installer stamp: harnesses, config dirs, package version, installedAt
```

The manager's **private** key never sits on disk in plain text (§7.3).

### 6.4 Sessions and liveness

**Proposed,** keeping the **Inherited** timing values.

- **Identity.**
  - Hooks take identity from host input: Claude `session_id`, Codex `session_id`.
  - On every Lokkit MCP call they stamp `sessionId` and `harness`. A call whose identity arguments conflict with the host's is denied. **Inherited** (bridge identity checks, ADR-0047).
  - Ids must match `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`. **Inherited.**
- **Registration.** A session registers on its first Lokkit MCP call that sets a mode. A session that never registers is `off`.
- **Heartbeat.**
  - The MCP server process runs for the life of the agent session and writes the session file every 2 s:
    ```json
    { "schemaVersion": 1, "harness": "claude", "sessionId": "…", "mode": "plan",
      "pid": 123, "startedAt": "…", "heartbeatAt": "…", "cwd": "/abs/path" }
    ```
  - A session is fresh while its heartbeat is at most 5 s old. Session files stale for over 10 min are garbage-collected, along with that session's requests. **Inherited** numbers.
  - One MCP server process serves exactly one session. Once it has learned its identity, a call with a different identity is refused with `invalid_identity`.
- **Session end.**
  - The Claude `SessionEnd` hook marks the session ended. Codex has no such event in v1, so its sessions go stale when the MCP server exits.
  - Ending a session releases its lease and drops its pending requests. **Inherited:** holder unpair releases.
  - **Accepted limit (Inherited, ADR-0056):** if the MCP server dies, the session goes stale within 5 s and becomes `free`.

### 6.5 Modes and the gate

**Gate computation.** This is the core rule and is pure and deterministic. Hooks evaluate it for `(project, session)`, reading local files only:

1. State unreadable or invalid → `gated` if `.lokkit/sessions/` exists, otherwise `free`. **Inherited** pattern.
2. A valid lease exists (§6.7) and its holder is this session, fresh, with a matching project → `lease`.
3. A valid lease exists for another fresh session → `gated`, because it is a writer claim. This applies even to `off` and unregistered sessions. **Inherited** (ADR-0051, ADR-0056).
4. This session is fresh with mode `discuss`, `plan` or `build` → `gated`.
5. Otherwise → `free`. The harness's own permissions apply.

A lease whose holder is stale doesn't count as a claim and authorises nothing. **Inherited.**

**Mode transitions.** **Proposed.** The rule that only a human can loosen restrictions is the key safety property.

| From → to | Who can do it | Notes |
|---|---|---|
| off → discuss or plan | Agent, via MCP `start_mode` | Tightening, so it is allowed. |
| discuss ↔ plan | Agent, via MCP `start_mode` | Both are read-only. |
| discuss or plan → build (pending) | Agent, via MCP `request_build` | Records a request; still `gated`. |
| build (pending) → build (lease) | **The user only,** in the manager | §6.7. |
| build (lease) → discuss or plan | Agent, via MCP `start_mode` | Releases the lease (**Inherited**). |
| any → off | **The user only:** manager "End workflow", or `lokkit off` in the user's terminal, or the session ending | The MCP server must refuse with `mode_transition_refused`. |

**Why the loosening paths are safe:**
- Gated agents can't use the CLI path. Their shells can't write (Claude's Seatbelt profile) or can't run non-read commands (Codex's `classifyShell`).
- The Seatbelt profile denies signals to processes outside the sandbox, so a gated agent can't kill its own MCP server to become `free` (**Inherited**, 0.16.0).

**Accepted limit:** a `free` session in the same project could run `lokkit off` against another session. It could already write the project directly, so this adds no new capability.

### 6.6 Plans and the task tracker

**Inherited behaviour, moved from session scope to project scope.** The scope change is **Proposed**, to support G4.

- **`save_plan`:**
  - Validates that the body has the template's Sections 1–5. Sections 1–3 and 5 produce warnings; Section 4 is required.
  - Validates docs tags (§6.12) and enforces the 256 KiB cap.
  - Seeds tasks from the unchecked top-level checkboxes in Section 4.
  - Stores the body immutably. `planSha256` is the SHA-256 of the body.
  - Saving text identical to the active plan returns that plan with `idempotent: true`. **Inherited.**
- **Activation:**
  - The first saved plan becomes active if none is.
  - `activate_plan` switches the active plan. It is refused while any lease is held, because switching the plan would revoke it (**Inherited**), and the agent can't revoke a lease.
- **Statuses:** `draft`, `active`, `completed` and `cleared`. Clearing deactivates the plan but never deletes its files. **Inherited.**
- **`tick_plan_task`:**
  - Only the current lease holder may tick. Others get `lease_required`. **Inherited.**
  - The task is given as exactly one of `taskId` or `title`. Titles are matched after normalising whitespace; unknown or ambiguous references are rejected.
  - Ticking out of order is allowed but flagged. Re-ticking a completed task is idempotent and keeps the first note, commit and author. **Inherited.**
  - `commit` is **required** in Lokkit and must resolve with `git rev-parse --verify <sha>^{commit}`. The full SHA is stored. **Proposed:** `pi-extensions` treated it as optional, but the build loop always passes it.
  - `note` is optional and trimmed to 1–500 characters. **Inherited.**
  - `by` is stamped from host identity, never taken from the payload. **Inherited.**
  - The final tick marks the plan `completed` and releases the lease. Agents must commit before ticking. **Inherited** trap.
- **Turn marker.** Before each user turn, the Claude `UserPromptSubmit` hook injects a compact marker as additional context, for example `[Lokkit] mode: plan · plan "Checkout redesign" 3/7 · next: Build CartSummary`.
  - The marker is injected only for registered sessions. Hook failures are fail-open, because the marker is not a guard. **Inherited** (the peer hook pattern).
  - Codex has no such marker in v1; its skills call `read_plan_tasks` at each task boundary. **Open:** whether Codex offers a prompt-submit hook.

### 6.7 Build leases and the one-writer rule

**Request** (MCP `request_build`):
- Requires all of the following:
  - a fresh registered session;
  - an active plan that isn't completed;
  - no lease held by another session;
  - fewer than 10 pending requests in the project.
- Re-requesting refreshes the existing request instead of adding another. **Inherited.**
- Creates `requests/<requestId>.json`:
  ```json
  { "schemaVersion": 1, "requestId": "…", "shortId": "claude:1a2b3c4d",
    "projectId": "lk-…", "holder": { "harness": "claude", "sessionId": "…" },
    "planId": "…", "planSha256": "…", "requestedAt": "…" }
  ```
- Returns `lease_pending` with the short id.
- A request is never a grant. No flag, environment variable, MCP argument or test hook can grant a lease. **Inherited.**

**Approval** (manager only):
1. The request appears in the manager, and an OS notification fires.
2. The user clicks Approve. The renderer asks the main process, and the main process shows a **native** confirmation dialog listing:
   - the project;
   - the short id, harness and session label;
   - the request's age;
   - the plan title and progress;
   - the expiry, which is approval time plus 4 hours.

   The renderer can't confirm on its own.
3. After the user confirms, the main process **revalidates**:
   - the session is still fresh and still `build`-pending;
   - the active plan id and `planSha256` are unchanged;
   - no other lease is valid.

   If anything changed, it refuses and explains why. **Inherited.**
4. The main process signs and writes `lease.json` atomically, deletes the request, and logs the event.

**The lease file. Proposed** (signing is the "likely fix" accepted at approval):

```json
{ "schemaVersion": 1, "leaseId": "…", "projectId": "lk-…", "projectPath": "/realpath",
  "holder": { "harness": "codex", "sessionId": "…" }, "planId": "…", "planSha256": "…",
  "grantedAt": "2026-…Z", "expiresAt": "2026-…Z", "keyId": "…",
  "signature": "<base64 Ed25519 over canonical JSON of all other fields>" }
```

**Validity check,** done by hooks and the MCP server. Every one of these must hold, or the lease is invalid:
- the signature verifies with `~/.lokkit/manager.pub`;
- the `keyId` matches;
- `projectId` and the realpath match this project;
- `planId` and `planSha256` match the active plan;
- `grantedAt < now < expiresAt`, and `expiresAt − grantedAt ≤ 4 h`;
- the holder is fresh.

**Release:**
- expiry, which is fixed: repeated `/lokkit-build` doesn't extend it (**Inherited**);
- the holder moving to Discuss or Plan;
- the session ending or going stale;
- the plan being completed, cleared or switched;
- the user's Revoke in the manager, which deletes `lease.json` and records the `leaseId` as revoked.

**One writer.**
- There is a single `lease.json` per project, so by construction at most one lease exists. A writer claim also gates every other session in the project (§6.5).
- **Cross-project writes.** Writes into another Lokkit project need that project's lease, wherever the session started. **Inherited** (Codex `apply_patch` target check, plus dedicated edit targets for Claude).
- **Accepted limit (Inherited, ADR-0045 F11):** shell commands and path-less tools run from a session outside a Lokkit project aren't checked against that project's writer.

### 6.8 MCP server: tool contracts

**Proposed.** These replace the Pi bridge tools.
- The server is registered as `lokkit`, with stdio transport.
- Every call carries the stamped `sessionId` and `harness` (§6.4).
- Responses are `{ ok: true, result }` or `{ ok: false, error: { code, message } }`.

| Tool | Input | Result / behaviour | Writes |
|---|---|---|---|
| `start_mode` | `mode: "discuss"\|"plan"`, `cwd?` | Registers or switches mode (§6.5). Returns `prompt` (and `planTemplate` for plan), the `activePlan` summary, the tracker, and `docs`: a list of `docs/engineering/**` paths if present. | Session file. May release the lease. |
| `save_plan` | `markdown`, `title?`, `activate?` | §6.6. Returns `planId`, the tasks, validation warnings, and `idempotent?`. | `plans/…`, `active-plan.json` |
| `list_plans` | none | Plans with status, progress and timestamps. | none |
| `read_plan` | `planId?` (default: active) | Body, tasks and progress. | none |
| `activate_plan` | `planId` | §6.6. Refused while a lease exists. | `active-plan.json` |
| `read_plan_tasks` | none | The tracker: tasks with done, `by`, commit and note, plus `nextTask`. | none |
| `tick_plan_task` | `taskId` or `title`, `commit`, `note?` | §6.6. Holder only. | `ticks.jsonl`; may complete the plan and release the lease |
| `request_build` | `cwd?` | `lease_active` (with `prompt` = the build prompt plus the plan and tracker), `lease_pending` (with `shortId`), or a refusal (§10). | `requests/…` |
| `status` | none | The session's mode, gate, lease (holder and expiry), active plan progress, and pending requests. | none |
| `validate_docs_tags` | `text` | Docs-tag errors (§6.12). **Inherited** rules. | none |

The MCP server never writes `lease.json`, never changes a mode to `off`, and never reads or writes the manager's key.

### 6.9 Harness integrations

#### Claude Code

The hook rules below are **Inherited** from `pi-readonly-hook.js` unless marked **Proposed**.

| Event | Behaviour |
|---|---|
| `PreToolUse` (hook group with no matcher) | **Lokkit MCP tools** (`mcp__lokkit__*`): validate and stamp identity, then allow.<br>**Gate `free` or `lease`:** allow, so Claude's own permissions apply.<br>**Gate `gated`:**<br>• deny `Edit`, `Write`, `MultiEdit` and `NotebookEdit`;<br>• allow known read and meta tools, using the ported allowlist;<br>• wrap `Bash` in the read-only Seatbelt profile on macOS, and deny it on other platforms;<br>• deny `dangerouslyDisableSandbox`;<br>• ask for unknown and foreign MCP tools.<br>**Hook error:** deny. The installer appends an exit-2 guard. |
| `UserPromptSubmit` | Inject the turn marker (§6.6). Fail-open. |
| `SessionEnd` | Best-effort: mark the session ended. |
| `statusLine` (optional) | `Lokkit: plan 3/7` or `Lokkit: build (lease 2h10m)`, read from state only. Installed only if the user has no status line of their own, which is always preserved. **Proposed.** |

**Deny messages:**
- They name the reason and the next step, for example: "Lokkit: read-only in Plan mode. Ask the user to approve a Build lease in Lokkit Manager, then rerun /lokkit-build."
- **Known limit (Inherited):** some clients show only "Blocked by hook".

**Commands:**
- `/lokkit-discuss`, `/lokkit-plan` and `/lokkit-build`, each with `disable-model-invocation: true`. **Inherited** pattern.
- Each command:
  - calls the matching MCP tool;
  - treats the returned prompt as authoritative;
  - on any refusal, stops before editing or running shell commands and quotes the refusal;
  - never retries by changing identity.
- The build loop is the one in §3, Flow B. **Inherited** from `pi-build.md`.

#### Codex (CLI and desktop app)

The hook rules are **Inherited** from `pi-codex-hook.js`.

| Item | Behaviour |
|---|---|
| `hooks.json` `PreToolUse` (own group with no matcher) | **Lokkit MCP calls** (`mcp__lokkit__*`): inject identity through `updatedInput`; deny conflicting or missing identity.<br>**`apply_patch`:** target-check every path. A path in another Lokkit project that gates the session needs that project's lease.<br>**Gated, without a lease:**<br>• deny `apply_patch`;<br>• allow `Bash` only on a `classifyShell` "allow" (both "ask" and "deny" deny);<br>• allow the local read-tool allowlist;<br>• deny everything else, including foreign MCP and `spawn_agent`.<br>**Guard suffix:** `\|\| { echo 'Lokkit Codex hook failed closed' >&2; exit 2; }`. |
| `config.toml` | Add only a content-owned `[mcp_servers.lokkit]` table with `default_tools_approval_mode = "approve"`, and leave every other byte unchanged. No TOML dependency. **Inherited.** |
| Skills | `$lokkit-discuss`, `$lokkit-plan` and `$lokkit-build`, each with `allow_implicit_invocation: false`. **Inherited.** |

**Documented limits (Inherited, ADR-0045 F14):**
- **Codex fails open** on hook timeouts, unsupported output and untrusted hooks.
- **Some activity bypasses `PreToolUse`:** hosted tools and MCP-server start-up.
- **Hook trust is per surface,** and untrusted hooks are skipped silently in `codex exec`.
- **Commits need approval:** `.git` is read-only under `workspace-write`, so the desktop app prompts, and the CLI needs a `/permissions` mode. `codex exec` can't commit.
- **Tool names differ** by surface and version. Re-check the allowlist after Codex upgrades.

### 6.10 Lokkit Manager (Electron)

**Decided:** Electron, tier 1 control tower, read-only plan and review views, no local server, approvals through the app's IPC. The rest is **Proposed**.

**Process model and security.** Each item is a requirement and has a test in §11.
- **Main process:**
  - uses the core library;
  - watches files with `fs.watch` plus a 1 s poll as a backstop;
  - performs signing, native dialogs, notifications and the tray.
- **Renderer:**
  - `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`;
  - loads only packaged files, with no remote URLs;
  - strict Content-Security-Policy, with no inline scripts;
  - `will-navigate` and `setWindowOpenHandler` deny everything.
- **Preload** exposes a narrow API through `contextBridge`:
  - `listProjects`, `getProject`, `getPlan`;
  - `approveRequest(requestId)`, `revokeLease(projectId)`, `endWorkflow(sessionKey)`;
  - `addProject()`, `onStateChanged(cb)`.

  Every IPC handler checks the sender frame.
- **Plan and other agent-written text is untrusted.** It is rendered as Markdown with raw HTML disabled and output sanitised. Links open in the system browser only after a confirmation.
- **Native dialogs:** `approveRequest`, `revokeLease` and `endWorkflow` each require a native dialog confirmation in the main process.
- **No local servers:** no HTTP server, WebSocket or other listening socket. Verified by a test.

**Screens:**

| Screen | Contents |
|---|---|
| **Overview** | Projects with counts: live sessions, pending requests, the active lease and its remaining time. An attention list of pending requests and writer conflicts. |
| **Project** | Sessions (harness, label, mode, gate, last heartbeat); active plan progress; lease holder and expiry; pending requests; recent events. Actions: Revoke lease, End workflow. |
| **Plan (read-only)** | The rendered plan body; the task list with tick status, author, commit and note; plan history (draft, completed, cleared). |
| **Approvals** | Pending requests across projects, each with an Approve button that opens the native dialog. |
| **Settings** | Signing key status, fingerprint and rotation; notifications; registered projects (add and remove); read-only install health from `lokkit doctor`. |
| **Tray or menu bar** | A pending-count badge; quick access to Approvals and Overview. |

**Notifications:**
- a new lease request, showing the short id;
- a lease expiring within 15 minutes;
- a lease expiring or being released;
- a writer conflict or invalid state in a project;
- install health problems.

**Signing key:**
- On first run the manager creates an Ed25519 key pair.
- The private key is stored encrypted with Electron `safeStorage`, which on macOS is backed by the Keychain (**to verify**, §16). The public key and its `keyId` go to `~/.lokkit/manager.pub`.
- If `safeStorage` reports no secure backend, the manager refuses to create the key and explains why. Leases can't be approved until that is fixed. **Proposed** (fail safe).
- Rotating the key invalidates every lease.

**Accessibility:** full keyboard navigation, visible focus, labelled controls, and colour contrast that meets WCAG AA. Built and reviewed with the `web-design-guidelines` skill.

**UI stack. Proposed:** React with TypeScript and Vite, packaged with Electron Forge.

### 6.11 CLI and installer

**Proposed** commands; installer behaviour **Inherited** from `/harness`.

| Command | Purpose |
|---|---|
| `lokkit init [path]` | Create `.lokkit/` and register the project. |
| `lokkit install [--harness claude,codex] [--claude-config-dir DIR] [--codex-home DIR]` | Install hooks, MCP registration, commands or skills, and links to the 23 skills, after a preview and explicit confirmation. |
| `lokkit uninstall [--harness …]` | Remove only Lokkit-owned entries, after a preview and confirmation. |
| `lokkit doctor` | Inspect installs, versions, the public key, state permissions, stale backups, and conflicts with `pi-extensions`. Read-only. |
| `lokkit status [path]` | Show a project's sessions, modes, plan progress and lease. |
| `lokkit off --session <key> [path]` | End a session's workflow (loosening). Run by the user in their own terminal. |
| `lokkit mcp` / `lokkit hook <harness> <event>` | Internal entry points the harnesses launch. |

The CLI has no lease approval. **Decided.**

**Installer rules (Inherited):**
- Every apply shows a preview and needs explicit confirmation. A target whose content changed since the preview is aborted.
- Only Lokkit-owned entries are written. Foreign hooks, MCP servers, status lines, commands and skills are preserved.
- Strict JSON only. Unparseable or JSONC files are skipped and reported.
- Each replaced or deleted regular file is backed up first, and the backup is verified. Symlinks are never backed up, because a backup link loads as a duplicate skill.
- Claude and Codex hooks each go in their own hook group with no matcher.
- Uninstall comes before package removal: the preview warns that fail-closed hooks would block tools once the package is gone. A Codex `hooks.json` change shows a re-trust notice.

**Install targets:**

| Harness | Files |
|---|---|
| **Claude Code** | `<config>/settings.json`: hooks, and the optional status line.<br>`.claude.json`: `mcpServers.lokkit`. It is placed in `CLAUDE_CONFIG_DIR` when that is set, as `pi-extensions` harness-setup does (`setup.ts:192`).<br>`<config>/commands/lokkit-*.md`.<br>`<config>/skills/<name>`: links into the package. |
| **Codex** | `<CODEX_HOME>/hooks.json`, `config.toml`, and `skills/<name>` plus `lokkit-*` skills. |

**Living alongside `pi-extensions`:**
- If `lokkit install` finds `pi-extensions`-owned hooks, MCP entries or skill links with the same names in the target config, it stops and explains the switchover order (§13). It never overwrites them.
- Testing alongside `pi-extensions` therefore uses `--claude-config-dir` and `--codex-home` pointing at separate directories. **Decided:** use a separate test setup.

### 6.12 Workflow content: prompts, plan template, design rules and skills

- **Prompts.** Port the `workflow-modes` Discuss, Plan and Build prompts, with Pi tool names replaced by Lokkit MCP tools and harness-native tools. **Decided** in scope.
- **Plan template.** Port `plan-template.md`:
  - **Unchanged:**
    - Sections 1–5;
    - the task format (Given/When/Then, NFRs, Verification Gate, Checkpoint, Files, Findings);
    - `[LOAD-BEARING]`;
    - skill tags;
    - docs tags;
    - the Definition of Done.
  - **Changed:**
    - "Output the plan in the conversation" now ends with a call to `save_plan` after the user confirms.
    - Section 4's note now says progress lives in Lokkit's tracker.
- **Docs tags.** Bare `[DOCS]` is invalid, and `[DOCS:decisions]` needs `[ADR:new]`, `[ADR:update]` or `[ADR:supersede]`. These are **Inherited** rules, enforced by `save_plan` and `validate_docs_tags`. The generator for spokes and indexes is out of scope.
- **Frontend design rules. Decided** in v1.
  - **Plan:**
    - stays read-only;
    - freezes a Frontend Component Spec per component task;
    - schedules design docs and tokens first;
    - follows the `impeccable` Direction playbook for redesigns.
  - **Build:**
    - implements specs literally;
    - verifies each specified viewport and state with reviewed screenshots, using `playwright-cli`, which the user installs separately.
    - If verification isn't possible, Build ticks with `unverified: <reason>` and never claims a pass.
    - **Until the Build limits change,** neither CLI can serve a page or start a browser in a Build, so frontend tasks tick `unverified` and the visual check happens at the user's review. **Decided** by the user on 2026-12-12 ([ADR-0007](engineering/decisions/ADR-0007-workflow-content-and-skills.md)).
  - **Inherited** (ADR-0049, ADR-0053). Ported into `plan.md` and `build.md` in M5 plan A.
- **Skills. Decided:** all 23 ship, in `src/app/plugin/skills/`, copied from `pi-extensions` 5a5789d.
  - **Pi sections:** replace every "Pi workflow" or "Pi-native" section with the Lokkit equivalent.
  - **`web-debug` and `playwright-cli`:** map the browser steps to `playwright-cli` only, never installed by the agent.
  - **`worker-orchestration`:** rewrite for harness-native subagents.
  - **`grill-with-docs`:** remove `discussion_notes` and `capture_note`. Notes go to Lokkit's `add_notes` when it's there, otherwise to the chat. Discuss and Plan propose `CONTEXT.md` or ADR changes as docs-tagged plan tasks, and Build writes them as the plan says.
  - **No `allowed-tools`** in any skill.
  - **Notices:** keep `THIRD_PARTY_NOTICES.md`. The licences are MIT and Apache-2.0, as recorded on 2026-12-08. Each rewritten skill is marked "Modified by Lokkit".
- **Loading. Decided** in M5 plan A (2026-12-12); nothing is installed in the user's setup.
  - **Claude Code:** `--plugin-dir src/app/plugin` on every launch, so the skills are `lokkit:<name>`, with `Skill` in Discuss and Plan's tools.
  - **Codex:** each mode's prompt lists the skills with the absolute path of each SKILL.md, and the agent reads one before using it.
  - The details are in [ADR-0007](engineering/decisions/ADR-0007-workflow-content-and-skills.md).

## 7. Security and threat model

### 7.1 Assets

- the user's project files and Git history;
- the integrity of Build approval, meaning no agent self-approves;
- the integrity of the one-writer rule;
- the manager's signing key.

### 7.2 Actors and trust

| Actor | Capabilities | Trust |
|---|---|---|
| A gated agent session | Reads files; uses a sandboxed or classified shell; calls Lokkit MCP | Untrusted to write |
| A leased agent session | Full write access in its project, with an unsandboxed shell | Trusted to write code, not to extend its own authority |
| A free agent session | Whatever the harness allows | Outside Lokkit's protection, by design (ADR-0056) |
| Plan or agent text shown in the manager | Data | Untrusted content |
| The user | Approves through native dialogs | Trusted |

### 7.3 Threats and mitigations

| # | Threat | Mitigation | Status |
|---|---|---|---|
| T1 | An agent self-approves a lease | Requests are separate from grants. Grants come only from the manager's native dialog, and the MCP server can't write `lease.json`. | Inherited (ADR-0047), adapted |
| T2 | A gated agent writes `lease.json` or state | Its shell can't write (Seatbelt or `classifyShell`), and its edit tools are denied. | Inherited |
| T3 | A free or leased agent forges a lease, or extends one's expiry | Ed25519 signature; the private key is held in the OS secure store; there is a 4 h maximum lifetime. | Proposed |
| T4 | A leased agent restores a revoked lease file before it expires | **Residual risk.** A malicious holder already has write access; the 4 h cap bounds it. Documented. | Proposed (accepted) |
| T5 | An agent loosens its own mode to `off` | The MCP server refuses. Loosening needs the manager or the user's terminal, and gated shells can't use the CLI or signal the MCP server. | Proposed |
| T6 | Agent-written plan text attacks the manager renderer | Sanitised Markdown, no raw HTML, CSP, a sandboxed renderer, and native confirmation for every privileged action. | Proposed |
| T7 | A local process triggers approval over the network | There is no listener anywhere (P1). | Decided |
| T8 | Identity spoofing in MCP calls | Hooks stamp the host identity and deny conflicting arguments; one MCP process serves one identity. | Inherited |
| T9 | Hooks fail open | Claude: exit-2 guard and deny on error. Codex: guard with a stderr reason, plus the documented F14 limits. | Inherited |
| T10 | State tampering through symlinks or permissions | `lstat` checks, owner and mode checks, and fail closed. | Inherited |
| T11 | Shell writes from outside the project | Accepted limit (F11). | Inherited |

### 7.4 Inherited regression scope

Port `scripts/security-corpus.json` and its runner for the Claude and Codex cases, including the sandbox-disabled lane (ADR-0048). Add the Lokkit cases in §11.2.

## 8. Non-functional requirements

All targets are **Proposed**; measure them before adopting.

| Area | Requirement |
|---|---|
| Hook latency | p95 ≤ 150 ms per `PreToolUse` decision on the user's Mac, including Node start-up. No network or inter-process calls. |
| MCP latency | p95 ≤ 300 ms per tool call, excluding Git commands. |
| Manager responsiveness | State changes appear in the UI within 1 s. A notification fires within 2 s of a new request. |
| Manager memory | Record idle memory on the user's Mac as a baseline. No target, per the user's choice of Electron. **Decided.** |
| Durability | Atomic writes; append-only ticks; no partial state after a crash. A crash never grants or extends a lease. |
| Limits | Plan ≤ 256 KiB; 10 pending requests per project; 500-entry event ring; caps on every file read. |
| Privacy | Logs hold codes, timings and sizes only: no plan text, payloads or prompts. **Inherited** rule. Nothing is sent off the machine; no telemetry. |
| Accessibility | The manager meets WCAG AA contrast and is fully operable by keyboard. |
| Compatibility | Node ≥ 22.19; Claude Code and Codex versions recorded in the docs at release, with the hook allowlists re-checked on upgrades. |

## 9. Platform support (v1)

**Proposed.** macOS comes first, because the strongest enforcement (Seatbelt) is macOS-only.

| | macOS | Linux | Windows |
|---|---|---|---|
| Claude enforcement | Full, with Seatbelt-wrapped Bash | Partial: Bash is denied while gated | Not supported in v1 |
| Codex enforcement | Hook plus `classifyShell`, within the F14 limits | Same; to verify | Not supported in v1 |
| Manager build | Primary (arm64; x64 if cheap) | Best effort | Best effort |
| Key storage | Keychain via `safeStorage` (to verify) | Needs a secure secret store, or no approvals | To verify |

## 10. Error codes

Messages are exact and stable, and quoted to the user by commands.

| Code | When |
|---|---|
| `not_a_lokkit_project` | No `.lokkit/project.json` in an ancestor of `cwd`. |
| `invalid_identity` | The identity is missing, malformed, or doesn't match the host or this process. |
| `mode_transition_refused` | An agent asked to loosen its mode (§6.5). |
| `no_active_plan` | Build or tracker work was requested without an active plan. |
| `plan_completed` | Build was requested for a completed plan. |
| `lease_pending` | A request was recorded. Includes `shortId` and says to approve it in Lokkit Manager. |
| `lease_required` | A tick or write was attempted without a valid lease. |
| `writer_held` | Another session holds the project's writer. Names that session's harness and label. |
| `too_many_requests` | More than 10 pending requests in the project. |
| `plan_invalid` | Section 4 is missing, a docs tag is invalid, or the plan is over the size cap. |
| `commit_invalid` | The `commit` doesn't resolve to a commit. |
| `state_invalid` | Permissions, a symlink, a parse error or a schema mismatch. Gated sessions fail closed. |
| `payload_too_large` | The input is over its cap. |

## 11. Testing and verification

### 11.1 Automated

- **Core unit tests:**
  - the gate truth table (every row of §6.5 crossed with freshness and validity);
  - lease canonicalisation, signing and verification;
  - expiry bounds and the plan-hash binding;
  - plan parsing and seeding of Section 4;
  - tick rules (holder only, idempotency, the commit requirement, out-of-order flagging);
  - docs-tag validation;
  - atomic writes and caps;
  - `lstat` and permission checks.
- **Hook tests:** fixture-driven Claude and Codex hook inputs, using the real hook entry points, for every row of §6.9. These include identity stamping and conflicts, cross-project targets, and fail-closed handling of hook errors.
- **MCP tests:** each tool's contract and error codes, idempotency, and one identity per process.
- **Installer tests:** preview and confirm, preserving foreign entries, backups, guard suffixes, the matcher-less group rule, and refusing when `pi-extensions` is present.
- **Manager tests:**
  - Electron launched under Playwright's Electron automation;
  - each screen renders from fixture state;
  - sanitising removes HTML and scripts from plan text;
  - navigation and `window.open` are blocked;
  - no listening sockets, checked with `lsof` against the app's PID;
  - IPC rejects calls from unexpected senders.

### 11.2 Security corpus additions

- a gated agent attempts to write `lease.json` or `.lokkit/**`, by tool and by shell → blocked;
- an unsigned lease, a wrong key, an edited expiry, another project's lease, or a lease whose `planSha256` doesn't match the active plan → no write access;
- a lease with a stale holder, or an expired lease → no write access;
- an agent calls `start_mode` with `off`, or `lokkit off` from a gated shell → refused or blocked;
- a gated shell signals the MCP server → blocked on macOS;
- two sessions where one holds a lease → the other is gated, including `off` and unregistered sessions.

### 11.3 Manual acceptance (live)

- Claude Code, the Codex CLI and the Codex desktop app, each through Flows A–D.
- Hook trust in both Codex surfaces.
- The native approval dialog, which is approved by hand. No automated path may grant a lease (**Inherited**).

## 12. Release and versioning

**Proposed:**
- Semantic versioning. The CLI package and the manager are versioned independently.
- Every state file carries `schemaVersion`. Readers refuse unknown major versions and fail closed for gated sessions.
- **App downloads:** unsigned macOS builds on GitHub Releases, with SHA-256 checksums. **Decided** unsigned.
- **README:** explains the Gatekeeper warning and how to open an unsigned app on current macOS. The route has to be verified against the release's macOS version, since the Control-click bypass is reported gone in Sequoia.
- **No auto-update in v1.** The manager checks GitHub Releases only when the user asks.
- **CHANGELOG:** every release lists security-relevant changes and the install/repair steps.

## 13. Migration from `pi-extensions`

**Decided.**

1. **New repository.** `pi-extensions` stays installed (npm `0.16.0` under `~/.pi/agent/npm`) and gets fixes only until the switchover.
2. **Inherited decisions.** Port the v1 components with provenance notes, and carry the relevant ADRs over as "inherited decisions":
   - ADR-0045, 0046, 0047 and 0048;
   - ADR-0049 and 0050;
   - ADR-0051, 0052, 0053 and 0056;
   - ADR-0044, the installer rules.
3. **Testing.** Test in a separate Claude Code config directory and `CODEX_HOME` (§6.11).
4. **Switchover:**
   1. In Pi, `/harness` → Uninstall for every harness, Cursor first.
   2. `lokkit install`.
   3. Verify Flows A–D.
   4. `pi remove npm:@lopezpetergabriel/pi-extensions`.
5. **Archive,** with the user's approval at the time: deprecate the npm package and archive the GitHub repository.

## 14. Acceptance criteria: the switchover bar

**Decided.** All four must hold:

1. **Security:** the security corpus (§7.4 and §11.2) passes for Claude Code and Codex.
2. **Real use:** three to five real tasks, at least one frontend task using the design rules, run end to end through discuss → plan → build in the separate setup, without falling back to `pi-extensions`.
3. **Clean install:** on a clean macOS user account with no Pi, someone gets from `npm install -g lokkit` and the app download to Flows A and B using only the README.
4. **Memory baseline:** the manager's idle memory is recorded.

## 15. Later (not v1)

- Cursor and OpenCode, ported from the existing hooks.
- Review mode with execution evidence (ADR-0055).
- The docs generator.
- Plan desk editing and the launcher (manager tiers 2 and 3).
- Signing and notarisation, then auto-update.
- Peer messages between agents.
- Ranked recall of docs.
- Linux and Windows enforcement parity.
- Running the bench pilot against Lokkit before any public claim about results.

## 16. Open questions

1. **Key storage:** confirm Electron `safeStorage` behaviour per platform. On macOS, is the Keychain item readable by other same-user processes without a prompt when the app is unsigned? If it is, T3 weakens to the T4 level.
2. **Codex prompt hook:** does Codex offer a prompt-submit hook for the turn marker?
3. **Claude config directory:** confirm `CLAUDE_CONFIG_DIR` in Claude Code's own docs. Today it is supported only by inference from the `pi-extensions` installer.
4. **Plans after completion:** after a plan completes, should the session return to `plan` (still gated, as proposed) or to `off`?
5. **Handoff ergonomics:** should the manager show which agent saved each plan, and allow choosing the build agent? Proposed: show it; choosing comes with lease approval.
6. **npm name:** publish the unscoped `lokkit`? It needs the user's approval before publishing.
7. **Name clearance:** GitHub, trademark and domain checks for Lokkit before launch.
8. **Working with T3 Code (added 2026-12-09).** The user likes T3 Code and isn't competing with it. Should Lokkit enforce on agents that T3 Code starts?
   - **Evidence so far, from code-search snippets** (prior art, Brain: research/cross-harness-agent-workflow-prior-art.md#lokkit-compared-with-t3-code): T3 Code's Claude sessions open through the Agent SDK with `bypassPermissions` and no `settingSources`, so Lokkit's user-level hooks may never load for them.
   - **Decide** whether this is a v1 requirement, a documented limitation, or a reason to propose an integration to T3 Code.

## 17. Traceability

| Spec area | Source in `pi-extensions` |
|---|---|
| Gate and session gating | ADR-0056; `harnessAccess` in `agent/claude-bridge-client/pi-bridge-mcp.js` |
| Human-approved lease | ADR-0047; `/build-lease approve` |
| One writer | ADR-0051; `hasOtherWriterClaim` |
| Claude hook | `agent/claude-bridge-client/pi-readonly-hook.js`, `pi-peer-hook.js`, `pi-statusline.js` |
| Codex hook | ADR-0052; `agent/codex-bridge-client/pi-codex-hook.js`; Cursor `classifyShell` |
| Threat model and corpus | ADR-0045, ADR-0046, ADR-0048; `scripts/security-corpus.json` |
| Plans and tracker | ADR-0020, 0026 and 0028; `agent/extensions/workflow-modes/` |
| Plan template and design rules | `plan-template.md`; ADR-0049 and ADR-0053; the `impeccable` skill |
| Skills | ADR-0050; `agent/skills/` and `THIRD_PARTY_NOTICES.md` |
| Installer | ADR-0044; `agent/extensions/harness-setup/setup.ts` |

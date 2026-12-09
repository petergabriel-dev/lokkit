## Architecture

> **Planned — no code yet.** This page describes the approved design. Rewrite it from the code once code exists.

### Components

- **Lokkit app**, built with Electron ([ADR-0001](decisions/ADR-0001-electron-app-running-unmodified-agent-clis.md)):
  - **Main process:**
    - handles projects;
    - creates git worktrees and branches, and makes commits and merges ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md));
    - launches the agent CLIs in terminal panels with each mode's flags ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md));
    - owns Build approval and notifications.
  - **Renderer:** the sandboxed UI. It shows projects, terminal panels, the plan and tracker view, diff review and approvals. It treats everything agents write as untrusted ([invariant 10](invariants.md)).
- **Agent processes:** the unmodified `claude` and `codex` CLIs, signed in by the user ([ADR-0002](decisions/ADR-0002-users-sign-in-to-their-own-agents.md)).
- **Lokkit MCP server:** uses stdio, is launched by each agent CLI, and offers plan tools only ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
- **State:** saved plans, the task tracker and Build approvals ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)). Where it lives is open decision (a).

```text
┌──────────────────────── Lokkit app (Electron) ────────────────────────┐
│  renderer (sandboxed UI)            main process                      │
│   projects, terminal panels   ◀──▶   projects, worktrees, commits,    │
│   plan + tracker, diff review,       merges, agent launch, approvals, │
│   approvals                          notifications, state             │
└──────────────────────────────────────┬────────────────────────────────┘
                                       │ launches in terminal panels
                     ┌─────────────────┴─────────────────┐
                     ▼                                   ▼
            claude (unmodified)                 codex (unmodified)
                     │ stdio                             │ stdio
                     ▼                                   ▼
             Lokkit MCP server ─── local channel, open decision (b) ──▶ main process
```

### Flow

1. **Discuss and Plan:** the agent runs read-only in the project's main checkout ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)) and saves the plan through an MCP plan tool ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)).
2. **Build approval:** the user approves the Build in the UI. Lokkit creates a worktree and branch and starts a fresh agent session there with the saved plan ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)).
3. **Per task:** the agent signals the task is done, Lokkit shows the diff, and after the user accepts, Lokkit commits and ticks the task ([ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md)).
4. **End of plan:** the user reviews the branch and merges it from Lokkit ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)).

### Trust boundaries

- **Agents to Lokkit's state:** only through the MCP plan tools ([invariant 1](invariants.md)).
- **Agent-written content to the renderer:** untrusted, so it can't trigger privileged actions ([invariant 10](invariants.md)).
- **Approvals:** only from a user action in the UI, confirmed in the main process ([invariants 1 and 10](invariants.md)).
- **Network:** no listener ([invariant 7](invariants.md), [ADR-0008](decisions/ADR-0008-no-network-listener.md)).

### Open decisions

- **(a) Where Lokkit's state lives:** a per-project `.lokkit/` folder, or the app's own data folder.
- **(b) The channel from the MCP server to the app:** a Unix socket or watched files, within [invariant 7](invariants.md) and [ADR-0008](decisions/ADR-0008-no-network-listener.md).
- **(c) Where notifications come from:** terminal bells and notification escape sequences, or Lokkit's own MCP calls.
- **(d) How each agent gets the MCP server at launch:** Claude `--mcp-config` / `--strict-mcp-config`, Codex `-c`. To verify.

**Prototype questions** are listed in each ADR's To verify section: [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md#to-verify) (launch limits), [ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md#to-verify) (review wait and notifications), and [ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md#to-verify) (skills loading).

### Deferred (not decided)

- Distribution: an npm package plus an unsigned app.
- A cap of 3 parallel Builds per project.
- A per-project setup command run when a Build worktree is created.
- The UI stack. The draft spec's proposal of TypeScript, React, Vite and Electron Forge is not adopted.

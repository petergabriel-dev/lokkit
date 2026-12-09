## Architecture

> **Mostly planned.** Only the docs module and the `lokkit docs` CLI exist, in `src/docs/` and `src/cli/` (M1). The rest of this page is the approved design, with no code yet. Rewrite each part from the code as it lands.

### Components

- **Lokkit app**, built with Electron ([ADR-0001](decisions/ADR-0001-electron-app-running-unmodified-agent-clis.md)):
  - **Main process:**
    - handles projects;
    - creates git worktrees and branches, and makes commits and merges, committing only the changes the user reviewed ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md));
    - runs the docs module: rebuilds the ADR index and the `AGENTS.md`/`CLAUDE.md` pointer blocks when it prepares each task's review and after merges, runs check, and offers init ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md));
    - launches the agent CLIs in terminal panels with each mode's flags, and warns when an installed CLI version differs from the last verified one ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md));
    - owns Build approval and notifications.
  - **Renderer:** the sandboxed UI. It shows projects, terminal panels, the plan and tracker view, diff review and approvals. It treats everything agents write as untrusted ([invariant 10](invariants.md)).
- **Agent processes:** the unmodified `claude` and `codex` CLIs, signed in by the user ([ADR-0002](decisions/ADR-0002-users-sign-in-to-their-own-agents.md)).
- **Lokkit MCP server:** uses stdio, is launched by each agent CLI, offers plan tools only, and writes no project files ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md), [ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).
- **`lokkit docs` CLI** (`src/cli/lokkit.ts`, built in M1):
  - docs-only `init`, `check` and `update`, calling the same docs module the main process will use (`src/docs/`);
  - writes the `pi-docs`-compatible format ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md), [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md));
  - runs from source until M6, then ships in the npm package of the approved distribution, an npm package plus an unsigned app ([Overview](../Overview.md#unchanged-from-2026-12-08)).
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
3. **Per task:** the agent signals the task is done, Lokkit rebuilds the generated docs files and shows the diff with any check warnings, and after the user accepts, Lokkit commits, if the worktree still matches what was reviewed, and ticks the task ([ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md), [ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).
4. **End of plan:** the user reviews the branch and merges it from Lokkit ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md)). Lokkit warns before a merge that would duplicate an ADR ID, resolves conflicts limited to generated docs files by rebuilding them, and rebuilds them after the merge ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).

### Trust boundaries

- **Agents to Lokkit's state:** only through the MCP plan tools ([invariant 1](invariants.md)).
- **Agent-written content to the renderer:** untrusted, so it can't trigger privileged actions ([invariant 10](invariants.md)).
- **Approvals:** only from a user action in the UI, confirmed in the main process ([invariants 1 and 10](invariants.md)).
- **MCP server to project files:** none; it writes no project files ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).
- **Network:** no listener ([invariant 7](invariants.md), [ADR-0008](decisions/ADR-0008-no-network-listener.md)).

### Open decisions

- **(a) Where Lokkit's state lives:** a per-project `.lokkit/` folder, or the app's own data folder. → M3
- **(b) The channel from the MCP server to the app:** a Unix socket or watched files, within [invariant 7](invariants.md) and [ADR-0008](decisions/ADR-0008-no-network-listener.md). → M3
- **(c) Where notifications come from:** terminal bells and notification escape sequences, or Lokkit's own MCP calls. → M6
- **(d) How each agent gets the MCP server at launch:** *resolved in M0 (2026-12-09).* Claude gets `--strict-mcp-config --mcp-config` with only Lokkit's server, plus `--no-chrome`. Codex gets `-c mcp_servers.lokkit.*` with `default_tools_approval_mode="approve"`; the user's other servers and the TUI's `codex_tui` server are turned off. The flags are in [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md#verified-mechanism).

**Prototype questions** are listed in each ADR's To verify section: [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md#to-verify) (launch limits), [ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md#to-verify) (review wait and notifications), [ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md#to-verify) (skills loading), [ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md#to-verify) (the docs CLI inside the agents' sandboxes), and [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md#to-verify) (golden tests). The [roadmap](../roadmap.md) schedules each item, and each open or deferred item here, in a milestone.

### Deferred (not decided)

- A cap of 3 parallel Builds per project. → M6
- A per-project setup command run when a Build worktree is created. → M6
- The UI stack. The draft spec's proposal of TypeScript, React, Vite and Electron Forge is not adopted. → M2

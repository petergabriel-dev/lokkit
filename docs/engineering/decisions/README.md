# Decisions

| ADR | Status | Summary | Read when |
|---|---|---|---|
| ADR-0001 | Active | Lokkit is an Electron app that runs the unmodified Claude Code and Codex | choosing app structure, dependencies or borrowed code; adding support for another agent |
| ADR-0002 | Active | Users sign in to their own agents; Lokkit never handles logins or drives agents headlessly | launching an agent; touching agent auth or credentials; considering headless runs, the Agent SDK or the Codex app-server |
| ADR-0003 | Active | Agent limits are set at launch by each CLI's own flags and sandbox, with no hooks | launching an agent or changing its flags; changing what Discuss, Plan or Build may write; upgrading Claude Code or Codex |
| ADR-0004 | Active | Each approved Build runs a fresh agent session in its own worktree until the plan is done | changing Build approval, worktrees, branches, merging or parallel Builds |
| ADR-0005 | Active | Lokkit commits and ticks each task after the user reviews its diff | changing the per-task review loop, commits, ticks or the task-done signal |
| ADR-0008 | Active | Lokkit runs no network listener, and local channels never carry approval | adding IPC, servers or sockets; considering remote or mobile access |

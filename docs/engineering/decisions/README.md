# Decisions

| ADR | Status | Summary | Read when |
|---|---|---|---|
| ADR-0001 | Active | Lokkit is an Electron app that runs the unmodified Claude Code and Codex | choosing app structure, dependencies or borrowed code; adding support for another agent |
| ADR-0002 | Active | Users sign in to their own agents; Lokkit never handles logins or drives agents headlessly | launching an agent; touching agent auth or credentials; considering headless runs, the Agent SDK or the Codex app-server |
| ADR-0003 | Active | Agent limits are set at launch by each CLI's own flags and sandbox, with no hooks | launching an agent or changing its flags; changing what Discuss, Plan or Build may write; upgrading Claude Code or Codex |
| ADR-0004 | Active | Each approved Build runs a fresh agent session in its own worktree until the plan is done | changing Build approval, worktrees, branches, merging or parallel Builds |
| ADR-0005 | Superseded | Lokkit commits and ticks each task after the user reviews its diff | changing the per-task review loop, commits, ticks or the task-done signal |
| ADR-0006 | Active | Saved plans and the task tracker live outside agent sessions, reached through Lokkit's MCP plan tools | changing plan saving or validation, task seeding, ticks, plan statuses, or the agents' MCP plan tools |
| ADR-0007 | Active | Lokkit ships the ported workflow prompts, plan template, frontend design rules and all 23 skills | changing a mode prompt, the plan template, docs-tag or frontend design rules, or the bundled skills and how agents load them |
| ADR-0008 | Active | Lokkit runs no network listener, and local channels never carry approval | adding IPC, servers or sockets; considering remote or mobile access |
| ADR-0009 | Active | Lokkit maintains the engineering docs through one module shared by the app and a docs-only CLI | changing docs init, check or update; the ADR index or pointer blocks; the lokkit docs CLI; or docs instructions in mode prompts |
| ADR-0010 | Active | Lokkit writes the same engineering-docs format as pi-docs until the switchover | changing the docs manifest, pointer-block markers or the ADR index format; planning the switchover or a migrate step |
| ADR-0011 | Active | The app is React and xterm.js in a sandboxed renderer, built by electron-vite with no dev server, one window per project | changing the app's dependencies, build or windows; touching the renderer, preload or IPC; considering T3 Code reuse |
| ADR-0012 | Active | Switch to Plan relaunches Claude Code in the same conversation; Codex gets Discuss and Plan in one prompt | changing Switch to Plan, session ids or resume; changing the mode prompts; upgrading Claude Code or Codex |
| ADR-0013 | Active | Codex's agent-spawning tools stay on in Discuss and Plan, and its sandbox limits the agents they start | changing Codex's launch flags or permissions profile; designing Build for Codex or anything about sub-agents; upgrading Codex |
| ADR-0014 | Active | Lokkit's state lives in the app data folder, written only by the app, and the MCP relay reaches it over a Unix socket | changing where or how plans, threads or notes are stored; changing the MCP relay, the socket or its protocol; adding a writer of Lokkit's state; packaging the app |
| ADR-0015 | Active | Threads and discussion notes are saved per project, past threads resume, and a moved project's state can be re-linked | changing what a thread saves or when; changing resume for Claude Code or Codex; changing note types, limits or the notes tools; changing the window's columns; moving, renaming or re-linking projects |
| ADR-0016 | Active | A Build runs straight through, Lokkit commits each task on the Build branch, and the user reviews at merge | changing the Build loop, the done signal, commits, ticks, the merge review, Request changes, or how a stopped Build reaches the user |
| ADR-0017 | Active | Discuss and Plan sessions get a throwaway scratch worktree, made on first use and prepared where no agent can write | changing what Discuss or Plan agents can write, scratch worktrees, the setup command, or how Lokkit cleans up worktrees |

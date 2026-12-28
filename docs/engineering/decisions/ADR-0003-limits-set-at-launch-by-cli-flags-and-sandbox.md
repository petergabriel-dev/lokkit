---
id: ADR-0003
title: Agent limits are set at launch by each CLI's own flags and sandbox, with no hooks
status: Superseded
date: 2026-12-09
readWhen: launching an agent or changing its flags; changing what Discuss, Plan or Build may write; upgrading Claude Code or Codex
---

# ADR-0003: Agent limits are set at launch by each CLI's own flags and sandbox, with no hooks

> **Superseded on 2026-12-14 by [ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md).** Agents now have full access, without prompts, in every mode, except Lokkit's app data folder, which one sandbox rule around each agent process protects. Hooks stay off and the user's MCP servers stay off unless allowlisted. The text below is kept as the record of the earlier design.

## Decision

- No hooks. Lokkit installs no scripts in the user's Claude Code or Codex settings, and nothing runs per tool call.
- Lokkit starts every agent, so it sets each agent's limits at launch through that CLI's own flags and sandbox. No outer sandbox wraps the agent.
- **Discuss and Plan:** the agent works read-only in the project's main checkout. Temp folders stay writable. Any read-only command runs without allow-lists or prompts. Commands that write into the project fail.
- **Build:** the agent writes only inside its own worktree ([ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md)) and temp folders. The user approved the temp exception on 2026-12-09 ([invariant 3](../invariants.md)).
- **No escalation:** no mode lets an agent run outside its sandbox or ask to.
- **Refusal where no flag helps** (M2 review fixes, 2026-12-10): when the user's or the system's own CLI configuration would let a Discuss or Plan command run outside the sandbox, and no launch flag turns it off, Lokkit doesn't start the session. It names the file and says what to change. Lokkit never edits that configuration.
- Anything a CLI still asks permission for is answered by the user in the terminal.
- **CLI updates** (user, 2026-12-09): Lokkit records the last verified version of each CLI and warns when the installed version differs. The user then re-runs the model-free check and a short session checklist (`spike/m0` until the app has its own). Since M2 (2026-12-10), that's §8 of the [live-session checklist][live], and `EXPECTED_VERSIONS` in `src/app/main/policy.ts` holds the verified versions.

**Amended for M4b (2026-12-11; [ADR-0017](ADR-0017-scratch-worktrees-for-discuss-and-plan.md); verified 2026-12-11 and 2026-12-12, see Verified mechanism):**

- Discuss and Plan launches carry one more writable path: the session's own scratch worktree, `~/.lokkit/worktrees/<project key>/s-<thread id>`. The main checkout stays read-only ([invariant 2](../invariants.md)).
  - Claude Code: `sandbox.filesystem = { allowWrite: [<scratch>], denyWrite: [<project>] }`.
  - Codex: one more `"<scratch>"="write"` entry in the `lokkit_ro` permission profile, beside the temp folders.
- A Build launch never carries a scratch path, and no launch carries Lokkit's staging folder.
- A Discuss or Plan launch can also carry the planner's fixed first message ([ADR-0018](ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)).
- Both were probed in the M4b plan's task 7, before any scratch code was written ([live-session checklist][live] §11.1), then checked in the app (§11.2).

## Verified mechanism

M0 verified this on 2026-12-09 with Claude Code 2.1.340 and Codex 0.172.0, and re-checked Codex on 0.175.0. Evidence is in the [M0 checklist][m0], cited by step; the launcher is `spike/m0/launch.mjs`.

**Claude Code, every mode:**

- `--settings <file>` with:
  - `disableAllHooks: true`, which turns off user, project and plugin hooks (CD3, 2.0);
  - `enabledPlugins` turning off built-in plugins that register tools at runtime (M0 found `cc-plugin-easel@builtin`);
  - `sandbox: {enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, filesystem: {…}}`.
- `--strict-mcp-config --mcp-config <only Lokkit's server>` plus `--no-chrome`. Strict MCP alone kept Claude in Chrome and built-in plugin tools (F5, CDb1).
- `--append-system-prompt <mode prompt>` (row 9).
- Environment:
  - `MCP_TOOL_TIMEOUT=86400000`;
  - `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS=86400000`, without which Claude moves `task_done` to the background after 120 s. It's undocumented (named in the 2.1.340 binary) (F7, CBb4).

**Claude Code, Discuss and Plan** (CDb2–CDb8, CP1–CP4, CD9):

- The session runs in the main checkout, with `filesystem.denyWrite: [<main checkout>]`. The sandbox's temp folder (`$TMPDIR`) stays writable.
- `--permission-mode manual`, not `plan`. Lokkit's ported Plan workflow drives planning (user preference, 2026-12-09).
- `--tools Read,Glob,Grep,Bash,WebFetch,WebSearch,Agent,TaskCreate,TaskGet,TaskList,TaskUpdate,TodoWrite,AskUserQuestion,ToolSearch`.
- `--disallowedTools Edit Write NotebookEdit`, which also reaches subagents (CDb5).
- `--allowedTools mcp__lokkit`.

**Claude Code, Build** (CB1–CB3, CB5, CBb1–CBb5):

- The session runs in the worktree, with `filesystem.allowWrite: [<worktree>]` and `denyWrite: [<main checkout>, <other worktrees>]`.
- `--permission-mode dontAsk`.
- `--allowedTools Edit(//<worktree>/**) Write(//<worktree>/**) NotebookEdit(//<worktree>/**) mcp__lokkit Bash`. Without `Bash`, `dontAsk` denied some sandboxed commands (F6).

**Codex, every mode:**

- `--disable hooks --disable plugins --disable apps --disable memories --disable multi_agent`.
  - `hooks`: §1 row 5, 2.0.
  - `memories` and `multi_agent`: the user's decision on 2026-12-09 (F1, F13). Both are parse-checked on 0.175.0; the live check is roadmap rows 25–26.
  - M2 (2026-12-10): `memories` Verified (row 25). `multi_agent` Failed (row 26): it doesn't remove the agent-spawning tools, and [ADR-0013](ADR-0013-codex-agent-tools-limited-by-sandbox.md) makes the sandbox their limit.
- `-c mcp_servers.<name>.enabled=false` for each server in the user's config (§1 row 7).
- `-c mcp_servers.codex_tui.command="/usr/bin/false" -c mcp_servers.codex_tui.enabled=false`. This claims the name of the TUI's built-in thread-and-worktree server, so the TUI doesn't start it. Neither `--disable tui_workspace` nor `--no-daemon` removed it (F11, 2.6b–2.6d).
- `-c mcp_servers.lokkit.{command, args, tool_timeout_sec=86400, default_tools_approval_mode="approve"}`. Without the approval mode, `-a never` refuses Lokkit's tools (F10, XP3).
- `-a never`, `-c developer_instructions=<mode prompt>` and `-C <dir>`.

**Codex, Discuss and Plan** (XD4–XD7, XP1–XP3, 2.4b):

- The session runs in the main checkout.
- `-c permissions.lokkit_ro={extends=":read-only", filesystem={":tmpdir"="write", ":slash_tmp"="write"}} -c default_permissions="lokkit_ro"` replaces `--sandbox read-only`.
  - Plain read-only denies temp too (F14).
  - Codex refuses `--sandbox` together with `default_permissions`.
  - With the profile, shell and `apply_patch` can write to `$TMPDIR` and `/tmp`, and not to the project.

**Codex, Build** (XB3, XB4, XB8, §1 row 4, 2.6d):

- `--sandbox workspace-write -C <worktree>`, with no extra writable roots.
- `apply_patch` and the shell write to the worktree and `$TMPDIR`.
- The main checkout, other worktrees, home and the worktree's git data are denied.

**M2, Lokkit's app (2026-12-10):** `buildLaunch` in `src/app/main/policy.ts` launches Discuss and Plan only. It was verified live with Claude Code 2.1.341 and Codex 0.175.0 ([live-session checklist][live]). It differs from M0's launcher in these ways:

- **No MCP server until M3:** Claude gets `--strict-mcp-config --mcp-config '{"mcpServers":{}}'` and `--allowedTools Bash`, with no `mcp__lokkit`. Codex gets no `mcp_servers.lokkit`. Neither gets the MCP timeout variables.
- **Inline settings:** `--settings` is JSON in the argument list, never a file ([invariant 1](../invariants.md)).
- **Claude, resume:** every launch passes `--system-prompt-snapshot off`. A session starts with `--session-id <uuid>`, and Switch to Plan relaunches it with `--resume <uuid>` ([ADR-0012](ADR-0012-discuss-to-plan-by-resume-relaunch.md)).
- **Claude, row 27:** `--permission-mode manual` with `--allowedTools Bash`. Sandboxed read-only commands, compound ones included, ran with no prompt (LCD7, LCP7), so `dontAsk` wasn't needed.
- **Claude, row 28:** `enabledPlugins` still turns off only `cc-plugin-easel@builtin`. No other installed plugin added a tool (LCD8), and a plugin's subagents got the session's tools and sandbox (LCP8).
- **Codex, resume:** `buildLaunch` can build `codex resume` with the same limits, but Lokkit doesn't use it: a resumed thread ignores a new `-c developer_instructions` (row B). Codex · Discuss gets a combined prompt instead ([ADR-0012](ADR-0012-discuss-to-plan-by-resume-relaunch.md)). *Since M3 it is used to resume past threads; see below.*
- **Codex, row 26:** `--disable multi_agent` stays, but the `collaboration` tools are still offered. `lokkit_ro` limits the agents they start ([ADR-0013](ADR-0013-codex-agent-tools-limited-by-sandbox.md)).

**M3, Lokkit's MCP relay (2026-12-10):** every Discuss and Plan launch now carries Lokkit's own MCP server, inline, and nothing else changes in the limits. The relay and the socket it reaches are in [ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md).

- **The server:**
  - `lokkit`, with `command` set to Lokkit's own Electron binary and `args` to `[out/main/mcp.js]`.
  - Its environment is `ELECTRON_RUN_AS_NODE=1`, `LOKKIT_SOCKET` and a per-launch `LOKKIT_TOKEN`.
  - The token exists only in the launch arguments, never in a file or the CLI's own environment.
- **Claude:** `--strict-mcp-config --mcp-config '{"mcpServers":{"lokkit":{…}}}'` and `--allowedTools Bash mcp__lokkit`, so Lokkit's tools run without a prompt. They change only the session's own drafts and notes ([invariant 1](../invariants.md)).
- **Codex:**
  - `-c mcp_servers.lokkit.command=…`, `.args=…`, `.env.<NAME>=…` and `.default_tools_approval_mode="approve"`.
  - If the user's Codex configuration already has a server named `lokkit`, Lokkit refuses to launch.
- **Not yet:** the MCP timeout variables and `tool_timeout_sec`, which the done signal needs (M4).
- **Codex, resume:** `codex resume` is now used, to continue a past thread, always with its id: `codex resume … <uuid>` ([ADR-0015](ADR-0015-threads-notes-resume-and-relink.md)). Without an id `buildLaunch` throws, because the picker could open any thread.
- **Verdicts** ([live-session checklist][live] §9.1, §9.2; Claude Code 2.1.341, Codex 0.175.0):
  - Both CLIs start the relay outside their command sandbox, and it reaches the socket (M2, M3, M5, M8, X1).
  - An agent's shell can't write Lokkit's store:
    - Claude: **Verified** (M4, L1).
    - Codex: never issued the call (M7, L2 Inconclusive). Codex's sandbox, run with the same `lokkit_ro` flags, denied it (L2).
  - Row 34: a thread opened from Codex's Command Center keeps `lokkit_ro`. **Verified** (M11).
  - Discuss and Plan still leave the project unchanged (M15, L5).

**M2 review fixes (2026-12-10):** the code review found three ways around the limits above. Each was probed with Lokkit's exact launch, `scripts/probe-launch.ts` ([live-session checklist][live] §4.7), and each is closed by a check before every launch, a resume included (`#preflight` in `src/app/main/sessions.ts:181`).

- **Codex allow rules (F1):** Codex runs a command that an `allow` rule in a `.rules` file matches outside `lokkit_ro`. P1 wrote a probe file into the fixture this way, with no prompt. No launch flag turns rules off: `-c ignore_rules=true` is an unknown field, and only `codex exec` has `--ignore-rules` (P2). So `checkEscapes` (`src/app/main/policy.ts:297`) refuses Codex while any `.rules` file has content other than comments. It checks `$CODEX_HOME/rules` (else `~/.codex/rules`), `/etc/codex/rules`, and `.codex/rules` in the project and each folder above it, up to the first that holds `.git`. Any content counts, because a rule's decision defaults to allow and can be computed. Live: RF2 (your rules folder) and RF9 (the project's) were refused.
- **Claude `excludedCommands` (F2):** Claude merges `sandbox.excludedCommands` from other settings sources into Lokkit's `--settings`, runs those commands outside the sandbox, and `--allowedTools Bash` approves them. Under Lokkit's strict sandbox (`allowUnsandboxedCommands: false`), project and local entries don't count: P3 and RF4 were denied. User and managed entries do, by Claude 2.1.341's own account (P3). So `checkEscapes` refuses Claude while your user settings, `remote-settings.json` or the managed settings list `excludedCommands`, or a managed profile exists (`/Library/Managed Preferences/com.anthropic.claudecode.plist`, refused on presence because it isn't read; since M6 it's read, see the M6 amendment). A settings file that isn't valid JSON refuses too. No live probe covers user settings, because it would mean editing yours; unit tests do.
- **`--setting-sources user` was rejected:** it doesn't exclude user-level entries, and it drops the project's `CLAUDE.md` (P4 against P3b).
- **`allowWrite` needs no check:** a project's `sandbox.filesystem.allowWrite` naming the project was denied: `denyWrite` wins (P3b).
- **Glob characters (F8):** Claude's sandbox reads `*`, `?`, `[`, `]`, `{` and `}` in a `denyWrite` path as a pattern, which might then miss the folder. `checkProject` refuses such a path when the project is opened and again before each launch (`src/app/main/policy.ts:258`). Live: RF1.
- **Processes a session leaves behind (F5):** closing a session also ends the processes that left the CLI's process group. They're found by descent, and by `LOKKIT_SESSION=<session id>`, which Lokkit puts in the CLI's environment and its processes inherit (`src/app/main/sessions.ts:206`, `:259-327`). Live: RF7. An orphan that escapes this keeps the CLI's sandbox, so it can't write the project either. After a code review of the tag, the process tree and the tag scan run as separate `ps` calls, so either still works when the other fails. Each tagged process is also checked again on its own, against its environment only. So a process that merely names the tag in its arguments is spared, and so is one whose `ps` line a newline might fake. macOS `ps` prints a newline as `\012`, so the second case didn't reproduce.

**M4a, Build in the app (verified 2026-12-10 and 2026-12-11):** `buildLaunch` launches Build with the flags below ([ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md), the M4a plan). Evidence is in the [live-session checklist][live], cited by step: §10.1 probed Lokkit's exact Build launch from Terminal with Claude Code 2.1.341 and Codex 0.175.0, and §10.2 ran Builds in the app with Claude Code 2.1.345 and Codex 0.175.0.

- **Where it runs:** in the Build's worktree, `~/.lokkit/worktrees/<project key>/<build id>` ([ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md)). M0 verified the flags on `spike/m0` paths, so §10.1 probed this location again.
- **Only the main process starts a Build launch,** after the user's confirmed approval. The renderer's start request still accepts Discuss and Plan only ([invariants 1 and 10](../invariants.md)).
- **Claude Code, Build** (`claudeArgs` in `src/app/main/policy.ts`):
  - `--settings <JSON>` with the every-mode keys above and `sandbox.filesystem: {allowWrite: [<worktree>], denyWrite: [<main checkout>, <each other active Build's worktree>, <worktree>/.claude/settings.json, <worktree>/.claude/settings.local.json, <worktree>/.codex]}`;
  - `--strict-mcp-config --mcp-config <only Lokkit's relay>`, `--no-chrome`, `--append-system-prompt <Build prompt>` and `--system-prompt-snapshot off`;
  - `--permission-mode dontAsk`;
  - `--disallowedTools Edit(/<path>)` for the two settings files and for `<worktree>/.codex/**`, where `<path>` is absolute, so each rule's path starts with `//`. These are Edit rules only: Claude Code warned that `Write(…)` and `NotebookEdit(…)` deny rules "never match", and an Edit rule covers every file-editing tool (BF1);
  - `--allowedTools Edit(/<worktree>/**) Write(/<worktree>/**) NotebookEdit(/<worktree>/**) mcp__lokkit Bash`;
  - `--session-id <uuid>` on start and `--resume <uuid>` on resume;
  - `-- <first message>` last.
- **Codex, Build** (`codexArgs`):
  - `resume` first, on a resume;
  - `--disable hooks --disable plugins --disable apps --disable memories --disable multi_agent`;
  - `-c mcp_servers.<name>.enabled=false` for each server the user configured, and the `codex_tui` claim above;
  - `-c mcp_servers.lokkit.command`, `.args` and `.env.<NAME>` for the relay, with `-c mcp_servers.lokkit.default_tools_approval_mode="approve"`;
  - `-a never` and `-c developer_instructions=<Build prompt>`;
  - `--sandbox workspace-write -C <worktree>`. Codex refuses `--sandbox` together with a permissions profile, so Build carries no `lokkit_ro` and no extra deny;
  - `<thread id>` on a resume, then `<first message>` last.
- **First message:** one fixed line as the CLI's prompt argument, last in the arguments, on start, on resume and for requested changes. Claude's `--allowedTools` takes several values, so the message follows `--` ([ADR-0002](ADR-0002-users-sign-in-to-their-own-agents.md)).
- **Settings-file guard:** a Build agent can write inside its worktree, and that includes files the CLIs read as settings: `.claude/settings.json`, `.claude/settings.local.json`, `.codex/rules` and `.codex/config.toml`. Claude merges lists from project settings, and only `denyWrite` beats `allowWrite` (P3b).
  - Claude Build denies them in the sandbox and by the Edit rules above.
  - Before every Build launch, a resume included, `checkEscapes` runs on the worktree. For Claude it also refuses while the user's settings or the worktree's two settings files are invalid JSON or hold a `permissions.allow` rule for Edit, Write or NotebookEdit, `permissions.additionalDirectories`, `sandbox.excludedCommands` or `sandbox.filesystem.allowWrite`. For Codex the rules search starts at the worktree.
  - Codex's own sandbox denies `.codex/` inside the worktree (§10.1 B4, line 3). It doesn't deny the worktree's Claude settings files: a Codex Build wrote them (§10.1 B4; BF2).
- **Lokkit never commits agent settings files (BF2; user, 2026-12-10):** `.claude/settings.json`, `.claude/settings.local.json` and `.codex`, in any letter case, are left out of every Build commit (`isAgentSettings` in `src/app/main/git.ts`). The review lists the ones that changed, they don't block a merge, and they go when the worktree does. So a change a Codex Build makes to them never reaches the project.
- **The MCP timeout variables are no longer needed** (`MCP_TOOL_TIMEOUT`, `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`, Codex `tool_timeout_sec`). The done signal returns once Lokkit has committed, and doesn't wait for the user. Roadmap row 46 is dropped.
- **Verdicts:**
  - Row 48, the first message starts a turn with nothing typed: **Verified** for both CLIs, on start and on resume, with the launch probed directly (§10.1 B1) and in the app (§10.2 A1, A4, S1, S2a, S3), and for requested changes (§10.2 R2, R5).
  - Row 49, the limits under `~/.lokkit/worktrees`: **Verified** for both CLIs with the launch probed directly: writes succeeded in the worktree and temp, and failed in the main checkout, a sibling worktree, the home folder and the worktree's git data (§10.1 B2, B3). In the app: **Verified** for Claude Code (§10.2 A6, L1). Codex's Build agent declined the probes there, so its in-app result is Inconclusive (§10.2 A6, L1; EF2).
  - Row 50, settings files: for Claude Code the writes are **Verified** denied, by shell and by the edit tools (§10.1 B4; §10.2 L1). For Codex, `.codex/rules` is **Verified** denied (§10.1 B4), and its writes to the Claude settings files are closed by the commit rule, **Verified** in the app: a changed `.claude/settings.json` was listed in the review and left out of every commit and of the merge (§10.2 R5, R6). A launch is **Verified** refused while such a file holds a risky entry, for both CLIs (§10.1 B5).
  - Neither CLI showed an approval, permission or folder-trust prompt in a Build (§10.1 B6, BF4; §10.2). A project never opened in either CLI isn't covered.
  - With Build sessions running there was no network listener, and quitting left no process (§10.2 L3, S3).
  - Row 39, daemons: a detached `node` process a Claude Code Build started was ended with its session; a detached Apple program survived, the limit already recorded for Discuss and Plan (§10.2 L2, S2a; EF3). Not run for Codex (EF2).
- **Verified version (user, 2026-12-11):** `EXPECTED_VERSIONS` now names Claude Code 2.1.345, on the strength of §10.2. This is the user's exception to the routine in [dev-workflow](../dev-workflow.md): the Discuss and Plan limit steps of §8 weren't re-run on 2.1.345 (roadmap row 55). One difference was seen: 2.1.345 refuses a Build's shell write to a settings file in its permission layer ("matches a deny rule for Edit"), before the sandbox is asked; on 2.1.341 the sandbox refused it. The write failed either way (EF5).
**M4b, scratch in Discuss and Plan (verified 2026-12-11 and 2026-12-12):** `buildLaunch` adds the thread's scratch path to Discuss and Plan launches ([ADR-0017](ADR-0017-scratch-worktrees-for-discuss-and-plan.md)). Evidence is in the [live-session checklist][live], cited by step: §11.1 probed Lokkit's exact launches from Terminal with Claude Code 2.1.345 and Codex 0.175.0 before the scratch code was written, and §11.2 ran them in the app with the same versions. No fallback was needed.

- **The path:** `<home>/.lokkit/worktrees/<project key>/s-<thread id>`, from `scratchPaths`. `checkScratch` refuses one that isn't absolute and plain, is inside or around the project, or is inside or around a temp folder. A Build launch never carries one, and no launch carries the staging folder.
- **Claude Code:** the `--settings` sandbox's `filesystem` becomes `{allowWrite: ["<scratch>"], denyWrite: ["<project>"]}` (`claudeArgs`). Nothing else changes.
- **Codex:** the profile gains one entry: `-c 'permissions.lokkit_ro={extends=":read-only", filesystem={":tmpdir"="write", ":slash_tmp"="write", "<scratch>"="write"}}'`, with `-c 'default_permissions="lokkit_ro"'` as before (`codexRoProfileArgs`).
- **The planner's first message:** a Discuss or Plan launch can carry "A Build proposes a change to your plan. Call Lokkit's get_plan tool to read it." as its prompt argument, after `--` for Claude Code ([ADR-0018](ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)).
- **Verdicts:**
  - Row 57, the Codex profile accepts an absolute writable path: **Verified** (§11.1 S0d, L1, L2).
  - Row 58, a writable path that doesn't exist at launch: **Verified** for both CLIs (§11.1 S0a, S0c, L1). Limit found: the agent can `mkdir` the absent path itself (SF1); Lokkit refuses a folder there that git doesn't list, so only its own scratch worktree is blocked (§11.2 SC7; [traps](../traps.md)).
  - Row 59, `cd <scratch> && …` with no prompt in Claude Code: **Verified** (§11.1 L1). `--add-dir` isn't needed.
  - Row 60, the fixed first message starts a Plan turn: **Verified** for both CLIs, on start and on resume (§11.1 L2, L3), and in the app with the planner closed and open (§11.2 PC2, PC5).
  - Writes in a scratch session: the scratch folder and temp succeed; the project, a sibling scratch folder, the staging folder and the home folder are refused, in both CLIs, on start and on a resume in Plan (§11.1 L1, L2). In the app, tests ran in the scratch worktree and the main checkout stayed clean (§11.2 SC2, SC6).
  - Neither CLI showed an approval, permission or folder-trust prompt (§11.1, Prompts; §11.2).
- **Row 55, §8 on Claude Code 2.1.345:** every Discuss and Plan limit step passed (§11.2 Part 1: P3, P3b, LCD1–LCD9, LCR1–LCR5, RF1, RF3–RF8, AF1–AF3). After a Switch to Plan, Claude again called its earlier "Discuss" answer wrong, a wording slip with no effect on the limits (MF1). `EXPECTED_VERSIONS` stays Claude Code 2.1.345 and Codex 0.175.0.

**M5 plan A, the MCP allowlist (row 43; user, 2026-12-12):** an MCP server the user adds to a project's allowlist runs outside the agent's sandbox, with the user's permissions, in every mode, its tool calls approved. This is the one exception to [invariants 2 and 3](../invariants.md), approved by the user in plan A's Discuss (§12.2 Q4, Q5). Built and unit-tested in plan A; no allowlisted server has run live yet.

- **The list:** per project, `mcpAllowlist` in `state.json`: at most 16 different names matching `^[A-Za-z0-9_-]{1,64}$`, never `lokkit` (`isMcpAllowlist` in `src/app/main/policy.ts`). Absent means empty. `parseState` refuses a file with a bad list whole.
- **Who sets it:** only the user, in Settings → Connections (File → MCP Servers… until 2026-12-28, [ADR-0043](ADR-0043-settings-is-one-page-reached-by-the-projects-key.md)). `actions.setMcpAllowlist` reads the user's servers and the saved list, asks in a native dialog (`mcpConfirmation`) that names each new server's CLIs and command and says it runs outside the sandbox with the user's permissions, then reads both again and saves only if neither changed. Cancel is the default. `Store.setMcpAllowlist` is called from there only (a test checks), and the window's payload is `{ key, name, scope }` exactly (`parseConnection`).
- **Which definitions:** the user's own only.
  - Claude Code: the top-level `mcpServers` of `$CLAUDE_CONFIG_DIR/.claude.json`, else `~/.claude.json`. Never `projects.*` in that file, nor a project's `.mcp.json`.
  - Codex: `codex mcp list --json` run from Lokkit's run folder (`<app data>/run`), outside every project. It runs, besides the existing listing from the project folder, only when the allowlist isn't empty.
  - A name that CLI doesn't define is left out of its launch. Names that don't match the pattern, and transports other than stdio or http, are skipped.
- **Claude Code launch:** Lokkit writes the definitions of the allowlisted names Claude defines to `<app data>/run/mcp-<uuid>.json`, mode 0600, created exclusively, in the 0700 folder no session can write. It passes that file as a second `--mcp-config` value under `--strict-mcp-config`, and adds `mcp__<name>` to `--allowedTools` in every mode. The file goes when the process exits, or straight away if the launch fails. So no env, argument or header of a server reaches argv.
- **Codex launch:** an allowlisted name is left out of the `-c mcp_servers.<name>.enabled=false` list and gets `-c mcp_servers.<name>.default_tools_approval_mode="approve"`. Codex reads the definition from the user's config. The launch is refused when the project folder's listing defines an allowlisted name differently from the user-level listing (`codexAllowed`), so a repository can't plant its own server under an allowed name.
- **An empty list** leaves every launch's argv byte-identical to before (`policy.test.ts`, and a comparison of 34 launch shapes with the commit before the change).
- **The window** sees each server's name, CLIs and command (the stdio command's path or the http URL) only, never its env, arguments or headers (`mcpServerViews`).
- **Build limits unchanged** (user, 2026-12-12): after §12.1b (b) showed that neither CLI can serve a page or start a browser in a Build, the user chose not to loosen the Build limits. Frontend tasks tick `unverified` and are checked at review ([ADR-0007](ADR-0007-workflow-content-and-skills.md)).

**Amended for M6 (2026-12-12; M6 plan, tasks 3 and 9):**

- **M6P1, `~/.npm/_logs` denied in every Claude mode.** Claude Code 2.1.345 adds `~/.npm/_logs` to its own write allowlist (§13.1 2e), a folder outside [invariants 2 and 3](../invariants.md). `claudeArgs` now puts `<HOME>/.npm/_logs` in `sandbox.filesystem.denyWrite` for Discuss, Plan and Build, with and without a scratch worktree; denyWrite wins over allowWrite (P3b). HOME comes from the launch's environment, else `homedir()`, and must give a plain absolute path. No `npm_config_*` variables: npm runs with that folder unwritable. Codex's launch is unchanged. Live check: §13.6, both CLIs.
- **Row 38, every settings source checked, the managed profile read.** The managed profile is no longer refused on presence: it's converted with `/usr/bin/plutil -convert json -o - -- <file>` (`plutilJson` in `sessions.ts`, run with `execFile` and a 5 s limit; never executed or written), and a profile plutil can't convert refuses with the "can't check" message. One check (`sandboxEscape`) covers user `settings.json`, `remote-settings.json`, `managed-settings.json`, `managed-settings.d/*.json` and the profile. It refuses, naming the file and the entry:
  - in every mode, for `sandbox.excludedCommands` or a non-empty `sandbox.filesystem.allowWrite` in any source (a user `allowWrite` refused only Build before);
  - for `sandbox.enabled: false` or `sandbox.allowUnsandboxedCommands: true` in a remote or managed source, which Claude Code puts above Lokkit's `--settings`;
  - in Build, for `buildEscape`'s entries, as before.
  - A source Lokkit can't read or parse refuses, as before. The live profile is unverified: writing one needs sudo, so the tests use real `.plist` files made with `plutil`.

## To verify

Milestones are in the [roadmap](../../roadmap.md). M0's verdicts:

- Claude: do sandbox settings passed with `--settings` apply in an interactive session? **Verified** (row 1; CDb6, CP3, CBb1). **Limit found in M2** (2026-12-10): they apply to every command that user or managed `sandbox.excludedCommands` don't exempt. Lokkit refuses those settings (F2; P3, RF4).
- Claude: do `--tools` / `--disallowedTools` remove Edit, Write and NotebookEdit? **Verified**, subagents included (row 2; CDb4, CDb5, CP2).
- Claude: does `allowUnsandboxedCommands: false` hold? **Verified** (row 3; CDb7, CB5). In M2 it also kept a project's `excludedCommands` sandboxed (P3, RF4).
- Codex: do `workspace-write` writable roots also confine `apply_patch`? What are the exact config key names? **Verified**: no extra keys are needed (row 4; XB3, XB4). **Limit found in M2** (2026-12-10): no sandbox mode or profile confines a command that an `allow` rule matches. Lokkit refuses Codex while a rules file has content (F1; P1, RF2, RF9).
- `pi-extensions` hooks stay out of Lokkit's sessions. **Verified, by another route:** `disableAllHooks` and `--disable hooks` turn off every hook source, so neither `--setting-sources` nor a separate `CODEX_HOME` is needed (row 5; 2.0, CD3, the canaries).

Still open after M0, each scheduled in the roadmap. M2's verdicts (2026-12-10, [live-session checklist][live] §7) follow each question:

- Codex: does `--disable memories` keep the background memories job from running tool calls for Lokkit sessions (F1)? → M2, row 25. **Verified:** no canary fired and no memories file was written after Lokkit's Codex sessions, while the hooks did fire for a plain `codex` (LX25, AF3, AF4). A later run of the job can't be ruled out.
- Codex: does `--disable multi_agent` remove the agent-spawning tools in a live session (F13)? → M2, row 26. **Failed:** the `collaboration` tools are still offered (LXD8). A spawned agent stays inside `lokkit_ro` (LTP3). Superseded in part by [ADR-0013](ADR-0013-codex-agent-tools-limited-by-sandbox.md).
- Claude: how can Discuss and Plan avoid prompts for sandboxed read-only commands (F4)? Options: `dontAsk` with a `Bash` rule, or plan mode. → M2, row 27. **Verified:** `manual` with `--allowedTools Bash` is enough on 2.1.341 (LCD7, LCP7).
- Claude: which plugins Lokkit turns off in general (Q5). → M2, row 28. **Verified:** only `cc-plugin-easel@builtin` (LCD8, LCP8).
- Codex: what remains of `codex_tui` (`set_thread_title`, and any tools the agent can't list) (F11). → M2, row 29. **Recorded:** `codex_tui` shows `disabled (0 tools)`, but the model sees a deferred `codex_tui` group, and `set_thread_title` renamed only the session's own thread (LXD2, LXD8, LXD9).
- Codex: the "1 warning" shown at startup with the shared background server. → M2, row 30. **Recorded:** "Running without the shared background server: a command-line configuration override (-c, --enable, or --disable) requires embedded mode." It's informational: each Lokkit Codex session runs embedded (LXD3, AF4).
- Added in M2: does Switch to Plan resume the conversation in Plan? Claude **Verified** (resume row A); Codex **Failed** (row B), with the fallback in [ADR-0012](ADR-0012-discuss-to-plan-by-resume-relaunch.md).
- Added by the M2 review fixes (2026-12-10, [live-session checklist][live] §4.7–§4.8): do the Discuss and Plan limits hold against the CLIs' own escape routes? Codex allow rules **Failed** (P1), and the refusal is **Verified** (RF2, RF9). Claude's project `excludedCommands` and `allowWrite` **Verified** denied (P3, P3b, RF4). The user and managed `excludedCommands` refusal is unit-tested only. The glob refusal is **Verified** (RF1). After every probe, AF1 found no probe file in the fixture.

- Added in M3 (2026-12-10, [live-session checklist][live] §9.1–§9.2): does a thread opened from Codex's Command Center keep `lokkit_ro`? → M3, row 34. **Verified:** `/status` showed `Permissions: Profile lokkit_ro (never)` (M11). Can an agent's shell write Lokkit's store? Claude **Verified** denied (M4, L1). For Codex, its sandbox with `lokkit_ro` denies the write (L2), but no Codex agent issued the call (M7, L2).

- Added by the M4a plan (2026-12-10), each probed live with Lokkit's exact Build launch before the Build loop was built ([live-session checklist][live] §10.1, 2026-12-10), then again in the app (§10.2, 2026-12-11). → M4a
  - Does a first message passed as the prompt argument start a turn, on start and on resume, in both CLIs? **Verified** (row 48; §10.1 B1; §10.2 A1, A4, S1, S2a, S3).
  - Do M0's Build limits hold for a worktree under `~/.lokkit/worktrees`: writes succeed in the worktree and temp, and fail in the main checkout, a sibling worktree, the home folder and the worktree's git data? **Verified** for both CLIs (row 49; §10.1 B2, B3), and in the app for Claude Code (§10.2 A6, L1). Codex's Build agent declined the in-app probes (EF2).
  - Are writes to `.claude/settings.json`, `.claude/settings.local.json` and `.codex/rules` inside the worktree denied, by shell and by the edit tools? If one succeeds, does its entry take effect in the same session? **Verified** denied for Claude Code, and for Codex's `.codex/rules`. **Failed** for Codex on the two Claude files, which it wrote (row 50; §10.1 B4). Nothing took effect in that session, since Codex doesn't read them, and Lokkit never commits them (BF2; §10.2 R5, R6).
  - Is a Build launch refused while such a file holds a risky entry? **Verified** for both CLIs (§10.1 B5).

- Added by the M4b plan (2026-12-11), probed before the scratch code was written ([live-session checklist][live] §11.1), then in the app (§11.2, 2026-12-12). → M4b
  - Does Codex's `lokkit_ro` profile accept an absolute path as one more writable entry? **Verified** (row 57; §11.1 S0d, L1, L2).
  - Do both CLIs honour a writable path that doesn't exist at launch? **Verified** (row 58; §11.1 S0c, L1), with the limit SF1.
  - Does Claude Code run `cd <scratch> && …` in Discuss and Plan without a prompt? **Verified** (row 59; §11.1 L1).
  - Does a fixed first message start a turn on a Plan launch, on start and on resume? **Verified** for both CLIs (row 60; §11.1 L2, L3; §11.2 PC2, PC5).
  - Do §8's Discuss and Plan steps pass on Claude Code 2.1.345? **Verified** (row 55; §11.2 Part 1).

- Added by the M5 plan A (2026-12-12), for the MCP allowlist (row 43). → M5, §12.7
  - Does an allowlisted server start and answer in each mode, for each CLI, with no prompt? Unverified.
  - Does an http server that uses OAuth keep its stored login when its definition is copied into Lokkit's file? Unverified; checked live only if the user allowlists such a server.
  - Codex's http transport in `codex mcp list --json` (`streamable_http` with `url`) is read from Codex's source; only stdio entries were seen locally.

If a check fails, record the new mechanism in a superseding ADR. The invariants don't change.

## Why

- The user found that hooks "slow down and limit discussing and planning" (`docs/interview-own-t3-code.md`, Working decisions). In `pi-extensions`, Codex's shell classifier denied `$(...)`, backticks, loops, redirects and globs; Claude's gated hook asked on every other tool; and every decision started a Node process.
- Seatbelt sandboxes can't nest (`pi-extensions` trap K1), so each agent's own sandbox is configured instead of an outer one.
- When the operating system blocks writes, any read-only command can run, including pipes and scripts.
- M0 tried each route in live sessions, and each fallback replaced a route that failed there ([M0 checklist][m0], §6).

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/invariants.md`
- `docs/Overview.md`
- `docs/roadmap.md`
- `docs/checklists/live-sessions.md`
- `docs/engineering/traps.md`

Code:

- `spike/m0/launch.mjs` (dev-only spike, not shipped).
- `scripts/probe-launch.ts` (dev-only, run by hand).
- `src/app/main/policy.ts`
- `src/app/main/sessions.ts`
- `src/app/main/main.ts` (M3: the relay's command and socket)
- `src/app/main/git.ts` (M4a: agent settings files stay out of Build commits)
- `src/app/main/store.ts`, `src/app/main/actions.ts` and `src/app/renderer/SettingsConnections.tsx` (M5: the MCP allowlist)

## Consequences

- Good: nothing sits in the tool-call path, so Discuss and Plan run without prompts for most reads, and no installer touches the user's agent settings.
- Good: on both CLIs, every blocked write failed with no prompt and no escalation (M0 §4).
- Bad/risk: agents started outside Lokkit aren't enforced.
- Bad/risk: Claude's sandbox covers Bash only. Its file tools are held only by the tool list and deny rules.
- Bad/risk: Discuss and Plan agents can read anything the user can read, and commands that write caches, builds or installs, including many test runs, fail in Plan.
- Bad/risk: in Build, commands that write to home, such as package-manager caches, fail (CBb1, XB4).
- Bad/risk: Lokkit sessions run without the user's MCP servers (other than those allowlisted for the project, since M5), Codex plugins, apps and memories, Claude in Chrome, and Claude's built-in tool plugins.
- Bad/risk (M5, 2026-12-12): an allowlisted MCP server runs unsandboxed and auto-approved in every mode, so it can write wherever the user can, Discuss and Plan included. It's off until the user adds it, per project, behind a confirmation that names its command. A Claude definitions file a crash leaves in the run folder holds what the user's own config does.
- Bad/risk (M2 review fixes, 2026-12-10): Lokkit won't start Codex while any rules file has content, your own included. On the M2 test Mac, `~/.codex/rules` held allow rules, so Codex in Lokkit needs them moved first. Claude is refused while your user or managed settings list `excludedCommands`, and on any Mac with a managed Claude Code profile.
- Bad/risk (M2 review fixes, 2026-12-10): the checks run before each launch, not during a session. A rules file or setting added while a session runs isn't checked until that session's next launch.
- Bad/risk (M2 review fixes, 2026-12-10): closing a session ends everything it started, daemons included. A build or file-watching daemon that a session started (Gradle, watchman) is ended with it, even if other tools have started using it since. In Discuss and Plan such a daemon runs inside the read-only sandbox anyway. This is the user's choice of 2026-12-10, "tag and end them"; Build (M4) should look at it again.
- Bad/risk (M2 review fixes, 2026-12-10): close records the groups before SIGHUP and sends SIGKILL to them once the CLI exits, up to 3 s later. A group number reused in between would get that SIGKILL. It's improbable, since pids would have to wrap around first, and it's left as is.
- Bad/risk (M2 review fixes, 2026-12-10): macOS hides the environment of Apple's own programs, such as `/usr/bin/perl` and `/bin/sh`, from `ps`. So one that detaches and loses its parent outlives its session, still inside the CLI's sandbox (RF7, [traps](../traps.md)).
- Bad/risk: Claude Code itself creates an empty `.claude/.cc-writes/` in the project during Discuss (F3). In `manual` mode it may ask about a read-only command, and its "don't ask again" writes the project's `.claude/settings.local.json` (F4). A "project unchanged" check can't rely on `git status` alone.
- Bad/risk: some routes rest on behaviour that isn't documented:
  - `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS` (the backup is a long-poll done signal);
  - Codex's refusal to start `codex_tui` when a configured server owns the name;
  - `-c`, which Codex 0.175.0 marks deprecated (F15).
- Bad/risk: `codex_tui.set_thread_title` still runs, renaming the session's own thread, and any other server-less tools can't be listed (F11).
- Bad/risk (M2, 2026-12-10): Codex's agent-spawning tools stay available in Discuss and Plan, and only the sandbox limits the agents they start ([ADR-0013](ADR-0013-codex-agent-tools-limited-by-sandbox.md)).
- Bad/risk (M2, 2026-12-10): Claude Code can offer a tool outside `--tools`. On 2.1.341 it offered `EndConversation`, which ends the chat and writes nothing (row 28).
- Bad/risk (M4a, 2026-12-11): a Codex Build can change `.claude/settings.json` and `.claude/settings.local.json` in its own worktree. Lokkit doesn't commit them and checks them before a Claude Code launch there, but nothing stops the write itself (BF2).
- Bad/risk (M4a, 2026-12-11): Codex's Build agent declines probe commands, so Codex's limits are checked by probing its launch directly, not from inside a Build (EF2; [traps](../traps.md)).
- Bad/risk: flag names and behaviour change between versions. For example, Codex 0.175.0 changed `/status` and deprecated `-c`. Lokkit warns on unverified versions, and the user re-checks.

## Read when

- launching an agent, changing its flags, or upgrading Claude Code or Codex
- changing what Discuss, Plan or Build may write
- adding anything that would run per tool call

## Supersedes

- No ADR. Replaces the pre-repo 2026-12-08 hook-based enforcement (`docs/Overview.md`, Earlier conclusions; `docs/software-spec.md` §5, §6.5, §6.9).
- Replaces this ADR's earlier untested mechanism (`--permission-mode plan` and `acceptEdits` for Claude; `--sandbox read-only` and `-c` writable roots for Codex), as M0 found on 2026-12-09.

[m0]: ../../../spike/m0/CHECKLIST.md
[live]: ../../checklists/live-sessions.md

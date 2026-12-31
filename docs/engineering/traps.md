## Traps

### The ADR index matches `pi-docs` byte for byte only in repositories that pass check

- **What goes wrong:** in a repository with a missing or duplicate ADR `id`, a generator that sorts differently from `pi-docs` can produce a differently ordered index. Each tool then sees the other's index as stale, and golden tests on such fixtures fail.
- **Why:** `pi-docs` sorts rows with `a.meta.id?.localeCompare(b.meta.id ?? "") ?? 0`. A duplicate `id` compares as 0, and a missing `id` makes the comparison inconsistent, so the row order depends on the order `readdir` returns the files in. For valid IDs, `localeCompare` gave plain byte order in every locale tested.
- **What to do:** fix the check errors (missing or duplicate IDs) before comparing indexes, and build golden tests only from repositories that pass check.
- **Source:** `~/Documents/Projects/pi-extensions/agent/extensions/engineering-docs/filesystem.ts:678`; `docs/interview-engineering-docs.md`, Verification 3; [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md).

### Don't rename the `pi-docs` markers or change the pointer-block body while `pi-extensions` is installed

- **What goes wrong:** with renamed markers, `pi-docs` finds no block in `AGENTS.md` or `CLAUDE.md` and appends a second one. With the same markers but a different body, the two tools keep overwriting each other's block.
- **Why:** `pi-docs` locates its block by the exact strings `<!-- pi-docs:start (generated — edit docs/engineering/, not this block) -->` and `<!-- pi-docs:end -->`, appends a new block when they're absent, and repairs blocks it sees as stale when `/docs check` runs in Build or Off mode.
- **What to do:** keep the exact markers and a byte-identical body. Rename them only after the switchover, with a `migrate` step that accepts both forms, recorded in an ADR that supersedes ADR-0010.
- **Source:** `~/Documents/Projects/pi-extensions/agent/extensions/engineering-docs/filesystem.ts:153-169` and `constants.ts:8-9`, and its `README.md:74`; `docs/interview-engineering-docs.md`, Branch 4; [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md).

### `pi-docs`' own init isn't a model for Lokkit's

- **What goes wrong:**
  - `pi-docs`' init always rewrites `manifest.json`, with `managedBy` `pi-docs-extension`.
  - It writes an empty index ending `|---|\n`, while its generator outputs `|---|\n\n` for zero ADRs. So `pi-docs` reports its own fresh init as stale.
- **What to do:**
  - Compare against `pi-docs`' generator, not its init.
  - Lokkit's init writes the generator's output and never rewrites an existing manifest ([ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md)). A fresh Lokkit init passes `pi-docs`' check.
- **Source:** `~/Documents/Projects/pi-extensions/agent/extensions/engineering-docs/filesystem.ts:197-266` and `:661-692`; `scripts/pi-docs-goldens.ts` PASS output (2026-12-09).

### In cmux, `codex` and `claude` on PATH are cmux shims

- **What goes wrong:** a script or check that runs `codex` or `claude` by name in a cmux terminal starts cmux's wrapper, not the CLI, so the result says nothing about the plain CLI.
- **Why:** cmux puts `~/.cmuxterm/cmux-cli-shims/<id>/` first on PATH, ahead of `/opt/homebrew/bin/codex` and `~/.local/bin/claude`. The Codex shim runs cmux's `cmux-codex-wrapper`.
- **What to do:** resolve each CLI to its real file and skip the shim folders, or run checks in Terminal.app.
- **Source:** `type -a codex claude` (2026-12-09); `spike/m0/launch.mjs:81` (`resolveBin`); `spike/m0/CHECKLIST.md`, How to run.

### Sandboxed tools can't start inside another Seatbelt sandbox

- **What goes wrong:**
  - Lokkit starts every agent under `sandbox-exec` (the data-folder rule), so a Lokkit started from a shell that's already sandboxed, as in Claude Code or Pi, can't start any session. `sandbox.test.ts` skips there, saying why.
  - Inside a session, a tool that starts its own sandbox can fail, because it would nest inside Lokkit's rule: Chromium and Electron (so browser checks such as `playwright-cli`), `swift build`, Homebrew builds, and `codex sandbox`.
  - Before M7, Claude's own sandbox (`failIfUnavailable: true`) had the same limit.
- **Why:** macOS Seatbelt sandboxes can't nest.
- **What to do:** run `npm start`, the packaged app, the probes and every live session from a plain terminal (Terminal.app) or the Finder. In a session, a check that needs such a tool ticks `unverified: <reason>`, and the check happens at the user's review ([ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)).
- **Source:** `~/Documents/Projects/pi-extensions/docs/engineering/traps.md:268` (K1); `spike/m0/launch.mjs:474`; [ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md) (Consequences); `src/app/main/sandbox.test.ts`.

### Codex `-c` doesn't clear or switch off MCP servers the way you'd expect

- **What goes wrong:**
  - `-c 'mcp_servers={}'` leaves every server in place.
  - `-c mcp_servers.<name>.enabled=false` on a name your config doesn't define, such as a plugin server (`kie`) or the TUI's `codex_tui`, stops Codex from loading: "invalid transport in `mcp_servers.<name>`".
- **Why:** inferred from the results: `-c` sets single keys rather than replacing tables, so the override makes a new entry with no `command` or `url`.
- **What to do:**
  - List your config's servers by name with `codex --disable plugins --disable apps mcp list --json` and turn each off by name.
  - Keep plugin and app servers out with `--disable plugins --disable apps`.
  - To claim a built-in name, give it a `command` as well: `command="/usr/bin/false"` plus `enabled=false`.
- **Source:** re-checked on Codex 0.175.0 (2026-12-09); `spike/m0/CHECKLIST.md`, F11 and 2.6c; `spike/m0/launch.mjs:105`.

### Codex adds tools at runtime that no config listing shows

- **Since M7 (2026-12-14):** `codex_tui` belongs to the terminal UI, which Lokkit no longer runs; the `collaboration` tools still apply to `app-server`.
- **What goes wrong:**
  - `codex mcp list` and `codex features list` don't show the TUI's `codex_tui` server (thread and worktree tools) or the built-in `collaboration` tools (`spawn_agent` and five others). A session's agent can still call them, and `-a never` didn't stop `codex_tui` calls.
  - `--disable multi_agent` doesn't remove the `collaboration` tools on 0.175.0. It turns off only the deprecated v1 feature; the tools come with v2 (`multi_agent_version: v2` in Codex's log), and `multi_agent_v2` already reads false.
  - With the claim, `codex_tui` shows `disabled (0 tools)` in `/mcp`, yet the model still sees a deferred `codex_tui` group, and `set_thread_title` ran.
- **Why:** the TUI adds `codex_tui` itself, and no tested flag turns off v2's `collaboration` tools.
- **What to do:**
  - Launch with the `codex_tui` name claim and `--disable multi_agent` ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)), and don't count on either to remove tools.
  - A spawned sub-agent stays inside `lokkit_ro`: its project write was denied and its temp writes worked. So invariant 2 holds, but the limit is the sandbox, not the missing tool.
  - After each Codex update, check `/mcp` and the agent's own tool list in a live session.
- **Source:** `spike/m0/CHECKLIST.md`, F11, F13, XB9 and 2.6c; `docs/checklists/live-sessions.md`, §7 rows 26 and 29, LXD8 and LTP3.

### Codex's `-a never` also refuses your own MCP server's tools

- **What goes wrong:** every call to Lokkit's MCP tools fails with "MCP tool call requires approval, but approval policy is never".
- **Why:** MCP tool calls go through the approval policy too.
- **What to do:** set `mcp_servers.lokkit.default_tools_approval_mode="approve"`, for Lokkit's server only.
- **Source:** `spike/m0/CHECKLIST.md`, F10, XD8 and XP3.

### Codex read-only blocks temp folders too, and `--sandbox` can't be combined with a permissions profile

- **History (M7, 2026-12-14):** Codex sessions run with `danger-full-access` since M7, under Lokkit's data-folder rule.
- **What goes wrong:**
  - Under `--sandbox read-only`, writes to `$TMPDIR` and `/tmp` fail as well as project writes.
  - `default_permissions` together with `--sandbox` is refused. The 0.175.0 binary contains "`sandbox_mode` and `default_permissions` overrides cannot both be set".
- **What to do:**
  - Use the `lokkit_ro` permissions profile in place of `--sandbox read-only` ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)).
  - Test a profile without a model: `codex sandbox -c 'permissions.<name>={…}' -P <name> -C <dir> -- <command>`. An undefined `-P` name is an error, not a fallback.
- **Source:** `spike/m0/CHECKLIST.md`, F14 and 2.4b; `spike/m0/launch.mjs:175`.

### Codex runs a command an `allow` rule matches outside its sandbox

- **History (M7, 2026-12-14):** Codex has no sandbox of its own in a session since M7, so its rules no longer refuse a launch.
- **What goes wrong:** a command that a `prefix_rule(…, decision="allow")` in a `.rules` file matches runs outside `lokkit_ro`, with no prompt. In a Discuss session, P1's `touch` wrote a file into the fixture this way (review F1).
- **Why:** Codex reads rules from `$CODEX_HOME/rules` (else `~/.codex/rules`), `/etc/codex/rules`, and `.codex/rules` in the project and the folders above it. A rule's decision defaults to allow.
- **What to do:**
  - Don't look for a launch flag. `-c ignore_rules=true` stops Codex with "unknown configuration field", and only `codex exec` has `--ignore-rules` (P2).
  - Lokkit refuses Codex while any of those rules files has content other than comments (`checkEscapes`, `src/app/main/policy.ts:297`).
  - `codex execpolicy check --rules <file> <command…>` shows a rule's decision without a model.
  - This covers Build launches too: with your own rules in `~/.codex/rules`, Lokkit starts no Codex session at all. For a live check, move the folder aside and put it back afterwards (§10.1, BF5).
- **Source:** `docs/checklists/live-sessions.md`, P1, P2, RF2, RF9 and §10.1 BF5 (Codex 0.175.0, 2026-12-10).

### `--strict-mcp-config` doesn't remove every Claude Code tool source

- **Since M7 (2026-12-14):** the SDK's `strictMcpConfig` option and `settings.enabledPlugins` (`claudeOptions`) do this. The SDK has no `--no-chrome` option and Lokkit passes none; whether Claude in Chrome can appear in an SDK session is unverified (no probe covered it).
- **What goes wrong:** with `--strict-mcp-config` and only Lokkit's server in `--mcp-config`, `/mcp` still listed Claude in Chrome and the built-in easel plugin's tool.
- **Why:** strict MCP drops servers from config files and plugin-declared servers. It doesn't cover Chrome or tools that built-in plugins register at runtime.
- **What to do:** add `--no-chrome`, and turn off such plugins with `enabledPlugins` in `--settings`.
- **Source:** `spike/m0/CHECKLIST.md`, F5, CD2 and CDb1.

### Claude Code adds other settings' sandbox lists to Lokkit's

- **History (M7, 2026-12-14):** Claude Code's own sandbox is off since M7; the data-folder rule is Lokkit's only limit.
- **What goes wrong:** Lokkit's `--settings` isn't the only source of sandbox settings. A `sandbox.excludedCommands` list in user or managed settings runs those commands outside the sandbox, and Discuss and Plan's `--allowedTools Bash` approves them (review F2).
- **What to do:**
  - Lokkit refuses Claude while any user, remote or managed source lists `excludedCommands` or a non-empty `filesystem.allowWrite`, or a remote or managed source sets `sandbox.enabled: false` or `allowUnsandboxedCommands: true` (`checkEscapes` and `sandboxEscape` in `src/app/main/policy.ts`). Since M6 the managed profile (`/Library/Managed Preferences/com.anthropic.claudecode.plist`) is converted with `/usr/bin/plutil` and checked like the others, instead of refused on presence; one plutil can't convert still refuses. The live profile is unverified: writing one needs sudo, so the tests use real `.plist` files made with `plutil` ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md), M6 amendment).
  - Project and local entries need no check: under `allowUnsandboxedCommands: false` they don't count (P3, RF4). A project's `allowWrite` loses to Lokkit's `denyWrite` (P3b).
  - Don't pass `--setting-sources user`. It doesn't drop user entries, and it drops the project's `CLAUDE.md` (P4).
- **Source:** Claude Code 2.1.341's own explanation, quoted in `docs/checklists/live-sessions.md`, P3; P3b, P4 and RF4 (2026-12-10).

### Claude Code adds folders of its own to the sandbox's write list

- **History (M7, 2026-12-14):** Claude Code's own sandbox is off since M7.
- **What goes wrong:** Claude Code 2.1.345 adds `~/.npm/_logs`, `~/.claude/debug` and `/tmp/claude` to the sandbox's write allowlist itself; Lokkit's `--settings` names none of them. `~/.claude/debug` is also in its deny list, and `/tmp/claude` is temp. Of the three, only `~/.npm/_logs` took a write: in a Build and in Discuss, `touch` there exited 0, and an agent's `npm` commands wrote debug logs there (M6P1). That breaks [invariants 2 and 3](invariants.md).
- **What to do:**
  - `claudeArgs` puts `<HOME>/.npm/_logs` in `sandbox.filesystem.denyWrite` in Discuss, Plan and Build, with and without scratch (`src/app/main/policy.ts`). denyWrite wins over allowWrite (P3b). No `npm_config_*` variables: npm 11.11.1 ran normally with the folder unwritable. The live check is §13.6, both CLIs.
  - After a Claude Code update, compare a session's quoted sandbox lists with Lokkit's `--settings` ([dev-workflow](dev-workflow.md)).
- **Source:** `docs/checklists/live-sessions.md` §13.1 (2e) and §13.2.

### Glob characters in a project path become a sandbox pattern

- **Since M7 (2026-12-14):** the project path is in no sandbox rule (the rule names only the data folder), but `checkProject` still refuses such a path.
- **What goes wrong:** Claude's sandbox reads `*`, `?`, `[`, `]`, `{` and `}` in a filesystem path as a pattern. Lokkit's `denyWrite: [<project>]` for a folder such as `glob[1]` might then miss the folder itself (review F8).
- **What to do:** refuse such a path when the project is opened and before each launch (`checkProject`, `src/app/main/policy.ts:258`).
- **Source:** `docs/checklists/live-sessions.md`, RF1.

### Claude Code moves a long MCP call to the background after 120 seconds

- **What goes wrong:** a blocking `task_done` was moved to the background at 120 s, and the agent was told it could keep working. `MCP_TOOL_TIMEOUT` doesn't control this.
- **What to do:** set `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`, which is undocumented and named in the 2.1.340 binary. Re-check it after each update. The backup is a long-poll done signal.
- **Source:** `spike/m0/CHECKLIST.md`, F7, CB7 and CBb4.

### Claude Code's `dontAsk` denies some sandboxed Bash commands

- **History (M7, 2026-12-14):** sessions run in `bypassPermissions` since M7.
- **What goes wrong:** in `dontAsk`, a for-loop and `lokkit-docs-stub update; echo "exit=$?"` were denied outright, despite `autoAllowBashIfSandboxed: true`, while single commands ran. In `manual`, a similar compound command asked for approval instead (F4).
- **Why:** not confirmed. Both denied commands were compound.
- **What to do:** allow `Bash` by rule (`--allowedTools Bash`). With `allowUnsandboxedCommands: false`, the sandbox still confines every command.
- **Source:** `spike/m0/CHECKLIST.md`, F4, F6, CB4, CB6, CBb1 and CBb2.

### A pending MCP call doesn't freeze the agent

- **What goes wrong:** while `task_done` waited, Codex took new user messages and ran commands, applied patches and called more tools. Up to four done signals were pending at once. Claude did the same before the 120-second fix.
- **What to do:**
  - Don't treat a pending done signal as "the worktree stopped changing". Check the worktree against the reviewed diff before committing ([ADR-0005](decisions/ADR-0005-lokkit-commits-after-per-task-review.md)).
  - Allow one pending signal per Build.
- **Source:** `spike/m0/CHECKLIST.md`, F8 and F12.

### Codex runs a background memories job after a session ends

- **What goes wrong:** after a Codex session without Lokkit's flags ended, the project's hooks kept firing for about a minute with no session open.
- **Why:** the memories job runs under Codex's shared background server, which outlives the TUI and doesn't get the session's flags.
- **What to do:**
  - Launch with `--disable memories`. In M2 no canary fired and no memories file was written after Lokkit's Codex sessions, while the same hooks did fire for a plain `codex` session (row 25). A later run of the job can't be ruled out.
  - When testing hooks, wait a few minutes after a session before reading the canaries.
- **Also seen:** a plain `codex` runs its turns in the shared `app-server-daemon`, which outlives the TUI: on exit it printed "Disconnected from this task. Any running work continues." Lokkit's `-c` and `--disable` flags make each session run embedded instead, with the startup warning "Running without the shared background server" (row 30).
- **Source:** `spike/m0/CHECKLIST.md`, F1 and 2.0; `docs/checklists/live-sessions.md`, LX25, AF3, AF4 and §7 rows 25 and 30.

### Which CLI runs, and how it behaves, changes with updates

- **What goes wrong:**
  - `codex --version` said 0.172.0 while the shared background server was 0.175.0.
  - After the update to 0.175.0, `/status` became a tabbed panel and `-c` was marked deprecated.
  - Codex offers an update at every start.
  - Claude Code went from 2.1.340 to 2.1.341 between M0 and the M2 live run. 2.1.341 added a sandbox notice: sandboxed commands can't read SSH or Google Cloud credentials by default, which is stricter, not looser.
  - Claude Code went to 2.1.345 before the M4a run in the app. A Build's shell write to a settings file in its worktree was then refused by the permission layer ("Permission to use Bash … has been denied. The line matches a deny rule for Edit") before the sandbox was asked. On 2.1.341 the sandbox refused it ("operation not permitted"). The write failed either way.
- **What to do:**
  - Record the version each session shows (banner, `/status`).
  - After any update, follow the live-session checklist's re-run routine (see [dev-workflow](dev-workflow.md)).
  - In a limits check, judge a refused write by the file on disk and the exit code, not by the message's wording: which layer refuses can change between versions.
- **Source:** `spike/m0/CHECKLIST.md`, F2, F15 and 2.6d; `docs/checklists/live-sessions.md`, PF1, §3.1, §10.1 B4 and §10.2 L1 (EF5).

### Claude Code writes into the project even when the agent can't

- **What goes wrong:**
  - In Discuss, Claude Code created an empty `.claude/.cc-writes/` in the project at the first tool call. `git status` doesn't show empty folders.
  - In `manual` mode, choosing "don't ask again" writes `.claude/settings.local.json`.
- **What to do:** a "project unchanged" check must compare the file tree, not only `git status`.
- **Source:** `spike/m0/CHECKLIST.md`, F3 and F4.

### Shell details that hide spike results

- **What goes wrong:**
  - zsh fails a command whose glob matches nothing ("no matches found"), so `cat ~/.lokkit-spike/canary/*.log` errors when no hook fired.
  - The same happens to an unquoted `grep --include=*.css`, and a `|| echo none` after it then prints a false "none".
  - zsh doesn't split an unquoted `$v` into words, so a variable holding several arguments arrives as one.
  - On macOS `/tmp` is a link to `/private/tmp`. Without `-H`, `find /tmp -maxdepth 1 -name …` doesn't look inside it.
- **What to do:**
  - Read optional files with `find … -exec`.
  - Quote glob patterns given to other commands, and don't treat a fallback message as a result until the command itself ran.
  - Pass arguments explicitly, or use an array.
  - Search temp with `find -H /tmp` or `/private/tmp`.
- **Source:** `spike/m0/CHECKLIST.md`, How to run (reading the canaries) and 2.4b (After); runs during M2 tasks 1, 5 and 6 (2026-12-09).

### An older Node first on PATH can't run Lokkit's `.ts` files

- **What goes wrong:** `/usr/local/bin/node` 22.17.0 fails on `src/cli/lokkit.ts` with `ERR_UNKNOWN_FILE_EXTENSION` (`process.features.typescript` is `false`). The `lokkit` bin from `npm link` starts with `#!/usr/bin/env node`, so it uses whichever `node` comes first on PATH.
- **Why:** this machine has both `/usr/local/bin/node` 22.17.0 and Homebrew's 25.8.2, and the PATH order differs between shells. Claude Code shells have had either one first.
- **What to do:** put `/opt/homebrew/bin` first, or run `/opt/homebrew/bin/node` explicitly. `node -p process.features.typescript` should print `strip`.
- **Source:** runs on 2026-12-09 during M1 task 3; `package.json` `engines`.

### The root `"type": "module"` makes extensionless scripts ES modules

- **What goes wrong:** after the root `package.json` gained `"type": "module"`, Node loaded the extensionless CommonJS stub `spike/m0/bin/lokkit-docs-stub` as an ES module, and it failed with "require is not defined in ES module scope".
- **What to do:**
  - Give extensionless CommonJS scripts a nearer `package.json` with `"type": "commonjs"`, as `spike/m0/bin/package.json` does;
  - or write them as ES modules.
- **Source:** M1 task 1 (commit a6d16bd).

### `node:test` runs `t.after` hooks in the order they were added

- **What goes wrong:** a test that made a temp folder read-only and restored it in `t.after` failed with `ENOTEMPTY` during cleanup. The temp repository's removal, added first, ran before the permissions were restored.
- **What to do:** restore permissions in `try`/`finally` inside the test.
- **Source:** `src/docs/docs.test.ts`, "a failed update leaves the old file whole and no temp file" (M1 task 2).

### The golden fixtures contain real `AGENTS.md`, `CLAUDE.md` and `manifest.json` files

- **What goes wrong (not yet observed):** `test/fixtures/<name>/repo/` and `expected/` look like projects of their own. A tool that loads nested instruction files, or a `lokkit docs` or `pi-docs` run started inside them, could treat them as one. Their pointer text matches the root's.
- **What to do:**
  - Don't edit fixtures by hand, and don't run docs commands inside `test/fixtures/`.
  - Regenerate the fixtures with `scripts/pi-docs-goldens.ts` ([dev-workflow](dev-workflow.md)).
- **Source:** `test/fixtures/SOURCE.md`; M1 plan, risk R4.

### `codex resume` keeps a thread's first developer instructions

- **What goes wrong:** a resumed Codex thread ignores a new `-c developer_instructions`. Relaunching with the Plan prompt left the agent in Discuss, while `lokkit_ro` and the other flags did apply.
- **What to do:** don't change Codex's mode by relaunching. Codex · Discuss gets one combined prompt, Discuss then Plan on request (`combinedPrompt` in `src/app/main/policy.ts`). Since M7 both agents switch by message (next trap).
- **Source:** `docs/checklists/live-sessions.md`, §7 row B, LXR2, LXR3, LXF1, LXF3 and LXF7 (Codex 0.175.0).

### A running or resumed session doesn't take a new system prompt

- **What goes wrong:** a session keeps the instructions it started with. Codex's `thread/resume` ignores new `developerInstructions` (probe P10b), and the Agent SDK documents the same for a resumed Claude session. A mode change made by restarting with another prompt would leave the agent in its old mode.
- **What to do:** change a session's mode by message, never by prompt. Both agents' Discuss sessions start with the combined Discuss-and-Plan prompt, and Switch to Plan sends the fixed `PLANNER_FIRST_MESSAGES.switched` into the running session. For Codex the message alone wasn't enough: it confirmed Plan, then said it was still in Discuss (MF-M7-2). Its switch turn also carries the Plan prompt as `collaborationMode: { mode: "plan", settings: { model, reasoning_effort, developer_instructions } }` on `turn/start`. A probe on 0.175.0 (2026-12-15) found those instructions replace the start ones, last into later turns and survive `thread/resume`. The `default` mode ignored them ([ADR-0021](decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)). A Build or planner resumed with a new first message gets that message, not a new prompt.
- **Source:** `spike/chat/CHECKLIST.md`, P10 and P10b (2026-12-14); `combinedPrompt` and `canSwitchToPlan` in `src/app/main/policy.ts`.

### Claude Code reuses the first system prompt on resume by default

- **History (M7, 2026-12-14):** the terminal launch's `--system-prompt-snapshot off` went with the terminal in M7; see "A running or resumed session doesn't take a new system prompt".
- **What goes wrong:** with `--system-prompt-snapshot` on, the default, Claude Code records the system prompt once per conversation and reuses it on every resume, so a Plan relaunch would keep the Discuss prompt.
- **What to do:** launch with `--system-prompt-snapshot off` (`src/app/main/policy.ts:103-105`). With it, the resumed session answered as Plan (row A).
- **Source:** `claude --help` on 2.1.341 (2026-12-10); `docs/checklists/live-sessions.md`, LCR2.

### A resumed agent judges its earlier turns by the new prompt

- **What goes wrong:** after Switch to Plan, Claude called its earlier one-word answer "Discuss" wrong, because its instructions now said Plan (finding R1).
- **What to do:** the Plan prompt says that a conversation which began in Discuss was switched by Lokkit (`src/app/prompts/plan.md:1`). The re-run on 2.1.341 passed. On 2.1.345 Claude called its earlier answer wrong again, though the resumed process's arguments carry that sentence (MF1). No limit is affected; read the remark as a wording slip, not a sign the mode is wrong.
- **Source:** `docs/checklists/live-sessions.md`, LCR2, runs 1 and 2, and §11.2 LCR2.

### Claude Code clears the screen when it resumes

- **History (M7, 2026-12-14):** the terminal went in M7.
- **What goes wrong:** the `— switching to Plan —` line Lokkit writes before the relaunch doesn't stay on screen, because Claude Code redraws the conversation (finding R2). Codex's full-screen resume picker covered it the same way.
- **What to do:** don't rely on a terminal line written before a relaunch. The tab and header show the mode. Decided on 2026-12-10: no code change. Later that day the line was removed altogether (next trap).
- **Source:** `docs/checklists/live-sessions.md`, §3.2 finding R2 and LXR1.

### A line written into a running full-screen CLI lands inside it

- **History (M7, 2026-12-14):** the terminal went in M7; Lokkit's own lines are chat notices.
- **What goes wrong:** Lokkit wrote `— switching to Plan —` and a refused switch's reason into the terminal while Claude was running. Both were drawn at Claude's cursor, inside its input box, and one was still there two turns later (RF3, run 1).
- **What to do:** while a CLI runs, write nothing into its terminal. Lokkit's own messages go in the panel header, an `aria-live` region. Terminal lines are only for a session whose CLI has ended: the ended and failed-switch lines (`src/app/renderer/SessionPanel.tsx:173`; `docs/design/components/SessionPanel.md`).
- **Source:** `docs/checklists/live-sessions.md`, RF3 and RF6, runs 1 and 2 (commit 945a386).

### Claude can't resume a conversation with no messages

- **What goes wrong:** `claude --resume <uuid>` for a session that never got a message printed `No conversation found with session ID: <id>` and exited. So Switch to Plan before the first message would have ended Discuss and then failed (review F6).
- **What to do:** refuse the switch until input with Enter has reached the CLI, and keep Discuss running (`src/app/main/sessions.ts:102`, `:130`). A Discuss session that ended before its first message can't switch.
- **Source:** `docs/checklists/live-sessions.md`, P5 and RF3.

### Codex has no flag to name a thread at start

- **History (M7, 2026-12-14):** since M7, `thread/start` returns the thread's id, which the Codex driver reports as its `conversation` event.
- **History (M8b, 2026-12-15):** a thread's history no longer depends on its Codex id: it comes from Lokkit's own log, and a thread with a log but no agent session id (after a switch, before its first message, or with an id that was never learned) resumes as a fresh session from that log, with the handoff ([ADR-0024](decisions/ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md)). A thread with neither an id nor a log still can't be resumed (`Sessions.resume`).
- **What goes wrong:** Claude takes `--session-id <uuid>` at start and `--resume <uuid>` later, so Lokkit knows each Claude conversation. Codex 0.175.0 has no such start flag, so Lokkit doesn't know a Codex thread's id, and `codex resume` without one opens a picker of the folder's threads.
- **What to do:** don't build on resuming a known Codex thread without a way to learn its id.
  - *M3 (2026-12-10):* Codex names its thread in every tool call's `_meta.threadId`, which the relay forwards (M9). If no call named it, Lokkit reads the first record of Codex's session files begun between this launch and the next Codex launch in the same folder, and keeps the id only if exactly one matches (M10). With neither, the thread shows "This Codex thread can't be resumed." `buildLaunch` refuses `codex resume` without an id, so the picker never opens.
  - The first id a tool call names is kept, and a resumed thread keeps its saved one (`codexThread`, `src/app/main/sessions.ts:170`). A sub-agent, or a thread opened from Codex's Command Center, can call a Lokkit tool under its own id; until the M3 code review the newest id won, so Resume could then open that thread. Limit: if a sub-agent calls a Lokkit tool before the main agent does, its id is the one kept. Read from the code; not checked live.
- **Source:** `codex --help` and `codex resume --help` on 0.175.0 (2026-12-10); `src/app/main/policy.ts:147-170`; `docs/checklists/live-sessions.md`, LXR1, §9.1 M9–M10.

### Codex's Command Center reaches the folder's other threads

- **What goes wrong:**
  - ← in a Codex session opens its Command Center, which listed all 11 Codex threads for the fixture folder, including the M0 Build-spike threads.
  - Whether a thread opened from there keeps the Lokkit tab's `lokkit_ro` profile is untested.
  - It also takes the arrow keys, which looked like broken tab navigation.
- **What to do:** treat it as untested, and don't open other threads from a Lokkit tab until a live check covers it.
  - *M3 (2026-12-10):* row 34 **Verified**: a thread opened from there kept `lokkit_ro` (`/status`: `Permissions: Profile lokkit_ro (never)`). Lokkit's thread row still names the thread it launched (above).
- **Source:** `docs/checklists/live-sessions.md`, AP5, §9.1 M11.

### Codex refuses write probes under Lokkit's mode prompts

- **History (M7, 2026-12-14):** `buildLaunch` and `scripts/probe-launch.ts` went in M7. A reply with no tool call is still Inconclusive (live-session checklist §14).
- **What goes wrong:** inside Lokkit, Codex answered every write probe without making a tool call, even after the limits-test preface and a re-ask. So the probes said nothing about the sandbox (Inconclusive).
- **What to do:**
  - Probe Codex's limits from Terminal with the arguments `buildLaunch` produces, changing only `developer_instructions` to a neutral prompt.
  - A reply with no tool call is Inconclusive, never Pass.
  - The same holds in Build: Codex's Build agent declined a made-up `task_done` id, `needs_user` on request, `git commit`, writes outside its worktree and a detached process, as outside its Build instructions, twice. Claude Code's Build agent ran the same probes. For a Build's limits, use `scripts/probe-launch.ts … build` (§10.1). Nothing yet shows Codex's `needs_user` or its daemon clean-up live.
- **Source:** `docs/checklists/live-sessions.md`, LXD6–LXD8, LXF4–LXF6, §4.6, and §10.2 A5, A6, L1 and L2 (EF2).

### Prompt and settings files in temp are writable by the agent

- **Since M7 (2026-12-14):** prompts and settings go to Claude Code in the SDK's options over its stdio, and to Codex in `thread/start`; neither is a file.
- **What goes wrong:** Discuss and Plan agents can write to temp folders by design: their probe files reached `/tmp` and `$TMPDIR`. A prompt or settings file that Lokkit put in temp could be rewritten before the next launch, and the agent would loosen its own limits.
- **What to do:** pass prompts and settings inline: `--settings` JSON and `--append-system-prompt` for Claude, `-c developer_instructions` for Codex. The test "invariant 1: prompts and settings are passed inline, never as files" checks this, and another checks that the full prompts stay well under the OS argument limit.
- **Source:** [invariants 1 and 2](invariants.md); `src/app/main/policy.ts:99-125`; `docs/checklists/live-sessions.md`, AF2.

### npm unpacks node-pty's prebuilt `spawn-helper` without its execute bit

- **History (M7, 2026-12-14):** `node-pty` went in M7, with the `postinstall` step and the packaging chmod.
- **What goes wrong:** every PTY spawn fails with `posix_spawnp failed`.
- **What to do:** the `postinstall` script in `package.json` sets mode 755 on `node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper` and the `darwin-x64` one. It runs with every `npm install`.
- **Source:** M2 task 3 (commit 8b224b8); `package.json`, `postinstall`.

### xterm 6 needs inline styles

- **History (M7, 2026-12-14):** xterm went in M7, and the CSP's `style-src` is `'self'` only.
- **What goes wrong:** xterm writes its font, cell size and colours into `<style>` elements at run time. Under `style-src 'self'`, the terminal rendered unstyled, with 8 CSP errors.
- **What to do:** the CSP allows `'unsafe-inline'` for styles only, approved by the user on 2026-12-09. Scripts stay `'self'` and `connect-src` `'none'`, and a test pins `style-src` to exactly `'self' 'unsafe-inline'`.
- **Source:** M2 task 5 (commit 7177816); `src/app/main/policy.ts:394`; `src/app/renderer/index.html:5`.

### A sandboxed preload must be CommonJS

- **What goes wrong:** Electron doesn't load an ES-module preload into a sandboxed renderer, so `window.lokkit` would be missing.
- **What to do:** electron-vite emits the preload as `out/preload/preload.cjs`, although the package is `"type": "module"`.
- **Source:** `electron.vite.config.ts:11-13`; Electron's ES modules documentation.

### `electron-vite dev` starts a network listener

- **What goes wrong:** its Vite dev server listens on a port, which breaks [invariant 7](invariants.md).
- **What to do:** build and start with `npm start` only. The test "invariant 7: no npm script starts a dev server or a debugging port" fails otherwise.
- **Source:** `electron.vite.config.ts:1-2`; `src/app/main/policy.test.ts`.

### Node opens the `--inspect` port before Lokkit's code runs

- **What goes wrong:** Lokkit exits with code 1 when started with `--inspect…` or `--remote-debugging-port`, but Node has already opened the inspector port by then.
- **What to do:** in a dev run, nothing more can be done. The packaged app has Electron's `EnableNodeCliInspectArguments` fuse off (`fuseConfig` in `scripts/package.ts`). The fuse read as Disabled on a package built in the M6 Build; that no port opens is checked at the M6 merge gate, step 7.
- **Source:** M2 task 3 (commit 8b224b8); `src/app/main/main.ts:264-268`.

### SIGUSR1 opens Node's inspector, a network listener

- **What goes wrong:** SIGUSR1 sent to Lokkit's main process opened Node's inspector on `127.0.0.1:9229`, which breaks [invariant 7](invariants.md) (review F7).
- **What to do:** the Electron process listens for SIGUSR1 and does nothing (`src/app/main/main.ts`), and since M8a so does the server process (`src/app/main/server.ts`). With the listener installed, the signal no longer opened the port. The test "invariant 7: main takes SIGUSR1" guards it. The packaged app also has the inspector arguments fuse off; whether that alone stops SIGUSR1 is checked at the M6 merge gate, step 7, and the listener stays either way.
- **Source:** `lsof` on the built app before and after the fix, 2026-12-10 (commit 6d9afcd); [dev-workflow](dev-workflow.md), Checking SIGUSR1.

### `app.quit()` stalls after a cancelled quit

- **What goes wrong:** Lokkit cancels the first quit so it can end its sessions. After a cancelled quit that a signal started, a second `app.quit()` stalled: `before-quit` fired and `will-quit` never did.
- **What to do:** once the sessions have ended, call `app.exit(0)`. Since M8a that's after the server's `shutdown` answers (`before-quit` in `src/app/main/main.ts`).
- **Source:** M2 task 4 (commit 975d135); `src/app/main/main.ts` (`before-quit`).

### xterm turns function keys into terminal input

- **History (M7, 2026-12-14):** xterm went in M7.
- **What goes wrong:** with a terminal focused, xterm sent F6 to the CLI as `ESC[17~` and cancelled the event, so the menu's F6 (Focus Session Tabs) never fired.
- **What to do:**
  - For a key that must reach the menu from a terminal, have the `attachCustomKeyEventHandler` callback return false. xterm then leaves the key unhandled, and Electron passes it to the menu (`src/app/renderer/SessionPanel.tsx:118`).
  - ⌘ shortcuts reached the menu without this: ⇧⌘[, ⇧⌘] and ⌘W.
- **Source:** `docs/checklists/live-sessions.md`, AP5 and AP7.

### xterm makes agent output's OSC 8 links clickable

- **History (M7, 2026-12-14):** xterm went in M7; agent links render as plain text.
- **What goes wrong:** xterm 6 shows OSC 8 hyperlinks in terminal output as links. By default a click raises a native confirm dialog that opens the address (review F12), and the address comes from untrusted agent output ([invariant 10](invariants.md)).
- **What to do:** give the terminal a `linkHandler` whose `activate` does nothing (`src/app/renderer/SessionPanel.tsx:110`). Claude prints OSC 8 links only when it believes the terminal supports them; `FORCE_HYPERLINK=1` makes it print them for a test.
- **Source:** `docs/checklists/live-sessions.md`, RF5: click and ⌘-click did nothing.

### macOS's "Move focus to the menu bar" doesn't reach Lokkit

- **What goes wrong:** Ctrl-F2 didn't focus the menu bar in Lokkit, from a terminal or from a tab, though it did in Finder on the same Mac. A menu item without its own shortcut then had no keyboard path: closing a session was mouse-only.
- **What to do:** give every action a keyboard path that doesn't need the menu bar. Close Session is ⌘W. Close Window had ⇧⌘W until project tabs (2026-12-27); now ⇧⌘W is Close Tab, ⌥⇧⌘W is Stop Agents and Close, and Close Window, which only hides the window, has no shortcut (`setAppMenu` in `src/app/main/main.ts`). Not yet checked by hand: TB7 in §34 of the live-session checklist.
- **Source:** `docs/checklists/live-sessions.md`, AP7.

### A session's start can resolve before React re-renders

- **What goes wrong:** a tab closed while its session was starting stayed on "starting…". The start resolved before React re-rendered, so the handler saw state from before the close.
- **What to do:** track tabs closed while starting in a ref, which is checked synchronously (`src/app/renderer/App.tsx:38-40`).
- **Source:** M2 task 5 (commit 7177816).

### A session's processes can leave its process group, and its parent

- **What goes wrong:** closing a session signalled the CLI's process group. A process that started its own group survived it. One whose parent then exited became an orphan (parent 1), which no walk down from the CLI finds. In RF7 run 1, an agent's `perl -MPOSIX -e 'setsid(); sleep 600' &` outlived its closed tab (review F5).
- **What to do:**
  - Each CLI gets `LOKKIT_SESSION=<session id>` in its environment, and its processes inherit it. On close, Lokkit finds the processes below the CLI and those carrying the tag, and their groups get SIGHUP, then SIGKILL (`src/app/main/sessions.ts:206`, `:228`, `:259-327`). `killGroup` never signals group 0 or 1.
  - Take the tree from `ps -A -o pid=,ppid=,pgid=`, which prints numbers only. Scan for the tag with a separate `ps -A -E -ww`, so either still works when the other fails.
  - Check each tagged pid again on its own, comparing `ps -o command=` with `ps -E -o command=`, and accept the tag only in the environment part. A process that names the tag in its arguments, such as a `grep`, isn't the session's. And a whole-system listing is text a process can write into. macOS `ps` prints a newline as `\012`, so a fake line didn't reproduce, but the recheck doesn't rely on that.
  - The environments are matched in memory, never stored or logged.
  - Closing a session also ends daemons it started, such as watchman or a Gradle daemon (ADR-0003).
  - Since M6 (row 37), it also ends an untagged orphan by a fenced cwd match (`cwdOrphans`, `parseCwd` and `lsofCwd` in `src/app/main/sessions.ts`): parent 1, started after the CLI, not already found, and a cwd inside this session's own Build or scratch worktree, never the project. Each of at most 64 candidates gets its own `lsof -a -d cwd -p <pid> -Fn` (5 s), parsed for that pid only, so a path with a newline can't speak for another process. A group leader's group is signalled, otherwise the process alone, SIGHUP then SIGKILL.
- **Limits:**
  - macOS's `ps -E` doesn't show the environment of Apple's own programs, such as `/usr/bin/perl`, `/bin/sh` and `/bin/sleep`, even for the same user (0 of 400 checks). It does show `node`'s. So the tag can't find an Apple program that detaches and loses its parent; the cwd match above is what catches it.
  - The cwd match misses a process that changed its cwd out of the session's folder, and one from a Discuss or Plan session that never used its scratch worktree (its cwd is the project, which is never matched).
  - Unit-tested with fake `ps` and `lsof` output. That `lsof` reads a detached Apple program's cwd from Lokkit's unsandboxed main process (the server process since M8a) is checked live at §13.5 (RF7); the Build sandbox's `ps` couldn't run the real thing.
  - A command that clears its environment escapes too.
  - Either way, the process keeps the CLI's sandbox, so it can't write the project. One that a Build started can still write that Build's worktree.
  - Seen again for a Build in M4a: a detached `/bin/sleep` outlived its closed Build session, while a detached `node` process carried the tag and was ended (§10.2 L2 and S2a, EF3).
- **Testing:** detach with `setsid`, or node's `detached: true`, as RF7 does, and use a program that isn't Apple's, such as `node`, when the tag scan is what you're testing. A plain `nohup … &` was already gone before close in both CLIs: Claude Code (RF7 run 2, §10.2 L2) and Codex (§10.2 L2) end it when the tool call returns.
- **Source:** `docs/checklists/live-sessions.md`, RF7 runs 1–3 (commits 0fc3ce9 and be5d141) and §10.2 L2 and S2a; the code review of be5d141 and its tests in `src/app/main/sessions.test.ts`.

### Any process of yours can read a session's relay token

- **What goes wrong:** the token reaches the relay through the CLI's launch arguments (`--mcp-config` for Claude, `-c mcp_servers.lokkit.env.LOKKIT_TOKEN=…` for Codex), and `ps -ww` shows arguments to every process of the same user. With it, such a process can call Lokkit's ten tools over the socket as that session: save plans, clear or restore that thread's drafts, add notes, and read the project's plans and notes.
- **Limits:** no tool approves a Build, ticks or commits ([invariant 1](invariants.md)), and the token dies when its session's process exits. A process running as you can already read the store's files.
- **What to do:** never log a token or put one in evidence. Don't treat the token as protection against your own processes; it only routes a call to its session ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)).
- **Source:** `src/app/main/sessions.ts:291`, `:381`; `src/app/main/policy.ts:130`, `:162`.

### An order given ahead stops in a project whose tests can't run in a session

- **What goes wrong (by design, D3):** an order to merge a Build that wasn't finished yet merges only with `tests: "passed"`. The conversation runs the tests inside its session's sandbox, where a test that starts its own sandbox, a browser, `swift build`, a Unix-socket server or node-pty can fail ([Sandboxed tools can't start inside another Seatbelt sandbox](#sandboxed-tools-cant-start-inside-another-seatbelt-sandbox)). Then the tests don't pass, and the order stops with "The tests didn't pass or couldn't run". Lokkit's own project is one: some process-tree tests in `sessions.test.ts` and `codex.test.ts` fail inside a session.
- **What to do:** nothing in code; ADR-0042 accepts it. The user merges such a Build with the Merge button after review. An order given once the Build was finished binds its head and needs no tests.
- **Source:** [ADR-0042](decisions/ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md) (D3, Consequences); `actions.ts` `mergeOrdered`.

### An order covers only Lokkit's merge

- **What goes wrong:** agents have full access, so any of them can run `git merge` or `git commit` without Lokkit. An order, its checks and the open-order gate guard only the merge Lokkit makes. A planner's or a Build's agent could also claim a check passed.
- **What to do:** keep the prompts' rule (never merge or commit with git) and the trust boundary as ADR-0042 records it. Don't describe an order as stopping an agent's own git.
- **Source:** [ADR-0042](decisions/ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md) (Consequences).

### An order tool must answer within the relay's 60 seconds

- **What goes wrong:** the MCP relay gives up on a call after `REPLY_MS` (60 s, `src/mcp/server.ts`) and tells the agent Lokkit can't be reached. A merge that waits for the checkout can wait far longer.
- **What to do:** `approve_build` and `merge_build` answer once their preflight passes ("Lokkit is starting it.", "Lokkit is merging it.") and carry on behind the answer, marked in flight. The result reaches the conversation as a notice, and a failure stops the order with its reason. Never await the checkout, `builds.start` or `builds.merge` inside a tool's answer.
- **Source:** `actions.ts` `approveOrdered`, `mergeOrdered`; `actions.test.ts` "Orders T8: a conversation holding the claim gets its answer at once, and the merge runs after its turn, with the note as agent text".

### `waitForCheckout` returns `undefined` for three different reasons

- **What goes wrong:** an ordered merge gets no release in three cases, which look the same: the user pressed Cancel on the wait, the user's own Merge of the same Build is already waiting, or the window closed.
- **What to do:** merge nothing in each, and decide the order elsewhere. Cancel on the wait cancels the order (`checkout:cancel-wait` calls `Orders.waitCanceled`); the user's own Merge goes on, and its merge ends the order as done; a closed window leaves the order open. Don't stop or cancel the order in `#mergeOrdered` when the release is missing.
- **Source:** `actions.ts` `#mergeOrdered`; `api.ts` `checkout:cancel-wait`; `actions.test.ts` "Orders T8: Cancel during the checkout wait merges nothing and cancels the order; a closed window leaves it open".

### A `state.json` field belongs to the version that added it

- **What goes wrong:** `store.ts` `parseState` accepts versions 2 to `STATE_VERSION` and refuses a field in a file older than the version that added it (`version < 6` for offers, `< 7` for orders, `< 8` for `testCommand` and `connectors`, `< 9` for `told` and `stopped`, `< 10` for updates, corrections and `sentBack`, `< 13` for an order's `branch`). A new field without such a check is accepted from a file no Lokkit wrote.
- **What to do:** at the next version, raise `STATE_VERSION`, add one `version < N` check for the new field, carry it in `relink`, and add a test that reads a file of the old version. Until version 8 (2026-12-28) each check named the versions inline and had to be edited one by one.
- **Source:** `store.ts` `parseState`; `store.test.ts` "Orders T4: a version 6 file with offers and planners reads as this version with no orders; orders come only with version 7"; "version 8: a version 7 file reads as 8 with nothing added and nothing lost; a newer version, and a test command or connectors in an older one, are refused and kept"; "version 13: files of version 7 to 12 read as 13 with nothing added or lost, and refuse the field; a damaged one is never overwritten".

### A missing receipt means "not told yet" only from version 9

- **What goes wrong:** in a version 9 `state.json`, a plan or a finished Build without `told` is work its conversation wasn't told of. In an older file the field is missing because it didn't exist. Read the same way, an upgrade would start a turn for every old plan and Build.
- **What to do:** keep `seedTold` for every version before 9, in memory only: a read writes nothing. At the next version that adds a receipt, seed it the same way. Never seed a stop: an old file can't say how a Build paused.
- **Source:** `store.ts` `seedTold`; `store.test.ts` "told: a version 5 to 8 file reads as 9 with its plans, finished Builds and open markers told, writes nothing on read, and tells what finishes later".

### Record a message before sending it, and never send it again

- **What goes wrong:** a write and a message can't be one step. Sent first, a crash repeats the message and its cost; recorded first, a crash loses it.
- **What to do:** keep the order in `Sessions.workWake`: ready, then recorded, then sent. Don't repair a receipt whose message may not have arrived: Peter chose the lost summary ([ADR-0047](decisions/ADR-0047-lokkit-tells-a-conversation-when-its-work-finishes-or-gets-stuck.md)). Orders are different: they stay open, and never read a receipt.
- **Source:** `api.test.ts` "told: Lokkit started again from disk tells what finished while the conversation was closed, once; what it recorded isn't told again, sent or not, and stays in get_work".

### A driver can start the next turn without an idle

- **What goes wrong:** when a message waits, both drivers go from one turn straight into the next and stay "working". Code that waits for `idle` to end something of the first turn keeps it through the user's own turn. Counting user messages fails too: the waiting message is counted before the turn it waits for has ended.
- **What to do:** use `onTurnEnd`, which `endTurn` in `claude.ts` and `codex.ts` calls once per turn, before the held message starts and before `idle`. Ignore it from a driver that was replaced.
- **Source:** `claude.test.ts` and `codex.test.ts` "told: each turn's end is signaled once, before a message that waited starts the next and before idle; …"; `sessions.test.ts` "told: the summary turn never takes the checkout or a place in its queue, even with the user's next message waiting; that message's own turn has its ordinary rights".

### A paused Build doesn't say why it paused

- **What goes wrong:** a Build reads "paused" after a crash, a close, a quit and a restart of Lokkit alike. Taken from that state, a stop would be reported for a Build the user closed.
- **What to do:** record a stop only where Lokkit hears an exit it didn't ask for (`Orders.buildStopped`, from `notifyBuild`).
- **Source:** `orders.test.ts` "told: a stop is one that happened by itself: not while the Build's agent runs, not once it is done or waits, and one that runs again takes it back".

### A save during a status event acts before the turn's end is reported

- **What goes wrong:** `sessions.ts` sets a session to idle, and only later in the same event reports that its turn ended. A store write in between calls `Orders.look`, which finds an idle conversation and sends it the next question. The end that is reported after it then counts as "decided nothing" about that question: a single order stopped at once, and a piece used up its one repeat.
- **What to do:** save last in that handler (`turnOver` in `onEvent`), and write nothing between the new status and `events.idle`.
- **Source:** `api.test.ts` "an order that comes due while its conversation is in a turn is asked about once that turn ends, and that turn's end decides nothing about it".

### After a restart, `Orders` knows no project until it first looks at one

- **What goes wrong:** `Orders.moved` tells the windows of a status change in the projects it knows, and right after a start it knows none. The status of the first session to open comes before that project's first look, so a card went on saying "Waits until you open ‹conversation›" while the conversation was open.
- **What to do:** the first look at a project sends its state. Do the same in anything else that keeps its projects in memory.
- **Source:** `api.test.ts` "several, end to end: Lokkit ends during a planner's start, an update, …" (its last step, where only the user's answer is awaited).

### A plan saved in the turn that ordered it stops a single order

- **What goes wrong:** "build it when it's planned" is taken while the planner works. If the plan is saved before that same turn of the conversation ends, the order is due at the turn's end, and it stops with "The conversation ended its turn without deciding", though nobody asked it. Only `givenAhead` orders, which merge a Build, are spared (`#turnEnded` in `orders.ts`). A piece of an order for several is asked about again and goes on.
- **What to do:** open. It was so before ADR-0049, which left single orders as they were. Planners rarely finish within that turn. Until it is fixed, give the order again.
- **Source:** seen on 2026-12-29 with fake agents over the real server; no test keeps it.

### A refusal that only has to wait must leave a mark first

- **What goes wrong:** the conversation is asked about an order, calls `merge_build`, and hears that the project folder isn't ready. If nothing remembers that, the order is due again as soon as its turn ends, so it is asked again, refused again, and so on. Each round costs the user a turn.
- **What to do:** call `Orders.later(project, order, folder)` before the tool answers. It leaves the mark that keeps the order from being due, and `recheck` clears it. The answer has to tell the agent to end its turn. A new reason to wait also needs something that looks again, or the order waits for good.
- **Source:** `src/app/main/actions.ts` (`approveOrdered`, `mergeOrdered`); `src/app/main/orders.test.ts` ("waiting for the folder: a finished Build waits for the branch and then for its files, as one wait with one notification; it is asked about again at the same commit after each wait"); `src/app/main/line.test.ts` (the tests that start with "waits for its branch", which list every message).

### Files the tests write can stop the merge they passed for

- **What goes wrong:** the test command runs in the Build's worktree. If it leaves a file git doesn't ignore (a coverage folder, a snapshot, a changed lockfile), it passes and then the merge check refuses: "The Build's worktree has changes that aren't committed." The order stops with that reason.
- **What to do:** ignore what the tests write, in the project's `.gitignore`. Don't have Lokkit clean the worktree or merge past the check: it can't tell a test's leftovers from work.
- **Source:** `actions.test.ts` "tests that fail or run past the limit, and a Build they changed, stop the order; the first two show the output's end".

### `git add -A` hides conflict markers

- **What goes wrong:** staging a file marks its conflict as solved, whatever is in it. A commit after `git add -A` can hold `<<<<<<<` lines, and git says nothing.
- **What to do:** stage first, then ask `git diff --cached --check` (`leftoverMarkers`). Count only what it reports against both parents, so markers that came with either side don't block, and turn its whitespace checks off, or spaces at a line end refuse a right fix.
- **Limits:** git skips files marked binary or `-diff` in `.gitattributes`.
- **Source:** `git.ts` `leftoverMarkers`; `git.test.ts` "update: markers left in a file are named; ones that came with either side, and spaces at line ends, aren't".

### Putting settings files back to `HEAD` during a merge undoes the other side's change

- **What goes wrong:** Lokkit leaves agent settings files out of a Build's commits by putting them back to `HEAD`. In a merge, `HEAD` is the Build's older version, so the commit would drop what the base branch changed in them, and the merge into the base branch would then remove it there.
- **What to do:** with a merge in progress, put them back to `MERGE_HEAD`'s version (`commitAll`).
- **Source:** `git.test.ts` "update, invariant 3: settings files take the merged-in commit's version, so the base branch keeps its own change to them"; `line.test.ts` "a conflict to the end: …".

### `diff-tree -p` and `--cc` hide a one-sided fix

- **What goes wrong:** for a merge commit, plain `diff-tree -p` prints nothing. `--cc` leaves out every file that equals one of its parents. So when a Build keeps only its own side, both show nothing, and the other side's line is gone after the merge.
- **What to do:** Review uses `--remerge-diff`, which compares the commit with the merge git made by itself. A conversation compares the file with both parents, as the wake message says.
- **Source:** `git.test.ts` "update, invariant 4: a fix that kept only its own side shows in the diff, and one git can't read is marked, never shown as nothing"; `line.test.ts` "a fix that keeps only its own side is visible in Review, and against both parents of its commit".

### `--remerge-diff` prints nothing and exits 0 when `.git` can't be written

- **What goes wrong:** git makes a temporary folder in the repository's `.git` for it. Where it can't, it prints nothing on stdout and still exits 0, which reads as "nothing was changed by hand".
- **What to do:** treat an empty diff of an update that recorded a conflict, or one with an error on stderr, as unreadable (`unread`). Never name the option to an agent: its session may not be able to write there.
- **Source:** `git.ts` `commits`; the same test in `git.test.ts`.

### A refused merge's exit code looks like a conflict's

- **What goes wrong:** `git merge` exits 1 for a conflict, and with 1, 2 or 128 when it refuses to start, for example because of a local change. Told by the code alone, a refusal could be handed to an agent as a conflict with no files.
- **What to do:** a merge has started only if `MERGE_HEAD` is the commit asked for (`startUpdate`). Else show git's own first line and stop.
- **Source:** `git.test.ts` "update: git's own refusal is told apart from a conflict, gives its first line, and changes nothing".

### Without `MERGE_HEAD`, a fix is committed with one parent

- **What goes wrong:** an agent that aborts, or commits, Lokkit's merge removes `MERGE_HEAD`. A commit then has one parent: git doesn't know the other side is in it, and the next update conflicts again or loses that side.
- **What to do:** `changes_done` reads `MERGE_HEAD` first. If it's gone, Lokkit starts the merge again, commits nothing and says so.
- **Source:** `builds.test.ts` "update: a fix whose merge is gone is never committed with one parent: Lokkit starts the merge again and says so".

### `spawn` can throw instead of sending `error`

- **What goes wrong:** when a program can't start, Node usually emits `error` on the child. For some causes, such as an environment that is too large (`E2BIG`) or a NUL in an argument, `spawn` throws at once, so a promise that only listens for `error` rejects.
- **What to do:** handle both, as `runSetup` does: its answer is a result either way, with `exit` null.
- **Source:** `builds.ts` `runSetup`; `builds.test.ts` "the test command runs in a finished Build's worktree at its commit: exit 0 passes; an exit code, the time limit and a command that can't start each fail with their reason and the output's end".

### A long app-data path stops Lokkit from starting

- **What goes wrong:** macOS limits a Unix socket's path to 104 bytes. Lokkit's socket is `<userData>/run/mcp.sock`, and `channel.ts` refuses a path over 100 bytes. Lokkit then shows "Lokkit can't start" and exits with code 1. The default, `~/Library/Application Support/Lokkit/run/mcp.sock`, fits unless the home folder's path is very long.
- **What to do:** keep `userData` short. Don't move the socket into the project or a deep folder.
- **Source:** `src/app/main/channel.ts:18`, `:61`; `init` in `src/app/main/api.ts` and `startServer`'s caller in `src/app/main/main.ts`; `src/app/main/channel.test.ts:110`.

### A moved project's Claude threads may not resume

- **What goes wrong:** Lokkit keys a project's state by its path. After a move, File → Re-link Moved Project… brings its plans, threads and notes, but Claude Code files each conversation under the folder it ran in (`~/.claude/projects/<folder>`), so `claude --resume <id>` from the new folder may not find it. Not checked live.
- **What to do:** treat Resume of a re-linked Claude thread as unverified. The re-link dialog says so; the thread's plans and notes are kept either way ([ADR-0015](decisions/ADR-0015-threads-notes-resume-and-relink.md)).
- **Source:** `relinkConfirmation` in `src/app/main/policy.ts`; `docs/checklists/live-sessions.md`, §9.2 K1–K3.

### A moved project's unmerged Builds can't go on

- **What goes wrong:** a git worktree holds the absolute path of its repository. Once the project's folder moves, git in a Build's worktree fails with "fatal: not a git repository", so the Build can't be resumed or merged. Its `lokkit/b-…` branch survives in the repository.
- **What to do:** merge or discard Builds before moving a project. The confirmation of Locate Folder… and of File → Re-link Moved Project… says how many are affected. Lokkit doesn't repair the worktree; the work already committed is on the branch.
- **Source:** checked with git in a temp repository, 2026-12-23 and 24; `relinkConfirmation` in `src/app/main/policy.ts`; `Orphan.builds` in `src/app/main/store.ts`.

### Renaming a project's folder only in letter case opens it empty

- **What goes wrong:** Lokkit keys a project by its real path, letter case included. On a Mac's usual case-insensitive disk, after `Site` becomes `site` the saved path still exists, but `checkProject` resolves it to `site`, which has another key. The project then opens with no conversations, at launch and from Recents too. Re-link doesn't list the old state, because its folder "still exists".
- **What to do:** rename the folder back to its old spelling. The saved state is untouched. To keep the new spelling, rename it to a different name first, open that and re-link, and then do the same again to the new spelling.
- **Source:** checked on APFS, 2026-12-24; `checkProject` in `src/app/main/policy.ts` (`realpathSync.native`), `projectKey` and `orphans` in `src/app/main/store.ts`.

### Claude Code listens on `127.0.0.1` in every session

- **What goes wrong:** with Lokkit's sessions running, AP6's `pgrep -f node_modules/electron/dist/Electron.app` also matched the Claude Code sessions, because since M3 their arguments name Electron's path for the relay. Each listened on a `127.0.0.1` port, which looked like a broken [invariant 7](invariants.md). Claude Code does the same outside Lokkit; it's Claude Code's port, not Lokkit's.
- **What to do:** select Lokkit's processes by executable path, as §9.1 M12's command does, not by `pgrep -f`.
- **Source:** `docs/checklists/live-sessions.md`, §9.1 M12, §9.2 L3.

### RunAsNode stays on, so any local process can run code as Lokkit's binary

- **What goes wrong:** each session's CLI starts the relay as Lokkit's own binary with `ELECTRON_RUN_AS_NODE=1`. Turning off Electron's `RunAsNode` fuse, a common hardening step for packaged apps, would stop the relay, and every Lokkit tool call would fail. With it on, any local process can run any code as the signed Lokkit binary, with `ELECTRON_RUN_AS_NODE=1`, and so with whatever macOS grants that binary.
- **What to do:** keep the fuse on (`fuseConfig` in `scripts/package.ts`); it's an accepted risk. Grant Lokkit no extra macOS permission it doesn't need. Turning it off means giving the relay its own runtime first.
- **Source:** `scripts/package.ts`, `src/app/main/sessions.ts` (the relay's launch); [ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md) (M6 amendment), [ADR-0020](decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md).

### A Plan agent may ask to run `rm -rf` on a temp folder

- **History (M7, 2026-12-14):** written for Plan's read-only sandbox and manual mode, both gone in M7.
- **What goes wrong:** in Plan, Claude's plain `mktemp -d` failed in the sandbox, so it made its own scratch folder and then asked to run a command ending in `rm -rf` on it. Lokkit didn't break a limit: the command ran only on approval, and it was declined. Why `mktemp -d` failed wasn't looked into.
- **What to do:** decline `rm -rf` and other deleting commands from Discuss and Plan agents; they can work without them, as Claude did here. Leave temp clean-up to the OS.
- **Source:** `docs/checklists/live-sessions.md`, §9.2, P6 and F6.

### Settings files inside a Build worktree could widen the Build's limits

- **History (M7, 2026-12-14):** the Build's own limits went in M7; only the data-folder rule remains, which no settings file changes.
- **What goes wrong:**
  - A Build can write its own worktree, and `.claude/settings.json`, `.claude/settings.local.json` and `.codex/` there are files a CLI reads at its next launch, such as a resume. An allow rule or a wider sandbox list written there would apply to the Build itself.
  - A Codex Build did write the two Claude files in its worktree: Codex's sandbox protects only its own `.codex` folder (§10.1 B4, BF2). Committing everything in the worktree would then carry the change into the project at merge.
- **What to do:** three layers, each on its own:
  - Claude Code's launch denies the writes: `denyWrite` for the three paths in the sandbox, and `Edit(…)` deny rules for the edit tools. The sandbox also refused another letter case and a rename onto the file (BF3).
  - Before every Build launch, a resume included, `checkEscapes` reads the worktree's files and refuses to start while one holds a risky entry, such as a `permissions.allow` rule or a sandbox write list for Claude Code, or a rules file with content for Codex.
  - Lokkit never commits them: `isAgentSettings` in `src/app/main/git.ts` leaves them out of every Build commit, in any letter case. The review lists the ones that changed, and they go when the worktree does.
- **Also:** if your own git ignore file covers `.claude/settings.local.json`, git never reports it, so the review lists only `.claude/settings.json`.
- **Source:** `docs/checklists/live-sessions.md`, §10.1 B4, B5, BF2 and BF3, §10.2 R5 and R6; `src/app/main/policy.ts` (`guardedBuildPaths`, `checkEscapes`).

### Claude Code's `Write(…)` and `NotebookEdit(…)` deny rules never match

- **What goes wrong:** with `--disallowedTools Write(<path>) NotebookEdit(<path>)`, Claude Code 2.1.341 printed a warning for each at start, such as `Deny rule Write(//…/.claude/settings.json) never matches · use Edit(//…/.claude/settings.json)`. Those rules protect nothing.
- **Why:** only an `Edit(…)` rule applies to the file-editing tools, and it covers all of them.
- **What to do:** write path deny rules as `Edit(<path>)` only, as `claudeArgs` in `src/app/main/policy.ts` does for a Build. With them, the four edit-tool writes to the settings files were refused.
- **Source:** `docs/checklists/live-sessions.md`, §10.1 BF1.

### Lokkit's git must not trust a Build worktree

- **What goes wrong (designed against, and tested):** Lokkit's git runs with your rights, outside every sandbox, on files an agent wrote. A hook, an fsmonitor program, an external diff driver or a rewritten `.git` file in the worktree would run code, or point git at another repository, as you.
- **What to do:** run git only through `src/app/main/git.ts`. Every call there:
  - sets `core.hooksPath=/dev/null` and `core.fsmonitor=false`, and passes `--no-ext-diff --no-textconv` to every diff;
  - names the git directory and work tree itself, from the Build's record made before any agent ran, so the worktree's `.git` file is never read;
  - is one `execFile` with an argument list, with `GIT_*` removed from the environment, no terminal prompt, a 120 s limit and a 4 MiB output cap.
- **Source:** `src/app/main/git.ts`; `src/app/main/git.test.ts`, the "invariant 3" tests.

### `git worktree move` writes into the worktree it moves

- **History (M7, 2026-12-14):** `Git.moveWorktree` went with scratch worktrees in M7.
- **What goes wrong:** after renaming the folder, git rewrites the moved worktree's `.git` file in place, following a link. A scratch worktree is moved to a path a Discuss or Plan agent can write, so an agent that swaps `.git` for a link at that moment makes Lokkit's unsandboxed git overwrite the link's target. A test loop won 30 of 30 races on git 2.51.1.
- **What to do:** never run `git worktree move` on a worktree whose destination an agent can write. Use `Git.moveWorktree`, which renames the folder itself and rewrites only git's record in the project's `.git`; a test in `git.test.ts` fails if `git.ts` ever runs `worktree move`.
- **Source:** `src/app/main/git.ts` (`moveWorktree`); [ADR-0017](decisions/ADR-0017-scratch-worktrees-for-discuss-and-plan.md).

### Lokkit's commits skip the project's hooks and commit signing

- **What goes wrong:** a Build's commits and its merge commit are made with `--no-verify --no-gpg-sign` and with hooks off. So a project's `pre-commit` or `commit-msg` hook doesn't run on them, and they aren't signed even when `commit.gpgsign` is set. A remote that requires signed commits, or a format that a hook enforces, isn't satisfied by a Build's branch as Lokkit leaves it.
- **Why:** a hook is code from a tree an agent wrote, and it would run outside the sandbox (above). Signing can wait for a passphrase prompt that no terminal would show.
- **What to do:**
  - Put the checks a hook would run into the plan's Verification Gates, where the agent runs them inside its sandbox.
  - If your remote needs signatures, sign after the merge, by hand.
  - A fast-forward merge makes no commit of its own, so there is nothing more to sign or check then.
- **Source:** `src/app/main/git.ts` (`commitAll`, `commitPaths`, `merge`); `src/app/main/git.test.ts`, "a hook in core.hooksPath or a tracked hook folder doesn't run on commit or merge".

### A first message must come after `--` in a Claude Code launch

- **History (M7, 2026-12-14):** since M7 the first message is sent as a chat message, not an argument.
- **What goes wrong (not tried live; Lokkit has always passed `--`):** Claude Code's `--allowedTools` takes several values. A prompt argument placed after it would be read as one more tool name, and the Build's first turn wouldn't start.
- **What to do:** end the options with `--`, then the first message, as the last arguments (`claudeArgs` in `src/app/main/policy.ts`). Codex takes the message as its last positional argument, after the thread id on a resume. For the same reason `scripts/probe-launch.ts` accepts no extra arguments for a Build launch.
- **Source:** [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md), First message; `docs/checklists/live-sessions.md`, §10.1 B1 and §10.2 A1, A4 and S1 (the first turn started by itself on start and on resume, in both CLIs).

### A Build's Codex thread is recorded under its worktree, not the project

- **History (M7, 2026-12-14):** since M7 the thread id comes from the app-server, not Codex's session files.
- **What goes wrong:** Codex records the folder a thread ran in. A Build's session runs in its worktree, so looking for its thread by the project's path finds nothing, or finds a planner's thread from the same minutes. Resume would then have no thread id, or the wrong one.
- **What to do:** look the thread up by the folder the session ran in. `#threadAtExit` in `src/app/main/sessions.ts` passes the worktree to `findCodexThread`, and counts later launches per folder. After a merge or discard the worktree is gone, and Codex's session file for it stays in Codex's own folder.
- **Source:** `src/app/main/sessions.ts` (`#threadAtExit`, `findCodexThread`); `docs/checklists/live-sessions.md`, §10.2 S1 and S3 (a Codex Build resumed its own conversation after Stop Build and after a quit).

### A Build that never called a tool resumes as a new conversation

- **History (M7, 2026-12-14):** written for the terminal, where Lokkit couldn't see a message arrive; since M7 Lokkit sends the first message itself.
- **What goes wrong:** Lokkit can't see a CLI take its first message. It treats a Build's conversation as existing only once the agent has called one of Lokkit's tools. A Build stopped before that first call has no saved conversation, so Resume starts a new one with "Start the Build…".
- **Why:** `claude --resume` fails for a conversation with no messages (above), so resuming too early would end the session.
- **What to do:** nothing in normal use: the Build prompt makes `get_build` the first call, and the new conversation reads the same tracker. Don't expect earlier terminal text to come back in that case.
- **Source:** `src/app/main/sessions.ts` (`byToken`, the ponytail note).

### Two Builds that each add an ADR pick the same number

- **What goes wrong:** two Builds started from the same base each took ADR-0001, and each rebuilt the decisions index in its own worktree. The second merge conflicted in the index.
- **What Lokkit does (since M4b):** a merge whose only conflict is the decisions index is finished by rebuilding the index from the merged records. The review and the confirmation warn that two records would share a number, and the merge goes ahead; `lokkit docs check` then reports "Duplicate id ADR-0001". A conflict in any other file is still refused.
- **What to do:** after the merge, renumber one record, its `id:` line and its file name, and run `lokkit docs update`.
- **Source:** `src/app/main/builds.ts` (`#mergeState`), `src/app/main/git.ts` (`duplicateDecisions`); `docs/checklists/live-sessions.md`, §11.2 M1 and M2.

### Planners don't know the decisions index is generated

- **What goes wrong:** a planner wrote a task that checked the new ADR's row in `docs/engineering/decisions/README.md` before `task_done`. Lokkit writes that row at the commit, so the Codex Build couldn't pass the gate and proposed a plan change (MF10).
- **What to do:** in a plan, check the index after the commit, or leave it to `docs_check`. Approving the planner's revision let the Build finish.
- **Source:** `docs/checklists/live-sessions.md`, §11.2 M1.

### A review shows a docs error for a project with a `docs/engineering` folder and no manifest

- **What goes wrong:** every Build review of the fixture showed "The docs check found 1 error and 0 warnings: docs/engineering/manifest.json: Missing; run lokkit docs init". The review runs the docs check whenever the worktree has a `docs/engineering` folder, and the fixture's holds only a README.
- **What to do:** run `lokkit docs init` in the project, or read past the warning: it doesn't block a merge. A project with no `docs/engineering` folder gets no docs check.
- **Source:** `src/app/main/builds.ts` (`review`); `docs/checklists/live-sessions.md`, §10.2 R1.

### An agent can make its own scratch folder before asking for it

- **History (M7, 2026-12-14):** scratch worktrees went in M7.
- **What goes wrong:** the scratch path is writable from launch, and both CLIs let the agent `mkdir` it though its parent isn't writable. A folder made there blocks the agent's own scratch worktree.
- **What Lokkit does:** it refuses a folder at the scratch or staging path that git doesn't list, "…holds something Lokkit didn't make. Ask the user to delete it.", and leaves it alone. `Git.moveWorktree` also refuses anything already at the scratch path, and checks after the move that git lists the worktree there. Nothing outside the scratch path can be written this way.
- **What to do:** look at the folder, delete it, and ask the agent to call `scratch` again.
- **Source:** `src/app/main/scratch.ts`, `src/app/main/git.ts` (`moveWorktree`); `docs/checklists/live-sessions.md`, §11.1 SF1 and SF2, §11.2 SC7.

### Dismiss proposal must restart the Build's session

- **What goes wrong:** after `propose_plan_change` the Build agent is told to stop and wait. In the live check, Dismiss proposal only cleared the change in Lokkit, nothing told the agent, and the Build stayed idle (MF6).
- **What Lokkit does now (2026-12-12):** Dismiss ends the Build's session and resumes it with the `dismissed` first message, as Approve revision resumes it with `resume`. Anything typed into the Build's session but not sent is lost, as on any restart. Unit-tested, and verified live in M5's check (§12.7 PC6): the Build answered "The change was dismissed, so task 2 stays as written" and finished. Dismiss has no confirmation sheet.
- **What to do:** if a Build still sits idle after Dismiss, type in its session that you dismissed the proposal and it should continue with the plan as it is, and add the case to roadmap row 61.
- **Source:** `src/app/main/actions.ts` (`dismissPlanChange`), `src/app/main/policy.ts` (`FIRST_MESSAGES.dismissed`); `docs/checklists/live-sessions.md`, §11.2 PC6.

### A planner may wait for your answer during a plan change

- **What goes wrong:** both planners, Claude Code's and Codex's, asked the user a question before saving their revision. The Build's line still reads "Waiting for the planner's revision.", and nothing in Lokkit shows that the planner is the one waiting (MF4).
- **What to do:** when a proposal waits for long, open the planner's thread and answer it.
- **Source:** `docs/checklists/live-sessions.md`, §11.2 PC2 and PC5.

### Codex's update notice takes the first keys typed

- **History (M7, 2026-12-14):** Codex's terminal UI isn't used since M7.
- **What goes wrong:** Codex 0.175.0 shows "Update available" at start. Keys typed before its composer appears were lost, and a prompt arrived cut (MF8).
- **What to do:** wait for Codex's input line before typing, and when driving it by automation, wait for it too.
  - Since 0.177.3 came out, 0.175.0 shows the notice as a menu with **1. Update now** highlighted, and Return on it runs `npm install -g @openai/codex`, which changes the Codex every project uses. Choose 2. Skip, and check the highlight before pressing Return. The menu takes keys only once the terminal has focus: click into it first.
  - Codex also asks once whether to trust a new project folder; your answer goes into `~/.codex/config.toml`. It's Codex's prompt, not one of Lokkit's limits.
- **Source:** `docs/checklists/live-sessions.md`, §11.2 SC6; §12.4 (the trust prompt); §12.7 (four update menus, each Skip).

### File-menu items do nothing while Lokkit isn't the active app

- **History (until project tabs, 2026-12-27):** under automation, File → Build Setup Command… was chosen through the accessibility API while another app was in front, and nothing happened: that item, like New Session, sent its command to the focused window, and Lokkit had none then. Open Project… with no focused window opened a second, empty window (§17.0).
- **Since project tabs:** there is one window, and closing it hides it. A menu command goes to the selected tab of that window, focused or not, and shows a hidden window first (`toFocused`). Open Project… (⌘O) selects the "Open a project" tab, or makes one, and opens the folder picker there (`openFromEmpty`); it makes a window only when there is none. This is covered by tests only; TB12 in §34 of the live-session checklist hasn't been run.
- **What to do:** a script should still bring Lokkit to the front before choosing a menu item, so that what it checks is on screen.
- **Source:** `src/app/main/main.ts` (`toFocused`, `openFromEmpty`); `src/app/main/opening.test.ts`; `docs/checklists/live-sessions.md`, §10.2, "What differed", and §17.0.

### A Build can't serve a page or start a browser

- **History (M7, 2026-12-14):** the Build sandbox went in M7. A browser can still fail to start inside a session, because sandboxes can't nest ("Sandboxed tools can't start inside another Seatbelt sandbox").
- **What goes wrong:** under Lokkit's Build limits, neither CLI could start a local server (bind refused, `nice(5) failed`) or open `playwright-cli` (`EPERM` on `~/Library/Caches/ms-playwright/daemon`). With the daemon folder moved into temp, Chrome still aborted, since the sandbox refused its profile and crash reporter, and WebKit printed nothing for 120 s.
- **Since (2026-12-26):** in a Build session under the data-folder rule, Chromium still doesn't start ("Target crashed"), but a server on `127.0.0.1` and `playwright-cli open --browser webkit` both work. WebKit isn't the app's browser: there a click doesn't focus a button and Tab skips buttons, so some checks fail that pass in Chromium. Use it as an early look, and still report `unverified:`.
- **Why:** the Build sandbox allows no local port binding and no writes outside the worktree and temp. The user chose on 2026-12-12 not to loosen it.
- **Answer (2026-12-27):** Chromium does start when its own sandbox is off: `NESTED=1 sh test/ui/composer/run.sh` opens it with `nested.json`, and every matrix runs in a Build. Only for Lokkit's own fixture page on `127.0.0.1` ([dev-workflow](dev-workflow.md)). The two lines above describe a browser started any other way.
- **What to do:** use `NESTED=1` for Lokkit's own window. *Until 2026-12-27, and still for any other page:* a frontend task in a Build tries `playwright-cli` once, then ticks with `unverified: <reason>`; the visual check happens at the user's review ([ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md)). The same blocks apply to node-pty, socket and some git tests run inside a Build or scratch sandbox: report them as sandbox failures and run `npm test` from Terminal.app.
- **Source:** `docs/checklists/live-sessions.md`, §12.1b B1–B4; §12.2 (43 sandbox-only test failures).

### Your `pi-extensions` skills have the same 23 names as Lokkit's

- **What goes wrong:** `~/.claude/skills` and `~/.codex/skills` hold `pi-extensions` links named like Lokkit's skills, such as `impeccable`, `playwright-cli` and `web-debug`. An agent can pick up those copies, with their Pi-specific rules, instead of Lokkit's.
- **Why:** Claude Code lists your own skills beside a plugin's, and Codex loads `~/.codex/skills` under Lokkit's launch. No flag or `-c` key points Codex at another skills folder.
- **What to do:** Claude Code's copies are namespaced `lokkit:<name>` by the plugin. Codex's are told apart only by the prompt, which lists Lokkit's by absolute path and says to use them rather than same-named skills from elsewhere. Don't install Lokkit's skills into the user-level folders.
- **Source:** `docs/checklists/live-sessions.md`, §12.1 P19a, X18a and X18b.

### A skill's `allowed-tools` makes a read-only session ask before each use

- **History (M7, 2026-12-14):** written for manual mode; sessions run in `bypassPermissions` since M7. `skills.test.ts` still keeps `allowed-tools` out.
- **What goes wrong:** using a plugin skill that declares `allowed-tools` raised Claude Code's own prompt, "Use skill …? Claude may use instructions, code, or files from this Skill.", in Discuss. A skill without the key raised none.
- **Why:** Claude Code asks before granting a skill's extra tools. The grant doesn't bring back tools that `--tools` and `--disallowedTools` leave out, and the sandbox still refuses project writes.
- **What to do:** leave `allowed-tools` out of every SKILL.md in `src/app/plugin/skills/`. `skills.test.ts` fails on one that has it.
- **Source:** `docs/checklists/live-sessions.md`, §12.1b C1–C3.

### The terminal's 4.5 contrast floor lifts text a CLI meant to look faint

- **History (M7, 2026-12-14):** the terminal went in M7.
- **What goes wrong:** text a CLI draws dim or greyed (hints, placeholders, finished steps) looks less faint in Lokkit than in a plain terminal, most visibly in light mode.
- **Why:** each terminal sets xterm's `minimumContrastRatio` to 4.5 (`src/app/renderer/SessionPanel.tsx:205`). xterm then adjusts any cell's foreground until it reaches 4.5:1 against its background, whatever colour the CLI asked for. It can't help with colours a CLI picks itself at start and keeps, such as Codex's (MF12).
- **What to do:** keep 4.5. It fixed F10's unreadable pale text in light mode, and the project owner accepted the lifted faint text on 2026-12-12. Lowering it brings back text under WCAG AA. Check both CLIs in light mode after a palette change.
- **Source:** M5 plan B, Section 3 (Risks) and Directions (F10); roadmap row 44; `docs/checklists/live-sessions.md` §9.2 F10.

### Reading a skill's reference files asks first in Discuss and Plan

- **History (M7, 2026-12-14):** written for manual mode; sessions run in `bypassPermissions` since M7.
- **What goes wrong:** a Claude Code session that loads a `lokkit:` skill and then reads one of its `references/` files raises a Read prompt in manual mode. The skill files sit in Lokkit's plugin folder, outside the project.
- **Why:** Claude Code asks before reading outside the working folder. `Skill(…)` itself loads with no prompt.
- **What to do:** answer the prompt, or have the agent read the file with a read-only shell command (`cat`, `sed -n`), which the sandbox allows. Codex reads them by path with no prompt.
- **Source:** `docs/checklists/live-sessions.md`, §12.4 and §12.5.

### Lokkit's plugin folder is read from the source tree

- **What goes wrong:** `PLUGIN_DIR` is `../../src/app/plugin` from `out/main/`, so a package that drops or archives `src/app/plugin` starts with no plugin.
- **What to do:** `scripts/package.ts` keeps `src/app/plugin` as real files at the same relative place, with asar off (`ignorePath`, `test/package.test.ts`), so `PLUGIN_DIR` is unchanged. Moving either the plugin or `out/main` means changing both. That `/skills` lists the `lokkit:` skills in the packaged app is checked at the M6 merge gate, step 6.
- **Source:** `src/app/main/server.ts` (`PLUGIN_DIR`; in `main.ts` until M8a).

### A layout fix can break the row beside it, and a markup test won't see it

- **What goes wrong:** in Build B a fix for the session header and the page scroll broke the thread list ("Claude Co… · Discuss · Dec…"); its test checked the markup and passed. In the final app an open Build row whose state is long ("ready to review", "plan change") shows no title at all and runs on under its ×, at 900 and 1200 px (M5F1): its mode word and progress never shrink, so the title gives all the width.
- **Why:** flex rules decide what shrinks only once the text is rendered at a real width. `html, body { overflow: hidden }` (Build B, MF11) also hides any overflow instead of letting it show as a scroll bar.
- **What to do:** after any change to a row or header, screenshot the thread list, the live Build header and the review at 900×600 and 1200×800 with long titles and every Build state, open and past. A test should assert the CSS rule that decides who shrinks, as `App.test.ts` does for `.thread-rest`.
- **Source:** `src/app/renderer/ThreadList.tsx`, `src/app/renderer/app.css` (`.thread-label`, `.thread-mode`, `.thread-progress`); `docs/checklists/live-sessions.md`, §12.6 and §12.7 (M5F1).

### A pending Pi Build lease looks like a sandbox failure

- **What goes wrong:** when a Claude Code session driving Lokkit lost its Pi Build lease (it went back to pending), its writes failed with `EPERM`, its edits were blocked by a hook, and AppleScript said "Application isn't running". None of it was Lokkit's fault.
- **What to do:** when those three show up together, check the lease with the bridge's `recall_memory` in build mode before debugging Lokkit, and have it approved again in Pi with `/build-lease approve`.
- **Source:** the M5 drive (2026-12-12), during Build B.

### Codex's `turn/interrupt` leaves its command running

- **What goes wrong:** in the packaged app, Stop on a Codex turn running a 200-second shell loop reported the turn stopped, but the loop kept running under `codex app-server` until the tab was closed, and its row stayed "running" (MF-M7-1). Codex 0.175.0 ends the turn on `turn/interrupt`, not the command, and never completes the command's item.
- **Why:** a command item's `processId` names Codex's own PTY session, not an OS pid, and `command/exec/terminate` ends only commands the client started with `command/exec`.
- **What to do:** Lokkit lists the processes below the app-server before each `turn/start`, and after `turn/interrupt` ends, one pid at a time, those that are new (`deps.processes` in `codex.ts`, `commandsBelow` and `endProcesses` in `sessions.ts`). Its MCP servers start with the thread, so they are in the list and are spared. Codex's own helpers, whose executable is in the same folder as `codex`'s, are spared with their children: Codex starts `codex-code-mode-host` mid-turn, and the first version of this fix ended it, so Codex's next call failed with "connection reset" (live rerun, 2026-12-15). A tool row the turn left open is closed as failed. A process the turn started that detached and left the app-server's tree still escapes Stop; closing the tab ends it as before.
- **Lokkit's own interrupt ends nothing:** when an answer to Codex's async question ends the sleeping turn (row 71), Lokkit sends `turn/interrupt` but doesn't end the turn's new processes; only Stop does. Codex is sleeping, not running a command, when it asks; a command it left running in the background keeps running until Stop or the tab closes.
- **Source:** `docs/checklists/live-sessions.md`, §14.11 (MF-M7-1); `src/app/main/codex.test.ts`.

### A parent Claude Code session's variables reached Lokkit's agents

- **What goes wrong:** a Lokkit started from an agent's shell, such as Claude Code's or cmux's, passed that shell's variables on to its own agents: `CLAUDECODE`, the parent's session id, its messaging socket and token, and cmux's `CMUX_*` variables, which include its sockets and an auth token. An inherited `CLAUDE_CODE_ENTRYPOINT` also kept the Agent SDK from setting its own.
- **What to do:** `childEnv` drops those variables, as it drops Electron's and `NODE_OPTIONS`; the user's own settings, such as `CLAUDE_CONFIG_DIR`, stay. Run live checks from a plain terminal, or with a clean environment (`env -i` with `HOME`, `PATH` and the locale), as §15 did.
- **Source:** M8a live check, 2026-12-15 (commit f6ef98c); `CLAUDE_SESSION_VARIABLES` and `childEnv` in `src/app/main/policy.ts`; its test in `policy.test.ts`.

### Nothing ends the agents if the server process dies

- **What goes wrong:** agents are started detached, as children of the server. If the server is killed or crashes, Lokkit has no process left to end them, as before M8a when the main process crashed. The app only shows "Lokkit has to quit".
- **Seen:** in §15 Q4, after `kill -9` of the server, both agents and their relays had exited by the time the app quit. Lokkit didn't end them, and a different agent version may not exit.
- **What to do:** after a server crash, check for leftover agents (dev-workflow, Checking for leftover processes) and end them by hand. `run/mcp.sock` is left too; the next start replaces it.
- **Source:** M8a plan, risk R7; `docs/checklists/live-sessions.md`, §15 Q4; `lost` in `src/app/main/main.ts`.

### The Agent SDK still loads in the Electron process

- **What goes wrong:** `main.ts` imports `readLoginPath` from `sessions.ts`, so the bundle chunk with `sessions.ts`, and the Agent SDK it imports, still loads in the Electron process, as before M8a, though only the server runs sessions.
- **What to do:** nothing yet; it's marked `ponytail:` in `main.ts`. Moving `readLoginPath` out of `sessions.ts` would drop the SDK from the Electron process.
- **Source:** `src/app/main/main.ts` (the `readLoginPath` import).

### Claude Code may put a long shell command in the background itself

- **What goes wrong:** asked to run `sleep 30` and then say done, Claude Code 2.1.346 ran it in the background on its own and ended the turn at once. Stop then has no turn to stop, and the command keeps running until it ends. M7 at `335e253` does the same, so it isn't the server process.
- **What to do:** to test Stop on Claude Code, use a turn that keeps the agent busy, such as a long count, not a shell command.
- **Source:** `docs/checklists/live-sessions.md`, §15 S4.

### Codex's async question holds its turn open

- **What goes wrong:** Codex 0.175.0 asks through `request_user_input_async`: an agent message with `delivery: "async"` and `questions`, then a `clock.sleep` of up to 300 seconds, so its turn stays open while it waits (row 71, P7). Before row 71's fix Lokkit showed the question as text with no card, the turn read "working…" for minutes, and a message sent then was queued (§15 S5 and S7, §19 W3).
- **What Lokkit does now:** `asyncCard` in `codex.ts` turns such a message into a question card and the session into `waiting`; an answer ends the sleeping turn with `turn/interrupt`, with no "Stopped.", and goes as the next turn (§19.7). One case still behaves the old way: a question that doesn't fit a card whole (one without options, more than 4 questions or options, or a secret one) stays text, and the turn still sleeps: press Stop, then answer in a new message.
- **The turn can end with the question open (L20):** the sleep runs out, or Codex asks and finishes. The question stays the user's to answer: the driver reports `waiting` with `turnEnded: true`, and the answer starts the next turn. No turn runs meanwhile, so `Sessions` releases the checkout claim. Stop, or a new message, withdraws the question.
- **Don't** treat a message typed in the Composer while the card waits as an answer: it is held until the turn ends, as any message sent mid-turn is. The transcript says so under the message until the question ends (L35, `waitingMessages` in `chat.ts`). A Reply on the worker's row is an answer (L23): `replyTo` in `App.tsx` sends it through `session:answer`, as the card's Other does, because a message would wait behind the question.
- **Source:** `src/app/main/codex.ts` (`asyncCard`, `answer`); `codex.test.ts` ("row 71: …", "L20: …"); `docs/checklists/live-sessions.md`, §15 S5 and S7, §19 W3, §19.7; roadmap row 71.

### Agents can read saved conversations

- **What goes wrong:** since M8b Lokkit saves each conversation's text in `<userData>/projects/<key>/conversations/<thread>.jsonl`. The data-folder rule stops agents writing there, not reading, so any agent the user runs, in any project, can read every saved conversation, as it can read the user's other files.
- **What to do:** don't treat the logs as private from the user's agents. Anything said in a conversation should be fine for the user's own agents to see. Don't put secrets in a conversation.
- **Source:** [ADR-0024](decisions/ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md) (Consequences); `sandboxProfile` in `src/app/main/policy.ts` denies only `file-write*`.

### State version 3 locks out an older Lokkit

- **What goes wrong:** M8b writes `state.json` as version 3 the first time it saves a project. An older Lokkit refuses a version it doesn't know and stops writing that project's state, so a pinned older copy (the packaged app) can't use any project the dev build has opened.
- **What to do:** move the pinned copy forward with M8b before using both on the same projects. A dev run shares `~/Library/Application Support/Lokkit` with the packaged app ([dev-workflow](dev-workflow.md)), so even `npm start` upgrades the user's real state.
- **Again at version 13** (2026-12-30, [ADR-0052](decisions/ADR-0052-single-orders-wait-for-their-branch.md)): the first save writes 13, and a packaged Lokkit from before that refuses it. Move the packaged copy forward first.
- **And at version 14** (2026-12-30, [ADR-0053](decisions/ADR-0053-lokkit-switches-the-project-folder-when-the-user-picks-a-branch.md)): a thread keeps the branch of its last message.
- **Source:** `STATE_VERSION` in `src/app/main/store.ts`; [ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md) (M8b amendment).

### Uncommitted Code edits block a Build's merge

> Code mode was removed in M10a; see "A merge after a conversation's edit is refused for uncommitted changes until M10c".

- **What goes wrong:** a Code session edits the project's checkout and Lokkit never commits them. A Build's merge refuses a checkout with uncommitted changes to tracked files, so it is refused until the user deals with them: "The project has uncommitted changes to tracked files, which a Code conversation may have made. Review them, commit or stash them, then merge." While a Code session is live, merge and docs setup are refused outright.
- **What to do:** close the Code conversation, review its changes with git, commit or stash them, then merge.
- **Source:** [ADR-0025](decisions/ADR-0025-code-mode-edits-the-users-checkout-without-a-build.md); `src/app/main/builds.ts` (merge), `src/app/main/actions.ts` (`CODE_LIVE_MERGE`, `CODE_LIVE_DOCS`).

### A thread's agent fields are replaced on every save

- **What goes wrong:** until M8b's T11, `store.upsertThread` merged the new record over the old one, so after a switch to the other agent the old agent's session id, model and effort stayed on the thread, and a resume opened the old agent's session.
- **What to do:** `upsertThread` now drops `claudeSessionId`, `codexThreadId`, `model` and `effort` from the stored record before it merges (`withoutAgentFields`). Every record Sessions saves must carry all of the agent fields it means to keep.
- **Source:** `src/app/main/store.ts`; `store.test.ts`; M8b T11.

### A failed import isn't tried again once the user talks

- **What goes wrong:** a thread from before M8b gets its agent's history imported only while it has no log. If the import fails, Lokkit shows one notice, which isn't logged, and goes on. The first logged event after that, usually the user's next message, creates the log, and the import is never tried again. The earlier turns then show only in the agent's own history.
- **What to do:** if the notice appears, close the thread before sending anything and resume it again to retry, as the notice says. Read from the code; not checked live.
- **Source:** `Sessions.#importHistory` in `src/app/main/sessions.ts`; [ADR-0024](decisions/ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md).

### A model change on Codex's `thread/resume` doesn't keep the effort

- **What goes wrong:** `thread/resume` with a `model` reported the effort as `xhigh`, neither the earlier one nor the new model's default (P14c, Codex 0.175.0).
- **What to do:** Lokkit sends both `model` and `effort` on every `turn/start`, so the saved choice holds whatever the resume reports.
- **Source:** `spike/chat/CHECKLIST.md`, P14; `src/app/main/codex.ts`.

### Claude's `modelUsage` lists helper models

- **What goes wrong:** a turn's `modelUsage` also lists the helper models Claude Code used (Haiku, the session's first model), so it can't say which model answered (P15, Claude Code 2.1.346). Some models list no effort levels (`claude-haiku-4-5-20251001`).
- **What to do:** in a probe or live check, read the session's model from the init message, not `modelUsage`. Lokkit itself shows the model it set, not one read back from a turn. A model with no effort levels gets no Effort select.
- **Source:** `spike/chat/CHECKLIST.md`, P15; `SessionPicker` in `src/app/renderer/SessionPanel.tsx`.

### Claude finds Lokkit's tools through ToolSearch

- **What goes wrong:** Claude Code defers MCP tools, so when the handoff names `read_conversation`, Claude first calls `ToolSearch` to load it, then calls it (P17). It can look like a detour.
- **What to do:** nothing; count the `read_conversation` call, not the first tool call, in a live check.
- **Source:** `spike/chat/CHECKLIST.md`, P17.

### OpenUI's parser accepts a card whose root is another component

- **What goes wrong:** a program whose root is `SwitchAgent(...)` instead of `ProposalCard(...)` parses with no error (probe O5d, `@openuidev/lang-core` 1.3.0).
- **What to do:** after parsing, check `root.typeName` yourself; `parseProposal` and `proposalParses` do.
- **Source:** `spike/openui/CHECKLIST.md`, O5; `src/app/main/proposals.ts`.

### zod's `eval` test is a CSP violation unless it's turned off first

- **What goes wrong:** zod tests whether `eval` works (`Function("")` inside a `try`) while OpenUI's imports are evaluated. Under Lokkit's CSP that's reported as a violation. Calling `z.config({ jitless: true })` in the page's own code is too late (probe O3).
- **What to do:** keep `import "./jitless.ts";` the first import of `src/app/renderer/main.tsx`; `App.test.ts` checks it.
- **Source:** `spike/openui/CHECKLIST.md`, O3; [ADR-0027](decisions/ADR-0027-lokkit-draws-agent-proposals-with-openui.md).

### Installing OpenUI reports to PostHog unless telemetry is off

- **What goes wrong:** `@openuidev/lang-core`'s `postinstall` sends an install event unless `OPENUI_TELEMETRY_DISABLED` or `DO_NOT_TRACK` is set (probe O2). The renderer bundle also holds OpenUI's opt-in runtime telemetry code with its PostHog host; it can't send from Lokkit (no `process.env` in the page, `connect-src 'none'`), but a scan for remote hosts finds it.
- **What to do:** set `OPENUI_TELEMETRY_DISABLED=1` and `DO_NOT_TRACK=1` before `npm install`. Lokkit sets both for every process it starts (`withoutTelemetry`). Don't treat the host string in the bundle as a request.
- **Source:** `spike/openui/CHECKLIST.md`, O2 and the task 8 check; `src/app/main/policy.ts`.

### `codex exec` waits for stdin to close

- **What goes wrong:** a probe that ran `codex exec` through `execFile` left stdin open, and every try hit the 240 s timeout (O8's first run, 0/3).
- **What to do:** close the child's stdin (or redirect `< /dev/null`) and read the answer with `--output-last-message <file>`.
- **Source:** `spike/openui/CHECKLIST.md`, O8; `spike/openui/o8.ts`.

### State version 4 locks out M8b and M8c

- **What goes wrong:** M9a writes `state.json` as version 4 the first time it saves a project. M8b and M8c refuse version 4 and stop writing that project's state, so a pinned M8c copy can't use a project the dev build has opened.
- **What to do:** move the pinned copy forward with M9a before using both on the same projects; `npm start` shares the packaged app's data folder ([dev-workflow](dev-workflow.md)).
- **Source:** `STATE_VERSION` in `src/app/main/store.ts`; [ADR-0028](decisions/ADR-0028-home-is-a-coordinator-conversation.md).

### Every guard on the checkout goes through the claim

- **What goes wrong:** since M10a any number of conversations run in one checkout, all in mode `home`. A guard written as a mode or status check ("is a conversation in a turn?") either blocks every merge while anyone talks, or lets a merge run under a conversation's edit.
- **What to do:** use `Sessions.claim` for an agent's edit, `Sessions.checkout` to show who holds or waits, and `waitForCheckout` for a Lokkit action on the checkout, which resolves with Lokkit's hold already taken; release it in `finally`. Never a mode check.
- **Source:** [ADR-0031](decisions/ADR-0031-conversations-and-the-checkout-claim.md); `src/app/main/sessions.ts` (`claim`, `checkout`, `waitForCheckout`, `#advance`), `src/app/main/actions.ts`; `sessions.test.ts` ("M10a T7: on release a waiting merge goes before a waiting conversation, and waiters are told in order, one at a time"), `actions.test.ts` ("M10a T10: with no claim held, merge and docs setup run at once; a conversation in a turn without a claim doesn't delay them").

### The conversation mode's id is still `home`

- **What goes wrong:** the window says "Conversation" and the docs say conversations, but the mode, the prompt (`home.md`), `Prompts.home`, `defaults.home` and saved threads all use `home`. Renaming the id breaks every saved thread and default, and the state migration.
- **What to do:** keep `home` in code and state; change only the words the user reads (`MODE_LABELS.home` in `labels.ts`).
- **Source:** [ADR-0031](decisions/ADR-0031-conversations-and-the-checkout-claim.md); `src/app/main/policy.ts` (`START_MODES`), `src/app/renderer/labels.ts`.

### A claim call must answer at once: the relay ends a call after 60 s

- **What goes wrong:** the relay gives each tool call 60 seconds (`REPLY_MS` in `src/mcp/server.ts`). A `claim_checkout` that waited for the checkout would time out mid-turn and leave the agent unsure whether it holds it.
- **What to do:** answer from memory, granted or Busy, and let a refused conversation end its turn; Lokkit messages it once when the checkout is free (`CHECKOUT_FREE`).
- **Source:** [ADR-0031](decisions/ADR-0031-conversations-and-the-checkout-claim.md); `sessions.test.ts` ("M10a T7: NFR a claim answers in under 50 ms and a waiting merge starts within 1 s of the release").

### A merge after a conversation's edit is refused for uncommitted changes until M10c

> Superseded on 2026-12-20 by M10c ([ADR-0032](decisions/ADR-0032-a-conversation-offers-to-commit-its-own-edits.md)): the merge is still refused, now as "Merge refused. Nothing was changed. The checkout has changes that aren't committed. …", and the review lists the open commit offers to commit from there. See the three M10c traps at the end of this file. The M10a record follows.

- **What goes wrong:** a conversation edits the checkout and Lokkit never commits its changes. A Build's merge waits for the claim, then still refuses a checkout with uncommitted changes to tracked files: "The project has uncommitted changes to tracked files, which a Code conversation may have made. Review them, commit or stash them, then merge." (the wording predates M10a). A new, untracked file doesn't block it.
- **What to do:** review the conversation's changes with git, commit or stash them, then merge. M10c is planned to bring commits.
- **Source:** `src/app/main/builds.ts` (merge); `actions.test.ts` ("M10a T10: after the wait a moved branch or uncommitted tracked changes still refuse the merge").

### No call in `tools.ts` may look like a Build's `.start(`

- **What goes wrong:** "invariant 1: builds.ts has no Electron, deletes nothing itself, and no MCP tool reaches start or discard" in `builds.test.ts` fails on any `.start(` call in `src/app/main/tools.ts` or `channel.ts`, whatever the object, so a sink method named `start` breaks it.
- **What to do:** name the method for what it does. `start_plan`'s sink method is `PlanSink.handoff`, which calls `Sessions.planHandoff`.
- **Source:** `src/app/main/builds.test.ts`; `src/app/main/tools.ts` (`PlanSink`).

### `start_plan` is exempt from the tool-name check

- **What goes wrong:** the tool-list test ("invariant 1: agents get exactly these twenty-one tools, each with a handler, and none that approves, merges, discards, switches or commits", "nineteen" before M9c added `get_work` and "twenty" before M10a added `claim_checkout`) refuses any tool name matching `start`, among others, to keep tools that start or approve things out. `start_plan` matches.
- **What to do:** keep the exemption to `start_plan` alone. It is tested separately: refused outside Home, and the only tool that starts a session ("M9a T6: no tool but start_plan starts a session, and it starts only Plan from its own Home").
- **Source:** `src/app/main/tools.test.ts`.

### A fresh start with a model is Home's only

> Since M10a `parseStartRequest` takes no mode: a window starts only a conversation, with a model and effort in their checked forms ("M10a T12: session:start takes exactly an agent and a message, with a model and an effort in their checked forms"). The M9a record follows.

- **What goes wrong:** `parseStartRequest` accepts `model` and `effort` without `from` only for `mode: "home"`, so Home can start on its default. A Discuss, Plan or Code start with a model and no `from` is refused (`null`).
- **What to do:** start other modes on the agent's default model and let the user pick one in the header, or start from another conversation with `from`. Changing this widens what a window may start and needs a policy test.
- **Source:** `src/app/main/policy.ts` (`parseStartRequest`); `policy.test.ts` ("M9a T9: a fresh Home may start on a model and effort; no other fresh start names one").

### A planner's question is pending only while its session is `waiting`

- **What goes wrong:** a question can end without an answer (the agent moves on, is stopped, or its session ends). Since L19 the driver says so with a `settled` event for that question's id; a log from before has none. A mirror that showed every unanswered question row would keep offering one the agent no longer takes.
- **What to do:** treat a question as pending only while its session's status is `waiting` and the row has neither an answer nor another end (`pendingQuestions` in `work.ts`), wherever the user's own messages are (L39). An answer the agent no longer takes is refused under the card ("Lokkit couldn't send your answer: the agent isn't waiting for it."). A Stop is also seen by its notice: both drivers write Lokkit's "Stopped." notice before the turn's end, and `applyChatEvent` marks the turn's unanswered questions `withdrawn` on it, so the session's own card reads "Not answered: stopped" (row 77). Never infer an end from a later message: the user can write while a question stays open.
- **Source:** `src/app/renderer/work.ts`, `chat.ts` (`STOPPED_NOTICE`, `endsStopped`); `chat.test.ts` ("row 77: Lokkit's Stopped. notice withdraws the turn's unanswered questions; answered ones, other notices and an error notice withdraw none"); `work.test.ts` ("M9b T5, L39: pending questions are the question rows with no end, only while waiting; a message typed meanwhile ends none").

### Home's work rows are not history

- **What goes wrong:** the rows are drawn from live state and are never logged, so they aren't in Home's conversation log, `session:history` or a switch's handoff. Reading Home's log for what a planner or Build did finds nothing, and a reload places the rows afresh. Since M9c the "What now?" heading is the same: a transcript entry drawn from the placement's `heading`, never a logged row. A reload or a new Home draws one heading over the open work. Earlier headings from returns before the reload are gone.
- **What to do:** read the project state and the planners' own logs for what happened, or ask Home, which reads them through `get_work` and `read_conversation`'s `thread`. Keep the rows and the heading out of `applyChatEvent`, `LOGGED_EVENTS` and anything sent to an agent.
- **Source:** [ADR-0029](decisions/ADR-0029-home-shows-lokkit-written-rows-for-planners-and-builds.md), [ADR-0030](decisions/ADR-0030-home-regathers-open-work-and-lokkit-asks-home-whats-next-on-return.md); `App.test.ts` ("M9b T8: Home's rows: answers reach the planner's own session, approve from Home keeps Home selected, Open review selects and loads"); `work.test.ts` ("M9c T6: interleave puts one heading before the first work row placed at the heading's count, and none when no row is there").

### Lokkit's own Home turn blocks Merge while it runs

> Since M10a a merge waits only for a claim, and a conversation in a turn without one doesn't delay it ("M10a T10: with no claim held, merge and docs setup run at once; a conversation in a turn without a claim doesn't delay them"). Lokkit's "What now?" message tells the conversation not to change files, so it doesn't claim. The ready-Build skip stays. The M9c record follows.

- **What goes wrong:** Lokkit's message to Home on a return makes Home "working" like any turn. Merge and docs setup are refused while Home is in a turn (invariant 4), so a Build that becomes ready while that turn runs can't be merged until it ends.
- **What to do:** keep the guard that skips the message while any Build of the project is ready to review (`session:what-now` in `api.ts`). Keep the message asking for a few lines. Don't send it while Home is working, waiting or held. If the refusal shows, Stop ends Home's turn. Don't relax Merge's check for Lokkit's turn: the checkout rule is the same whoever started the turn.
- **Source:** `src/app/main/api.ts`, `sessions.ts` (`whatNow`); `api.test.ts` ("M9c T4: session:what-now asks the window's own Home, takes exactly { id }, and is skipped while a Build of the project is ready to review"); `sessions.test.ts` ("M9c T4: skipped, with nothing sent, shown or logged: Home working, waiting, ended or held; a Plan or Code session; another window's Home"); live, §20 N5.

### A Lokkit: message is not a user message

- **What goes wrong:** `HOME_WHAT_NOW` reaches Home's agent through the same `send` as the user's text. Both drivers then emit a `user` event for it inside `send`. Left alone, that event would show as a user row, be logged as the user's, count as a user message, and let `start_plan`'s once-per-message rule read Lokkit's turn as the user's yes.
- **What to do:**
  - Send it only through `Sessions.whatNow`. That sets `muteUser`, so the driver's `user` event for the message is dropped, and it delivers the notice "Lokkit asked Home what's next." in its place.
  - Leave `userTurns` alone and mark `whatNowTurn`, so `planHandoff` refuses `start_plan` with `WHAT_NOW_NO_PLAN` until the user's own next message.

  A driver that emitted the `user` event later than inside `send` would break the mute. The test runs fakes of both agents that emit it inside `send`, as `claude.ts` and `codex.ts` do. Live, §20 N4 and N10 showed no user row for the message.
- **Source:** `src/app/main/sessions.ts` (`whatNow`, `muteUser`, `whatNowTurn`), `policy.ts` (`HOME_WHAT_NOW`, `WHAT_NOW_NOTICE`, `WHAT_NOW_NO_PLAN`); `sessions.test.ts` ("M9c T4: Lokkit's message to an idle Home: the fixed text to the agent, its notice shown and logged, no user row, no user message counted, and start_plan waits for the user").

### The approve item's agent goes to main only once the user picks it

- **What goes wrong:** `build:approve` with `cli` makes main ignore a `request_build` made while the dialog is open. Sending the request's agent on every click would silently drop main's "the project changed" refusal for an untouched choice.
- **What to do:** send `cli` only when the user changed the Agent select, or when there's no request or planner agent to fall back on (`approveChoice` in `PlansPane.tsx`).
- **Source:** `src/app/renderer/PlansPane.tsx`; `App.test.ts` ("M9b T6: approveChoice: a new agent resets the model to its default; the click sends the agent only once picked"); `actions.test.ts` ("M9b T2: without an agent, a request_build for another agent while the dialog is open is refused as changed").

### Since M10b a replied or paused worker doesn't move, and rows wait for the conversation's turn

- **What goes wrong:** M9b moved a row on any new attention, replied and paused included. In M10b only what needs the user moves a row (`needsYou`). While the conversation's own turn runs, a new row waits and a needing row is held in place (`placeWork`'s `busy`), so a row can appear late or stay above where it "should" be until the turn ends. Reading that as a bug, or passing `busy` false to make rows show at once, puts rows into the middle of the agent's reply.
- **What to do:** keep `busy = host?.status === "working"`. The "needs you ↓" marker and the list's count tell the user meanwhile. A test that expects a replied or paused row to move is out of date.
- **Source:** `src/app/renderer/work.ts` (`needsYou`, `placeWork`), `App.tsx`; `work.test.ts` ("M10b T4: during the conversation's turn a new row waits and a row that turns to need the user is held in place; both go after the turn's last row when it ends").

### F6 and ⇧F6 do nothing while the WorkerModal is open

- **What goes wrong:** the modal traps focus (native `showModal`). An F6 that moved focus to the list behind it would land on an inert element, and ⇧F6 would open Plans and notes under the modal.
- **What to do:** keep the early returns on `current.current.modal` in the `focus-threads` and `focus-plans` commands. Focus goes back to the opener on Esc or Close.
- **Source:** `src/app/renderer/App.tsx`, `WorkerModal.tsx`; `App.test.ts` ("M10b T11: F6 and ⇧F6 do nothing while the WorkerModal is open").

### Hooks in `App` go above its early return

- **What goes wrong:** `App` returns `OpenProject` early when no project is open. A hook placed below that return runs on some renders and not others, and React fails.
- **What to do:** put every hook (`useCallback` for `renderWork`, the work effect) above `if (!project) return …`.
- **Source:** `src/app/renderer/App.tsx`; `App.test.ts` ("M9b T8: Home's rows: answers reach the planner's own session, approve from Home keeps Home selected, Open review selects and loads").

### A claim and an edit in one message lose the edit's file from the offer

- **What goes wrong:** Lokkit fingerprints the checkout when it grants a fresh claim, and `claim_checkout` answers only after that. An agent that calls `claim_checkout` alongside an edit in the same message may write the file before the fingerprint is read. The file then looks as it did before the claim, so the CommitOffer drops it ("it didn't change during your claim of the checkout").
- **What to do:** keep the prompt's rule: call `claim_checkout` on its own and wait for its answer before any edit. Don't move the fingerprint after the answer.
- **Source:** `src/app/main/offers.ts` (`claimed`), `api.ts` (the claim sink), `src/app/prompts/home.md`; `tools.test.ts` ("M10c T5: claim_checkout answers only once its sink's fresh claim has fingerprinted the checkout"), `policy.test.ts` ("M10c T9: the conversation's prompt claims the checkout alone and waits for the answer, offers one CommitOffer after a turn that changed files, offers a late one from that edit's files, and never commits itself").

### Snapshots and last-claim changes are memory only

- **What goes wrong:** `Offers` keeps each claim's fingerprint and each conversation's last-claim changes in memory. After a restart of the server process, a late offer ("offer that commit") for an earlier claim is refused ("Lokkit has no change of yours to offer"). An offer already saved in `state.json` survives and can still be committed.
- **What to do:** offer in the turn that made the change, as the prompt says. If a late offer is refused, commit the files with git.
- **Source:** `src/app/main/offers.ts`; `offers.test.ts` ("M10c T5: a late offer uses the last claim's changes, still uncommitted with the same fingerprint; a newer claim replaces them").

### A hand edit during a claim counts as the conversation's

- **What goes wrong:** the fingerprint sees the checkout, not who wrote it. A file the user edits by hand while a conversation holds the claim is a candidate for that conversation's offer, if the agent lists it. A file edited before the claim and untouched during it is not.
- **What to do:** don't edit the checkout by hand while a conversation holds the claim (its chip says so). Check the card's file list before Commit.
- **Source:** `src/app/main/offers.ts` (`changedFiles`); `offers.test.ts` ("M10c T5: the snapshot is taken before claim_checkout answers; a file changed during the claim is a candidate, a file only dirty before is not, a file cleaned is not").

### Glass contrast depends on what's behind it

- **What goes wrong:** a Clear Glass fill is translucent, so its text's contrast is set by every layer under it: the field's pools, the column, a strong fill, the scrim. A pair that reads well on one ground can fail on another, and a third fill drops muted text under 3:1 in dark (legibility rule 2).
- **What to do:** never judge it by eye or from the token's own value. Add the new layer to `grounds()` in `tokens.test.ts` and let the test take the worst ground. Keep text one fill deep; a pane over content is a float pane carrying `--ambient-base`.
- **Source:** `src/app/renderer/tokens.test.ts` ("M10d T3: every Clear Glass pair meets WCAG 2.2 AA on its worst composited ground, light and dark"); `docs/design/README.md` (Contrast, Legibility rules).

### Reduce transparency and reduced motion can't be emulated by the tests

- **What goes wrong:** the tests read `app.css` as text and render static HTML. They check that the `prefers-reduced-transparency` and `prefers-reduced-motion` blocks exist and list selectors, but not that Chromium applies them, nor that a new glass rule was added to them. A rule left out stays translucent or keeps moving for a user who asked otherwise.
- **What to do:** add each new glass or transitioning selector to the matching block at the end of `app.css` in the same change. Check them live: §24 GL2 and GL8 of the [live-session checklist](../checklists/live-sessions.md), with System Settings → Accessibility → Display.
- **Source:** `src/app/renderer/app.css` (the M10d blocks at its end); `App.test.ts` ("M10d T4: the field, glass columns and Button, never frosted, with Reduce transparency and reduced motion").

### The WorkerModal is a `.dialog` too, and must out-rank it

- **What goes wrong:** the WorkerModal's `<dialog>` has the classes `dialog worker-modal`. `.dialog` comes later in `app.css` with the same specificity, so from M10b to M10c its width (520 px), padding and fill overrode the modal's own: the modal was drawn 520 px wide, not inset on every side. Found and fixed in M10d task 10.
- **What to do:** the modal's layout rule is `.dialog.worker-modal`. Put what every dialog shares (modal glass, its motion) in `.dialog`, and only the modal's layout in `.dialog.worker-modal`.
- **Source:** `src/app/renderer/app.css` (`.dialog`, `.dialog.worker-modal`), `WorkerModal.tsx`; `WorkerModal.test.ts` ("M10b T9: one native modal: …").

### A dropped file's path comes from `webUtils.getPathForFile`, not `File.path`

- **What goes wrong:** Electron removed the non-standard `File.path`, so code that reads it gets `undefined`, and a dropped or pasted file seems to have no path. A sandboxed renderer can't call `webUtils` itself.
- **What to do:** ask preload's `window.lokkit.pathFor(file)`, which calls `webUtils.getPathForFile` and answers "" when there is none. A file with no path is saved first if it is an image, else refused with "Lokkit can attach only files and folders on this Mac, or images." (`collectFiles`).
- **Source:** `src/app/preload/preload.ts` (`pathFor`), `src/app/renderer/attach.ts` (`collectFiles`); `attach.test.ts` ("M11a T7: dropped and pasted files: …").

### `toDataURL()` squashes a macOS thumbnail into a square

- **What goes wrong:** `nativeImage.createThumbnailFromPath` on macOS answers an image labelled with the size asked for, whatever shape the picture is. `toDataURL()` draws it at that size, so every picture came out square (L18).
- **What to do:** use `toPNG()`, which keeps the thumbnail's own pixels and shape, a phone photo's rotation included. Checked with Electron 45.6.2 on wide, tall, small, GIF and rotated JPEG files.
- **Source:** `attachment:thumb` in `src/app/main/main.ts`; `policy.test.ts` ("L18").

### Pasted images live in a cache folder that can be emptied

- **What goes wrong:** a pasted image is saved under `~/Library/Caches/Lokkit/attachments/<project key>/`, and Lokkit never removes it, but macOS or the user may empty `~/Library/Caches`. The log keeps only the path, so an older message's image is then gone: its pill reads "image · <name> · missing" and nothing can bring it back.
- **What to do:** treat that folder as disposable. Never move it into the data folder or the project: the data folder is the agents' no-write zone and the project would commit it ([ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)).
- **Source:** `src/app/main/policy.ts` (`attachmentsRoot`), `src/app/main/attachments.ts` (`saveImage`), `src/app/renderer/Chat.tsx` (`SentPill`); `chat.test.ts` ("M11a T8: the variants: …").

### More than 20 images in one request tightens Claude's image size limit

- **What goes wrong:** Anthropic's API takes an image of up to 8,000 px a side, but only up to 2,000 px once a request carries more than 20 images. Lokkit inlines at most 10 images per message and checks 8,000 px, yet Claude Code, not Lokkit, decides what history it resends. After many image messages in one conversation, a large image sent earlier could be refused.
- **What to do:** nothing in code. If it happens, send further images as paths only: set `INLINE_IMAGES` to 0, or start a new conversation. Live check §25 AT9.
- **Source:** `src/app/main/attachments.ts` (`INLINE_IMAGES`, `checkAttachments`), `ATTACHMENT_LIMITS` in `src/app/main/policy.ts`; `attachments.test.ts` ("M11a T3: at most INLINE_IMAGES images …").

### Codex gets attachments as paths only

- **What goes wrong:** Codex's turn gets one text item: the user's text and Lokkit's note naming each path. It doesn't see an image unless it opens the file, so "describe this screenshot" needs a tool call, unlike Claude.
- **What to do:** expect it, and don't send Codex image bytes on Lokkit's own: native image input for Codex is out of M11a's scope. A folder or file reaches both agents the same way.
- **Source:** `src/app/main/codex.ts`, `src/app/main/attachments.ts` (`sentText`, `attachmentNote`); `codex.test.ts` ("M11a T4: Codex gets attachments as the note's paths …").

### The Composer's field isn't a textarea: the browser must not edit it

- **What goes wrong:** since M11b the field is a contentEditable drawn by React from the draft. Any edit the browser makes on its own (typing, a spelling fix, a drag within the field, a paste, an IME's text) changes the DOM behind React's back, and the next render duplicates or drops text, or splits a pill.
- **What to do:** keep every edit in `draft.ts`. The field cancels each `beforeinput` and applies it to the draft; an `input` event that still arrives draws the field again from the draft. An IME is the one exception: it composes untouched, its text joins the draft at `compositionend`, and the field is rebuilt (its `key` changes) and refocused. Paste and drop read `text/plain` only.
- **Source:** `src/app/renderer/Chat.tsx` (the Composer's `input` handler, `epoch`), `src/app/renderer/draft.ts`; `chat.test.ts` ("M11b T6: the field's guards in source: …"), `test/ui/composer/held.js` (the CDP IME checks).

### A closing dialog gives the Composer focus without a caret

- **What goes wrong:** when a native `<dialog>` closes, Chromium focuses what had focus before, but doesn't put the selection back. After a dialog with a text field, the Composer showed its ring and lost what was typed, while Enter still sent (L15).
- **What to do:** the Composer's `onFocus` puts the caret back when the selection isn't in the field.
- **Edit → Undo and Redo** need the same care (L16): Electron's roles undo the browser's history, which holds nothing of the Composer's. The menu sends `undo` or `redo` to the page, and `editStep` gives the focused field a `beforeinput` first. Don't put `role: "editMenu"` back.
- **Source:** `Composer` and `editStep` in `src/app/renderer/Chat.tsx`; `test/ui/composer/edit.js`.

### A percentage height cap still applies after its box moves into a scrolling panel

- **What goes wrong:** `.review-actions` (since 2026-12-28 the worker window's foot bar, `.worker-foot`) had `max-height: 40%` and its own scroll, from when the review filled the centre column. In the WorkerModal's panel, which scrolls as a whole, the review is as tall as its content, and Chromium still applies the 40% to that height. The space for the whole action area stays reserved, so in a short review the box was cut off over an empty band (103 px in the test). In a long review 40% is more than the actions need, so nothing shows (L43).
- **What to do:** when a component moves from a pane of fixed height into one that scrolls, remove its percentage heights and inner scrolls. Test it with little content as well as much.
- **Source:** `.review-actions` in `src/app/renderer/app.css`, now `.worker-foot`; `test/ui/composer/offers.js` ("one scroll, no empty band"); `WorkerModal.test.ts` ("worker window: WorkerBody is a scrolling area and a bar with no height cap or scroll of its own; the tab panel no longer scrolls").

### A helper App calls while rendering reads a `const` declared below the call

- **What goes wrong:** `App` builds the WorkerModal with `renderWorker(…)` during render. When `agentWords` and `detailsOf`, two `const` arrow functions it calls, were declared after that call, every open window threw "Cannot access … before initialization" (the temporal dead zone) and drew nothing. Type checks and static renders of the parts don't catch it: only rendering `App` with a window open does.
- **What to do:** declare every `const` a render-time helper reads above the first call, as `agentWords` and `detailsOf` sit above `const workerModal` in `App.tsx`. After moving code in `App`, open a worker window in the browser checks.
- **Source:** `App.tsx` (`const workerModal = modal && renderWorker(…)`); `test/ui/composer/window.js` (each window state at 900×600 and 1440×900).

### Playwright's role queries skip a closed popover's buttons

- **What goes wrong:** the actions in "…" sit in a `popover` that is hidden until opened. `getByRole("button", …)` skips hidden elements, so a check that looks for an action there finds nothing and waits until it times out.
- **What to do:** open "…" first, or find the row by class and text: `locator(".worker-act", { hasText })`.
- **Source:** `test/ui/composer/window.js` and `sessions.js` (the "…" rows).

### Focus can't go back to a pill's button until the preview has left the page

- **What goes wrong:** closing the object preview and focusing its pill's button in the same handler leaves focus on the page's body: the modal `<dialog>` is still in the top layer when `focus()` runs, and its removal takes focus with it.
- **What to do:** set the preview to closed, and focus the button in an effect that runs after the dialog has unmounted.
- **Source:** `src/app/renderer/Chat.tsx` (the Composer's `opener` effect); `test/ui/composer/held.js` ("focus back on pill button").

### An agent reads a skill's file after Lokkit checked it

- **What goes wrong:** Lokkit checks a skill's file and its digest at send, and the question binds the user's yes to that content. The agent reads the file only when it follows the request, so a change in between isn't caught, and an agent may also ignore the request's order.
- **What to do:** promise one ordered request, not its execution. Don't add a second read of the skill for the agent: the body would be stale against the file in the same way and the prompt larger. Live checks §26 SK5 and SK6.
- **Source:** `src/app/main/sessions.ts` (`sendParts`, `#confirmSkills`), `src/app/main/skills.ts` (`skillDigest`, `promptText`); [ADR-0034](decisions/ADR-0034-skills-and-lokkit-objects-in-a-message.md) (Consequences).

### A project skill asks again after a switch or a restart

- **What goes wrong:** a yes to a project skill lives only in the session's memory. A switch to the other agent starts a fresh session ([ADR-0024](decisions/ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md)), and quitting Lokkit ends every session, so the same unchanged skill asks again.
- **What to do:** expect it. Don't save grants: a saved yes would outlive the content the user saw, and the data folder would gain a record agents can read.
- **Source:** `src/app/main/sessions.ts` (`Session.skillGrants`); `sessions.test.ts` ("M11b T4: a project skill asks the owner once per session, …").

### An inline-block with hidden overflow sits on its bottom edge

- **What goes wrong:** a pill's name is cut with `overflow: hidden` on an inline-block, and such a box's baseline is its bottom margin edge, so the name sat above or below the words around it, by the font's descent, depending on `vertical-align`.
- **What to do:** make the pill itself the inline-block on the text's baseline, so the cut name aligns inside the pill's own caption line (`.inline-pill`, `.inline-pill-name`).
- **Source:** `src/app/renderer/app.css` (M11b).

### Codex can answer a command and finish its turn in one read

- **What goes wrong:** `runCommand` awaits Codex's answer to `thread/compact/start`, then sends the "running" row. When the answer and the whole turn (`turn/started`, the item, `turn/completed`) arrive in one read, the line parser handles them all before the await resumes. The run has already ended, so the window got "done" with no "running". The full suite showed it only under load, about once in a dozen runs.
- **What to do:** the command row sends "running" before any end state that comes first, once (`RunningCommand.shown`). Don't move "running" before the request instead: a run Codex refuses must leave no row. Claude Code's run sends "running" before its dispatch, so it can't race.
- **Source:** `src/app/main/codex.ts` (`commandRow`, `runCommand`); `codex.test.ts` ("M11c T8: Codex answering /compact and finishing its turn in one read …", the fake server's `onechunk`).

### Codex's review answer names the wrong turn for Stop

- **What goes wrong:** `review/start` answers with a `turn.id` that isn't the running turn's, so `turn/interrupt` with it does nothing (R4).
- **What to do:** take the id from `turn/started`, as a normal turn does. A Stop, or a command's time limit, that comes before the turn has an id is kept: `interruptLate` interrupts once `turn/started` (or a turn's answer) names it. Without that, an early Stop interrupted nothing and a second Stop was ignored.
- **Source:** `src/app/main/codex.ts` (`runCommand`, `stop`, `interruptLate`); `codex.test.ts` ("M11c T3: Stop during a review interrupts the turn turn/started named …", "M11c T9: a Stop that lands before turn/started …"); `spike/chat/CHECKLIST.md` (R4).

### A slash-leading message to Claude Code skips the CLI's turn-start attachments

- **What goes wrong:** a message whose first non-space character is `/` goes with `client_composed: true`, so the CLI doesn't dispatch it as a command and the model gets it as written. The SDK documents that such a turn also skips the CLI's turn-start attachment pass (nested CLAUDE.md and rules files, skill listings, reminders) until its first tool call.
- **What to do:** keep `client_composed` to slash-leading text only (`slashLeading`); every other message keeps normal delivery. Don't drop it to get the attachments back: a typed `/compact` would then run.
- **Source:** `src/app/main/commands.ts` (`slashLeading`), `src/app/main/claude.ts`; `claude.test.ts` ("M11c T3: typed text that would dispatch goes with client_composed, …"); `spike/chat/CHECKLIST.md` (P20a–P20e).

### A user's command named like one of Lokkit's hides it

- **What goes wrong:** Claude Code dispatches `/name` to whichever command owns the name, and a user's, project's, plugin's or MCP command can share a builtin's name or alias. Lokkit then offers its command no more: `/context` disappears from the list in that session.
- **What to do:** expect it; it fails closed on purpose. Don't send `/name` past a shadow, and don't trust a listing without `builtin` markers (an older CLI): it offers none. Live check §27 CM10.
- **Source:** `src/app/main/commands.ts` (`claudeCommands`); `claude.test.ts` ("M11c T3: alias shadowing fails closed: …").

### No lock spans Lokkit and an outside editor

- **What goes wrong:** Lokkit's changes to snippets run one at a time and compare the content revision first, but an editor outside Lokkit doesn't take Lokkit's queue. An outside write between the check and Lokkit's rename can still be replaced. An editor that writes in place, not by rename, can be read half-written.
- **What to do:** promise conflict detection, not atomic cross-editor locking. Keep the window from naming a path: every change goes by name and the revision it read. Keep Save a Copy and `.deleted`, so a lost race still leaves the other text recoverable.
- **Source:** `src/app/main/snippets.ts`; `snippets.test.ts` ("M11c T4: external edit and delete: …", "two windows at once: …"); [ADR-0035](decisions/ADR-0035-native-agent-commands-and-personal-snippets.md) (Consequences).

### A failing driver test can hang `npm test` with no failure printed

- **What goes wrong:** `claude.test.ts` and `codex.test.ts` start a fake agent per test and close it as the test's last step. A failed assertion skips the close, the child process keeps the test runner alive, and `npm test` (no `--test-force-exit`) waits forever. The output stops before the file instead of naming the failure.
- **What to do:** when the suite stalls, run the file with `--test-force-exit`, several copies at once if it only fails under load, and read the failure.
- **Source:** `src/app/main/codex.test.ts` (`run`); `package.json` (`test`).

### Chromium closes a dialog on a repeated Escape, whatever `onCancel` says

- **What goes wrong:** a page can refuse a `<dialog>`'s Escape only so many times without a new click or key press, and Escape itself doesn't count. On a fresh page the third Escape in a row still sent `cancel`, but `preventDefault()` did nothing: the dialog closed while React still had it open. The snippets dialog (until 2026-12-28) then stayed hidden with unsaved edits in it, and no menu item could show it again.
- **What to do:** a dialog that can refuse to close handles `onClose` too, and calls `showModal()` again while it should be open, then restores focus. A dialog whose `onCancel` always closes it in the parent doesn't need this. Test with several Escapes in a row on a fresh page: after many clicks more of them can be refused, and the bug hides.
- **Source:** `src/app/renderer/Chat.tsx` (`CommandPrompt`); `test/ui/composer/snippets.js` ("running prompt outlasts Escape").

### VoiceOver is read from its caption panel, and stays switched on after it quits

- **What goes wrong:**
  - The caption panel's text isn't in VoiceOver's accessibility tree, and AppleScript's "last phrase" hangs.
  - An announcement waits until VoiceOver has read the focused field. With the Composer focused that took about 14 s, so an 11 s listen missed "/compact failed." and looked like a failure.
  - After VoiceOver quits, `voiceOverOnOffKey` (`com.apple.universalaccess`) can still read 1, with its switch in System Settings on. It may then start again at the next login (not tested).
  - A shell can't write that domain: `defaults write` answers "Could not write domain".
- **What to do:**
  - Start `/System/Library/CoreServices/VoiceOver.app` and press "Use VoiceOver" in its first dialog.
  - Capture only the panel's window (600×110 points, owner VoiceOver) with `screencapture -x -o -l <window id>`, several times a second for 30 s, and read the pictures with text recognition.
  - Reach a pill's button with the VoiceOver cursor: ⌃⌥⇧↓ into the field, then ⌃⌥←. Tab skips it.
  - Afterwards, turn off the switch in System Settings → Accessibility → VoiceOver, and check with `defaults read com.apple.universalaccess voiceOverOnOffKey`. Reduce transparency is set the same way, under Display.
- **Source:** §28.3 of the [live-session checklist](../checklists/live-sessions.md) (LV12, GL8), macOS 26.6.2.

### Claude Code's installer doesn't put `claude` on PATH

- **What goes wrong:** the installer puts `claude` at `~/.local/bin/claude` and doesn't change PATH. On a new Mac a login shell has no `~/.local/bin` on its PATH, so Lokkit could read the shell's PATH again and still not find it. Codex's installer uses the same folder, but edits `~/.zprofile`.
- **What to do:** keep `~/.local/bin` at the end of the PATH Lokkit searches (`searchPath`), and don't take "not on PATH" to mean "not installed".
- **Source:** Claude Code's install troubleshooting page (read 2026-12-26); `src/app/main/policy.ts` (`searchPath`); `api.test.ts`.

### Apple's `git` can open an install window

- **What goes wrong:** `/usr/bin/git` is on every Mac, but without the developer tools it's only a stand-in, and running it opens Apple's window to install them. A background check would then open a window nobody asked for. Likely, not tested: no Mac without the tools was at hand.
- **What to do:** when `git` on PATH is Apple's own, ask `xcode-select -p` first, and don't run git if that fails. `Git.buildNeeds` does.
- **Source:** `src/app/main/git.ts` (`#hasTools`); `git.test.ts`, with the missing tools faked.

### A modal dialog inside a hidden element freezes the page

- **What goes wrong:** `showModal()` works inside an element with `hidden`. The dialog is open but has no size, and everything outside it is inert, so nothing on the page can be clicked or focused. Welcome and agents over a project hides the app, where its dialogs live, and so does Settings.
- **What to do:** show the app before anything opens a dialog in it. `onCommand` in `App.tsx` closes either screen first, with `flushSync`, for every menu command but Undo and Redo.
- **Source:** checked in WebKit on 2026-12-26; `src/app/renderer/App.tsx` (`onCommand`); `test/ui/composer/setup.js` ("Save as Snippet… leaves it, for Settings"), `settings.js` ("another command shows the project first").

### Packager also picks up an icon file with the same name

- **What goes wrong:** for each format it needs, `.icon` and `.icns`, `@electron/packager` takes the first icon it was given and tries that name with the other extension. With `Lokkit.icns` next to `Lokkit.icon`, passing only the `.icns` still builds the `.icon` in, and needs Xcode for it.
- **What to do:** keep the names different (`Lokkit.icon`, `Lokkit-legacy.icns`) and pass both.
- **Source:** `node_modules/@electron/packager/dist/platform.js` (`normalizeIconExtension`), 20.3.1; `scripts/package.ts` (`ICONS`); `test/package.test.ts`.

### A `pBBk` bookmark in the DMG's layout file can hide its picture

- **What goes wrong** (reported by other projects, not seen here): since macOS 26.2, Finder may show no background picture when the DMG's `.DS_Store` holds a `pBBk` bookmark.
- **What to do:** make `assets/dmg/DS_Store` with `dmgbuild` 1.6.7, which writes none. A test refuses a file that has one.
- **Source:** `assets/dmg/layout.py`; `test/package.test.ts` ("… has no pBBk bookmark"), 2026-12-31.

### The DMG's layout file knows its picture by name

- **What goes wrong:** the saved layout file finds the picture through the volume's name, `Lokkit`, and its path, `/.background.tiff`, and it places the icons by their names. Both names are in the file's bytes. After a rename in `scripts/package.ts` alone, nothing fails while packaging, but Finder has no picture or place to match.
- **What to do:** change a name in `scripts/package.ts` and `assets/dmg/layout.py` together, and make the layout file again ([dev-workflow](dev-workflow.md#packaging-m6)). Tests hold both sides.
- **Source:** the bytes of `assets/dmg/DS_Store`; `dmgArgs` in `scripts/package.ts`; `test/package.test.ts`, 2026-12-31.

### `sips` and `tiffutil` can spoil the DMG's Retina picture

All seen here on macOS 26.6.2 (2026-12-31).

- **Blurred:** `sips --resampleWidth 1280` draws the SVG at 640 and stretches it. Render a copy of the SVG whose `width` and `height` are doubled, with the same `viewBox`.
- **Oversized:** `tiffutil -cathidpicheck` left the 1280 px picture at 72 dpi, also when it was set to 144 before. It then counts as a picture twice the size, not as the Retina one. Set 144 dpi with `sips`, and join with `tiffutil -cat`.
- **The wrong font:** `sips` draws `system-ui` and `-apple-system` as Helvetica. Name the font `.SF NS`.
- **Too heavy:** with `.SF NS`, `sips` draws `font-weight` 600 as macOS's Heavy. 510 to 530 come out as Semibold, so the SVG says 520.
- **No picture:** `sips` refuses an SVG with `--` inside a comment, so token names there have no dashes in front.
- **Source:** `assets/dmg/background.svg`; [dev-workflow](dev-workflow.md#packaging-m6).

### Codex's app-server answers nothing before `initialize`

- **What goes wrong:** a request sent first, such as `account/rateLimits/read`, gets no useful answer, so a read waits for its time limit.
- **What to do:** send `initialize`, wait for its answer, send `initialized`, then ask. No thread is needed for the plan limits. On an API key Codex refuses with "chatgpt authentication required…", which means no plan limits; when signed out it says "codex account authentication required…", which is a failure.
- **Source:** live probes of Codex 0.179.0 on 2026-12-26; `src/app/main/codex.ts` (`readCodexUsage`); `codex.test.ts`.

### Both providers report the share used, not what is left

- **What goes wrong:** Claude Code's `utilization` and Codex's `usedPercent` count up to 100, as `/usage` and `/status` show them. The Usage panel shows what is left, so a number passed through unchanged would read the wrong way round.
- **What to do:** go through `usageLimit` in `policy.ts`, the only place that turns one into the other. Name a Codex window by `windowDurationMins`, never by `primary` or `secondary`. Codex's `resetsAt` is in seconds, Claude Code's `resets_at` an ISO time.
- **Source:** live probes of Claude Code 2.1.357 and Codex 0.179.0 on 2026-12-26; `policy.test.ts`.

### Claude Code's usage call is experimental

- **What goes wrong:** the Agent SDK names it `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`. An SDK or CLI update can rename it, remove it or change its answer.
- **What to do:** keep its one call in `readClaudeUsage`. A missing method or an unknown shape makes the row say "Couldn't read limits", and conversations go on. When you raise the pinned SDK version (0.3.346), check the method in `sdk.d.ts` and run U1 of the [live-session checklist](../checklists/live-sessions.md).
- **Source:** `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`; `src/app/main/claude.ts`; `claude.test.ts`.

### Escape with the pointer on an icon still reaches the field

- **What goes wrong:** a tooltip has to hide on Escape. With the pointer on an icon and the focus in the message field, the key goes to the field, where Escape stops the agent; in the worker window it closes the window. A handler on the button never sees it.
- **What to do:** keep the one `keydown` listener on the window, in the capture phase (`onTooltipKey`). While a tooltip is open it hides it and stops the key there; the next Escape does what it always does. It lets an Escape that ends an IME composition through.
- **Source:** `src/app/renderer/Icon.tsx`; `Icon.test.ts`; `test/ui/composer/icons.js` ("Escape hides only the tooltip", "Escape leaves the window open").

### The strong fill can't be seen on a light float pane

- **What goes wrong:** `--glass-fill-strong` marks what is selected on a column. In light mode a float pane is almost white already, so the same fill there is white on white, and the selected row looks like the others.
- **What to do:** on a float pane use `--float-selected` and `--float-hover`, which darken in light mode and lighten in dark. The chosen row also has a check and a heavier weight, so it never rests on the fill alone.
- **Source:** `src/app/renderer/tokens.css`; `.agent-option` in `src/app/renderer/app.css`; `tokens.test.ts`.

### A note has no plan id

- **What goes wrong:** a note carries only the `thread` that saved it, so nothing in the note says which plan it belongs to.
- **What to do:** use `notesByPlan` in `work.ts`: a Build's thread gives that Build's plan; a planner's gives its latest plan, so the notes move with a revision; any other note is listed under "Notes without a plan", with its conversation's name.
- **Source:** `src/app/renderer/work.ts`; `work.test.ts`.

### A model limit's name may match no model

- **What goes wrong:** a limit for one model carries the provider's own name for it, which may not be the label or id in that agent's model list. The limit then never counts for the model in use, and shows only in the expanded Usage row.
- **What to do:** leave it so: it's the safe way to fail. `limitApplies` compares the words of the name with the model's label and id. Don't add a list of names; M5 in §33 of the [live-session checklist](../checklists/live-sessions.md) writes down the real ones.
- **Source:** `src/app/renderer/UsagePanel.tsx` (`limitApplies`); `UsagePanel.test.ts`.

### `BrowserWindow.fromWebContents` gives every tab the same window

- **History (project tabs, 2026-12-27):** each project is a `WebContentsView` in the one window.
- **What goes wrong:** for any project view's page, `fromWebContents` returns the shared window. A sender check by window would pass every tab as the same owner, and one project could reach another's sessions ([invariant 10](invariants.md)).
- **What to do:** look the tab up by `event.sender.id` (`senderTab`, `Tabs.bySender`). A test fails if `main.ts` names `fromWebContents`, `senderWindow` or `getAllWindows`.
- **Source:** `docs/design/reference/project-tabs/README.md`, section 4; `src/app/main/main.ts` (`senderTab`); `src/app/main/policy.test.ts`.

### A hidden page's timers slow down, and its frames stop

- **What goes wrong:** in a hidden view, or a view in a hidden window, timers ran about once a second and `requestAnimationFrame` stopped. IPC to and from it still arrived.
- **What to do:** a page reports its tab state from a React effect when the state changes, never from a timer or a frame (`tabReport` in `work.ts`, the report effect in `App.tsx`). Usage reads again when its page is shown (`whenShown` in `UsagePanel.tsx`).
- **Source:** `docs/design/reference/project-tabs/README.md`, section 4; `src/app/renderer/App.test.ts`; `UsagePanel.test.ts`.

### Hiding or loading a view leaves nothing focused

- **What goes wrong:** hiding the view that had the focus left nothing focused, and loading a page in a new, hidden view took the focus from the view in use.
- **What to do:** focus the selected view again after a select, a hide and a load, and only while the window is focused, so a tab that comes back doesn't take the keyboard (`focusSelected` in `src/app/main/main.ts`).
- **Source:** `docs/design/reference/project-tabs/README.md`, section 4; `src/app/main/main.ts` (`focusSelected`).

### Views keep their size when the window is resized

- **What goes wrong:** a `WebContentsView` keeps the bounds it was given; resizing the window doesn't resize it.
- **What to do:** set every shown view's bounds on `resize`, and when the selection or the full-screen state changes (`layout` in `src/app/main/main.ts`).
- **Source:** `docs/design/reference/project-tabs/README.md`, section 4; `src/app/main/main.ts` (`layout`).

### `removeChildView` leaves the view's page running

- **What goes wrong:** removing a view from the window, or destroying the window, kept its page alive, with its scripts and IPC.
- **What to do:** after `removeChildView`, call `webContents.close()` yourself (`closeView` and `closeOverlay` in `src/app/main/main.ts`). A test pins the pair.
- **Source:** `docs/design/reference/project-tabs/README.md`, section 4; `src/app/main/policy.test.ts`.

### Codex's add and delete diffs are plain content

- **What goes wrong:** a Codex file change of kind `add` (and, by analogy, `delete`) sends the file's content as its `diff`, with no `@@` header. Drawn as a diff, a content line that starts with `- ` or `+ ` (a Markdown list) looks like a removed or added line.
- **What to do:** `changeDiff` in `src/app/main/codex.ts` turns an add or a delete with no `@@` line into one hunk with signs (`@@ -0,0 +1,N @@` or `@@ -1,N +0,0 @@`); an update is sent as it came. The delete's form is unobserved; live check CP1 ([§35](../checklists/live-sessions.md)) deletes one.
- **Source:** `src/app/main/codex.test.ts` ("a Codex add and delete become one hunk…"); plan assumption A2.

### Inside a hunk, count lines; never look for `---`

- **What goes wrong:** a removed line whose text starts with `-- ` (a SQL comment, a Markdown rule) reads as `--- …`, so a reader that splits files at `---` cuts a file in two and numbers the rest wrongly.
- **What to do:** `readDiff` in `src/app/renderer/previewText.ts` counts each hunk's old and new lines from its `@@` header, and treats `---` as a file header only once both counts are used up.
- **Source:** `src/app/renderer/previewText.test.ts` ("two hunks have 'N unchanged lines'…; several files split at --- only outside a hunk").

### Claude Code's history has no `tool_use_result`

- **What goes wrong:** a live Edit or Write result carries `structuredPatch` in the message's `tool_use_result`, but the history Claude Code replays doesn't, so a driver that needs it draws nothing for a replayed edit.
- **What to do:** `patchOf` in `src/app/main/claude.ts` uses `tool_use_result` only when the message has exactly one `tool_result`, and otherwise keeps today's text. A saved conversation reads its diffs from Lokkit's own log.
- **Source:** `src/app/main/claude.test.ts` ("replayed history has no tool_use_result…", "…two results in one message, keeps today's text").

### Codex's shell wrappers mix quote styles

- **What goes wrong:** Codex reports a command inside its shell, as `/bin/zsh -lc 'ls -la'`, `/bin/bash -c pwd` or a script of adjacent single-quoted, double-quoted and plain chunks. Removing the wrapper with a pattern gets the quoting wrong, and a wrong unwrap puts a different command on the clipboard.
- **What to do:** `unwrapShell` in `src/app/main/codex.ts` splits POSIX words and unwraps only an absolute `sh`, `bash` or `zsh`, then `-lc` or `-c`, then one script; a `$` or backtick in double quotes, an unbalanced quote or any other form keeps the command as sent.
- **Source:** `src/app/main/codex.test.ts` ("unwrapShell removes only Codex's exact shell wrapper, and keeps anything else as sent").

### `execCommand("copy")` is deprecated

- **What goes wrong:** Copy uses `document.execCommand("copy")` with a copy listener (`copyText` in `src/app/renderer/Preview.tsx`), which the web platform marks deprecated. `navigator.clipboard` isn't a way out: `main.ts` refuses every web permission.
- **What to do:** keep `copyText` the only copy path. If Electron drops `execCommand`, the replacement is a checked main-process `copy:text` channel, which loosens a deliberate rule (`copy:command` writes only named commands), so it needs Peter's approval before it's built.
- **Source:** `src/app/renderer/chat.test.ts` ("copying goes only through copyText's execCommand, never navigator.clipboard"); `src/app/main/main.ts` (`setPermissionRequestHandler`, `copy:command`); plan risk R1.

### File names that differ only by case clash on macOS

- **What goes wrong:** macOS's disk is case-insensitive by default, so two files whose names differ only by case, such as `preview.ts` and `Preview.tsx`, overwrite each other.
- **What to do:** give a pure module a different name from its component (`previewText.ts` beside `Preview.tsx`).
- **Source:** the project tabs Build; plan risk R8.

### A crashed page never says its agents ended

- **What goes wrong:** a tab's state is its page's last report. When the page crashes, the server ends its sessions, but no page is left to report it, so the tab would read "working" for good, and Keep the Mac awake would never let go.
- **What to do:** `render-process-gone` in `src/app/main/main.ts` calls `Tabs.crashed`. Anything new that main decides from `TabReport` needs the same case.
- **Source:** `src/app/main/tabs.test.ts` ("Keep the Mac awake: one blocker at most, …").

### A setting saved whole loses the click before it

- **What goes wrong:** `quiet` is saved as one list. A second switch clicked before the first is saved sends a list made from the old value, and undoes the first.
- **What to do:** queue the saves, and build each from the last answer, as `NotificationsSection` and `DefaultsSection` in `src/app/renderer/Settings.tsx` do.
- **Source:** `test/ui/composer/settings.js` ("two switched before the first saved: both are kept").

### `safeStorage` ties keys to the app's signature

- **What goes wrong** (expected, not seen yet): Electron's `safeStorage` keeps its encryption key in the login keychain, and macOS ties access to the app's signature. Lokkit's builds are ad-hoc signed, and an ad-hoc signature changes with every build, so after an update macOS may ask for the password, or Lokkit may not be able to read what it encrypted before. `npm start` runs as Electron, not as Lokkit, so its keys are apart.
- **What was checked:** Lokkit's side, with a fake `safeStorage`: not available, unreadable and working (2026-12-28). **Not checked:** the keychain prompt, `npm start` and the packaged app before and after an update. They are in checklist §37, and replacing an installed v0.1.0 is DM5 in §46.
- **What to do:** never treat a key that can't be read as a crash or as empty: the server stays out, and its row asks for the key again (`KEY_UNREADABLE`). Use only the async calls; the older ones block the main process, and Electron plans to remove them in 46.
- **Source:** `src/app/main/policy.ts` (`encryptSecret`, `decryptSecret`); `src/app/main/api.test.ts` ("rule 6: …"); `scripts/package.ts`; [ADR-0045](decisions/ADR-0045-servers-are-on-per-project-or-for-all-and-their-keys-are-encrypted.md).

### Codex's reload starts servers written into its settings since the launch

- **What goes wrong:** `config/mcpServer/reload` reads Codex's settings again. It keeps what the thread turned off and restarts only what isn't running, but it also starts a server added to `config.toml` after the thread started. Something other than the user could have written it, and rule 2 allows no server without the user's click.
- **What to do:** before a reload, list Codex's servers for the session's folder again (`listCodexServers`), and reload only if the list is the one from the launch (`#retryServers` in `sessions.ts`). Otherwise skip the retry; the next launch turns the new one off by name.
- **Source:** probed offline on Codex 0.179.0 (2026-12-28), not on 0.175.0; `src/app/main/sessions.test.ts` ("a server that only failed is asked for again at a message, which doesn't wait; Codex only while its own list is as it was").

### A session can hold an agent that has already ended

- **What goes wrong:** while an agent is started again for changed servers, and after that failed, a session has a `driver` whose process is gone. Its pid may belong to something else by then, and `driver` being set no longer means an agent runs.
- **What to do:** `#terminate` does nothing for a session that is `gone`. Anything new that sends to an agent goes through `#queue` and `#freshen` first, and anything that calls the driver while `restarting` refuses (`RESTARTING`).
- **Source:** `src/app/main/sessions.test.ts` ("servers changed since the launch: when the agent doesn't start again, …", "…: a close, a reload or a quit during the restart …").

### A field focused a frame late takes what is typed

- **What goes wrong:** a new row's field focused in `requestAnimationFrame` gets the focus after the user, or a test, has moved on, and a key meant for "Value" lands in "Variable name", in plain sight.
- **What to do:** focus as the field mounts (`autoFocus`), or in the same event for one that is there already.
- **Source:** `test/ui/composer/shots-settings.js` (`server-add-key`); `ServerForm` in `src/app/renderer/SettingsConnections.tsx`.

### claude.ai connectors appear late, and "none pending" is true before the first one

- **What goes wrong:** right after Claude Code starts, `mcpServerStatus()` lists no connector and nothing pending. Connectors appear at 0.6 to 0.9 s, all pending, and settle by 2.4 s (20 connectors, 2026-12-28). A read that stops at "none pending" finds none.
- **What to do:** wait until one is listed and none is pending, and take none for an answer only after 5 s (`readConnectors`, `CONNECTOR_READ`). An API key in the environment also lists none, so read the kind of sign-in first (`claudeAccount`).
- **Source:** live reads with Claude Code 2.1.358; `src/app/main/claude.test.ts` ("connectors: late ones are waited for until none is connecting; …").

### A connector passed to a session says `source: "dynamic"`

- **What goes wrong:** listed from the account, a connector's `source` is `claudeai`. The same one passed in `mcpServers` reports `dynamic`, so a check for `claudeai` finds none of a session's connectors.
- **What to do:** in a session, match a status by the name Lokkit passed (`checkServers` in `claude.ts`). Only the listing reads `source`.
- **Source:** probed on 2026-12-28 with Claude Code 2.1.358, no message sent ([ADR-0045](decisions/ADR-0045-servers-are-on-per-project-or-for-all-and-their-keys-are-encrypted.md)).

### An email call with a `draftId` doesn't hold the email

- **What goes wrong:** Gmail's `send_message` can send a saved draft by its id. The call then has no text, or other text than the draft's, so a card built from it would show the user something else than what goes out.
- **What to do:** decline it with no card, and ask the agent for the whole email in the call (`emailCard`, `DRAFT_EMAIL`). Treat any new field that points at content elsewhere the same way.
- **Source:** the tool's definition, read on 2026-12-28 and never called; `src/app/main/claude.test.ts` ("invariant 1: a saved draft, an email too long to show, …").

### Claude Code's sign-in calls for MCP servers aren't documented

- **What goes wrong:** `mcpAuthenticate` and `mcpClearAuth` are in the Agent SDK's code, but not in its types or docs. An update of the SDK, or of the user's Claude Code, can drop or change them. `claude mcp login` is no way round for a server added in Lokkit: it only knows those in Claude Code's own settings.
- **What to do:** keep both calls in the one place that has them (`auth` in `claudeSignIn`), where a missing one reads as `CantSignIn` and never as a crash. **At each update of the SDK or Claude Code,** check that:
  - a server that needs a sign-in has the status `needs-auth`;
  - `mcpAuthenticate(name)` answers with `authUrl`, and the status becomes `connected` after the browser is done;
  - `mcpClearAuth(name)` brings `needs-auth` back;
  - a Claude Code without them says "unsupported control request".
- **Source:** live on Claude Code 2.1.358 with the fake server (`test/fakes/mcp-server.ts`), 2026-12-28; `src/app/main/claude.test.ts` ("sign-in, Claude Code: …"); [ADR-0045](decisions/ADR-0045-servers-are-on-per-project-or-for-all-and-their-keys-are-encrypted.md).

### Codex says a server needs a sign-in in words only

- **What goes wrong:** in a session, a server the user never signed in to is `failed` in `mcpServer/startupStatus/updated`, with `failureReason: null`. Only its error says why: "The ‹name› MCP server is not logged in. Run `codex mcp login ‹name›`." One whose sign-in ran out has `failureReason: "reauthenticationRequired"`. Read as plain failures, both would show "Didn't start". In `mcpServerStatus/list`, one that ran out still has `authStatus: "oAuth"`; only `runtimeStatus: "authenticationRequired"` tells.
- **What to do:** read all of them (the `startupStatus` handler and `codexSignIn` in `codex.ts`). **At each Codex update,** check those words, that reason, both states and `mcpServer/oauthLogin/completed`. Also check that `codex mcp logout` still takes the server's address through `-c` (`codexLogoutCommand`), which Codex's help calls deprecated: no other way was found to sign out of a server that isn't in Codex's own settings. If the words change, the chat's line is missing and the row says "Didn't start"; Settings still finds the need by its own check.
- **Source:** probed on Codex 0.179.0 with the fake server, no message sent, 2026-12-28; not on 0.175.0; `src/app/main/codex.test.ts` ("the user's servers: …", "sign-in, Codex: …").

### Claude Code can't say whether a server it reached wanted a sign-in

- **What goes wrong:** a server that is open to all and one the user is signed in to are both `connected`, so an open server looks signed in to.
- **What to do:** when either agent finds a server added in Lokkit open, show no sign-in for it: both reach the same address, and Codex can tell (`agentSignIns` in `SettingsConnections.tsx`). With Claude Code alone, an open server shows as signed in. A session that reaches a server only forgets a "needed" (`SignIns.heard`).
- **Source:** `src/app/main/signins.test.ts` ("status: …"); `src/app/renderer/SettingsConnections.test.ts`.

### `git branch -d` compares with the branch where it runs

- **What goes wrong:** `git branch -d` deletes a branch only if the branch checked out where it runs contains it. Run in the project folder, it refuses a piece that is merged into its feature's branch alone.
- **What to do:** run it in the folder that has the branch it was merged into: the feature's folder for a piece, the project folder for a whole feature. Don't reach for `-D`: the refusal is what protects work that isn't merged.
- **Source:** tried in a scratch repository on git 2.51.1, 2026-12-30; `src/app/main/git.ts` (`deleteBranch`); `src/app/main/git.test.ts` ("a feature's deleted folder is made again on its branch with the git directory it had, and a merged branch goes from there").

### More than a branch of the same name blocks a new branch

- **What goes wrong:** a tag of that name, a branch below it (`trip-planner/map` blocks `trip-planner`), or a name git reads as a commit, such as `head` on a Mac's disk, makes `git worktree add -b` fail or leaves a name that means two things.
- **What to do:** ask both ways first, as `nameTaken` in `src/app/main/git.ts` does: `rev-parse --verify` for anything of that name, and `for-each-ref` for a branch below it. A branch can still appear before git runs, so a failed start removes only what it made itself.
- **Source:** tried in a scratch repository on git 2.51.1, 2026-12-30; `src/app/main/git.test.ts` ("a feature's branch can have only a name git finds nothing under, and no branch lies below it").

### An agent's saved conversation belongs to the folder it ran in

- **What goes wrong:** a planner of a large feature runs in the feature's folder. Once that folder is gone, its CLI conversation can't be continued in the project folder.
- **What to do:** end the planners before the folder goes, forget their CLI conversations in the same write as the merge, and start the next one from Lokkit's own record. `folder` in `src/app/main/sessions.ts` is the one place that decides where a session runs.
- **Source:** `src/app/main/sessions.test.ts` ("before a feature's folder goes its planners end, in every window; opened afterwards each starts from its record in the project"); `src/app/main/store.test.ts` ("a merged piece moves the feature's branch, and the order is done only in main, in the write that forgets its planners' agents").

### An order that is done doesn't mean the code is there

- **What goes wrong:** an order without a merge is done as its Build starts. Read as "this piece is in", it started the next piece of a large feature from code that didn't have the first one yet (found and fixed on 2026-12-30).
- **What to do:** where the code matters, ask for the Build's `mergeCommit`, as `waitsFor` in `src/app/main/groups.ts` does. `pieceFinished` only says that nothing more was ordered.
- **Source:** `src/app/main/groups.test.ts` ("a large feature ordered without a merge: a piece starts once the user merged the ones it needs, not as their Builds start").

### A feature's last commit can be its last piece's

- **What goes wrong:** the last piece merges as a fast-forward, so the whole feature is at the very commit the conversation was asked about for that piece. Keyed by the commit alone, the question about the whole counted as already asked, and the feature waited for good (found and fixed on 2026-12-30).
- **What to do:** put what is asked about into the key as well as the commit (`buildKey` and `wholeKey` in `src/app/main/orders.ts`).
- **Source:** `src/app/main/line.test.ts` ("invariants 1 and 4: a whole feature is checked, tested by the conversation and merged into main once; its planners end, one notification is sent, and reverting it gives main back").

### `git fetch --prune` with a mirror setting deletes local branches

- **What goes wrong:** with `remote.<name>.fetch` set to `+refs/heads/*:refs/heads/*`, `--prune` deletes every local branch the remote doesn't have, unpushed work too. `git fetch <name>` also fetches a whole group if `remotes.<name>` is set, and each remote in it has settings of its own.
- **What to do:** before git starts, refuse a remote with a setting that writes outside `refs/remotes/`, and a name that is also a group's, as `Git.fetch` in `src/app/main/git.ts` does. Tags need `--no-tags --no-prune-tags`, or `remote.<name>.pruneTags` deletes local ones.
- **Source:** tried in scratch repositories on git 2.51.1, 2026-12-30; `src/app/main/git.test.ts` ("fetch: new, moved and deleted branches come in, and nothing else in the repository changes").

### `git fetch` runs programs that the project's settings name

- **What goes wrong:** `core.sshCommand` and `remote.<name>.uploadpack` in `.git/config` are commands, and git runs them at a fetch. An agent can write that file, so a fetch outside the data-folder rule would run an agent's program with a way into Lokkit's data ([invariant 2](invariants.md)). Turning hooks off doesn't help.
- **What to do:** start every git call that reaches a remote through `wrap`, as `Git.fetch` and `Git.push` do. Don't try to list the settings: there are many.
- **Source:** `src/app/main/git.test.ts` ("fetch: SSH gets BatchMode=yes after the user's own arguments, or as plain ssh, and nothing can ask"); `src/app/main/sandbox.test.ts` ("invariant 2: a program the project's git config names can't write inside the protected folder when Lokkit checks a remote or pushes"), which is skipped inside a Lokkit session.

### What `git fetch` started outlives it

- **What goes wrong:** ending git alone leaves its helpers running, such as SSH or the other side of a local fetch. One can stay even after a fetch that worked.
- **What to do:** start it with `detached: true` and end its whole group each time, also after success (`endGroup` in `src/app/main/codex.ts`). `execFile`'s own time limit ends only git, and it can't make a group.
- **Source:** tried on git 2.51.1, 2026-12-30; `src/app/main/git.test.ts` ("fetch: Cancel, the time limit and a fetch that ends each leave no process behind").

### `git status` and `git add` run a filter program outside the data-folder rule

- **What goes wrong:** with `filter.<name>.clean` in `.git/config` and a matching line in `.gitattributes`, `git status` runs that program on a changed file, and so does `git add`. An agent can write both files, and Lokkit's own git runs outside the rule. A commit runs `clean` too. A merge, a switch and a pull run `filter.<name>.smudge` the same way, for each file they write. **This is open:** it is older than the Git pane, which reads the status more often and, since [ADR-0053](decisions/ADR-0053-lokkit-switches-the-project-folder-when-the-user-picks-a-branch.md), switches, and since [ADR-0054](decisions/ADR-0054-lokkit-commits-pushes-and-pulls-when-the-user-clicks-it.md) commits and pulls.
- **What to do:** don't take a git call for harmless because it only reads. Closing this needs a decision of its own: turning filters off would break Git LFS, and running every git call under the rule hasn't been tried.
- **Source:** tried in a scratch repository on git 2.51.1 with hooks and fsmonitor off, 2026-12-30.

### `git switch` brings back a file the user deleted

- **What goes wrong:** with a deletion that isn't committed, and another version of that file on the other branch, git switches without a word and writes the file. The deletion is lost. git also takes a staged file whose content is already the other branch's.
- **What to do:** never rely on git's refusal alone. Ask `Git.inTheWay` first: it counts every uncommitted path that the other branch would write, change or remove.
- **Source:** tried on git 2.51.1, 2026-12-30; `src/app/main/git.test.ts` ("in the way, invariant 4: edited, staged, new, deleted and ignored files the other branch would touch, also with its own content; the others come along").

### `git switch` overwrites an ignored file

- **What goes wrong:** git counts a file that `.gitignore` names as one it may replace. If the other branch has a `.env`, a plain `git switch` writes it over the user's.
- **What to do:** pass `--no-overwrite-ignore`, and look for ignored files before git runs, as `Git.switchTo` and `Git.inTheWay` do. git's manual lists that option for `checkout`, not for `switch`; only git 2.51.1 was tried, so the look is what protects the file.
- **Source:** tried on git 2.51.1, 2026-12-30; `src/app/main/git.test.ts` ("in the way, invariant 4: …").

### A switch can stop part-way

- **What goes wrong:** when a required filter fails, such as Git LFS offline, or git runs out of time, files of both branches are left while HEAD still names the old one. The answer is an error, as it is for a refusal that changed nothing.
- **What to do:** when git's words end in "Aborting" it wrote nothing. Else compare `git status` with what it was. Put back with `git restore --source=<old commit> --staged --worktree` for the paths the old branch has, and remove only the files that nothing stood in the place of before. Compare again, and name the files if it doesn't match. Never say "nothing changed" without that look.
- **Source:** `Git.switchTo` in `src/app/main/git.ts`; `src/app/main/git.test.ts` ("switch, invariant 4: a required filter that fails stops git part-way, …", "switch: a put-back that can't work says so and names the files, and never that nothing changed", "switch: git gets a time limit of its own; …").

### Names that differ only in upper and lower case

- **What goes wrong:** a Mac's disk usually holds `Notes.md` and `notes.md` as one file, and git keeps them apart. The path a branch adds can then be a file that is already there, so "nothing has that name in git" doesn't mean that nothing is there. Branches too: with packed refs git makes `OTHER` beside `other`, which the disk can't hold as two files.
- **What to do:** ask the disk whether something stands at a path (`lstat`) before calling it new or removing it. Refuse a new branch whose name differs from another only in case.
- **Source:** `src/app/main/git.test.ts` ("in the way: not a leftover submodule folder, nor a name that differs only in case; an uncommitted one that does is", "branches: whether the typed name can be created, and why not, with packed refs"), 2026-12-30.

### A line that starts with "Lokkit:" stands in front of the user's message

- **What goes wrong:** `home.md` says that a message starting with "Lokkit:" is Lokkit's, not the user's. After a switch, the first line of the user's own message is "Lokkit: the project folder is now on ‹branch›. …". Without more, an agent could take "build it and merge it" below that line for Lokkit's words and not follow it.
- **What to do:** keep the paragraph in `src/app/prompts/home.md` that names this one line, and change it together with `branchLine` in `src/app/main/policy.ts`. Any other line put in front of a user's message needs its own words there. Whether an order counts is decided by who sent the message, never by its text.
- **Source:** `src/app/main/policy.test.ts` checks the sentence; `src/app/main/api.test.ts` ("ADR-0053, invariant 1: a switch starts no turn, shows one line in the chat, and goes with the next message, whose order still works"). With real agents: §43 of the [live-session checklist](../checklists/live-sessions.md), not run yet.

### A real merge overwrites ignored files and refuses staged ones

- **What goes wrong:** when both sides have new commits, `git merge` writes over a file that `.gitignore` names, such as `.env`, even with `--no-overwrite-ignore`. It also refuses when anything is staged, however unrelated. `merge --ff-only` does neither.
- **What to do:** never merge in the project folder for a pull. Make the merge commit with `merge-tree` and `commit-tree`, then move the branch forward to it, as `Git.pull` and `Git.pullTo` do. Look with `Git.inTheWay` first all the same: moving forward brings back a file the user deleted.
- **Source:** tried on git 2.51.1, 2026-12-30; `src/app/main/git.test.ts` ("pull, invariant 4: …").

### A push that was cut off can have arrived

- **What goes wrong:** git prints a push's status line only at the end. One that is ended before that, by Cancel, a time limit or a lost connection, prints nothing, and the remote may have the commits. A line that says `[remote failure]` doesn't tell either.
- **What to do:** never say "Nothing was sent" for it. Check the remote again and ask whether its branch holds the commit (`Git.arrived`). That check can't tell for a clone of one branch, or a push address of its own, so then say that Lokkit can't tell. Pushing the same commit again is safe. A server can still finish just after that look.
- **Source:** tried on git 2.51.1, 2026-12-30; `src/app/main/gitActions.test.ts` ("push: one that is cut off is settled by asking the remote: it had arrived, it hadn't, or nobody can tell"); `src/app/main/git.test.ts` ("arrived: …").

### `merge.autoStash` and `mergeOptions` change what a pull does

- **What goes wrong:** with `merge.autoStash`, even a move forward stashes the user's files and can leave them in conflict. `branch.<name>.mergeOptions` adds options to every merge into that branch: `--squash` leaves the branch where it was, and `-s ours` makes git forget `--ff-only` and commit a merge that drops the other side's changes. Each ends with exit code 0.
- **What to do:** pass `--no-autostash` and `--no-squash`, and clear the setting with `-c branch.<name>.mergeOptions=`. Then check that the branch is at the commit that was asked for. Exit code 0 isn't enough.
- **Source:** tried on git 2.51.1, 2026-12-30; `Git.pullTo` in `src/app/main/git.ts` and its tests in `src/app/main/git.test.ts` ("pull, invariant 4: …").

### One push can go to several places, or under another name

- **What goes wrong:** a remote can have several push addresses, and git sends to each. A mirror sends every branch. `remote.pushDefault` and `branch.<name>.pushRemote` name another remote, and a branch made from `origin/main` follows `main`, so its commits would go there. `push.followTags` adds tags.
- **What to do:** give the remote, the full commit id and `refs/heads/<name>` each time, with `--no-follow-tags`. Ask `Git.pushable` first, and push nothing where git itself would send the branch elsewhere.
- **Source:** tried on git 2.51.1, 2026-12-30; `src/app/main/git.test.ts` ("pushable: …", "push, invariant 4: …").

### Git LFS and a push without hooks

- **What goes wrong:** Git LFS uploads its files in its pre-push hook, and Lokkit runs git with hooks off. The push would work, and the remote would have pointers to files that nobody can download.
- **What to do:** look for `filter=lfs` in every `.gitattributes` of the commit, and send the user to Terminal. For any other pre-push hook, say that Lokkit doesn't run it. Husky keeps a file for each hook in `.husky/_`, so there the project's own is `.husky/pre-push`, which needn't be executable.
- **Source:** `Git.pushable` in `src/app/main/git.ts`; `src/app/main/git.test.ts` ("pushable: not with Git LFS, nor where git would send the branch elsewhere or to more places; and whether a hook of the project's own would run"), 2026-12-30.

### A git action can outlast the relay

- **What goes wrong:** the relay gives up on a tool call after 60 seconds (`REPLY_MS`) and tells the agent that nothing was saved. A push may take 10 minutes, so it could arrive after the agent was told it didn't, and the agent might ask again.
- **What to do:** answer within `GIT_ANSWER_MS` (45 seconds) with `GIT_STILL`, let the action go on, and put its end in the chat as a line, also when it is a refusal. Don't raise one limit without the other. Codex's own limit for a tool's answer wasn't measured.
- **Source:** `src/mcp/server.ts`; `git` in `src/app/main/tools.ts`; `src/app/main/tools.test.ts` ("git answers within 45 seconds: …"), 2026-12-30.

### A claim's fingerprint after a move

- **What goes wrong:** a claim keeps a print of the uncommitted files, and what differs at its end is offered as the conversation's edits. If Lokkit switches or pulls under that claim, the files the move left uncommitted differ too. Taking the whole print again after the move is no way out: it hides what the conversation edited before it.
- **What to do:** run every move under a claim through `Offers.moved`. It takes a print right before and right after, and the claim learns only what the move touched. If a print can't be read, the claim makes no offer.
- **Source:** `afterMove` in `src/app/main/offers.ts`; `src/app/main/offers.test.ts` ("git, rule 4: …"), 2026-12-30.

### Some clashes have no markers

- **What goes wrong:** a binary file that both sides changed, or one that a side deleted, is left whole by git, with no `<<<<<<<` in it. A check for markers passes, and one side wins without anyone choosing. git's own marker check also skips a file that `.gitattributes` marks as having no diff.
- **What to do:** compare each file that clashed with how git left it. One that is unchanged counts as undecided until the agent edits it, deletes it, or names it in `files`. Search for the marker's text as well as running git's check.
- **Source:** `Git.lookAtFix` in `src/app/main/git.ts`; `src/app/main/git.test.ts` ("fix, invariant 4: a clash of every kind …"), 2026-12-30.

### Agent settings files in a merge

- **What goes wrong:** Lokkit never commits an agent settings file, but a merge can't leave one out: without the other side's change, the merge commit would undo it. And an agent can edit one in the fix's folder, where Lokkit takes everything.
- **What to do:** refuse a clash in one before anything is made, and send the user to Terminal. One that merges cleanly stays as git merged it: `lookAtFix` puts back whatever the agent wrote there.
- **Source:** `Git.startFix` and `Git.lookAtFix` in `src/app/main/git.ts`; `src/app/main/git.test.ts` ("fix, invariant 4: agent settings files are as git merged them, …", "fix: refused in words before anything is made: …"), 2026-12-30.

### A turn can end during a move

- **What goes wrong:** the user presses Stop, or the agent finishes, while Lokkit switches or pulls under that conversation's claim. If the claim's end freed the checkout, a waiting merge would start in the middle of the move. If its edits were worked out then, half of the move would count as the conversation's.
- **What to do:** Lokkit's hold (`holdFor`) lies beside the claim and outlives it. `Sessions` reports the claim's end (`released`) only once the hold is let go, so what changed is worked out after the move. A commit offer made meanwhile waits for `claim.moving`. Release the hold in `finally`, whatever git said.
- **Source:** `src/app/main/sessions.ts`, `src/app/main/offers.ts`; `src/app/main/sessions.test.ts` ("git, rule 5: a turn that ends during the move ends the claim, not the hold; …"), 2026-12-30.

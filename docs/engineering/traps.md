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

### `codex sandbox` checks can't run inside another Seatbelt sandbox

- **What goes wrong:** from a shell that's already sandboxed, as in Claude Code or Pi, `codex sandbox` can't start, and the spike's `check` marks the Codex sandbox rows SKIPPED.
- **Why:** macOS Seatbelt sandboxes can't nest.
- **What to do:** run `check` and every live session in a plain terminal.
- **Source:** `~/Documents/Projects/pi-extensions/docs/engineering/traps.md:268` (K1); `spike/m0/launch.mjs:474`.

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

- **What goes wrong:** `codex mcp list` and `codex features list` don't show the TUI's `codex_tui` server (thread and worktree tools) or the built-in `collaboration` tools (`spawn_agent` and others). A session's agent can still call them, and `-a never` didn't stop `codex_tui` calls.
- **Why:** the TUI adds `codex_tui` itself, and `collaboration` comes with the `multi_agent` feature.
- **What to do:**
  - Launch with the `codex_tui` name claim and `--disable multi_agent` ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)).
  - After each Codex update, check `/mcp` and the agent's own tool list in a live session.
- **Source:** `spike/m0/CHECKLIST.md`, F11, F13, XB9 and 2.6c.

### Codex's `-a never` also refuses your own MCP server's tools

- **What goes wrong:** every call to Lokkit's MCP tools fails with "MCP tool call requires approval, but approval policy is never".
- **Why:** MCP tool calls go through the approval policy too.
- **What to do:** set `mcp_servers.lokkit.default_tools_approval_mode="approve"`, for Lokkit's server only.
- **Source:** `spike/m0/CHECKLIST.md`, F10, XD8 and XP3.

### Codex read-only blocks temp folders too, and `--sandbox` can't be combined with a permissions profile

- **What goes wrong:**
  - Under `--sandbox read-only`, writes to `$TMPDIR` and `/tmp` fail as well as project writes.
  - `default_permissions` together with `--sandbox` is refused. The 0.175.0 binary contains "`sandbox_mode` and `default_permissions` overrides cannot both be set".
- **What to do:**
  - Use the `lokkit_ro` permissions profile in place of `--sandbox read-only` ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)).
  - Test a profile without a model: `codex sandbox -c 'permissions.<name>={…}' -P <name> -C <dir> -- <command>`. An undefined `-P` name is an error, not a fallback.
- **Source:** `spike/m0/CHECKLIST.md`, F14 and 2.4b; `spike/m0/launch.mjs:175`.

### `--strict-mcp-config` doesn't remove every Claude Code tool source

- **What goes wrong:** with `--strict-mcp-config` and only Lokkit's server in `--mcp-config`, `/mcp` still listed Claude in Chrome and the built-in easel plugin's tool.
- **Why:** strict MCP drops servers from config files and plugin-declared servers. It doesn't cover Chrome or tools that built-in plugins register at runtime.
- **What to do:** add `--no-chrome`, and turn off such plugins with `enabledPlugins` in `--settings`.
- **Source:** `spike/m0/CHECKLIST.md`, F5, CD2 and CDb1.

### Claude Code moves a long MCP call to the background after 120 seconds

- **What goes wrong:** a blocking `task_done` was moved to the background at 120 s, and the agent was told it could keep working. `MCP_TOOL_TIMEOUT` doesn't control this.
- **What to do:** set `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`, which is undocumented and named in the 2.1.340 binary. Re-check it after each update. The backup is a long-poll done signal.
- **Source:** `spike/m0/CHECKLIST.md`, F7, CB7 and CBb4.

### Claude Code's `dontAsk` denies some sandboxed Bash commands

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
  - Launch with `--disable memories` (live check pending: roadmap row 25).
  - When testing hooks, wait a few minutes after a session before reading the canaries.
- **Source:** `spike/m0/CHECKLIST.md`, F1 and 2.0.

### Which Codex runs, and how it behaves, changes with updates

- **What goes wrong:**
  - `codex --version` said 0.172.0 while the shared background server was 0.175.0.
  - After the update to 0.175.0, `/status` became a tabbed panel and `-c` was marked deprecated.
  - Codex offers an update at every start.
- **What to do:**
  - Record the version each session shows (banner, `/status`).
  - After any update, re-run `node spike/m0/launch.mjs check` and a short session (see [dev-workflow](dev-workflow.md)).
- **Source:** `spike/m0/CHECKLIST.md`, F2, F15 and 2.6d.

### Claude Code writes into the project even when the agent can't

- **What goes wrong:**
  - In Discuss, Claude Code created an empty `.claude/.cc-writes/` in the project at the first tool call. `git status` doesn't show empty folders.
  - In `manual` mode, choosing "don't ask again" writes `.claude/settings.local.json`.
- **What to do:** a "project unchanged" check must compare the file tree, not only `git status`.
- **Source:** `spike/m0/CHECKLIST.md`, F3 and F4.

### Shell details that hide spike results

- **What goes wrong:**
  - zsh fails a command whose glob matches nothing ("no matches found"), so `cat ~/.lokkit-spike/canary/*.log` errors when no hook fired.
  - On macOS `/tmp` is a link to `/private/tmp`. Without `-H`, `find /tmp -maxdepth 1 -name …` doesn't look inside it.
- **What to do:**
  - Read optional files with `find … -exec`.
  - Search temp with `find -H /tmp` or `/private/tmp`.
- **Source:** `spike/m0/CHECKLIST.md`, How to run (reading the canaries) and 2.4b (After).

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

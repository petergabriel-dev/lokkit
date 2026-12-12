## Conventions

Verified from the code on 2026-12-11: the docs module and CLI (M1), the Electron app (M2), the MCP relay, store and tools (M3), and Builds (M4a). The M0 spike (`spike/m0/`) came first: it's plain `.mjs` with two-space indents and isn't held to this page.

### Language and runtime

- **TypeScript, erasable syntax only** (`erasableSyntaxOnly` in `tsconfig.json`): no enums, namespaces or parameter properties.
- **Imports:**
  - Relative imports name the file with its extension: `import { check } from "./docs.ts"`, `from "./SessionPanel.tsx"`.
  - Type-only imports are marked `type` (`verbatimModuleSyntax`).
- **Node 22.18 or newer** (`engines` in `package.json`). Node 22.17 can't run the `.ts` files; 25.8.2 can ([traps](traps.md)).
- **Indents:** tabs in `src/`, `test/` and `scripts/`.

### Two kinds of code

- **`src/docs/`, `src/cli/` and `src/mcp/`:**
  - Node runs the `.ts` files directly by stripping the types. There's no build step until packaging in M6, except that electron-vite also bundles `src/mcp/server.ts` into `out/main/mcp.js` for the app.
  - No runtime dependencies: Node's standard library only.
  - They never import code from `src/app/`. `src/app/` may import them: the main process uses `src/docs/docs.ts` and `src/mcp/tools.ts`.
- **`src/app/`, the Electron app:**
  - electron-vite builds it: `npm start` bundles the main process, preload and renderer into `out/`, then starts Electron ([dev-workflow](dev-workflow.md)).
  - Its dependencies are pinned to exact versions in `package.json`: `electron` 45.6.2, `react` and `react-dom` 19.3.1, `@xterm/xterm` 6.0.0, `@xterm/addon-fit` 0.11.0 and `node-pty` 1.1.0. The build-only ones are too: `electron-vite` 6.0.0, `vite` 8.4.2, `@types/react` 19.3.3 and `@types/react-dom` 19.3.0.
- `typescript` and `@types/node` serve both, for `npm run typecheck`.

### Layout

- `src/docs/format.ts`: the engineering-docs format as pure functions, with no filesystem access. It's ported from `pi-docs` and must keep its output byte-identical ([ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md)). Any change from `pi-docs`' logic is called out in the commit.
- `src/docs/docs.ts`: init, update and check on a repository. The CLI uses it, and the app's main process will ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).
- `src/cli/lokkit.ts`: the CLI, a thin layer over `docs.ts`.
- `src/app/main/`:
  - `main.ts`: the Electron wiring: windows, the application menu, IPC handlers, native dialogs, opening projects and quitting.
  - `policy.ts`: every launch flag, prompt choice, IPC payload parser, confirmation text, window setting and the CSP. It imports only `node:fs`, `node:os` and `node:path`: no Electron and no child processes. `policy.test.ts` tests it, and names the invariant each test guards.
  - `sessions.ts`: starts, switches, resumes and ends agent sessions in `node-pty`, and holds each running process's relay token. It imports no Electron, so its tests run it under plain Node.
  - `channel.ts`: the Unix-socket server the relays call (M3). It parses each request line and hands it to a handler; it knows nothing of plans.
  - `tools.ts`: the seventeen tools' handlers. Each acts for the session the token names, and checks its arguments' exact keys. The Build tools act only for the Build whose session calls them.
  - `store.ts`: the only writer of Lokkit's state: projects, threads, plans, notes, Builds, the setup command and the MCP allowlist, with every limit.
  - `git.ts`: the only code that runs git (M4a).
  - `builds.ts`: a Build's life: start, the done signals and their commits, review, merge and discard (M4a).
  - `actions.ts`: the user's Build actions, each in its order: read, confirm, read again, act (M4a); since M4b also a revision's approval, the plan change's delivery and dismissal, and docs setup; since M5 the MCP allowlist.
  - `scratch.ts`: scratch worktrees for Discuss and Plan: prepare in staging, move into place, remove, and sweep leftovers (M4b). It has no Electron import and keeps its state in memory.
  - `plans.ts`: pure functions on plan text: `checkPlan`, `planTitle`, `parsePlanTasks`, `validatePlanDocsTags` and `diffPlans`.
  - Only `main.ts` imports Electron; the other modules run under plain Node.
- `src/mcp/`: the relay (M3). `server.ts` speaks MCP on stdio and forwards calls to the socket; `tools.ts` holds the tool definitions the relay lists. Neither imports `src/app/`.
- `src/app/preload/preload.ts`: the typed `window.lokkit` API. It's built as CommonJS ([traps](traps.md)).
- `src/app/renderer/`: the React UI. `tokens.css` holds every colour value.
- `src/app/plugin/`: Lokkit's Claude Code plugin, holding the 23 skills (M5). `main.ts` passes it to Claude Code as `--plugin-dir`, and the prompts index it for Codex. It runs from source until M6, which must ship it unpacked.
- `src/app/prompts/`: the Discuss, Plan and Build prompts. `main.ts` bundles them at build time (`?raw` imports); they're never read from disk at run time.
- `scripts/`: dev-only scripts, run by hand. They aren't shipped and aren't type-checked.
- Nothing in `src/docs/` starts processes, opens network connections or runs git.

### Builds and git (M4a)

- **All git goes through `git.ts`.** No other file in `src/app/` starts `git`. Each call is one `execFile` with an argument list and no shell, with hooks and fsmonitor off, no external diff driver, a time limit and an output cap. A call on a Build's worktree names the git directory Lokkit recorded when it made the worktree; the worktree's own `.git` file is never read ([traps](traps.md)).
- **`builds.ts` has no Electron import,** like every module but `main.ts`. It takes the store, the `Git` object and the environment as options, so `builds.test.ts` runs it under plain Node against real repositories in temp folders.
- **Build actions are confirmed in `main.ts`.** Starting, merging and discarding a Build, saving the setup command, and since M5 saving the MCP allowlist, happen only in `actions.ts`, after its `confirm` resolves true. `main.ts` answers `confirm` from a native dialog (`dialog.showMessageBox` with `confirmOptions`), where Cancel is the default and the Escape button. Tests check that `main.ts` reaches Builds only through these actions, and that nothing else calls `Builds.start`, `merge` or `discard`, or `Store.setSetupCommand` and `Store.setMcpAllowlist` ([invariants 1 and 10](invariants.md)).
- **Read, confirm, read again.** A confirmation shows what Lokkit read just before it. After the user confirms, the action reads the same facts again and stops if they changed: Approve compares the CLI, base branch and commit, setup command, plan title and task count, and Merge is of the commit the review showed. So a tool call or a terminal command made while the dialog is open can't change what the user agreed to.
- **Confirmation text is built in `policy.ts`** (`approveConfirmation`, `mergeConfirmation`, `discardConfirmation`, `setupConfirmation`, since M4b `revisionConfirmation` and `docsInitConfirmation`, and since M5 `mcpConfirmation`) from the main process's own data. Agent-written text, such as a plan title, goes on one line and is cut at 120 characters.
- **An agent never commits, and Lokkit never commits agent settings files.** `Git.commitAll` leaves out `.claude/settings.json`, `.claude/settings.local.json` and `.codex` in any letter case (`isAgentSettings`).
- **A Build's folder is derived, not trusted.** Before Lokkit runs git in a worktree, starts a session there or removes it, `checkWorktree` must accept the path and it must equal `<worktrees root>/<project key>/<build id>` for that Build ([invariant 3](invariants.md)).
- **One piece of work at a time per Build:** signals, review, merge and discard for one Build queue behind each other (`#serial` in `builds.ts`). Since M4b so do a plan change's proposal, dismissal and switch.

### Scratch worktrees (M4b)

- **Never act in a folder an agent can write.** A scratch worktree is made in the staging folder, the setup command runs there, and only then is it moved to the scratch path, which the session can write from launch. After that Lokkit runs nothing there and writes nothing into it ([invariant 2](invariants.md), [ADR-0017](decisions/ADR-0017-scratch-worktrees-for-discuss-and-plan.md)).
- **Move with `Git.moveWorktree`, never `git worktree move`,** which writes into the worktree it moves. A test in `git.test.ts` fails if `git.ts` runs `worktree move` ([traps](traps.md)).
- **Remove only through `git worktree remove`,** and only worktrees git lists under the project's own folder with the `s-<thread id>` name. A folder git doesn't list is refused and left for the user; nothing in `scratch.ts` deletes recursively.
- **Paths are derived:** `scratchPaths` in `policy.ts` makes both from the worktrees root, the project key and the thread id, which must be a UUID. The launch and `scratch.ts` use the same function.

### Skills and MCP servers (M5)

- **Lokkit's skills live in `src/app/plugin/skills/`,** copied from `pi-extensions` 5a5789d and rewritten for Lokkit. The plugin folder holds only `.claude-plugin/plugin.json` and `skills/`: no hooks, agents, commands or MCP config. No SKILL.md declares `allowed-tools`, and no Pi text is left outside `THIRD_PARTY_NOTICES.md`. `skills.test.ts` checks all of this ([ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md)).
- **A skill named in a prompt must exist** in `src/app/plugin/skills/` (a `policy.test.ts` check). Prompts name skills by their bare name.
- **An MCP server's definition never leaves the main process.** The window gets `mcpServerViews` (name, CLIs, command) only. Claude Code gets the allowlisted definitions through a 0600 file created with `wx` in `<userData>/run` and removed when the process ends, never on argv. Codex reads them from the user's own config ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)).
- **Only the user's own definitions count:** Claude Code's top-level `mcpServers` in `.claude.json`, and `codex mcp list --json` run from `<userData>/run`. Never a project's `.mcp.json`, `projects.*` or a project's Codex config.
- **An empty allowlist changes nothing:** no extra process runs, and the launch arguments are byte-identical to a launch without the feature (a `policy.test.ts` check).

### Renderer

- **Text reaches the page only through React's escaping.** No `innerHTML`, `dangerouslySetInnerHTML` or HTML parsing: the test "invariant 10: src/app never renders raw HTML" in `policy.test.ts` fails on any ([invariant 10](invariants.md)).
- **Agent output goes only into xterm,** as terminal data. There's no links addon, and OSC title changes are ignored. Lokkit's own terminal lines pass through `plain()` in `SessionPanel.tsx`, which replaces control characters.
- **Colours come only from tokens:** colour values live in `tokens.css`, and components use `var(--…)`. Components follow their frozen specs in `docs/design/components/`.
  - The terminal's colours are tokens too: background, foreground, selection, cursor and the 16 ANSI colours (`--color-terminal-*`). `theme()` in `SessionPanel.tsx:74` reads them with `getComputedStyle` from the panel's own terminal element, so a panel can override one (`.panel` sets the cursor to its mode colour). `tokens.test.ts` checks their contrast.
- **The CSP** is `CSP` in `policy.ts` and the meta tag in `index.html`, and a test keeps them identical. Scripts are `'self'` only and `connect-src` is `'none'`. Inline styles are allowed, for xterm ([traps](traps.md)).

### IPC

- **The renderer gets only `window.lokkit`** from `preload.ts`: one typed function per action, and `on…` subscriptions that return an unsubscribe function. Never the raw `ipcRenderer`.
- **The main process checks every message:**
  - Its sender must be the main frame of a Lokkit window showing the app's own `index.html` (`senderWindow` in `main.ts`).
  - Its payload must pass a parser in `policy.ts`: `parseStartRequest`, `parseInput` (at most 64 KiB), `parseResize`, `parseSessionId`, `parsePlanId`, `parseRename`, and for Builds `parseBuildApprove`, `parseBuildResume`, `parseBuildId`, `parseBuildChanges`, `parseBuildMerge` or `parseSetupCommand`. They accept plain objects with exact keys only.
- **A session belongs to the window that started it.** Its output goes only to that window. Write, resize, close and Switch to Plan do nothing for another window's session (`#own` in `sessions.ts`).
- **State is pushed, not polled:** after any change to a project's store, the main process sends the project's state to its windows (`onState`). A window reads and changes only its own project's plans and threads.
  - Main also pushes it when a Build session's process starts and when it ends (`buildStarted` and `buildEnded` in `main.ts:98-100`), because whether a Build is running (`live`, from `sessions.live()` in `projectState`) isn't saved state. Every Build launch goes through `#spawn`, which sends `buildStarted` once its PTY exists (`sessions.ts:751`), so the Plans pane reads "Building", not "Paused", from the start (row 64).
- **Handlers return results** such as `{ ok: false, error }`. Nothing throws across IPC.
- **Child processes are started asynchronously only.** There's no `spawnSync`, `execSync` or `execFileSync` in `src/app/`. Three files start any: `sessions.ts` (the CLIs, their `--version`, `codex mcp list` and `ps`), `git.ts` (git) and `builds.ts` (the setup command).

### Tests

- `node:test` with `node:assert/strict`.
- Unit tests sit next to the code as `*.test.ts`. `test/` holds the golden tests and their frozen `test/fixtures/`.
- **App tests:**
  - `policy.test.ts` checks the launch arguments, the parsers, the window options and the CSP. `skills.test.ts` checks the plugin folder and its skills.
  - `sessions.test.ts` runs real PTYs with fake `claude` and `codex` shell scripts, and fake Codex session files for the thread-id fallback.
  - `channel.test.ts` runs the real socket and the relay itself (`process.execPath` on `src/mcp/server.ts`), with a fake handler.
  - `store.test.ts` and `tools.test.ts` work on stores in temp folders, and `plans.test.ts` on plan text; none needs Electron.
  - `git.test.ts` and `builds.test.ts` run the real `git` on repositories in temp folders, including hostile ones: a hook, a rewritten `.git` file, an external diff driver. `actions.test.ts` drives every action with a fake confirmation.
  - No test starts a real agent ([invariant 6](invariants.md)). Live behaviour is checked by hand with the [live-session checklist](../checklists/live-sessions.md).
- Tests work in temp folders made with `mkdtemp` and removed in `t.after`. Restore changed permissions in `finally`, not in `t.after` ([traps](traps.md)).
- CLI tests run `process.execPath` on `src/cli/lokkit.ts`.
- Nothing in a test imports or reads Pi ([invariant 8](invariants.md)), and a test checks that nothing under `src/app/` imports Pi. Only `scripts/pi-docs-goldens.ts` touches `pi-docs`, by hand.

### Writing files

- **Overwrites go through a temp file in the same folder, then a rename**, so a failed write never truncates a file. `writeAtomic` in `src/docs/docs.ts` does this.
- **New files are created with the `wx` flag**, so an existing file is never overwritten.
- **Lokkit's state** follows the same rules in `store.ts`: `state.json` through a temp file and a rename, each plan file once with `wx`. Its folders are 0700 and its files 0600.
- **Paths in results and messages are repository-relative.**

### CLI output

- **Exit codes:** 0 for no errors (warnings allowed), 1 for errors or a failed write, 2 for usage.
- **Findings** print as `error <path>: <message>` or `warning <path>: <message>`, with a fix hint where there is one.
- **Failures** print `lokkit: ` plus the path and error code, with no stack trace.

## Conventions

Verified from the code on 2026-12-10: the docs module and CLI (M1), the Electron app (M2), and the MCP relay, store and tools (M3). The M0 spike (`spike/m0/`) came first: it's plain `.mjs` with two-space indents and isn't held to this page.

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
  - `main.ts`: the Electron wiring: windows, the application menu, IPC handlers, opening projects and quitting.
  - `policy.ts`: every launch flag, prompt choice, IPC payload parser, window setting and the CSP. It imports only `node:fs`, `node:os` and `node:path`: no Electron and no child processes. `policy.test.ts` tests it, and names the invariant each test guards.
  - `sessions.ts`: starts, switches, resumes and ends agent sessions in `node-pty`, and holds each running process's relay token. It imports no Electron, so its tests run it under plain Node.
  - `channel.ts`: the Unix-socket server the relays call (M3). It parses each request line and hands it to a handler; it knows nothing of plans.
  - `tools.ts`: the ten tools' handlers. Each acts for the session the token names, and checks its arguments' exact keys.
  - `store.ts`: the only writer of Lokkit's state: projects, threads, plans and notes, with every limit.
  - `plans.ts`: pure functions on plan text: `checkPlan`, `planTitle`, `parsePlanTasks`, `validatePlanDocsTags` and `diffPlans`.
  - Only `main.ts` imports Electron; the other modules run under plain Node.
- `src/mcp/`: the relay (M3). `server.ts` speaks MCP on stdio and forwards calls to the socket; `tools.ts` holds the tool definitions the relay lists. Neither imports `src/app/`.
- `src/app/preload/preload.ts`: the typed `window.lokkit` API. It's built as CommonJS ([traps](traps.md)).
- `src/app/renderer/`: the React UI. `tokens.css` holds every colour value.
- `src/app/prompts/`: the Discuss and Plan prompts. `main.ts` bundles them at build time (`?raw` imports); they're never read from disk at run time.
- `scripts/`: dev-only scripts, run by hand. They aren't shipped and aren't type-checked.
- Nothing in `src/docs/` starts processes, opens network connections or runs git.

### Renderer

- **Text reaches the page only through React's escaping.** No `innerHTML`, `dangerouslySetInnerHTML` or HTML parsing: the test "invariant 10: src/app never renders raw HTML" in `policy.test.ts` fails on any ([invariant 10](invariants.md)).
- **Agent output goes only into xterm,** as terminal data. There's no links addon, and OSC title changes are ignored. Lokkit's own terminal lines pass through `plain()` in `SessionPanel.tsx`, which replaces control characters.
- **Colours come only from tokens:** colour values live in `tokens.css`, and components use `var(--…)`. Components follow their frozen specs in `docs/design/components/`.
- **The CSP** is `CSP` in `policy.ts` and the meta tag in `index.html`, and a test keeps them identical. Scripts are `'self'` only and `connect-src` is `'none'`. Inline styles are allowed, for xterm ([traps](traps.md)).

### IPC

- **The renderer gets only `window.lokkit`** from `preload.ts`: one typed function per action, and `on…` subscriptions that return an unsubscribe function. Never the raw `ipcRenderer`.
- **The main process checks every message:**
  - Its sender must be the main frame of a Lokkit window showing the app's own `index.html` (`senderWindow` in `main.ts`).
  - Its payload must pass a parser in `policy.ts`: `parseStartRequest`, `parseInput` (at most 64 KiB), `parseResize`, `parseSessionId`, `parsePlanId` or `parseRename`. They accept plain objects with exact keys only.
- **A session belongs to the window that started it.** Its output goes only to that window. Write, resize, close and Switch to Plan do nothing for another window's session (`#own` in `sessions.ts`).
- **State is pushed, not polled:** after any change to a project's store, the main process sends the project's state to its windows (`onState`). A window reads and changes only its own project's plans and threads.
- **Handlers return results** such as `{ ok: false, error }`. Nothing throws across IPC.
- **Child processes are started asynchronously only.** There's no `spawnSync`, `execSync` or `execFileSync` in `src/app/`.

### Tests

- `node:test` with `node:assert/strict`.
- Unit tests sit next to the code as `*.test.ts`. `test/` holds the golden tests and their frozen `test/fixtures/`.
- **App tests:**
  - `policy.test.ts` checks the launch arguments, the parsers, the window options and the CSP.
  - `sessions.test.ts` runs real PTYs with fake `claude` and `codex` shell scripts, and fake Codex session files for the thread-id fallback.
  - `channel.test.ts` runs the real socket and the relay itself (`process.execPath` on `src/mcp/server.ts`), with a fake handler.
  - `store.test.ts` and `tools.test.ts` work on stores in temp folders, and `plans.test.ts` on plan text; none needs Electron.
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

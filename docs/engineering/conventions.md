## Conventions

Verified from the code on 2026-12-11: the docs module and CLI (M1), the Electron app (M2), the MCP relay, store and tools (M3), and Builds (M4a). The chat view, drivers and sign-in parts verified on 2026-12-14 (M7), the server process on 2026-12-15 (M8a), and proposal cards on 2026-12-16 (M8c). The M0 spike (`spike/m0/`) came first: it's plain `.mjs` with two-space indents and isn't held to this page.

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
  - They never import code from `src/app/`. `src/app/` may import them: the server process uses `src/docs/docs.ts` and `src/mcp/tools.ts`.
- **`src/app/`, the Electron app:**
  - electron-vite builds it: `npm start` bundles the Electron process (`main.js`), the server (`server.js`), the relay (`mcp.js`), preload and renderer into `out/`, then starts Electron ([dev-workflow](dev-workflow.md)).
  - Its dependencies are pinned to exact versions in `package.json`: `electron` 45.6.2, `react` and `react-dom` 19.3.1, since M7 `@anthropic-ai/claude-agent-sdk` 0.3.346, `react-markdown` 10.1.0 and `remark-gfm` 4.0.1, and since M8c `@openuidev/react-lang` 1.3.0, `@openuidev/lang-core` 1.3.0 and `zod` 4.6.7 ([ADR-0027](decisions/ADR-0027-lokkit-draws-agent-proposals-with-openui.md)). xterm.js and `node-pty` went in M7. The build-only ones are too: `electron-vite` 6.0.0, `vite` 8.4.2, `@types/react` 19.3.3 and `@types/react-dom` 19.3.0.
- `typescript` and `@types/node` serve both, for `npm run typecheck`.

### Layout

- `src/docs/format.ts`: the engineering-docs format as pure functions, with no filesystem access. It's ported from `pi-docs` and must keep its output byte-identical ([ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md)). Any change from `pi-docs`' logic is called out in the commit.
- `src/docs/docs.ts`: init, update and check on a repository. The CLI uses it, and so does the app's server process ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).
- `src/cli/lokkit.ts`: the CLI, a thin layer over `docs.ts`.
- `src/app/main/`:
  - `main.ts`: the Electron process: windows, the application menu, the IPC handlers that check the sender and forward to the server, native dialogs (confirmations included), notifications, opening projects, starting the server and quitting.
  - `server.ts`: the server process's entry, built to `out/main/server.js` (M8a). It bundles the prompts, reads the skills, takes `SIGUSR1`, calls `serve` on its process channel, and runs the orderly shutdown on `disconnect`, `SIGINT`, `SIGTERM` and `SIGHUP`.
  - `api.ts`: `serve()`, the server's request table (M8a): `init`, the 37 window methods by their channel names (`WINDOW_METHODS`; M8b added `session:set-model` and `session:switch`, M10a added `checkout:cancel-wait` and dropped `session:switch-to-plan`, M10b added `thread:log`, M10c added `offer:commit` and `offer:decline`), `owner:closed`, `relink:list`, `relink:apply` and `shutdown`. It owns the store, `Sessions`, `Builds`, `Git`, the channel, `BuildActions` and, since M10c, `Offers`, and sends the session, sign-in, state and notify events.
  - `rpc.ts`: the `Port` interface, its adapter for a Node process or child process, and `Peer`: requests with responses by id, and events, either way (M8a). It knows no method names.
  - `policy.ts`: every launch option (`claudeOptions`, `codexLaunch`, the sandbox rule), prompt choice, IPC payload parser, chat-event cap (`chatEvent`), confirmation text, window setting and the CSP. It imports only `node:fs`, `node:os` and `node:path`: no Electron, no SDK and no child processes. `policy.test.ts` tests it, and names the invariant each test guards.
  - `sessions.ts`: starts, switches, resumes and ends agent sessions through the drivers, and holds each running process's relay token. Since M8b it logs each conversation (`#deliver`), imports a pre-M8b thread's history once, changes a session's model, and switches a conversation to the other agent (`switchSession`). Since M10a it starts a conversation with its first message (`start`), and owns the checkout claim: `claim`, its release on a turn's end, the waiters, Lokkit's hold, `waitForCheckout`, `cancelWait` and the `checkout` view pushed in the project state. It imports no Electron, so its tests run it under plain Node with fake drivers.
  - `offers.ts` (M10c): commit offers. It fingerprints the checkout at a fresh claim (before `claim_checkout` answers) and again at its release, keeps each conversation's last-claim changes in memory, saves a CommitOffer's files that changed during the claim, and commits an offer under Lokkit's hold on the user's `offer:commit`. It runs no git itself (`git.ts` does), and `Sessions` stays free of git.
  - `claude.ts`: the Claude Code driver, the only file that imports `@anthropic-ai/claude-agent-sdk` (M7).
  - `codex.ts`: the Codex driver, the only `codex app-server` client: newline-delimited JSON-RPC over stdio (M7).
  - `auth.ts`: each CLI's sign-in status and login command (M7).
  - `channel.ts`: the Unix-socket server the relays call (M3). It parses each request line and hands it to a handler; it knows nothing of plans.
  - `handoff.ts`: `conversationRows` and `buildHandoff`, pure functions from a conversation's log to the numbered rows and the capped handoff text a switch sends (M8b). No I/O, so the same log always gives the same text.
  - `tools.ts`: the twenty-one tools' handlers (M8b added `read_conversation`, which reads only the calling session's own log; M8c added `propose`, which reaches the session only through its two-method `ProposalSink`; M9a `start_plan`, M9c `get_work`, and M10a `claim_checkout`, through a one-method sink). Each acts for the session the token names, and checks its arguments' exact keys. The Build tools act only for the Build whose session calls them.
  - `store.ts`: the only writer of Lokkit's state: projects, threads, plans, notes, Builds, the setup command and the MCP allowlist, and since M8b each conversation's log and each agent's model list, with every limit.
  - `git.ts`: the only code that runs git (M4a).
  - `builds.ts`: a Build's life: start, the done signals and their commits, review, merge and discard (M4a).
  - `actions.ts`: the user's Build actions, each in its order: read, confirm, read again, act (M4a); since M4b also a revision's approval, the plan change's delivery and dismissal, and docs setup; since M5 the MCP allowlist.
  - `proposals.ts`: proposal cards' OpenUI library and rules (M8c): `proposalLibrary`, `proposalOptions`, `parseProposal`, `proposalParses`, `proposalAction` and `actionLabel`. It imports no Node built-in and only types from `policy.ts`, so the server and the renderer both bundle it ([ADR-0026](decisions/ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md)).
  - `plans.ts`: pure functions on plan text: `checkPlan`, `planTitle`, `parsePlanTasks`, `validatePlanDocsTags` and `diffPlans`.
  - Only `main.ts` imports Electron; the other modules run under plain Node, in the server process.
- `src/mcp/`: the relay (M3). `server.ts` speaks MCP on stdio and forwards calls to the socket; `tools.ts` holds the tool definitions the relay lists. Neither imports `src/app/`.
- `src/app/preload/preload.ts`: the typed `window.lokkit` API. It's built as CommonJS ([traps](traps.md)).
- `src/app/renderer/`: the React UI. `tokens.css` holds every colour value. `chat.ts` reduces chat events into rows, and `Chat.tsx` holds the Transcript, Composer and QuestionCard (M7). `Proposal.tsx` draws a proposal card with OpenUI's `<Renderer>`, and `jitless.ts`, the entry's first import, turns off zod's `eval` test (M8c). `work.ts` derives and places Home's work rows (pure, no React and no I/O; it also holds `revisionOf`), and `Work.tsx` draws them (`WorkRow`), naming no request that merges, discards, resumes or approves a revision (M9b).
- `src/app/plugin/`: Lokkit's Claude Code plugin, holding the 23 skills (M5). `claudeOptions` passes it to Claude Code in the SDK's `plugins` option, and the prompts index it for Codex. The packaged app ships it unpacked (M6).
- `src/app/prompts/`: the conversation (`home.md`), Plan and Build prompts, and the plan template; the Discuss and Code prompts went in M10a. `server.ts` bundles them at build time (`?raw` imports); they're never read from disk at run time.
- `scripts/`: dev-only scripts, run by hand. They aren't shipped and aren't type-checked.
- Nothing in `src/docs/` starts processes, opens network connections or runs git.

### Builds and git (M4a)

- **All git goes through `git.ts`.** No other file in `src/app/` starts `git`. Each call is one `execFile` with an argument list and no shell, with hooks and fsmonitor off, no external diff driver, a time limit and an output cap. A call on a Build's worktree names the git directory Lokkit recorded when it made the worktree; the worktree's own `.git` file is never read ([traps](traps.md)).
- **`builds.ts` has no Electron import,** like every module but `main.ts`. It takes the store, the `Git` object and the environment as options, so `builds.test.ts` runs it under plain Node against real repositories in temp folders.
- **Build actions are confirmed in `main.ts`.** Starting, merging and discarding a Build, saving the setup command, and since M5 saving the MCP allowlist, happen only in `actions.ts`, after its `confirm` resolves true. Since M8a `actions.ts` runs in the server, and its `confirm` (`confirmOver` in `api.ts`) is a request to the Electron process; anything but `true`, or a closed channel, is No. `main.ts` answers it from a native dialog (`dialog.showMessageBox` with `confirmOptions`), where Cancel is the default and the Escape button. Tests check that `api.ts` reaches Builds only through these actions, and that nothing else calls `Builds.start`, `merge` or `discard`, or `Store.setSetupCommand` and `Store.setMcpAllowlist` ([invariants 1 and 10](invariants.md)).
- **Read, confirm, read again.** A confirmation shows what Lokkit read just before it. After the user confirms, the action reads the same facts again and stops if they changed: Approve compares the CLI, base branch and commit, setup command, plan title and task count, and Merge is of the commit the review showed. So a tool call or a terminal command made while the dialog is open can't change what the user agreed to.
- **Confirmation text is built in `policy.ts`** (`approveConfirmation`, `mergeConfirmation`, `discardConfirmation`, `setupConfirmation`, since M4b `revisionConfirmation` and `docsInitConfirmation`, and since M5 `mcpConfirmation`) from the server's own data. Agent-written text, such as a plan title, goes on one line and is cut at 120 characters.
- **An agent never commits, and Lokkit commits a conversation's edits only on the user's Commit (M10c).** No tool reaches `Offers.commit`; only the window's `offer:commit` does. Lokkit never commits agent settings files. `Git.commitAll` and `commitOffer` leave out `.claude/settings.json`, `.claude/settings.local.json` and `.codex` in any letter case (`isAgentSettings`).
- **A Build's folder is derived, not trusted.** Before Lokkit runs git in a worktree, starts a session there or removes it, `checkWorktree` must accept the path and it must equal `<worktrees root>/<project key>/<build id>` for that Build ([invariant 3](invariants.md)).
- **One piece of work at a time per Build:** signals, review, merge and discard for one Build queue behind each other (`#serial` in `builds.ts`). Since M4b so do a plan change's proposal, dismissal and switch.

### Scratch worktrees (M4b, removed in M7)

Scratch worktrees and their rules went in M7, when agents got full access ([ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)). `Git.addDetached` and `Git.moveWorktree` went with them.

### Modes, tools and per-project settings (M9a)

How M9a added Home, `start_plan` and the defaults, and M10a `claim_checkout`; follow the same steps for the next one. Since M10a a window starts only a conversation (`home`) or, through the handoff, a planner; there are no Discuss or Code steps.

- **A mode:** add it to `StartMode` and `START_MODES` in `policy.ts`, give it a prompt file in `src/app/prompts/` loaded in `server.ts` as a `Prompts` key, and a label in `labels.ts` (`MODE_LABELS`, `MODE_LIMITS`). Decide each rule explicitly and test it: whether `parseStartRequest` accepts it and with what keys, whether `parseSwitch` offers it, and whether it writes the checkout (then it edits only under the claim: `Sessions.claim`, never a mode check; [traps](traps.md)). `MODES` stays the planner modes.
- **A tool:** define it in `src/mcp/tools.ts`, handle it in `src/app/main/tools.ts` through a narrow sink whose methods do only that tool's work (`PlanSink.handoff`), refuse it outside its modes as an error result, and update the tool count test and the forbidden-name check in `tools.test.ts`. A tool that changes what a session does needs an invariant 1 amendment and an ADR.
- **A per-project setting:** a field in `state.json` behind a `STATE_VERSION` bump with a migration from every older version, a `Store` setter that checks the value and writes nothing on a refusal, a window request in `WINDOW_METHODS` with its exact-key parser and `refused(method)` value, a handler in `api.ts` that uses the window's own project, and a preload method. Show it in the project state (`projectState`). No tool handler calls the setter (a `tools.test.ts` check).

### Skills and MCP servers (M5)

- **Lokkit's skills live in `src/app/plugin/skills/`,** copied from `pi-extensions` 5a5789d and rewritten for Lokkit. The plugin folder holds only `.claude-plugin/plugin.json` and `skills/`: no hooks, agents, commands or MCP config. No SKILL.md declares `allowed-tools`, and no Pi text is left outside `THIRD_PARTY_NOTICES.md`. `skills.test.ts` checks all of this ([ADR-0007](decisions/ADR-0007-workflow-content-and-skills.md)).
- **A skill named in a prompt must exist** in `src/app/plugin/skills/` (a `policy.test.ts` check). Prompts name skills by their bare name.
- **An MCP server's definition never leaves the server process.** The window gets `mcpServerViews` (name, CLIs, command) only. Claude Code gets the allowlisted definitions in the SDK's `mcpServers` option, sent at initialize, never on argv or in a file (M7). Codex reads them from the user's own config, and Lokkit only leaves them on ([ADR-0021](decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)).
- **Only the user's own definitions count:** Claude Code's top-level `mcpServers` in `.claude.json`, and `codex mcp list --json` run from `<userData>/run`. Never a project's `.mcp.json`, `projects.*` or a project's Codex config.
- **An empty allowlist changes nothing:** no extra process runs, and the launch options are identical to a launch without the feature (a `policy.test.ts` check).

### Renderer

- **Text reaches the page only through React's escaping.** No `innerHTML`, `dangerouslySetInnerHTML` or HTML parsing: the test "invariant 10: src/app never renders raw HTML" in `policy.test.ts` fails on any ([invariant 10](invariants.md)).
- **Agent output reaches the page only as chat events** (M7). The server caps and cleans each one with `chatEvent` in `policy.ts` before it leaves the server, and the page renders them as React text:
  - agent text is Markdown through `react-markdown` with `remark-gfm`, with links and images rendered as their plain text and no raw HTML;
  - the user's own text, tool summaries and output, notices and questions are plain text; tool output and diffs go in a `pre`;
  - agent-written lines in the panel (a Build's reason, an error) pass through `plain()` in `SessionPanel.tsx`, which replaces control characters.
- **OpenUI draws only Lokkit's components, from finished strings** (M8c): `Proposal.tsx` passes `<Renderer>` the library from `proposalLibrary` and a card the server already accepted, with `isStreaming={false}`, and checks it again with `proposalParses` before drawing. A click is checked with `proposalAction` before it reaches a handler. No OpenUI component library is used ([ADR-0027](decisions/ADR-0027-lokkit-draws-agent-proposals-with-openui.md)).
- **The transcript keeps at most 2000 rows** (`applyChatEvent` in `chat.ts`) and says how many are hidden.
- **Lokkit's own rows in a transcript are UI only** (M9b): Home's work rows come from `work.ts` and go in through `Transcript`'s `work` prop, never through `applyChatEvent`, the log or a session. A row keeps one React key (`work:<item key>`) wherever it moves.
- **Colours come only from tokens:** colour values live in `tokens.css`, and components use `var(--…)`. Components follow their frozen specs in `docs/design/components/`.
- **Clear Glass's roles** (M10d; [design README](../design/README.md)): the field (`--ambient-*`) is the window's ground; columns are glass (`--glass-fill`, `--glass-sheen`, `--glass-stroke`, `--shadow-glass`); `--glass-fill-strong` marks what is selected or typed into, one fill deep; a modal or dialog is `.dialog`'s modal glass over `--scrim`; a pane over content is a float pane that carries `--ambient-base` with it. Text is `--ink` or `--ink-muted`; `--planner`, `--build`, `--attention` and `--danger` are roles, each with words. Type is the `--type-*` shorthands; `--blur-glass` stays 0.
- **Contrast is measured composited:** `tokens.test.ts` lays each translucent fill over the field, source-over, at `--ambient-base` and each pool, and checks every pair on its worst ground, plus legibility rules 4 and 5. A new fill, layer or text token gets its ground in the test.
- **Every glass selector joins the Reduce transparency block** at the end of `app.css` (`@media (prefers-reduced-transparency: reduce)`): columns, buttons and fields → `--surface-solid`, what you act on or what floats → `--surface-solid-raised`. Every `transition` uses `--duration-fade` or `--duration-modal` with `--ease-out`, and its selector joins the `prefers-reduced-motion` block, which sets `transition: none`. `App.test.ts` checks both blocks and the token-only transitions.
- **The CSP** is `CSP` in `policy.ts` and the meta tag in `index.html`, and a test keeps them identical. Scripts and styles are `'self'` only and `connect-src` is `'none'`. No component of Lokkit's sets a `style` attribute: the inline-style allowance went with xterm in M7. The one exception is OpenUI's `<Renderer>`, whose two wrapper `div`s get `position: relative` and `opacity: 1; transition: opacity 0.2s` through the DOM, which `style-src 'self'` allows; the user accepted them with the M8c plan ([ADR-0027](decisions/ADR-0027-lokkit-draws-agent-proposals-with-openui.md)).

### IPC

- **The renderer gets only `window.lokkit`** from `preload.ts`: one typed function per action, and `on…` subscriptions that return an unsubscribe function. Never the raw `ipcRenderer`.
- **Every message is checked twice** (split in M8a):
  - In the Electron process, its sender must be the main frame of a Lokkit window showing the app's own `index.html` (`senderWindow` in `main.ts`). `main.ts` then forwards it as `{ owner, project, payload }`, with the owner and project from that window's own state, never from the payload.
  - In the server, its payload must pass a parser in `policy.ts`: `parseStartRequest`, `parseSessionId`, `parseSend` (at most 64 KiB), `parseAnswer`, `parseAuthLogin`, `parsePlanId`, `parseRename`, `parseMcpAllowlist`, since M8b `parseSetModel` and `parseSwitch` (since M8c `parseSwitch` also takes `{ id, cli, model, effort? }` and `parseStartRequest` a `from` conversation and a model; since M9a `parseStartRequest` takes a model without `from` for Home only, and `parsePlanHandoff`), and for Builds `parseBuildApprove` (since M9b `{ planId, cli?, model?, effort? }`: an agent alone or before a model, an effort only with a model), `parseBuildResume`, `parseBuildId`, `parseBuildChanges`, `parseBuildMerge`, `parseRevisionApprove` or `parseSetupCommand`. They accept plain objects with exact keys only. `main.ts` checks the Switch… menu's payload with `parseSwitchMenu` before it builds the native menu (M8b), and since M9b `menu:context` with `parseMenuContext` (`{ switchToPlan }`, a boolean); that message only enables or disables Session → Switch to Plan and reaches no server request. A refused request returns `refused(method)`, the value the window expects for that method; so does a request made while the server is gone.
- **A conversation's log is written before its event is sent** (M8b): `Sessions.#deliver` appends `user`, `text`, `tool`, `question`, `notice` and (M8c) `proposal` events (`LOGGED_EVENTS`) to the log, then sends the event, so history matches what the window showed. `session:history` reads only the log.
- **A session belongs to the window that started it.** Its events go only to that window. Send, Stop, answer, history, close, and since M8b a model change and a switch do nothing for another window's session (`#own` in `sessions.ts`).
- **State is pushed, not polled:** after any change to a project's store, the server sends the project's state, and the Electron process passes it to that project's windows (`onState`). A window reads and changes only its own project's plans and threads.
  - The server also pushes it when a Build session's process starts and when it ends (`buildStarted` and `buildEnded` in `api.ts`), because whether a Build is running (`live`, from `sessions.live()` in `projectState`) isn't saved state. Every Build launch goes through `#launch`, which sends `buildStarted` once its driver exists, so the Plans pane reads "Building", not "Paused", from the start (row 64).
- **Handlers return results** such as `{ ok: false, error }`. Nothing throws across IPC, or across the channel to the server: a handler that throws there answers `{ ok: false, error }`, and `main.ts` turns a failed request into `refused(method)`.
- **The server's channel is private:** Node's IPC channel on fd 3. Every `spawn` in `src/app/` keeps a three-entry `stdio` array, so no process the server starts holds it ([ADR-0023](decisions/ADR-0023-a-server-process-owns-lokkits-state-and-agents.md)).
- **Child processes are started asynchronously only.** There's no `spawnSync`, `execSync` or `execFileSync` in `src/app/`. Seven files start any: `main.ts` (the server, M8a), `claude.ts` and `codex.ts` (the agents, under the sandbox rule), `auth.ts` (sign-in status and login), `sessions.ts` (`--version`, `codex mcp list` and `ps`), `git.ts` (git) and `builds.ts` (the setup command).

### Tests

- `node:test` with `node:assert/strict`.
- Unit tests sit next to the code as `*.test.ts`. `test/` holds the golden tests and their frozen `test/fixtures/`.
- **App tests:**
  - `policy.test.ts` checks the launch options, the parsers, the chat-event caps, the window options and the CSP. `skills.test.ts` checks the plugin folder and its skills.
  - `sessions.test.ts` runs `Sessions` with fake drivers: each builds the real `claudeOptions` or `codexLaunch` and starts a detached fake-agent shell script, so process ending, tokens and events are real. The fake `claude` and `codex` also answer `--version`, the sign-in status and the login.
  - `claude.test.ts` and `codex.test.ts` drive each driver against a fake SDK `query` or a fake app-server on pipes; no test starts the real SDK or a real agent.
  - `sandbox.test.ts` runs the data-folder rule for real with `/usr/bin/sandbox-exec` on temp folders. Sandboxes can't nest, so it skips, saying why, when `npm test` runs inside another sandbox ([traps](traps.md)).
  - `chat.test.ts` and `App.test.ts` render the chat components to static HTML (`render.ts`) and check them as text.
  - `rpc.test.ts` joins two peers in memory and over a real child process's IPC channel, including the timed 256 KiB round trip and 1,000 ordered events (M8a). `api.test.ts` drives every server method with fake drivers and a fake `confirm`: each refusal and success, events carrying their owner, approve, merge and discard doing nothing when `confirm` answers false, a non-boolean or never (the channel closed), a closed channel ending a running fake agent and removing the socket, and `shutdown` resolving once.
  - Since M8b: `handoff.test.ts` checks the handoff's priority order, cap and character boundaries, and builds one from 10,000 events in under 100 ms; `store.test.ts` covers the log (version 2 files, a torn last line, the size cap, import, re-link) and `models.json`; `sessions.test.ts` covers logging, the one import, model changes, every switch and its refusals, resume from a log, and Code mode's one-per-checkout rule; `tools.test.ts` covers `read_conversation`'s paging and refusals and that no tool changes a session's mode; `actions.test.ts` covers merge and docs setup refused while Code is live; `App.test.ts` and `labels.test.ts` render the header's Switch… button, the Code band and the Build model choice.
  - Since M8c: `proposals.test.ts` checks the card rules, caps and labels, hostile cards, the 50 ms timing and the module's imports; `tools.test.ts` covers `propose` and `request_build`'s suggestion; `sessions.test.ts` covers a card's logging, a switch with a model and a start from another conversation; `policy.test.ts` covers the `proposal` event, the extended parsers, the prompts and telemetry off in every child; `chat.test.ts` and `App.test.ts` render the card's states and check a click's wiring. The card's look under the real CSP is checked by `spike/openui/card/` (`spike/openui/CHECKLIST.md`).
  - Since M9a: `sessions.test.ts` covers Home's start, its one-writer rule with Code in both orders, its switch rules, the checkout hold and the Plan handoff (once per message, a failed launch leaving nothing); `actions.test.ts` covers merge and docs setup waiting for Home under a hold; `tools.test.ts` covers `start_plan` and that no tool reaches a default; `store.test.ts` covers version 4 and the defaults' setters; `proposals.test.ts` covers `PlanHandoff`; `api.test.ts` covers `session:plan-handoff` and `defaults:set`; `chat.test.ts` and `App.test.ts` render the handoff card, StartHome, the pinned row and the Defaults dialog.
  - Since M10a: `store.test.ts` covers version 5, adoption and `startedBy`; `sessions.test.ts` covers the first-message start, several conversations in one checkout, the claim, its release and waiters, and the waits; `actions.test.ts` covers a merge and docs setup that wait and cancel; `tools.test.ts` covers `claim_checkout` and the conversation-scoped `get_work` and `read_conversation`; `policy.test.ts` covers `session:start`'s exact keys, `checkout:cancel-wait` and the prompt; `api.test.ts`, `work.test.ts`, `chat.test.ts`, `labels.test.ts` and `App.test.ts` cover the bare composer, the thread list, the header's chip, the waiting review and each conversation's own rows.
  - Since M10c: `store.test.ts` covers version 6 and the offers' limits and shared files; `git.test.ts` the fingerprint (with its 500 ms timing) and `commitOffer`; `offers.test.ts`, against real git with fake sessions, the snapshot before the answer, the candidates, the notice, the late offer, the wait and the shared-file rule; `tools.test.ts`, `proposals.test.ts`, `policy.test.ts` and `api.test.ts` the CommitOffer card and `offer:commit` and `offer:decline`; `chat.test.ts` and `App.test.ts` the card and the merge refusal with its offers.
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

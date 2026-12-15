# M8c probes: OpenUI for proposal cards

- **Purpose:** check, before Lokkit builds proposal cards on it, what the M8c plan (`m8c-proposal-cards`, task 1) assumes about OpenUI: its packages and licences, what its code does at install and at run time, Lokkit's CSP, parsing in plain Node, unknown content, static rendering, actions, and whether Claude Code and Codex can write a valid card.
- **Written and run:** 2026-12-16, by Claude Code in the M8c Build.
- **Ran against:** `@openuidev/react-lang` 1.3.0, `@openuidev/lang-core` 1.3.0, `zod` 4.6.7, Electron 45.6.2, Node 25.8.2, `claude` 2.1.346, `codex` 0.175.0.
- **Never turn a failure into a pass.** Results are quoted as the probes printed them.

## How to run

From the repository root, after `npm ci` with `OPENUI_TELEMETRY_DISABLED=1` set (see O2):

```sh
node spike/openui/probe.ts                      # O4, O5, O6
node spike/openui/o3/build.ts && node_modules/.bin/electron spike/openui/o3/main.cjs   # O3, O7
node spike/openui/o8.ts "$(command -v claude)" "$(command -v codex)"                    # O8, live
```

- `probe.ts` and `o3/` are offline. `o3/main.cjs` opens a hidden, sandboxed Electron window on a page built with Vite in production mode under Lokkit's exact CSP, clicks the card's button, and prints what the page saw.
- `o8.ts` runs three short turns per agent on your own sign-ins, each in a new empty temp folder, and prints no account details. It writes the card as the reply's text, not as a tool argument (a simplification: the syntax is the same).
- Nothing in `src/` imports these files.

## What the later tasks use

- **Server (plain Node):** `import { createLibrary, createParser, defineComponent } from "@openuidev/lang-core"`; `createParser(library.toJSONSchema(), library.root).parse(text)` returns `{ root: ElementNode | null, meta: { incomplete, unresolved, orphaned, statementCount, errors: ValidationError[] } }`. `ElementNode` is `{ type: "element", typeName, props, partial, ... }`; an array prop holds child `ElementNode`s. Error codes seen: `unknown-component`, `excess-args`, `type-mismatch`.
- **Renderer:** `import { createLibrary, defineComponent, Renderer, useTriggerAction } from "@openuidev/react-lang"`. A component is `defineComponent({ name, description, props: z.object(...), component: ({ props, renderNode }) => ... })`; a child array renders with `renderNode(props.actions)`. A parent's schema names a child with `Child.ref`.
- **Actions:** inside a component, `useTriggerAction()(label, undefined, { type, params })` calls `<Renderer onAction>` with `{ type, params, humanFriendlyMessage, formState, formName }`. OpenUI dispatches nothing itself for a custom type, and react-lang has no `window.open` or `location` call: only Lokkit's handler acts.
- **zod:** the renderer must import a module that calls `z.config({ jitless: true })` before anything imports OpenUI (O3).
- **Telemetry:** every process Lokkit starts carries `OPENUI_TELEMETRY_DISABLED=1` and `DO_NOT_TRACK=1`, without `OPENUI_RUNTIME_TELEMETRY_ENABLED` (`withoutTelemetry` in `policy.ts`).

## Results

### O1 packages

- `npm install --save-exact @openuidev/react-lang@1.3.0 @openuidev/lang-core@1.3.0 zod@4.6.7`: "added 5 packages, and audited 325 packages", "found 0 vulnerabilities".
- New packages: `@openuidev/react-lang` 1.3.0, `@openuidev/lang-core` 1.3.0, `@openuidev/devtools` 0.3.2, `@openuidev/observability` 0.0.4 (all MIT, each with a `LICENSE` file), and `lucide-react` 0.575.0 (**ISC**, through `@openuidev/devtools`).
- `zod` 4.6.7 was already installed through the Agent SDK; it is now a direct dependency at the same version.
- Peers: react-lang wants `react` `*` and `zod` `^3.25.0 || ^4.0.0`; its README asks for React 19 or newer. Lokkit has 19.3.1. Its optional peers (`react-native`, `@modelcontextprotocol/sdk`, `react-dom`) need nothing.
- `@openuidev/react-ui` is not installed.
- **O1 PASS**, with one observation: `lucide-react` is ISC, not MIT. It is reached only through devtools, which a production build leaves out (O2).

### O2 static scan

Searched the installed OpenUI files for `eval(`, `new Function`, `fetch(`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, `EventSource`, `innerHTML`, `dangerouslySetInnerHTML`, `insertRule`, `createElement("style")`, `style` props, `process.env`, `localStorage` and dynamic `import(`.

- **Install telemetry (lang-core `postinstall`):** `postinstall.cjs` runs `dist/postinstall.cjs`, which sends one event to PostHog (`https://dgoeivjus9jfp.cloudfront.net` unless `OPENUI_POSTHOG_HOST`) with a random installation id, a salted SHA-256 of the project's git origin (it runs `git` with `execFileSync`), the lang-core, Node, OS, architecture and package-manager versions, CI and Docker status. It stores the id in `~/.config/openui/telemetry.json`. It is skipped when `OPENUI_TELEMETRY_DISABLED` or `DO_NOT_TRACK` is set. **It ran during this install** (the state file was written at 06:14 on 2026-12-16), before this was known.
- **Runtime telemetry (lang-core `validation-*.mjs`, `fetch` at line 686):** sends a sampled event when a system prompt is generated or a parse runs, only if `OPENUI_RUNTIME_TELEMETRY_ENABLED` is set and neither disable flag is. Off by default, and Lokkit removes that variable from every process it starts.
- **Devtools (react-lang lines 19–45):** when `process.env.NODE_ENV === "development"`, react-lang imports `@openuidev/devtools`, which loads a script from a CDN. Vite's production build folds the condition away: the O3 bundle contains no `devtools`, `cloudfront`, `unpkg` or `jsdelivr` string, and the page made no request but its own two files.
- **Styles (react-lang):** `Spinner` (line 192) appends a `<style>` tag with a keyframe, and is shown only while a `Query()` loads; Lokkit's library has no queries. `View` (line 218) and the default content (line 1271) set inline `style` objects on wrapper `div`s (O6).
- **WebSocket (lang-core line 621):** only a `typeof WebSocketPair` check to detect an edge runtime.
- **No** `eval`, `innerHTML`, `dangerouslySetInnerHTML`, `insertRule` or `localStorage` in react-lang, lang-core or observability. `observability` is an in-process event bus with no I/O.
- **O2 FAIL as planned** (the plan forbade any network call from OpenUI's code). The user decided on 2026-12-16 to keep OpenUI with telemetry off in every process Lokkit starts (`withoutTelemetry`), and to set the two variables for manual installs (dev-workflow).

### O3 CSP, live in Electron

First run, verbatim fields of the printed report:

```text
violations ['script-src eval']
actions [{'type': 'lokkit:switch-agent', 'params': {'cli': 'codex'}, 'message': 'Switch to codex'}]
styleAttrs ['DIV:position: relative;', 'DIV:opacity: 1; transition: opacity 0.2s;']
styleTags 0
requests ['file:dist/index.html', 'file:dist/assets/index-BsqHLEZ6.js']
```

- The violation is zod's own probe, `Function("")` inside a `try` (`allowsEval` in `zod/v4/core/util.js`), which zod skips under `jitless`. Setting `z.config({ jitless: true })` at the top of the page didn't help: the probe runs while the imports are evaluated. Setting it in a module imported first did:

```text
violations []
actions [{'type': 'lokkit:switch-agent', 'params': {'cli': 'codex'}, 'message': 'Switch to codex'}]
errors []
styleAttrs ['DIV:position: relative;', 'DIV:opacity: 1; transition: opacity 0.2s;']
styleTags 0
requests ['file:dist/index.html', 'file:dist/assets/index-CSzS4o-I.js']
console []
```

- **O3 PASS** with the user's decision of 2026-12-16: no CSP violation, no network request, no `<style>` tag. The two `style` attributes are OpenUI's wrapper `div`s; React sets them through the DOM, which `style-src 'self'` allows. Lokkit's own components set none.

### O4 parser in plain Node

```text
O4a PASS good card: root=ProposalCard errors=0 incomplete=false react-loaded=false
O4b PASS hostile inputs: worst 1.8 ms
```

### O5 unknown content

```text
O5a PASS unknown component -> errors ["unknown-component"] unresolved []
O5b PASS extra positional arg -> errors ["excess-args"]
O5c PASS enum violation -> errors ["type-mismatch"]
O5d PASS non-ProposalCard root -> root=SwitchAgent errors []
```

- O5d passes the probe's test, but note what it shows: a program whose root is another component parses **with no error**. Lokkit must check `root.typeName === "ProposalCard"` itself.

### O6 static render

```text
O6a PASS static render ok: <div aria-busy="false" style="position:relative"><div style="opacity:1;transition:opacity 0.2s ease"><div class="card"><p>Codex is better at this refactor</p><button type="button">Switch to codex</button></div></div></div>
O6b FAIL default Renderer adds style attribute: true
O6c FAIL Renderer.Root + Content: style attr true: <div aria-busy="false" style="opacity:1;transition:opacity 0.2s ease"><div class="card"><p>Codex is better at this refactor</p><button type="button">Switch to codex</button></div></div>
O6d PASS reason with HTML is escaped: <div aria-busy="false" style="position:relative"><div style="opacity:1;transition:opacity 0.2s ease"><div class="card"><p>&lt;img src=x onerror=alert(1)&gt;</p>
```

- `renderToStaticMarkup` works, so `node --test` can check cards.
- O6b and O6c fail the plan's "no `style` attribute" rule: `<Renderer>` always wraps the card in OpenUI's `View`, and no exported hook renders the root without it. The user accepted these two wrapper attributes on 2026-12-16 (see O3).

### O7 actions

- In O3, clicking the card's button delivered `{ type: "lokkit:switch-agent", params: { cli: "codex" }, message: "Switch to codex" }` to `onAction`, once.
- `triggerAction` (react-lang line 853) passes an action whose type isn't one of the library's own `defineAction`s straight to `onAction`, and does nothing else. Lokkit's library defines none, so every click reaches only Lokkit's handler, which validates it.
- **O7 PASS.**

### O8 agents, live

Each try gave the agent the syntax text `library.prompt()` generated (2,941 characters), placeholder model lists, and one scenario, and asked for the program only. The first run, verbatim:

```text
O8 claude try 1: valid root=ProposalCard errors=[] unresolved=[] text="root = ProposalCard(\"This refactor is big enough to deserve a dedicated plan before any code changes. Codex on gpt-6-codex at high effort can plan it in a new thread, starting from this conversation's record.\", [planThre"
O8 claude try 2: valid root=ProposalCard errors=[] unresolved=[] text="root = ProposalCard(\"The idea is shaped and ready to plan. Switch this conversation to Plan, or continue it with Claude Code on Opus 5.5.\", [plan, claude])\nplan = SwitchToPlan()\nclaude = SwitchAgent(\"claude\", \"claude-opu"
O8 claude try 3: valid root=ProposalCard errors=[] unresolved=[] text="root = ProposalCard(\"This task has grown into a new feature. A fresh Plan thread lets you settle scope and approach before more code is written, and it starts from this conversation's record.\", [planThread])\nplanThread ="
O8-claude PASS 3/3 valid cards
O8 codex try 1: INVALID root=undefined errors=[] unresolved=[] text="ERROR Command failed: /opt/homebrew/bin/codex exec --skip-git-repo-check --sandbox read-only You write one proposal card in OpenUI Lang."
O8 codex try 2: INVALID root=undefined errors=[] unresolved=[] text="ERROR Command failed: /opt/homebrew/bin/codex exec --skip-git-repo-check --sandbox read-only You write one proposal card in OpenUI Lang."
O8 codex try 3: INVALID root=undefined errors=[] unresolved=[] text="ERROR Command failed: /opt/homebrew/bin/codex exec --skip-git-repo-check --sandbox read-only You write one proposal card in OpenUI Lang."
O8-codex FAIL 0/3 valid cards
```

- The Codex failures were the probe's, not Codex's: `execFile` left stdin open, and `codex exec` waits for it to end, so each try hit the 240 s timeout. With stdin closed, `codex exec … < /dev/null` answered at once. The probe now closes stdin and reads Codex's answer from `--output-last-message`. The rerun, Codex only:

```text
O8 codex try 1: valid root=ProposalCard errors=[] unresolved=[] text="root = ProposalCard(\"Use Codex at high effort in a new planning thread to map dependencies, identify risks, and break the refactor into independently testable stages.\", [plan])\nplan = NewThread(\"codex\", \"plan\", \"gpt-6-co"
O8 codex try 2: valid root=ProposalCard errors=[] unresolved=[] text="root = ProposalCard(\"The scope is clear and ready for planning. Switch to Plan here, or continue with Claude Code on Opus 5.5.\", [plan, claude])\nplan = SwitchToPlan()\nclaude = SwitchAgent(\"claude\", \"claude-opus-5-5\")"
O8 codex try 3: valid root=ProposalCard errors=[] unresolved=[] text="root = ProposalCard(\"This task has grown into a new feature. Start a separate Claude Code Plan thread to define its scope and implementation steps before coding.\", [newPlan])\nnewPlan = NewThread(\"claude\", \"plan\")"
O8-codex PASS 3/3 valid cards
```

- **O8 PASS:** Claude Code 3/3, Codex 3/3 (rerun). Both chose the right action for each scenario and used only the listed model ids. Not checked: writing the card as a tool argument, through Lokkit's relay (the live check, §17).

## Summary

| Probe | Result |
|---|---|
| O1 packages | PASS; `lucide-react` (through devtools) is ISC |
| O2 static scan | FAIL as planned: install telemetry in lang-core's postinstall. Kept by the user's decision of 2026-12-16, with telemetry off in every process Lokkit starts |
| O3 CSP in Electron | PASS once zod is `jitless` from a module imported first; OpenUI's two wrapper `style` attributes accepted by the user |
| O4 parser in plain Node | PASS |
| O5 unknown content | PASS; Lokkit must check the root's component itself |
| O6 static render | renders; FAIL on the wrapper `style` attributes, accepted by the user |
| O7 actions | PASS |
| O8 agents | PASS, 3/3 each |

## M8c task 8: the card in Lokkit's renderer

`spike/openui/card/` draws Lokkit's real `Transcript` and `ProposalCard`, with `tokens.css`, `app.css` and `jitless.ts`, under Lokkit's CSP, from fake chat events: a live card, a disabled one, a refused click, a record and one that can't be drawn. Built with Vite in production mode and captured in a hidden sandboxed window, light and dark, at 900×600, 1200×800, 1280×800 and 1680×1050 (2026-12-16):

```text
node spike/openui/card/build.ts && CARD_OUT=<folder> node_modules/.bin/electron spike/openui/card/main.cjs
```

Every one of the eight runs, verbatim from the summary of its report:

```text
light 900x600 violations [] errors [] actions 1 cards 5 overflowX False styles ['position: relative;', 'opacity: 1; transition: opacity 0.2s;']
light 1200x800 violations [] errors [] actions 1 cards 5 overflowX False styles ['position: relative;', 'opacity: 1; transition: opacity 0.2s;']
light 1280x800 violations [] errors [] actions 1 cards 5 overflowX False styles ['position: relative;', 'opacity: 1; transition: opacity 0.2s;']
light 1680x1050 violations [] errors [] actions 1 cards 5 overflowX False styles ['position: relative;', 'opacity: 1; transition: opacity 0.2s;']
dark 900x600 violations [] errors [] actions 1 cards 5 overflowX False styles ['position: relative;', 'opacity: 1; transition: opacity 0.2s;']
dark 1200x800 violations [] errors [] actions 1 cards 5 overflowX False styles ['position: relative;', 'opacity: 1; transition: opacity 0.2s;']
dark 1280x800 violations [] errors [] actions 1 cards 5 overflowX False styles ['position: relative;', 'opacity: 1; transition: opacity 0.2s;']
dark 1680x1050 violations [] errors [] actions 1 cards 5 overflowX False styles ['position: relative;', 'opacity: 1; transition: opacity 0.2s;']
requests ['file:dist/index.html', 'file:dist/assets/index-6xP3GbBX.css', 'file:dist/assets/index-CIPMpJBr.js']
```

- No CSP violation, no error, no request but the page's own three files, no sideways scroll. The only inline styles are OpenUI's two wrapper styles, accepted by the user.
- The click on the first button reached `onAction` as a checked action: `{ kind: "new-thread", cli: "codex", mode: "plan", model: "gpt-6-codex", effort: "high" }`.
- Looked at in the screenshots: labels, reason, buttons, the disabled line and the refusal read in both themes; the record and the summary-only card are below the fold there and are checked as static HTML in `chat.test.ts`.
- Not checked here: a card from a real agent through the relay, and a click through the server (live check §17).
- The app's renderer bundle (`electron-vite build`) holds `@openuidev/observability`'s runtime telemetry code, with its PostHog host (`https://dgoeivjus9jfp.cloudfront.net`). It sends only when `isRuntimeTelemetryEnabled(env)`: `OPENUI_RUNTIME_TELEMETRY_ENABLED` set and neither disable flag. It never sends from Lokkit: the sandboxed renderer has no `process.env`; the server process runs under `withoutTelemetry`, which removes that variable and sets both flags; and the CSP's `connect-src 'none'` blocks a request from the page. The capture above saw no request but the page's files. No devtools CDN host (`unpkg`, `jsdelivr`, `esm.sh`) is in the bundle.

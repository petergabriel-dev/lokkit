---
id: ADR-0011
title: The app is React and xterm.js in a sandboxed renderer, built by electron-vite with no dev server, one window per project
status: Active
date: 2026-12-10
readWhen: changing the app's dependencies, build or windows; touching the renderer, preload or IPC; considering T3 Code reuse
---

# ADR-0011: The app is React and xterm.js in a sandboxed renderer, built by electron-vite with no dev server, one window per project

## Decision

- **UI stack:** the renderer is React, bundled with Vite through electron-vite. Terminals are xterm.js with its fit addon, attached to node-pty in the main process. Every dependency is pinned to an exact version in `package.json`.
- **Build:** `npm start` builds main, preload and renderer into `out/`, then starts Electron. There's no dev server and no debugging port, and Lokkit exits if started with `--inspect…` or `--remote-debugging-port`. Packaging waits for M6.
- **Windows:** one project per window. The main process shows the folder dialog and checks the choice; the renderer never passes a path. A session belongs to the window that started it, and ends when its tab or window closes or the app quits. *M3 (2026-12-10):* sessions are rows in a thread list, not tabs, and closing one keeps its row as a past thread ([ADR-0015](ADR-0015-threads-notes-resume-and-relink.md), which supersedes this tabs detail only).
- **Renderer baseline:**
  - sandboxed, with context isolation, no Node integration and no webviews;
  - navigation only to the app's own `index.html`, `window.open` denied, every permission request denied;
  - a CSP with scripts from `'self'` only, `connect-src 'none'`, and inline styles allowed for xterm;
  - a typed preload API, with each IPC message's sender and payload checked in the main process;
  - agent output only as xterm terminal data, never as HTML.
- **Dependency rule:** no runtime dependencies and no build step still apply to `src/docs/` and `src/cli/`, which never import app code. `src/app/` has its own pinned dependencies.
- **T3 Code:** nothing borrowed in M2. Reuse is decided per feature later, with the MIT licence notice ([ADR-0001](ADR-0001-electron-app-running-unmodified-agent-clis.md)).

## Why

- The user chose the React and Vite renderer, xterm.js with node-pty, packaging in M6 and the scoped dependency rule on 2026-12-09, in the M2 discussion. The draft spec's Electron Forge is a packager, so it's M6's question.
- The agents are the unmodified CLIs ([ADR-0001](ADR-0001-electron-app-running-unmodified-agent-clis.md)), full-screen terminal programs that need a real PTY and a terminal emulator.
- Vite's dev server is a network listener, which [invariant 7](../invariants.md) and [ADR-0008](ADR-0008-no-network-listener.md) rule out.
- [Invariant 10](../invariants.md) needs a renderer without Node access that renders no raw HTML.
- Inline styles: xterm 6 writes `<style>` elements at run time, and under `style-src 'self'` the terminal rendered unstyled, with 8 CSP errors. The user approved `'unsafe-inline'` for styles on 2026-12-09.
- One window per project keeps every session in one window to one folder, and a dialog in the main process keeps the renderer from naming paths.
- Verified on 2026-12-10: no listener with sessions running and no process left after quitting (live-session checklist AP6, AP10 and AP11), plus `policy.test.ts`'s window, navigation, CSP, raw-HTML and npm-script tests.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/conventions.md`
- `docs/engineering/dev-workflow.md`
- `docs/engineering/traps.md`
- `docs/checklists/live-sessions.md`

Code:

- `package.json`
- `electron.vite.config.ts`
- `src/app/main/main.ts`
- `src/app/main/policy.ts`
- `src/app/main/sessions.ts`
- `src/app/preload/preload.ts`
- `src/app/renderer/index.html`
- `src/app/renderer/App.tsx`
- `src/app/renderer/SessionPanel.tsx`
- `src/app/renderer/SessionTabs.tsx` (removed in M3; `ThreadList.tsx` replaces it)

## Consequences

- Good: the renderer has no Node access and no network, and agent output can't act as HTML.
- Good: one command builds and starts the app, and tests run the main-process code under plain Node.
- Bad/risk: Electron and node-pty are native, so upgrades need a compatibility check. npm unpacks node-pty's `spawn-helper` without its execute bit, which a `postinstall` script fixes.
- Bad/risk: no hot reload. Every change, prompts included, needs a rebuild and restart.
- Bad/risk: `'unsafe-inline'` widens the CSP for styles. Scripts are unaffected.
- Bad/risk: Node opens an `--inspect` port before Lokkit's check runs, so the packaged build needs Electron's inspect fuse turned off (M6).

## Read when

- changing the app's dependencies, build or windows
- touching the renderer, preload or IPC
- considering T3 Code reuse

## Supersedes

- No ADR. Settles roadmap row 14, the UI stack that [architecture](../architecture.md) had deferred to M2.

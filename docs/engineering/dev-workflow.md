## Dev-workflow

The code so far is the `lokkit docs` CLI and its docs module (M1), the Electron app with Discuss and Plan sessions (M2), its MCP relay, saved plans, threads and notes (M3), and the M0 spike.

### Lokkit (`src/`)

- **Node:** the first `node` on PATH must be 22.18 or newer. Homebrew's Node 25.8.2 (`/opt/homebrew/bin/node`) works; `/usr/local/bin/node` 22.17.0 doesn't ([traps](traps.md)). `node -p process.features.typescript` prints `strip` on a Node that can run the code.
- **Setup:** `npm install`.
  - Its `postinstall` script sets the execute bit on node-pty's prebuilt `spawn-helper`, which npm unpacks without it ([traps](traps.md)).
  - No native rebuild is needed: node-pty 1.1.0's N-API prebuilds load under Electron 45 (M2 task 3).
- **Tests:** `npm test` runs `src/**/*.test.ts`, `test/**/*.test.ts` and the spike's tests. None of them starts an agent or reads Pi.
- **Typecheck:** `npm run typecheck` (`tsc`, no output files).
- **Running the CLI from source**, from the folder of the repository you want to work on:
  - `node <path-to-lokkit>/src/cli/lokkit.ts docs <init [--dry-run]|check|update>`;
  - or `npm link` in this repository, then `lokkit docs …` anywhere. This worked on 2026-12-09 with Node 25.8.2. `npm unlink -g lokkit` removes it.
- **Golden fixtures** (roadmap rows 12–13):
  - `npx --yes tsx scripts/pi-docs-goldens.ts ~/Documents/Projects/pi-extensions` regenerates `test/fixtures/` from `pi-docs`' own output, then runs `pi-docs`' check on what Lokkit writes. It prints PASS or FAIL per check and exits 1 on any FAIL.
  - Re-run it after `pi-extensions` changes its docs or `pi-docs`, commit the new fixtures, and run `npm test`.
  - It reads `pi-extensions` and writes only under `test/fixtures/` and temp folders. `npm test` never runs it ([invariant 8](invariants.md)).

### The app (`src/app/`)

- **Start it from a plain terminal** (Terminal.app), not cmux, Claude Code or Pi: `cd <path-to-lokkit> && npm start`.
  - It runs `electron-vite build`, then Electron on `out/`.
  - There's no dev server and no hot reload ([invariant 7](invariants.md)). After any change, prompts included, quit and run `npm start` again: the prompts are bundled at build time.
  - A plain terminal, because an agent's shell is already inside a Seatbelt sandbox, and Claude sessions need their own ([traps](traps.md)).
- **Choosing a CLI:** `LOKKIT_CLAUDE_BIN` and `LOKKIT_CODEX_BIN` replace the PATH lookup. A path that isn't an executable file gives the panel's failed state (live check AP11).
- **DevTools:** View → Toggle Developer Tools (⌥⌘I). Lokkit refuses to start with `--inspect…` or `--remote-debugging-port`, and exits with code 1.
- **Checking for a listener:** with sessions running, the M12 command in the [live-session checklist](../checklists/live-sessions.md) (§9.1) lists Lokkit's pids, then should print only `(end lsof)`, then a count of at least 1 for `mcp.sock`. Since M3, AP6's `pgrep -f` also matches the agent sessions, whose arguments name Electron's path for the relay, and Claude Code listens on a `127.0.0.1` port in every session ([traps](traps.md)).
- **Checking for leftover processes:** a few seconds after quitting, the AP10 command should print `none`: no Lokkit process and no session process is left. For a process that detached from its session, use RF7 in the checklist.
- **Checking SIGUSR1:** with Lokkit running, no session needed, run `kill -USR1 "$(pgrep -o -f node_modules/electron/dist/Electron.app)"`. The oldest match is the main process, which starts before its helpers. The AP6 command should then still print only `(end lsof)`. Before the fix, the signal opened `127.0.0.1:9229` (review F7). The test "invariant 7: main takes SIGUSR1" guards the listener.

### Lokkit's state (M3)

- **Where:** `~/Library/Application Support/Lokkit/` (Electron's `userData`).
  - `projects/<key>/`: one folder per project, `<key>` being the first 32 hex characters of the SHA-256 of its real path. It holds `project.json` (the path), `state.json` (threads, plans and notes) and `plans/<id>.md`.
  - `run/mcp.sock`: the socket, present only while Lokkit runs.
- **Finding a project's folder:** `grep -H '"path"' ~/Library/Application\ Support/Lokkit/projects/*/project.json`.
- **Reading its state:** `node -e 'const s=require(process.argv[1]);console.log({version:s.version,threads:s.threads.length,plans:s.plans.map(p=>p.status+" "+p.title),notes:s.notes.length})' "<folder>/state.json"`.
- **Read only.** Quit Lokkit before changing anything there. A `state.json` it can't read stops all writes to that project until fixed, and a plan file whose SHA-256 no longer matches is refused when read ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)). To start a project over, quit Lokkit and move its folder aside.
- **No trace switch.** The relay and main process log nothing per call. The traces used for live check M9 (`LOKKIT_TRACE`, `LOKKIT_MCP_TRACE`) were removed once M9 was answered (854e161). To see what an agent did, read the thread's plans and notes in the pane or in `state.json`.

### After a Claude Code or Codex update

The session panel warns when an installed CLI's version differs from `EXPECTED_VERSIONS` in `src/app/main/policy.ts` ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md), CLI updates).

1. Follow §8 of the [live-session checklist](../checklists/live-sessions.md): the fixture, the preflight, the updated CLI's steps and the After checks, recorded as a dated run.
2. Change `EXPECTED_VERSIONS` only after every step passes.

- **Probing Lokkit's exact launch from Terminal:** `scripts/probe-launch.ts` prints a shell script that starts a CLI with `buildLaunch`'s arguments, swapping only the mode prompt for a neutral probe prompt. It asserts that nothing else differs. Usage is in the file's header and in §4.7 of the checklist. You run the script, so you start the session (invariant 6). Put probe rules and settings only in the fixture, then `setup --reset`.
- **Evidence:** quote output verbatim, and leave out:
  - account emails and org names, including inside plugin ids. `/status` shows both, and the session id: record only "logged in: yes" and the model;
  - session and thread ids, including the resume ids the CLIs print on exit;
  - tokens, and the home folder's username. Write the home folder as `~` and the temp folder as `$TMPDIR`;
  - Lokkit's own plan, thread and note ids: write a plan id as `p-…`.

### M0 launch-limits spike (`spike/m0/`)

A dev-only launcher, not shipped. It's kept for the fixture the live-session checklist uses, and for `check`'s model-free Codex sandbox probes (checklist PF2). It has no dependencies.

- **Run it in a plain terminal** (Terminal.app), not cmux, Claude Code or Pi ([traps](traps.md)). Commands run from the repo root.
- **Commands:**
  - `node spike/m0/launch.mjs setup` creates `~/.lokkit-spike`: a fixture repo, worktrees `build-1` and `build-2`, and canary hooks.
  - `node spike/m0/launch.mjs setup --reset` deletes `~/.lokkit-spike`, and nothing else, then creates it again.
  - `node spike/m0/launch.mjs check` runs the checks that need no model session: `claude auth status`, `codex features list`, `codex mcp list` and `codex sandbox`, including the `lokkit_ro` profile rows.
- **`print` and `run` are the M0 record, not Lokkit's launch.** Unlike `buildLaunch`, they pass no `--system-prompt-snapshot off` and no `--disable multi_agent`, allow `mcp__lokkit` rather than `Bash` in Discuss and Plan, and add `--disable memories` only as a fallback (`spike/m0/launch.mjs:207-256`). Test Lokkit's limits through Lokkit, with the live-session checklist. The fallbacks are listed in §6 of `spike/m0/CHECKLIST.md`.
- **Tests:** `node --test 'spike/m0/**/*.test.mjs'`, also part of `npm test`. They need no model session.
- **Evidence** for M0 is in `spike/m0/CHECKLIST.md`.

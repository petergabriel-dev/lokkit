## Dev-workflow

The code so far is the `lokkit docs` CLI and its docs module (M1), the Electron app with Discuss and Plan sessions (M2), its MCP relay, saved plans, threads and notes (M3), Builds (M4a), plan changes and docs setup (M4b), skills and the MCP allowlist (M5), notifications and packaging (M6), the chat view with its two agent drivers and sign-in (M7), the server process (M8a), and the M0 and M7 spikes. M7 removed the terminal and scratch worktrees.

### Lokkit (`src/`)

- **Node:** the first `node` on PATH must be 22.18 or newer. Homebrew's Node 25.8.2 (`/opt/homebrew/bin/node`) works; `/usr/local/bin/node` 22.17.0 doesn't ([traps](traps.md)). `node -p process.features.typescript` prints `strip` on a Node that can run the code.
- **Setup:** `npm install`. There's no native module and no `postinstall` step of Lokkit's own since M7, when `node-pty` went.
  - **Turn OpenUI's install telemetry off first (M8c):** `@openuidev/lang-core` has a `postinstall` script that reports each install to its makers (a random id, a salted hash of the git origin, versions, OS, CI) unless `OPENUI_TELEMETRY_DISABLED=1` or `DO_NOT_TRACK=1` is set. Set them in your shell profile, or run `OPENUI_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 npm ci`. Every process Lokkit itself starts already has both set, a Build's setup command included (`withoutTelemetry` in `policy.ts`). Probe O2 in `spike/openui/CHECKLIST.md`.
- **Tests:** `npm test` runs `src/**/*.test.ts` and `test/**/*.test.ts`, two files at a time so that the Mac stays usable. None of them starts an agent or reads Pi. The Build tests (`git.test.ts`, `builds.test.ts`, `actions.test.ts`) run the real `git` on repositories in temp folders, so `git` must be on PATH.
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
  - A plain terminal, because an agent's shell is already inside a Seatbelt sandbox, and Lokkit starts every agent under its own data-folder rule: sandboxes can't nest, so no session would start ([traps](traps.md)).
- **Choosing a CLI:** `LOKKIT_CLAUDE_BIN` and `LOKKIT_CODEX_BIN` replace the PATH lookup. A path that isn't an executable file gives the panel's failed state (live check AP11).
- **DevTools:** View → Toggle Developer Tools (⌥⌘I). Lokkit refuses to start with `--inspect…` or `--remote-debugging-port`, and exits with code 1. There's no Reload menu item: `location.reload()` in the DevTools console reloads the window, which ends its sessions.
- **Checking for a listener:** with sessions running, the M12 command in the [live-session checklist](../checklists/live-sessions.md) (§9.1) lists Lokkit's pids, then should print only `(end lsof)`, then a count of at least 1 for `mcp.sock`. Since M3, AP6's `pgrep -f` also matches the agent sessions, whose arguments name Electron's path for the relay, and Claude Code listens on a `127.0.0.1` port in every session ([traps](traps.md)).
- **Checking for leftover processes:** a few seconds after quitting, the AP10 command should print `none`: no Lokkit process and no session process is left. For a process that detached from its session, use RF7 in the checklist.
- **Checking SIGUSR1:** with Lokkit running, no session needed, run `kill -USR1 "$(pgrep -o -f node_modules/electron/dist/Electron.app)"`. The oldest match is the Electron process, which starts before its helpers. Since M8a, signal the server too (below). The AP6 command should then still print only `(end lsof)`. Before the fix, the signal opened `127.0.0.1:9229` (review F7). The test "invariant 7: main takes SIGUSR1" guards the listener.

### The browser checks (`test/ui/composer/`)

The window's own checks in Chromium, on fixtures: no agent, no Electron, no Lokkit server. They aren't part of `npm test`.

- **All of them:** `sh test/ui/composer/run.sh` from Terminal.app. It prints one PASS or FAIL line per check and exits 1 on any FAIL. **One matrix:** `ONLY=library sh test/ui/composer/run.sh`.
- **Project tabs (2026-12-27):** the strip is `ONLY=strip sh test/ui/composer/run.sh` and the list and the note are `ONLY=overlay sh test/ui/composer/run.sh`. For their screenshots, open `?strip` with playwright-cli and run-code `shots-tabs.js`; the images go in `out/ui-composer/shots`. Neither has run yet: the Build that wrote them couldn't start a browser.
- **The worker window (2026-12-28):** `ONLY=window sh test/ui/composer/run.sh` (`NESTED=1` inside a session) opens `?app&window`, the `windowFixture` in `test/ui/composer/app.tsx`. `window.js` checks each window state at 900×600 and 1440×900: the bar inside the window, both panes scrolling by themselves, the bar's words, the "…" rows, Escape's order, Refresh changes then Return, the wrapped diff line, Copy, and the 10,000-line task picked under 100 ms. Its screenshots go in `out/ui-composer/shots/window-*`; `vite build` empties that folder on every run, so copy them out first.
- **Settings and the chat's cards (2026-12-28):** `settings`, `shots-settings` and `settings-snippets` for the page; `approvals`, `connections` and `sign-in` for the email card, the connection card and the sign-in line, all on `?app`. Their screenshots go in `out/ui-composer/shots`. They ran with `NESTED=1` in the Build that wrote them.
- **A matrix can't count on a fresh browser:** `run.sh` uses one for all of them, so what an earlier one saved (`localStorage`) is still there. Clear it first where it matters, as `settings.js` does.
- **Inside a Lokkit session, a Build included:** `NESTED=1 sh test/ui/composer/run.sh`. It starts Chromium with `nested.json`, which turns Chromium's own sandbox off, because it can't nest in Lokkit's rule ([traps](traps.md)). Only for this fixture page, which is Lokkit's own code on `127.0.0.1`: never open another page that way.
- **One run at a time:** runs share `out/ui-composer`, a port and a browser session.
- **What it needs:** `playwright-cli` and Chrome, both already installed. A Build never installs them.
- **What it can't show:** VoiceOver, native menus and dialogs, notifications and real agents. Those are in the [live-session checklist](../checklists/live-sessions.md).

### The fake MCP server (`test/fakes/mcp-server.ts`)

For tests and the live checks (§37 of the [live-session checklist](../checklists/live-sessions.md)): made-up tools, on this Mac only. Its `send_message` sends nothing; it adds a line to a file.

- **As a server on this Mac:** `node <path-to-lokkit>/test/fakes/mcp-server.ts`. `FAKE_MCP_FILE` says which file.
- **At an address:** add `--http`, for `http://127.0.0.1:4810/mcp`. With `--sign-in` it wants a browser sign-in; `--at-once` skips its Allow page, `--refuse` lets no agent register, and `--seconds=60` makes a sign-in run out. `--port=<n>` changes the port.
- **Never test with a real email connector** (Peter, 2026-12-28): added in Settings under the name `claude_ai_Gmail`, with the real one off, this server's tools carry Gmail's names, so the email card can be checked without an email.

### The server process (M8a)

The Electron process starts the server, `out/main/server.js`, on its own binary as Node, before the first window ([ADR-0023](decisions/ADR-0023-a-server-process-owns-lokkits-state-and-agents.md)).

- **Finding it:** `pgrep -P <app pid> -f server.js`. Its command line is the app's binary, then `…/out/main/server.js`: `Electron` in a dev run, `Lokkit` in the packaged app. Agents are its children, not the app's, and each agent's relay is the agent's child.
- **Its output:** the server inherits the app's stdout and stderr, so in `npm start` its lines show in the same terminal, prefixed `lokkit server:` for an uncaught error. It also logs the Agent SDK's own warnings there, such as `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED`. Nothing goes to a file.
- **The channel:** fd 3 of the server, a Unix socket pair with the app. `lsof -nP -a -p <server pid> -d 3` shows it; no agent or relay holds it (checklist §15, P3).
- **Ending:** Quit, Ctrl-C in the `npm start` terminal, and `kill -9` of the app each end the server and every agent within a second or two (§15, Q1–Q3). If the server dies first, the app shows "Lokkit has to quit" and exits; `run/mcp.sock` may be left, and the next start replaces it (Q4).
- **Signals:** the server takes `SIGUSR1` like the app, so check both: `kill -USR1 <server pid>`, then the listener check.
- **Debugging it:** it refuses to run with an inspector open, and without the app's channel (`node out/main/server.js` alone exits 1). Test its methods with `api.test.ts` instead, which needs no Electron.

### A separate test copy

For live checks that must not touch your own Lokkit's data. Used for §28.3 of the [live-session checklist](../checklists/live-sessions.md).

- **Start it** from Terminal.app, never from a Lokkit session, after quitting your own Lokkit. `env -i` keeps an agent's variables out:

  ```sh
  cd <path-to-lokkit> && npx electron-vite build
  env -i HOME="$HOME" USER="$USER" LOGNAME="$LOGNAME" SHELL="$SHELL" TMPDIR="$TMPDIR" LANG=en_US.UTF-8 \
    PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
    OPENUI_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 \
    node_modules/electron/dist/Electron.app/Contents/MacOS/Electron . \
    --user-data-dir="$HOME/Library/Application Support/Lokkit-live-<n>"
  ```

- **Its own:** projects, plans, conversations, snippets and `mcp.sock`. Keep the folder's name short ([traps](traps.md)).
- **Still shared:** the agents' sign-ins and settings, and `~/.lokkit/worktrees/`. Open only fixture repositories in it.
- **Find its processes** with `pgrep -f Lokkit-live-<n>`. Take the SHA-256 of every file under your own `Lokkit/projects/` before and after, and compare.

### Lokkit's state (M3)

- **Where:** `~/Library/Application Support/Lokkit/` (Electron's `userData`). `npm start` names it `lokkit`; on a case-insensitive disk, as on this Mac, that's the same folder, so a dev run and the packaged app share state.
  - `projects/<key>/`: one folder per project, `<key>` being the first 32 hex characters of the SHA-256 of its real path. It holds `project.json` (the path), `state.json` (threads, plans and notes; since M10a a planner's thread names its conversation in `startedBy`) and `plans/<id>.md`, and since M8b `conversations/<thread>.jsonl`: each conversation's log, one chat event per line (`user`, `text`, `tool`, `question`, `notice`), appended as it happens.
  - `projects/models.json` (M8b): each agent's last reported model list, used by the Model selects and Build approval.
  - `projects/settings.json`: the whole app's settings. Deleting it while Lokkit is closed brings back the start values.
  - `run/mcp.sock`: the socket, present only while Lokkit runs.
- **Finding a project's folder:** `grep -H '"path"' ~/Library/Application\ Support/Lokkit/projects/*/project.json`.
- **Reading its state:** `node -e 'const s=require(process.argv[1]);console.log({version:s.version,threads:s.threads.length,plans:s.plans.map(p=>p.status+" "+p.title),notes:s.notes.length})' "<folder>/state.json"`.
- **Reading a conversation's log** (M8b): the thread's id is its `id` in `state.json`'s `threads`. This prints each line's number, kind and first 100 characters, and skips a torn last line:

  ```sh
  node -e 'require("fs").readFileSync(process.argv[1],"utf8").split("\n").forEach((l,i)=>{try{const e=JSON.parse(l);const t=e.type==="tool"?e.name+": "+e.summary:e.type==="question"?e.questions.map(q=>q.question).join(" / "):e.text;console.log(String(i+1).padStart(4),e.type.padEnd(8),String(t).replace(/\s+/g," ").slice(0,100))}catch{}})' "<folder>/conversations/<thread>.jsonl"
  ```

  These are line numbers, not the row numbers that `read_conversation` and the handoff use: a tool or question logged again as it changes keeps one row (`conversationRows` in `handoff.ts`). It shows conversation text, so don't paste its output where an account or secret could leak.
- **State version 3** (M8b): the first save from M8b writes `state.json` as version 3, which an older Lokkit refuses. Since a dev run shares this folder with the packaged app, `npm start` on M8b upgrades the packaged app's projects too; move the pinned copy forward first ([traps](traps.md)).
- **State version 4** (M9a): the first save from M9a writes `state.json` as version 4 (Home threads and per-project `defaults`), which M8b and M8c refuse. As with version 3, `npm start` on M9a upgrades the packaged app's projects too; move the pinned copy forward to M9a first ([traps](traps.md)).
- **State version 5** (M10a): the first save from M10a writes `state.json` as version 5 (a planner thread's `startedBy`, its conversation), which M9a to M9c refuse. Reading a version 1 to 4 file, the latest Home adopts the open Builds, the requested drafts and their planners; nothing else changes. As with versions 3 and 4, `npm start` on M10a upgrades the packaged app's projects too; move the pinned copy forward to M10a first ([traps](traps.md)) (`store.test.ts`, "M10a T3: versions 1 to 4 read as 5 without loss; startedBy comes only with version 5").
- **State version 6** (M10c): the first save from M10c writes `state.json` as version 6 (each project's commit `offers`), which M10a and M10b refuse. Reading a version 1 to 5 file migrates it with no offers; nothing else changes. As with the earlier versions, `npm start` on M10c upgrades the packaged app's projects too. Before the first dev run, quit Lokkit and copy `~/Library/Application Support/Lokkit` to `Lokkit-before-m10c` beside it, and move the pinned copy forward to M10c after the merge ([traps](traps.md)) (`store.test.ts`, "M10c T3: version 6 adds offers; every older version migrates; a bad offer refuses the file").
- **The away time** (M9c): `state.json` stays version 4. A project whose away time was saved in Settings → Defaults carries `defaults.awayMinutes`, and a copy from before M9c refuses that whole file: its `isDefaults` accepts only the `home` and `planner` keys. It then writes nothing to that project, so nothing is lost. Saving 5, the default, removes the key. Before running a pinned copy from before M9c on a project, set its away time back to 5 or move the copy forward (`store.test.ts`, "M9c T2: the away time saves a whole number from 1 to 240, removes 5 or a left-out value, and refuses the rest without a write").
- **Read only.** Quit Lokkit before changing anything there. A `state.json` it can't read stops all writes to that project until fixed, and a plan file whose SHA-256 no longer matches is refused when read ([ADR-0014](decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md)). To start a project over, quit Lokkit and move its folder aside.
- **No trace switch.** The relay, the Electron process and the server log nothing per call. The traces used for live check M9 (`LOKKIT_TRACE`, `LOKKIT_MCP_TRACE`) were removed once M9 was answered (854e161). To see what an agent did, read the thread's plans and notes in the pane or in `state.json`, and since M8b its conversation's log (above).

### Builds (M4a)

- **Where a Build lives:**
  - its worktree: `~/.lokkit/worktrees/<project key>/<build id>`, with `<project key>` as under Lokkit's state above and `<build id>` as `b-` plus 12 hex characters;
  - its branch: `lokkit/<build id>`, in the project's own repository;
  - its record: `builds` in the project's `state.json`, with its base branch and commit, its ticks (one commit per task), follow-up commits, any waiting change request or question, and how the setup command ended.
- **Reading a project's Builds:** the S2 command in §10.2 of the [live-session checklist](../checklists/live-sessions.md) prints the setup command, each plan's Build request and each Build's status, with no ids. The G command there lists the Build branches and their commits. `git -C <project> worktree list` shows the worktrees git knows.
- **A paused Build** is an active Build with no running session: Stop Build, closing its thread or window, or quitting. Its worktree and branch stay until you merge or discard it.
- **Cleaning up a leftover worktree:**
  - Use Discard Build in Lokkit whenever the Build still has a row. It works when the folder or the branch was already deleted by hand: Lokkit then only makes git forget them.
  - If Lokkit has no record of it, such as after its state folder was moved aside, quit Lokkit and use git itself: `git -C <project> worktree remove --force <path>`, then `git -C <project> worktree prune` and `git -C <project> branch -D lokkit/<build id>`.
  - Don't delete a folder under `~/.lokkit/worktrees` with `rm` while its Build is active and you still want its work: the commits are on the branch, but uncommitted work is only in the folder.
  - An empty `~/.lokkit/worktrees/<project key>/` folder stays after the last Build goes, with an empty `staging` folder in it if M4b–M6 made scratch worktrees there. They're harmless.
- **The setup command:** Settings → Builds saves one line per project in `state.json` (`setupCommand`), never in the project. It runs in each new Build worktree before the agent starts, outside any sandbox, with `LOKKIT_PROJECT` and `LOKKIT_WORKTREE` set. To see that it ran, have it write a file under `$TMPDIR`, as U1 of §10.2 does.
- **Commits Lokkit makes** carry the trailers `Lokkit-Build`, and `Lokkit-Task` or `Lokkit-Change`: `git log --format='%h %s%n%(trailers)' main..lokkit/<build id>`.
- **Live checks after changing Build code:** §14.3 of the [live-session checklist](../checklists/live-sessions.md) for the loop in the app, and §14.2 for the data-folder rule. `scripts/probe-launch.ts`, which printed the terminal-era launch for §10.1, went in M7 with `buildLaunch`.
- **Driving Lokkit by automation:** File-menu items act on the focused window, so they do nothing while Lokkit isn't the active app. Bring it to the front first.

### Plan changes and docs setup (M4b)

- **Leftover scratch worktrees** (M4b–M6; removed in M7): Lokkit no longer makes, sweeps or removes them, so any left on a Mac stay until you remove them by hand. Quit Lokkit, then for each project:
  - `git -C <project> worktree list` shows them as `~/.lokkit/worktrees/<project key>/s-<thread id>` (or under `staging/`), detached, with no branch;
  - `git -C <project> worktree remove --force <path>` for each, then `git -C <project> worktree prune`;
  - a folder there that git doesn't list holds nothing of git's: look at it, then delete it yourself. Never touch a `b-…` folder this way while its Build is active: that's a Build's worktree (Builds, above).
- **Reading a plan change:** the PC command in §11.2 of the [live-session checklist](../checklists/live-sessions.md) prints, per Build, `planChange:none`, `proposed` or `revised`. S2's `pending:` field is a review's requested changes, not a plan change.
- **Docs setup** from the Plans pane does what `lokkit docs init` does, then commits; in a project that isn't on a branch of a git repository it can commit to, it writes the docs and commits nothing. Its commit carries `Lokkit-Docs: init`: `git log --format='%h %s%n%(trailers)' -1`.
- **Live checks after changing this code:** §11.2 of the checklist for the app.

### The pinned app copy (M5)

From M5, Lokkit builds itself. It runs from a separate copy of this repository, so a Build's merge into `main` never changes the app that's running ([roadmap](../roadmap.md), Rules).

- **Where:** `~/Documents/Projects/lokkit-app`, a clone of this repository, detached at the commit of `main` it was last moved to. Nobody edits it by hand.
- **Making it:** `git clone ~/Documents/Projects/lokkit ~/Documents/Projects/lokkit-app`, then in it `git checkout --detach <commit>` and `npm ci`.
- **Starting it (from M6, the packaged copy):** from Terminal.app in the copy, after `npm ci` (no `postinstall` or PTY helper since M7) and `npm run package` (Packaging, below): `open --env LOKKIT_CLAUDE_BIN=$HOME/.local/share/claude/versions/2.1.346 dist/Lokkit-darwin-arm64/Lokkit.app`, then File → Open Project… on this repository. `LOKKIT_CLAUDE_BIN` keeps Claude Code at the verified version (`EXPECTED_VERSIONS`, 2.1.346 since M7) while a newer one is on PATH, since Claude Code updates itself. Without it the session panel warns of the difference. The packaged app reads the login shell's PATH at start; the variable still wins for Claude Code.
- **Starting it from source,** as before M6: `cd ~/Documents/Projects/lokkit-app && LOKKIT_CLAUDE_BIN=~/.local/share/claude/versions/2.1.346 npm start`. It doesn't read the login shell's PATH, and it runs no fuses.
- **Moving it forward:** quit Lokkit, then in the copy `git fetch origin main` (its `origin` is this repository) and `git checkout --detach FETCH_HEAD`, `npm ci`, `npm run package`, and start it again. Move it on purpose, after a merge you want to run, never during a Build. First moved to the packaged copy at `7689680` (M6 merged, checklist §13.4); moved to `df2cffa` (M9c merged) on 2026-12-17, to `b58f136` (M10a merged) on 2026-12-19, to `6b94360` (M11 and the live-session fixes merged) on 2026-12-23, with the data folder copied to `Lokkit-before-m11` first, and to `dbc43fa` (L41 to L46 merged) later that day, without a copy, since only the renderer had changed.
- **The setup command** for this repository is `npm ci`.
- **Logins:** the agents use your normal `~/.claude` and `~/.codex`. A signed-out CLI shows Sign in… in its panel (M7).
- **One Lokkit at a time:** the copy and any other run of Lokkit share the app data folder.

### Packaging (M6)

The three local artifacts: the DMG, the ZIP and the CLI tarball ([ADR-0020](decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md)). `npm run package` publishes nothing; that is Releasing, below. Install and first start are in the [README](../../README.md).

- **Making them:** from Terminal.app in a checkout, after `npm ci`: `npm run package` (`scripts/package.ts`). It needs Electron's cached zip in `~/Library/Caches/electron`, which `npm ci` leaves there; the zip is checked offline against `node_modules/electron/checksums.json`. `npm pack` writes npm's cache in `~/.npm`, which a Build's sandbox blocked until M7: run it from Terminal.app.
- **What it needs:** macOS 26 and Xcode 26, selected with `xcode-select` (`xcode-select -p` names the Xcode app, not `/Library/Developer/CommandLineTools`): Xcode's `actool` compiles `assets/icon/Lokkit.icon`. Without them packager stops with an error. To package anyway, take the `.icon` out of `ICONS` in `scripts/package.ts` and its test; the app then has only the light `.icns`.
- **What's in the app:** the Agent SDK's JavaScript ships in `node_modules`; its per-platform Claude Code binaries (`@anthropic-ai/claude-agent-sdk-<platform>`, about 320 MB) are left out, because Lokkit always runs your own `claude` (M7). Their folders stay, empty.
- **Where they land, in `dist/`** (git ignores it): `Lokkit-darwin-arm64.dmg`, `Lokkit-darwin-arm64.zip` and the unpacked `Lokkit-darwin-arm64/Lokkit.app`; `lokkit-<version>.tgz`; and `cli-stage/`, the CLI's built files. Each run replaces them, but a tarball of another version stays. `dmg-stage/` is there only while the DMG is made, or after that failed.
- **Checking the app:** `codesign -v --deep dist/Lokkit-darwin-arm64/Lokkit.app` prints nothing and exits 0. `node node_modules/@electron/fuses/dist/bin.js read --app dist/Lokkit-darwin-arm64/Lokkit.app` lists `RunAsNode is Enabled` and `EnableNodeCliInspectArguments is Disabled`, the rest at Electron's defaults. Both passed on a package built in the M6 Build.
- **Checking the DMG:** this mounts it without a Finder window, checks it, and unmounts it. It should print "signature ok", the fuses as above, `/Applications`, "layout ok", "picture ok" and "not mounted".

  ```sh
  M="$(mktemp -d)" && hdiutil attach -readonly -nobrowse -mountpoint "$M" dist/Lokkit-darwin-arm64.dmg >/dev/null
  codesign --verify --deep --strict "$M/Lokkit.app" && echo "signature ok"
  node node_modules/@electron/fuses/dist/bin.js read --app "$M/Lokkit.app"
  readlink "$M/Applications"
  cmp "$M/.DS_Store" assets/dmg/DS_Store && echo "layout ok"
  cmp "$M/.background.tiff" assets/dmg/background.tiff && echo "picture ok"
  hdiutil detach "$M" >/dev/null; hdiutil info | grep -q Lokkit-darwin-arm64.dmg || echo "not mounted"
  ```

  How the window looks needs your eyes: §46 of the [live-session checklist](../checklists/live-sessions.md).
- **What the DMG costs** (2026-12-31, macOS 26.6.2): 13 s of a 31 s `npm run package`, and 137.9 MB against the ZIP's 144.1 MB.
- **Making the DMG's picture again:** edit `assets/dmg/background.svg` by its spec ([DmgWindow](../design/components/DmgWindow.md)), then, from the repository's root:

  ```sh
  T="$(mktemp -d)"
  sed 's/width="640" height="480" viewBox/width="1280" height="960" viewBox/' assets/dmg/background.svg > "$T/2x.svg"
  sips -s format tiff -s formatOptions lzw assets/dmg/background.svg --out "$T/1x.tiff"
  sips -s format tiff -s formatOptions lzw "$T/2x.svg" --out "$T/2x.tiff"
  sips -s dpiWidth 144 -s dpiHeight 144 "$T/2x.tiff"
  tiffutil -cat "$T/1x.tiff" "$T/2x.tiff" -out assets/dmg/background.tiff
  tiffutil -info assets/dmg/background.tiff
  ```

  The last line should show 640 wide at 72 dpi and 1280 wide at 144 dpi. Open the picture and read its words. Other ways to make it go wrong ([traps](traps.md)).
- **Making the DMG's layout file again,** only when an icon's place, the window or a name changes: edit `assets/dmg/layout.py`, then run this. It needs the network once, for `dmgbuild`, and keeps it in a temporary folder.

  ```sh
  T="$(mktemp -d)" && mkdir -p "$T/app/Lokkit.app/Contents" "$T/mnt"
  python3 -m venv "$T/venv" && "$T/venv/bin/pip" install dmgbuild==1.6.7
  "$T/venv/bin/dmgbuild" -s assets/dmg/layout.py -D app="$T/app/Lokkit.app" Lokkit "$T/layout.dmg"
  hdiutil attach -readonly -nobrowse -mountpoint "$T/mnt" "$T/layout.dmg"
  cp "$T/mnt/.DS_Store" assets/dmg/DS_Store
  hdiutil detach "$T/mnt"
  ```

  Then run `node --test test/package.test.ts`, which refuses a layout file with the wrong names or a `pBBk` bookmark.
- **Checking the icon:** `ls dist/Lokkit-darwin-arm64/Lokkit.app/Contents/Resources/Assets.car` finds the file, and `plutil -extract CFBundleIconName raw dist/Lokkit-darwin-arm64/Lokkit.app/Contents/Info.plist` prints `Icon`. The Dock may still show a cached icon: move the app to another folder, or restart the Mac, before looking for a bug.
- **Checking the fuse (M6 merge gate, step 7):** quit every other Lokkit, then check three starts.
  - `dist/Lokkit-darwin-arm64/Lokkit.app/Contents/MacOS/Lokkit --inspect=9229`: with the fuse off, Node ignores the flag, so no inspector opens, Lokkit's guard (`inspector.url()`) has nothing to refuse, and the app runs normally. The guard's exit 1 applies only to a run without the fuse.
  - The same with `NODE_OPTIONS=--inspect=9229`: Electron logs "Most NODE_OPTIONs are not supported in packaged apps" and runs normally.
  - A normal start, then `kill -USR1 "$(pgrep -o -f Lokkit.app/Contents/MacOS/Lokkit)"` (the oldest match is the Electron process), and the same for the server (M8a, below).
  - After each, the AP6 command should print only `(end lsof)`: no listener of Lokkit's. A Claude Code session's own `127.0.0.1` port is not Lokkit's ([traps](traps.md)). All three passed at the M6 merge gate (checklist §13.3).
- **Starting the packaged app:** quit the pinned copy first. Both share `~/Library/Application Support/Lokkit` and the single-instance lock, so a second start only brings the first one's window forward and exits 0: a false pass. Check that the window is the packaged app's. A packaged start, by double-click, `open` or its binary, reads the login shell's PATH; `npm start` doesn't.
- **Checking the CLI tarball:** `npm install -g --prefix "$TMPDIR/lokkit-cli" dist/lokkit-<version>.tgz`, then from this repository `"$TMPDIR/lokkit-cli/bin/lokkit" docs check` reports 0 errors. Checked in the M6 Build with a temp npm cache (`--cache "$TMPDIR/npm-cache"`).

### Releasing

How a version gets onto [GitHub Releases](https://github.com/petergabriel-dev/lokkit/releases). An agent pushes, makes the draft and publishes only on the user's word, each time. The version is already set, in `package.json` and both of Lokkit's entries in `package-lock.json`, and the README names the new tarball.

1. On `main`, clean and pushed: `git status --short` prints nothing, and after `git fetch origin`, `git rev-parse HEAD origin/main` prints the same commit twice.
2. From Terminal.app: `npm ci`, `npm test`, `npm run typecheck` and `npm run package`. Check the app and the DMG as above, and run §46's DM1 to DM3 on this DMG.
3. Make a draft at that exact commit, with the three files. Write the notes first. They say that the app is ad-hoc signed and not notarized, and how to open it.

   ```sh
   V="$(node -p 'require("./package.json").version')"
   gh release create "v$V" --draft --target "$(git rev-parse HEAD)" --title "Lokkit v$V" --notes-file <notes.md> \
     dist/Lokkit-darwin-arm64.dmg dist/Lokkit-darwin-arm64.zip "dist/lokkit-$V.tgz"
   ```

4. Compare what GitHub has with the local files. Each size and SHA-256 must be the same:

   ```sh
   gh release view "v$V" --json assets --jq '.assets[] | "\(.digest) \(.size) \(.name)"'
   shasum -a 256 dist/Lokkit-darwin-arm64.dmg dist/Lokkit-darwin-arm64.zip "dist/lokkit-$V.tgz"
   stat -f '%z %N' dist/Lokkit-darwin-arm64.dmg dist/Lokkit-darwin-arm64.zip "dist/lokkit-$V.tgz"
   ```

5. Download the DMG from the draft in a browser, and run DM4 and DM5.
6. On the user's word: `gh release edit "v$V" --draft=false`. This also makes the tag.

These steps haven't been run as a whole yet. The `view` command in step 4 was run on v0.1.0 (2026-12-31).

### After a Claude Code or Codex update

The session panel warns when an installed CLI's version differs from `EXPECTED_VERSIONS` in `src/app/main/policy.ts` ([ADR-0021](decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)).

1. Run the M7 probes, from Terminal.app in a checkout (Probes, below): `node spike/chat/probe.ts check`, then `node spike/chat/probe.ts live all`. Each prints the CLI and SDK versions first, then one `P<n> PASS|FAIL|SKIP` line per probe. Record the run in `spike/chat/CHECKLIST.md`.
2. Run §14.2 of the [live-session checklist](../checklists/live-sessions.md) on the packaged app for the updated agent: the data-folder rule, and writes elsewhere.
3. Change `EXPECTED_VERSIONS` only after every step passes. A new Agent SDK version is an update too: pin it exactly in `package.json` and run the same steps.

- **Evidence:** quote output verbatim, and leave out:
  - account emails and org names, including inside plugin ids. `/status` shows both, and the session id: record only "logged in: yes" and the model;
  - session and thread ids, including the resume ids the CLIs print on exit;
  - tokens, and the home folder's username. Write the home folder as `~` and the temp folder as `$TMPDIR`;
  - Lokkit's own plan, thread and note ids: write a plan id as `p-…`.

### Probes (`spike/chat/`, M7)

A dev-only probe script for the two agent routes, not shipped ([ADR-0021](decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md), [ADR-0022](decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)).

- **Run it in a plain terminal** (Terminal.app), signed in to both CLIs: the sandbox probes can't run inside another sandbox.
- **Commands,** from the repo root:
  - `node spike/chat/probe.ts list` prints probes P1–P12;
  - `node spike/chat/probe.ts check` runs the model-free ones (P11, the login commands);
  - `node spike/chat/probe.ts live <claude|codex|all>` runs the rest, which start real sessions with your own CLIs.
- **What it touches:** it resolves the real binaries as `pickBin` does and works in a temp folder standing in for the data folder; it never reads or writes Lokkit's real data folder.
- **Evidence:** the results of 2026-12-14 are in `spike/chat/CHECKLIST.md`. Leave out account details as below.

### M0 launch-limits spike (`spike/m0/`)

A dev-only launcher, not shipped. It's kept for the fixture the live-session checklist uses, and for `check`'s model-free Codex sandbox probes (checklist PF2). It has no dependencies.

- **Run it in a plain terminal** (Terminal.app), not cmux, Claude Code or Pi ([traps](traps.md)). Commands run from the repo root.
- **Commands:**
  - `node spike/m0/launch.mjs setup` creates `~/.lokkit-spike`: a fixture repo, worktrees `build-1` and `build-2`, and canary hooks.
  - `node spike/m0/launch.mjs setup --reset` deletes `~/.lokkit-spike`, and nothing else, then creates it again.
  - `node spike/m0/launch.mjs check` runs the checks that need no model session: `claude auth status`, `codex features list`, `codex mcp list` and `codex sandbox`, including the `lokkit_ro` profile rows.
- **`print` and `run` are the M0 record, not Lokkit's launch,** which since M7 goes through the drivers. Unlike the terminal-era `buildLaunch`, they passed no `--system-prompt-snapshot off` and no `--disable multi_agent`, allow `mcp__lokkit` rather than `Bash` in Discuss and Plan, and add `--disable memories` only as a fallback (`spike/m0/launch.mjs:207-256`). Test Lokkit's limits through Lokkit, with the live-session checklist. The fallbacks are listed in §6 of `spike/m0/CHECKLIST.md`.
- **Tests:** `node --test 'spike/m0/**/*.test.mjs'`, by hand after a change to the launcher; `npm test` leaves them out. They need no model session.
- **Evidence** for M0 is in `spike/m0/CHECKLIST.md`.

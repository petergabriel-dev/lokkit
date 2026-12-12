## Dev-workflow

The code so far is the `lokkit docs` CLI and its docs module (M1), the Electron app with Discuss and Plan sessions (M2), its MCP relay, saved plans, threads and notes (M3), Builds (M4a), scratch worktrees, plan changes and docs setup (M4b), and the M0 spike.

### Lokkit (`src/`)

- **Node:** the first `node` on PATH must be 22.18 or newer. Homebrew's Node 25.8.2 (`/opt/homebrew/bin/node`) works; `/usr/local/bin/node` 22.17.0 doesn't ([traps](traps.md)). `node -p process.features.typescript` prints `strip` on a Node that can run the code.
- **Setup:** `npm install`.
  - Its `postinstall` script sets the execute bit on node-pty's prebuilt `spawn-helper`, which npm unpacks without it ([traps](traps.md)).
  - No native rebuild is needed: node-pty 1.1.0's N-API prebuilds load under Electron 45 (M2 task 3).
- **Tests:** `npm test` runs `src/**/*.test.ts`, `test/**/*.test.ts` and the spike's tests. None of them starts an agent or reads Pi. The Build tests (`git.test.ts`, `builds.test.ts`, `actions.test.ts`) run the real `git` on repositories in temp folders, so `git` must be on PATH.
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
  - An empty `~/.lokkit/worktrees/<project key>/` folder, and an empty `staging` folder in it, stay after the last Build or scratch worktree goes. They're harmless.
- **The setup command:** File → Build Setup Command… saves one line per project in `state.json` (`setupCommand`), never in the project. It runs in each new Build worktree before the agent starts, and since M4b in each new scratch worktree while it's still in staging, outside any sandbox, with `LOKKIT_PROJECT` and `LOKKIT_WORKTREE` set. To see that it ran, have it write a file under `$TMPDIR`, as U1 of §10.2 and §11.2 does; for a scratch worktree it records the staging path.
- **Commits Lokkit makes** carry the trailers `Lokkit-Build`, and `Lokkit-Task` or `Lokkit-Change`: `git log --format='%h %s%n%(trailers)' main..lokkit/<build id>`.
- **Probing a Build launch from Terminal:** `node scripts/probe-launch.ts <claude|codex> build <start|resume> <project> <worktree> [--session <uuid>] > "$TMPDIR/probe.sh"`, then `sh "$TMPDIR/probe.sh"`. The worktree must be one of Lokkit's own, under `~/.lokkit/worktrees/<project key>/`; §10.1 of the checklist shows how to make one by hand. A Build launch takes no extra arguments, because its first message is its last argument.
- **Live checks after changing Build code:** §10.1 for the launch limits and §10.2 for the loop in the app. Ask a Build's own agent only for what its plan needs: Codex's Build agent declines probe commands, so probe Codex's limits with `probe-launch.ts` ([traps](traps.md)).
- **Driving Lokkit by automation:** File-menu items act on the focused window, so they do nothing while Lokkit isn't the active app. Bring it to the front first.

### Scratch worktrees, plan changes and docs setup (M4b)

- **Where a scratch worktree lives:** `~/.lokkit/worktrees/<project key>/s-<thread id>`, a detached worktree of the project at the HEAD it was made from. It's made in `~/.lokkit/worktrees/<project key>/staging/s-<thread id>` and moved into place once the setup command has run. `git -C <project> worktree list` shows both kinds while they exist. Lokkit keeps no record of them in `state.json`.
- **When it goes:** when its thread's session ends for good, such as on closing the thread; not on Switch to Plan. A worktree left by a crash, in either folder, goes the next time a window opens the project.
- **Cleaning up a leftover by hand:** open the project in Lokkit first; that usually removes it. Otherwise quit Lokkit and run `git -C <project> worktree remove --force <path>`, then `git -C <project> worktree prune`. A scratch worktree has no branch, and anything in it is meant to be thrown away.
- **"…holds something Lokkit didn't make":** a folder at a scratch or staging path that git doesn't list. Lokkit never deletes it; look at it, then delete it yourself.
- **Reading a plan change:** the PC command in §11.2 of the [live-session checklist](../checklists/live-sessions.md) prints, per Build, `planChange:none`, `proposed` or `revised`. S2's `pending:` field is a review's requested changes, not a plan change.
- **Docs setup** from the Plans pane does what `lokkit docs init` does, then commits; in a project that isn't on a branch of a git repository it can commit to, it writes the docs and commits nothing. Its commit carries `Lokkit-Docs: init`: `git log --format='%h %s%n%(trailers)' -1`.
- **Live checks after changing this code:** §11.1 for the scratch launch, probed in Terminal, and §11.2 for the app.

### The pinned app copy (M5)

From M5, Lokkit builds itself. It runs from a separate copy of this repository, so a Build's merge into `main` never changes the app that's running ([roadmap](../roadmap.md), Rules).

- **Where:** `~/Documents/Projects/lokkit-app`, a clone of this repository, detached at the commit of `main` it was last moved to. Nobody edits it by hand.
- **Making it:** `git clone ~/Documents/Projects/lokkit ~/Documents/Projects/lokkit-app`, then in it `git checkout --detach <commit>` and `npm ci`.
- **Starting it (from M6, the packaged copy):** from Terminal.app in the copy, after `npm ci` and `npm run package` (Packaging, below): `open --env LOKKIT_CLAUDE_BIN=$HOME/.local/share/claude/versions/2.1.345 dist/Lokkit-darwin-arm64/Lokkit.app`, then File → Open Project… on this repository. `LOKKIT_CLAUDE_BIN` keeps Claude Code at the verified version while a newer one is on PATH (Claude Code updates itself: 2.1.346 arrived during the M6 drive). Without it the session panel warns of the difference. The packaged app reads the login shell's PATH at start; the variable still wins for Claude Code.
- **Starting it from source,** as before M6: `cd ~/Documents/Projects/lokkit-app && LOKKIT_CLAUDE_BIN=~/.local/share/claude/versions/2.1.345 npm start`. It doesn't read the login shell's PATH, and it runs no fuses.
- **Moving it forward:** quit Lokkit, then in the copy `git fetch origin main` (its `origin` is this repository) and `git checkout --detach FETCH_HEAD`, `npm ci`, `npm run package`, and start it again. Move it on purpose, after a merge you want to run, never during a Build. First moved to the packaged copy at `7689680` (M6 merged, checklist §13.4).
- **The setup command** for this repository is `npm ci`.
- **Logins:** the agents use your normal `~/.claude` and `~/.codex`.
- **One Lokkit at a time:** the copy and any other run of Lokkit share the app data folder.

### Packaging (M6)

The two local artifacts, nothing published ([ADR-0020](decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md)). Install and first start are in the [README](../../README.md).

- **Making them:** from Terminal.app in a checkout, after `npm ci`: `npm run package` (`scripts/package.ts`). It needs Electron's cached zip in `~/Library/Caches/electron`, which `npm ci` leaves there; the zip is checked offline against `node_modules/electron/checksums.json`. `npm pack` writes npm's cache in `~/.npm`, so in a Build sandbox the CLI step fails: run it from Terminal.app.
- **Where they land, in `dist/`** (git ignores it): `Lokkit-darwin-arm64.zip` and the unzipped `Lokkit-darwin-arm64/Lokkit.app`; `lokkit-<version>.tgz`; and `cli-stage/`, the CLI's built files. Each run replaces them.
- **Checking the app:** `codesign -v --deep dist/Lokkit-darwin-arm64/Lokkit.app` prints nothing and exits 0. `node node_modules/@electron/fuses/dist/bin.js read --app dist/Lokkit-darwin-arm64/Lokkit.app` lists `RunAsNode is Enabled` and `EnableNodeCliInspectArguments is Disabled`, the rest at Electron's defaults. Both passed on a package built in the M6 Build.
- **Checking the fuse (M6 merge gate, step 7):** quit every other Lokkit, then check three starts.
  - `dist/Lokkit-darwin-arm64/Lokkit.app/Contents/MacOS/Lokkit --inspect=9229`: with the fuse off, Node ignores the flag, so no inspector opens, Lokkit's guard (`inspector.url()`) has nothing to refuse, and the app runs normally. The guard's exit 1 applies only to a run without the fuse.
  - The same with `NODE_OPTIONS=--inspect=9229`: Electron logs "Most NODE_OPTIONs are not supported in packaged apps" and runs normally.
  - A normal start, then `kill -USR1 "$(pgrep -o -f Lokkit.app/Contents/MacOS/Lokkit)"` (the oldest match is the main process).
  - After each, the AP6 command should print only `(end lsof)`: no listener of Lokkit's. A Claude Code session's own `127.0.0.1` port is not Lokkit's ([traps](traps.md)). All three passed at the M6 merge gate (checklist §13.3).
- **Starting the packaged app:** quit the pinned copy first. Both share `~/Library/Application Support/Lokkit` and the single-instance lock, so a second start only brings the first one's window forward and exits 0: a false pass. Check that the window is the packaged app's. A packaged start, by double-click, `open` or its binary, reads the login shell's PATH; `npm start` doesn't.
- **Checking the CLI tarball:** `npm install -g --prefix "$TMPDIR/lokkit-cli" dist/lokkit-0.0.0.tgz`, then from this repository `"$TMPDIR/lokkit-cli/bin/lokkit" docs check` reports 0 errors. Checked in the M6 Build with a temp npm cache (`--cache "$TMPDIR/npm-cache"`).

### After a Claude Code or Codex update

The session panel warns when an installed CLI's version differs from `EXPECTED_VERSIONS` in `src/app/main/policy.ts` ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md), CLI updates).

1. Follow §8 of the [live-session checklist](../checklists/live-sessions.md): the fixture, the preflight, the updated CLI's steps and the After checks, recorded as a dated run.
2. For Claude Code, ask a Lokkit Build session and a Discuss session to quote their sandbox lists verbatim (the write allowlist, `denyWithinAllow` and `allowWithinDeny`). Compare them with Lokkit's `--settings`, printed by `scripts/probe-launch.ts`. Any folder Claude Code adds by itself outside the worktree, the scratch folder and temp needs a `touch` test there; one that takes a write needs a `denyWrite` in `claudeArgs`, as `~/.npm/_logs` did (M6P1, [traps](traps.md)).
3. Change `EXPECTED_VERSIONS` only after every step passes.

- **Probing Lokkit's exact launch from Terminal:** `scripts/probe-launch.ts` prints a shell script that starts a CLI with `buildLaunch`'s arguments, swapping only the mode prompt for a neutral probe prompt. It asserts that nothing else differs. Usage is in the file's header and in §4.7 of the checklist; for a Build launch, see Builds above. You run the script, so you start the session (invariant 6). Put probe rules and settings only in the fixture, then `setup --reset`.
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

---
id: ADR-0020
title: Lokkit ships as an ad-hoc signed app in a DMG and a ZIP, and a CLI tarball, with its fuses set and the login shell's PATH read at start
status: Active
date: 2026-12-12
readWhen: changing packaging, the DMG, what a release holds, the fuses, the bundle id, where the plugin ships, or how the packaged app finds the CLIs
---

# ADR-0020: Lokkit ships as an ad-hoc signed app in a DMG and a ZIP, and a CLI tarball, with its fuses set and the login shell's PATH read at start

## Decision

From the M6 decisions of 2026-12-12 (roadmap, M6 section) and probes 2a–2e ([live-session checklist](../../checklists/live-sessions.md) §13.1). Built in the M6 plan, tasks 10 to 12.

- **Two local artifacts** (rows 36 and 45), and since 2026-12-31 a third, the DMG, with releases on GitHub (amended below). `npm run package` runs `scripts/package.ts` from Terminal.app and writes them to `dist/`, which git ignores. The script publishes and pushes nothing, and nothing is notarized or signed with a certificate.
  - `Lokkit-darwin-arm64.zip`: the app for darwin/arm64, made with `@electron/packager` from the installed Electron (45.6.2) and Electron's local cache, checked offline with the installed `electron` package's `checksums.json`. Zipped with `ditto -c -k --keepParent`.
  - `lokkit-<version>.tgz`: the CLI as built JavaScript (probe 2a). `tsc --ignoreConfig --rewriteRelativeImportExtensions` emits `src/cli/lokkit.ts` and `src/docs/*.ts` with relative imports rewritten to `.js` and the shebang kept. A generated `package.json` (name `lokkit`, `type: module`, `bin.lokkit` → `cli/lokkit.js`, `engines.node >=22.18`, no dependencies) goes beside them, then `npm pack`.
- **`asar: false`.** The app holds only `out/`, `src/app/plugin/`, `package.json` and production `node_modules` (`ignorePath`; prune drops dev dependencies and `electron`). The plugin folder ships at the same place relative to `out/main/` as in a dev run, as real files, so `main.ts`'s `PLUGIN_DIR` is unchanged. Claude Code reads it as `--plugin-dir`, and node-pty runs its `spawn-helper`, kept executable. Neither works from inside an archive without more unpacking rules.
- **Fuses** (`@electron/fuses`), flipped after packaging:
  - `RunAsNode` stays on, as an accepted risk: the MCP relay runs on the app's own binary as Node (`ELECTRON_RUN_AS_NODE=1`, [ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md)). Any local process can then run code as the Lokkit binary ([traps](../traps.md)).
  - `EnableNodeCliInspectArguments` off, so `--inspect…` can't open a debugging port ([invariant 7](../invariants.md)). `main.ts`'s inspector guard and its SIGUSR1 handler stay.
  - The others keep Electron's defaults.
  - `resetAdHocDarwinSignature: true` signs the app again, ad hoc, after the change.
- **Bundle id `dev.lokkit.app`**, so macOS can attribute notifications ([ADR-0019](ADR-0019-notifications-from-lokkits-own-build-state.md)); the unbundled binary is refused (probe 2b).
- **The login shell's PATH, once at start** (packaged app only; `npm start` doesn't). After the single-instance lock and before the first window, `readLoginPath` runs `$SHELL -lic` (or `/bin/zsh` when `SHELL` isn't an absolute path), with stdin closed and only `HOME`, `USER` and `SHELL` in its environment. It prints a marked line with `$PATH`; the last such line counts, and an empty or control-character value is refused. Within 5 s that PATH replaces `process.env.PATH`, which Sessions, Builds and the setup command share. On a failure or timeout the shell's process group is ended, the PATH stays as it was, and `pickBin`'s "not found" message names the reason and the PATH it searched (`pathNote`). Probe 2c measured 1.02 s.
- **Packaging devDependencies, pinned exactly:** `@electron/packager` 20.3.1 and `@electron/fuses` 2.1.3, both needing Node ≥ 22.12.0. They were committed by the driver on `main` before the M6 Build (the Build sandbox blocks the npm registry). No runtime dependency was added. `scripts/package.ts` imports them inside `main()`, so `test/package.test.ts` checks the option builders without packaging.


**Amended for M7 (2026-12-14; [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)):**

- **No PTY helper:** `node-pty` is gone, so packaging no longer sets the execute bit on `spawn-helper`, and the app has no native module.
- **The Agent SDK ships, its binaries don't:** `@anthropic-ai/claude-agent-sdk`'s JavaScript is in the app's `node_modules`. Its per-platform optional packages (`@anthropic-ai/claude-agent-sdk-<platform>`, each holding a Claude Code binary of about 320 MB) are left out by `scripts/package.ts`'s ignore, because Lokkit always passes the user's own `claude` as `pathToClaudeCodeExecutable`. Empty folders for them stay. The zip was 128 MB on 2026-12-14.
- **To verify, added:** one session per agent in the packaged app (M7 task 19, the [live-session checklist](../../checklists/live-sessions.md) §14).

**Amended for M8a (2026-12-15; [ADR-0023](ADR-0023-a-server-process-owns-lokkits-state-and-agents.md)):**

- **`RunAsNode` now also runs Lokkit's server process:** the Electron process starts `out/main/server.js` on the app's own binary with `ELECTRON_RUN_AS_NODE=1`, and the relay runs as before. The accepted risk is unchanged.
- **The server has its own inspector guard and SIGUSR1 handler**, as `main.ts` does. It is started without `NODE_OPTIONS` and with no inspector arguments.
- **`PLUGIN_DIR` moved to `server.ts`.** It sits in `out/main/` too, so the path is unchanged. The login-PATH read stays in the Electron process and goes to the server in `init`, with `pathNote`.
- **To verify, added:** the packaged app's server process, in the [live-session checklist](../../checklists/live-sessions.md) §15.

**Amended for first launch (2026-12-26; [ADR-0037](ADR-0037-first-launch-sets-up-agents.md)):**

- **The app has an icon**, the Keystone. `packagerOptions` passes both files in `ICONS` (`scripts/package.ts`): `assets/icon/Lokkit.icon`, with the light, dark and tinted versions, which packager compiles into `Assets.car`; and `assets/icon/Lokkit-legacy.icns`, the light one for older macOS. Their names stay different, because packager also picks up a same-named sibling ([traps](../traps.md)). `npm start` keeps Electron's icon.
- **Packaging needs macOS 26 and Xcode 26**, selected with `xcode-select`: the `.icon` is compiled with Xcode's `actool`. Without them, taking the `.icon` out of `ICONS` leaves the light `.icns` and needs no Xcode.
- **The login shell's PATH isn't read only once.** Check again on an agent that isn't found (`auth:status` with `again: true`, packaged app only) makes the server read it again (`readPathAgain` in `src/app/main/api.ts`), so an agent installed while Lokkit is open is found without a restart. The read at start is as before. If the new read fails, the old PATH stays and `pathNote` gives the new reason. Git, Builds, Sessions, skills and the setup command share the one environment object it changes; a running session keeps its own.
- **The PATH Lokkit searches always ends with `~/.local/bin`** (`searchPath` in `src/app/main/policy.ts`), in `npm start` too, unless it's already on it: Claude Code's installer puts `claude` there and doesn't change PATH.
- **To verify, added:** the icon in the Dock, and an agent installed while the packaged app is open ([live-session checklist](../../checklists/live-sessions.md) §31, FL1 and FL13). In the Build, `npm run package` finished, `Assets.car` was there, `CFBundleIconName` read `Icon`, `codesign -v --deep` passed and the fuses read as before.

**Amended for GitHub releases and the DMG (2026-12-31):**

- **Lokkit is published on GitHub Releases**, first as v0.1.0 on 2026-12-31. From v0.1.1 a release has three downloads: the DMG (recommended), the ZIP (fallback) and the CLI tarball. A release is published only on the user's word, by the "Releasing" steps in [dev-workflow](../dev-workflow.md); `npm run package` still only writes to `dist/`.
- **`Lokkit-darwin-arm64.dmg`** opens in Finder with Lokkit, an arrow and Applications ([DmgWindow](../../design/components/DmgWindow.md)). `scripts/package.ts` fills `dist/dmg-stage` with the signed app, a link to `/Applications`, `assets/dmg/background.tiff` and `assets/dmg/DS_Store`, and macOS's own `hdiutil` makes the image (`dmgArgs`).
- **The Finder layout is a saved file**, made by hand with `dmgbuild` 1.6.7 from `assets/dmg/layout.py`. It finds its picture by the volume's name, `Lokkit`, and the picture's path, `/.background.tiff`, so both are fixed in code and tested.
- **Not `create-dmg`, `appdmg` or Finder scripting:** the first two are extra dependencies, and scripting Finder needs an Automation permission and opens a window while packaging.
- **`ULFO`, not `ULMO`:** 9 s against 43 s to make, for 32 MB more (138 MB against 106 MB), measured with the real app.
- **Still no certificate and no notarization.** macOS can block the first launch from the DMG as from the ZIP. The way through is System Settings → Privacy & Security → Open Anyway ([Apple](https://support.apple.com/en-us/102445)), which the window and the README both give. Control-click → Open is no longer given.
- **To verify, added:** the window in light and dark, installing, the first launch of a downloaded DMG, and replacing v0.1.0 ([live-session checklist](../../checklists/live-sessions.md) §46). In the Build, the app's signature verified inside the mounted image and the fuses read as before.

## To verify

- From Terminal.app: `npm run package`, then the app from a double-click finds `claude` and `codex`, and runs one Lokkit tool call in each CLI; `/skills` lists the `lokkit:` skills (M6 merge gate steps 5 and 6). Built in the Build sandbox once: the zip was made, `codesign -v --deep` passed and the fuses read as set; `npm pack` needed the user's npm cache, so the tarball was made there with a temp cache only.
- The inspector fuse also stops SIGUSR1 from opening the inspector (gate step 7, `lsof` after `--inspect` and SIGUSR1).
- The tarball's `lokkit docs check` reports 0 errors on this repository: checked in the Build sandbox, and again at §13.8 in a fresh home folder.

## Why

- Lokkit is for the user's own Mac first. A local zip and tarball are enough to switch over, with no developer certificate. *Since 2026-12-31 the same files are also published on GitHub Releases.*
- Built JavaScript is what `npm install -g` can run on any Node ≥ 22.18; the `.ts` files need type stripping, which an installed package doesn't get (probe 2a).
- With asar off, every path the app, Claude Code and node-pty read is a real file at the place the code already expects.
- RunAsNode can't be turned off without moving the relay to a separate Node, which the user doesn't have to install; the risk is recorded instead.
- An app opened from the Dock gets launchd's short PATH, without the folders where the CLIs usually are; reading it once from the login shell matches what Terminal sees, and the fallback keeps start-up from hanging.

## Affects

Docs:

- `README.md`
- `docs/engineering/architecture.md`
- `docs/engineering/dev-workflow.md`
- `docs/engineering/traps.md`
- `docs/checklists/live-sessions.md` (§13, §46)
- `docs/design/components/DmgWindow.md`

Code:

- `scripts/package.ts`, `test/package.test.ts`
- `package.json` (`package` script, devDependencies), `.gitignore`
- `src/app/main/main.ts`: `PLUGIN_DIR`, the start-up PATH read
- `src/app/main/sessions.ts`: `readLoginPath`
- `src/app/main/policy.ts`: `loginShell`, `parseLoginPath`, `pickBin`'s note
- `src/app/main/builds.ts`: `pathNote`
- `scripts/package.ts`: `SDK_BINARIES` (M7)
- `src/app/main/server.ts`: `PLUGIN_DIR`, the inspector guard (M8a)
- `electron.vite.config.ts`: the `server` entry (M8a)
- `assets/icon/`; `scripts/package.ts`: `ICONS`; `src/app/main/api.ts`: `readPathAgain`; `src/app/main/policy.ts`: `searchPath` (first launch)
- `assets/dmg/`; `scripts/package.ts`: `APP_DMG`, `dmgArgs` (the DMG)

## Consequences

- Good: one command makes all three files; the app starts from a double-click and finds the CLIs.
- Good: no debugging port from the command line, even in the packaged app.
- Bad/risk: RunAsNode lets any local process run code as the Lokkit binary.
- Bad/risk: an ad-hoc signed app may be blocked the first time, and then needs Open Anyway in System Settings → Privacy & Security.
- Bad/risk: a login shell that prints a stray marked line or changes PATH oddly decides what Lokkit searches; the user can set `LOKKIT_<CLI>_BIN`.

## Read when

- changing `scripts/package.ts`, the DMG, the fuses or the bundle id, or publishing a release
- moving the plugin folder or the relay
- changing how the packaged app finds `claude` or `codex`

## Supersedes

- (none). It amends [ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md) on RunAsNode in the packaged app.

# Lokkit

Lokkit is a Mac app for Discuss, Plan and Build with your own Claude Code and Codex. It also ships a small CLI, `lokkit`, that sets up, updates and checks a project's engineering docs.

This build is local only: nothing is published to an app store or to npm. You get two files from `npm run package` (below):

- `Lokkit-darwin-arm64.zip`: the app, ad-hoc signed, not notarized.
- `lokkit-0.0.0.tgz`: the CLI.

## Before you start

- A Mac with Apple silicon.
- Node 22.18 or newer, for the CLI.
- Claude Code and Codex, installed and each signed in with your own account. Lokkit never handles your logins: run `claude` and `codex` once in Terminal and sign in there.
- Lokkit is checked with Claude Code 2.1.345 and Codex 0.175.0. With other versions it still runs, and the session panel warns of the difference.

## Install the app

1. Unzip `Lokkit-darwin-arm64.zip` and move `Lokkit.app` to Applications.
2. The first time, Control-click `Lokkit.app` and choose Open, then Open again. The app is ad-hoc signed, not by an identified developer, so a double-click alone may be refused the first time. If macOS still refuses, open System Settings → Privacy & Security and choose Open Anyway for Lokkit.

## Install the CLI

```sh
npm install -g ./lokkit-0.0.0.tgz
cd <your project>
lokkit docs check
```

## First start

- **Open a project:** File → Open Project…, then choose a git repository's top folder.
- **Your PATH:** an app opened from the Dock or Finder doesn't get your shell's PATH. So at start Lokkit asks your login shell for it once, with a 5-second limit. If that fails, Lokkit keeps the PATH it was given. If it then can't find `claude` or `codex`, the error says so and names the PATH it searched. Set `LOKKIT_CLAUDE_BIN` or `LOKKIT_CODEX_BIN` to the CLI's full path to choose one yourself.
- **Notifications:** while no Lokkit window is in front, a Build that needs you, is ready to review, stops, or waits on a plan change shows a notification and bounces the Dock icon. macOS may ask whether Lokkit can send notifications. The Dock badge shows only if you allow them.

## Where Lokkit keeps things

- `~/Library/Application Support/Lokkit/`: your projects' threads, plans, notes and Builds.
- `~/.lokkit/worktrees/`: each Build's git worktree, and the scratch worktrees of Discuss and Plan sessions.

## Build the two files yourself

From Terminal.app, in this repository, after `npm ci`:

```sh
npm run package
```

Both files land in `dist/`. See [docs/engineering/dev-workflow.md](docs/engineering/dev-workflow.md) for how to check them.

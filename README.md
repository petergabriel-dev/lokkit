# Lokkit

Lokkit is a Mac app for Discuss, Plan and Build with your own Claude Code and Codex. It also ships a small CLI, `lokkit`, that sets up, updates and checks a project's engineering docs.

This build is local only: nothing is published to an app store or to npm. You get two files from `npm run package` (below):

- `Lokkit-darwin-arm64.zip`: the app, ad-hoc signed, not notarized.
- `lokkit-0.0.0.tgz`: the CLI.

## Before you start

- A Mac with Apple silicon.
- Node 22.18 or newer, for the CLI.
- Claude Code and Codex, installed. Each uses your own account, and Lokkit never sees your password or token (see Sign in, below).
- Lokkit is checked with Claude Code 2.1.346 and Codex 0.175.0. With other versions it still runs, and the session panel warns of the difference.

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

- **Open a project:** click Open Project… (⌘O), or drop a folder on the window, and choose a git repository's top folder.
  - **Next time**, Lokkit reopens the project you last looked at, on its newest conversation. No agent starts until you send a message or resume.
  - **Recents:** a window with no project lists up to 6 projects you've used. Double-click one, or press Return, to open it; click one of its conversations to open it there.
  - **If you moved or renamed a project's folder**, Recents says "Folder not found". Locate Folder… moves its conversations, plans and notes to where the folder is now. Merge or discard its Builds before you move a project: an unmerged Build can't be resumed or merged afterwards, though its branch stays in the repository.
- **Your PATH:** an app opened from the Dock or Finder doesn't get your shell's PATH. So at start Lokkit asks your login shell for it once, with a 5-second limit. If that fails, Lokkit keeps the PATH it was given. If it then can't find `claude` or `codex`, the error says so and names the PATH it searched. Set `LOKKIT_CLAUDE_BIN` or `LOKKIT_CODEX_BIN` to the CLI's full path to choose one yourself.
- **Sign in:** if Claude Code or Codex isn't signed in, its session panel says so and shows Sign in…. That runs the CLI's own login command, which normally sends you to your browser; once you finish signing in there, the session starts. If the login can't start from Lokkit, the panel shows the command to run in Terminal and Check again.
- **Sessions:** each session is a chat. You type in the composer at the bottom, and the agent's replies, tool calls and questions appear above it. Stop ends the current turn.
- **What agents can change:** in every mode an agent has full access to your Mac as your user, without asking, except Lokkit's own data folder (below). Discuss and Plan agents are told not to change the project, but nothing enforces it. Start Lokkit from the Dock, the Finder or Terminal.app, not from inside another sandboxed tool, or sessions won't start.
- **Notifications:** while no Lokkit window is in front, a Build that needs you, is ready to review, stops, or waits on a plan change shows a notification and bounces the Dock icon. macOS may ask whether Lokkit can send notifications. The Dock badge shows only if you allow them.

## Where Lokkit keeps things

- `~/Library/Application Support/Lokkit/`: your projects' threads, plans, notes and Builds. No agent can write here.
- `~/.lokkit/worktrees/`: each Build's git worktree. Older versions also kept Discuss and Plan scratch worktrees here; see [docs/engineering/dev-workflow.md](docs/engineering/dev-workflow.md) to remove any that are left.
- Conversations stay in Claude Code's and Codex's own history; Lokkit reads them back when you resume.

## Build the two files yourself

From Terminal.app, in this repository:

```sh
OPENUI_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 npm ci
npm run package
```

The two variables stop a dependency, OpenUI's `@openuidev/lang-core`, from reporting the install to its makers ([dev-workflow](docs/engineering/dev-workflow.md)).

Both files land in `dist/`. See [docs/engineering/dev-workflow.md](docs/engineering/dev-workflow.md) for how to check them.

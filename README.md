# Lokkit

Lokkit is a Mac app for Discuss, Plan and Build with your own Claude Code and Codex. It also ships a small CLI, `lokkit`, that sets up, updates and checks a project's engineering docs.

Download the app or CLI from [GitHub Releases](https://github.com/petergabriel-dev/lokkit/releases), or build them locally with `npm run package` (below):

- `Lokkit-darwin-arm64.dmg`: the app, recommended. It opens a window where you drag Lokkit to Applications.
- `Lokkit-darwin-arm64.zip`: the same app, as a fallback.
- `lokkit-0.1.1.tgz`: the CLI.

The app is ad-hoc signed, not notarized: Apple hasn't checked it, so macOS may block its first launch (see Install the app, below).

## Before you start

- A Mac with Apple silicon.
- Node 22.18 or newer, for the CLI.
- Claude Code or Codex. One is enough, and Lokkit helps you install it and sign in. Each uses your own account, and Lokkit never sees your password or token (see Your agents, below).
- Lokkit is checked with Claude Code 2.1.346 and Codex 0.175.0. With other versions it still runs, and the session panel warns of the difference.

## Install the app

1. Open `Lokkit-darwin-arm64.dmg`.
2. In the window that opens, drag Lokkit to Applications. Don't run it from this window.
3. Eject the Lokkit disk, then open Lokkit from Applications.

**If macOS blocks the first launch:** the app isn't from an identified developer, so macOS may refuse to open it. Only if you trust the download:

1. Try to open Lokkit once, and close the message.
2. Open System Settings → Privacy & Security, scroll down to Security, and click Open Anyway for Lokkit.
3. Confirm with Open Anyway, and your password if macOS asks for it.

**From the ZIP instead:** unzip `Lokkit-darwin-arm64.zip`, move `Lokkit.app` to Applications, and open it from there.

**To update:** quit Lokkit first (⌘Q), then drag the new one to Applications and choose Replace.

## Install the CLI

```sh
npm install -g ./lokkit-0.1.1.tgz
cd <your project>
lokkit docs check
```

## First start

- **Your agents:** the first time, Lokkit shows whether it found Claude Code and Codex, and whether each is signed in.
  - **How to install** shows the command to run in Terminal. Lokkit never runs it. Afterwards, press Check again; there's no need to restart Lokkit.
  - **Sign in…** runs the agent's own login command, which normally opens your browser. Cancel ends it. If the login can't start from Lokkit, the row shows the command to run in Terminal and Check again.
  - **Set up later** skips this. When you write your first message with no agent ready, "Set up an agent" brings it back and keeps what you typed.
- **Open a project:** click Open Project… (⌘O), or drop a folder on the window, and choose a folder. You can talk and plan in any folder. A Build needs a git repository's top folder with at least one commit, and a git name and email; Lokkit says what is missing.
  - **Next time**, Lokkit reopens the project you last looked at, on its newest conversation. No agent starts until you send a message or resume.
  - **Recents:** a tab with no project lists up to 6 projects you've used. Double-click one, or press Return, to open it; click one of its conversations to open it there.
  - **If you moved or renamed a project's folder**, Recents says "Folder not found". Locate Folder… moves its conversations, plans and notes to where the folder is now. Merge or discard its Builds before you move a project: an unmerged Build can't be resumed or merged afterwards, though its branch stays in the repository.
- **Your PATH:** an app opened from the Dock or Finder doesn't get your shell's PATH. So at start Lokkit asks your login shell for it, with a 5-second limit, and asks again when you press Check again for an agent it can't find. If that fails, Lokkit keeps the PATH it had. It also looks in `~/.local/bin`, where Claude Code's installer puts it. If it then can't find `claude` or `codex`, the error says so and names the PATH it searched. Set `LOKKIT_CLAUDE_BIN` or `LOKKIT_CODEX_BIN` to the CLI's full path to choose one yourself.
- **Signed out later:** if the agent you picked isn't signed in when you send a message, Lokkit says so and shows Sign in…. Once you finish signing in, the message is sent.
- **Project tabs:** Lokkit has one window, with a tab per project along its top. ⇧⌘W closes a tab: the project is hidden and its agents keep working, If it was working, its tab comes back at the end of the strip, without taking the focus, when its agent finishes, fails or asks for something new; a project closed while it needs you stays in the Projects list. ⌥⇧⌘W stops its agents and closes it. Closing the window hides it with every tab; ⌘Q quits and ends every agent. The Projects button lists open, closed and recent projects. This is new and hasn't yet been checked in the running app (§34 of [the live-session checklist](docs/checklists/live-sessions.md)).
- **Sessions:** each session is a chat. You type in the composer at the bottom, and the agent's replies, tool calls and questions appear above it. Stop ends the current turn.
- **What agents can change:** in every mode an agent has full access to your Mac as your user, without asking, except Lokkit's own data folder (below). Discuss and Plan agents are told not to change the project, but nothing enforces it. Start Lokkit from the Dock, the Finder or Terminal.app, not from inside another sandboxed tool, or sessions won't start.
- **Notifications:** while no Lokkit window is in front, a Build that needs you, is ready to review, stops, or waits on a plan change shows a notification and bounces the Dock icon. macOS may ask whether Lokkit can send notifications. The Dock badge shows only if you allow them.

## Where Lokkit keeps things

- `~/Library/Application Support/Lokkit/`: your projects' threads, plans, notes and Builds. No agent can write here.
- `~/.lokkit/worktrees/`: each Build's git worktree. Older versions also kept Discuss and Plan scratch worktrees here; see [docs/engineering/dev-workflow.md](docs/engineering/dev-workflow.md) to remove any that are left.
- Conversations stay in Claude Code's and Codex's own history; Lokkit reads them back when you resume.

## Build the three files yourself

From Terminal.app, in this repository:

```sh
OPENUI_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 npm ci
npm run package
```

Packaging needs macOS 26 and Xcode 26, selected with `xcode-select`, to make the app's icon.

The two variables stop a dependency, OpenUI's `@openuidev/lang-core`, from reporting the install to its makers ([dev-workflow](docs/engineering/dev-workflow.md)).

All three land in `dist/`: the DMG, the ZIP and the CLI. See [docs/engineering/dev-workflow.md](docs/engineering/dev-workflow.md) for how to check them.

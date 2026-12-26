---
id: ADR-0037
title: First launch sets up an agent by showing commands and the agent's own sign-in, and never runs an install or sends a draft
status: Active
date: 2026-12-26
readWhen: touching Agents.tsx, copy.ts, auth:status, auth:cancel, git:check, copy:command, project:open-top or project:top, sendAfterSignIn, what shows before a project is open, or the first-message screen's notes and suggestions
---

# ADR-0037: First launch sets up an agent by showing commands and the agent's own sign-in, and never runs an install or sends a draft

## Decision

- **Welcome and agents shows by the same test as First run:** no project open and none ever saved. There's no saved "seen" flag. Continue, or Set up later, leads to First run. The first message can bring it back over an open project ("Set up an agent"), when every agent was checked and none is ready.
- **Lokkit shows install commands and never runs them.** The user pastes them into Terminal, then presses Check again. An agent installed meanwhile is found without a restart ([ADR-0020](ADR-0020-local-distribution-fuses-and-start-up-path.md), amended).
- **A sign-in can be canceled** (`auth:cancel`). It ends the login's own process group and reads the status once more, so a person who had just finished in the browser counts as signed in. A canceled login isn't an error, and the next one can start at once.
- **The Electron process copies commands, by name.** `copy:command` takes `{ command: <name> }` from a fixed list (`copy.ts`), so the page can't put other text on the clipboard, and every web permission stays refused.
- **What a Build needs has its own request** (`git:check`), not a field in the project's state. It answers the one thing that comes first, with folder names only, and is asked when the first-message screen shows and on Check again.
- **The repository's top folder opens without the page seeing a path.** `project:open-top` takes no payload. The Electron process asks the server for that project's top folder (`project:top`, private) and opens it through the same `#openChecked` as every other way in ([ADR-0036](ADR-0036-lokkit-reopens-the-last-project-and-the-page-opens-one-by-key.md)).
- **Signing in on Welcome and agents never sends a draft.** Opening it clears `sendAfterSignIn` before anything else, and the app stays mounted behind it, so typed drafts, open panels and running sessions stay. A sign-in from the first message's own panel still sends the draft once, because the user had already pressed Send.
- **Suggestions only fill the field.** Send stays the user's.

No invariant's wording changes: [invariant 1](../invariants.md) (only the user starts an agent), 6 (no credentials), 7 (no listener) and 10 (untrusted text) hold as written.

## Why

- **No saved flag:** the saved projects already say whether Lokkit was ever used. A flag would be a second answer to the same question, and could disagree with it.
- **Not running installs:** both are scripts from the internet that change the user's Mac. The user should see and run them. Lokkit also keeps using the user's own agents, installed and signed in their way ([ADR-0002](ADR-0002-users-sign-in-to-their-own-agents.md), [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)).
- **Cancel:** before this, closing the browser left the login running until its time limit, and a second Sign in… only waited for the first.
- **A name, not text, for the clipboard:** agent text is drawn in that page. Allowing the web clipboard permission would open it to everything the page does.
- **A separate git request:** the project's state is sent after every save, and this check takes several git calls.
- **Clearing `sendAfterSignIn`:** it's kept from a refused Send. Without clearing it, signing in on a setup screen would start an agent with no new Send.
- Alternatives considered:
  - The Electron process reading the shell's PATH again. The server already holds the environment that git, Builds and sessions share, and `api.test.ts` can test it there.
  - Unmounting the app behind the screen: drafts in other conversations live in their panels, and would be lost.

## Affects

Docs:

- `docs/design/components/OpenProject.md`, `docs/design/components/SessionPanel.md`, `docs/design/README.md`, `docs/design/reference/onboarding/`
- `docs/engineering/architecture.md` (Sessions 1, 2 and 6; the PATH; The window), `conventions.md` (layout, IPC, tests), `traps.md` (the last four)
- `README.md`, `docs/roadmap.md` ("First launch"), `docs/checklists/live-sessions.md` (§30)

Code:

- `src/app/renderer/Agents.tsx`, `OpenProject.tsx`, `SessionPanel.tsx` (`StartConversation`, `GitNote`, `SUGGESTIONS`, `planAlone`), `Chat.tsx` (`hold`, `FieldHandle.fill`), `App.tsx` (`openSetup`, `checkGit`, `signedIn`, `onCommand`)
- `src/app/main/copy.ts`; `main.ts` (`copy:command`, `project:open-top`); `opening.ts` (`openTop`)
- `src/app/main/auth.ts` (`runLogin`), `sessions.ts` (`login`, `cancelLogin`), `git.ts` (`buildNeeds`), `api.ts` (`auth:status`, `auth:cancel`, `git:check`, `project:top`), `policy.ts` (`WINDOW_METHODS`, `parseAuthStatus`, `GitCheckResult`)
- `src/app/preload/preload.ts`: `cancelSignIn`, `copyCommand`, `gitCheck`, `openTopFolder`

Evidence:

- `App.test.ts` ("invariant 1, onboarding: …", "invariant 1, first message: …"), `chat.test.ts` ("first message: …"), `Agents.test.ts`, `copy.test.ts`, `sessions.test.ts` (Cancel), `git.test.ts`, `api.test.ts`, `opening.test.ts`.
- `test/ui/composer/setup.js` counts session starts across the three steps: 55 of 55 checks passed in WebKit on 2026-12-26. Chromium didn't start in the Build.
- Not yet seen in the app: §30 of the live-session checklist hasn't been run.

## Consequences

- Good: someone with no agent can get from first launch to a first message without restarting Lokkit.
- Good: a forged page message can copy only a listed command, and can open only the project's own top folder.
- Bad/risk: the install commands are the agents' own and can change. They're in one file, with their sources.
- Bad/risk: a status command that can't run reads "Not signed in" on the row, though Send stays on.
- Bad/risk: "Not now" and a ready project aren't remembered, so a folder that still needs something says so again in the next window.
- Bad/risk: a menu command has to close the screen before it runs, or its dialog would open in a hidden app ([traps](../traps.md)).

## Read when

- touching Welcome and agents, the sign-in and its Cancel, the commands Lokkit shows, the first-message screen, or how the page learns about git

## Supersedes

- None. Extends [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md) (a login can be canceled), [ADR-0020](ADR-0020-local-distribution-fuses-and-start-up-path.md) and [ADR-0036](ADR-0036-lokkit-reopens-the-last-project-and-the-page-opens-one-by-key.md) (one more way in, also without a path).

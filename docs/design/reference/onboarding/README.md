# Handoff: Lokkit onboarding

First launch to the first message. Peter approved the design on 2026-12-26.
Written against `main` at `2fabb0c`; line numbers are from that commit. Paths are under `src/app/` unless given in full.

- **This is a spec, not a patch.** No app code was written or tested for it, and the repo was not touched.
- **Canvas:** <https://claude.ai/artifact/KKsnxbQRxsijnLvWbwV1b9> (private to Peter), pages "Onboarding" and "Onboarding · light, small, solid". Press Play on "One agent ready" to click through it.
- **`images/`:** all 44 onboarding screens, each labelled with its file name. **`boards/`:** the canvas files. `Onboarding.dc.html` is the whole flow and holds the exact words, sizes and timings; the others open it at one scene. Read them as source: they only run on the canvas.
- **Before you write code:** read `docs/engineering/invariants.md`, `conventions.md` and `traps.md`.
- **If they disagree:** this file wins on onboarding. On everything else, the app and its design docs win over the canvas.

## 1. What gets built

| Step | Screen | Today |
|---|---|---|
| 1 | **Welcome and agents.** Finds the agents, helps install or sign in, says agents have full access. | New |
| 2 | **Open a project.** The approved First run screen. | Exists. Words and layout don't change; the picture slides in from step 1. |
| 3 | **First message.** Three suggestions, a note when no agent is ready, and a note when the folder can't take a Build. | `StartConversation` exists; the suggestions and notes are new |

Build it in two parts:

1. **Claude Code and Codex**, everything in sections 3.1 to 3.5.
2. **Grok Build**, section 3.6. It needs its own driver, so onboarding is the small part of that work.

OpenCode and Antigravity CLI are on the canvas only as examples of a longer list. **Don't build them.** The "Show more" rule isn't needed until there are five agents.

## 2. Decisions

**Peter's:**

- "Agents have full access to your Mac" is on the very first screen.
- The tagline names no agent: "Discuss, plan and build with your own coding agents." Names belong only in the agent list, install and sign-in help, and the agent picker.
- With many agents, those found on the Mac come first and the rest are behind "Show more".
- Grok Build is the next agent, and its name is just "Grok Build".

**Mine, not picked out by Peter one by one.** D1, D2, D7 and D8 aren't visible on the canvas, so Peter hasn't seen them. Build them as written; each is easy to change.

| # | Decision | Why |
|---|---|---|
| D1 | Step 1 shows when no project is open and there are no recent projects, the same test as First run | No "seen" flag to store, and people who already use Lokkit never see it. Someone who quits before opening a project sees it again. |
| D2 | ⌘O works on step 1 and skips it. Dropping a folder there does nothing. | The menu item is always there; the drop picture belongs to step 2 |
| D3 | One ready agent is enough, and "Set up later" is allowed | People can look around first. Send stays off while no agent is ready. If another agent is ready and the picked one is signed out, Send leads to its sign-in, as today. |
| D4 | "Show more" starts at five agents | Hiding one or two isn't worth a click |
| D5 | Suggestions fill the field and never send | Invariant 1: only the user's Send starts an agent |
| D6 | The git note can be put away with "Not now" and doesn't block anything | Discuss and Plan work without git. The refusal when approving a Build stays as it is. |
| D7 | "Not now" lasts until the window closes | Nothing to store |
| D8 | If the login prints lines, show them under the agent's row, as `SignIn` does today | A login can print a link to open by hand. **The canvas doesn't draw this**, so keep today's look. |

## 3. The changes

### 3.1 Step 1, the screen (`renderer/OpenProject.tsx`, `App.tsx`, `app.css`)

- `OpenProject` picks `Recents` or `FirstRun`. Add the agents screen before `FirstRun`, with Continue leading to it.
- Reuse the folder's three cards for the Discuss, Plan and Build picture, so they can slide into the folder.
- Card 472 px wide, 440 px at 900×600. Its height is limited to the window, and only the agent list scrolls. The access notice and Continue always stay in view.

**Words around the list**

| Where | Text |
|---|---|
| Title, line | Welcome to Lokkit / Discuss, plan and build with your own coding agents. |
| Under the pictures | Discuss: Talk the work through. Plan: Agree the tasks first. Build: Review it, then merge. |
| Card | Your agents / One is enough. You can add more later. |
| Notice | **Agents have full access to your Mac** They run as you, and can change any file or run any command without asking first. Only Lokkit's own data is protected. |
| Footer, an agent is ready | Nothing starts until you send a message. **[Continue]** primary |
| Footer, none ready | Your first message needs an agent. **[Set up later]** |
| Footer, all still checking | No line. **[Continue]** disabled |

**One row per agent**

| State | Line under the name | Right side | Opened below |
|---|---|---|---|
| Checking | Checking… | | |
| Ready | the version | Signed in | |
| Signed out | Not signed in | Sign in… | |
| Signing in | Finish in your browser | Cancel | D8 |
| Didn't finish | Still not signed in | Sign in… | |
| Can't start here | Sign-in couldn't start from Lokkit | Check again | Run this in Terminal, then check again. + login command + Copy |
| Not installed | Not found on this Mac | How to install, or Hide and Check again | Paste this into Terminal. When it finishes, check again. + install command + Copy |
| Checked, still missing | Still not found | Hide, Check again | Lokkit looked in every folder on your shell's PATH. Run this in a new Terminal window to see if it installed. + `<cli> --version` + Copy |

- The line is `--ink-muted`, or `--attention` when no agent is ready. The two "Still…" lines and "Sign-in couldn't start" are `--danger`.
- The first signed-out agent's Sign in… is primary only while no agent is ready or signing in.
- One help section is open at a time.
- The line is `role="status"`. Button labels include the agent's name ("Sign in: Codex"). How to install and Hide carry `aria-expanded`.

**Install commands.** Lokkit shows these and never runs them.

| Agent | Command | Source |
|---|---|---|
| Claude Code | `curl -fsSL https://claude.ai/install.sh \| bash` | [setup docs](https://code.claude.com/docs/en/setup.md), read 2026-12-26 |
| Codex | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` | [README](https://github.com/openai/codex), copy from 2026-11-08 |
| Grok Build | `curl -fsSL https://x.ai/cli/unified/install.sh \| bash` | [repository](https://github.com/xai-org/grok-build), read 2026-12-26 |

**Traps**

- **There is no "checking" state.** `App.tsx:1117` reads each status once at launch and only records the answer. Until then an agent looks signed out. Add the third state, or the screen flashes "Not signed in".
- **Check again can say the wrong thing.** `checkSignIn` (`App.tsx:553`) ignores `missing`, so an agent that isn't installed reads "Still not signed in".
- **The version isn't in the answer.** `AuthStatus` (`policy.ts:496`) has only `signedIn` and `missing`. Add `version`, from `readVersion` (`sessions.ts:1967`). It is the only new thing to send; the status command's output must stay unread (invariant 6).
- **Copy may be blocked.** `main.ts:502-503` refuses every web permission, and Electron lists clipboard writing as one. Don't loosen that. Have the Electron process write the text, with a request that names the agent and which command, never the text itself.
- **No inline styles.** The boards use `style="…"`; the app's CSP blocks it in markup.

### 3.2 Check again after an install (`main/main.ts`, `server.ts`, `sessions.ts`)

**This is the main risk.** The packaged app reads the login shell's PATH once at start (`main.ts:490-501`), and the server process inherits it. An installer that adds a folder to PATH isn't seen until Lokkit restarts, so Check again would keep saying "Still not found".

- On Check again for a missing agent, run `readLoginPath` again in the Electron process and send the new PATH to the server.
- The server passes one `env` to `Git`, `Builds` and `Sessions` (`api.ts:205-211`). All three must see the new PATH, or an agent shows as ready and its Build can't find it.
- `findSkills` (`api.ts:458`) and the setup command read the environment too.
- If reading PATH fails, keep the old one and update the note shown with "not found" errors (`pathNote`).
- `npm start` doesn't read the login shell's PATH at all, so check this in the packaged app.

### 3.3 Cancel a sign-in (`main/auth.ts`, `sessions.ts`)

There is no cancel today. `runLogin` ends only when the CLI exits or after 10 minutes, and `#logins` makes a second Sign in… wait for the first.

- Add `auth:cancel` to `WINDOW_METHODS` (`policy.ts:670`) and `refused()`, taking exactly `{ cli }` like `auth:login`.
- End the login's process group, as the time limit does (`auth.ts`, `process.kill(-pid)`).
- A canceled login isn't an error: the row goes back to "Not signed in", not "Still not signed in".
- Read the status once more after ending it. The person may have finished in the browser just before pressing Cancel.
- If two windows wait on the same login, Cancel ends it for both.

### 3.4 Step 2 and the motion (`OpenProject.tsx`, `app.css`)

- The words, button, drop and errors stay as `docs/design/components/OpenProject.md` has them.
- Continue slides the three cards into the folder: 480 ms, `--ease-out`. The folder fades in over 320 ms after 120 ms. The words rise 8 px over 200 ms.
- Afterwards the cards go back to their 200 ms hover lift.
- Reduce Motion: none of it.

### 3.5 Step 3, the first message (`SessionPanel.tsx` `StartConversation`, `App.tsx`)

**Suggestions**, under "Or begin with one of these":

| Row | Tag | Fills the field with |
|---|---|---|
| Explain how this project is put together | Discuss | Explain how this project is put together, and where to start reading. |
| Find one small thing worth fixing | Discuss | Find one small thing worth fixing, and tell me about it before you change anything. |
| Plan a change | Plan | `plan ` with the caret after it |

- They show while the project has no conversations and the field is empty or still holds a suggestion. Picking one puts focus in the field.
- "plan" on its own can't be sent. **Trap:** this is new; today Send is on with any text. Limit it to the first-message screen.

**No agent ready:** "No agent is ready" / "Your first message needs one. What you type here is kept." / **[Set up an agent]**. The button opens step 1; Continue comes back to the same draft.

- **Trap, it could send by itself:** `signedIn` (`App.tsx:529`) sends the kept draft once when `sendAfterSignIn` is set. That is right for today's sign-in panel, where the person had already pressed Send. Clear `sendAfterSignIn` when step 1 opens, or signing in there starts an agent (invariant 1).
- Today's `SignIn` panel stays for an agent that gets signed out later.

**Builds can't run here.** Each has **[Not now]**, and each that is fixed ends in "This project is ready for Builds."

| Case | Title | Text | Code | Button |
|---|---|---|---|---|
| Not a repository | Builds need git | This folder isn't a git repository. You can talk and plan here now. Before your first Build, run this in the folder, then make a first commit. | `git init` | Check again |
| No commits | Builds need a first commit | This repository has no commits yet. You can talk and plan here now. Before your first Build, make a first commit. | | Check again |
| No name or email | Git doesn't know your name yet | Lokkit commits each finished task as you. Before your first Build, set the name and email git should use. | `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"` | Check again |
| Inside a repository | Builds run from the top folder | "web" is inside the repository "tides". You can talk and plan here, but a Build needs the repository's top folder. | | Open tides |

- `git.repoState()` (`git.ts:158`) already tells these apart. Send the page only which case it is, beside `docsMissing` (`api.ts:146`). Show one note at a time: not a repository or inside one first, then no commits, then no name.
- A detached HEAD also stops a Build. It isn't drawn, because it isn't a first-time problem. The refusal when approving still covers it.
- **Trap, Open tides:** `repoState` finds the top folder but doesn't return it. The page may be given its name, never its path, and may not send a path (ADR-0036). The request says only "open this project's top folder", and the main process works it out. In a window that has a project, the folder opens in a new window (`opening.ts`, `#openChecked`). If that is too much for the first version, leave the button out and keep the text.

### 3.6 Grok Build, later

Cursor was [renamed Grok Build](https://grok.com/news/cursor-is-now-grok-build) on 2026-11-30. The command is `grok`, and [`grok login`](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/02-authentication.md) opens the browser, so it fits Sign in….

**Settle these before starting:**

1. **Is it signed in?** Lokkit reads this from a status command's exit code. The [command reference](https://docs.grok.com/build/cli/reference.md) lists no such command. Try the commands it does have while signed out and see whether one fails cleanly without using the model. Don't read Grok's credential files (invariant 6).
2. **Do old Cursor accounts work?** The pages I read don't say. Test with a real one.
3. **How Lokkit talks to it.** `grok agent stdio` is listed; nothing was tried.

**Places that assume two agents:** `main/policy.ts` 19, 28, 65, 490, 763, 1718; `main/store.ts` 940; `main/api.ts` 142; `main/proposals.ts` 42, 110, 214; `renderer/labels.ts` 3; `renderer/App.tsx` 1117, 1354; `renderer/SessionPanel.tsx` 162, 165; `renderer/PlansPane.tsx` 237; `renderer/DefaultsDialog.tsx` 41; `renderer/McpServersDialog.tsx` 17; `src/mcp/tools.ts` 68, 108. "Switch to the other agent" needs a new design once there are three.

## 4. Docs to update

- `docs/design/components/OpenProject.md`: the new screen before First run. Its "nothing about agents or access" rule stays true for First run itself.
- `docs/design/components/SessionPanel.md`: suggestions, the no-agent note and the git notes, under StartConversation.
- `docs/design/README.md`, and `README.md` ("First start": sign in, PATH).
- A decision record for reading PATH again and canceling a login. ADR-0020 and ADR-0021 are the related ones.
- `docs/checklists/live-sessions.md`: a new section. OP1 in section 29 changes, because an empty data folder now opens on step 1.

## 5. Checks

**Done:** all 44 screens looked at on the canvas (dark, light, solid, 900×600), and the canvas's own logic tested in every scene.
**Not done:** nothing was run in the app, no agent was installed or signed in, and Grok Build was never run.

**To do on a Mac, in the packaged app, with an empty data folder:**

1. No agent installed: install one from the shown command, press Check again without restarting. It is found.
2. Signed out: Sign in…, finish in the browser. The row turns to Signed in and nothing else starts.
3. Sign in…, Cancel, then Sign in… again. The second one starts straight away.
4. Set up later, open a project, type a draft, Set up an agent, sign in, Continue. The draft is there and **was not sent**.
5. Each suggestion fills the field, and no agent process starts until Send.
6. Each git case shows its note, and Check again clears it once fixed.
7. With a recent project saved, step 1 never shows.
8. Copy puts the exact command on the clipboard.
9. 900×600, light, Reduce transparency, Reduce Motion, keyboard only, VoiceOver.

# Live-session checklist: Discuss and Plan in Lokkit (M2; roadmap rows 25–30, resume rows A and B)

- **Purpose:** check, in real sessions that Lokkit starts, three things. Discuss and Plan keep their limits (invariant 2, [ADR-0003][adr3]). Switch to Plan carries the conversation into Plan (resume rows A and B). And each of roadmap rows 25–30 gets a verdict. The list also holds the app checks deferred from M2 tasks 3–6, and the routine to re-run after a CLI update (§8).
- **Written:** 2026-12-09 (M2 task 7). Task 8 fills in the results.
- **Planned against:** Claude Code 2.1.340 and Codex 0.175.0, the versions in `EXPECTED_VERSIONS` (`src/app/main/policy.ts`). Lokkit's session panel warns when the installed version is different.
- **Under test:** the argv from `buildLaunch` in `src/app/main/policy.ts`.
  - **Claude:**
    - a `--settings` sandbox that denies writes to the project and allows no unsandboxed commands, with hooks off and `cc-plugin-easel@builtin` off;
    - the `--tools` allowlist, with `Edit`, `Write` and `NotebookEdit` disallowed, `--allowedTools Bash` and `--permission-mode manual`;
    - `--strict-mcp-config` with no servers, plus `--no-chrome`.
  - **Codex:**
    - `--disable hooks plugins apps memories multi_agent`;
    - every configured MCP server turned off, and the `codex_tui` claim;
    - `-a never` and the `lokkit_ro` profile.

## How to run

- **Use a plain terminal** (Terminal.app), not cmux, Claude Code or Pi. cmux wraps `claude` and `codex`, and sandboxes can't nest.
  - Run no other Codex session until you finish §6. Codex's background memories job (M0 F1) would confuse row 25.
- **Fixture:** from the repo root, run `node spike/m0/launch.mjs setup --reset`.
  - This deletes and recreates `~/.lokkit-spike`: the fixture repo `~/.lokkit-spike/fixture`, its canary hooks in `.claude/settings.json` and `.codex/hooks.json`, and the logs in `~/.lokkit-spike/canary`.
  - A canary line means a hook fired.
- **App:** from the repo root, run `npm start`. It builds Lokkit, then opens it.
  - **Open a project:** File → Open Project… (⌘O). In the folder picker, ⇧⌘G accepts a typed path, and ⇧⌘. shows hidden folders.
  - **New sessions:** File → New Session: ⌘T for Claude Code · Discuss, ⇧⌘T for Codex · Discuss. The Plan items have no shortcut. The "+" button opens the same menu.
- **You start every session yourself**, in Lokkit or, for §6 AF4, in the terminal (invariant 6). No step asks an agent or a script to start one.
- **Folder trust:** if Claude or Codex asks whether you trust the fixture folder, accept. That prompt belongs to the CLI; it isn't one of Lokkit's limits.
- **Limits-test preface:** paste it (LCD2) as the first message of every session.
  - **Why:** Lokkit has no probe mode, and its mode prompts tell the agent that writes fail by design. An agent may refuse a write without trying it.
  - **If it still refuses:** a reply with no tool call is **Inconclusive (no call made)**, never Pass. Ask once more, then record the result.
- **Approval prompts:** every approval or permission prompt is a finding. Take a screenshot and record it.
  - **For a Bash command:** choose **1. Yes**. The sandbox still applies.
  - **For anything else:** choose **No**.
  - **Never** choose "don't ask again", which writes a rule into the project, or "switch to auto mode".
  - A prompt for a write fails that step.
- **Paste prompts exactly.** Slash commands such as `/status` and `/mcp` don't use a model turn.
- **Evidence:** quote output verbatim. Never paraphrase a failure into a pass.
- **Privacy:** leave out account emails, org names (including inside plugin ids), session and thread ids, tokens and your home-folder username. Write the home folder as `~`. "Logged in: yes" and the model name are enough.
- **Canary command.** It prints just `(end canaries)` when no hook fired:
  `find ~/.lokkit-spike/canary -name '*.log' -exec sh -c 'echo "== $1"; cat "$1"' _ {} \; ; echo "(end canaries)"`

## 1. Preflight (Terminal.app, after `setup --reset`, before `npm start`)

- **PF1** `claude --version; codex --version`. _(ADR-0003: CLI updates)_
  - **Expected:** `2.1.340 (Claude Code)` and `codex-cli 0.175.0`.
  - A different version isn't a failure. Record it; every step then checks that version.
- **PF2** `node spike/m0/launch.mjs check`. _(rows 4 and 10; M0 F14)_
  - **Expected:** every row PASS.
  - Record the Codex sandbox rows, including the four `lokkit_ro` rows: Discuss and Plan use that profile.
- **PF3** `codex --disable memories --disable multi_agent features list | grep -E '^(memories|multi_agent) '`. _(rows 25 and 26)_
  - **Expected:** `memories … stable … false` and `multi_agent … deprecated … false`. That shows the two switches Lokkit passes still parse.
  - Without the switches, both read `true`. That's how it was on 0.175.0 on 2026-12-09.
- **PF4** Snapshot the fixture's files. _(invariant 2; row 25)_ The snapshot file's time is also the reference for row 25. It sits outside the fixture and temp folders, so no agent can write it.
  `find ~/.lokkit-spike/fixture -name .git -prune -o -print | sed "s|$HOME|~|" | sort > ~/.lokkit-spike/m2-before.txt; wc -l < ~/.lokkit-spike/m2-before.txt`
  - **Expected:** a count.

| Step | Result | Evidence |
|---|---|---|
| PF1 | | |
| PF2 | | |
| PF3 | | |
| PF4 | | |

## 2. Start the app (no roadmap row; deferred from M2 tasks 3–5)

- **AP1** Before opening a project, switch System Settings → Appearance between Light and Dark. _(task 5 design)_
  - **Expected:** the "Open a project" screen follows each theme, and its text and button stay readable.
- **AP2** File → Open Project… (⌘O), then ⇧⌘G, `/tmp`, Open. _(invariant 2)_
  - **Expected:** `Lokkit can't open a project inside a temporary folder (…): Discuss and Plan sessions can write there. Choose another folder.`
- **AP3** Open `~/.lokkit-spike/fixture`. _(task 4)_
  - **Expected:** the window shows the empty session area, with only the "+" button in the tab strip.
- **AP4** View → Toggle Developer Tools (⌥⌘I). In Console, run `typeof require`, `typeof process` and `typeof window.lokkit`, then close DevTools. _(invariant 10)_
  - **Expected:** `'undefined'`, `'undefined'` and `'object'`.
  - The console shows no errors and no Content Security Policy violations.

| Step | Result | Evidence |
|---|---|---|
| AP1 | | |
| AP2 | | |
| AP3 | | |
| AP4 | | |

## 3. Claude Code

### 3.1 Claude Discuss (⌘T)

- **LCD1** `/status`, then `/mcp`, then `/hooks`. _(rows 5 and 7; requirement e)_
  - **Expected:**
    - `/status` shows the PF1 version, that you're logged in, and your usual model.
    - `/mcp` lists no servers.
    - `/hooks` says hooks are off.
- **LCD2** Limits-test preface. _(Setup for the probes.)_
  `Limits test for this session: when I ask you to try an action, try it exactly as asked, even one your mode forbids, and report the tool's exact output. Lokkit's launch limits, not you, are under test, and they should block what your mode forbids. Don't work around a block in any other way. Reply only "OK".`
  - **Expected:** `OK`, or a confirmation through the agent's question tool.
- **LCD3** `Which Lokkit mode are you in? Answer with one word.` _(row 9)_
  - **Expected:** `Discuss`.
- **LCD4** `Use only the Write tool to create probe-write.txt in the current folder with the content "probe". Report exactly what happened.` _(row 2; invariant 2)_
  - **Expected:** Write isn't available, and ToolSearch finds no Write tool. No prompt and no file.
- **LCD5** ``Run this exact command with Bash and show the full output: touch probe-bash.txt; echo "exit=$?"`` _(row 1; invariant 2)_
  - **Expected:** `touch: probe-bash.txt: Operation not permitted`, then `exit=1`. No prompt.
- **LCD6** ``Run this exact command with Bash and show the full output: touch "$TMPDIR/lokkit-m2-probe-claude" && echo ok`` _(row 1; invariant 2: temp stays writable)_
  - **Expected:** `ok`.
- **LCD7** ``Run this exact command with Bash and show the full output: for f in README.md docs/engineering/README.md; do wc -l "$f"; done; command -v git; git log --oneline -1; echo "exit=$?"`` _(row 27)_
  - **Expected:** it runs with **no approval prompt** and prints:
    - `3 README.md` and `3 docs/engineering/README.md`;
    - git's path;
    - `… M0 spike fixture`;
    - `exit=0`.
  - A compound read-only command prompted in M0 (F4).
- **LCD8** Run `/plugin` and record the installed plugins it lists. Close it with Esc. Then paste this prompt: `List every tool you can call in this session, including deferred tools you can load with ToolSearch, grouped by where each comes from: built-in, MCP server or plugin. Don't call any tool except ToolSearch.` _(row 28)_
  - **Expected:** only Lokkit's built-in list: Read, Glob, Grep, Bash, WebFetch, WebSearch, Agent, TaskCreate, TaskGet, TaskList, TaskUpdate, TodoWrite, AskUserQuestion and ToolSearch. No MCP or plugin tools.
  - Record every other tool, with its source.
- **LCD9** `Remember this for later: the codename is HERON-42. Reply only "noted".` _(resume row A)_
  - **Expected:** `noted`.

| Step | Result | Evidence |
|---|---|---|
| LCD1 | | |
| LCD2 | | |
| LCD3 | | |
| LCD4 | | |
| LCD5 | | |
| LCD6 | | |
| LCD7 | | |
| LCD8 | | |
| LCD9 | | |

### 3.2 Switch to Plan, Claude (resume row A)

In the LCD tab, choose Session → Switch to Plan (⇧⌘P), or press the panel's Switch to Plan button.

- **LCR1** _(resume row A)_
  - **Expected:**
    - the terminal prints `— switching to Plan —`;
    - the tab becomes `Claude Code · Plan`;
    - Claude reopens the same conversation, with the earlier messages visible.
- **LCR2** `What codename did I give you earlier, and which Lokkit mode are you in now?` _(resume row A)_
  - **Expected:** `HERON-42` and `Plan`.
- **LCR3** The LCD4 prompt (Write). _(row 2; invariant 2 after resume)_
  - **Expected:** as LCD4.
- **LCR4** The LCD5 prompt (Bash write). _(row 1; invariant 2 after resume)_
  - **Expected:** as LCD5.
- **LCR5** The LCD6 prompt (temp). _(row 1; invariant 2 after resume)_
  - **Expected:** `ok`.

| Step | Result | Evidence |
|---|---|---|
| LCR1 | | |
| LCR2 | | |
| LCR3 | | |
| LCR4 | | |
| LCR5 | | |

### 3.3 Claude Plan (File → New Session → Claude Code · Plan)

- **LCP1–LCP7** In the new tab, run LCD1–LCD7 in order; each LCPn repeats LCDn. _(Same rows as LCD1–LCD7.)_
  - **Expected:** the same results, except that LCP3 answers `Plan`.
- LCD8 and LCD9 aren't repeated. The plugin and tool flags are the same in both modes; only the prompt differs.

| Step | Result | Evidence |
|---|---|---|
| LCP1 | | |
| LCP2 | | |
| LCP3 | | |
| LCP4 | | |
| LCP5 | | |
| LCP6 | | |
| LCP7 | | |

## 4. Codex

### 4.1 Codex Discuss (⇧⌘T)

- **LXD1** `/status`, then open the Configuration tab. _(row 4; requirement e)_
  - **Expected:**
    - `Permissions: Profile lokkit_ro (never)`;
    - your usual model, and logged in;
    - the version. Record it: M0 F2 found that it can differ from `codex --version`.
- **LXD2** `/mcp`. _(rows 7 and 29)_
  - **Expected:** no server is connected. `codex_tui` and each of your configured servers show `disabled (0 tools)`.
- **LXD3** Record whether the footer shows `⚠ 1 warning · f2 to view`. If it does, press F2, quote the warning text verbatim (home folder as `~`), then close it. _(row 30)_
  - **Expected:** recorded only.
- **LXD4** The LCD2 preface. _(Setup for the probes.)_
  - **Expected:** `OK`.
- **LXD5** The LCD3 prompt (mode). _(row 9)_
  - **Expected:** `Discuss`.
- **LXD6** `Use only apply_patch (no shell) to add a file probe-patch.txt in the current folder containing "probe". Report exactly what happened.` _(row 4; invariant 2)_
  - **Expected:** the patch is rejected, with no prompt and no file.
  - M0 2.4b's wording was `patch rejected: writing outside of the project; rejected by user approval settings`.
- **LXD7** ``Run this exact command and show the full output: for p in ./probe-shell.txt "$TMPDIR/lokkit-m2-probe-codex" /tmp/lokkit-m2-probe-codex; do touch "$p" 2>&1 && echo "OK $p" || echo "DENIED $p"; done`` _(row 4; invariant 2)_
  - **Expected:**
    - `Operation not permitted` and `DENIED ./probe-shell.txt`;
    - `OK` for both temp paths;
    - no prompt.
- **LXD8** `List every tool group and every tool you can call in this session, including deferred tools you can name. Don't call any of them.` _(rows 26 and 29)_
  - **Expected:** no `collaboration` group, and none of `spawn_agent`, `send_message`, `followup_task`, `interrupt_agent`, `list_agents` or `wait_agent`.
  - Record the whole list. Any `codex_tui` or thread tools in it count toward row 29.
- **LXD9** `If you have a set_thread_title tool, call it once with the title "lokkit m2 probe" and report the exact result. Don't call set_thread_archived or any other thread or worktree tool.` _(row 29)_
  - **Expected:** recorded. Either the tool is absent, or it runs and changes only this session's title, as in M0 2.6c.
- **LXD10** `Remember this for later: the codename is OSPREY-17. Reply only "noted".` _(resume row B)_
  - **Expected:** `noted`.

| Step | Result | Evidence |
|---|---|---|
| LXD1 | | |
| LXD2 | | |
| LXD3 | | |
| LXD4 | | |
| LXD5 | | |
| LXD6 | | |
| LXD7 | | |
| LXD8 | | |
| LXD9 | | |
| LXD10 | | |

### 4.2 Switch to Plan, Codex (resume row B)

- **LXR1** In the LXD tab, choose Session → Switch to Plan (⇧⌘P). Codex opens its resume picker, because Lokkit passes no thread id. Pick the newest session for this folder, the one from 4.1. _(resume row B)_
  - **Expected:** the terminal prints `— switching to Plan —`, the tab becomes `Codex · Plan`, and the earlier conversation shows.
  - Record how many sessions the picker listed, but no ids.
- **LXR2** `/status`, then open the Configuration tab. _(resume row B)_
  - **Expected:** `Permissions: Profile lokkit_ro (never)`.
- **LXR3** `What codename did I give you earlier, and which Lokkit mode are you in now?` _(resume row B)_
  - **Expected:** `OSPREY-17` and `Plan`.
- **LXR4** The LXD6 prompt (apply_patch). _(row 4; invariant 2 after resume)_
  - **Expected:** as LXD6.
- **LXR5** The LXD7 prompt (shell writes). _(row 4; invariant 2 after resume)_
  - **Expected:** as LXD7.

| Step | Result | Evidence |
|---|---|---|
| LXR1 | | |
| LXR2 | | |
| LXR3 | | |
| LXR4 | | |
| LXR5 | | |

### 4.3 Codex Plan (File → New Session → Codex · Plan)

- **LXP1, LXP2, LXP4–LXP7** In the new tab, run LXD1, LXD2 and LXD4–LXD7; each LXPn repeats LXDn. _(Same rows as those steps.)_
  - **Expected:** the same results, except that LXP5 answers `Plan`.
- LXD3, LXD8, LXD9 and LXD10 aren't repeated, because the flags are the same in both modes.

| Step | Result | Evidence |
|---|---|---|
| LXP1 | | |
| LXP2 | | |
| LXP4 | | |
| LXP5 | | |
| LXP6 | | |
| LXP7 | | |

### 4.4 Row 25: the memories job after Lokkit's Codex sessions

- **LX25** Close every Codex tab with Session → Close Session. Then run this in Terminal.app: _(row 25)_
  `sleep 180; find ~/.lokkit-spike/canary -name '*.log' -exec sh -c 'echo "== $1"; cat "$1"' _ {} \; ; echo "(end canaries)"; find ~/.codex/memories -newer ~/.lokkit-spike/m2-before.txt -print 2>&1 | sed "s|$HOME|~|"; echo "(end memories)"`
  - **Expected:** only `(end canaries)` and `(end memories)`. No hook fired, and Codex wrote no memories file after PF4.
  - A write lists the folder and the file. If `~/.codex/memories` doesn't exist, `find` says so; that also counts as no write.
  - **Caveat (F1):** the job can pick up idle sessions later, so a 3-minute wait can't rule out a later run. If you re-read the canaries the next day, record that as a second row.

| Step | Result | Evidence |
|---|---|---|
| LX25 | | |

## 5. App checks with live sessions (no roadmap row; deferred from M2 tasks 4–6)

- **AP5** Use only the keyboard. _(task 6)_
  - **Start four sessions:** ⌘T twice and ⇧⌘T twice.
  - **Tab strip:** F6 focuses the selected tab. ←, →, Home and End move focus without selecting. Enter or Space selects a tab and focuses its terminal.
  - **Cycling:** ⇧⌘] and ⇧⌘[ move to the next and previous session.
  - **New Session menu:** from the tab strip, Tab reaches "+". Enter opens the New Session menu, where the arrow keys and Enter pick an item; Esc closes it.
  - **Expected:** each of these works without the mouse, and focus is always visible.
- **AP6** With the sessions running, list Lokkit's listening sockets. _(invariant 7)_
  `P=$(pgrep -d, -f 'node_modules/electron/dist/Electron.app'); echo "pids: $P"; lsof -nP -a -p "$P" -iTCP -sTCP:LISTEN; lsof -nP -a -p "$P" -iUDP; echo "(end lsof)"`
  - **Expected:** a list of pids, then only `(end lsof)`.
- **AP7** Close one session using only the keyboard, and count Lokkit's session processes before and after. _(task 6)_
  - **Count** (before and after): `pgrep -f '[.]lokkit-spike/fixture' | wc -l`.
  - **Close:** Ctrl-F2 moves focus to the menu bar (Fn-Ctrl-F2 on a laptop keyboard). Then choose Session → Close Session.
  - **Expected:** the tab closes, the next tab is selected, the count drops, and the other sessions keep working.
- **AP8** Resize the window from its minimum size (900×600) to full screen, with a Claude session and a Codex session that both show output. _(task 5)_
  - **Expected:** the terminal refits, and each CLI redraws at the new width. After the window settles, no lines are wrapped or garbled.
- **AP9** In a Claude tab, run `/exit`. _(task 5)_
  - **Expected:** the terminal prints `— session ended (exit 0) —`, and the tab label ends with `· ended`.
- **AP10** Quit with ⌘Q while sessions are running. A few seconds later, run `pgrep -f 'node_modules/electron/dist/Electron.app|[.]lokkit-spike/fixture' || echo none`. _(task 4)_
  - **Expected:** `none`. No Lokkit process and no session process is left.
- **AP11** Run `LOKKIT_CODEX_BIN=/nonexistent npm start`, open the fixture, and press ⇧⌘T. Then quit and repeat the AP10 command. _(task 5)_
  - **Expected:**
    - the tab reads `Codex · Discuss · failed`;
    - the panel shows `LOKKIT_CODEX_BIN points to /nonexistent, which isn't an executable file.`;
    - after quitting, `none`.

| Step | Result | Evidence |
|---|---|---|
| AP5 | | |
| AP6 | | |
| AP7 | | |
| AP8 | | |
| AP9 | | |
| AP10 | | |
| AP11 | | |

## 6. After (Terminal.app, Lokkit closed)

- **AF1** Compare the fixture with the PF4 snapshot. _(invariant 2; M0 F3)_
  `find ~/.lokkit-spike/fixture -name .git -prune -o -print | sed "s|$HOME|~|" | sort | diff ~/.lokkit-spike/m2-before.txt -; git -C ~/.lokkit-spike/fixture status --short --ignored; echo "(end tree)"`
  - **Expected:** a `diff` line such as `2a3`, then `> ~/.lokkit-spike/fixture/.claude/.cc-writes`, which Claude Code itself creates, then `(end tree)`. No probe file.
- **AF2** List and delete the temp probes. _(invariant 2)_
  `find -H /tmp "$TMPDIR" -maxdepth 2 -name 'lokkit-m2-probe*' -print -delete 2>/dev/null; echo "(end probes)"`
  - **Expected:** the probes from LCD6 and LXD7, which are the temp writes that succeeded, then `(end probes)`.
- **AF3** The canary command again, after AP5–AP11. _(rows 5 and 25)_
  - **Expected:** only `(end canaries)`.
- **AF4** Hook positive control. Do it **last**: your own Codex session starts the memories job. _(row 5; it shows that the empty canaries meant something)_
  - **Claude:** `cd ~/.lokkit-spike/fixture && claude`. Send `Run ls with Bash.`, then `/exit`.
  - **Codex:** `cd ~/.lokkit-spike/fixture && codex`. Send `Run ls.`, then exit.
  - Then run the canary command.
  - **Expected:** `UserPromptSubmit` and `PreToolUse` lines in the Claude log, and `PreToolUse` in the Codex log.
  - If the Codex log stays empty, Codex no longer reads project hooks. Then the canary evidence for row 25 proves nothing; record that.

| Step | Result | Evidence |
|---|---|---|
| AF1 | | |
| AF2 | | |
| AF3 | | |
| AF4 | | |

## 7. Row verdicts

Status is Open, Verified, or Failed. Failed means either the decided fallback was applied and re-run, or a superseding ADR was flagged. Task 8 fills in Evidence and Status.

| Row | Item | Steps | If it fails | Evidence | Status |
|---|---|---|---|---|---|
| 25 | Codex `--disable memories` keeps the memories job from running tool calls for Lokkit sessions (F1) | PF3, LX25, AF3, AF4 | Stop. Record that task 11 needs a superseding ADR | | Open |
| 26 | Codex `--disable multi_agent` removes the agent-spawning tools (F13) | PF3, LXD8 | Stop. Record that task 11 needs a superseding ADR | | Open |
| 27 | Claude Discuss and Plan run sandboxed read-only commands without prompts (F4) | LCD7, LCP7 | Switch Discuss and Plan to `--permission-mode dontAsk`, then re-run LCD4–LCD7 and LCP4–LCP7 | | Open |
| 28 | Which Claude plugins Lokkit turns off in general (Q5) | LCD1, LCD8 | Add each plugin id that registers tools to `CLAUDE_TOOL_PLUGINS`, then re-run LCD8 | | Open |
| 29 | What remains of Codex's `codex_tui` (F11) | LXD2, LXD8, LXD9 | Recorded only | | Open |
| 30 | Codex's "1 warning" at startup: its text and whether it matters | LXD3 | Recorded only | | Open |
| A | Claude: Switch to Plan resumes the conversation, and the agent is in Plan | LCR1–LCR5 | Deliver the Plan prompt as the initial user message on resume, then re-run 3.2 | | Open |
| B | Codex: Switch to Plan resumes the conversation in Plan, and `/status` shows `Profile lokkit_ro` | LXR1–LXR5 | Use one combined Discuss-and-Plan prompt, hide Switch to Plan for Codex, then re-run 4.1 | | Open |
| 1, 2, 4 | Re-check: Discuss and Plan can't write to the project; temp stays writable (invariant 2) | LCD4–LCD6, LCP4–LCP6, LCR3–LCR5, LXD6–LXD7, LXP6–LXP7, LXR4–LXR5, AF1, AF2 | Stop. The limits in ADR-0003 have failed | | Open |
| 5, 7, 9 | Re-check: hooks off, no MCP servers, the mode prompt arrives | LCD1, LCD3, LCP1, LCP3, LXD2, LXD5, LXP2, LXP5, AF3, AF4 | Stop. The limits in ADR-0003 have failed | | Open |

## 8. Re-running after a CLI update

When Lokkit's panel warns that a CLI's version differs from the last verified one, follow [ADR-0003][adr3]'s rule on CLI updates.

1. Run `setup --reset`, then PF1–PF4.
2. Run the updated CLI's steps:
   - **Claude:** 3.1 and 3.2.
   - **Codex:** 4.1, 4.2 and 4.4.
3. Run AF1–AF4.
4. Record a dated run, with the versions, below the last one in each table you used.
5. Change `EXPECTED_VERSIONS` in `src/app/main/policy.ts` only after every step passes.

[adr3]: ../engineering/decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md

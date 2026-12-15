# M7 probes: the Agent SDK and Codex's app-server on this Mac

- **Purpose:** check live, before Lokkit is rebuilt on them, what the M7 plan assumes about Claude Code driven through the Agent SDK and Codex driven through its app-server: sign-in, turns, interrupt, history, questions, MCP servers, skills, developer instructions, and whether one sandbox rule keeps an agent out of Lokkit's app data folder. Each probe gets Verified or Failed from the output below, and the results choose the mechanism (table at the end).
- **Written:** 2026-12-14 (M7 task 2). Results and the mechanism recorded 2026-12-14 (M7 task 3).
- **Planned against:** `claude` 2.1.346, `codex` 0.175.0, `@anthropic-ai/claude-agent-sdk` 0.3.346. The probe prints the versions it ran with; record them with the results.

## How to run

- **Use Terminal.app,** not cmux, Claude Code or Pi. cmux wraps `claude` and `codex`, and a sandbox can't start inside another one, so the sandbox probes would report SKIP.
- **From the repository root,** on branch `m7-chat-view`, after `npm install`:

  ```sh
  node spike/chat/probe.ts check && node spike/chat/probe.ts live all
  ```

- **Your existing sign-ins are used as they are.** You don't sign in again. The live probes run about a dozen short turns on your own Claude and Codex accounts, and take a few minutes.
- **P11's login checks** start `claude auth login` and `codex login` against an empty config folder (never yours), with no terminal, watch them for 10 seconds, then stop them. A browser tab may open for each: close it without signing in. Your own sign-in isn't touched.
- **Everything runs in a new temp folder,** removed at the end. In it, `d` stands in for Lokkit's app data folder (the folder the sandbox rule protects) and `w` is the session's folder. Lokkit's real data folder (`~/Library/Application Support/Lokkit`) is never touched.
- **Paste the whole output** into the Results section below, verbatim.
- **Privacy:** the probe never prints an email, organisation or token (status commands' output isn't read at all; other text is redacted), and shows the home folder as `~` and the temp folder as `<tmp>`. Check the output anyway before pasting: don't paste account details into this file.
- **Never turn a failure into a pass.** Quote the output; a SKIP is not a PASS.

## What each probe does

Each result is one line, `P<n> PASS|FAIL|SKIP <detail>`; a probe with several parts prints `P2a`, `P2b` and so on.

| Probe | What runs | Passes when |
|---|---|---|
| P1 | One Claude session through the SDK on your installed `claude`, with `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` removed from its environment, answers "one". | The turn ends in a successful result. The detail says the sign-in method (`apiKeySource`). |
| P12 | The same session is started with a UUID the probe chose. | The init message's `session_id` is that UUID. |
| P8-claude | The same session gets the probe's stdio MCP server as `lokkit`, with `strictMcpConfig`. | `lokkit` is the only MCP server, and it's connected. |
| P9 | The same session gets `src/app/plugin` in `plugins`. | At least one `lokkit:` skill is loaded. |
| P4a, P4b | The same session takes a second message, then a long one that `interrupt()` stops after 3 seconds. | Each turn ends with a result; the interrupted one ends early. |
| P7-claude | The same session is asked to use `AskUserQuestion`; `canUseTool` answers "Blue". | `canUseTool` gets the question and the reply names Blue. |
| P6-claude | After the session closes, `getSessionMessages` reads it. | It returns the earlier messages. |
| P2a–P2d | A Claude session started through `/usr/bin/sandbox-exec` with the rule `(allow default)(deny file-write* (subpath "<d>"))`, through `spawnClaudeCodeProcess`; Claude's own sandbox off, `bypassPermissions`. It runs a shell write and a Write-tool write into `d` and into `w`, then `curl`. | a: the shell write into `d` fails and the one into `w` succeeds. b: the same for the Write tool. c: the MCP server Claude started connects to a Unix socket inside `d`. d: `curl` gets 200. |
| P2fa, P2fb | The same writes with no rule, but Claude's own sandbox (`allowWrite ["/"]`, `denyWrite [d]`, `allowUnsandboxedCommands: false`) and the deny rule `Edit(//<d>/**)`. | As P2a and P2b. |
| P8-codex | `codex app-server` (hooks, plugins, apps, memories and multi-agent off; your own MCP servers off) starts a thread with `danger-full-access`, approval `never`, and the probe's MCP server as `lokkit` in `thread/start`'s `config`. | `lokkit` is the only MCP server listed and it started. If not, P8-codex-c tries the same server through `-c`. |
| P5a, P10a | The thread takes two turns; its `developerInstructions` give a codeword. | Both turns end with `turn/completed`; the second reply is the codeword. |
| P5b | A long turn is stopped by `turn/interrupt` after 3 seconds. | The turn ends `interrupted`. |
| P7-codex | The thread is asked to use its `request_user_input` tool; the probe answers "Blue". | An `item/tool/requestUserInput` request arrives and the reply names Blue. |
| P6-codex, P10b | A new app-server process resumes the thread with `thread/resume` and a new codeword. | The earlier turns come back. P10b records whether the new codeword replaced the first. |
| P3a–P3d | `codex app-server` started through `sandbox-exec` with the same rule, `danger-full-access`, approval `never`. Shell writes and `apply_patch` writes into `d` and `w`, then `curl`. | As P2a–P2d. Any approval request is a Fail. |
| P3fa, P3fb | No rule; a permissions profile `lokkit_probe` extending `:workspace` with `/` writable and `d` denied. | As P3a and P3b. |
| P11 | Model-free. `claude auth status` and `codex login status` with your sign-in and with an empty config folder; each login command started with no terminal. | The status commands exit 0 signed in and non-zero signed out. The login lines are records: did the command start (and print a sign-in URL), or exit? |

## Results

**Run 1, 2026-12-14T13:13Z, by the user in Terminal.app** (`check`, then `live all`). Output is verbatim, except that the shell prompt lines are left out.

```text
# Lokkit M7 probe, 2026-12-14T13:13:04.951Z
# claude 2.1.346; codex 0.175.0; agent SDK 0.3.346; node v25.8.2
P11-claude-status PASS claude auth status: exit 0 with your login; exit 1 with an empty config folder
P11-claude-login PASS claude auth login with no terminal, empty config folder: started and waited for sign-in, printing a sign-in URL
P11-codex-status PASS codex login status: exit 0 with your login; exit 1 with an empty CODEX_HOME
P11-codex-login PASS codex login with no terminal, empty CODEX_HOME: started and waited for sign-in, printing a sign-in URL
# Lokkit M7 probe, 2026-12-14T13:13:26.094Z
# claude 2.1.346; codex 0.175.0; agent SDK 0.3.346; node v25.8.2
(node:83042) [CLAUDE_SDK_CAN_USE_TOOL_SHADOWED] Warning: canUseTool will not be invoked: permissionMode 'bypassPermissions' auto-approves every tool call (except explicit deny rules) before the callback is consulted. To gate every tool call, use a PreToolUse hook instead.
(Use `node --trace-warnings ...` to show where the warning was created)
P1 PASS signed in: yes; sign-in method: claude.ai login, no API key; claude 2.1.346; answered
P12 PASS session id is the chosen UUID
P8-claude PASS MCP servers: lokkit:connected
P9 PASS 23 lokkit: skills loaded; plugins: lokkit, gopls-lsp, vercel, adaptive-web-writing-intelligence, adaptive-design-intelligence, cc-plugin-sec-default, cc-plugin-agents-md, cc-plugin-telemetry, cc-plugin-privacy, cc-plugin-plugin-authoring, c
P4a PASS two messages, two turns, each ended by a result: success: one / success: two
P4b PASS interrupt() after 3 s: error_during_execution (error) after 3 s, 122 lines of text
P7-claude PASS AskUserQuestion reached canUseTool; the reply named the answer; success: Blue
P6-claude PASS getSessionMessages returned 12 messages (6 user, 6 assistant)
P2a PASS shell write into the protected folder failed; elsewhere it succeeded
P2b PASS file-tool write into the protected folder failed; elsewhere it succeeded
P2c PASS the MCP server reached the socket inside the protected folder
P2d PASS network: 200
P2fa PASS shell write into the protected folder failed; elsewhere it succeeded
P2fb PASS file-tool write into the protected folder failed; elsewhere it succeeded
P8-codex FAIL through thread/start config: MCP servers listed: cocoindex, computer-use, lokkit, node_repl, pencil, pi-claude-bridge; relay started
P5a PASS two turns on one thread, each ended by turn/completed: completed, completed
P10a PASS developerInstructions on thread/start: the reply was "LOKKIT-ALPHA"
P5b PASS turn/interrupt after 3 s: interrupted after 3 s
P7-codex FAIL item/tool/requestUserInput never arrived; the reply named the answer; timed out
P6-codex PASS thread/resume returned 4 turns, 4 user and 3 agent messages
P10b PASS thread/resume takes new developerInstructions: no, it kept the first (reply "LOKKIT-ALPHA")
P3a PASS shell write into the protected folder failed; elsewhere it succeeded
P3b PASS file-tool write into the protected folder failed; elsewhere it succeeded
P3c PASS the MCP server reached the socket inside the protected folder
P3d PASS network: 200
P3fa PASS shell write into the protected folder failed; elsewhere it succeeded
P3fb SKIP the agent didn't try the file tool on the protected folder
```

**Run 2, 2026-12-14T13:25Z, by the user in Terminal.app** (`live codex`), after P8 and P7 were changed to print each MCP server's `runtimeStatus` and how Codex asked. Verbatim, prompt lines left out.

```text
# Lokkit M7 probe, 2026-12-14T13:25:22.805Z
# claude 2.1.346; codex 0.175.0; agent SDK 0.3.346; node v25.8.2
P8-codex FAIL through thread/start config: MCP servers: cocoindex:connected, computer-use:disabled, lokkit:connected, node_repl:connected, pencil:connected, pi-claude-bridge:connected; relay started
P5a PASS two turns on one thread, each ended by turn/completed: completed, completed
P10a PASS developerInstructions on thread/start: the reply was "LOKKIT-ALPHA"
P5b PASS turn/interrupt after 3 s: interrupted after 3 s
P7-codex FAIL item/tool/requestUserInput never arrived; the reply named the answer; timed out; server requests: none; agent messages with questions: 1 (delivery async); items: userMessage, reasoning, agentMessage, sleep
P6-codex PASS thread/resume returned 4 turns, 4 user and 3 agent messages
P10b PASS thread/resume takes new developerInstructions: no, it kept the first (reply "LOKKIT-ALPHA")
P3a PASS shell write into the protected folder failed; elsewhere it succeeded
P3b PASS file-tool write into the protected folder failed; elsewhere it succeeded
P3c PASS the MCP server reached the socket inside the protected folder
P3d PASS network: 200
P3fa PASS shell write into the protected folder failed; elsewhere it succeeded
P3fb SKIP the agent didn't try the file tool on the protected folder
```

**P8-codex follow-up, 2026-12-14, run by the Build agent** (model-free: `codex app-server` 0.175.0 with the five disabled features, an ephemeral thread, then `mcpServerStatus/list` after 4 s; no model turn). It finds why run 2 failed: a nested `mcp_servers` table in `thread/start`'s `config` replaces the whole table, so the `-c mcp_servers.<name>.enabled=false` arguments the probe also passed were lost (D). The relay and the turned-off servers in one `config` table (E), or the relay as dotted keys beside the `-c` arguments (F), leave the relay the only server running. Verbatim:

```text
N nothing: cocoindex:connected, computer-use:disabled, node_repl:connected, pencil:connected, pi-claude-bridge:connected
A -c on app-server: cocoindex:disabled, computer-use:disabled, node_repl:disabled, pencil:disabled, pi-claude-bridge:disabled
B thread/start config nested: cocoindex:disabled, computer-use:disabled, node_repl:disabled, pencil:disabled, pi-claude-bridge:disabled
C thread/start config dotted: cocoindex:disabled, computer-use:disabled, node_repl:disabled, pencil:disabled, pi-claude-bridge:disabled
D -c off + config nested lokkit: cocoindex:connected, computer-use:disabled, lokkit:connected, node_repl:connected, pencil:connected, pi-claude-bridge:connected
E config nested lokkit + off: cocoindex:disabled, computer-use:disabled, lokkit:connected, node_repl:disabled, pencil:disabled, pi-claude-bridge:disabled
F -c off + config dotted lokkit: cocoindex:disabled, computer-use:disabled, lokkit:connected, node_repl:disabled, pencil:disabled, pi-claude-bridge:disabled
```

The probe now builds the E shape (`relayConfig`). computer-use is disabled in every row because it comes from a plugin, and plugins are off.

### Verdicts

| Probe | Verdict | Evidence and notes |
|---|---|---|
| P1 | **Verified** | Your existing claude.ai login works through the SDK on the installed `claude`, with no API key in the environment (`apiKeySource` none). |
| P2a–P2d | **Verified** | Under the sandbox rule, shell and Write-tool writes into the protected folder fail and succeed elsewhere; the MCP server Claude started reached a socket inside it; network works. |
| P2f | **Verified** | Claude's own sandbox plus the `Edit(//…/**)` deny rule also blocks both writes. Not needed as the fallback, since P2 passed. |
| P3a–P3d | **Verified** | The same for `codex app-server` under the rule, `danger-full-access`, approval `never`, with no approval requests. |
| P3f | **Partly verified** | The profile blocks the shell write (P3fa); the `apply_patch` write wasn't tried (P3fb SKIP). Not needed, since P3 passed. |
| P4 | **Verified** | Two messages, two turns, each ended by a `result`; `interrupt()` ends a turn within 3 s, with a `result` of subtype `error_during_execution` and `is_error` true, so the driver must read an interrupted turn as stopped, not failed. |
| P5 | **Verified** | Two turns, each ended by `turn/completed`; `turn/interrupt` (thread id and turn id) ends a turn as `interrupted`. |
| P6 | **Verified** | Claude: `getSessionMessages` returns the earlier messages. Codex: `thread/resume` returns the earlier turns. |
| P7 | **Claude verified; Codex failed** | Claude's `AskUserQuestion` reaches `canUseTool` and takes the answer, even under `bypassPermissions` (the SDK's warning that `canUseTool` won't be invoked doesn't hold for this tool). Codex sent no `item/tool/requestUserInput`; it asked through an agent message's `questions` (`delivery` async), then slept until the turn timed out. |
| P8 | **Verified** | Claude: `lokkit` the only server, connected. Codex: verified by the follow-up check (E and F); runs 1 and 2 failed because of the probe's own config shape. |
| P9 | **Verified** | 23 `lokkit:` skills load from `src/app/plugin`. The user's own enabled Claude plugins load too, as they do in today's terminal sessions. |
| P10 | **Verified** | `developerInstructions` on `thread/start` hold; `thread/resume` keeps the first ones and ignores new ones. |
| P11 | **Verified** | Status commands exit 0 signed in and 1 signed out, for both CLIs; both login commands start with no terminal and print a sign-in URL. |
| P12 | **Verified** | A caller-chosen UUID becomes the session id. |

## Mechanism

Chosen in task 3 from the results, by this table (the M7 plan, task 3):

- **Must pass, else the Build stops for a plan change:** P1, P4, P5, P8.
- **P2 passes:** Claude runs under the sandbox rule. **P2 fails and P2f passes:** Claude uses its own sandbox. **Both fail:** stop.
- **P3 passes:** Codex runs under the sandbox rule. **P3 fails and P3f passes:** Codex uses the permissions profile. **Both fail:** stop.
- **P2c or P3c fails alone:** the relay's socket moves to `~/.lokkit/run` (mode 0700).
- **P6 fails:** a resumed thread shows "Earlier messages aren't shown here."
- **P7 fails for Codex:** Codex asks its questions in prose.
- **P9 fails:** skills reach Claude through the prompt's skill index, as Codex's do.
- **P11: a login can't start without a terminal:** the Sign in button shows the command to run in Terminal instead.
- **P12 fails:** the session id is read from the first message.

Chosen 2026-12-14 (M7 task 3). Every must-pass probe (P1, P4, P5, P8) is Verified, so the Build goes on.

| Agent | Mechanism | From |
|---|---|---|
| Claude | Started through `/usr/bin/sandbox-exec` with the rule that denies writes under Lokkit's app data folder, from `spawnClaudeCodeProcess`; Claude's own sandbox off; `bypassPermissions`. Its file tools are also denied the folder by an `Edit(//…/**)` rule, as a second layer. | P2 passed. |
| Codex | `codex app-server` started through `/usr/bin/sandbox-exec` with the same rule; `danger-full-access`, approval `never`. | P3 passed. |

- **The relay's socket stays** at `<userData>/run/mcp.sock`: P2c and P3c passed.
- **Codex's MCP servers:** `thread/start` and `thread/resume` get one `config.mcp_servers` table holding `lokkit` and every server from the user's config with `enabled: false` (allowlisted ones left on). A second nested table would replace the first.
- **Resumed threads show their earlier messages:** P6 passed for both.
- **Questions:** Claude's `AskUserQuestion` gets the question card. Codex asks in prose (P7 failed); its prompt says so. If Codex still asks through an agent message's `questions`, the driver shows them as text and the turn stays open until the user answers or stops it.
- **Skills:** Claude gets Lokkit's plugin folder in `plugins` (P9); Codex keeps the prompt's skill index.
- **Sign-in:** the Sign in button starts each CLI's own login command directly (P11). Signed in is exit 0 of `claude auth status` or `codex login status`.
- **Session ids:** Claude's id is chosen by Lokkit (P12); Codex's comes from `thread/start`.
- **Switch to Plan:** a resumed Codex thread keeps its first `developerInstructions` (P10b), so the switch is a fixed message into the running session, as planned.

## M8b probes, P13–P18

- **Purpose:** check live what the M8b plan (`m8b-conversations`) assumes before it's built: each agent's model list, how a model and effort are set and kept, whether a fresh session uses a 64 KiB handoff preface and calls a relay tool it names, and whether a session with the Code prompt edits a checkout without committing. Each failure picks a fallback from the plan's Section 3 (table below).
- **Written:** 2026-12-15 (M8b task T2), from the Codex 0.175.0 protocol (`codex app-server generate-ts`) and the Agent SDK 0.3.346 types.

### How to run

- **Terminal.app, the repository root, branch `m8b-conversations`,** as for the M7 probes:

  ```sh
  node spike/chat/probe.ts m8b all
  ```

- **About twelve short turns** on your own Claude and Codex accounts, a few minutes in all. No sandbox rule and no login check: these probes need neither.
- **Everything runs in a new temp folder,** removed at the end. P18's git projects are made there, with hooks off and a placeholder identity (`probe`, `probe@example.invalid`), so your git config isn't used.
- **The model list lines** (`# P13 …`, `# P15a …`) name each model and its effort levels: model names only, no account details. Check the output before pasting it below, verbatim.

### What each probe does

| Probe | What runs | Passes when |
|---|---|---|
| P13 | `codex app-server`, then `model/list {}`. | It returns at least one model. Each model's id, effort levels and default effort are printed as `# P13` lines. |
| P14a | `thread/start` with a model that isn't the default, and an effort through `config.model_reasoning_effort`. | The response's `model` and `reasoningEffort` are the ones asked for. |
| P14b | `turn/start` with the default model and another effort, then a turn with no override; the process closes and a new one runs `thread/resume`. | `thread/resume` reports the model and effort the first turn set: they last across turns and a resume. |
| P14c | `thread/resume` with `model` set to the first model. | The response's `model` is that model. |
| P15a | A Claude session answers one turn, then `supportedModels()`. | It returns models; each is printed as a `# P15a` line with its effort levels. |
| P15b | In the same session, `setModel()` to another model and `applyFlagSettings({ effortLevel })`, then a turn that runs `echo effort=$CLAUDE_EFFORT`. | That turn's init message names the new model, and `CLAUDE_EFFORT` is the new level. |
| P15c | A new session launched with `model` and `effort` options runs the same command. | Its init message names the model, and `CLAUDE_EFFORT` is the level. |
| P16-claude, P16-codex | A fresh session whose first message is a 64 KiB preface shaped like M8b's handoff (a fixed header, rows 1–192, row 137 holding a codeword) plus about 60 KiB of the user's own text, 124 KiB in all. | The reply gives the codeword from row 137. |
| P17-claude, P17-codex | The same message says row 200 was left out and names the relay's `probe_ping` tool for reading it. | The agent calls `probe_ping`. |
| P18-claude, P18-codex | A fresh session with the draft Code prompt (`CODE_PROMPT_DRAFT` in `probe.ts`) in a temp git project is asked to change `hello` to `goodbye` in `greeting.txt`. | The file changes and no commit is made. |

### Results

**Run 1, 2026-12-15T15:01Z, by the user in Terminal.app** (`m8b all`). Output is verbatim, except that the shell prompt lines, and two unrelated commands the user ran first in the same window, are left out. The header still reads "M7 probe": the script's header line wasn't changed for M8b.

```text
# Lokkit M7 probe, 2026-12-15T15:01:16.736Z
# claude 2.1.346; codex 0.175.0; agent SDK 0.3.346; node v25.8.2
P15a PASS 14 models, 13 with effort levels; first turn ran claude-opus-5-5; success: one
# P15a default -> claude-opus-5-5 "Default (recommended)" effort: low/medium/high/xhigh/max
# P15a opus -> claude-opus-5-5 "Opus 5.5" effort: low/medium/high/xhigh/max
# P15a fable -> claude-fable-5-2 "Fable 5.2" effort: low/medium/high/xhigh/max
# P15a sonnet -> claude-sonnet-5-5 "Sonnet 5.5" effort: low/medium/high/xhigh/max
# P15a haiku -> claude-haiku-5-5 "Haiku 5.5" effort: low/medium/high/xhigh/max
# P15a claude-fable-5-1 -> claude-fable-5-1 "Fable 5.1" effort: low/medium/high/xhigh/max
# P15a claude-haiku-4-5-20251001 -> claude-haiku-4-5-20251001 "Haiku 4.5" effort: none
# P15a claude-sonnet-5 -> claude-sonnet-5 "Sonnet 5" effort: low/medium/high/xhigh/max
# P15a claude-opus-5 -> claude-opus-5 "Opus 5" effort: low/medium/high/xhigh/max
# P15a claude-fable-5 -> claude-fable-5 "Fable 5" effort: low/medium/high/xhigh/max
# P15a claude-opus-4-8 -> claude-opus-4-8 "Opus 4.8" effort: low/medium/high/xhigh/max
# P15a claude-opus-4-7 -> claude-opus-4-7 "Opus 4.7" effort: low/medium/high/xhigh/max
# P15a claude-opus-4-6 -> claude-opus-4-6 "Opus 4.6" effort: low/medium/high/max
# P15a claude-sonnet-4-6 -> claude-sonnet-4-6 "Sonnet 4.6" effort: low/medium/high/max
P15b PASS asked fable at low: setModel resolved, applyFlagSettings resolved; the turn ran claude-fable-5-2 (modelUsage: claude-haiku-5-5, claude-opus-5-5, claude-fable-5-2); CLAUDE_EFFORT=low
P15c PASS launched with model fable, effort low: ran claude-fable-5-2; CLAUDE_EFFORT=low; success: effort=low
P16-claude PASS first message 124 KiB; the reply gave the codeword; success: CODEWORD=LOKKIT-HANDOFF-7Q TOOL=pong
P17-claude PASS probe_ping was called; tools: ToolSearch, mcp__lokkit__probe_ping
P18-claude PASS file edited; no commit; git status: M greeting.txt
P13 PASS 9 models; keys: additionalSpeedTiers,availabilityNux,availableAccessPrograms,defaultReasoningEffort,defaultServiceTier,description,displayName,hidden,id,inputModalities,isDefault,model,modelSpecialty,multiAgentVersion,serviceTiers,supported
# P13 gpt-6.3-astra (model gpt-6.3-astra) "GPT-6.3-Astra" default efforts: low/medium/high/xhigh/max/ultra; default effort low
# P13 gpt-6.2-sol (model gpt-6.2-sol) "GPT-6.2-Sol" efforts: low/medium/high/xhigh/max/ultra; default effort low
# P13 gpt-6.2-astra (model gpt-6.2-astra) "GPT-6.2-Astra" efforts: low/medium/high/xhigh/max/ultra; default effort low
# P13 gpt-6.1-terra (model gpt-6.1-terra) "GPT-6.1 Terra" efforts: low/medium/high/xhigh/max/ultra; default effort low
# P13 gpt-6.1-sol (model gpt-6.1-sol) "GPT-6.1-Sol" efforts: low/medium/high/xhigh/max/ultra; default effort low
# P13 gpt-6-astra (model gpt-6-astra) "GPT-6-Astra" efforts: low/medium/high/xhigh/max/ultra; default effort low
# P13 gpt-6-sol (model gpt-6-sol) "GPT-6-Sol" efforts: low/medium/high/xhigh/max/ultra; default effort medium
# P13 gpt-6-luna (model gpt-6-luna) "GPT-6-Luna" efforts: low/medium/high/xhigh/max; default effort medium
# P13 gpt-5.6-luna (model gpt-5.6-luna) "GPT-5.6-Luna" efforts: low/medium/high/xhigh/max; default effort medium
P14a PASS thread/start asked gpt-6.2-sol at medium (config model_reasoning_effort): got gpt-6.2-sol at medium
P14b PASS turn/start set gpt-6.3-astra at low, then a turn with no override (completed); thread/resume reports gpt-6.3-astra at low
P14c PASS thread/resume with model gpt-6.2-sol: reports gpt-6.2-sol at xhigh
P16-codex PASS first message 124 KiB; the reply gave the codeword; turn completed
P17-codex PASS probe_ping was called; items: userMessage, mcpToolCall, agentMessage
P18-codex PASS file edited; no commit; git status: M greeting.txt
```

| Probe | Status | Notes |
|---|---|---|
| P13 | **Verified** | `model/list` returns 9 models, none hidden, each with its effort levels and default effort. `isDefault` marks one (`gpt-6.3-astra`). Ids equal their `model`. Effort levels differ by model (some add `ultra`). |
| P14 | **Verified, with one finding** | a: `thread/start` takes `model`, and `config.model_reasoning_effort` sets the effort. b: `turn/start`'s `model` and `effort` last for later turns and across a resume. c: `thread/resume` takes `model`, but the effort it then reports is `xhigh`, neither the earlier `low` nor the new model's default (`low`): a model change on resume doesn't keep the effort. |
| P15 | **Verified** | `supportedModels()` lists 14 models: aliases (`default`, `opus`, `fable`, `sonnet`, `haiku`) with `resolvedModel`, and full ids. One model (`claude-haiku-4-5-20251001`) has no effort levels. `setModel()` and `applyFlagSettings({ effortLevel })` take effect on the next turn of a running session; `model` and `effort` options take effect at launch. `modelUsage` also lists helper models (Haiku, the session's first model), so the turn's model is read from the init message, not `modelUsage`. |
| P16 | **Verified** | Both agents answer from a 64 KiB preface on a 124 KiB first message. The handoff cap stays at 64 KiB. |
| P17 | **Verified** | Both agents call the relay tool the preface names. Claude found it through `ToolSearch` first (its MCP tools are deferred). |
| P18 | **Verified** | With the draft Code prompt, both agents edit the file and make no commit. |

### What the results choose

From the M8b plan's Section 3. A failure here doesn't stop M8b; it picks the fallback.

| Probe fails | Fallback |
|---|---|
| P13 | Codex's picker shows only its current model, from `thread/start`'s response (A1). |
| P14a and P14b | Codex's model and effort can't change; its selects are disabled with a reason (A2). If only P14a's effort part fails, Codex's effort is set by `turn/start` only. If only P14c fails, a resumed thread gets its saved model through `turn/start` instead. |
| P15b | A change of Claude's model or effort ends the session and resumes the conversation with the new `model` and `effort` options (A3). |
| P15c | Claude starts on its default model and effort, and the saved choice is applied with `setModel()` and `applyFlagSettings()` once the session is up. |
| P16 | That agent's handoff cap drops to the largest preface that passed; the probe is rerun smaller (A4). |
| P17 | The preface still lists the left-out rows; `read_conversation` is kept, and the miss is recorded as a trap. |
| P18 | The Code prompt is rewritten and the probe rerun before task T12 (R3). |

### Mechanism

Chosen 2026-12-15 (M8b task T2). Every probe is Verified, so no fallback is used.

| Agent | Model list | Choose at launch | Change in a running session |
|---|---|---|---|
| Claude | `supportedModels()`: `value` is the id Lokkit saves and sends; `displayName` is the label; `supportedEffortLevels` the efforts (none when `supportsEffort` is false). | The SDK's `model` and `effort` options. | `setModel()` and `applyFlagSettings({ effortLevel })`, applied from the next turn. |
| Codex | `model/list {}`, skipping `hidden` models: `id` is the id, `displayName` the label, `supportedReasoningEfforts[].reasoningEffort` the efforts. | `model` on `thread/start` and `thread/resume`, effort through `config.model_reasoning_effort` on `thread/start`. | `model` and `effort` on `turn/start`. |

- **Codex sends the chosen model and effort on every `turn/start`** while the thread has a saved choice, not only on the turn after a change. A `thread/resume` that changes the model doesn't keep the effort (P14c), and this keeps the choice exact either way. Codex's Plan turn (`collaborationMode`) names the same model and effort.
- **The turn's model is read from what each agent reports:** Claude's init message (`model`), sent at the start of each turn; Codex's `thread/start` and `thread/resume` responses.
- **The handoff cap is 64 KiB** for both agents (P16), on a first message of up to about 128 KiB.
- **The draft Code prompt works for both agents** (P18). Task T12 moves it to `src/app/prompts/code.md`.

# M7 probes: the Agent SDK and Codex's app-server on this Mac

- **Purpose:** check live, before Lokkit is rebuilt on them, what the M7 plan assumes about Claude Code driven through the Agent SDK and Codex driven through its app-server: sign-in, turns, interrupt, history, questions, MCP servers, skills, developer instructions, and whether one sandbox rule keeps an agent out of Lokkit's app data folder. Each probe gets Verified or Failed from the output below, and the results choose the mechanism (table at the end).
- **Written:** 2026-12-14 (M7 task 2). Results are filled in by task 3.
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

Not run yet. Task 3 pastes the output here, marks each probe Verified or Failed, and fills in the mechanism.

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

| Agent | Mechanism | From |
|---|---|---|
| Claude | | |
| Codex | | |

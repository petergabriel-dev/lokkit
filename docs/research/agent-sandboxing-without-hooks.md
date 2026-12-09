# Enforcing read-only and write-scoped agents without hooks

> Copied from Brain `research/agent-sandboxing-without-hooks.md` on 2026-12-09; links adjusted for this repo.

How an app that drives Codex (through its app-server) and Claude Code (through the Claude Agent SDK) can keep planning read-only and confine building to one directory, using each agent's own sandbox and permission controls instead of installed hook scripts. Gathered for the [Lokkit "own T3 Code" interview](../interview-own-t3-code.md).

**Research date:** 2026-12-09.

## Codex app-server

**Source code read firsthand on 2026-12-09** via the GitHub API and code search of `openai/codex` `main`. The files are generated TypeScript schemas under `codex-rs/app-server-protocol/schema/typescript/`. **Verified.**

- **`SandboxPolicy`** (`v2/SandboxPolicy.ts`) is one of:
  - `{ type: "dangerFullAccess" }`;
  - `{ type: "readOnly", networkAccess }`;
  - `{ type: "externalSandbox", networkAccess }`;
  - `{ type: "workspaceWrite", writableRoots: AbsolutePathBuf[], networkAccess, excludeTmpdirEnvVar, excludeSlashTmp }`.
- **Thread settings** (`v2/ThreadStartParams.ts`): `thread/start` takes `cwd`, `approvalPolicy`, `approvalsReviewer`, `sandbox` (a `SandboxMode`), `config`, `baseInstructions` and `developerInstructions`, among others.
- **Per-turn overrides** (`v2/TurnStartParams.ts`): `turn/start` can override `cwd`, `approvalPolicy` and `sandboxPolicy`, each "for this turn and subsequent turns". The client can therefore change a thread's sandbox between turns without restarting it.
- **Approval requests go to the client** (`ServerRequest.ts`):
  - `item/commandExecution/requestApproval`;
  - `item/fileChange/requestApproval`;
  - `item/permissions/requestApproval`;
  - legacy `applyPatchApproval` and `execCommandApproval`.
- **Decisions the client can return:**
  - `CommandExecutionApprovalDecision`: `accept`, `acceptForSession`, policy amendments, `decline` or `cancel`.
  - `FileChangeApprovalDecision`: `accept`, `acceptForSession`, `decline` or `cancel`.

- **Sign-in** (`v2/LoginAccountParams.ts`): `account/login` accepts `apiKey`, `chatgpt` (browser login), `chatgptDeviceCode`, or `chatgptAuthTokens` supplied by the client. A ChatGPT plan login is therefore a supported path for app-server clients.
- **Skills:**
  - `skills/extraRoots/set` takes `{ extraRoots: AbsolutePathBuf[] }`, so a client can add its own skill directories without writing to `~/.codex` (`v2/SkillsExtraRootsSetParams.ts`; method name in `app-server-protocol/src/protocol/common.rs`).
  - `skills/list` scans per working directory.
  - Skill scopes are `user`, `repo`, `system` and `admin`.

**Docs** ([Sandboxing](https://learn.chatgpt.com/codex/sandboxing) and [Agent approvals & security](https://learn.chatgpt.com/codex/agent-approvals-security), read 2026-12-09 by a web-fetch agent; most details came from page summaries rather than verbatim text, so they are **not verified**):
- macOS uses Seatbelt through `sandbox-exec`; Linux uses `bwrap`, reportedly plus seccomp.
- Writable roots are set with `sandbox_workspace_write.writable_roots`.
- `.git`, `.agents`, `.codex` and `.aws` "stay read-only inside writable roots".
- Network is reported off by default.
- `approval_policy = "untrusted"` is no longer supported.
- The sandbox "applies to spawned commands, not just to built-in file operations". Whether `apply_patch` is covered by name wasn't stated.

**Not yet verified:**
- that `workspaceWrite` with a single worktree as its writable root blocks writes elsewhere, including through `apply_patch`;
- how resuming a thread interacts with a changed policy.

Both need a spike.

## Claude Agent SDK

**Sources:** Anthropic's docs, read 2026-12-09 by a docs-research agent; the report was summarised for this note. The pages:
- [Agent SDK permissions](https://code.claude.com/docs/en/agent-sdk/permissions.md);
- [permission modes](https://code.claude.com/docs/en/permission-modes.md);
- [user input / canUseTool](https://code.claude.com/docs/en/agent-sdk/user-input.md);
- [TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript.md);
- [sandboxing](https://code.claude.com/docs/en/sandboxing.md);
- [settings reference](https://code.claude.com/docs/en/settings-reference.md);
- [tools reference](https://code.claude.com/docs/en/tools-reference.md);
- [sessions](https://code.claude.com/docs/en/sessions.md).

These are doc-level facts, not tested.

- **Plan mode is not a hard read-only guarantee in the SDK.**
  - File-tool edits go to `canUseTool` even when an allow rule matches.
  - Non-read-only shell commands go to the auto-mode classifier (`useAutoModeDuringPlan` is on by default), otherwise to `canUseTool`.
  - `ExitPlanMode` "Presents a plan for approval and exits plan mode". Whether the SDK's `canUseTool` sees that call is **unverified**.
- **Precedence:** hooks → deny rules → ask rules → permission mode → allow rules → `canUseTool`.
  - `disallowedTools` always wins, even under `bypassPermissions`.
  - A bare name such as `Edit` removes the tool from Claude's context. A scoped entry such as `Bash(rm *)` denies matching calls in every mode.
- **`canUseTool`** is a function in the host app's options. It is called only for calls that fall through to a prompt, and returns `allow` (with `updatedInput`) or `deny` with a message the model sees.
  - The SDK also accepts in-process `PreToolUse` hook callbacks in its options. These are functions in the host app, not scripts installed in the user's settings.
- **Modes:**
  - `default`: no automatic approvals.
  - `acceptEdits`: auto-approves Edit, Write, NotebookEdit and file-system shell commands *inside the working directories*. Paths outside them aren't auto-approved.
  - `plan`.
  - `bypassPermissions`: deny rules and hooks still apply.
  - `dontAsk`: prompts become denials.
  - `auto`: a classifier reviews the call.
- **Native sandbox:**
  - It covers **Bash only** (plus PowerShell and Monitor). Read, Edit, Write, WebFetch and WebSearch follow permission rules instead.
  - It uses Seatbelt on macOS and bubblewrap on Linux and WSL2. It is off by default, and native Windows runs commands unsandboxed.
  - Settings keys: `sandbox.enabled`, `sandbox.filesystem.allowWrite` / `denyWrite`, `sandbox.network.allowedDomains` / `deniedDomains`.
  - The SDK `Options` type has a `sandbox` field ("Configure sandbox behavior programmatically"). Its shape and behaviour are **unverified**.
- **`settingSources`:**
  - When omitted, it defaults to user, project and local, "as the CLI does". So `~/.claude/settings.json`, including its permissions and hooks, applies.
  - `[]` excludes all sources.
  - Whether excluding sources also drops `CLAUDE.md` and skills is **not checked**.
- **`cwd` and `additionalDirectories`** set the scope for automatic approval. They are **not a jail**. Hard limits come only from the Bash sandbox, deny rules or callbacks.
- **Switching modes:** `setPermissionMode()` works only in streaming input mode and applies to later requests. Changing the sandbox mid-session isn't documented. Whether `resume` accepts new options is **unverified**.

## Correction to an earlier interpretation

**2026-12-09:** Prior art: T3 Code compatibility (Brain: research/cross-harness-agent-workflow-prior-art.md#lokkit-compared-with-t3-code) assumed the Agent SDK loads no user settings unless `settingSources` is passed. Per the TypeScript reference above, the default loads user, project and local settings. T3 Code's Claude sessions would therefore likely load user-level hooks after all. Not tested live.

## Helper CLIs inside the agents' sandboxes, and MCP tool timeouts (2026-12-09)

Gathered for [Interview — Lokkit engineering docs](../interview-engineering-docs.md).

### Codex: firsthand test

- **Setup:**
  - `codex-cli 0.172.0` on macOS (Apple silicon), run by the assistant on 2026-12-09.
  - `codex sandbox -P <profile> -C <dir> -- <command>` runs a command under Codex's Seatbelt policy without a model session.
  - **Profile names:** this version needs a named permission profile. `-c sandbox_mode=...` alone printed usage. The built-in profile names `:read-only`, `:workspace` and `:danger-full-access` appear in the binary, and the first two were used.
  - **The test CLI:** a small Node script in a folder outside the test repository. That folder was added to `PATH` in the parent shell.
- **Observed:**
  - **`:read-only`:** the command was found on the inherited `PATH` (`command -v` printed its path). It ran and read files in the repository, but a file write failed with `EPERM`.
  - **`:workspace`:** a write inside `-C <dir>` succeeded, and `touch .git/probe` was denied. This matches the `pi-extensions` trap above.
- **Limits:**
  - `codex sandbox` used the test shell's environment. A real Codex session filters the environment of the commands it runs through `shell_environment_policy`. The fetched docs didn't state its default `inherit` value or whether `PATH` is kept (see below).
  - Only macOS was tested.

### Claude Code: documentation only, not live-tested

Source: [Claude Code sandboxing](https://code.claude.com/docs/en/sandboxing), read 2026-12-09 through a fetch agent. The first part of the page was read verbatim, and the rest only as a model summary.
- **Reads:** "Most of the machine, including credential files such as `~/.ssh` and `~/.aws/credentials`."
- **Writes:** "The working directory, a per-user temp directory, and directories you've added."
  - Read-only Discuss and Plan sessions therefore need explicit write denial for the project. That's ADR-0003's concern.
- **Environment variables:** "Inherited from Claude Code, including any secrets in its environment."
- **Scope:** "the limits apply to Bash, PowerShell, and Monitor commands and the processes they start." File and web tools, **MCP servers** and hooks run outside the sandbox.
- **Not stated:** whether programs outside the working directory can be executed, and `PATH` specifically.

### MCP tool-call timeouts: reported, not verified verbatim

These defaults come from model summaries of truncated pages. Check them against the live pages before relying on them.
- **Claude Code** ([MCP docs](https://code.claude.com/docs/en/mcp)):
  - `MCP_TOOL_TIMEOUT` sets the tool-call timeout. The summary gives a default of "about 28 hours" when it's unset.
  - The summary also reports a per-server `timeout` field in milliseconds.
  - `MCP_TIMEOUT` sets the startup timeout.
- **Codex** ([config reference](https://developers.openai.com/codex/config-reference), which redirected to `learn.chatgpt.com/docs/config-file/config-reference`):
  - `tool_timeout_sec` has a reported default of 60 seconds per MCP server.
  - `startup_timeout_sec` has a reported default of 10 seconds.
  - `shell_environment_policy.inherit` takes `all | core | none`. Its default isn't stated in the content read.
  - `set` injects explicit values "after exclusions".

## Related evidence

- [Sign-in and skills when an app drives Claude Code or Codex](claude-and-codex-sign-in-and-skills-for-apps.md) covers the SDK `sandbox` option's fields (including `allowUnsandboxedCommands`), which `settingSources` load, and Anthropic's sign-in policy for apps.

- `pi-extensions` trap K1, "Seatbelt cannot nest": wrapping an agent that runs its own Seatbelt sandbox inside another Seatbelt profile fails. This argues for configuring each agent's own sandbox rather than adding an outer one. Codex's `externalSandbox` policy type exists for the case where the host supplies the sandbox.
- `pi-extensions` Codex trap: under `workspace-write`, `.git` is read-only, so commits from the agent fail without escalation.

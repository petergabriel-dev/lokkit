# Signing in and loading skills when an app drives Claude Code or Codex

> Copied from Brain `research/claude-and-codex-sign-in-and-skills-for-apps.md` on 2026-12-09; links adjusted for this repo.

What an app that drives Claude Code (through the Claude Agent SDK or a headless `claude` subprocess) and Codex (through its app-server) can use for sign-in, and how it can hand the agents its own skills. Gathered on 2026-12-09 for the [Lokkit "own T3 Code" interview](../interview-own-t3-code.md). Sandbox and permission controls are in [sandboxing without hooks](agent-sandboxing-without-hooks.md).

## Claude: sign-in and Anthropic's policy

**Source:** Anthropic's docs, read 2026-12-09 by a docs-research agent. The quotes are short excerpts from its report and haven't been re-checked against the pages.

- **Sign-in methods,** in order of precedence ([authentication](https://code.claude.com/docs/en/authentication.md)):
  1. a cloud provider (Bedrock, Vertex, Foundry);
  2. `ANTHROPIC_AUTH_TOKEN`;
  3. `ANTHROPIC_API_KEY`;
  4. `apiKeyHelper`;
  5. `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`);
  6. Anthropic profiles;
  7. the subscription login from `/login`, "the default for Claude Pro, Max, Ultra, Team, and Enterprise users".
- Those credentials "apply to the CLI and the surfaces that wrap it, including ... the Agent SDK". The page doesn't say in so many words that the SDK reuses a `/login` session. The agent inferred that it does, at the lowest precedence.
- **Policy** ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance.md)):
  - Products built on Claude: "Developers building products or services ... including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider."
  - Subscription login: "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users."
  - Usage limits: "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK."
  - What stays allowed: the restriction "does not prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription."
- **[Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview.md):** "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK."
- **What the policy does not say:**
  - Its rules are framed around developers offering a product to "their users". It never uses the words "personal" or "distributed".
  - Whether a person may use their own subscription with an SDK app they wrote only for themselves is **not stated**.
- **Headless `claude -p` from another app:**
  - The SDK overview describes running "the CLI as a subprocess" with `-p`.
  - The legal text doesn't name the CLI. The agent's reading is that the same rule applies; **not documented.**
  - `--bare` "never reads OAuth credentials or the system keychain" and needs an API key ([headless](https://code.claude.com/docs/en/headless.md)).
- **`CLAUDE_CONFIG_DIR`** moves `~/.claude`, and it also keys the macOS Keychain login to that directory. A separate config directory therefore needs its own login ([authentication](https://code.claude.com/docs/en/authentication.md)).

## Claude: skills and memory in the SDK

**Source:** [Claude Code features in the SDK](https://code.claude.com/docs/en/agent-sdk/claude-code-features.md), [SDK skills](https://code.claude.com/docs/en/agent-sdk/skills.md), [TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript.md), all via the same agent on 2026-12-09.

- **`settingSources: []`:**
  - **Not loaded:** user and project `CLAUDE.md`, rules, skills, settings and hooks.
  - **Still loaded:** managed policy, `~/.claude.json`, auto memory (unless disabled) and claude.ai connectors.
- **Skills come only from setting sources or plugins.** The SDK "doesn't provide a programmatic API for registering them". The `skills` option controls invocation, not loading.
  - To load skills from a specific path, the docs say to "use the plugins option". The plugin directory format is **unverified**.
  - Skills reached through `additionalDirectories` count as the "project" source.
- **A `CLAUDE.md` equivalent** can be supplied with `systemPrompt`.
- **The `sandbox` option** (`SandboxSettings`):
  - **Fields:** `enabled`, `failIfUnavailable` (default true), `autoAllowBashIfSandboxed`, `excludedCommands`, `allowUnsandboxedCommands` (default true), `network`, `filesystem`, `ignoreViolations` and a few nested-sandbox flags.
  - **`filesystem`:** `allowWrite`, `denyWrite` and `denyRead`, but no `allowRead`.
  - **`network`:** `allowedDomains`, `deniedDomains`, `strictAllowlist` and a few others. It does "not restrict the WebFetch tool."
  - **`allowUnsandboxedCommands`:** the default `true` lets the model ask to run a command outside the sandbox. Set it to `false` for enforcement.
- **`ExitPlanMode` and `canUseTool`:** whether the call is delivered to `canUseTool` is **not documented**. Probe it.

## Codex: sign-in and skills

**Source:** generated app-server schemas in `openai/codex` `main`, read firsthand on 2026-12-09 via the GitHub API. Recorded in [sandboxing without hooks](agent-sandboxing-without-hooks.md#codex-app-server).

- **Sign-in:** `account/login` accepts an API key, a ChatGPT browser login, a ChatGPT device code, or ChatGPT tokens supplied by the client. One login variant even carries an `appBrand` field, which suggests other apps are an intended use.
  - OpenAI's terms on third-party apps using a ChatGPT plan login were **not checked**.
- **Skills:** `skills/extraRoots/set` adds skill directories without writing to `~/.codex`.

## Launch flags of the unmodified CLIs

**Source:** read firsthand on 2026-12-09 from `claude --help` (Claude Code 2.1.340) and `codex --help` (codex-cli 0.172.0) on the user's machine. These are the flags as listed; their behaviour was not tested.

**Claude Code:**
- **Mode and tools:**
  - `--permission-mode` (choices: `acceptEdits`, `auto`, `bypassPermissions`, `manual`, `dontAsk`, `plan`);
  - `--tools` ("Built-in tools to make available");
  - `--disallowedTools` / `--allowedTools`.
- **Settings and the sandbox:**
  - `--settings <file-or-json>` loads extra settings. This is a possible way to pass the `sandbox` settings; not tested.
  - `--setting-sources` takes a comma-separated list of `user`, `project` and `local`. Leaving out `user` would skip user-level hooks.
- **Skills and system prompt:** `--plugin-dir <path>` loads a plugin from a directory or `.zip`. `--append-system-prompt` / `--system-prompt` add to or replace the system prompt.
- **MCP:** `--mcp-config` loads MCP servers. `--strict-mcp-config` loads only those.
- **Sessions:** `--session-id <uuid>`, `-r/--resume`, `-c/--continue`, `--fork-session` and `-n/--name`.
- **Worktrees and directories:** `-w/--worktree` creates a git worktree for the session. `--add-dir` grants more directories.
- **`--bare` never reads OAuth or the keychain** ("Anthropic auth is strictly ANTHROPIC_API_KEY or apiKeyHelper"), so a subscription login doesn't work with it.
- **`--permission-prompts`** ("host" or "none") applies only with `--print`, the headless mode.

**Codex:**
- `-s/--sandbox`;
- `-a/--ask-for-approval`;
- `-c/--config key=value`;
- `-p/--profile`;
- `-C/--cd`;
- `--add-dir`;
- `--dangerously-bypass-approvals-and-sandbox`.

## Notes

- **T3 Code** also drives Claude through the Agent SDK (prior art, Brain: research/cross-harness-agent-workflow-prior-art.md#agent-manager-apps). Anthropic's rule allows exceptions "previously approved", and T3 Code's status is not known. This is not evidence either way about the policy.
- **If an app's Claude sessions load user settings,** they also load any hooks installed there, including `pi-extensions`' hooks while it stays installed. Choosing `settingSources` controls this.

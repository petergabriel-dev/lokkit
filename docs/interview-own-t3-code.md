# Interview — Lokkit as "my own T3 Code"

> Copied from Brain `projects/lokkit/interview-own-t3-code.md` on 2026-12-09; links adjusted for this repo.

- **Status:** finalized 2026-12-09, with the user's approval ("approved")
- **Last update:** 2026-12-09
- **Objective:** Rework Lokkit into the user's own T3 Code-style desktop app: one that starts and drives Claude Code and Codex sessions, with discuss → plan → build and human-approved Build leases built in. Decide what changes from the [approved 2026-12-08 design](Overview.md#conclusions) before the conclusions and the [spec](software-spec.md) are revised.
- **Review entry:** Brain: REVIEW.md (LK-2026-12-09-01), resolved 2026-12-09 with the user's approval.

## What the user said

- **2026-12-09:** "I'm not trying to compete with T3 code, nor am I trying to replace them. I actually really like the features of t3 code."
- **2026-12-09:** "no you're not understanding me … by how t3 code sounds … with Lokkit, I want to be making my own t3 code."
- **2026-12-09, confirming the assistant's reading:** "that reading is right, but I'd like to /think through it before that."

The confirmed reading is: Lokkit is a desktop app where the user opens projects, starts and chats with Claude Code and Codex sessions, and sees their diffs and progress. Discuss → plan → build, Build approval and one writer per project are built in. "Not an agent harness" still holds, because, like T3 Code, Lokkit drives existing agents rather than being one. "Not competing" means it's the user's own take, not a bid for T3 Code's users.

## Evidence

**T3 Code repository** (GitHub API, read firsthand 2026-12-09; `gh api repos/pingdotgg/t3code` and its languages, releases, commits and contents endpoints):
- Created 2026-02-08. About 93.6k stars, 16k forks and 4,604 open issues. MIT licence, with trademarks excluded per `TRADEMARK.md`. The repository is about 1.5 GB.
- **Release pace:** v0.1.15 (stable) shipped on 2026-12-08, with several nightly prereleases the same day. There were at least 100 commits since 2026-11-09; the API page cap was reached.
- **A large monorepo.** Its main language is TypeScript (about 232 MB by GitHub's byte count), plus Kotlin, Swift, Rust and C for the native and mobile apps. It is built with Effect (`tsconfig.effect.json`).
  - **Apps:** `desktop`, `server`, `web`, `mobile`, `mobile-nitro`, `docs` and `marketing`.
  - **Packages:** `effect-codex-app-server`, `effect-acp`, and providers for Cursor, OpenCode, Pi, Kiro, Muse and fx. There are also source-control integrations (GitHub, GitLab, Bitbucket, Azure DevOps, Forgejo…), Jira and Linear, 1Password secrets, `ssh` and `tailscale`.
- Behaviour, permission modes and the Claude SDK fixtures are recorded in prior art: T3 Code (Brain: research/cross-harness-agent-workflow-prior-art.md#agent-manager-apps):
  - "Full access" is the default mode.
  - Isolation comes from a worktree per thread, with no one-writer rule found.
  - It runs a Node WebSocket server with remote and mobile access.

## Working decisions

- **2026-12-09: build new, borrowing selectively (option a).** In reply to question 1 the user said "Yes A".
  - Lokkit is written as its own codebase.
  - T3 Code's MIT-licensed code, for example its Codex app-server and Claude adapters, may be reused with attribution and its licence notice. T3 Code's name and marks may not be used (`TRADEMARK.md`).
  - **Rejected:**
    - **(b) forking T3 Code:** a 1.5 GB monorepo releasing several times a day, with mobile apps and many unneeded integrations, and a Full-access default and network server that pull against Lokkit.
    - **(c) building on top of it:** its maintainers report limited review capacity and require approved discussions for new features.
  - **Accepted cost:** reaching T3 Code-level polish takes longer, so the v1 feature scope matters.

- **2026-12-09: the v1 feature split is accepted.** In reply to question 2 the user said "I like this split."
  - **In v1:** projects; chat threads with Claude Code and Codex; mode switching inside threads; plan view and tracker; Build approval in the app; per-task diff, commit and tick; notifications; skills.
  - **Later:** terminals, checkpoints, push and PRs, git-host and issue-tracker integrations, remote and mobile, other agents, and mid-thread handoff between providers.
  - Worktrees are decided at branch 5.
- **2026-12-09: remove hooks.** The user said: "I want to remove hooks. I find that they slow down and limit discussing and planning."
  - The user asked how isolated sandboxes and separate worktrees would work instead.
  - This settles branch 6: there are no hooks, so agents run outside Lokkit aren't enforced.
  - It also reshapes branch 4.
  - **Evidence from `pi-extensions` traps behind the "limit":**
    - Codex's `classifyShell` "denies `$(...)`, backticks, loops, redirects, and unquoted globs" before a lease.
    - Claude's gated hook "asks on every other tool".
    - Each hook decision spawns a Node process for every tool call.

- **2026-12-09: one writer per worktree.** In reply to question 4 the user said "Yes, I agree with the one per worktree."
  - This replaces the approved 2026-12-08 rule of one writer per project, pending the LK-2026-12-09-01 revision.
  - Each approved Build gets its own worktree and branch, so several plans in one project can build in parallel. Conflicts surface at merge time, in Lokkit.
  - **Reason (assistant, accepted):** the one-writer-per-project rule existed because every agent shared one checkout. Separate worktrees remove that risk.
  - **Assumption, not explicitly confirmed:** a starting cap of 3 parallel Builds per project, to match how many reviews the user can realistically keep up with. The user's reply named only "one per worktree". The cap is a reversible default.

- **2026-12-09: Claude runs as the real, unmodified Claude Code, with no request for Anthropic's approval.** In reply to revised question 5 the user said: "yes, run the real, unmodified claude code. I don't want the anthropic approval thing."
  - Every Lokkit user, including the user, runs their own installed Claude Code in a terminal panel inside Lokkit and signs in with their own subscription.
  - Lokkit doesn't use the Agent SDK for Claude and doesn't offer a Claude login.
  - Anthropic's policy says its restriction "does not prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription" ([evidence](research/claude-and-codex-sign-in-and-skills-for-apps.md#claude-sign-in-and-anthropics-policy)).
  - **Constraint (assistant's reading of the policy, not legal advice):** Lokkit launches Claude Code interactively, and the person types into it. Lokkit doesn't drive Claude headlessly with `claude -p`, which the policy doesn't clearly cover.
  - **Rejected:**
    - **A/A′, the Agent SDK with an approval request to Anthropic:** the user declined the approval route.
    - **B, API key only:** per-use cost.
    - **C, keep Lokkit private:** it doesn't settle the user's own use.
  - **What changes:**
    - Claude threads are Claude Code's own terminal interface, not a Lokkit chat view.
    - Terminals move from "later" into v1, at least for Claude.
    - Moving from Plan to Build starts a new Claude session in the worktree with the saved plan, rather than switching mode mid-thread.
  - **Correction to the assistant's earlier claim** that option D loses "in-app controls": Lokkit can still set Claude's limits at launch with ordinary CLI flags. What's lost is Lokkit deciding each tool call itself, plus Lokkit's own chat view.
    - **Flags available:** `--permission-mode`, `--tools` / `--disallowedTools`, `--settings` (for the sandbox), `--setting-sources`, `--plugin-dir` (skills), `--mcp-config` and `--session-id`.
    - Read firsthand from `claude --help` 2.1.340; [evidence](research/claude-and-codex-sign-in-and-skills-for-apps.md#launch-flags-of-the-unmodified-clis).

- **2026-12-09: Codex also runs as its real terminal interface in a panel (option b).** In reply to question 6 the user said "yes, let's go with b".
  - Codex is launched with `--sandbox`, `--ask-for-approval`, `-c` and `--cd`, with no app-server in v1.
  - **Rejected for v1:** (a) chat through the app-server. It would mean two interaction styles, about twice the integration work, and OpenAI's terms on apps using a ChatGPT login weren't checked. It may come later.
  - **Consequence for the v1 feature split:**
    - "Chat threads with Claude Code and Codex" become **terminal panels running the real Claude Code and Codex**.
    - Built-in terminals move from "later" into v1.
    - v1 is closer to Conductor or Claude Squad (terminals plus worktrees) than to T3 Code's chat.
    - What Lokkit adds is unchanged: projects, plans and the tracker, Build approval, worktrees, per-task diff, commit and tick, notifications, and skills.
  - Option (a)'s remaining assumption is moot in v1: no Lokkit code sits in the tool-call path of either agent.

- **2026-12-09: Discuss and Plan run read-only in the main checkout (option a).** In reply to question 7 the user said "yes a".
  - Temporary folders stay writable, and the agent sees uncommitted work.
  - Commands that write into the project, such as test caches, builds and installs, fail in these modes.
  - **Rejected for v1:** (b) a scratch worktree per session. Each session would need a dependency install, and the worktree holds only committed code. It may come later if planning often needs to run tests.
  - **Still proposed, not confirmed:** an optional per-project setup command that Lokkit runs when it creates a Build worktree, for example installing dependencies or copying `.env`. The user's reply didn't address it.

- **2026-12-09: Build approval lasts until the plan's tasks are done or the user stops it, with no timer (option a).** In reply to question 8 the user said "a".
  - This replaces the approved 4-hour lease. There are no lease files, so the 2026-12-08 open question about lease integrity and signing no longer applies.
  - **Rejected:** (b) keeping a time limit. The worktree, the per-task review and the user-owned merge already contain the risk the timer limited.

## Proposed: enforcement through sandboxes and worktrees (assistant, 2026-12-09)

This answers the user's question about how isolated sandboxes and separate worktrees would work without hooks. It is not yet a decision. Evidence is in [sandboxing without hooks](research/agent-sandboxing-without-hooks.md).

- **Principle:** because Lokkit starts every agent itself, it sets each agent's sandbox and permissions at launch, or per turn. No scripts are installed in the user's Claude or Codex settings, and nothing runs per tool call. Each agent's own sandbox is used, with no outer wrapper, because Seatbelt can't nest (trap K1).
- **Discuss and Plan:**
  - The agent works in the project's checkout with the whole file system read-only.
  - Any read-only command runs, including pipes, `$(...)`, loops and scripts, because the operating system simply blocks writes. Nothing is allow-listed or asked about.
  - **Codex** (revised 2026-12-09): launched with `--sandbox read-only`. The approval policy is to be chosen: prompts from Codex appear in the terminal for the user.
  - **Claude** (revised 2026-12-09 for the unmodified CLI): launched with
    - `--permission-mode plan`;
    - `--tools` / `--disallowedTools` removing Edit, Write and NotebookEdit;
    - a `--settings` sandbox with no writable paths and `allowUnsandboxedCommands: false`. The settings key names are unverified for the CLI.
    - Anything that still asks for permission is answered by the user in the terminal.
- **Build:**
  - When the user approves, Lokkit creates a git worktree and branch for the plan, outside the main checkout.
  - The agent may write only there.
    - **Codex** (revised 2026-12-09 for the CLI): a new session in the worktree, launched with `--cd <worktree> --sandbox workspace-write`.
      - Writable roots via `-c`; key names to verify.
      - The earlier app-server route was `sandboxPolicy: workspaceWrite` with `writableRoots: [worktree]` through `turn/start`.
    - **Claude** (revised 2026-12-09): a new session started in the worktree. It is launched with
      - `--permission-mode acceptEdits`;
      - a `--settings` sandbox whose `allowWrite` is the worktree;
      - `--disallowedTools` deny rules on paths outside the worktree, as a backstop.
      - Edits outside the worktree aren't auto-approved, so they surface as prompts in the terminal.
- **Open technical items, for a spike, found 2026-12-09:**
  - **Codex skills without the app-server.** Adding skill directories (`skills/extraRoots/set`) appears to be an app-server request only. No CLI flag or config key for it was found in a code search.
    - **Fallback:** install Lokkit's skills into the user-level Codex skills location, as the approved `/harness` installer did.
    - Another option is a Lokkit-managed `CODEX_HOME`, which would likely need its own login. Unverified.
  - **Notifications without hooks.** Lokkit hosts the terminals, so it could pick up terminal bells and notification escape sequences, plus calls to its own MCP tools. Unverified.
  - **Per-task review loop.** The agent signals that a task is done through a Lokkit MCP tool. Lokkit shows the diff, then commits and ticks after the user accepts. Whether that MCP call can block until the review finishes depends on the CLIs' MCP timeouts; unverified.
- **Lokkit commits, not the agent.** For each task Lokkit shows the diff; after the user accepts, Lokkit runs `git commit` in the worktree and ticks the task.
  - This matches the v1 "per-task diff, commit, tick" feature.
  - It also avoids Codex's read-only `.git`.
- **End of the plan:** the user reviews the branch and merges it from Lokkit.
- **The lease becomes app state.** Approval switches the thread's sandbox, so there are no lease files and the lease-tampering issue disappears.
- **Limits and spikes:**
  - Claude's sandbox covers Bash only. File tools are held by the tool list and deny rules.
  - The SDK `sandbox` option's shape is unverified.
  - Claude's Build session is a fresh session in the worktree, handed the saved plan. Whether `--resume` works across directories, which would let it continue the planning conversation, is unverified and not needed.
  - Whether `writableRoots` confines Codex's `apply_patch` is unverified.
  - Agents in Discuss and Plan can still read anything the user can read.
  - Tests that write caches fail in Plan. A throwaway "scratch" worktree for Plan is an option.
- **Claude settings and the sandbox escape hatch:**
  - Lokkit should skip the user's Claude settings, so that `pi-extensions`' hooks, still installed until switchover, don't fire inside Lokkit's sessions.
  - Lokkit should also set the SDK sandbox's `allowUnsandboxedCommands: false`. Its default lets the model ask to run outside the sandbox.
  - See [sign-in and skills](research/claude-and-codex-sign-in-and-skills-for-apps.md).
- ~~**Assumption to confirm:**~~ "no hooks" means no installed hook scripts. Moot for Claude since 2026-12-09, because there is no SDK callback. Still relevant to Codex in chat, if kept: app-server approval requests answered in Lokkit.

## Design tree (2026-12-09)

1. ~~**Foundation**~~: build new and borrow selectively (decided 2026-12-09).
2. ~~**v1 feature scope**~~: accepted 2026-12-09; see working decisions.
3. ~~**Agent integration**~~: both agents run as their real, unmodified CLIs in Lokkit terminal panels, limits set by launch flags, and every user signs in themselves (decided 2026-12-09). Claude (Agent SDK or CLI) and Codex (app-server); the user's own subscriptions and sign-in; how skills reach the agents. Evidence: [sign-in and skills](research/claude-and-codex-sign-in-and-skills-for-apps.md).
4. ~~**Enforcement inside the app**~~: read-only main checkout for Discuss and Plan; Build in its own worktree; approval until the plan is done or stopped (decided 2026-12-09). Discuss and Plan read-only through the SDK and app-server controls; lease approval in the app; what replaces hooks. To verify: the Agent SDK's permission callback and modes, and Codex app-server approvals and sandbox.
5. ~~**Concurrency**~~: one writer per worktree (decided 2026-12-09).
6. ~~**Agents run outside Lokkit**~~: no hooks, so not enforced (2026-12-09). Was: for example Claude Code in a terminal: keep the hooks as a secondary layer, or drop them. Depends on 4.
7. **Architecture:** the Electron main process drives the agents with no listener (approved), or a local server with clients (needed for remote and mobile). Depends on 1 and 2.
   - **Provisional (assistant):** remote and mobile access are deferred, so v1 keeps the approved design of no network listener. To confirm at finalization.
8. ~~**Revising the approved design**~~ (approved 2026-12-09): the conclusions, spec, migration and switchover bar; validation.

## Proposed final understanding (assistant, 2026-12-09, awaiting the user's approval)

**Approved by the user on 2026-12-09 ("approved").** It was integrated into the [Lokkit overview conclusions](Overview.md#conclusions). REVIEW.md LK-2026-12-09-01 is resolved.

**What Lokkit is**
- The user's own T3 Code-style desktop app, built with Electron. It opens projects and runs the real Claude Code and Codex in terminal panels, with discuss → plan → build built around them.
- It is not an agent harness and doesn't modify the agents.
- It is built new and may borrow T3 Code's MIT-licensed code with credit, but not its name or marks.

**How agents run**
- Both CLIs run unmodified, and each user signs in to them with their own account.
- Lokkit never handles a login or drives an agent headlessly, and Anthropic's approval isn't sought.
- Limits are set at launch through each CLI's own flags and sandbox. There are no hooks.
- Lokkit's MCP server gives the agents the plan tools: save and read a plan, tick a task, request a Build.
- **Skills:**
  - Claude: through `--plugin-dir`.
  - Codex: through the user-level skills location unless the spike finds a better route.

**Workflow and enforcement**
- **Discuss and Plan:** read-only in the main checkout, with temp folders writable. Read-only commands run without allow-lists or prompts.
- **Build:**
  - When the user approves in Lokkit, Lokkit creates a new worktree and branch, and starts a fresh agent session there with the saved plan.
  - The agent can write only inside that worktree.
- **Per task:** the agent signals done, the user reviews the diff, then Lokkit commits and ticks the task.
- **Approval** lasts until the plan is done or the user stops it.
- **Parallel Builds:** one writer per worktree, so several Builds can run at once. The user merges from Lokkit, and conflicts appear at merge.

**v1 scope**
- **In:**
  - projects;
  - terminal panels for both agents;
  - the prompts, plan template, saved plans and task tracker;
  - Build approval and worktrees;
  - per-task diff, commit and tick;
  - notifications;
  - all 23 skills and the frontend design rules;
  - the MCP server.
- **Later:**
  - chat views, for example Codex through the app-server;
  - checkpoints, push and PRs, and git-host and issue-tracker integrations;
  - remote and mobile access;
  - other agents;
  - scratch worktrees for planning;
  - Review mode and the engineering-docs generator.
- **Removed from the 2026-12-08 v1:**
  - the Claude Code and Codex hooks;
  - lease files and signing;
  - the hook security corpus, replaced by sandbox tests;
  - most of the installer.

**Unchanged from 2026-12-08:**
- the discuss → plan → build core;
- Claude Code and Codex first;
- Electron, an npm package plus an unsigned app, and the name;
- skills and design rules;
- Pi dropped, a new repository;
- `pi-extensions` kept installed with fixes only until switchover, and Lokkit tested in a separate setup;
- the switchover order;
- archiving with the user's go-ahead.

**Revised switchover bar:**
1. **The sandbox test suite passes:**
   - Discuss and Plan agents can't write to the project.
   - Build agents can't write outside their worktree.
   - No agent can approve a Build or change Lokkit's state.
2. Three to five real tasks run end to end, at least one of them frontend.
3. A clean install works from the README alone.
4. The app's idle memory is recorded.

**Provisional assumptions:**
- a cap of 3 parallel Builds per project;
- an optional per-project setup command for new worktrees;
- no network listener, as approved, since remote access is deferred.

**Unverified, prototype before building on it:**
1. **Claude:**
   - sandbox settings through `--settings` in an interactive session;
   - removing the edit tools with `--tools`;
   - `allowUnsandboxedCommands: false`.
2. **Codex:** whether worktree-only writing also stops its patch tool.
3. **Codex skills** without the app-server.
4. **Notifications** from the terminals.
5. **An agent waiting on a Lokkit tool** while the user reviews, given MCP timeouts.
6. **Keeping `pi-extensions`' hooks out of Lokkit's sessions** while it stays installed:
   - Claude: skip user settings.
   - Codex: a separate `CODEX_HOME` with its own login, in line with the approved separate test setup.

**What approval would do:**
- Approve REVIEW.md LK-2026-12-09-01 as revised here.
- Update the Lokkit overview's conclusions and the 2026-12-08 note's pointer.
- Mark the spec sections that no longer hold. A full rewrite of the spec is a separate step on request.
- Close the review entry.

No implementation follows from approval.

## Next open decision

None. The interview is finalized. Possible follow-ups, each only on the user's request:
- rewrite the spec;
- plan the prototype for the unverified items;
- confirm or change the provisional assumptions.

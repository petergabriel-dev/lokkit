# Lokkit

- Project ID: `p-42b3594f-6e43-4c98-90e1-c031717468f4`
- Parent ID: `none`
- Aliases: pi-extensions successor; separating pi-extensions from Pi

## Purpose

**User statements (2026-12-08, the "Separating pi-extensions from Pi" interview in Claude Code):**

- "I want to remove [pi-extensions] as not an agent harness but like idk man it's hard to explain what I want to do with it. But, I want to separate it from Pi."
- "I want to keep the workflow of discuss->plan->build because that's pretty much the core of pi-extensions."
- "I want it to have it's own UI as well. Like a manager thing."

**Relationship to T3 Code (user, 2026-12-09):** "I'm not trying to compete with T3 code, nor am I trying to replace them. I actually really like the features of t3 code." Lokkit is not positioned against T3 Code.

**New direction (user, 2026-12-09), confirmed and approved:** "no you're not understanding me … by how t3 code sounds … with Lokkit, I want to be making my own t3 code."
- The user confirmed the reading that Lokkit is their own app in the spirit of T3 Code: "that reading is right".
- After [Interview — Lokkit as "my own T3 Code"](interview-own-t3-code.md), the user approved the revised design below ("approved", 2026-12-09).

**Engineering docs (user, 2026-12-09, while writing Lokkit's engineering docs in its new repository):** "Half-way through, I've realized that the core of pi-extensions includes the engineering docs."
- This sits beside the 2026-12-08 statement that discuss → plan → build is "pretty much the core of pi-extensions".
- It bore on the v1 scope approved earlier that day, which kept docs-tag validation but deferred the docs generator. The user then chose option (a), the docs loop, by replying "a" (2026-12-09). The record is Brain: REVIEW.md (LK-2026-12-09-02), and the change is in the [v1 scope](#v1-scope) below.

**Why the user wants it**, chosen from the motives offered on 2026-12-08:
- They work mostly in Claude Code and Codex, so keeping Pi running is friction.
- People without Pi should be able to use it.
- It should stand on its own as a product.

The source is the user's `pi-extensions` package: `~/Documents/Projects/pi-extensions`, npm `@lopezpetergabriel/pi-extensions@0.16.0`.

## Conclusions

**Engineering docs win:** engineering decisions and must-not-break rules live in [the decision records](engineering/decisions/README.md) and [the invariants](engineering/invariants.md). They win where they differ from this page or [the spec](software-spec.md).

**Conclusion (user-approved 2026-12-09):** in reply to the consolidated design, the user said "approved".
- **Where it was decided:** [Interview — Lokkit as "my own T3 Code"](interview-own-t3-code.md), which holds the reasoning, the rejected alternatives and the evidence links.
- **What it replaces:** the 2026-12-08 conclusions where they conflict. Those are kept below for history.
- **Implementation:** approval doesn't start any.

### What it is

- **Lokkit** is the user's own T3 Code-style desktop app, built with Electron. It opens projects and runs the real, unmodified Claude Code and Codex in terminal panels, with discuss → plan → build built around them. *M7 (user, 2026-12-14):* in Lokkit's own chat view instead, Claude Code through the Agent SDK and Codex through its app-server ([ADR-0021](engineering/decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)).
- It is not an agent harness and doesn't modify the agents. It has no dependency on Pi.
- It is built as a new codebase. It may borrow T3 Code's MIT-licensed code with credit, but not T3 Code's name or marks. It doesn't compete with or replace T3 Code.

### How agents run

- **Sign-in:** each user signs in to their own Claude Code and Codex.
  - Lokkit never handles a login and never drives an agent headlessly, for example with `claude -p`. *M7 (user, 2026-12-14):* "never drives an agent headlessly" is dropped. Lokkit drives the user's own unmodified `claude` through the Agent SDK and Codex through its app-server, and still never handles a login or a credential: Sign in… runs each CLI's own login command ([ADR-0021](engineering/decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)).
  - Anthropic's approval for subscription use in a third-party app is not sought; the user declined that route.
  - Anthropic's policy permits an end user signing in to the unmodified Claude Code binary. Evidence: [sign-in and skills](research/claude-and-codex-sign-in-and-skills-for-apps.md).
- **No hooks.** Lokkit sets each agent's limits at launch through the CLI's own flags and sandbox ([sandboxing without hooks](research/agent-sandboxing-without-hooks.md)). *M7 (user, 2026-12-14):* still no hooks, but the only limit now is Lokkit's data-folder rule: agents have full access, without prompts, except Lokkit's app data folder ([ADR-0022](engineering/decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)).
  - Nothing runs per tool call.
  - The user found that hooks "slow down and limit discussing and planning".
- **Plan tools:** Lokkit's MCP server gives agents the plan tools: save and read a plan, tick a task, request a Build.
  - *M3 (2026-12-10):* ten tools: check, save, list, read, clear and restore plans, compare two plans, run the docs check, and add and read notes ([ADR-0006](engineering/decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md)). An agent can't tick a task: it signals the task done, and Lokkit ticks after your review ([invariant 1](engineering/invariants.md)). That signal and requesting a Build come with M4.
  - *M4a (built and checked live, 2026-12-11):* five more tools: request a Build, read the Build's plan and tracker, signal a task done, signal follow-up changes done, and flag that the agent needs you. A done signal makes Lokkit commit and tick the task on the Build branch, with no wait for a review ([ADR-0016](engineering/decisions/ADR-0016-builds-run-straight-through-review-at-merge.md)).
  - *M7 (2026-12-14):* `scratch` is removed, sixteen in all.
  - *M4b (built and checked live, 2026-12-12):* two more, seventeen in all: `scratch`, which gives a Discuss or Plan session a scratch worktree to run commands that write in ([ADR-0017](engineering/decisions/ADR-0017-scratch-worktrees-for-discuss-and-plan.md)), and `propose_plan_change`, with which a Build asks its planner for a revised plan that you approve ([ADR-0018](engineering/decisions/ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)).
- **Finished and stuck work** (built 2026-12-29, live checks not run yet): when a plan is saved, or a Build finishes or needs you, Lokkit asks the conversation it belongs to, once, to say so in a line or two, with or without an order. A closed conversation hears when you open it. Each message is one turn on your plan with that agent. It approves and merges nothing, and Merge works while it is written ([ADR-0047](engineering/decisions/ADR-0047-lokkit-tells-a-conversation-when-its-work-finishes-or-gets-stuck.md)).
- **Builds that merge in a line** (built 2026-12-29, live checks not run yet): after "build this and merge it when it's done", finished Builds merge one after another. Before each merge Lokkit brings that Build up to date with the branch, so the check and the tests cover the combined code. If two Builds changed the same lines, the Build that isn't merged yet fixes the conflict, your conversation checks the fix, and it can send a wrong one back twice before the order stops. Review shows what was changed by hand. "Merge it" on a finished Build and the Merge button work as before ([ADR-0048](engineering/decisions/ADR-0048-builds-ordered-ahead-merge-one-at-a-time.md)).
- **Several features from one message** (built 2026-12-29, live checks not run yet): after "build these three and merge each one when it's ready", Lokkit starts a planner for each feature, at most three at a time, and each one is checked, built and merged through the same line. It also takes work that exists, as in "merge all of these". A card above the message box shows every feature. If one gets stuck, the card asks you about it and the others go on. Cancel order ends all of it, and what is merged stays ([ADR-0049](engineering/decisions/ADR-0049-one-order-can-cover-several-pieces-of-work.md)).
- **One large feature from one message** (built 2026-12-30, live checks not run yet): for something too large for one plan, your conversation shows how it would split the work. One click on Approve split starts it. The feature gets its own branch, the piece the others need comes first, and the rest run side by side. When every piece is in, Lokkit brings in the latest main, tests the whole, and merges it into main as one commit, which one revert takes out again. If you discard a piece, the card asks whether to finish without it. After Cancel order, "finish it" goes on from what is there ([ADR-0050](engineering/decisions/ADR-0050-a-large-feature-has-its-own-branch.md)).
- **An order waits for its branch** (built 2026-12-30, live checks not run yet): "build it" or "merge it when it's done" remembers the branch you gave it on. If you switch to another branch, or have files there that aren't committed when it's time to merge, the order waits, and its line says for what. It goes on by itself once you're back, and orders for the branch you're on go ahead meanwhile ([ADR-0052](engineering/decisions/ADR-0052-single-orders-wait-for-their-branch.md)).
- **Switch and create branches in Lokkit** (built 2026-12-30, live checks not run yet): pick a branch in the Git pane, or type a new name, and Lokkit switches your project folder. Your uncommitted files come along. If the other branch would overwrite some, Lokkit shows them first, and you can commit them with a message and switch. If open work goes into the branch you're leaving, it says what will wait. While a conversation edits, the switch waits. Agents hear of the new branch with your next message. An order that waits for its branch has a button that switches back ([ADR-0053](engineering/decisions/ADR-0053-lokkit-switches-the-project-folder-when-the-user-picks-a-branch.md)).
- **Skills:**
  - Claude loads them through `--plugin-dir`.
  - Codex loads them through the user-level skills location, unless the spike finds a better route.

### Workflow and enforcement

- **Discuss and Plan:** read-only in the main checkout, with temp folders writable. *M7 (user, 2026-12-14):* no longer; every mode has full access except Lokkit's app data folder, and the prompts own the rules of each mode ([ADR-0022](engineering/decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)).
  - Read-only commands run without allow-lists or prompts.
  - Commands that write into the project fail.
- **Discuss → Plan** (2026-12-10): the "mode switching inside threads" in the [interview](interview-own-t3-code.md)'s v1 list is delivered as Switch to Plan, a resume relaunch ([ADR-0012](engineering/decisions/ADR-0012-discuss-to-plan-by-resume-relaunch.md)).
  - Claude Code continues the same conversation with the Plan prompt.
  - Codex's resume keeps the first prompt, so Codex gets Discuss and Plan in one prompt, and moves to Plan when asked.
- **Threads** (2026-12-10, M3): every session is a thread in the project's list. A closed thread keeps its plans and notes and can be resumed in its mode. A project holds several plans, one draft per thread ([ADR-0015](engineering/decisions/ADR-0015-threads-notes-resume-and-relink.md)).
- **Build:**
  - When the user approves in Lokkit, Lokkit creates a worktree and branch, then starts a fresh agent session there with the saved plan.
  - The agent can write only inside that worktree.
- **Straight through** (changed by the user on 2026-12-10; [ADR-0016](engineering/decisions/ADR-0016-builds-run-straight-through-review-at-merge.md)): the agent works through the plan's tasks without stopping between them. It stops only for a blocker, a real question, or a plan that needs changing, and the Build then shows "Needs you".
- **Per task:** the agent signals it's done, and Lokkit commits the task on the Build branch and ticks it. Lokkit commits, not the agent. Until 2026-12-10 the design had the user review each task's diff before the commit.
- **Review at merge:** you review the Build branch task by task, then merge it or request changes with a short note. Nothing reaches the base branch before that.
- **Approval lasts** until the Build is merged or discarded. Stopping a Build, closing its thread or quitting only pauses it (2026-12-10). There is no timer and there are no lease files.
- **One writer per worktree,** so several Builds can run at once. The user merges from Lokkit, and conflicts appear at merge.

### v1 scope

- **In:**
  - projects;
  - terminal panels for both agents; *M7 (2026-12-14):* a chat view for both agents instead;
  - the prompts, plan template, saved plans and task tracker;
  - Build approval and worktrees;
  - a commit and tick per task, and a review of the Build branch at merge (changed on 2026-12-10 from a per-task diff review);
  - notifications;
  - the MCP server;
  - all 23 skills, with their third-party notices and their Pi sections rewritten;
  - the frontend design rules;
  - **the engineering docs** (added 2026-12-09 on the user's choice of option (a); Brain: REVIEW.md, LK-2026-12-09-02):
    - the `docs/engineering/` layout and ADR format are part of the core workflow;
    - Discuss and Plan read them, Plan schedules `[DOCS:*]` tasks, and Build writes them back;
    - Lokkit provides init, check, the ADR index, and the `AGENTS.md` and `CLAUDE.md` pointer blocks.
    - **Design (user-approved 2026-12-09):** this is delivered through the app and a docs-only `lokkit docs` CLI, in the same on-disk format as `pi-docs`. Details are in [ADR-0009](engineering/decisions/ADR-0009-engineering-docs-module-and-cli.md) and [ADR-0010](engineering/decisions/ADR-0010-pi-docs-compatible-format.md), from [Interview — Lokkit engineering docs](interview-engineering-docs.md).
- **Later:**
  - chat views, for example Codex through its app-server; *brought into v1 as M7 (user, 2026-12-14), for both agents*;
  - checkpoints;
  - PRs, and git-host and issue-tracker integrations (*pushing a branch came with the Git pane, 2026-12-30, [ADR-0054](engineering/decisions/ADR-0054-lokkit-commits-pushes-and-pulls-when-the-user-clicks-it.md)*);
  - remote and mobile access;
  - other agents;
  - scratch worktrees for planning (*2026-12-10: brought into v1 as M4b, [roadmap](roadmap.md) row 42; removed in M7, 2026-12-14, when agents got full access*);
  - Review mode;
  - the rest of the engineering-docs extension: patch suggestions, design-docs tooling beyond what the v1 design rules need, and the Open Design pull.
- **Removed from the 2026-12-08 v1:**
  - the Claude Code and Codex hooks;
  - leases as files and their signing;
  - the hook security corpus, replaced by sandbox tests;
  - most of the standalone installer.
- **Dropped,** as on 2026-12-08: Pi, personal memory, the separate discussion-notes store, and all Pi-only extensions.

### Unchanged from 2026-12-08

- the discuss → plan → build core;
- Claude Code and Codex first;
- Electron;
- an npm package plus an unsigned app;
- the name Lokkit;
- a new repository;
- `pi-extensions` kept installed, with fixes only, until the switchover, with Lokkit tested in a separate setup;
- the switchover order;
- archiving `pi-extensions` only with the user's go-ahead.

### Ready to switch when

- **The sandbox test suite passes** (changed by the user on 2026-12-14 with [ADR-0022](engineering/decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md)):
  - No agent can write Lokkit's data folder.
  - No agent can approve or merge a Build except on the user's order, or change Lokkit's state except through its MCP tools.
  - *Until 2026-12-14 the first line read:* "Discuss and Plan agents can't write to the project" and "Build agents can't write outside their worktree".
- Three to five real tasks have run end to end, at least one of them frontend.
- A clean install with no Pi works from the README alone.
- The app's idle memory has been recorded.

### Provisional assumptions

These can be changed at any time.

- a cap of 3 parallel Builds per project;
- an optional per-project setup command that runs when a Build worktree is created, for example installing dependencies or copying `.env`. *No longer provisional (user, 2026-12-10):* it's in M4a, set in Lokkit's UI and stored only in Lokkit's app data ([ADR-0004](engineering/decisions/ADR-0004-builds-run-in-their-own-worktree.md));
- no network listener, as approved on 2026-12-08, while remote access stays deferred.

## Earlier conclusions (approved 2026-12-08, partly superseded)

These were superseded on 2026-12-09 where they conflict with the conclusions above:
- launching and driving agents;
- the manager's role;
- hooks;
- 4-hour leases;
- one writer per project;
- the v1 scope;
- the switchover bar.

They are kept here as approved on 2026-12-08.

**Conclusion (user-approved 2026-12-08):** the user approved this design when the interview was finalized. The full record, with the reasoning, evidence and rejected alternatives, is in Separating pi-extensions from Pi (Brain: notes/pi-extensions-separation-from-pi.md#conclusions--lokkit). The approval doesn't start any implementation.

#### What it is

- **Lokkit** succeeds `pi-extensions` as a workflow layer that sits across coding agents, not an agent harness.
- **The core is discuss → plan → build, with enforcement.** Agents can't write until the user approves a Build lease, and only one writer is allowed per project.
- **That enforcement is what sets it apart.** Spec Kit offers a portable workflow without enforcement, and Conductor and Claude Squad manage agents without plan-gated writes (see prior art, Brain: research/cross-harness-agent-workflow-prior-art.md).
- It has no dependency on Pi.

#### Shape

- **State:** a folder in each project, plus a user-level list of projects for the manager. The agents run Lokkit's own MCP server.
- **Manager:** an Electron desktop app, the control tower.
  - It shows sessions across projects with their mode, plan and progress, plus read-only views of plans and reviews.
  - Leases are approved and revoked here, and notifications appear here.
  - It runs no local server. Approvals go through the app's IPC only.
  - Electron was chosen over Tauri on the user's call; the memory evidence is in Tauri vs Electron (Brain: research/desktop-app-shell-tauri-vs-electron.md).
- **Enforcement:** strict in Claude Code and Codex first. Cursor and OpenCode come later or in a softer mode. The docs state the limits: Codex fails open on hook timeouts and untrusted hooks, and the shell sandbox is Mac-only.
- **Distribution:** an npm package for the CLI parts, plus a downloadable app. The app stays unsigned until others use it.

#### v1 scope

- **In:**
  - the discuss/plan/build prompts and plan template;
  - the saved plan and task tracker;
  - leases and one writer per project;
  - the MCP server;
  - the Claude Code and Codex hooks;
  - the security corpus;
  - a standalone installer;
  - all 23 skills, with their third-party notices and their Pi sections rewritten;
  - the frontend design rules.
- **Later:** Review mode and the engineering-docs generator.
- **Dropped:** Pi, personal memory, the separate discussion-notes store, and all Pi-only extensions.

#### Relationship to `pi-extensions`

- **Before the switchover:** Lokkit gets its own new repository. `pi-extensions` stays installed and working in the user's setup, with fixes only, until Lokkit can take over. Lokkit is tested in a separate Claude Code and Codex setup.
- **Switchover order:** remove the `pi-extensions` harness integrations (Cursor first), install Lokkit, verify it, then remove the Pi package.
- **Ready to switch when:**
  - the security corpus passes, including the self-approval cases;
  - three to five real tasks have run end to end, at least one of them frontend;
  - a clean install with no Pi works from the README alone;
  - the manager's idle memory has been recorded.
- **After the switchover:** archive `pi-extensions`, with the user's go-ahead at the time.

## Open questions

Each item is scheduled in the [roadmap](roadmap.md).

**Accepted with the 2026-12-09 approval.** To be tested in a prototype before building on them; details are in the [interview record](interview-own-t3-code.md#proposed-final-understanding-assistant-2026-12-09-awaiting-the-users-approval).

- **Claude limits:** *answered by M0 (2026-12-09): yes to all three* ([roadmap](roadmap.md#deferred-to-verify) rows 1–3).
  - Do sandbox settings passed through `--settings` work in an interactive Claude Code session?
  - Does `--tools` remove the edit tools?
  - Does `allowUnsandboxedCommands: false` hold?
- **Codex writes:** does worktree-only writing also stop Codex's patch tool? *Yes (M0, row 4).*
- **Codex skills:** how can Codex load Lokkit's skills without its app-server?
- **Notifications:** can Lokkit pick them up from the terminals? *Answered in M6 (2026-12-12): no; they come from Lokkit's own Build state ([ADR-0019](engineering/decisions/ADR-0019-notifications-from-lokkits-own-build-state.md)).*
- **Per-task review:** can an agent wait on a Lokkit tool while the user reviews, given MCP timeouts? *Yes (M0, row 8).* Claude needs an extra setting, and a waiting agent still acts on new messages ([ADR-0005](engineering/decisions/ADR-0005-lokkit-commits-after-per-task-review.md#to-verify)). *No longer needed (2026-12-10):* the per-task review was replaced by a review at merge, so no call waits on you ([ADR-0016](engineering/decisions/ADR-0016-builds-run-straight-through-review-at-merge.md)).
- **`pi-extensions`' hooks:** can they be kept out of Lokkit's sessions while `pi-extensions` stays installed? *Yes (M0, row 5),* by turning hooks off at launch (`disableAllHooks`, `--disable hooks`). Neither route below was needed.
  - Claude: skip user settings.
  - Codex: a separate `CODEX_HOME` with its own login.

**Added in M3 (2026-12-10):**

- **Writing commands in Discuss and Plan:** should a scratch worktree let them run tests and builds that write? It would need your approval of invariant 2's wording and an ADR (roadmap row 42, M4). *2026-12-10:* you approved the wording; the scratch worktree and its ADR are M4b.
- **Your own MCP servers:** should Lokkit's sessions offer an opt-in allowlist of them (row 43, M5)?
- **Packaging the relay:** keep Electron's RunAsNode fuse on, or give the relay its own runtime (row 45, M6)?
- **Run 1's findings** F1–F10 ([live-session checklist](checklists/live-sessions.md), §9.2) were settled on 2026-12-10. F1, F3–F5 and F7–F9 are fixed and re-checked in §9.4 (F4 by unit tests only), and F6 is recorded in the traps. Two stay open: keeping keys typed during Switch to Plan (F2, roadmap row 47, M4b; *verified 2026-12-12*) and the terminal's light-mode colours (F10, row 44, M5).

**Added in M4a (2026-12-11):** the core Build loop is built and was checked live ([roadmap](roadmap.md), M4a Result; [live-session checklist](checklists/live-sessions.md), §10.1–§10.2). It is on the branch `m4a-core-build-loop`, not merged or pushed. Open from that check, all in the roadmap:

- **A Build's state is cut off in narrow layouts,** and the Plans pane says "Building" for a Build that is ready or paused (rows 51 and 54, M4b).
- **Codex in a Build** has no live evidence yet for a refused task id, "Needs you" or daemon clean-up, because its Build agent declined the probes (row 52, M4b).
- **Claude Code 2.1.345** is now the verified version by your decision; the Discuss and Plan limit steps haven't been re-run on it (row 55).
- **Two Builds that each add an ADR** conflict at merge, a limit you accepted for now (row 56; design in M4b).

*2026-12-11:* all four are in the M4b plan, `m4b-scratch-plan-change-docs-init`, with scratch worktrees ([ADR-0017](engineering/decisions/ADR-0017-scratch-worktrees-for-discuss-and-plan.md)), plan changes mid-Build ([ADR-0018](engineering/decisions/ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)), docs setup from the app and keys kept during a restart ([roadmap](roadmap.md), M4b). M4a's branch was moved into `main` on this Mac before the plan started; nothing is pushed.

**Added in M4b (2026-12-12):** scratch worktrees, plan changes mid-Build, docs setup from the app, keys kept during a restart, and the index-only merge are built and were checked live ([roadmap](roadmap.md), M4b Result; [live-session checklist](checklists/live-sessions.md), §11.1–§11.2). The four items above are settled, except a Build's state at the 900×600 minimum window (row 51). It is on the branch `m4b-scratch-plan-change-docs-init`, not merged or pushed. Open from that check:

- **Dismiss proposal leaves the Build waiting** (row 61). Fixed in code on 2026-12-12: Dismiss now restarts the Build's session with a message saying the proposal was dismissed. It still needs a live check.
- **Eight smaller findings** became roadmap rows 62–69, not yet scheduled.

**Accepted with the 2026-12-08 approval:**

- **Lease integrity:** *no longer applies (2026-12-09).* Builds no longer use lease files; approval is app state.
  - The original question: leases kept as files could be edited by an agent that already holds one. **Idea (assistant):** leases signed by the manager and checked by the hooks.
- **Test setup:** can Claude Code run from a separate config directory for testing? Codex supports `CODEX_HOME`. *Yes (M0, row 6):* `CLAUDE_CONFIG_DIR` gives a separate config directory, which needs its own login. Lokkit's launch doesn't need it.
- **Electron memory:** how much memory does the app use at idle? Not measured yet.
- **Name and signing:**
  - Is the name clear on GitHub, trademarks and a domain?
  - What does Apple signing actually cost? Reported as US$99 a year, unverified.
- **Evidence for public claims:** does the workflow improve agent results?
  - There's no evidence yet; the `pi-extensions` bench pilot is unrun.
  - Public claims wait for evidence.

## Related

- Lokkit compared with T3 Code (Brain: research/cross-harness-agent-workflow-prior-art.md#lokkit-compared-with-t3-code): assistant comparison from 2026-12-09, written before the revised design. T3 Code is a widely used open-source GUI that runs agents, with permission modes and worktree parallelism. It does not show plan-gated, human-approved writes.
- [Interview — Lokkit as "my own T3 Code"](interview-own-t3-code.md): the 2026-12-09 interview behind the current conclusions, finalized with the user's approval.
- [Interview — Lokkit engineering docs](interview-engineering-docs.md): the 2026-12-09 interview behind the engineering-docs design, finalized with the user's approval. The design is recorded in [ADR-0009](engineering/decisions/ADR-0009-engineering-docs-module-and-cli.md) and [ADR-0010](engineering/decisions/ADR-0010-pi-docs-compatible-format.md).
- [Software specification (v1)](software-spec.md): draft written 2026-12-08 from the earlier approved design and the `pi-extensions` 0.16.0 code. Many sections were superseded on 2026-12-09; the spec's banner lists them. It labels each item Decided, Inherited, Proposed or Open, and its Proposed items still need the user's review.
- Separating pi-extensions from Pi (Brain: notes/pi-extensions-separation-from-pi.md): the interview record and approved conclusions.
- Prior art for cross-harness workflows (Brain: research/cross-harness-agent-workflow-prior-art.md) and Tauri vs Electron (Brain: research/desktop-app-shell-tauri-vs-electron.md): the evidence gathered during the 2026-12-08 interview.
- [Sandboxing without hooks](research/agent-sandboxing-without-hooks.md) and [sign-in and skills](research/claude-and-codex-sign-in-and-skills-for-apps.md): the evidence gathered during the 2026-12-09 interview.
- Agent Skills portability (Brain: research/agent-skills-portability.md): the shared skill format, relevant to shipping the 23 skills to Claude Code and Codex.
- [Roadmap](roadmap.md): milestones M0–M6 and the Deferred to verify table, from the 2026-12-09 roadmap discussion.

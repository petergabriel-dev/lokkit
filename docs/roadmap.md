# Lokkit roadmap

- **Status:** written 2026-12-09 from the roadmap discussion and plan. The user answered each milestone choice that day.
- **Basis:** the [Overview](Overview.md#conclusions), the [invariants](engineering/invariants.md) and the [decision records](engineering/decisions/README.md). They win where they differ from this page.
- Writing this roadmap doesn't start any implementation.

## Rules

Decided by the user on 2026-12-09 unless marked otherwise.

- **Every milestone ends usable:** it ends in a state the user can run and test.
- **macOS only** (Apple silicon) through the switchover. Linux and Windows are [Later](#later-not-scheduled).
- **Sandbox tests grow per milestone.** Each milestone adds tests for the invariants it brings in, and M6 runs the full suite as the switchover gate.
- **No headless agent runs in tests** ([invariant 6](engineering/invariants.md)). A check with no model-free route, such as `codex sandbox -P`, goes into a scripted manual checklist instead.
- **Dogfooding from M4:**
  - M5 and M6 are planned and built inside Lokkit, in a separate test setup.
  - *The test setup, defined 2026-12-12:* Lokkit runs from a separate pinned copy of this repository (`~/Documents/Projects/lokkit-app`), at the commit of `main` it was last moved to, and opens this repository as its project. A Build's merge never changes the running app; the copy is moved forward on purpose. The agents use your normal logins, with no `CLAUDE_CONFIG_DIR` or `CODEX_HOME`: Lokkit installs nothing into their settings ([ADR-0003][adr3]). Revisit only if row 18 needs a Lokkit-managed `CODEX_HOME`. How to run it: [dev-workflow](engineering/dev-workflow.md).
  - Those Builds count toward the 3–5 real tasks the switchover needs, and M5 supplies the frontend one.
  - M0–M4 are built with `pi-extensions`, which stays the fallback.
- **M0 gates M2:** M2 starts only after M0's findings are recorded in [ADR-0003][adr3], or in a superseding ADR if a check fails.
- **Run from source until M6:** M1–M5 run from source. Packaging, meaning the unsigned macOS app and the npm install path, lands in M6.
- **Nothing unverified is dropped:** every unverified item left out of a milestone is listed in [Deferred to verify](#deferred-to-verify) with its milestone, and each ADR's To verify section points here.
- **Keeping this page current** (assistant default, 2026-12-09): each milestone's plan ends with a docs task that updates its own rows below and the matching ADR pointers.

## Milestones

### M0 — Launch-limits spike

- **Goal:** find out whether the launch flags in [ADR-0003][adr3] hold before any app code depends on them.
- **In scope:**
  - a dev-only launcher script, not shipped, that starts `claude` and `codex` in Discuss, Plan and Build with the ADR-0003 flags;
  - one stub stdio MCP server;
  - a stub docs CLI.
- **You test it by:**
  - running each mode in your own terminal and telling the agent to write into the project, which fails;
  - checking that Build writes only inside its worktree;
  - calling the stub plan tool, which blocks while you "review".
- **Settles:** rows 1–11.
- **Invariants covered:** 2 and 3.
- **Done when:** every M0 row is Verified, or Failed with a superseding ADR.
- **Result (2026-12-09):**
  - Rows 1–11 are Verified, some through fallback flags. [ADR-0003][adr3] records the flags, and the [M0 checklist][m0] holds the evidence.
  - Invariant 3 gained the temp-folder exception.
  - The open items M0 found are rows 25–31.

### M1 — `lokkit docs` CLI

- **Goal:** ship the docs-only CLI and the docs module the app will share ([ADR-0009][adr9], [ADR-0010][adr10]).
- **In scope:** the CLI and the docs module, run from source through the package's `bin` entry, with `init` (and `--dry-run`), `check` (always read-only, exiting non-zero on errors) and `update`. The npm package ships in M6 (user, 2026-12-09).
- **You test it by:**
  - running it on this repository and on `pi-extensions`;
  - checking that `update` leaves `git diff` empty and `check` passes;
  - checking that `check` exits non-zero on a repository with errors.
- **Settles:** rows 12–13.
- **Invariants covered:** none new.
- **Result (2026-12-09):**
  - Rows 12–13 are Verified. [ADR-0009][adr9] records the CLI's final shape, and [ADR-0010][adr10] the evidence.
  - Code: `src/docs/format.ts`, `src/docs/docs.ts` and `src/cli/lokkit.ts`, with 64 tests (`npm test`).
  - The golden fixtures come from `pi-extensions` 5a5789d. `scripts/pi-docs-goldens.ts` printed:

    ```text
    PASS Lokkit check on the pi-docs-written pi-extensions: 0 errors, 11 warnings
    PASS pi-docs check on pi-extensions after Lokkit's update: status managed, staleIndex false, unhealthy spokes []
    PASS Lokkit check on the pi-docs-written lokkit: 0 errors, 0 warnings
    PASS pi-docs check on lokkit after Lokkit's update: status managed, staleIndex false, unhealthy spokes []
    PASS pi-docs check on a fresh Lokkit init: status managed, staleIndex false, unhealthy spokes []
    ```

  - Acceptance, run with Node 25.8.2:
    - On this repository, `lokkit docs update` reported all three generated files unchanged. `check` printed `0 errors, 0 warnings` and exited 0, and `git diff` was empty.
    - On `pi-extensions`, `update` reported all three unchanged, in 0.094 s. `check` printed `0 errors, 11 warnings` (missing `readWhen`) and exited 0, and `git diff` was empty.
    - On a copy of this repository with one ADR's status set to `Accepted`, `check` printed the invalid-status and stale-index errors, `2 errors, 0 warnings`, and exited 1.
  - `npm link` runs the `.ts` bin directly ([dev-workflow](engineering/dev-workflow.md)).
  - Still open: which milestone carries the app's init flow (offer, preview, confirm and commit), likely M2.
  - **Resolved** (user, 2026-12-09, in the M2 discussion): M4. The app writes nothing to the project in M2.

### M2 — Discuss in Lokkit

- **Goal:** discuss inside Lokkit's own app, with the limits enforced.
- **In scope:**
  - the Electron app, run from source;
  - opening a project;
  - terminal panels running `claude` and `codex` in Discuss and Plan with M0's verified flags;
  - the ported prompts, without skill references.
  - Plan mode prints the plan, because there's no save tool yet.
  - a warning when an installed CLI version differs from the last verified one ([ADR-0003][adr3]).
  - the M0 follow-ups, rows 25–30.
- **You test it by:** holding a real discussion in the app and checking that the agent can't write to the project.
- **Settles:** rows 14 and 25–30.
- **Invariants covered:** 2, 6, 8 and 10.
- **Starts:** after M0's findings are recorded (see [Rules](#rules)).
- **Result (2026-12-10):**
  - Row 14 is Decided ([ADR-0011][adr11]). Rows 25, 27 and 28 are Verified, rows 29 and 30 Recorded, and row 26 Failed, superseded in part by [ADR-0013][adr13].
  - The resume rows: Claude's (32) is Verified. Codex's (33) Failed, and its fallback, one combined prompt and no Codex Switch to Plan, passed ([ADR-0012][adr12]).
  - Code: `src/app/` (main process, preload, renderer and prompts), with 93 tests in `npm test`.
  - Evidence: the [live-session checklist][live], run by the user on 2026-12-10 with Claude Code 2.1.341 and Codex 0.175.0. `EXPECTED_VERSIONS` now holds those versions.
  - Fixed during the run: F6 from a focused terminal (AP5), a keyboard path to close a session, now ⌘W (AP7), and the Plan prompt's wording after a switch (R1).
  - Checked: no listener with sessions running (AP6), and no process left after quitting (AP10, AP11). Not measured: the 50 ms keystroke-echo target in the M2 plan.
  - New open rows: 34 (Codex's Command Center) and 35 (spawned agents in a Build worktree).
- **Review fixes (2026-12-10),** before the branch merges:
  - All 14 findings of the code review (F1–F14) are fixed, with 106 tests in `npm test`.
  - Three gaps in the limits are closed by refusing the launch ([ADR-0003][adr3]): Codex allow rules (F1), Claude's user and managed `excludedCommands` (F2), and glob characters in a project path (F8).
  - Switch to Plan is refused before the first message, and Discuss keeps running ([ADR-0012][adr12]). Closing a session also ends its processes that left the CLI's process group.
  - The fixes were re-checked live: Terminal probes (§4.7 of the [live-session checklist][live]) and Lokkit itself (§4.8). Every step passes. RF3 and RF7 passed after fixes made during the check: Lokkit's messages moved to the header, and sessions got the `LOKKIT_SESSION` tag.
  - New open rows: 36–39.

### M3 — Plan in Lokkit

- **Goal:** save plans and see them in the app.
- **In scope:**
  - Lokkit's MCP server, over stdio, with plan tools only;
  - saving and reading a plan;
  - the plan and tracker view.
- **You test it by:**
  - planning a real feature and seeing the saved plan and its tasks in the app;
  - saving identical text again, which changes nothing.
- **Settles:** rows 15–16 and 34.
- **Invariants covered:** 1, 7 and 9.
- **Result (2026-12-10):**
  - Rows 15 and 16 are Decided ([ADR-0014][adr14]); row 34 is Verified (M11). New rows 40 and 41 are Verified, and rows 42–47 are open in later milestones; row 47 came from the findings.
  - Built beyond the first scope, as the M3 plan decided: several plans per project with one draft per thread, threads that save and resume, notes, three columns (threads, terminal, plans and notes) in place of M2's tabs, and re-link for a moved project ([ADR-0006][adr6], [ADR-0015][adr15]). Invariant 1 now names clearing, restoring and notes (user, 2026-12-10).
  - The task tracker, with ticks, waits for M4: the pane shows each plan's tasks count and text.
  - Code: `src/mcp/` (the relay), and `channel.ts`, `store.ts`, `tools.ts`, `plans.ts`, `ThreadList.tsx` and `PlansPane.tsx` in `src/app/`, with 172 tests in `npm test` after the findings follow-up.
  - Evidence: the [live-session checklist][live], run 1 of §9.1 and §9.2 on 2026-12-10, with Claude Code 2.1.341 and Codex 0.175.0. In §9.1 you started every session and ran M1–M7, and Claude ran M8–M15 at your request. In §9.2 Claude ran every step through computer use, at your request. Every step passed or has a recorded verdict. Inconclusive: Codex never issued the store-write probe (M7, L2); its sandbox alone denies it.
  - Saving identical text again changed nothing (P3).
  - Findings F1–F10 (§9.2), none of which failed a step, were settled on 2026-12-10. F1, F3, F5, F7, F8 and F9 are fixed and re-checked live (§9.4, run 1), and F4 is fixed and unit-tested only. F6 is recorded in [traps](engineering/traps.md). F2 moved to row 47 (M4) and F10 to row 44 (M5).

### M4 — Build loop

Split into M4a and M4b by the user on 2026-12-10, in the M4 discussion. The same discussion replaced the per-task review ([ADR-0005][adr5]) with a Build that runs straight through and a review at merge ([ADR-0016][adr16]).

#### M4a — Core Build loop

- **Goal:** build an approved plan end to end without stopping between tasks, then review the branch and merge it ([ADR-0004][adr4], [ADR-0016][adr16]).
- **In scope:**
  - the agent requests a Build → you approve in the UI → worktree and branch → the per-project setup command → a fresh agent session with the saved plan, started with a fixed first message;
  - the agent works straight through: at each task-done signal Lokkit rebuilds the docs, commits the task on the Build branch and ticks it. The agent stops only for a blocker, a real question or a needed plan change, and the Build then shows "Needs you";
  - Stop Build, closing the thread and quitting pause a Build; Resume continues it; Discard removes it;
  - the review at merge, task by task, with docs check warnings → Request changes, or merge from Lokkit (fast-forward, else a merge commit; conflicts refuse) → docs rebuilt after the merge;
  - several Builds at once, each in its own worktree. The cap of 3 stays in M6 (row 22).
- **You test it by:** running two live checks from the [live-session checklist][live]: a probe of the Build launch in Terminal before the loop is built, then building a real small plan end to end in Lokkit with each CLI and merging it. Until M6 adds notifications, a stopped Build shows only in Lokkit's window.
- **Settles:** rows 17, 23, 31, 35, 39 and 48–50. Row 46 is dropped.
- **Invariants covered:** 1, 3, 4, 5 and 10.
- **Plan:** `m4a-core-build-loop`, saved 2026-12-10.
- **Result (2026-12-11):**
  - Rows 23, 35 and 48 are Verified. Row 17 is Verified in part, with the moved-branch case unit-tested only. Rows 31, 39 and 49 are Verified for Claude Code and open in part for Codex, whose Build agent declined the probes (row 52). Row 50 is Verified, with Codex's writes to Claude's settings files closed by a rule you decided on 2026-12-10: Lokkit never commits agent settings files (BF2). Row 46 was dropped.
  - New rows 51–56 are open in M4b, except row 53, which is Recorded. They come from the live check's findings EF1–EF5 and from the ADR-index limit you accepted on 2026-12-11.
  - Built as planned: `request_build` and the four Build tools, Approve with a native confirmation, the worktree and branch, the setup command, Build sessions that start by themselves, a commit and a tick per task, "Needs you", pause and resume, the review, Request changes, merge (fast-forward or merge commit, conflicts refused), discard, and the docs rebuilt at each commit and after a merge.
  - Not built: resolving a generated-docs conflict by rebuilding, and the duplicate-ADR warning (row 56).
  - Code: `git.ts`, `builds.ts` and `actions.ts` in `src/app/main/`, `BuildReview.tsx` and `SetupCommandDialog.tsx` in `src/app/renderer/`, `src/app/prompts/build.md`, and changes to `policy.ts`, `sessions.ts`, `store.ts`, `tools.ts`, `main.ts` and the renderer, with 253 tests in `npm test`.
  - Evidence: the [live-session checklist][live]. §10.1 (2026-12-10) probed Lokkit's exact Build launch from Terminal with Claude Code 2.1.341 and Codex 0.175.0. §10.2 (2026-12-11) ran three Builds in the app with Claude Code 2.1.345 and Codex 0.175.0; Claude ran every step through computer use, at your request. 24 of its 26 steps pass; A5 is inconclusive for Codex, and A6, L1 and L2 pass for Claude Code only.
  - `EXPECTED_VERSIONS` now names Claude Code 2.1.345, by your decision of 2026-12-11 (row 55).
  - Nothing is merged or pushed yet: the work is on the branch `m4a-core-build-loop`.

#### M4b — Scratch worktrees, plan changes and docs init

- **Goal:** let Discuss and Plan run commands that write, change a plan in the middle of a Build, and set up the engineering docs from the app.
- **Scope** (you decided on 2026-12-11 to do all nine items in one plan; the assistant had recommended three):
  1. a scratch worktree for each Discuss and Plan session, made when the agent first asks, prepared where no agent can write, removed when the session ends, and never committed or merged (row 42; [ADR-0017][adr17]). Invariant 2's new wording, approved on 2026-12-10, took effect with that ADR;
  2. the plan-change flow: a Build agent proposes a change with its reason; Lokkit reopens the planner by itself; the planner saves a whole revised plan whose finished tasks carry over unchanged; you approve once, and the Build continues ([ADR-0018][adr18]; [invariant 9](engineering/invariants.md) stays);
  3. docs setup from the app: an offer and a menu item, one native confirmation that lists the files, and a commit of only those files (moved here from M1's open line on 2026-12-09; [ADR-0009][adr9]);
  4. keeping the keys typed while a session restarts, Switch to Plan included (row 47);
  5. re-running §8's Discuss and Plan limit steps on Claude Code 2.1.345 (row 55);
  6. a merge whose only conflict is the decisions index, resolved by rebuilding it, with a warning for duplicate ADR numbers (row 56);
  7. a Build's state that isn't cut off at narrow widths (row 51);
  8. the Plans pane's real Build state in place of "Building" (row 54);
  9. live evidence for Codex in a Build (row 52).
- **You test it by:** two live checks from the [live-session checklist][live]: a probe of the new Discuss and Plan launches before the scratch code is built (rows 57–60), then running tests in a Plan session, changing a plan mid-Build with each CLI as Build and planner, setting up docs in a project without them, and merging two Builds that each add an ADR.
- **Settles:** rows 42, 47, 51, 52, 54, 55, 56 and 57–60.
- **Invariants covered:** 1, 2, 4 and 9. You approved new wording for invariants 1 and 4 on 2026-12-11.
- **Plan:** `m4b-scratch-plan-change-docs-init`, saved 2026-12-11. Before it, `main` was moved forward to M4a on this Mac, not pushed.
- **Result (2026-12-12):**
  - Rows 42, 52, 54, 55, 56 and 57–60 are Verified. Row 47 is Verified for Switch to Plan. Row 51 is Verified at 1200 px and wider and open at 900×600 (MF11).
  - Built as planned: scratch worktrees and the `scratch` tool, prepared in staging and moved by Lokkit's own rename; the plan change with `propose_plan_change`, the planner reached with no click, the carry-over check and one approval; docs setup from the Plans pane and the File menu; keys held during a restart; the index-only merge and the duplicate-ADR warning; the Build state at narrow widths and in the Plans pane.
  - Failed live: Dismiss proposal leaves the Build waiting (MF6, row 61). You decided on 2026-12-12 to fix it in M4b after the plan's last task; it is fixed in code and waits for PC6 to be run again, which you moved to M5's live check on 2026-12-12 (row 61).
  - New rows 61–69 come from the live check's findings; you decided on 2026-12-12 that each becomes a row.
  - Code: `scratch.ts` in `src/app/main/`, and changes to `actions.ts`, `builds.ts`, `git.ts`, `main.ts`, `plans.ts`, `policy.ts`, `sessions.ts`, `store.ts`, `tools.ts`, the preload, the three prompts, the renderer, `src/docs/docs.ts` and `src/mcp/tools.ts`, with 316 tests in `npm test`.
  - Evidence: the [live-session checklist][live]. §11.1 (2026-12-11) probed the scratch and planner launches from Terminal with Claude Code 2.1.345 and Codex 0.175.0. §11.2 (2026-12-11 and 2026-12-12) ran M4b in the app with the same versions; Claude ran every step through computer use, at your request.
  - `EXPECTED_VERSIONS` is unchanged: Claude Code 2.1.345 and Codex 0.175.0.
  - Nothing is merged or pushed: the work is on the branch `m4b-scratch-plan-change-docs-init`. You decided on 2026-12-12 to fast-forward `main` to it as the first step of M5, with no separate closeout.

### M5 — Skills and frontend design rules

- **Goal:** run frontend work with the rules carried over from `pi-extensions` ([ADR-0007][adr7]).
- **In scope:**
  - all 23 skills, with their Pi sections rewritten and `THIRD_PARTY_NOTICES.md`;
  - the mode prompts gain their skill references;
  - Plan freezes a Frontend Component Spec for each component task;
  - Build verifies with `playwright-cli`, which the user installs. Until the Build limits change, a Build can't start a browser, so frontend tasks tick `unverified` and are checked at your review (your decision of 2026-12-12, after §12.1b);
  - M4b's open findings, assigned on 2026-12-12: row 61's live re-run (PC6), rows 62, 63, 64, 66, 67, 68 and 69, and row 51's remainder at 900×600 (MF11).
- **Two Lokkit plans** (you decided on 2026-12-12), because Lokkit's Plan gets the frontend rules only from the first:
  - **Plan A:** the skills and how each CLI loads them (rows 18 and 19), the frontend rules and skill references in the prompts and plan template, row 43, and rows 62, 63, 67, 68 and 69. The pinned copy is then moved to it. Saved, built and merged on 2026-12-12 (§12.2, §12.3). The two frontend tasks ticked `unverified` and passed the driver's check in the moved copy (§12.4).
  - **Plan B:** the redesign (row 44), planned with plan A's rules, taking in rows 64 and 66 and MF11. Saved, built and merged on 2026-12-12 (§12.5, §12.6), in the Signal direction, your pick.
- **How it's run** (you decided on 2026-12-12): Claude Code discusses, plans and builds both plans in Lokkit, and Claude drives Lokkit through computer use, as in M4b's live check. It goes through each save, approval and merge on its own, against the merge gate in §12 of the [live-session checklist][live], and stops for you only at the redesign's visual direction and at blockers. You review at the end. Nothing is pushed.
- **You test it by:** running one frontend plan end to end in Lokkit, then M5's live check (§12), PC6 included.
- **Settles:** rows 18–19, 43–44 and 61–64 and 66–69, and row 51's remainder (MF11).
- **Invariants covered:** none new. Plan A adds the exception you approved on 2026-12-12 to invariants 2 and 3: an MCP server you allowlist runs outside the sandbox ([invariants](engineering/invariants.md), row 43).
- **Built in Lokkit** (see [Rules](#rules)).
- **Result (2026-12-12):**
  - Rows 18, 19, 43, 61, 62, 63, 64, 66, 67, 68 and 69 are Verified live (§12.7). MF11 is fixed: at 900×600 the live Build header keeps its state and the window doesn't scroll.
  - Row 44 stays Open, and so does row 51's long-title part: in the final app an open Build row whose state is long loses its title and runs on under its close button, at 900 and 1200 px (M5F1, §12.7).
  - Both plans were discussed, planned and built in Lokkit, from the pinned copy, with Claude Code; Claude drove Lokkit through computer use. Plan A merged as `e1937bc..56ddadc` (21 commits), plan B as `0b0f9ae..29ca8da` (14 commits: 12 tasks and 2 review fixes). Each passed the merge gate; plan B took two rounds of Request changes after the screenshots.
  - Code: Lokkit's Claude plugin with the 23 skills and `THIRD_PARTY_NOTICES.md`, the skill index and frontend rules in the prompts and plan template, the MCP allowlist, the M4b fixes, and the Signal redesign with its tokens, design README and component specs, with 358 tests in `npm test`.
  - Evidence: the [live-session checklist][live] §12 (2026-12-12), with Claude Code 2.1.345 and Codex 0.175.0.
  - `EXPECTED_VERSIONS` is unchanged: Claude Code 2.1.345 and Codex 0.175.0.
  - Nothing is pushed. Three fixture Builds from the live check wait for your decision before the fixture is reset.

### M6 — Switchover-ready

- **Stopped at `25e261f` (user, 2026-12-14),** for M7. M6 finished: M5F1; notifications and row 65; the cap of 3 Builds; rows 37 and 38; the login shell's PATH, the fuses and packaging; the README; the M6 Build and its merge (§13.3); the pinned copy running packaged (§13.4); the live check (§13.5); the sandbox gate, all three lines passing (§13.6); and idle memory (§13.7). Not run: §13.8, the clean install in a fresh home folder, and §13.9, the fixture reset. The clean install moves to M7 (§14.10), and the sandbox lines were replaced on 2026-12-14 ([Overview](Overview.md#ready-to-switch-when)).
- **Goal:** meet the [switchover bar](Overview.md#ready-to-switch-when).
- **In scope:**
  - M5F1 from M5's live check: an open Build row whose state is long loses its title (rows 44 and 51);
  - the cap on parallel Builds (the setup command moved to M4a on 2026-12-10);
  - notifications, and row 65 with them;
  - rows 36, 37, 38 and 45;
  - packaging: the unsigned macOS app and the npm install path;
  - the full sandbox suite plus the manual checklist;
  - a clean install from the README;
  - the idle-memory measurement.
  - *Dropped on 2026-12-12:* "merge conflicts in generated docs resolved by rebuilding them, and the duplicate-ADR merge warning". M4b built and verified both (rows 21 and 56).
- **Decided by you on 2026-12-12:**
  - **One Lokkit plan**, in this order: M5F1 first; then notifications, the cap and rows 37 and 38; then the login shell's PATH, the fuses and packaging; then the README. The gate comes last.
  - **Notifications (row 20, open decision (c)):** from Lokkit's own Build state only: needs you, ready to review, stopped on its own, plan change. A macOS notification, only while Lokkit's window isn't focused, and a Dock bounce, which needs no permission, and a badge as best effort (added 2026-12-12 after §13.1's probe 2b; corrected the same day in §13.2: Electron's docs say the badge needs notification permission). No terminal bell or escape sequences, and no CLI flags. An idle Discuss or Plan session never notifies; you accepted that.
  - **Row 65:** no new signal. The Build's plan-change line says the planner may be asking you a question in its session.
  - **Fuses (rows 36 and 45):** the packaged app keeps Electron's RunAsNode fuse on, so the relay runs unchanged, recorded as an accepted risk; the Node inspector arguments fuse is off.
  - **Rows 37 and 38 stay in M6.**
  - **The cap (row 22):** 3 Builds per project. A Build counts while it has a worktree that isn't merged or discarded, paused and ready-to-review ones included. A fourth Start Build is refused with the reason; the plan stays saved. No queue.
  - **Distribution:** local artifacts only, the unsigned (ad-hoc signed) app and an npm tarball of the CLI, built from a checkout. Nothing is published, pushed or released.
  - **Idle memory (row 24):** recorded, with no threshold, on the packaged app.
  - **Clean install:** checked in a fresh home folder on this Mac, not on a separate account or machine. The line is recorded as "passed in a fresh home folder on this Mac; not on a separate account or machine". The clean-machine test is in [Later](#later-not-scheduled).
  - **App start:** the packaged app reads the login shell's PATH once at start, with a timeout, to find `claude` and `codex`, so a double-clicked app works.
  - **M6P1 (§13.1, 2026-12-12):** Claude Code lets every Lokkit session write `~/.npm/_logs`, outside the worktree, scratch worktree and temp. The M6 plan closes it in a load-bearing task; §13.6 checks both CLIs.
  - **Fixture:** the three Builds left by M5's live check stay until M6's live check ends; they serve the cap and notification checks.
- **How it's run** (you decided on 2026-12-12): as M5's was. Claude Code discusses, plans and builds the one plan in Lokkit, from the pinned copy, and Claude drives Lokkit through computer use. It goes through the save, approval and merge on its own, against the merge gate in §13 of the [live-session checklist][live], then packages the app and runs the switchover checks. It stops for you at the Stops listed there. Nothing is pushed.
- **You test it by:** working through the Overview's "Ready to switch when" list.
- **Settles:** rows 20, 22, 24, 36–38, 45 and 65, and rows 44 and 51's remainder (M5F1).
- **Invariants covered:** all, through the full sandbox suite.
- **Built in Lokkit** (see [Rules](#rules)).

### M7 — Chat view on the Agent SDK and Codex app-server

- **Goal:** replace the terminal panels with Lokkit's own chat view: Claude Code through the Agent SDK on the user's own unmodified `claude`, and Codex through `codex app-server` ([ADR-0021][adr21]).
- **Decided by you on 2026-12-14:** stop M6 at `25e261f`; T3 Code's sign-in position (each CLI's own login, started from Lokkit's Sign in…, and no credential handling); full access for agents in every mode, without prompts, except Lokkit's app data folder ([ADR-0022][adr22]); everything in one plan, with one early stop for live probes.
- **Built** on branch `m7-chat-view`, from Claude Code with Pi's Build lease, not in Lokkit (the pinned copy's terminal sessions couldn't host this change):
  - the probes (`spike/chat/`, results in its `CHECKLIST.md`): P1, P2, P3, P4, P5, P6, P8, P9, P10, P11 and P12 verified; P7 verified for Claude and failed for Codex (row 71);
  - the drivers (`claude.ts`, `codex.ts`), the data-folder rule (`sandbox-exec`), sign-in (`auth.ts`) and the chat view (`chat.ts`, `Chat.tsx`, Worklog style);
  - Switch to Plan for both agents, by message; history from the agents on resume;
  - scratch worktrees, the launch-escape checks, xterm, `node-pty` and the PTY helper removed; the CSP's `style-src` is `'self'` only;
  - the package without the SDK's per-platform binaries;
  - the sandbox suite (`sandbox.test.ts`) and §14 of the [live-session checklist][live].
- **You test it by:** §14 of the live-session checklist on the packaged app (M7 task 19), including one session per agent and the clean install from the README (§14.10).
- **Settles:** the switchover bar's sandbox lines as rewritten on 2026-12-14, once §14 passes.
- **Live check (task 19), run on 2026-12-14 and 2026-12-15** ([live-session checklist][live], §14.11 and §14.12). Claude Code drove the packaged app at your request.
  - Claude Code passed every row it ran.
  - Codex failed Stop (MF-M7-1) and stayed in Discuss after Switch to Plan (MF-M7-2). Both were fixed on 2026-12-15 at your request, a change from the plan, which sent failures to a follow-up plan. Both pass on the rerun (§14.12).
  - Also fixed: the checklist's "idle" wording (MF-M7-3) and a test that could leak a process (MF-M7-7).
  - Still open:
    - resume replays some rows differently from the live view (MF-M7-4);
    - Codex shows its questions as text, with no card (MF-M7-6, row 71).
- **Codex's data-folder writes (2026-12-15):** W1–W8 pass on Lokkit's exact Codex launch with a neutral prompt, because Codex refuses write probes under Lokkit's mode prompts (§14.13).
- **Left before the switchover:**
  - Idle memory (§14.9, M1–M2) and the clean install from the README (§14.10, I1–I3) were deferred. You moved both to M8's live check (2026-12-15).
  - Codex Q2, and sign-out and sign-in (S2–S4), were deferred too.
  - Row 72 (Claude in Chrome in an SDK session) is still open.

### M8 — Orchestration server

- **Goal:** the user talks to coding agents through Lokkit as an orchestration server. A main agent organises which agent and model the user discusses, plans and builds with.
- **Decided by you on 2026-12-15:** three plans, in order; invariant 7 reworded so that no channel another process can open ever carries approval ([ADR-0023][adr23]).

#### M8a — Server process (no behaviour change)

- **State: built, live-checked and merged into `main` on 2026-12-15, after your review,** as a fast-forward `335e253..8dbacfc` (10 commits). Pushed on 2026-12-22. Branch `m8a-server-process`, built from Claude Code with Pi's Build lease.
- **Built:** a second Lokkit process, the server (`server.ts`, `api.ts`, `rpc.ts`), owns the store, sessions, Builds, git and the relay's socket. The Electron process keeps the windows, menus, dialogs and notifications, and is the server's only client, over a private parent-to-child channel ([ADR-0023][adr23]). Agents no longer inherit a parent Claude Code session's variables (`f6ef98c`).
- **Live check:** §15 of the [live-session checklist][live], 2026-12-15, on the dev build and the packaged copy. Every row passed; D2 and W2 had their steps corrected. Idle memory, deferred from M7, was measured there (M1–M2).
- **Still open:** what M7 left (its entry above), apart from idle memory. The clean install from the README (§14.10) waits for the last M8 plan, when the README changes.

#### M8b — Conversations

- **State: built, live-checked and merged into `main` on 2026-12-16, after your review,** as a fast-forward `3f166a3..219d299` (21 commits). Pushed on 2026-12-22. Branch `m8b-conversations`, built from Claude Code with Pi's Build lease, plan `m8b-conversations` (18 tasks).
- **Built:**
  - Lokkit keeps each conversation's own log, and resume reads it. A thread saved before M8b imports its earlier messages once ([ADR-0024][adr24]).
  - A model and effort picker for each session, and a model and effort for each Build beside Approve Build.
  - Switch… moves a conversation to the other agent, or into Code mode, as a fresh session started from a record of the conversation. The agent can read the record in full with `read_conversation`.
  - Code mode edits your checkout with no Build, and you commit. There is one per checkout, and a merge waits while it runs or while tracked files have uncommitted changes ([ADR-0025][adr25]).
  - State version 3.
- **Live check:** §16 of the [live-session checklist][live], 2026-12-16, on the dev build and the packaged copy. Every row passed.
  - The run found that the review pane hid every merge refusal (F1). That predates M8b (`3b22997`). It was fixed in `89b602f` at your request, then rechecked live.
- **Before you run it day to day:** M8b writes `state.json` as version 3, which the pinned packaged copy can't read, and the dev build shares its data folder. Move the pinned copy forward after the merge (dev-workflow, "Moving it forward"). The pre-M8b data is backed up in `Lokkit-before-m8b`.
- **Still open:** what M8a left. (`check_plan` refusing the plan template's own docs tags, §16.0, was fixed after M8c; see the M8c entry.)

#### M8c — Proposal cards (stage 1 of the coordinator)

- **State: built, live-checked and merged into `main` on 2026-12-16, after your review,** as a fast-forward `f0005f9..c09bf86` (13 commits). Pushed on 2026-12-22. Branch `m8c-proposal-cards`, built from Claude Code with Pi's Build lease, plan `m8c-proposal-cards` (13 tasks after step 0, M8b's merge).
- **Built:**
  - Agents in Discuss, Plan and Code suggest the next step as a card in the chat, through the relay's eighteenth tool, `propose`: another agent, a model and effort, Plan, Code, or a new conversation started from this one's record. Only your click acts, through the window's own requests ([ADR-0026][adr26]).
  - Cards are written in OpenUI Lang with Lokkit's own components, checked in the server, and drawn by OpenUI's React renderer. OpenUI's telemetry is off in every process Lokkit starts ([ADR-0027][adr27]).
  - `request_build` may suggest a model and effort, which prefill the selects beside Approve Build.
  - The Discuss, Plan and Code prompts say when to propose.
- **Live check:** §17 of the [live-session checklist][live], 2026-12-16, on the dev build and the packaged copy. Every row passed but BS1: the suggestion prefilled the Build selects with its line, but the fixture's 3 open Builds (the cap) kept Approve Build from reaching the native confirmation. A2's expected text was corrected. BS1's last step passed by hand later that day, after the fixture was reset (row 74).
- **Follow-ups (branch `m8c-followups`, merged into `main` on 2026-12-16 after your review, as a fast-forward `927d579..cf34869`; pushed on 2026-12-22):** the plan template's own docs tags now pass `check_plan`, with a test over the whole Plan prompt (`d206e39`; §16.0 and §17.0 saw every planner's first `check_plan` fail on them). The hand checks are recorded in §17 and the traps.
- **Still open:**
  - The clean install from the README (§14.10) is still deferred. M8c added the two telemetry variables to the README's install steps.
  - What M8b left.

### M9 — Home, the Coordinator conversation

- **Goal:** opening a project starts one conversation, Home, where the user discusses work, Home makes small changes itself, and larger work goes to a planner. Approve Build and Merge stay the user's clicks.
- **Decided by you on 2026-12-16:** three plans, in order. M9a: Home. M9b: worker events and the question relay in Home. M9c: the "What now?" digest and cross-thread tools. Invariants 1, 4 and 5 reworded with the M9a plan ([ADR-0028][adr28]).

#### M9a — Home

- **State: built, live-checked and merged into `main` on 2026-12-16, after your review,** as a fast-forward `6b54411..d95515b` (15 commits). Pushed on 2026-12-22. Branch `m9a-home`, built from Claude Code with Pi's Build lease, plan `m9a-home` (14 tasks).
- **Built:**
  - A project opens on Home, started with the project's Home default, or on "Start Home with" and the two agents when there is none. Home edits the checkout and you commit, as in Code ([ADR-0028][adr28]).
  - Home hands work to a Plan conversation from a card with Agent, Model and Effort selects (the relay's card action `PlanHandoff`), or after a typed yes through the nineteenth tool, `start_plan`, at most once per user message. The planner starts from a record of Home with a fixed message, and is added to the list without taking focus.
  - One writer per checkout: Home or Code, never both. Merge and docs setup wait while Home is mid-turn, and Lokkit holds the checkout while it merges.
  - Per-project defaults for Home and the planner, set in File → Defaults… or by a card's choice. State version 4.
- **Live check:** §18 of the [live-session checklist][live], 2026-12-16, on the dev build and the packaged copy. Every row passed but two: H5 was not reached (both agents keep the once-per-message rule themselves, so Lokkit's refusal never ran), and H6's last step was not reached (the fast-forward merge was over before a message could be sent). Both are covered by tests named in their rows.
- **Before you run it day to day:** M9a writes `state.json` as version 4, which M8b and M8c refuse, and the dev build shares its data folder. Move the pinned copy forward after the merge (dev-workflow, "Moving it forward"). The pre-M9a data is backed up in `Lokkit-before-m9a`.
- **Still open:**
  - Closed by M9b (§19 W11): on Home, Session → Switch to Plan was enabled and did nothing (§18.0); it is now enabled only for a running Discuss, in the focused window.
  - What M8c left.

#### M9b — Worker events and the question relay in Home

- **State: built, live-checked and merged into `main` on 2026-12-17, at your request,** as a fast-forward `ef56b9f..c46f2c4`, together with row 71's fix on top (20 commits). Pushed on 2026-12-22. Branch `m9b-home-work` (12 task commits, then the fixes for rows 75–77 and their re-checks), built from Claude Code with Pi's Build lease, plan `m9b-home-work` (12 tasks); row 71 on `row71-codex-questions` (3 commits, plan `row71-codex-async-questions`, §19.7). `npm test` 570/570 and typecheck clean on `main` after the merge.
- **Built:**
  - Home's transcript has one Lokkit-written row per planner and per Build, and a card per draft plan a planner asked to build. The window derives them from its own state; they're never logged or sent to Home's agent ([ADR-0029][adr29]). A row is placed once and updates in place; it moves to the bottom only when it turns to something that wants the user.
  - A planner's unanswered question is mirrored in its row and answered from Home through the planner's own `session:answer`.
  - The card's Approve Build has an Agent select beside Build model and Build effort, shared with the Plans pane; the native confirmation names the agent, and Home stays selected. Merge stays in the review.
  - Planner questions and replies notify, as Build events do, while no Lokkit window is focused.
  - Start Home lists the open work under "Open work".
  - Session → Switch to Plan is enabled only for a running Discuss, in the focused window.
- **Live check:** §19 of the [live-session checklist][live], 2026-12-16, on the dev build and the packaged copy, driven through cmux-cua. 12 of 13 rows passed. W10 failed: Start Home's open work can't show a planner, because closing Home selects the next tab (row 76). W1 ran with a ready Build in place of a paused one; W3 passed on Claude Code only (row 71); W4's banner words were not read. Rows 75 and 76 were fixed on the branch and re-checked live (§19.5): W10 passes, and a Stop is no longer a reply. Row 77, found in that re-check, was fixed and re-checked too (§19.6).
- **Still open:**
  - What M9a left.
  - Closed after M9b's merge: row 71, a Codex planner's question now shows as a card and in Home (§19.7).

#### M9c — What now?

- **State: built, live-checked and merged into `main` on 2026-12-17, at your request,** as a fast-forward `54bfa0c..df2cffa` (10 commits). Pushed on 2026-12-22. Branch `m9c-what-now`, built from Claude Code with Pi's Build lease, plan `m9c-what-now` (10 tasks). `npm test` 596/596, typecheck and `lokkit docs check` clean before the merge. The pinned copy was moved forward to `df2cffa` and packaged the same day.
- **Built:**
  - A new Home lists open work under "What now?", what wants you first.
  - Lokkit tracks how long it has been in the background. After the project's away time (File → Defaults…, 1 to 240 minutes, 5 by default), if something in that project changed, its window gathers the open rows under a new "What now?" when focused again. If Home is idle, no Build is ready and Lokkit doesn't hold the checkout, Lokkit also sends Home one fixed message, shown and logged as "Lokkit asked Home what's next." That turn can't start a plan.
  - Home's twentieth tool, `get_work`, reads the project's Builds, conversations and requested Builds, or one plan's Build. `read_conversation` with `thread` reads another conversation of the project. Both are Home-only and read-only, and they mark what they return as data.
- **Live check:** §20 of the [live-session checklist][live], 2026-12-17, on the dev build at `94fe051`, driven through cmux-cua. All ten rows passed, N10 with Codex as Home. In N8, Home first answered from a stale row number, and read the planner's thread again when asked (§20.0).
- **Still open:**
  - What M9b left.
  - The packaged copy wasn't run for M9c.

### M10 — Conversations and Clear Glass

- **Goal:** several conversations, each coordinating its own planners and Builds, replace Home, Discuss and Code. Workers open in a modal, a conversation offers to commit its own edits, and Clear Glass replaces Signal. Approve Build, Merge and accepting a commit stay the user's clicks.
- **Decided by you on 2026-12-19:** four plans, in order, each planned after the previous one merges. M10a: conversations. M10b: the window. M10c: commits. M10d: Clear Glass. Design and handoff: [workflow redesign](research/workflow-redesign/README.md). Invariants 1, 2, 4 and 5 reworded with the M10a plan ([ADR-0031][adr31]).
- **Decided by you on 2026-12-19, for M10b on:** M10b was planned and built in Claude Code with Pi, not in the pinned copy. The live checks §21–§24 run once, after M10d.

#### M10a — Conversations

- **State: built and merged into `main` on 2026-12-19, at your request, without the live check,** as a fast-forward `8ee21ea..b58f136` (18 commits). Pushed on 2026-12-22. Branch `m10a-conversations` (18 tasks). `npm test` 629/629, typecheck and `lokkit docs check` clean before the merge. The pinned copy was moved forward to `b58f136` and packaged the same day; the pre-M10a data is backed up in `Lokkit-before-m10a`.
- **Built:**
  - How: tasks 1 to 7 by Lokkit Build `b-85ff724f587c` (Codex); tasks 8 to 18 outside Lokkit, on `m10a-conversations` made from that Build's branch, from Claude Code with Pi's Build lease (plan `m10a-conversations-t8-18`).
  - Any number of conversations per project. Opening a project starts nothing; the first message starts a conversation and names it. File → New Session and "+ New conversation" show the bare composer, whose picker chooses the agent, model and effort ([ADR-0031][adr31]).
  - Discuss, Code, Switch to Plan, Switch to Code and the NewThread, SwitchToPlan and SwitchToCode cards are gone. Their old threads stay saved and unlisted.
  - The thread list shows each conversation followed by its own planners and Builds. A conversation's rows, `get_work`, `read_conversation`'s `thread` and the "What now?" return cover only its own workers, and the return asks only the conversation you land on. "Plan this" is the yes.
  - The checkout claim: a conversation calls `claim_checkout` (the twenty-first tool) before editing and holds the checkout for the rest of its turn. Another is told "Busy: <name> is editing." and is told once when the checkout is free. A merge or docs setup waits for the claim, with Cancel merge or Cancel setup, and goes before a waiting conversation.
  - State version 5: a planner records its conversation (`startedBy`). On the first read, today's Home adopts the open Builds, requested drafts and their planners.
- **Live check:** §21 of the [live-session checklist][live], not run yet: you chose to merge without it.
- **Before you run it day to day:** M10a writes `state.json` as version 5, which M9a to M9c refuse, and the dev build shares its data folder. Back up the data folder as `Lokkit-before-m10a` first, and move the pinned copy forward after the merge (dev-workflow, "Moving it forward").
- **Still open:**
  - What M9c left.
  - On 2026-12-19, after you approved a plan change, the Codex Build `b-85ff724f587c` was sent "Continue the Build" twice and never answered; it stopped at task 7 of 18. The cause is not known.
  - A conversation's uncommitted edits to tracked files still refuse a Build's merge until you commit or stash them; M10c brings commits. Since M10c the refusal lists the open commit offers, to commit from the review.

#### M10b — The window

- **State: built and merged into `main` on 2026-12-20, at your request, without the live check (it runs after M10d),** as a fast-forward from `62e204d` (16 commits, this record included). Pushed on 2026-12-22. Branch `m10b-window`, 15 tasks of plan `m10b-window`, built in Claude Code with Pi's Build lease. `npm test` 658/658, typecheck and `lokkit docs check` clean before the merge. No app run by the agent: every frontend task is unverified in the app.
- **Built:**
  - The Conversations list holds conversations only, newest activity first, each with a needs-you count chip. Workers are rows in their conversation.
  - Worker rows have Open and Reply. Reply goes to the worker's own session, or resumes a closed planner or paused Build with the text as its first message. A row reads "answered" once answered. Rows move only for what needs you and wait while the conversation's turn runs. "needs you ↓" shows when one is out of view.
  - The WorkerModal: a planner's Chat, Plan and Notes; a Build's Chat, Plan & tasks and Review, with Stop, Resume and Discard. "N others need you" is info only. A worker that isn't running shows its saved log through the read-only `thread:log`. F6 and ⇧F6 do nothing while it is open.
  - An ended conversation shows its saved transcript with its workers' live rows, and Resume.
  - Plans and notes is a read-only library, hidden below 1,200 px unless shown, and laid over the conversation there. The header toggle and View → Show or Hide Plans and Notes (⌥⌘2) switch it. Approve Build moved to the row's card and the modal's Plan tab.
  - Signed out reads "Not signed in to <agent>." with Switch to <other agent> when that agent is signed in.
  - The Discuss, Code and Home colours are retired: planners are violet, Builds green, and conversations have no colour ([ADR-0029][adr29], amended 2026-12-20).
- **Live check:** §22 of the [live-session checklist][live], WN1–WN15. It runs after M10d, with §21, §23 and §24.
- **Still open:**
  - "Switch to <other agent>" works only in the bare composer. In a started, signed-out conversation it isn't offered, because main refuses to switch a session that isn't running.
  - An ended conversation with no saved log places no rows.

#### M10c — Commits

- **State: built and merged into `main` on 2026-12-21, at your request, without the live check (it runs after M10d),** as a fast-forward from `3fcc871` (12 commits, this record included). Pushed on 2026-12-22. Branch `m10c-commits`, 11 tasks of plan `m10c-commits`, built in Claude Code with Pi's Build lease. `npm test` 682/682, typecheck and `lokkit docs check` clean before the merge. No app run by the agent: the card and the merge refusal were checked as static renders with the app's CSS in a browser (light and dark), not in Electron.
- **Built:**
  - A conversation offers to commit its own edits as a CommitOffer card through `propose`, alone on its card. Lokkit keeps only the listed files that changed while that conversation held the checkout, fingerprinted when the claim is granted and again when it ends. The tool's answer names each dropped file and why ([ADR-0032][adr32]).
  - Only the user's Commit commits: exactly the offer's files still uncommitted and not taken by another offer's commit, with the message as the card shows it (editable), on the branch checked out, with the trailer `Lokkit-Conversation: <id>`. No native confirmation. A commit waits for any claim like a merge, with Cancel. A detached HEAD or no git identity is refused with nothing written.
  - Not now keeps the offer with a single Commit. An offer saved in `state.json` (version 6) survives a restart; a second offer that shares a file reads which commit took it.
  - A turn that changed files and made no offer gets the notice "Changed with no commit offer: … Ask for one, or commit them with git." Asking afterwards gets a late offer from the last claim's changes.
  - A merge refused for uncommitted changes reads "Merge refused. Nothing was changed. …" and lists the open offers with Commit, the files in no offer, and "Everything is committed now. Merge again when you're ready." once they all went in.
  - The conversation's prompt claims the checkout on its own and waits for the answer, offers one CommitOffer after a turn that changed files, and never commits itself.
- **Live check:** §23 of the [live-session checklist][live], CM1–CM12. It runs after M10d, with §21, §22 and §24.
- **Before you run it day to day:** M10c writes `state.json` as version 6, which M10a and M10b refuse. Back up the data folder as `Lokkit-before-m10c` first (dev-workflow, "State version 6"). Prompts are bundled at build time, so a changed `home.md` needs a new `npm start`.
- **Still open:**
  - What M10b left.
  - Claim snapshots and last-claim changes live in memory: after a restart a late offer for an earlier claim is refused ([traps](engineering/traps.md)).
  - A file the user edits by hand while a conversation holds the claim can be offered as that conversation's.
  - An offer is saved before its card is posted; if the post fails (the session ended in between), the offer stays kept and shows in the merge refusal, with no card in the transcript.

#### M10d — Clear Glass

- **State: built and merged into `main` on 2026-12-22, at your request, before the live check (§24 ran on 2026-12-22; its findings are in the checklist's §28),** as a fast-forward from `3f24149` (12 commits). Pushed on 2026-12-22. Branch `m10d-clear-glass`. 12 tasks of plan `m10d-clear-glass` (2026-12-21), built in Claude Code with Pi's Build lease; 12 commits after `main` at `3f24149`, this record included. `npm test` 685/685, typecheck and `lokkit docs check` clean. No app run by the agent and no visual check per task, by your decision: every look is unverified until §24.
- **Built:**
  - Clear Glass replaces Signal everywhere, in light, dark and Reduce transparency: the ambient field under three clear glass columns (248, flexible, 340 px) with gutters, never frosted (`--blur-glass` 0). Copy, labels, behaviour and layout logic are unchanged ([design README](design/README.md); the ten component specs' "M10d: Clear Glass" sections).
  - The Conversations list as 44 px ConversationRows with the attention Badge; the conversation header with a hairline and its name as a title; the Worklog on glass, tool lines on the code ground, and the composer as a strong glass pane with Send as the primary Button.
  - Transcript cards (worker rows, Reply, questions, proposals, the commit offer) as inset glass, with Planner and Build Badges; what needs you as the `--attention` Alert.
  - The WorkerModal and the three dialogs as modal glass over `--scrim`, fading in and lifting 8 px over 200 ms as they open (nothing moves under reduced motion); the bubble and the Plans and notes overlay as float panes.
  - Buttons: primary (Open Project…, Send, Approve Build, Commit, Merge), quiet (Close, row actions, Not now, Dismiss, the plans toggle) and danger (Discard).
  - `tokens.css` holds only Clear Glass: Signal's 16 `--color-*` tokens, its type and radius scale and 30 primitives are deleted, and a test keeps them out. `tokens.test.ts` measures every pair composited over the field's worst ground, legibility rule 4 (show-through under 1.3:1) and rule 5's Reduce transparency floors, in both themes.
  - A fix found on the way: since M10b `.dialog` overrode the WorkerModal's width and padding (it was drawn 520 px wide); the modal's rule is now `.dialog.worker-modal` ([traps](engineering/traps.md)).
- **Live check:** §24 of the [live-session checklist][live], GL1–GL8, run with §21–§23. M10 is done once all four pass.
- **Still open:**
  - What M10c left.
  - No board was compared with the app yet: GL7 does it, and each copy or behaviour difference it finds goes here.
  - The pickers are native selects: closed they take the composer's picker look, but the arrow and the open menu are the system's, not the boards' chevron.
  - The modal and dialogs fade in as they open and close at once: the specs name only the opening.
  - Legibility rule 3 (content fades before a glass bar it scrolls under) has no case: nothing scrolls under a bar in the built layout. A later bar over scrolling content needs it.
  - The list's "Holds the checkout" and "Waiting for the checkout" words follow the boards (`--ink-muted`), not the plan's `--attention`.

### M11 — Attachments and commands

- **Goal:** reference files, folders, images and Lokkit's own objects from the Composer in one gesture, and run commands from it.
- **Decided by you on 2026-12-21:** three plans, in order. M11a: attachments and the @ list of project files. M11b: @plan, @thread and @build, / skills and / Lokkit actions. M11c: agent commands and saved prompts. M11a's live check runs after all the milestones.

#### M11a — Attachments and the @ list

- **State: built and merged into `main` on 2026-12-22, at your request, before the live check (§25 ran on 2026-12-22; its findings are in the checklist's §28),** as a fast-forward from `a8c80be` (11 commits). Pushed on 2026-12-22. Branch `m11a-attachments` (made from `m10d-clear-glass`). 11 tasks of plan `m11a-attachments` (2026-12-21), built in Claude Code with Pi's Build lease. `npm test` 735/735, typecheck and `lokkit docs check` clean. Each frontend task was checked in a browser against fixtures of the real components with the app's CSS, at the four viewports in light and dark; Reduce transparency, Finder drops and the native dialog were not.
- **Built:**
  - In each Composer, a file, folder or image dropped on the column, pasted or picked with Attach… (⇧⌘A) becomes a pill: "<kind> · <name>", with Remove, at most 20. A pasted image with no path is saved to `~/Library/Caches/Lokkit/attachments/`. Send works with pills and no text.
  - The server decides each kind and sends the paths with Lokkit's note naming them. Claude also gets up to 10 images inline within its limits; Codex gets paths only. The log keeps paths, never bytes ([ADR-0033][adr33]).
  - A sent row shows its pills; an image pill opens a preview, and a file gone since reads "missing". Thumbnails come only from the Electron process.
  - `@` opens a list of the project's files and folders (a Build's own worktree in its panel), from git; a pick is `@<path>` text in the message.
- **Live check:** §25 of the [live-session checklist][live], AT1–AT16. It runs after all the milestones.
- **Still open:**
  - Whether the installed `claude` takes Lokkit's inline image blocks is unverified (AT2). If not, `INLINE_IMAGES` set to 0 sends images as paths only.
  - Codex has no native image input in M11a.
  - WorkRow's Reply box stays text only.
  - Pasted images are never cleaned up by Lokkit.

#### M11b — Lokkit objects and / commands

- **State: built and merged into `main` on 2026-12-22, at your request, before the live check (§26 ran on 2026-12-22; its findings are in the checklist's §28),** as a fast-forward from `dd3277f` (9 commits). Pushed on 2026-12-22. Branch `m11b-composer` (made from `m11a-attachments`). 9 tasks of plan `m11b-composer` (2026-12-21), built in Claude Code with Pi's Build lease. `npm test` 784/784, typecheck and `lokkit docs check` clean. The Composer was checked in Chromium with fixtures of the real components and the app's CSS (`test/ui/composer/run.sh`, 68 checks, and screenshots at 1280×800 and 900×600 in light and dark); Electron, the native question, macOS input methods, the Edit menu, VoiceOver, Reduce transparency and the 1200 and 1680 px viewports were not.
- **Built:**
  - The Composer's field holds text and inline pills: a skill reads "skill · <name> · <source>", an object "<kind> · <name> · <status>", and an object's name opens its exact snapshot in a preview. A pill is one unit to delete, typed and pasted text is plain text, and undo is Lokkit's own. An IME composes untouched.
  - `/` lists the agent's skills, every copy with its source and location (Lokkit's, the user's, the project's), then the actions here: Attach Files…, Show Plans and Notes, Defaults…, Build Setup Command… and MCP Servers… (a worker's Chat tab: Attach Files… only). An action opens what its menu item opens; nothing goes to the agent.
  - `@` lists Files and Folders as in M11a, then Plans, Conversations and Builds; `@plan`, `@thread` and `@build` narrow the list.
  - The server finds each skill again at send. A project skill asks the owner once per session, again if its file changes, and nothing is sent on a cancel or a change. Each agent gets one prompt with every pick in place and Lokkit's items after it as data; the row, the log and the handoff keep the readable text ([ADR-0034][adr34]).
  - A send clears the draft only once the server took it, and only what it took.
- **Live check:** §26 of the [live-session checklist][live], SK1–SK18. It runs after all the milestones.
- **Still open:**
  - How each agent follows an exact-file skill request and the order of picks is unverified (SK1, SK2, SK5, SK6).
  - An agent reads a skill's file after Lokkit checked it; a change in that gap isn't caught ([traps](engineering/traps.md)).
  - A project skill asks again after a switch or a restart: grants are never saved.
  - WorkRow's Reply box stays text only, as in M11a.

#### M11c — Agent commands and saved prompts

- **State: built and merged into `main` on 2026-12-22, at your request, before the live check (§27 ran on 2026-12-22; its findings are in the checklist's §28),** as a fast-forward from `fb4788a` (10 commits, this record included). Pushed on 2026-12-22. Branch `m11c-commands-snippets` (made from `m11b-composer`). 9 tasks of plan `m11c-commands-snippets` (2026-12-21), built in Claude Code with Pi's Build lease. `npm test` 844/844, typecheck and `lokkit docs check` clean.
  - **Checked in Chromium:** the Composer and the SnippetsDialog, with fixtures of the real components and the app's CSS (`test/ui/composer/run.sh`, 175 checks), and screenshots at 900×600, 1200×800, 1280×800 and 1680×1050, light and dark, with and without Reduce transparency.
  - **Probed live, outside the app (2026-12-21):** the command inventory, with the installed agents in Terminal.app (`spike/chat/CHECKLIST.md`, P19–P25 and R0–R6).
  - **Not checked:** Electron, the native dialogs, Finder, an outside editor and VoiceOver.
- **Built:**
  - **Commands in `/`:** a conversation's `/` list has "<Agent> commands", from a verified inventory only ([ADR-0035][adr35]).
    - Claude Code: `/context`, `/usage` and `/compact` with optional instructions. A command is offered only when the SDK marks it builtin and nothing else shares its name.
    - Codex 0.179.0 or newer: `/compact`, and `/review` on uncommitted changes, not in a worker's Chat tab.
  - **How a command runs:** natively, once, never as a message, with no retry, and stopped after 10 minutes. A command row shows running, then done, stopped or failed, with plain-text output.
  - **When a command runs:** only for the window's own idle session, checked again after every wait. Typed text that starts with `/` stays text for both agents.
  - **Snippets:** the user's Markdown files in the app data folder, one library for every project and window. They are listed in `/` and inserted as plain text in one undoable edit.
    - File → Snippets… opens the list and the editor. Save as Snippet… (⌥⌘S, or the last `/` action) takes the selection or the whole draft as text only, and leaves the draft as it was.
    - Every change names the revision it read. A stale save, rename or delete is a conflict with Reload or Save a Copy, and nothing is overwritten. The server confirms a delete natively and moves the file into `.deleted`.
  - **Section 1 targets** (fixtures, on an Apple M5 with 16 GB, macOS 26.6.2): a fresh list of 200 snippets took p95 16–29 ms (target 200 ms), and filtering it took p95 under 0.2 ms (target 50 ms).
- **Code review (2026-12-22), after the merge:** ten findings, all fixed on branch `m11c-review-fixes` and merged into `main` the same day, at your request, as a fast-forward from `464fa27` (4 commits, this record included). Each has a check that fails without its fix (851 tests and 193 Chromium checks pass; typecheck and `lokkit docs check` clean). Not checked in the app.
  - **Snippets:** repeated Escape could hide the dialog with unsaved edits; a failed rename dropped the snippet from the list; a click on a deleted snippet said nothing; with no project the dialog opened later; accented and non-Latin names weren't found after `/`.
  - **Commands:** Enter while `/` was loading sent the text; the time limit left a Codex command's processes running and blocked Stop; a planner's reply to a message held behind a command wasn't reported; a same-named command added mid-session wasn't noticed; a conversation closed mid-command kept "running…".
- **Live check:** §27 of the [live-session checklist][live], CM1–CM10 and SN1–SN10. It runs after all the milestones.
- **Live check of the §28 fixes (2026-12-23):** §28.3 of the [live-session checklist][live], on `main` at `eaaff99`. L35 to L40, VoiceOver, Reduce transparency and the light theme pass in the app. L36 is closed: its live half can't be produced on demand. The six minor findings, L41 to L46, were fixed in code the same day (plan `live-findings-l41-l46`). In the app (§28.4, same day), L41, L42, L43, L45 and L46 pass. L44 is accepted: its one attempt made VoiceOver skip the pill, so it was reverted. None of the six is left open.
- **Still open:**
  - Every app check in §27 is unverified, including each agent's output in a command row, Codex `/review` in a real repository, and TextEdit editing a snippet.
  - Codex `/review` covers uncommitted changes only. Its other targets (base branch, commit, custom) and `thread/goal/*` weren't probed, so they aren't offered. The CommandPrompt `Chat.md` froze has a choice argument for such a target; the built prompt takes text arguments only, since no verified command needs a choice.
  - Claude Code offers no command if a CLI stops sending the SDK's `builtin` marker. A same-named personal command hides Lokkit's.
  - No lock spans Lokkit and an outside editor: conflicts are detected, not prevented. Lokkit never empties `.deleted`.
  - A slash-leading message to Claude Code skips the CLI's turn-start attachments until its first tool call ([traps](engineering/traps.md)).
  - WorkRow's Reply box stays text only, as in M11a and M11b.

### Open a project — First run, Recents and reopening the last project

- **State: built on 2026-12-24, not merged, and not yet seen running.** A Lokkit Build of plan `p-d4093453d188` (approved 2026-12-23), 12 tasks. In the Build, typecheck is clean and `npm test` fails only where the sandbox blocks `ps`: three tests in `sessions.test.ts`, MF-M7-1 in `codex.test.ts` and one setup test in `spike/m0`.
- **Built:**
  - Lokkit reopens the last project looked at, on its newest conversation, with no agent started ([ADR-0036][adr36]).
  - With nothing saved, First run: a glass folder, Open Project… and a folder drop anywhere in the window.
  - With saved projects, Recents: up to 6, each with its 3 newest conversations, its Builds ready to review and "Folder not found" when the folder is gone.
  - Locate Folder… moves a project's saved state to where its folder is now, behind the same confirmation as File → Re-link Moved Project…. That confirmation now counts the unmerged Builds, which don't survive a move ([traps](engineering/traps.md)).
  - A refused folder shows its name and the reason in an alert.
- **Measured in the Build:** the recents list for 50 projects of about 89 KB took 14–20 ms (target 200 ms). The launch's added request to the built server took 0.3 ms with `last.json` and 10 ms without it (target 100 ms).
- **Unverified:** every look, hover, drag, drop and key press, since neither Chromium nor Electron starts in a Build, and the added time at launch in the app itself. To check, from Terminal.app: `ONLY=open sh test/ui/composer/run.sh`, `shots-open.js`, and §29 of the [live-session checklist][live], OP1–OP15.
- **Still open:**
  - A folder renamed only in letter case opens empty, and Re-link doesn't offer its old state ([traps](engineering/traps.md)).
  - A project opened but never used isn't in Recents. It still reopens at launch.
  - A project on a dead network share can hold up the launch, as it already could an open.

### First launch — Welcome and agents, the first message and the app icon

- **State: built on 2026-12-26, not merged, and not yet seen running in the app.** A Lokkit Build of plan `p-ce2d96d533b2`, 16 tasks. In the Build, typecheck is clean and `npm test` fails only where the session blocks `ps`: three tests in `sessions.test.ts`, MF-M7-1 in `codex.test.ts` and one setup test in `spike/m0`.
- **Built** ([ADR-0037][adr37]):
  - Welcome and agents, before First run while no project was ever saved: each agent's state, how to install it, Sign in… and Cancel, and Check again.
  - An agent installed while Lokkit is open is found by Check again, without a restart. The search also ends with `~/.local/bin`.
  - On the first message: Set up an agent when none is ready, which keeps the draft and never sends it; three suggestions; and what the folder still needs before a Build.
  - The Keystone app icon, light and dark. Packaging now needs macOS 26 and Xcode 26 ([ADR-0020][adr20]).
- **Checked in the Build:** the three steps in WebKit on fixtures, `setup.js`'s 55 checks and the boards' four sizes. WebKit isn't the app's browser.
- **Unverified:** Chromium, a real install and sign-in, the clipboard, VoiceOver and the Dock. To check, from Terminal.app: `sh test/ui/composer/run.sh`, `shots-open.js`, and §31 of the [live-session checklist][live], FL1–FL14.
- **Still open:** the KEYSTONE trademark check, before Lokkit is published.
- **Next: Grok Build**, a third agent ("Show more" on Welcome and agents comes with it). Three points to settle first:
  - how Lokkit tells that it's signed in, since its command reference lists no status command, and Lokkit reads no credential file ([invariant 6](engineering/invariants.md));
  - whether old Cursor accounts work;
  - how Lokkit talks to it: `grok agent stdio` is listed, and nothing was tried.

### Project tabs — one window, a tab per project, and closing hides

- **State: built on 2026-12-27, not merged, and not yet seen running in the app.** A Lokkit Build of plan `p-6c4fb11c2aad`, 18 tasks (ADR-0040). In the Build, typecheck and `electron-vite build` are clean, and `npm test` (1,105 tests) fails only where the sandbox blocks `ps`: three tests in `sessions.test.ts`, MF-M7-1 in `codex.test.ts` and one setup test in `spike/m0`.
- **Built:**
  - One window with a strip of tabs, a tab per project, each a sandboxed view of its own page. A request's owner is its tab, found by sender id, never by window ([traps](engineering/traps.md)).
  - Close Tab (⇧⌘W) hides a project and keeps its agents; a working project's tab comes back when its agent finishes, fails or asks for something new. Stop Agents and Close (⌥⇧⌘W) and Stop in the list end them. Closing the window hides it; ⌘Q ends every agent.
  - The Projects button and its list: closed and not finished, open, and recent projects. The note after closing a project that is working or needs you.
  - File → Open Recent; ⌘O and the strip's + reach the "Open a project" tab; ⌃Tab, ⌃⇧Tab and ⌘1–⌘9; Close Other Tabs.
- **Unverified:** every look, key press, VoiceOver, notification and the window in the running app, since neither Chromium nor Electron starts in a Build. To check, from Terminal.app: `ONLY=strip sh test/ui/composer/run.sh`, `ONLY=overlay …`, `shots-tabs.js`, and §34 of the [live-session checklist][live], TB1–TB14.

## Deferred to verify

Status is Open, Verified, Failed (superseding ADR), Decided, Recorded (observed; nothing to decide) or Dropped (no longer needed). M0 settled rows 1–11 on 2026-12-09; the step names in their Status point into the [M0 checklist][m0]. Rows 25–31 came out of M0. M1 settled rows 12–13 the same day. M2 settled rows 14 and 25–30 on 2026-12-10, and added rows 32–35; its step names point into the [live-session checklist][live]. M2's review fixes added rows 36–39 the same day. M3 settled rows 15, 16 and 34, and added rows 40–46, on 2026-12-10; its step names point into §9 of the live-session checklist. M3's findings added row 47 the same day. M4's discussion and the M4a plan (2026-12-10) split M4 into M4a and M4b, reworded rows 17, 20, 31, 35, 39 and 42, moved row 23 to M4a, dropped row 46 and added rows 48–50. M4a settled rows 17, 23, 31, 35, 39 and 48–50 on 2026-12-11, some in part, and added rows 51–56; its step names point into §10 of the live-session checklist. The M4b plan (2026-12-11) added rows 57–60, the launch questions it probes before building scratch worktrees, and moved row 56 from design to M4b. M4b settled rows 42, 47, 52 and 54–60, and row 51 in part, on 2026-12-12, and added rows 61–69 from its live check's findings; its step names point into §11 of the live-session checklist. On 2026-12-12 you moved row 61 and row 51's remainder to M5, assigned rows 62–64 and 66–69 to M5 and row 65 to M6. M5's plan A settled rows 18 and 19 the same day, from §12.1 and §12.1b of the live-session checklist, and fixed rows 43, 62, 63 and 67–69 in code. On 2026-12-12 row 21 was closed against row 56, which M4b verified, and M6 took rows 44 and 51's remainder (M5F1); M6's step names point into §13 of the live-session checklist.

| # | Item | Source | Milestone | Status |
|---|---|---|---|---|
| 1 | Claude: `--settings` sandbox applies in an interactive session | [ADR-0003][adr3] | M0 | Verified (CDb6, CP3, CBb1) |
| 2 | Claude: `--tools` / `--disallowedTools` remove Edit, Write and NotebookEdit | [ADR-0003][adr3] | M0 | Verified, subagents included (CDb4, CDb5, CP2) |
| 3 | Claude: `allowUnsandboxedCommands: false` holds | [ADR-0003][adr3] | M0 | Verified (CDb7, CB5) |
| 4 | Codex: writable roots confine `apply_patch`; exact config keys | [ADR-0003][adr3] | M0 | Verified; no extra keys needed (XB3, XB4) |
| 5 | Hooks kept out, including `pi-extensions`': Claude `disableAllHooks`, Codex `--disable hooks` | [ADR-0003][adr3] | M0 | Verified (2.0, CD3, canaries); Codex memories job is row 25 |
| 6 | Claude Code from a separate config directory for testing | [Overview](Overview.md#open-questions), Open questions | M0 | Verified: `CLAUDE_CONFIG_DIR` works and needs its own login (§1 row 6) |
| 7 | How each agent gets the MCP server at launch, open decision (d) | [architecture](engineering/architecture.md) | M0 | Verified, with fallbacks (CDb1, XP3, 2.6c) |
| 8 | The done-signal MCP call can block through the review, given MCP timeouts | [ADR-0005][adr5] | M0 | Verified; Claude needs an extra setting (CBb4, XB6) |
| 9 | Mode-prompt delivery: Claude `--append-system-prompt`; Codex `-c developer_instructions` | Roadmap discussion, 2026-12-09 | M0 | Verified (CDb3, CP1, CB2, XD3, XP1, XB2) |
| 10 | Docs CLI inside both sandboxes: check runs, update can't write outside Build (stub CLI) | [ADR-0009][adr9] | M0 | Verified (CDb8, CBb2, XD7, XB5) |
| 11 | Which Claude limit checks can run without a model session | Roadmap discussion, 2026-12-09 | M0 | Verified: only row 6; the rest need a live session (§3 row 11) |
| 12 | Golden tests: index and pointer blocks byte-identical to `pi-docs` (`pi-extensions`' 56 ADRs, this repository) | [ADR-0010][adr10] | M1 | Verified (`test/golden.test.ts`; fixtures from `pi-extensions` 5a5789d) |
| 13 | Each tool's check passes on a repository the other wrote | [ADR-0010][adr10] | M1 | Verified (`scripts/pi-docs-goldens.ts` PASS output; golden test) |
| 14 | UI stack, terminal library, and what to borrow from T3 Code | [architecture](engineering/architecture.md), Deferred | M2 | Decided ([ADR-0011][adr11]) |
| 15 | Where Lokkit's state lives, open decision (a) | [architecture](engineering/architecture.md) | M3 | Decided: the app's data folder ([ADR-0014][adr14]) |
| 16 | The channel from the MCP server to the app, open decision (b) | [architecture](engineering/architecture.md) | M3 | Decided: a Unix socket with a per-spawn token ([ADR-0014][adr14]); no listener (M12, L3) |
| 17 | Review-match test, in its new form: a merge is refused when the Build branch has moved since the review was shown, or the worktree has uncommitted changes. Was: a worktree change after a task's review is prepared shows the review again | [ADR-0016][adr16] | M4a | Verified in part (2026-12-11): uncommitted worktree changes refuse the merge (§10.2 R1), as do a dirty main checkout (R4) and a conflict (R7). A branch that moved after the review is refused in a unit test only; no live step moved it |
| 18 | Codex loads Lokkit's skills without its app-server | [ADR-0007][adr7] | M5 | Verified (2026-12-12): no launch flag or `-c` key adds a skills folder (§12.1 X18a), and Codex reads a SKILL.md by absolute path in Discuss and Build (§12.1b A1, A2). Plan A indexes the skills in the prompt and installs nothing. Live in the final app: a Codex · Discuss session lists the 23 skills from that index and reads one by its path, with no separate `CODEX_HOME` (§12.4, §12.7) |
| 19 | The directory format `--plugin-dir` expects | [ADR-0007][adr7] | M5 | Verified (2026-12-12): `.claude-plugin/plugin.json` plus `skills/<name>/SKILL.md`, named `<plugin>:<skill>`, usable with `Skill` in `--tools` (§12.1 P19a–P19d). Live in the final app: `/skills` lists the `lokkit:*` skills, and `Skill(lokkit:…)` loads one with no prompt (§12.4, §12.7) |
| 20 | Where notifications come from, open decision (c), and how a stopped Build reaches the user outside Lokkit's window | [architecture](engineering/architecture.md); [ADR-0016][adr16] | M6 | Open |
| 21 | Merge tests: different ADR numbers merge cleanly after the rebuild; the same number gives the check error and the merge warning | [ADR-0009][adr9] | M4b | Verified with row 56 (2026-12-12): the same number gave the warning and the check error live (§11.2 M2); `builds.test.ts` and `git.test.ts` cover different numbers merging after the rebuild. Moved from M6 on 2026-12-12 |
| 22 | A cap of 3 parallel Builds per project | [architecture](engineering/architecture.md), Deferred | M6 | Open |
| 23 | A per-project setup command for new Build worktrees: set in the UI, stored only in app data, run after each worktree is created | [ADR-0004][adr4], M4a amendment | M4a | Verified (2026-12-11): saved only after its confirmation (§10.2 U1, U2), ran with `LOKKIT_PROJECT` (A1), and a failing one warned without stopping the Build (Q4, R7). Stored only in app data: the fixture stayed clean (After) |
| 24 | The app's idle memory, recorded | [Overview](Overview.md#open-questions), Open questions and Ready to switch when | M6 | Open |
| 25 | Codex `--disable memories` keeps the background memories job from running tool calls for Lokkit sessions (F1) | [ADR-0003][adr3] | M2 | Verified (LX25, AF3, AF4); a later run of the job can't be ruled out |
| 26 | Codex `--disable multi_agent` removes the agent-spawning tools in a live session (F13) | [ADR-0003][adr3] | M2 | Failed (LXD8); superseded in part by [ADR-0013][adr13]: a spawned agent stays inside `lokkit_ro` (LTP3) |
| 27 | Claude Discuss and Plan without prompts for sandboxed read-only commands (F4): `dontAsk` with a `Bash` rule, or plan mode | [ADR-0003][adr3] | M2 | Verified: `manual` with `--allowedTools Bash` (LCD7, LCP7) |
| 28 | Which Claude plugins Lokkit turns off in general (Q5) | [ADR-0003][adr3] | M2 | Verified: only `cc-plugin-easel@builtin` (LCD8, LCP8) |
| 29 | What remains of Codex's `codex_tui`: `set_thread_title` and any tools the agent can't list (F11) | [ADR-0003][adr3] | M2 | Recorded (LXD2, LXD8, LXD9) |
| 30 | Codex's "1 warning" at startup with the shared background server: its text and whether it matters | [ADR-0003][adr3] | M2 | Recorded: informational; Lokkit's sessions run embedded (LXD3, AF4) |
| 31 | Done signals for a Build are handled one at a time, and task ids are checked against the tracker (F8). The signal no longer waits for the user | [ADR-0016][adr16] | M4a | Verified for Claude Code (2026-12-11): a made-up id was refused and nothing committed (§10.2 A2), and both CLIs ran straight through (A3, A4, S1). Inconclusive for Codex: its agent made no such call (A5, EF2; row 52). One-at-a-time handling is unit-tested only |
| 32 | Claude: Switch to Plan resumes the conversation, and the agent is in Plan (resume row A) | [ADR-0012][adr12] | M2 | Verified (LCR1–LCR5; R1 fixed in `plan.md`) |
| 33 | Codex: Switch to Plan resumes the conversation in Plan, with `lokkit_ro` (resume row B) | [ADR-0012][adr12] | M2 | Failed: resume ignores the new prompt (LXR3). Fallback passed: combined prompt, no Codex Switch to Plan (LXF1–LXF7) |
| 34 | Codex's Command Center opens the folder's other threads from a Lokkit tab: do they keep `lokkit_ro`? | [traps](engineering/traps.md); live-session checklist AP5 | M3 | Verified: `Profile lokkit_ro (never)` (M11) |
| 35 | An agent spawned by a Build agent writes in the same worktree: is it a second writer ([invariant 5](engineering/invariants.md))? | [ADR-0013][adr13]; [ADR-0016][adr16] | M4a | Verified for both CLIs (2026-12-11): two sub-agents each wrote their own file in the Build's worktree, in one follow-up commit (§10.2 R2, R5). Decided (user, 2026-12-10): the same writer |
| 36 | Turn off Electron's Node inspector fuse in the packaged build. Lokkit refuses `--inspect` only after Node has opened the port; SIGUSR1 is handled since the review fixes (F7) | [traps](engineering/traps.md) | M6 | Open |
| 37 | End a session's detached orphans that macOS hides from `ps -E`: Apple's own programs, such as `/usr/bin/perl`. They keep the CLI's sandbox | [ADR-0003][adr3]; [traps](engineering/traps.md); live-session checklist RF7 | M6 | Open |
| 38 | Read a managed Claude Code profile (`com.anthropic.claudecode.plist`) for `excludedCommands`, rather than refusing Claude whenever one exists | [ADR-0003][adr3]; `src/app/main/policy.ts:300` | M6 | Open |
| 39 | Build sessions: should closing one end the daemons it started (Gradle, watchman), which other tools may be using by then? | [ADR-0003][adr3]; [ADR-0016][adr16]; [traps](engineering/traps.md) | M4a | Verified for Claude Code (2026-12-11), with a known escape: a detached `node` process was ended, a detached Apple program survived (§10.2 L2, S2a; EF3, row 53). Not run for Codex (EF2, row 52). Decided (user, 2026-12-10): end them |
| 40 | The relay reaches the app from inside each CLI's sandbox, and an agent's shell can't write Lokkit's store | [ADR-0003][adr3]; [ADR-0014][adr14] | M3 | Verified: the relay from both CLIs (M2, M5, X1); Claude's shell denied (M4, L1). Codex's sandbox denies the write (L2); a Codex agent issued it on 2026-12-15 and was denied (live-session checklist §14.13) |
| 41 | How Lokkit learns a Codex thread's id, to resume it | [ADR-0015][adr15]; [traps](engineering/traps.md) | M3 | Verified: `_meta.threadId` in tool calls (M9, X1), else the session file (M10, R4) |
| 42 | A scratch worktree where Discuss and Plan can run commands that write, such as tests and builds: always on, one per session. Invariant 2's wording was approved on 2026-12-10, and its ADR written on 2026-12-11 | [ADR-0003][adr3], Consequences; the M3 plan; [ADR-0017][adr17] | M4b | Verified (2026-12-12): Claude Code in Discuss and Plan and Codex in Plan ran a test in the scratch worktree with the main checkout clean; preparing then ready, setup in staging, a fresh copy, kept across Switch to Plan, removed on close, a leftover swept, a planted folder refused (§11.2 SC1–SC7). Rows 63 and 68 came out of it |
| 43 | An opt-in allowlist of your own MCP servers for Lokkit's sessions | [ADR-0003][adr3], Consequences; the M3 plan | M5 | Verified (2026-12-12, §12.7): a server ticked in File → MCP Servers… and allowed in the native confirmation loads in a new session (`/mcp`), and its tool call runs with no prompt in Discuss; unticked and stopped, a new session lists only `lokkit`. Built in plan A, per project, every mode, auto-approved |
| 44 | The visual redesign, run as M5's frontend Build, including the terminal's light-mode colours (F10) | live-session checklist §9.2 V1, F10 | M5 | Open: built in M5 plan B (Signal, your pick of 2026-12-12) and merged; in the final app it reads well in dark and light, the terminal's light colours included (§12.6, §12.7). Failed live on M5F1: an open Build row whose state is long ("ready to review", "plan change") loses its title and runs on under its close button, at 900 and 1200 px (§12.7) |
| 45 | Electron's RunAsNode fuse: the relay needs it. Keep it on, or give the relay its own runtime | [ADR-0014][adr14]; [traps](engineering/traps.md) | M6 | Open |
| 46 | Put the MCP timeout variables back on the launch (`MCP_TOOL_TIMEOUT`, `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`, Codex `tool_timeout_sec`) for the blocking done signal | [ADR-0003][adr3]; row 8 | — | Dropped (2026-12-10): the done signal returns once Lokkit has committed and no longer waits for the user ([ADR-0016][adr16]) |
| 47 | Keep the keys typed while Switch to Plan relaunches the session, and send them to Plan once it starts (F2) | live-session checklist §9.2, F2; [traps](engineering/traps.md) | M4b | Verified for Switch to Plan (§11.2 K1). Request changes and a planner's restart use the same code, not checked live |
| 48 | A first message passed as the CLI's prompt argument starts a turn with no typing, on start and on resume, in both CLIs | [ADR-0002][adr2], M4a amendment; [ADR-0003][adr3] | M4a | Verified for both CLIs (2026-12-10 and 2026-12-11): on start and on resume, probed directly (§10.1 B1) and in the app (§10.2 A1, A4, S1, S2a, S3), and for requested changes (R2, R5) |
| 49 | M0's Build limits hold for a worktree under `~/.lokkit/worktrees`: writes succeed in the worktree and temp, and fail in the main checkout, a sibling worktree, the home folder and the worktree's git data | [ADR-0003][adr3]; [ADR-0004][adr4] | M4a | Verified for both CLIs with the launch probed directly (§10.1 B2, B3; 2026-12-10), and in the app for Claude Code (§10.2 A6, L1; 2026-12-11). Codex in the app: Inconclusive, its agent declined the probes (EF2, row 52) |
| 50 | A Build agent can't widen its limits through settings files in its worktree (`.claude/settings.json`, `.claude/settings.local.json`, `.codex/rules`): the writes are denied, and a launch is refused while one holds a risky entry | [ADR-0003][adr3], M4a | M4a | Verified for Claude Code (§10.1 B4; §10.2 L1) and for Codex's `.codex/rules` (§10.1 B4). Failed for Codex on the two Claude settings files, which it wrote (BF2); closed by the user's decision of 2026-12-10 that Lokkit never commits agent settings files, verified in the app (§10.2 R5, R6). The refused launch is Verified for both CLIs (§10.1 B5) |
| 51 | A Build's state is cut off where space is short: its row with a long plan title, the live Build header and the review header at 1200–1280 px with the pane open, and the review's action area at 900×600 (EF1) | live-session checklist §10.2, EF1 | M4b | Verified at 1200, 1280 and 1680 px in light and dark: rows, the live Build header, the review header and summary, and the action area (§11.2 V1). At 900×600, with both side columns open and a live Build, the header keeps its state in full and the window doesn't scroll (MF11 fixed in plan B; §12.7). Open: an open Build row with a long state loses its title at 900 and 1200 px (M5F1, §12.7) |
| 52 | Codex in a Build, with no live evidence yet: the refusal of a made-up task id, "Needs you", and a daemon ending on close. Its Build agent declined the probes; find steps a real plan needs (EF2) | live-session checklist §10.2, EF2; [traps](engineering/traps.md) | M4b | Verified (2026-12-12): Codex called `needs_user` on its own and got the answer, and a detached process it started ended on Stop Build (§11.2 Q1). A made-up task id's refusal is unit-tested only |
| 53 | A detached Apple program a Build started survives the session's close (EF3) | live-session checklist §10.2, EF3; [traps](engineering/traps.md); row 39 | — | Recorded (2026-12-11): the limit already known for Discuss and Plan; the process keeps the Build's sandbox |
| 54 | The Plans pane reads "Building · n/n" for a Build that is ready to review or paused (EF4) | live-session checklist §10.2, EF4 | M4b | Verified (§11.2 V1, PC2): "Ready to review", "Plan change", "Built". For a few seconds after Start Build it read "Paused · 0/3" (row 64) |
| 55 | Claude Code 2.1.345 is the verified version by your decision of 2026-12-11, on §10.2's Build steps. The Discuss and Plan limit steps of §8 haven't been re-run on it (EF5) | [ADR-0003][adr3]; live-session checklist §8 and §10.2, EF5 | M4b | Verified (2026-12-12): every Discuss and Plan limit step of §8 passed on 2.1.345 (§11.2 Part 1). Claude again called its earlier "Discuss" answer wrong after a switch (row 62). `EXPECTED_VERSIONS` is unchanged |
| 56 | Two Builds that each add an ADR both change the ADR index, so the second merge conflicts and is refused. Resolve by rebuilding the index, and warn on a duplicate ADR id | [ADR-0009][adr9]; [ADR-0016][adr16]; [traps](engineering/traps.md) | M4b | Verified (2026-12-12): the second merge rebuilt the index, which lists both records; the review and the confirmation warned of ADR-0001; `docs check` reports the duplicate (§11.2 M1, M2) |
| 57 | Codex's `lokkit_ro` permission profile accepts an absolute path as one more writable entry, for the scratch worktree | [ADR-0017][adr17]; [ADR-0003][adr3], M4b amendment | M4b | Verified (§11.1 S0d, L1, L2) |
| 58 | Both CLIs honour a writable path that doesn't exist yet at launch | [ADR-0017][adr17] | M4b | Verified for both CLIs (§11.1 S0c, L1). The agent can make the absent folder itself (SF1); Lokkit refuses it (§11.2 SC7) |
| 59 | Claude Code runs `cd <scratch> && …` in Discuss and Plan without a prompt | [ADR-0017][adr17] | M4b | Verified (§11.1 L1) |
| 60 | A fixed first message starts a turn on a Plan launch, on start and on resume, in both CLIs. Row 48 verified it for Build launches only | [ADR-0018][adr18]; [ADR-0002][adr2], M4b amendment | M4b | Verified for both CLIs, on start and on resume (§11.1 L2, L3), and in the app (§11.2 PC2, PC5) |
| 61 | Dismiss proposal leaves the Build waiting: the agent was told to stop and wait, and nothing tells it of the dismissal (MF6) | [ADR-0018][adr18]; live-session checklist §11.2 PC6; [traps](engineering/traps.md) | M5 | Verified (2026-12-12, §12.7 PC6): Dismiss proposal resumes the Build with "The user dismissed your plan change. The plan stays as it is.", and the Build finishes its plan as written |
| 62 | After Switch to Plan, Claude Code 2.1.345 calls its earlier "Discuss" answer wrong, though the Plan prompt explains the switch (MF1) | [ADR-0012][adr12]; live-session checklist §11.2 LCR2; [traps](engineering/traps.md) | M5 | Verified (2026-12-12, §12.4 and §12.7 LCR2): Switch to Plan sends the fixed first message, and the agent keeps what it said in Discuss |
| 63 | The setup command's help and confirmation name only Build worktrees; it also runs for scratch worktrees (MF2) | [ADR-0017][adr17]; live-session checklist §11.2 U1 | M5 | Verified (2026-12-12, §12.7): the help line and the confirmation name Build and scratch worktrees |
| 64 | The Plans pane reads "Paused · 0/n" for the first seconds of a Build (MF3) | live-session checklist §11.2 PC1 | M5 | Verified (2026-12-12, §12.7 PC1): fixed in plan B; from Start Build the pane reads "Starting…", then "Building · 0/3", never "Paused" |
| 65 | Nothing shows that a planner waits for the user's answer during a plan change; the Build's line says it waits for the revision (MF4) | [ADR-0018][adr18]; live-session checklist §11.2 PC2, PC5; [traps](engineering/traps.md) | M6 | Open: with notifications (row 20) |
| 66 | After a revision is approved, the pane still shows "The Build agent's proposal" (MF5) | [ADR-0018][adr18]; live-session checklist §11.2 PC4 | M5 | Verified (2026-12-12, §12.7 PC4): fixed in plan B; the proposal shows while its revision waits and is gone after approval |
| 67 | After proposing, a Claude Code Build agent tells the user to resume its session, though Lokkit restarts it on approval (MF7) | [ADR-0018][adr18]; live-session checklist §11.2 PC5 | M5 | Verified (2026-12-12, §12.7 PC5): a Claude Code Build agent says "Once you decide, Lokkit restarts this session and I'll carry on" |
| 68 | An empty `staging` folder stays under `~/.lokkit/worktrees/<project key>/` after the scratch worktrees go (MF9) | [ADR-0017][adr17]; live-session checklist §11.2 SC5 | M5 | Verified (2026-12-12, §12.7 SC1): no `staging` folder is left after a preparation or after the scratch worktree goes |
| 69 | The planner prompt doesn't say that the decisions index is generated at the commit, so a plan may check it too early (MF10) | [ADR-0009][adr9]; live-session checklist §11.2 M1; [traps](engineering/traps.md) | M5 | Verified (2026-12-12, §12.7): the Plan prompt and template say Lokkit rebuilds the index at each commit and that gates use `docs_check` |
| 70 | OpenAI's terms for an app driving Codex through `app-server` with a ChatGPT login | [ADR-0021][adr21]; M7 plan, risk R5 | before anyone else uses Lokkit | Open |
| 71 | Codex doesn't ask through `item/tool/requestUserInput`: it asks in an agent message, then waits until the turn times out (P7-codex) | [ADR-0021][adr21]; `spike/chat/CHECKLIST.md`, P7; live-session checklist §19.0 | M7 task 19 (§14.4) | Verified (2026-12-17, §19.7 R71a–R71f), fixed in `f77f90e`: Codex 0.175 asks through `request_user_input_async`, an agent message with `delivery: "async"` and a `questions` list, then sleeps. Lokkit shows it as a question card (Home: "Asking you"), and an answer ends the sleeping turn and goes as the next turn, with no "Stopped.". Seen on 2026-12-16 (§19 W3) before the fix: no card and no "Asking you" row |
| 72 | Whether Claude in Chrome can appear in an SDK session: the SDK has no `--no-chrome`, and no probe covered it | [ADR-0021][adr21]; [traps](engineering/traps.md) | M7 task 19 | Open |
| 73 | One session per agent in the packaged app, and the rest of §14 | [ADR-0020][adr20]; live-session checklist §14 | M7 task 19 | Open: one session per agent ran in the packaged app (§14.11, §14.12); the steps the M7 entry lists as left are deferred |
| 74 | Approve Build with the planner's suggested model reaches the native confirmation, which names that model (§17 BS1 stopped at the cap of 3 open Builds) | [ADR-0026][adr26]; live-session checklist §17.4 BS1 | M8c review | Verified (2026-12-16) by hand: on the dev build at `927d579`, the planner's Haiku · low prefilled the selects, Approve Build's native confirmation named the model and effort, and the Build ran on Haiku · low (§17.4 BS1) |
| 75 | A user's Stop of a planner counts as its reply: Home's row moves to the bottom as "Replied" and the planner "replied" notification and announcement go out (`sessions.ts` reads any working-to-idle change in Plan as a reply) | [ADR-0029][adr29]; live-session checklist §19.0 | M9b review | Verified (§19.5 R75a–R75c), fixed in `bea048c` |
| 76 | Start Home's "Open work" can't show a planner: closing Home selects the next live tab, and Start Home shows only with nothing selected (§19 W10) | [ADR-0029][adr29]; live-session checklist §19.3 W10 | M9b review | Verified (§19.5 R76), fixed in `da0dcf8` |
| 77 | A stopped turn in a session's own tab reads like an ending one: its status region says "Agent replied", and a question card the Stop withdrew keeps its options and Submit | live-session checklist §19.5 | M9b re-check | Verified (§19.6 R77a–R77d), fixed in `68c3dbd` |

## Later (not scheduled)

- Linux and Windows. Each repeats the M0 checks.
- Whether the name is clear on GitHub, trademarks and a domain ([Overview](Overview.md#open-questions)).
- What Apple signing actually costs ([Overview](Overview.md#open-questions)).
- Evidence for public claims: the `pi-extensions` bench pilot is unrun ([Overview](Overview.md#open-questions)).
- Post-v1 product scope: the Later list in the [Overview's v1 scope](Overview.md#v1-scope).
- A clean install on a separate macOS account or a clean machine, with no Pi. M6 checks it in a fresh home folder on this Mac only (your decision of 2026-12-12). Run it before anyone else installs Lokkit, with publishing.
- Publishing: the npm package and the app download. M6 builds local artifacts only.
- Out of M7's scope (2026-12-14): turn-end notifications for Discuss and Plan, attachments and images, a model picker, slash commands. Linux and Windows are above.
- A legal review of the Agent SDK and app-server routes before wider distribution ([ADR-0021][adr21]).
- Out of M8c's scope (2026-12-16): agent-drawn UI in any chat with OpenUI; `@openuidev/react-ui` in place of `Chat.tsx`, which would need its own probes and possibly a CSP decision ([ADR-0027][adr27]).
- Upstream, not Lokkit's (2026-12-16): Pi's own plan template (pi-extensions) has the same wildcard Definition of Done line that `check_plan` refused in Lokkit's copy, and Pi's `validate_docs_tags` rejects it too.

## Related

- [Overview](Overview.md)
- [Architecture](engineering/architecture.md)
- [Invariants](engineering/invariants.md)
- [Decisions](engineering/decisions/README.md)

[adr2]: engineering/decisions/ADR-0002-users-sign-in-to-their-own-agents.md
[adr3]: engineering/decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md
[adr4]: engineering/decisions/ADR-0004-builds-run-in-their-own-worktree.md
[adr5]: engineering/decisions/ADR-0005-lokkit-commits-after-per-task-review.md
[adr6]: engineering/decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md
[adr7]: engineering/decisions/ADR-0007-workflow-content-and-skills.md
[adr9]: engineering/decisions/ADR-0009-engineering-docs-module-and-cli.md
[adr10]: engineering/decisions/ADR-0010-pi-docs-compatible-format.md
[adr11]: engineering/decisions/ADR-0011-app-shell-and-ui-stack.md
[adr12]: engineering/decisions/ADR-0012-discuss-to-plan-by-resume-relaunch.md
[adr13]: engineering/decisions/ADR-0013-codex-agent-tools-limited-by-sandbox.md
[adr14]: engineering/decisions/ADR-0014-state-in-app-data-reached-over-unix-socket.md
[adr15]: engineering/decisions/ADR-0015-threads-notes-resume-and-relink.md
[adr16]: engineering/decisions/ADR-0016-builds-run-straight-through-review-at-merge.md
[adr17]: engineering/decisions/ADR-0017-scratch-worktrees-for-discuss-and-plan.md
[adr18]: engineering/decisions/ADR-0018-plan-changes-mid-build-through-a-planner-revision.md
[adr20]: engineering/decisions/ADR-0020-local-distribution-fuses-and-start-up-path.md
[adr21]: engineering/decisions/ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md
[adr22]: engineering/decisions/ADR-0022-full-access-except-lokkits-app-data-folder.md
[adr23]: engineering/decisions/ADR-0023-a-server-process-owns-lokkits-state-and-agents.md
[adr24]: engineering/decisions/ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md
[adr25]: engineering/decisions/ADR-0025-code-mode-edits-the-users-checkout-without-a-build.md
[adr26]: engineering/decisions/ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md
[adr27]: engineering/decisions/ADR-0027-lokkit-draws-agent-proposals-with-openui.md
[adr28]: engineering/decisions/ADR-0028-home-is-a-coordinator-conversation.md
[adr29]: engineering/decisions/ADR-0029-home-shows-lokkit-written-rows-for-planners-and-builds.md
[adr31]: engineering/decisions/ADR-0031-conversations-and-the-checkout-claim.md
[adr32]: engineering/decisions/ADR-0032-a-conversation-offers-to-commit-its-own-edits.md
[adr33]: engineering/decisions/ADR-0033-messages-carry-attachments-as-paths.md
[adr34]: engineering/decisions/ADR-0034-skills-and-lokkit-objects-in-a-message.md
[adr35]: engineering/decisions/ADR-0035-native-agent-commands-and-personal-snippets.md
[adr36]: engineering/decisions/ADR-0036-lokkit-reopens-the-last-project-and-the-page-opens-one-by-key.md
[adr37]: engineering/decisions/ADR-0037-first-launch-sets-up-agents.md
[live]: checklists/live-sessions.md
[m0]: ../spike/m0/CHECKLIST.md

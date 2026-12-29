---
id: ADR-0044
title: Lokkit runs the test command before a merge ordered ahead
status: Active
date: 2026-12-28
readWhen: touching the test command, runSetup, Builds.runTests or closeTests, actions.ts' mergeOrdered, Orders.testing, ORDER_BUILD_READY or ORDER_BUILD_READY_TESTED, merge_build's tests argument, the order line's tests phase, or rules 4 and 5
---

# ADR-0044: Lokkit runs the test command before a merge ordered ahead

## Decision

- **A test command per project,** set in Settings → Builds: one line of at most 2,000 characters, saved in `state.json` (version 8) after a native dialog that shows it, as the setup command is. No tool reaches the setter.
- **When it runs:** only before a merge the user ordered **ahead**, on the commit the conversation checked. "Merge it" on a finished Build and the Merge button never run it. Without a test command nothing changes: the conversation runs the tests and says `tests: "passed"` ([ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md)).
- **The conversation still checks the Build.** Its wake is `ORDER_BUILD_READY_TESTED`: read every change against the plan, and leave the tests to Lokkit. `merge_build`'s `tests` is ignored, and a task marked unverified still stops the order.
- **The run** (`Builds.runTests`): after `merge_build` has answered "Lokkit is running the tests, then merging it.", and before the wait for the checkout, so the checkout stays free. The Build's session ends first, and Resume is refused meanwhile (rule 5).
- **One runner.** `runSetup` runs both commands: `/bin/sh -c`, `childEnv`, its own process group, 10 minutes at most, the last 4 KiB of output. It takes an `AbortSignal`, and answers once nothing of the group is left.
- **Only exit code 0 goes on,** to the merge of ADR-0042 with every check it has. Anything else stops the order: "The test command failed (exit ‹code›)", "The test command took longer than 10 minutes" or "Lokkit couldn't run the test command". The conversation gets a failed command row with the end of the output, as plain text.
- **What ends a run:** Cancel order, `stop_order`, a newer order, Discard, the user's own Merge, Request changes, a commit that moved, and quitting. Merge, Discard and Request changes wait until the process group is gone before they touch the worktree. Quitting leaves the order open. If the user's own Merge ends the run and is then refused, the order stops, so it doesn't hang.
- **It shows.** The order line has a `tests` phase, "Lokkit is running the tests before it merges", and a run counts as work for Keep the Mac awake ([ADR-0043](ADR-0043-settings-is-one-page-reached-by-the-projects-key.md)).

- **Amended on 2026-12-29 by [ADR-0048](ADR-0048-builds-ordered-ahead-merge-one-at-a-time.md):** the tests run on the Build brought up to date with its base branch, so on the combined code. If the branch moves meanwhile, that run counts for nothing and the Build is updated, checked and tested again.

## Why

- For orders, Peter first chose that the orchestrator runs the tests. Tests that open a browser or an Electron app can fail inside an agent's sandbox, and those projects could never merge ahead. Peter approved this change, and the new words of rules 4 and 5, on 2026-12-28 ([RULES.md](../../design/reference/settings/RULES.md)).
- An exit code Lokkit read itself is worth more than an agent's word that the tests passed.
- Rejected: running it before every merge. For the Merge button and "merge it", the user decides on a finished Build they can look at.
- Rejected: holding the checkout, or the Build's queue, while the tests run. Either would block the user's conversations or the Review tab for up to 10 minutes.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 4 and 5), `architecture.md` (Orders), `traps.md`
- `docs/design/components/Settings.md` (Builds), `OrderLine.md`, `Chat.md`

Code:

- `src/app/main/builds.ts` (`runSetup`, `runTests`, `closeTests`), `actions.ts` (`mergeOrdered`, `#testsPass`, `setTestCommand`), `orders.ts` (`testing`, `tested`, `changed`), `policy.ts` (`ORDER_BUILD_READY_TESTED`, `OrderPhase`), `sessions.ts` (`postFailedTests`), `store.ts` (version 8), `api.ts`, `src/mcp/tools.ts`
- `src/app/renderer/Settings.tsx`, `OrderLine.tsx`, `work.ts` (`tabReport`), `app.css`

Evidence:

- `builds.test.ts`: "the test command runs in a finished Build's worktree at its commit: exit 0 passes; an exit code, the time limit and a command that can't start each fail with their reason and the output's end"; "a test run ends with its whole process group before a signal, Request changes, Merge, Discard or quitting goes on, and Review opens meanwhile".
- `actions.test.ts`: "an order given ahead with a test command: Lokkit runs it on the checked commit with the agent gone and the checkout free, and exit 0 goes on to the merge"; "Cancel order, stop_order, Discard, the user's Merge, Request changes, a moved commit and quitting each end the tests and their processes, and the order merges nothing"; "the test command never runs for \"merge it\" on a finished Build, the Merge button, an unverified task, or a wrong commit; without one the agent's tests still count".
- `orders.test.ts`: "with a test command an order given ahead gets the wake that leaves the tests to Lokkit; its phase is tests while they run, and any end or a moved commit ends them".
- `api.test.ts`: the "Orders T15" end-to-end test, run once with a test command.
- `test/ui/composer/settings.js` and `orders.js`: the field, the order line and the failed row, in Chromium on fixtures.
- Not checked yet: a run in the real app (checklist §37).

## Consequences

- Good: a project whose tests need a browser or an app window can be merged ahead.
- Bad/risk: the command runs outside any sandbox, with the user's rights, on code the user hasn't read. The Build's agent had the same rights while it wrote that code.
- Bad/risk: a test that leaves files git doesn't ignore stops the merge it passed for ([traps](../traps.md)).
- Bad/risk: a process that leaves the command's process group outlives it.
- Bad/risk: the Build's session ends when the tests start, so after a failure the Build is resumed by Request changes or Resume.

## Read when

- touching the test command, the runner it shares with the setup command, an ordered merge, or rules 4 and 5

## Supersedes

- None. Amends [ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md): who runs the tests before a merge ordered ahead.

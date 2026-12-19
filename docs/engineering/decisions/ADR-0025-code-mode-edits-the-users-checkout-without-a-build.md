---
id: ADR-0025
title: Code mode edits the user's checkout without a Build
status: Superseded
date: 2026-12-15
readWhen: touching Code mode, its prompt, codeLive, Switch to Code, or the merge and docs-setup guards; adding a mode; changing what runs in the project's checkout
---

# ADR-0025: Code mode edits the user's checkout without a Build

> 2026-12-19, approved by the user with the M10a plan ([ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md)): Superseded. Conversations replace Code; the original decision below is historical.

## Decision

- **Code is a fourth mode** (M8b, 2026-12-15). A window may start it or resume it (`START_MODES`), with either agent. The agent runs in the project's checkout with the Code prompt (`src/app/prompts/code.md`): make the small change asked for, check it, never commit, push, switch branches or rewrite history, and suggest Plan for larger work. `MODES` stays the planner modes, so a Build's plan change never goes to a Code thread.
- **One live Code session per project checkout.** Start, resume and a switch each check `Sessions.codeLive` with no `await` before the session is held, so two can't both pass. The refusal says: "A Code conversation is already running in this project. Close it first." A Code session whose agent has exited no longer counts.
- **Lokkit never commits what a Code session changed.** Sessions runs no git. The user reviews the changes and commits them with git.
- **Build merge and docs setup are refused while a Code session is live in the project**, checked before the native dialog and again after it. A Code session's uncommitted changes also stop a merge through the existing check, whose message now says a Code conversation may have made them.
- **Switch to Code** (`session:switch { id, mode: "code" }`) from Discuss or Plan is a fresh session with the handoff ([ADR-0024](ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md)), with the same agent, model and effort. Code never switches to Discuss or Plan, and a Build is never Code. A Code session may change agent and stays Code.
- **Only a user action in Lokkit's UI starts Code or switches to it** (rule 1). No relay tool and no agent message can, and no tool handler changes a session's mode.

**Amended for M8c (2026-12-16; [ADR-0026](ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md)):**

- A Code session may propose a new Plan conversation (`NewThread` with mode `plan`), another agent or a model; the user's click starts or changes it. A Code session still never switches to Discuss or Plan.

**Amended for M9a (2026-12-16, approved by the user with the M9a plan; [ADR-0028](ADR-0028-home-is-a-coordinator-conversation.md)):**

- A Home session also edits the project's checkout, under Code's rules: it changes files and never commits. Home and Code share the one-writer rule: at most one live Home per project, Home is refused while Code is live, and a Code start, resume or Switch to Code is refused while a Home is live ("Home already edits this checkout. Ask it there, or close Home first."). The checks sit with no `await` before the session is held, as `codeLive`'s do.
- The merge and docs-setup guard now also refuses while a Home is starting, working or waiting, before the native dialog and again after it. After the second check Lokkit holds the checkout until the merge or setup ends (released in `finally`); while it is held, a message to Home or Code is refused with a notice, and a Home or Code start is refused.

## Why

- Small changes (a rename, a label, a one-file fix) don't need a plan, a worktree and a review. The user wants to make them in a conversation and commit them themselves.
- One Code session per checkout keeps two agents from writing the same files, as rule 5 already does for a Build worktree.
- A merge or docs setup writes the checkout too. Refusing them while Code is live keeps Lokkit's own writes from mixing with edits the user hasn't reviewed.
- **Evidence:**
  - **Probe P18, 2026-12-15** (`spike/chat/CHECKLIST.md`): with the draft Code prompt, both agents edited a file in a temp git project and made no commit. `code.md` keeps the draft's rules.
  - **Tests:**
    - `sessions.test.ts`: two Code starts at once (one refused); a Code resume refused while another is live and allowed after it closes; Switch to Code; Code to Plan refused; Sessions runs no git.
    - `actions.test.ts`: merge and docs setup refused while Code is live, before and after the dialog, and allowed after it closes.
    - `policy.test.ts`: the Code prompt choice and `parseSwitch`.
    - `tools.test.ts`: no tool handler changes a session's mode.

## Rejected

- **A worktree per Code conversation.** That is a Build without the plan: the user would still need a merge to see the change in their checkout. Code is for changes the user wants in front of them now. Larger work goes through Plan and a Build.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1, 2, 4 and 5)
- `docs/engineering/architecture.md`
- `docs/engineering/conventions.md`
- `docs/engineering/traps.md`
- `docs/design/components/SessionPanel.md` and `docs/design/components/ThreadList.md` (M8b sections)

Code:

- `src/app/prompts/code.md`
- `src/app/main/server.ts` (the Code prompt)
- `src/app/main/policy.ts` (`START_MODES`, `parseStartRequest`, `parseSwitch`, `switchMenuItems`)
- `src/app/main/sessions.ts` (`codeLive`, `start`, `resume`, `switchSession`)
- `src/app/main/actions.ts` (the merge and docs-setup guards)
- `src/app/main/builds.ts` (the merge's uncommitted-changes message)
- `src/app/main/main.ts` (File → New Session, the Session menu, the Switch… menu)
- `src/app/renderer/SessionPanel.tsx`, `src/app/renderer/App.tsx`, `src/app/renderer/app.css`, `src/app/renderer/tokens.css`

## Consequences

- Good: a small change takes one conversation, with no plan, worktree or review.
- Good: Lokkit's own writes to the checkout (merge, docs setup) never mix with a Code session's unreviewed edits.
- Bad/risk: Code mode skips review at merge. Only the user starts it, Lokkit never commits its edits, and the user reviews them with git.
- Bad/risk: uncommitted Code edits block a Build's merge until the user commits or stashes them.

## Read when

- touching Code mode, its prompt, `codeLive` or Switch to Code
- changing the merge or docs-setup guards
- adding a mode, or anything else that runs in the project's checkout

## Supersedes

- None. Amends [ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md) (Code is told to change the checkout) and [ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md) (merge is refused while Code is live).

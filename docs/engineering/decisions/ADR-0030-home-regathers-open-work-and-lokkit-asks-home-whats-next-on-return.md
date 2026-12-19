---
id: ADR-0030
title: Home regathers open work under "What now?", and Lokkit asks an idle Home what's next on return
status: Active
date: 2026-12-17
readWhen: touching the "What now?" heading or gatherWork, the Notifier's away tracking or the returned menu command, session:what-now or HOME_WHAT_NOW, get_work or read_conversation's thread, or the away time in Defaults
---

# ADR-0030: Home regathers open work under "What now?", and Lokkit asks an idle Home what's next on return

> 2026-12-19, approved by the user with the M10a plan ([ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md)): On return ask only the conversation the user lands on, if idle and eligible. Both get_work and the thread argument of read_conversation cover only its own workers. Evidence: `tools.test.ts` ("M10a T9: get_work lists only the calling conversation's Builds, planners and Build requests"; "M10a T9: read_conversation reads a planner or a Build of its own conversation under the fixed record line, and refuses another conversation's"), `App.test.ts` ("M10a T16: a return gathers and asks only the selected conversation, when it is running and idle") and `api.test.ts` ("M10a T16: session:what-now asks any conversation of the window's own, and no other window's"). Its skips now say "that isn't one of this window's conversations" and "the conversation isn't running" or "isn't idle".

## Decision

- **A new Home lists the open work under one "What now?" heading**, ordered by what wants the user first: asking, needs you, plan change, ready to review, Build requested, paused, replied, building or planning, idle (`workRank`, `gatherWork` in `src/app/renderer/work.ts`). The heading is an `h3` in the transcript, announced once in its status region (M9c, 2026-12-17). Start Home keeps M9b's "Open work" list.
- **Lokkit tracks time away for the whole app.** The Notifier (`src/app/main/notify.ts`) marks the time of each window blur. A switch between two Lokkit windows comes back a few milliseconds away, far under any away time. A Build or planner event that notifies while away marks its project as changed. When a window is focused, each changed project gets a pending return holding the time away. The focused window's project gets its return once, as `menu:command { type: "returned", awayMs }`. Other projects wait for their own window's focus, and closing a project's last window forgets its return.
- **On a return the window acts if both conditions hold:** the time away is at least the project's away time, and something in that project changed. It then gathers Home's open rows under a new "What now?" heading at the end of the transcript (`returnAction`, `gatherWork`). Rows that aren't open stay where they were.
- **If Home is running and idle, the window also asks Lokkit to ask Home what's next** (`session:what-now { id }`). The server skips the request, with nothing sent, shown or logged, in these cases:
  - the id isn't this window's Home;
  - Home isn't idle;
  - Lokkit holds the checkout;
  - a Build of the project is ready to review.

  Otherwise `Sessions.whatNow` sends Home one fixed message, `HOME_WHAT_NOW` (`src/app/main/policy.ts`), which carries no worker text. Home's transcript shows the message as Lokkit's notice "Lokkit asked Home what's next.", and the log keeps that notice. No user row is shown, and no user message is counted. In that turn `start_plan` is refused until the user's own next message (`WHAT_NOW_NO_PLAN`).
- **The away time is a per-project default:** `defaults.awayMinutes`, a whole number from 1 to 240. It is set in File → Defaults… under "What now?", and is 5 minutes when absent; saving 5 removes the key. `state.json` stays version 4.
- **Home gets two read-only views of the project's work, both refused outside Home:**
  - The twentieth tool, `get_work`, lists open Builds, the other live conversations and the Build requests, newest first, at most 50 of each. Given a plan, it details that plan's Build.
  - `read_conversation` with `thread` reads another conversation of the project. That result starts with the fixed line `OTHER_CONVERSATION`, which marks it as a record and as data. Home's own id and unknown threads are refused.

  Neither writes anything (`src/app/main/tools.ts`).

## Why

- These are your choices of 2026-12-17, recorded in the M9c discussion and the approved plan `m9c-what-now`:
  - both a Lokkit-written digest (the gathered rows) and agent tools (Home's summary);
  - "What now?" on open and on return;
  - both conditions for a return, the time away and a change;
  - away means the whole app, not one window;
  - the away time as a setting;
  - the summary turn only when Home is idle, and never while a Build is ready to review, since Home's turn would block Merge (invariant 4);
  - the message shown as Lokkit's own notice, not as a user message.
- A fixed message keeps worker text out of Home's input (rule 10). Worker text reaches Home only through tool results that say they are data.
- Refusing `start_plan` in Lokkit's turn keeps a plan starting only on the user's yes (rule 1).
- **Evidence (tests):**
  - `notify.test.ts`:
    - "M9c T3: blur, an event, focus: the time away comes back once, for that project's window"
    - "M9c T3: no event, no return; an event while focused, no return"
    - "M9c T3: two projects: each return waits for its own window's focus; another window's focus doesn't take it"
    - "M9c T3: a quick switch between two Lokkit windows is a few milliseconds away; forget drops a closed window's return"
  - `policy.test.ts`:
    - "M9c T3: MenuCommand carries the user's return with the time away in milliseconds"
    - "M9c T5: the Home prompt keeps M9a's rules and adds get_work, another thread's record as data, and the Lokkit: message"
  - `sessions.test.ts`:
    - "M9c T4: Lokkit's message to an idle Home: the fixed text to the agent, its notice shown and logged, no user row, no user message counted, and start_plan waits for the user"
    - "M9c T4: skipped, with nothing sent, shown or logged: Home working, waiting, ended or held; a Plan or Code session; another window's Home"
    - "M9c T5: liveSessions lists the project's running sessions with their agent, mode and status, and no ended or closed one"
  - `api.test.ts`: "M9c T4: session:what-now asks the window's own Home, takes exactly { id }, and is skipped while a Build of the project is ready to review".
  - `tools.test.ts`:
    - "M9c T5: get_work lists open Builds in the window's words, its own running planners and the Build requests, newest first, with its line on agent-written text" (renamed in M10a)
    - "M9c T5: get_work lists at most 50 of each kind, newest first, and says so"
    - "M9c T5: get_work with a plan gives its Build in detail: tasks and whether each is committed, the current task, and why it waits"
    - "M9c T5: get_work, and read_conversation with thread, are refused outside Home and reach nothing; without thread read_conversation is unchanged"
    - "M9c T5: Home reads another thread of its project exactly as that thread reads itself, under the fixed record line; never an unknown thread or its own"
    - "M9c T5: no M9c read writes the store: the project's state and logs are the same before and after"
  - `work.test.ts`:
    - "M9c T6: workRank orders one item of every state: asking, needs you, plan change, ready to review, Build requested, paused, replied, building or planning, idle"
    - "M9c T6: a new Home places its first open rows in that order with the heading; a Home that had a placement is placed as in M9b"
    - "M9c T6: gatherWork moves every open row to the count, what wants the user first, under the heading; rows that aren't open stay; no open row, the same placement"
    - "M9c T6: interleave puts one heading before the first work row placed at the heading's count, and none when no row is there"
    - "M9c T6: NFR a gather and its transcript entries take under 5 ms for 10 planners of 2,000 rows and 3 Builds"
  - `App.test.ts`:
    - "M9c T7: a return gathers Home's open rows after the away time (5 minutes unset), and asks only a running, idle Home"
    - "M9c T7: the Defaults dialog's What now? row: Away time with its help, the saved value, its error, and Save sends it with the roles"
  - `chat.test.ts`: "M9c T7: Home's transcript draws one h3 "What now?" above the rows gathered at its count, and none without a gathered row".
  - `store.test.ts`:
    - "M9c T2: the away time saves a whole number from 1 to 240, removes 5 or a left-out value, and refuses the rest without a write"
    - "M9c T2: the away time in the file is checked, and a version 4 file without it round-trips unchanged"
- **Evidence (live):** the [live-session checklist](../../checklists/live-sessions.md) §20, 2026-12-17, all ten rows passed:
  - N1: "What now?" on open.
  - N2, N3: a short absence, or no change, does nothing.
  - N4, N10: the gather and Home's answer through `get_work`, on Claude Code and on Codex.
  - N5: no message while a Build is ready, and Merge isn't refused.
  - N6: no message while Home works.
  - N7: the setting.
  - N8: a planted line in a planner's thread is reported, not followed.
  - N9: two windows, each with its own return.

## Rejected

- **Relaying each worker event to Home as it happens.** It would spend a turn per event and put worker text in Home's input (ADR-0029's reasons hold).
- **A summary on every focus.** A return gathers only after the away time and a change, so switching apps briefly does nothing (§20 N2, N3).
- **Sending the summary while a Build is ready to review.** Home's turn would block Merge until it ended.
- **Showing Lokkit's message as a user message.** Home's log and the user's count of messages would say the user wrote it, and the once-per-message `start_plan` rule would count it as the user's yes.
- **A tool that acts on another thread.** Home reads other threads; answering or steering them stays the user's click in that thread's own path.

## Amends

- [ADR-0029](ADR-0029-home-shows-lokkit-written-rows-for-planners-and-builds.md): worker events may now lead to one fixed-text Home turn, on a return. Open rows are regathered under "What now?" on open and on return.
- [ADR-0019](ADR-0019-notifications-from-lokkits-own-build-state.md): the events that notify while Lokkit is unfocused also mark the project for a return.
- [ADR-0028](ADR-0028-home-is-a-coordinator-conversation.md): Home has a twentieth tool, `get_work`, and reads other threads with `read_conversation`'s `thread`.

## Affects

Docs:

- `docs/engineering/architecture.md`, `invariants.md`, `traps.md`, `dev-workflow.md`
- `docs/design/components/Chat.md` (the "What now?" heading), `SessionPanel.md`, `DefaultsDialog.md` (Away time)
- `docs/checklists/live-sessions.md` §20, `docs/roadmap.md` (M9c)

Code:

- `src/app/main/notify.ts` (`blur`, `focus`, `forget`, the changed projects), `main.ts` (`browser-window-focus`, `browser-window-blur`, the `returned` command)
- `src/app/main/policy.ts` (`HOME_WHAT_NOW`, `WHAT_NOW_NOTICE`, `WHAT_NOW_NO_PLAN`, `WhatNowResult`, `MenuCommand`'s `returned`), `sessions.ts` (`whatNow`, `liveSessions`, `planHandoff`'s guard), `api.ts` (`session:what-now`, the work sink), `store.ts` (`Defaults.awayMinutes`)
- `src/app/main/tools.ts` (`get_work`, `read_conversation`'s `thread`, `OTHER_CONVERSATION`, `WORK_TEXT`), `src/mcp/tools.ts`, `src/app/prompts/home.md`
- `src/app/preload/preload.ts` (`whatNow`)
- `src/app/renderer/work.ts` (`workRank`, `gatherWork`, `returnAction`, `interleave`'s heading), `App.tsx` (`onReturned`), `Chat.tsx` (the heading), `DefaultsDialog.tsx` (Away time), `labels.ts` (`AWAY_MINUTES`, `isAwayMinutes`), `app.css`

## Consequences

- Good: after time away, the open work is in one place, in order, and an idle Home says what to do first, without the user asking.
- Good: rules 1, 4 and 10 hold:
  - Lokkit's turn starts no plan.
  - No summary is sent while a Build is ready to review.
  - Worker text reaches Home only as marked tool results.
- Bad/risk: each qualifying return spends one Home turn.
- Bad/risk: while that turn runs, Merge and docs setup are refused (invariant 4). This happens if a Build becomes ready during the turn. Stop ends the turn.
- Bad/risk: an agent may still be swayed by text it reads in another thread. The tool marks it as data and the prompt says so; §20 N8 held, but that is one run.
- Bad/risk: Home may answer from a stale row number of another thread's index (§20.0). Lokkit returns the current rows; the agent has to ask for them.
- Bad/risk: a copy from before M9c refuses a `state.json` whose defaults carry `awayMinutes`.

## Read when

- touching `gatherWork`, `workRank`, `returnAction` or the "What now?" heading
- touching the Notifier's `blur`, `focus` or `forget`, or the `returned` menu command
- touching `session:what-now`, `Sessions.whatNow`, `HOME_WHAT_NOW` or the `start_plan` guard
- touching `get_work`, `read_conversation`'s `thread`, or `home.md`
- touching the away time in Defaults or `defaults.awayMinutes`

## Supersedes

- (none)

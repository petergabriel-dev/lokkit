---
id: ADR-0029
title: Home shows Lokkit-written rows for every planner and Build, from the window's own state
status: Active
date: 2026-12-16
readWhen: touching Home's work rows (work.ts, Work.tsx, the Transcript's work prop, StartHome's Open work), the mirrored question card, the Approve Build card or ApproveBuild's Agent select, build:approve's cli, planner notifications, or menu:context
---

# ADR-0029: Home shows Lokkit-written rows for every planner and Build, from the window's own state

> 2026-12-19, approved by the user with the M10a plan ([ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md)): Rows show only the workers started by this conversation. Each conversation keeps its own placement across selections. Evidence: `work.test.ts` ("M10a T16: workItems keeps only the conversation's own planners, Builds and Build requests"; "M10a T16: each conversation has its own placement: switching away and back moves no row"; "M10a T16: NFR under 5 ms for 10 planners of 2,000 rows and 3 Builds, for one conversation of two") and `App.test.ts` ("M10a T16: a return gathers and asks only the selected conversation, when it is running and idle"). Row 76's test now reads "M9b row 76, M10a T12: a closed conversation stays selected as its saved row; a Build stays selected; another tab hands over to its neighbour"; "M9b T8: Start Home lists open work…" was removed with Start Home, and the two "M9b T4" Switch to Plan tests with Discuss.

> 2026-12-20, approved by the user with the M10b plan (`m10b-window`, 2026-12-19): **Rows reply, and workers open in a modal.**
> - **Reply** on every worker row that hasn't ended. It goes to the worker's own session: `session:send` while the worker runs. Otherwise it resumes the closed planner or paused Build with the text as its one first message (`thread:resume` / `build:resume`'s optional `message`, checked as `session:send` checks text). The conversation's agent gets nothing. A failure keeps the text with the reason. A row the user answered reads "answered" until its attention changes.
> - **Rows move only for what needs the user.** That is asking, Build needs you, a plan change or revision, ready to review, or a Build request. Replied and paused update in place. While the conversation's turn runs, a new row waits and a row that turns to need the user is held, then both go after the turn's last row. "needs you ↓" shows when one is out of view.
> - **The WorkerModal** (one native `<dialog>`). Open, Open review, Read the plan, Show changes and the library's links open a worker in it, never in the centre. A planner gets Chat, Plan and Notes; a Build gets Chat, Plan & tasks and Review. A worker that isn't running shows its saved log through the read-only `thread:log`. Its header has Stop, Resume and Discard (Discard keeps its native confirmation), plus an info-only "N others need you" bubble. F6 and ⇧F6 do nothing while it is open.
> - **Approve revision… and Dismiss** are on a Build row while a revision waits; Approve revision… keeps main's confirmation. **Approve Build** leaves the Plans pane: it is on the row's card and the modal's Plan tab, through the same confirmation. Plans and notes is a read-only library.
> - **Still never on a row:** Merge and Discard. Merge is only in the Review tab after the review (rule 4).
>
> Evidence: `work.test.ts` ("M10b T4: needsYou is asking, needs you, plan change…"; "M10b T4: during the conversation's turn a new row waits…"; "M10b T4: an answered row leaves the count…"); `chat.test.ts` ("M10b T7: a Build row: …Approve revision…, Show changes and Dismiss on a plan change"; "M10b T7: the Reply box…"; "M10b T7: no work row has a Merge, Discard or Resume control…"); `sessions.test.ts` ("M10b T2: a Reply resumes a closed thread or a paused Build with the user's text as its one first message"); `policy.test.ts` ("M10b T2: thread:resume and build:resume take an optional message…"); `api.test.ts` ("M10b T3: thread:log reads a saved thread's log for its own project only, and nothing else"); `WorkerModal.test.ts` (M10b T9, T10); `App.test.ts` ("M10b T11: Reply sends to a running worker's own session, else resumes it…"; "M10b T11: a worker never takes the centre…"; "M10b T11: F6 and ⇧F6 do nothing while the WorkerModal is open"). The M9b statements "No row has … Resume or Approve revision" and "a Build row opens its thread" are superseded by this amendment. Live: §22 of the live-session checklist, WN1–WN15, not run yet.

> 2026-12-23, asked for by the user (§28.2, L39): **a planner's question stays on its row until that question ends.** A question is pending while its session is `waiting` and its row has no answer and no other end. A message typed in the planner's Chat tab since doesn't end it: that message waits behind the question. This replaces "after the last user row" and "no driver says a question was withdrawn", below: since L19 the drivers say how each question ends (`settled`). Evidence: `work.test.ts` ("L39: a planner whose question is open still needs the user after a message typed in its Chat tab, and its row doesn't move; answered, it leaves").

## Decision

- **Lokkit writes one live row in Home's transcript per planner (a Plan session) and per Build** (M9b, 2026-12-16), and one card per draft plan a planner asked to build that isn't a Build's revision. The window derives them from its own sessions, chats and project state (`src/app/renderer/work.ts`): no server request, no agent text read as an instruction. A row is placed after Home's last row when it first appears and updates in place; it moves to the bottom only when it turns to something that wants the user (needs you, plan change, a revision waiting, ready to review, paused, asking, replied, a new build request). A task done never moves it. Ended work (merged, discarded, a closed planner) stays where it is with its final state. The Start Home view lists the same open work; closing Home selects nothing, so it shows even while planners run (`selectionAfterClose`, §19 row 76, 2026-12-16).
- **The rows are UI only.** They are never logged, never sent to Home's agent, and never wake it. Home's agent gets no new tool; the nineteen MCP tools are unchanged. A reload or a new Home lists only open work, after Home's first row.
- **A planner's pending question is mirrored, not relayed.** Its row shows the question as the same `QuestionCard` its thread shows, and an answer there goes through the window's existing `session:answer` with the planner's own session id. A question is pending only while its session is `waiting` and the question row has no answer after the last user row; no driver says a question was withdrawn.
- **Approve Build is offered in Home**, on the request's card, through one `ApproveBuild` control shared with the Plans pane. It has an Agent select (the signed-in agents plus the one requested, starting on the request) before the Build model and effort selects. `build:approve` may carry `cli`; the chosen agent replaces the planner's request in both reads of the preflight, its saved list checks the model, the native confirmation names it, and the Build records it. Without a chosen agent a request changed during the dialog is still refused as changed. Approving from Home leaves Home selected.
- **Merge stays in the review.** No row has Merge, Discard, Resume or Approve revision; a Build row opens its thread, its review when ready, or the revision's plan.
- **Planner questions and replies notify**, from the Plan session's own status in Lokkit (`waiting` → asks; a turn's end → replied, but not a turn the user stopped: §19 row 75, 2026-12-16), in Lokkit's words only ([ADR-0019](ADR-0019-notifications-from-lokkits-own-build-state.md)).
- **Session → Switch to Plan is disabled outside a running Discuss session.** The page sends `menu:context { switchToPlan }`; main keeps it per window and applies the focused window's value to the shared menu. The server still decides every switch.

**Amended by ADR-0030 for M9c (2026-12-17; [ADR-0030](ADR-0030-home-regathers-open-work-and-lokkit-asks-home-whats-next-on-return.md)):** worker events may now lead to one Home turn: on a return after the project's away time, with something changed meanwhile, Lokkit sends an idle Home one fixed message that carries no worker text. It never sends one while a Build is ready to review. Open rows are gathered again, what wants the user first, under one "What now?" heading, on open and on such a return; rows that aren't open stay. The rows are still never logged or sent to Home's agent. Home reads worker state through `get_work` and `read_conversation`'s `thread`, as marked data. Tests: `work.test.ts` "M9c T6: gatherWork moves every open row to the count, what wants the user first, under the heading; rows that aren't open stay; no open row, the same placement" and "M9c T6: a new Home places its first open rows in that order with the heading; a Home that had a placement is placed as in M9b"; `App.test.ts` "M9c T7: a return gathers Home's open rows after the away time (5 minutes unset), and asks only a running, idle Home"; live, §20 N1, N4, N5 and N6.

## Why

- The user asked to follow every worker from Home without opening each thread, to answer a planner where they already are, and to approve a requested Build there, while Merge keeps its review. Recorded in the M9 discussion and the approved M9b plan (`m9b-home-work`).
- Deriving rows from state the window already has keeps one source of truth and needs no new request or event. One window serves one project, so its sessions are the project's live planners.
- Not waking Home's agent keeps a coordinator turn from starting on every task tick, and keeps the agent from reading worker events as instructions (rule 10).
- Answering through the planner's own path means the answer is the user's click in the planner's conversation, with no tool that answers for the user (rule 1).
- An explicit agent in `build:approve` lets the user pick who builds after a planner's request, without letting a later `request_build` change a choice the user confirmed.
- **Evidence (tests):**
  - Row 76: `App.test.ts` "M9b row 76: closing Home selects nothing, so Start Home shows; a Build stays selected; another tab hands over to its neighbour".
  - Row 75: `sessions.test.ts` "M9b row 75: a turn the user stopped ends without a reply; the next turn's end is one, and a Stop while idle changes nothing"; `work.test.ts` "M9b row 75: a planner whose turn the user stopped is idle with no attention, not replied; its next answer is a reply".
  - `work.test.ts`: "M9b T5, L39: pending questions are the question rows with no end, only while waiting; a message typed meanwhile ends none"; "M9b T5: placeWork adds open work only, updates in place on a task tick, and moves a row only to a new attention"; "M9b T5: a planner moves on asking and on replied; a gone planner reads closed and stays; a gone approve item goes"; "M9b T5: a host change starts empty: a new Home lists only open work, after the row count it's given"; "M9b T5: NFR the same input returns the same object, and an unchanged item keeps its object"; "M9b T5: NFR under 5 ms for 10 planners of 2,000 rows and 3 Builds"; "M9b T5: work.ts imports no React and does no I/O".
  - `chat.test.ts`: "M9b T7: no work row has a Merge, Discard, Resume or Approve revision control, and Work.tsx names none of those requests"; "M9b T7: a planner row: each state in words; asking mirrors the QuestionCard under From <label>; replied shows the preview as plain text"; "M9b T8: Home's transcript draws each work row after the row count it was placed at; other rows unchanged"; "M9b T8: the transcript follows a new or moved work row only while at the bottom, keys a row by its item, and announces once"; "M9b T8: SessionPanel draws work rows only in a Home session's transcript".
  - `App.test.ts`: "M9b T8: Home's rows: answers reach the planner's own session, approve from Home keeps Home selected, Open review selects and loads"; "M9b T8: Start Home lists open work under an Open work heading; none, no heading"; "M9b T6: ApproveBuild's Agent select: signed-in agents plus the requested one, starting on the request; each state"; "M9b T6: approveChoice: a new agent resets the model to its default; the click sends the agent only once picked"; "M9b T4: Session → Switch to Plan is enabled only for a running Discuss session with an id; the page sends it when it changes".
  - `policy.test.ts`: "M9b T2: parseBuildApprove takes the building agent, alone or before a model and effort, with exact keys"; "M9b T4: menu:context takes exactly { switchToPlan } as a boolean; main keeps it per window and enables only that item".
  - `builds.test.ts`: "M9b T2: the preflight builds with the agent chosen beside Approve Build, checks its own list, and start records it".
  - `actions.test.ts`: "M9b T2: Approve with an agent names it, checks its list and starts it; Cancel starts nothing; a request_build during the dialog can't change it"; "M9b T2: without an agent, a request_build for another agent while the dialog is open is refused as changed".
  - `sessions.test.ts`, `notify.test.ts` and `api.test.ts`: the planner notifications (ADR-0019).

## Rejected

- **A relay to Home's agent with an answer tool.** It would wake the coordinator on every event, put worker events in its context as text it might act on, and give an agent a way to answer for the user.
- **A Merge button in Home.** Merge stays after the review (rule 4); Home's Build row opens the review instead.
- **Logging the rows in Home's conversation.** They are a view of live state, not history: a logged row would go stale, and a resumed Home would read it as the agent's past.
- **A pinned strip above Home's transcript.** The user chose rows in the transcript's flow that move only when they want attention.
- **A row per event.** One live row per worker, updated in place, keeps the transcript readable; a task tick never adds or moves anything.

## Amends

- [ADR-0019](ADR-0019-notifications-from-lokkits-own-build-state.md): a Plan session's own status also notifies.
- [ADR-0028](ADR-0028-home-is-a-coordinator-conversation.md): Home also shows the workers' rows.

## Affects

Docs:

- `docs/engineering/architecture.md`, `conventions.md`, `traps.md`
- `docs/design/README.md`, `docs/design/components/Chat.md` (WorkRow, ApproveBuildCard), `PlansPane.md` (the Agent select), `SessionPanel.md` (Home's work rows, StartHome's open work)

Code:

- `src/app/renderer/work.ts`, `src/app/renderer/Work.tsx`
- M10b: `src/app/renderer/WorkerModal.tsx`, `rows.ts`, `ThreadList.tsx`, `PlansPane.tsx` (the read-only library, `plansVisible`), `SessionPanel.tsx` (`PastThreadPanel`, `PlansToggle`, `SignIn`'s switch); `src/app/main/api.ts` and `policy.ts` (`thread:log`, resume's `message`), `sessions.ts`, `actions.ts`, `src/app/preload/preload.ts` (`threadLog`, `resumeThread`/`resumeBuild`'s message)
- `src/app/renderer/App.tsx` (the placement, `approveBuild`'s `select`, `openThread`, `openReview`, `menuSwitchToPlan`), `Chat.tsx` (`Transcript`'s `work`), `SessionPanel.tsx` (`StartHome`'s `work`), `PlansPane.tsx` (`ApproveBuild`, `approveChoice`), `labels.ts` (`BUILD_STATE_WORDS`), `app.css`
- `src/app/main/policy.ts` (`parseBuildApprove`'s `cli`, `parseMenuContext`), `builds.ts` (`BuildChoice.cli`), `actions.ts` (`approve`)
- `src/app/main/sessions.ts` (`SessionEvents.planner`), `notify.ts` (`plannerBody`), `api.ts`
- `src/app/main/main.ts` (`menu:context`, `applyMenuContext`), `src/app/preload/preload.ts` (`approveBuild`'s choice, `setMenuContext`)

## Consequences

- Good: Home follows every worker without a request, a tool or an agent turn, and the rows can't reach an agent.
- Good: rules 1 and 4 hold: an answer is the user's click in the planner's own path, Approve Build is the same confirmed action, and Merge is only after the review.
- Bad/risk: the rows exist only in the window. A reload loses where they sat and lists open work afresh, and nothing in Home's log says what happened.
- Bad/risk: no driver says a question was withdrawn, so the mirror follows the planner's status alone: it shows while the planner is `waiting`, and an answer the agent no longer takes is refused under the card.

## Read when

- touching `work.ts`, `Work.tsx`, the Transcript's `work`, or StartHome's open work
- touching the mirrored question card or how an answer reaches a session
- touching ApproveBuild, its Agent select, or `build:approve`'s `cli`
- touching planner notifications or `menu:context`

## Supersedes

- (none)

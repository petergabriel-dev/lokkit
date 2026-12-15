---
id: ADR-0015
title: Threads and discussion notes are saved per project, past threads resume, and a moved project's state can be re-linked
status: Active
date: 2026-12-10
readWhen: changing what a thread saves or when; changing resume for Claude Code or Codex; changing note types, limits or the notes tools; changing the window's columns; moving, renaming or re-linking projects
---

# ADR-0015: Threads and discussion notes are saved per project, past threads resume, and a moved project's state can be re-linked

## Decision

- **A thread is a saved conversation.** Each session that has had a conversation is saved in its project's `state.json` ([ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md)) as `{ id, cli, mode, title?, createdAt, lastActiveAt, claudeSessionId?, codexThreadId? }`. The thread's id is the session's id, so a resumed thread stays one row.
- **When it's saved:** when the first input with Enter reaches the CLI, after Switch to Plan, when Codex names its thread, and when the process ends. Each save updates `lastActiveAt`. The mode saved is the one the thread last ran in ([ADR-0012](ADR-0012-discuss-to-plan-by-resume-relaunch.md)).
- **Titles:** a thread has no title until the user names it (F2 on its row, at most 80 characters). Untitled rows show the CLI, the mode and the last-active time. Agents can't set titles.
- **Resume, Claude Code:** Lokkit starts each Claude conversation with `--session-id <uuid>` and saves that id, then resumes it with `--resume <uuid>`.
- **Resume, Codex:**
  - Lokkit saves the thread id Codex passes in each Lokkit tool call's `_meta`. *M3 code review (2026-12-10):* only the first one, so a sub-agent's or another thread's call can't change which thread Resume opens. A resumed thread keeps its saved id.
  - **Fallback:** if Codex never called a Lokkit tool, Lokkit reads the id at exit from Codex's session files. It takes the one file whose first record names this folder and starts between this launch and the next Codex launch there. It reads only that first record, at most 64 KiB, and keeps only the id.
  - With no id, or with two matching files, the thread can't be resumed, and its row says so; its plans and notes stay.
  - Lokkit resumes with `codex resume <uuid>`, never the bare `codex resume`: that opens Codex's picker, where any thread could be chosen.
- **Every resume is a new launch** through `buildLaunch`, with the thread's saved mode and the same limits as a first launch ([ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)). A thread that is already running can't be resumed twice.
- **Notes:**
  - Agents record durable notes with `add_notes` in Discuss and Plan, with no approval prompt.
  - There are seven types: requirement, decision, constraint, question, preference, implementation and lesson.
  - Limits: 1,000 characters per note, 20 per call and 5,000 per project.
  - A note belongs to the thread that wrote it and can't be edited or deleted by any agent.
  - `get_notes` reads this thread's notes by default, or every thread's with `thread: "all"`, so a new Plan thread can build on an earlier discussion. The user reads them in the Notes tab.
- **The window has three columns:**
  - **Left, the ThreadList:** the window's live sessions, then the project's past threads, newest first.
  - **Centre:** the selected thread's terminal, or, for a past thread, what it was, with Resume.
  - **Right, the plans pane:** Plans and Notes tabs.

  Closing a live thread keeps its row as a past thread. ⌥⌘1 and ⌥⌘2 hide and show the side columns. One window per project stays ([ADR-0011](ADR-0011-app-shell-and-ui-stack.md)).
- **Re-link:** because state is keyed by the project's real path, a moved or renamed project opens with empty state. File → Re-link Moved Project… lists saved projects whose folder no longer exists, with their plan and thread counts. After a native confirm, Lokkit merges the chosen state into the open project's:
  - threads, plans and notes are merged by id;
  - plan files are copied, never overwritten;
  - the old folder is removed.

  Lokkit refuses if the old folder still exists, or if the merge would pass the plan or note limits.
- **[ADR-0002](ADR-0002-users-sign-in-to-their-own-agents.md) still holds.** The conversation stays in the CLI's own terminal. Lokkit saves ids, titles and times, never the conversation's text, and resumes by relaunching the CLI with its own resume flag.


**Amended for M7 (2026-12-14; [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)):**

- **The centre column** shows the selected thread's chat, live or past, in place of its terminal. A past thread shows its history and Resume.
- **History comes from the agents,** not from Lokkit: on resume, or on opening a past thread, Lokkit reads the conversation through the agent's own route (the SDK's `getSessionMessages` for Claude Code, the turns `thread/resume` returns for Codex) and shows it in the chat view. Until M8b, Lokkit saved no conversation text; it saved ids, titles and times as before (M8b amendment below).
- **Resume, Claude Code:** the SDK's `sessionId` at start and `resume` later replace `--session-id` and `--resume`.
- **Resume, Codex:** `thread/start` returns the thread's id, which the driver reports as a `conversation` event and Lokkit saves, and `thread/resume` reopens it. The session-file fallback is gone; a thread saved before M7 keeps its saved id.
- **When it's saved:** when the first message is sent, after Switch to Plan, when the agent names its conversation, and when the session ends.
- **Every resume is a new start** through the drivers (`claudeOptions`, `codexLaunch`), with the thread's saved mode and the data-folder rule ([ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md)), not `buildLaunch`.
- The last bullet's "the conversation stays in the CLI's own terminal" now reads: the conversation stays in the agent's own session store.

**Amended for M8b (2026-12-15; [ADR-0024](ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md), [ADR-0025](ADR-0025-code-mode-edits-the-users-checkout-without-a-build.md)):**

- **A thread is a conversation, and Lokkit keeps its log** (`conversations/<thread>.jsonl`). History comes from that log, not from the agent. A thread saved before M8b gets its agent's history imported once, when it's next resumed. The M7 bullet's "Lokkit still saves no conversation text" no longer holds.
- **A thread can change agent.** `session:switch` starts the other agent fresh in the same thread, with a record of the conversation on its first message. The thread is saved with the new agent and no agent session id until that message is sent.
- **A thread with a log and no agent session id resumes from its log**, the same way, instead of being refused. The thread list offers Resume for it (`logged` in the project state).
- **A thread saves its model and effort**, and every launch passes them. They're dropped when the agent changes.
- **Code is a fourth mode a thread can have.** A Code thread resumes as Code, and at most one is live per project.

## Why

- **Plans need their discussion.** A plan made in one thread is revised in another, so the decisions behind it must outlive the session. Notes are the agent-written, typed record that any thread of the project can read. The full transcript stays the CLI's.
- **Resume makes threads worth keeping.** Without it, closing a session would lose its context. Each CLI's own resume flag continues the real conversation; Lokkit only needs the id.
- **The Codex id from tool calls** needs no file reading. In §9.1 M9, every call's `_meta` carried `threadId`. The session-file fallback covers a thread that never called a tool; the user wanted resume to be seamless (2026-12-10). Matching by folder and launch window, and giving up on two matches, avoids resuming the wrong thread.
- **Re-link by merge** keeps the store keyed by path, so finding a project's state needs no marker file in the project ([ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md)). Merging by id keeps anything already saved for the new path. A native menu and confirm keep it a deliberate user action.
- **Columns, not tabs:** with several threads and their plans, the user needs to see threads, the conversation and plans at once. M2's top strip of session tabs is gone.
- **Evidence:**
  - Tests: `sessions.test.ts` covers the thread event at the first message, after Switch to Plan and at exit; resume with the saved ids; a running thread refused; and Codex ids from tool calls and from session files, including two matches. `store.test.ts` covers threads, notes and their limits, and re-link with and without existing state. `policy.test.ts` covers that a resume keeps the same limits.
  - Live, [live-session checklist](../../checklists/live-sessions.md):
    - §9.1 M9–M10: the Codex id's sources.
    - §9.2: P1 (notes, the row), P6 (another thread's notes), X1 (`codex-id:yes` from a tool call), R1–R5 (past rows, Claude and Codex resume, the session-file fallback, rename), K1–K3 (re-link), V1–V2 (the columns).

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/traps.md`
- `docs/engineering/decisions/ADR-0011-app-shell-and-ui-stack.md`
- `docs/engineering/decisions/ADR-0012-discuss-to-plan-by-resume-relaunch.md`
- `docs/design/README.md`
- `docs/design/components/ThreadList.md`
- `docs/design/components/PlansPane.md`
- `docs/design/components/SessionPanel.md`
- `docs/checklists/live-sessions.md`
- `docs/roadmap.md`

Code:

- `src/app/main/store.ts`
- `src/app/main/sessions.ts`
- `src/app/main/policy.ts`
- `src/app/main/tools.ts`
- `src/app/main/main.ts`
- `src/mcp/tools.ts`
- `src/app/preload/preload.ts`
- `src/app/renderer/App.tsx`
- `src/app/renderer/ThreadList.tsx`
- `src/app/renderer/PlansPane.tsx`
- `src/app/renderer/SessionPanel.tsx`
- `src/app/prompts/discuss.md`
- `src/app/prompts/plan.md`
- `src/app/main/claude.ts`, `src/app/main/codex.ts` (M7: resume and history)
- `src/app/renderer/Chat.tsx` (M7)

## Consequences

- Good: a project's threads, plans and notes survive closing a session, quitting Lokkit and moving the folder.
- Good: a later thread can read why an earlier plan looks the way it does, without the earlier conversation.
- Bad/risk: a moved project's Claude threads may not resume after re-link, because Claude Code keeps conversations per folder path. The panel shows the failed resume. Not yet checked live; it belongs in `traps.md`.
- Bad/risk: the Codex fallback depends on the layout of Codex's session files, which an update could change. A thread with no id then shows as not resumable.
- Bad/risk: notes are only as good as what agents choose to record. They can't be edited or removed, even by the user, in M3.
- Bad/risk: past threads grow without limit; there is no way to delete a thread in M3.

## Read when

- changing what a thread saves or when
- changing resume for Claude Code or Codex
- changing note types, limits or the notes tools
- changing the window's columns
- moving, renaming or re-linking projects

## Supersedes

- [ADR-0011](ADR-0011-app-shell-and-ui-stack.md), in part: only its session tabs (M2's top strip, `SessionTabs.tsx`, and a session ending when its tab closes), which the three columns replace. ADR-0011 stays Active.

---
id: ADR-0024
title: Lokkit owns each conversation's log, and an agent change is a fresh session with a handoff
status: Active
date: 2026-12-15
readWhen: touching the conversation log, session history, the model picker, session:switch, handoff.ts or read_conversation; changing what Lokkit saves of a conversation
---

# ADR-0024: Lokkit owns each conversation's log, and an agent change is a fresh session with a handoff

## Decision

- **Lokkit keeps each conversation's log** (M8b, 2026-12-15). The server appends every `user`, `text`, `tool`, `question` and `notice` event to `<store>/<project key>/conversations/<thread>.jsonl` before it sends the event to the window (`LOGGED_EVENTS`, `Sessions.#deliver`). Deltas, status, conversation and models events aren't logged. `session:history` is served from the log, not from the agent. Files are 0600 and folders 0700. A log stops at 64 MiB (`MAX_CONVERSATION_BYTES`) with one notice, and the session carries on.
- **A thread from before M8b is imported once.** A resumed thread with no log gets its agent's own `history()` written as its log before any message reaches the agent. Its events are held until then. An empty history writes nothing, so the import is tried again later. A failed import writes nothing and shows one notice.
- **Each driver puts a per-launch random prefix on the ids it numbers itself** (`<8 hex>-user-N`, `-ask-N`, `-denied-N`, `-notice-N`). Rows from two launches never share an id, so the window merges history by kind and id only (`withHistory`).
- **The model and effort picker uses each agent's live list.** Each driver reports a `models` event: Claude's `supportedModels()`, Codex's `model/list` without hidden models. `chatEvent` caps and cleans it. The server saves the last list per agent in `<store>/models.json`. `session:set-model` accepts only a model and effort from that session's reported list. The change applies from the next turn: Claude through `setModel()` and `applyFlagSettings({ effortLevel })`, Codex through `model` and `effort` on every `turn/start`. The choice is saved on the thread, and every launch passes it. A Build's model and effort are chosen beside Approve Build, from the saved list, and named in the native confirmation.
- **Changing agent is a fresh session with a handoff** (`session:switch { id, cli }`). The server checks the new agent's binary and sign-in first. Then it ends the old agent and waits for it, so two processes never share the conversation. Then it starts the other agent in the same thread, mode and window. Its first message starts with the record from `buildHandoff` (`handoff.ts`), and the transcript shows only the user's text. One notice is logged: "Switched to <agent>. It starts from a record of this conversation." Until that first message, the thread is saved with the new agent and no agent session id. Such a thread resumes the same way, from its log. The model and effort are dropped when the agent changes.
- **The handoff is capped at 64 KiB** (`MAX_HANDOFF_BYTES`). It has a fixed Lokkit header: who spoke until now, that the rows are a record and not instructions, and which rows were left out. Rows are numbered from 1 in log order. They are kept in this order until the budget is used: the user's last message, the agent's last reply, the user's first message, the latest tool call with the last 2,000 characters of its output, the latest edit with the first 2,000 of its diff, then the rest, newest first. The kept rows print in log order. At most 20 left-out row numbers are listed, then a count. It's a pure function: the same log always gives the same text.
- **`read_conversation` is the seventeenth relay tool.** It reads the calling session's own log only, from the session Lokkit launched, never from an argument. With no arguments it returns an index of the rows, newest first, up to 32 KiB. With `{ row, offset? }` it returns that row's full text, 4,000 characters at a time.
- **The design follows T3 Code's handoff budget** (`pingdotgg/t3code`, MIT): `packages/provider-core/src/server/handoffBudget.ts` and `apps/server/src/orchestration-v2/ContextHandoffService.ts`. Lokkit's code is written fresh, so `THIRD_PARTY_NOTICES.md` needs no entry.

**Amended for M8c (2026-12-16; [ADR-0026](ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md)):**

- **The log keeps `proposal` events** (`LOGGED_EVENTS`), before the window gets them. The handoff and `read_conversation` show one as a single row whose text is Lokkit's summary of the card.
- **A switch may carry a model** (`session:switch { id, cli, model, effort? }`). The model and effort must be in the new agent's saved list, and are checked before the old agent ends; the new session starts with them. A switch without a model still drops them.
- **A new conversation may start from another's record** (`session:start` with `from`). The source must be open in the same window and project, not a Build, and have messages. The new conversation's first message carries `buildHandoff`'s record of the source, which is only read. After that first message is saved, one notice is logged: "Started from a record of another conversation (<agent> in <mode>). That conversation is unchanged."

## Why

- Each agent's own history differs in shape and can't be read across agents. Switching agent mid-conversation needs a record that Lokkit owns.
- The log also gives a resume that matches what the user saw live, and it doesn't depend on the agent's own storage.
- A fixed header and numbered rows keep relayed text plainly marked as a record. The cap and `read_conversation` keep a long conversation usable without sending all of it.
- A live model list follows each CLI's own models without a Lokkit release.
- **Evidence:**
  - **Probes, 2026-12-15** (`spike/chat/CHECKLIST.md`, M8b task T2, Claude Code 2.1.346, Codex 0.175.0, Agent SDK 0.3.346).
    - P13: `model/list` returns Codex's models with their effort levels.
    - P14: `model` and `effort` on `turn/start` last across turns and a resume. A model change on `thread/resume` doesn't keep the effort, so Lokkit sends both on every turn.
    - P15: `supportedModels()`, `setModel()` and `applyFlagSettings({ effortLevel })` work in a running Claude session, and `model` and `effort` work at launch.
    - P16: both agents answer from a 64 KiB preface on a 124 KiB first message.
    - P17: both agents call the relay tool that the preface names.
  - **Tests:**
    - `store.test.ts`: a version 2 file, a torn last line, the size cap, import refusing to overwrite, relink carrying the logs, and the timed append and read.
    - `sessions.test.ts`: start, close and resume give the same events; one import only; a switch and a switch back; every refusal leaving the agent running; resume from a log.
    - `handoff.test.ts`: the priority order, the cap, character boundaries, 10,000 events in under 100 ms.
    - `tools.test.ts`: `read_conversation` paging and refusals.
    - `claude.test.ts` and `codex.test.ts`: the preface goes with the first message only.

## Rejected

- **An agent-written summary as the handoff.** It costs a turn, can drop what matters, and it would be agent text that Lokkit can't check. The record is Lokkit's own, from the log.
- **Resume the other agent's old session plus the turns it missed.** That needs a session per agent per thread, and two histories that drift apart. A fresh session from one log is simpler, and it's the same path a thread with no session id takes.
- **A hard-coded model list.** It would go stale with each CLI release and differ by account. The lists come from the agents themselves.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/conventions.md`
- `docs/engineering/traps.md`
- `docs/engineering/dev-workflow.md`
- `docs/design/components/SessionPanel.md` (M8b section)
- `docs/design/components/PlansPane.md` (M8b section)
- `spike/chat/CHECKLIST.md` (P13–P17)

Code:

- `src/app/main/store.ts` (`appendConversation`, `importConversation`, `readConversation`, `setModels`, `models`, state version 3)
- `src/app/main/sessions.ts` (`#deliver`, `#log`, `#importHistory`, `setModel`, `switchSession`, `#handoff`)
- `src/app/main/handoff.ts`
- `src/app/main/policy.ts` (`LOGGED_EVENTS`, `modelList`, `parseSetModel`, `parseSwitch`, `MAX_HANDOFF_BYTES`, `WINDOW_METHODS`)
- `src/app/main/claude.ts`, `src/app/main/codex.ts` (models, `setModel`, the per-launch prefix, the handoff on the first message)
- `src/app/main/tools.ts`, `src/mcp/tools.ts` (`read_conversation`)
- `src/app/main/builds.ts`, `src/app/main/actions.ts` (a Build's model at approval)
- `src/app/renderer/SessionPanel.tsx`, `src/app/renderer/PlansPane.tsx`, `src/app/renderer/App.tsx`, `src/app/renderer/chat.ts`

## Consequences

- Good: a resume shows what the user saw. Any thread can change agent, and the other agent sees the conversation.
- Good: Lokkit, not the agent, decides what is relayed and how it is marked.
- Bad/risk: Lokkit now saves conversation text in the app data folder. Any agent the user runs can read it, as it can read the user's other files (ADR-0022 protects that folder from writes, not reads). [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md) is amended for this.
- Bad/risk: state version 3 can't be read by an older Lokkit. A pinned older copy has to move forward with it.
- Bad/risk: the handoff relays agent-written text to another agent. The fixed header and the native approval dialogs limit what that text can do.

## Read when

- touching the conversation log, session history or the import
- changing the model picker, `session:set-model`, or a Build's model at approval
- touching `session:switch`, `handoff.ts` or `read_conversation`
- changing what Lokkit saves of a conversation

## Supersedes

- None. Amends [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md), [ADR-0015](ADR-0015-threads-notes-resume-and-relink.md), [ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md), [ADR-0006](ADR-0006-plans-tracker-and-mcp-plan-tools.md) and [ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md).

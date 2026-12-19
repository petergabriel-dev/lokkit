---
id: ADR-0012
title: Switch to Plan relaunches Claude Code in the same conversation; Codex gets Discuss and Plan in one prompt
status: Superseded
date: 2026-12-10
readWhen: changing Switch to Plan, session ids or resume; changing the mode prompts; upgrading Claude Code or Codex
---

# ADR-0012: Switch to Plan relaunches Claude Code in the same conversation; Codex gets Discuss and Plan in one prompt

> **Superseded on 2026-12-14 by [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md).** Switch to Plan is now a fixed message sent into the running session, for both agents, with no relaunch. The text below is kept as the record of the earlier design.

> 2026-12-19, approved by the user with the M10a plan ([ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md)): Switch to Plan was removed in M10a.

## Decision

- **Claude Code:**
  - Each session starts with `--session-id <uuid>`, an id Lokkit generates and keeps.
  - Switch to Plan ends the Discuss process (SIGHUP to its process group, SIGKILL after 3 s) and waits for it to exit. Then it starts `claude --resume <uuid>` with the Plan prompt, so two processes never share a conversation.
  - Switch to Plan is refused, and Discuss keeps running, in three cases (M2 review fixes, 2026-12-10). The first is before the first message, which is input with Enter: until then Claude has no conversation to resume, and the resume exits (F6, P5). The second is while a switch is already running (F11). The third is when a launch check fails, since those checks run before Discuss is stopped. A Discuss session that ended before its first message can't switch at all.
  - While a CLI is running, Lokkit writes nothing into its terminal: the header shows the switch and any refusal (RF3).
  - Every launch passes `--system-prompt-snapshot off`, so a resumed session gets the new prompt.
  - The Plan prompt tells an agent whose conversation began in Discuss that Lokkit switched it.
- **Codex:**
  - No Switch to Plan. The panel hides the button, and the main process refuses the switch.
  - Codex · Discuss launches with one combined prompt: Discuss, then Plan when the user asks to plan or to move to Plan.
  - Codex · Plan launches with the Plan prompt alone.
- **Limits:** a resumed launch carries the same limits as a fresh one. Only the session flag, the prompt and Codex's `resume` subcommand differ.
- **No Build by resume:** `buildLaunch` launches only Discuss and Plan, and throws on anything else.
- **Resuming past threads** (M3, 2026-12-10): the same resume launch also continues a past thread when the user presses Resume ([ADR-0015](ADR-0015-threads-notes-resume-and-relink.md)).
  - It runs in the thread's saved mode, with the same limits.
  - Claude uses `--resume <uuid>`.
  - Codex now uses `codex resume <uuid>`, with the id Lokkit learned from Codex's tool calls or session files, never the picker.
  - This doesn't change Switch to Plan for Codex: a resumed Codex thread still ignores a new prompt (row B), so a past thread resumes in the mode it ran in.
  - Live: [live-session checklist](../../checklists/live-sessions.md) §9.2 R2–R4.
- Only a user action switches: the button or Session → Switch to Plan (⇧⌘P).

**Amended for M4b (2026-12-11; assistant defaults accepted with the M4b plan):**

- **Keys typed during a restart are held** (roadmap row 47). While a session restarts (Switch to Plan, Request changes, or a planner reopened for a plan change), the user's keys are held, up to 64 KiB, and passed to the new process after its first output. If the restart fails they're dropped, and the refusal says so. Before M4b they were lost ([traps](../traps.md)).
- A scratch worktree survives Switch to Plan ([ADR-0017](ADR-0017-scratch-worktrees-for-discuss-and-plan.md)).
- Lokkit also resumes a planner's thread by itself when a Build proposes a plan change ([ADR-0018](ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)): Claude Code in Plan, Codex in its saved mode. That isn't a switch; only a user action switches.
- *Verified (2026-12-12; [live-session checklist](../../checklists/live-sessions.md) §11.2):* keys typed during Switch to Plan reached Plan's input, and nothing was sent (K1); Request changes and a planner's restart hold keys through the same code (`#holding` in `sessions.ts`), not checked live; `sessions.test.ts` tests a Switch to Plan relaunch. The scratch worktree kept its path across Switch to Plan (SC4). A closed planner was resumed and an open one restarted by Lokkit (PC2, PC5). On Claude Code 2.1.345 the resumed Plan session again called its earlier "Discuss" answer wrong (LCR2, MF1, roadmap row 62).

## Why

- On 2026-12-09 the user decided that Discuss → Plan continues the same conversation, so the plan builds on the discussion (M2 plan inputs).
- **Claude, row A Verified:** `--system-prompt-snapshot` is on by default, and reuses the first prompt on every resume (`claude --help`). With it off, the resumed session recalled the Discuss codename and answered as Plan (LCR2), and its write probes were denied (LCR3–LCR5). Run 1 found that the agent then called its Discuss answer wrong (R1); the Plan prompt's added sentence fixed that in run 2. The planned fallback, the Plan prompt as the first user message, wasn't needed.
- **Codex, row B Failed:** the plan was `codex resume` with its picker, since Codex has no flag to set a thread id at start. The resume kept `lokkit_ro` (LXR2) but ignored the new `-c developer_instructions`, so the agent stayed in Discuss (LXR3, confirmed in Codex's log). The recorded fallback passed: no button and ⇧⌘P does nothing (LXF1), `Discuss` (LXF3), then `Plan` when asked to move (LXF7).
- Discuss and Plan are equally read-only, so the combined prompt changes only the agent's instructions, not its limits. With Lokkit's exact Codex launch, project writes were denied and temp writes worked (LTP1–LTP3).
- Evidence: [live-session checklist](../../checklists/live-sessions.md), §3.2, §4.2, §4.5, §4.6 and §7 rows A and B (2026-12-10, Claude Code 2.1.341, Codex 0.175.0).

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/traps.md`
- `docs/checklists/live-sessions.md`
- `docs/design/components/SessionPanel.md`

Code:

- `src/app/main/policy.ts`
- `src/app/main/sessions.ts`
- `src/app/main/main.ts`
- `src/app/prompts/plan.md`
- `src/app/renderer/App.tsx`
- `src/app/renderer/SessionPanel.tsx`

## Consequences

- Good: a Claude Plan session keeps the whole discussion, with nothing to copy across.
- Good: start and resume share one launch builder, and a test checks that their limits match.
- Bad/risk: Codex moves to Plan only by following its prompt. Its tab and header still say Discuss, and Lokkit can't tell which mode the agent is in. The limits are the same either way. Since M3 its thread row says Discuss too.
- Bad/risk: Claude Code redraws the screen on resume, so Lokkit's `— switching to Plan —` line doesn't stay (R2). The tab and header show the mode. Since 2026-12-10 Lokkit no longer writes that line: it landed inside Claude's input box (RF3, [traps](../traps.md)).
- Bad/risk: an update could change how either CLI resumes. The checklist's re-run routine covers it (§8).
- Bad/risk: the ⇧⌘P menu item stays enabled, and does nothing in Codex and Plan sessions.

## Read when

- changing Switch to Plan, session ids or resume
- changing the mode prompts
- upgrading Claude Code or Codex

## Supersedes

- No ADR.

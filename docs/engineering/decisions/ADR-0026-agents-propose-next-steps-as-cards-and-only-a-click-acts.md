---
id: ADR-0026
title: Agents propose next steps as cards, and only a click acts
status: Active
date: 2026-12-16
readWhen: touching the propose tool, proposals.ts, the proposal chat event, Proposal.tsx, request_build's model suggestion, or a window request a card click sends; adding an action an agent may suggest
---

# ADR-0026: Agents propose next steps as cards, and only a click acts

> 2026-12-19, approved by the user with the M10a plan ([ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md)): Only PlanHandoff, SwitchAgent and SetModel remain. SwitchToPlan, SwitchToCode and NewThread are retired; old cards fall back to plain summaries. Evidence: `proposals.test.ts` ("M10a T5: a conversation offers PlanHandoff, SwitchAgent and SetModel, a planner SwitchAgent and SetModel, a Build nothing; the three removed cards are refused") and `chat.test.ts` ("M10a T5: a logged card Lokkit no longer draws shows as its summary, with no button").

> 2026-12-20, approved by the user with the M10c plan ([ADR-0032](ADR-0032-a-conversation-offers-to-commit-its-own-edits.md)): a conversation's card may carry one CommitOffer, alone on its card. Its files and message are agent-written; Lokkit keeps only the files that changed during the conversation's claim and stores them as an offer before the card shows. The card is drawn from that offer, not by OpenUI, and is never settled into a record. Only the user's Commit commits, through the window's `offer:commit`, with no native confirmation; the click is the approval. Evidence: `proposals.test.ts` ("M10c T6: CommitOffer is a conversation's only, alone on its card, with 1 to 100 files and a message; its button reads Commit and Lokkit writes its summary"), `tools.test.ts` ("M10c T6: propose's CommitOffer saves the offer through its sink before the card is posted with its id, reports dropped files, and posts nothing when nothing is kept") and `chat.test.ts` ("M10c T7: a proposal row that names an offer is drawn from the offers in live and saved transcripts, and settleProposals never settles it").

## Decision

- **An agent may suggest the user's next step, and only the user acts on it** (M8c, 2026-12-16). The suggestion is a card in the chat: another agent, a model and effort, Plan, Code, or a new conversation. Nothing changes until the user clicks one of its buttons, and the click is an ordinary window request (rule 1).
- **The relay's eighteenth tool, `propose`, has two forms.** Without arguments it returns `proposalOptions` for the calling session: its agent and mode, the actions that mode allows, both agents' saved model lists, and the card syntax, at most 16 KiB. With `ui` it checks the card with `parseProposal`; a valid card is logged, then sent to the session's window, and the reply says nothing has changed until the user clicks. A refused card is an error result, and nothing is logged or sent.
- **A card is written in OpenUI Lang with Lokkit's own components** ([ADR-0027](ADR-0027-lokkit-draws-agent-proposals-with-openui.md)): one root, `ProposalCard(reason, actions)`, and five actions, `SwitchAgent(cli, model?, effort?)`, `SwitchToPlan()`, `SwitchToCode()`, `SetModel(model, effort?)` and `NewThread(cli, mode, model?, effort?)`. `src/app/main/proposals.ts` defines them once, for the server's parser and the renderer.
- **The server checks every card before it's shown.** At most 4,096 bytes, one `ProposalCard` root (OpenUI's parser doesn't check the root's component, so Lokkit does), 1 to 3 actions, a reason of 1 to 200 characters on one line, no unknown component or argument, no variables. Over a cap is refused, never cut.
- **Each mode proposes only its own actions:** Discuss all five; Plan `SwitchAgent` and `SetModel`; Code `SwitchAgent`, `SetModel` and `NewThread` with mode `plan` only; a Build none (`propose isn't available in a Build session.`). `SwitchAgent` names the other agent. A model is in the right list (`SetModel`: this session's own; `SwitchAgent` and `NewThread`: the target agent's saved list) with an effort it offers; an effort needs a model.
- **Lokkit writes every button label** (`actionLabel`), with a model's label from Lokkit's own list. The agent writes only the reason, shown as plain text (rule 10).
- **The `proposal` chat event** `{ type, id, ui, summary }` is logged like every kept event ([ADR-0024](ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md)). `chatEvent` refuses it whole when the card is over 4,096 bytes or would be changed by cleaning, or the summary isn't one line. The handoff and `read_conversation` show it as one row whose text is Lokkit's summary.
- **One clickable card per conversation.** A new card, any successful switch, Switch to Plan, model or effort change, a card-started conversation, or Dismiss makes earlier cards records. Cards from history are always records. Dismiss is local to the window and isn't logged.
- **A click sends the window's existing requests**, checked by `proposalAction` in the card and again in `App.tsx`, then in full by the server: `session:switch` (which may now carry `{ model, effort? }` from the new agent's saved list), `session:switch-to-plan`, `session:set-model`, or `session:start` with `from` (a new conversation whose first message carries the handoff of this one, which is only read). A card never carries approve, merge, discard or a plan change.
- **`request_build` may suggest a model and effort** from the saved list of the agent that will build. They are saved on `plan.buildRequest` and only prefill the selects beside Approve Build, with a line "Suggested by the planner: <label> · <effort>". The Build gets a model only from the window's own approve request.
- **The prompts say when to propose:** Discuss, Plan and Code carry one identical paragraph (only when the user asks which agent, model or mode to use, or at a step change; options first; one card; a card changes nothing). The combined Discuss prompt carries it once. The Build prompt doesn't name `propose`.

**Amended for M9a (2026-12-16, approved by the user with the M9a plan; [ADR-0028](ADR-0028-home-is-a-coordinator-conversation.md)):**

- `PlanHandoff(cli?, model?, effort?)` is a sixth card action, for Home only. A Home proposes only `PlanHandoff`, `SwitchAgent` and `SetModel`, with at most one `PlanHandoff` per card. Its Plan button sends the window's `session:plan-handoff`, and the card shows agent, model and effort selects with Lokkit's labels.
- `start_plan`, the relay's nineteenth tool, is the one tool that starts a conversation: a Plan conversation from its own Home's record, after the user's yes, at most once per user message. It is refused in every other mode.
- The rejections above of a dispatcher agent and of a self-advancing pipeline stand for Builds and merges: no tool or card approves, merges or advances a Build, and Approve Build and Merge stay the user's clicks.

- **Amended on 2026-12-27 by [ADR-0042](ADR-0042-the-orchestrator-approves-and-merges-on-the-users-order.md)**: a conversation approves and merges on the user's order.

## Why

- The agent often knows when the work has changed shape (shaped enough to plan, too large for Code, better suited to the other agent), and the user had to notice and use the menus. A card puts the suggestion where the user is reading, as one click.
- Only a click acts, so rule 1 holds: no tool switches, starts or sets a model. The sink `propose` reaches has two methods, `proposalContext` and `postProposal`, and neither changes a session.
- Lokkit's labels and checks mean a card can't name an action, model or text the user didn't see from Lokkit.
- **Evidence:**
  - **Probe O8, 2026-12-16** (`spike/openui/CHECKLIST.md`): `O8-claude PASS 3/3 valid cards`; `O8-codex PASS 3/3 valid cards` (rerun with stdin closed).
  - **Tests:**
    - `proposals.test.ts`: "M8c T3: the three caps are refused, never cut", "each mode proposes only its own actions, and a Build none", "SwitchAgent names the other agent; models and efforts come from the right list", "a 4 KiB card, hostile or not, is checked in under 50 ms".
    - `tools.test.ts`: "M8c: propose shows a checked card through its sink, refuses everything else as an error result, and never in a Build"; "agents get exactly these eighteen tools"; "M8c: request_build may suggest a model and effort from the building agent's saved list; it still only marks the plan".
    - `sessions.test.ts`: "M8c: a proposal card is logged before the window gets it, changes nothing of the session or its thread, and is refused once the session has ended"; the switch with a model; the start from another conversation; "a Build is never a source for a new conversation".
    - `policy.test.ts`: the proposal event's refusals; the new `parseSwitch` and `parseStartRequest` shapes; "Discuss, Plan and Code say when and how to propose".
    - `chat.test.ts` and `App.test.ts`: the reducer's settle rules, the card's five states as static HTML, and the click's wiring.

## Rejected

- **A dispatcher agent that routes work by itself.** It would switch without the user, against rule 1.
- **A pipeline (Discuss, then Plan, then Build) that advances on its own.** The user decides each step.
- **Routing preferences or fixed rules** ("always use Codex for refactors"). They are guesses the user would have to maintain; the agent's judgment on the conversation in front of it, with a reason, is shown instead.
- **A card as a tool argument other than OpenUI Lang** (a JSON action list). It would need a second renderer later, when agents draw other UI ([ADR-0027](ADR-0027-lokkit-draws-agent-proposals-with-openui.md)).
- **Deferred: stage 2, a Coordinator thread** that watches several conversations and proposes across them. Not planned yet.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1 and 10)
- `docs/engineering/architecture.md`
- `docs/engineering/conventions.md`
- `docs/engineering/traps.md`
- `docs/design/components/Chat.md` (ProposalCard) and `docs/design/components/PlansPane.md` (the suggestion line)

Code:

- `src/app/main/proposals.ts`
- `src/mcp/tools.ts` (`propose`, `request_build`'s `model` and `effort`)
- `src/app/main/tools.ts` (`ProposalSink`, the `propose` and `request_build` handlers)
- `src/app/main/sessions.ts` (`proposalContext`, `postProposal`, `start` with `from`, `switchSession` with a model)
- `src/app/main/policy.ts` (the `proposal` event, `parseSwitch`, `parseStartRequest`, `combinedPrompt`)
- `src/app/main/handoff.ts`, `src/app/main/store.ts`, `src/app/main/api.ts`, `src/app/preload/preload.ts`
- `src/app/renderer/Proposal.tsx`, `chat.ts`, `Chat.tsx`, `SessionPanel.tsx`, `App.tsx`, `PlansPane.tsx`, `app.css`
- `src/app/prompts/discuss.md`, `plan.md`, `code.md`

## Consequences

- Good: a step change the agent notices is one click away, and the user still decides.
- Good: a card the server refused never reaches the user; a click the server refuses leaves the session as it was and shows why under the card.
- Bad/risk: an agent may propose too often. The prompts limit it to two situations, and Dismiss is one click.
- Bad/risk: a card shows a model only once Lokkit has a saved list for that agent; before that, a card naming a model is refused and the agent is told to leave it out.

## Read when

- touching `propose`, `proposals.ts`, the `proposal` event or `Proposal.tsx`
- adding an action an agent may suggest, or a mode
- changing `request_build`, `session:switch` or `session:start`

## Supersedes

- None. Amends [ADR-0006](ADR-0006-plans-tracker-and-mcp-plan-tools.md) (eighteen tools), [ADR-0024](ADR-0024-lokkit-owns-each-conversations-log-and-an-agent-change-is-a-fresh-session.md) (the proposal event, a switch with a model, a new conversation from another's record) and [ADR-0025](ADR-0025-code-mode-edits-the-users-checkout-without-a-build.md) (Code may propose a new Plan conversation).

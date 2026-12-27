---
id: ADR-0041
title: The orchestrator approves and merges on the user's order
status: Active
date: 2026-12-27
readWhen: touching orders.ts, the four order tools (take_order, approve_build, merge_build, stop_order), actions.ts' ordered paths (approveOrdered, mergeOrdered), home.md's Orders paragraph, the order line (OrderLine.tsx), or rules 1, 4, 5, 7 and 10
---

# ADR-0041: The orchestrator approves and merges on the user's order

## Decision

- **An order.** The user can tell a conversation (the orchestrator, mode `home`) "approve it", "merge it", or "plan this, build it and merge it when it's done". Lokkit records that as an order (`OrderRecord` in `state.json`, version 7), bound to that one user message, one plan and its Build. The conversation's agent may then approve and merge for that one piece of work, and nothing else.
- **Four tools, twenty-five in all,** a conversation's only and refused in Plan and Build, each through one `OrderSink` for the calling session:
  - `take_order` records the order and changes nothing else;
  - `approve_build` starts the Build under an open order with `build`;
  - `merge_build` merges under an open order with `merge`, with the commit it checked;
  - `stop_order` ends the order: canceled when the user took it back, else stopped.
- **Which message.** Lokkit accepts an order only from a live conversation in its turn, after a user message it received in its window, once per message (`orderTurn`, beside `handoffTurn`), never in a turn Lokkit started (`lokkitTurn`), for the conversation's own plan, planner or Build, and named (an `@` object, the plan's full title, or the planner that message started) when more than one could be meant.
- **What is merged** (rule 4). A Build finished when the order was given merges at the head recorded then. One ordered ahead merges only the commit the conversation checked, with `tests: "passed"` and no task marked `unverified:` (the `Lokkit-Unverified: yes` trailer and the stored mark). `builds.merge` runs every merge check again; there is no second path into `git.merge`.
- **Waking.** `orders.ts` works out what is due (a saved plan, a finished Build) and sends the conversation one fixed message (`ORDER_PLAN_READY`, `ORDER_BUILD_READY`) through `#lokkitMessage` when it is live, idle and has nothing queued. Events drive it, never a timer.
- **The tools answer at once.** `approve_build` and `merge_build` answer after their preflight, "Lokkit is starting it" or "Lokkit is merging it", and do the rest after, so no call outlasts the relay's 60 s and a conversation that holds the checkout claim can't deadlock on its own merge.
- **The user sees it.** A notice in the chat quotes the message ("Order: … From your message: “…”"), and the [order line](../../design/components/OrderLine.md) shows each order under the worker window's header and on its row, with Cancel order (`order:cancel`, a window request no tool reaches). The Approve Build, Merge and Discard buttons and their native confirmations are unchanged.
- **Peter's decisions (2026-12-27):**
  - The orchestrator can approve and merge, but only after an instruction from the user.
  - An instruction can be given ahead, for both building and merging.
  - Before a merge ordered ahead, the orchestrator reads the changes against the plan and runs the tests; if anything fails or is marked unverified, it stops and asks.
  - The Approve Build and Merge buttons stay.
  - The rule changes in the handoff's `RULES.md`, and the order line as drawn.
- **Told to Peter, no objection:**
  - It stops when the plan has to change midway, when the Build needs the user, or on a merge conflict.
  - One message allows one action or one order. "Approve it" or "merge it" works once.
  - If more than one plan or Build could be meant, Lokkit refuses until the user names one.
  - Lokkit merges only the exact code that was checked. The chat shows which message allowed it.
- **Defaults (D1–D12),** approved for this plan on 2026-12-27:
  - D1: a stopped order is over; going on needs a new message.
  - D2: a project with no tests: an ahead merge stops and asks.
  - D3: tests that can't run inside a session count as not passed.
  - D4: the Build uses the agent, model and effort of the plan's Build request, if there is one, else the planner's agent and its default model.
  - D5: the user's own Merge, Discard or Request changes ends the order; Approve Build doesn't, and its merge part goes on.
  - D6: orders are saved; after a restart nothing happens until that conversation is open again.
  - D7: if the plan or Build is ready and the orchestrator ends its turn without deciding, the order stops.
  - D8: with an open merge order, "is ready to review" isn't sent.
  - D9: at most 50 open orders per project.
  - D10: an order that waits for its closed conversation counts as needing the user.
  - D11: a finished Build whose conversation is in another turn reads "<conversation> checks it next".
  - D12: the same for the plan's half: "is checking the plan before it builds".

## Why

- Peter decided on 2026-12-27 that a conversation may approve and merge on his order, so a whole feature can be handed off and come back merged or stopped with a reason.
- **ADR-0028's rejection of "verifying the typed yes" no longer decides this.** That rejection was about reading agent-chosen text as consent. Lokkit still never reads consent from text. It binds the order to one user message that arrived in its own window, for one plan and its Build, and quotes that message in the chat. Whether the message means yes is the agent's judgement, and that risk is accepted (below).
- Fixed wake messages, store-only reads and an order per message keep what an agent can do narrow: no tool argument names a Build, commit, branch, path or session, and a woken turn can never give an order.
- Answering before the claim and the merge keeps every tool under the relay's deadline and avoids the self-deadlock.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1, 4, 5, 7 and 10, reworded with the user's approval), `docs/Overview.md`
- `docs/design/components/OrderLine.md`, `WorkerModal.md`, `Chat.md`, `PlansPane.md`, `Icon.md`; `docs/design/reference/orders/`
- `docs/engineering/architecture.md`, `conventions.md`, `traps.md`, `docs/checklists/live-sessions.md` (written back when the Build ends)

Code:

- `src/app/main/orders.ts` (new), `store.ts` (version 7, `OrderRecord`, `takeOrder`, `orderBuilt`, `endOrder`, `lastRecorded`), `builds.ts` (`Lokkit-Unverified`), `sessions.ts` (`orderMessage`, `markOrder`, `orderWake`, `idle`), `actions.ts` (`approveOrdered`, `mergeOrdered`), `tools.ts` (`OrderSink`, `get_work`, `start_plan`), `api.ts`, `policy.ts` (`ORDER_ID`, `parseOrderCancel`, `ORDER_PLAN_READY`, `ORDER_BUILD_READY`), `notify.ts`
- `src/mcp/tools.ts`, `src/app/prompts/home.md`, `src/app/preload/preload.ts` (`cancelOrder`)
- `src/app/renderer/OrderLine.tsx` (new), `WorkerModal.tsx`, `Work.tsx`, `work.ts`, `labels.ts`, `Icon.tsx`, `App.tsx`, `app.css`, `tokens.css` (`--order-fill`)

Evidence (planned test names; corrected to the real titles when the Build's docs task runs):

- `store.test.ts`: a version 6 file read as version 7 with no orders; a damaged order or a duplicate id refusing the file; the caps; each store row of what ends an order.
- `sessions.test.ts`: no order context without a user message, from a Lokkit-started turn, twice from one message, outside a turn, or in Plan and Build; `orderWake` only to a live, idle conversation with nothing queued.
- `orders.test.ts`: each acceptance refusal; naming by `@`, title or `handedTo`; D7; every notice's text; one wake per plan id and head.
- `actions.test.ts`: no order, the wrong half, or an ended one does nothing; "merge it" binding the head; an ahead merge refused without passed tests or with an unverified task; Cancel during the checkout wait; no deadlock; two calls start once and merge once; the buttons still confirm.
- `tools.test.ts`: twenty-five tools, the two exempted by name; refusals in Plan and Build.
- `policy.test.ts`: `order:cancel` in the sender check; the confirm gate allowing a second `builds.start(` and `builds.merge(` only behind the open-order gate; the conversation's prompt naming the four order tools and `plan.md` and `build.md` naming none.

## Consequences

From the handoff's `RULES.md`, "What you give up":

- Bad/risk: code the user hasn't read can reach the main branch. The orchestrator's check takes the place of the user's review, and that check is an agent's judgement.
- Bad/risk: Lokkit can't tell what the user meant. It knows that the user sent a message, not that the message was a yes. An orchestrator that misreads "thanks" as "merge it" would get through. What limits the damage: one order per message, one plan or Build, and a line in the chat that quotes the message.
- Bad/risk: an agent could abuse an order. **ADR-0014's accepted risk grows:** any agent running as the user can read another session's key from the process list, and so act as the orchestrator. It would still need an order from the user. A Build's own agent could claim the check passed. Agents have full access, so any of them could already run `git merge` without Lokkit; an order covers only Lokkit's merge.
- Bad/risk: the dialog no longer backs up the window. If something took over Lokkit's window page, it could send a message as the user, and so give an order. The separate dialog still stops that for the clicked approve and merge.
- Bad/risk: ahead merges stop and ask in projects whose tests can't run inside a session's sandbox (D3), Lokkit's own included.
- Good: the user can hand a whole feature to a conversation and come back to "was merged on your order" or "Order stopped" with the reason. Approve Build, Merge, Request changes and Discard work exactly as before, and approving a revised plan and committing a conversation's edits stay the user's click.

## Read when

- touching orders, the four order tools, the ordered paths in `actions.ts`, waking a conversation, the order line, or rules 1, 4, 5, 7 and 10

## Supersedes

- None. Amends [ADR-0008](ADR-0008-no-network-listener.md) (the agents' socket may ask Lokkit to record or carry out an order), [ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md) (its accepted risk grows; state version 7), [ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md) (a merge on the user's order, without the review), [ADR-0026](ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md) (a tool approves and merges under an order) and [ADR-0028](ADR-0028-home-is-a-coordinator-conversation.md) (the typed-yes rejection no longer decides approval and merge).

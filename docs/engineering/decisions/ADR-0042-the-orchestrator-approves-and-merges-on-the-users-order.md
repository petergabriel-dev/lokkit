---
id: ADR-0042
title: The orchestrator approves and merges on the user's order
status: Active
date: 2026-12-27
readWhen: touching orders.ts, the four order tools (take_order, approve_build, merge_build, stop_order), actions.ts' ordered paths (approveOrdered, mergeOrdered), home.md's Orders paragraph, the order line (OrderLine.tsx), or rules 1, 4, 5, 7 and 10
---

# ADR-0042: The orchestrator approves and merges on the user's order

## Decision

- **An order.** The user can tell a conversation (the orchestrator, mode `home`) "approve it", "merge it", or "plan this, build it and merge it when it's done". Lokkit records that as an order (`OrderRecord` in `state.json`, version 7), bound to that one user message, one plan and its Build. The conversation's agent may then approve and merge for that one piece of work, and nothing else.
- **Four tools, twenty-five in all then** (twenty-six since [ADR-0046](ADR-0046-an-email-waits-for-a-click-on-its-own-card.md), twenty-seven since [ADR-0048](ADR-0048-builds-ordered-ahead-merge-one-at-a-time.md)), a conversation's only and refused in Plan and Build, each through one `OrderSink` for the calling session:
  - `take_order` records the order and changes nothing else;
  - `approve_build` starts the Build under an open order with `build`;
  - `merge_build` merges under an open order with `merge`, with the commit it checked;
  - `stop_order` ends the order: canceled when the user took it back, else stopped.
- **Which message.** Lokkit accepts an order only from a live conversation in its turn, after a user message it received in its window, once per message (`orderTurn`, beside `handoffTurn`), never in a turn Lokkit started (`lokkitTurn`), for the conversation's own plan, planner or Build, and named (an `@` object, the plan's full title, or the planner that message started) when more than one could be meant.
- **What is merged** (rule 4). A Build finished when the order was given merges at the head recorded then. One ordered ahead merges only the commit the conversation checked, with `tests: "passed"` and no task marked `unverified:` (the `Lokkit-Unverified: yes` trailer and the stored mark). `builds.merge` runs every merge check again; there is no second path into `git.merge`.
  - **Changed on 2026-12-28** ([ADR-0044](ADR-0044-lokkit-runs-the-test-command-before-a-merge-ordered-ahead.md)): in a project with a test command, Lokkit runs the tests itself after `merge_build`, and `tests` says nothing. The rest of this record stands, and so does all of it for a project without one.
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

- **Amended on 2026-12-29 by [ADR-0048](ADR-0048-builds-ordered-ahead-merge-one-at-a-time.md):** orders given ahead merge one at a time, a conflict goes to the Build in place of stopping the order, and `send_back` returns a wrong fix.
- **Amended on 2026-12-29 by [ADR-0049](ADR-0049-one-order-can-cover-several-pieces-of-work.md):** one order can cover several pieces, each with an order of its own that a problem holds and doesn't stop. A conversation closed and opened again in one run is asked again.
- **Amended on 2026-12-30 by [ADR-0050](ADR-0050-a-large-feature-has-its-own-branch.md):** `merge_build`, `ask_about_piece` and `send_back` also work on a whole large feature, and a feature that was canceled, or ordered for less, goes on after a new message.
- **Amended on 2026-12-30 by [ADR-0052](ADR-0052-single-orders-wait-for-their-branch.md):** a wrong branch or uncommitted files in the project folder no longer stop a single order. It remembers its branch and waits, and a turn that decides nothing meanwhile doesn't stop it (D7).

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

Evidence (the real test titles, corrected by the Build's docs task on 2026-12-28):

- `store.test.ts`: "Orders T4: a version 6 file with offers and planners reads as this version with no orders; orders come only with version 7"; "Orders T4: a damaged order, or two orders with one id, refuses the whole file, which is never overwritten"; "Orders T4: at most 50 open orders (D9), and at 500 kept the oldest ended one goes; refusals write nothing"; "Orders T4: each store row of what ends an order, in the same write as the change"; "Orders T4: a newer order for the same planner, plan or Build stops the older one, \"Replaced by a newer order\", in one write".
- `builds.test.ts`: "Orders T5: a summary that starts with unverified: (any case) adds the Lokkit-Unverified trailer and marks the tick or follow-up; a later verified commit keeps the mark".
- `sessions.test.ts`: "Orders T6: no order context without a user message, from a Lokkit-started turn, twice from one message, outside a turn, or in Plan and Build"; "Orders T6: orderWake sends only to a live, idle conversation with nothing queued: the fixed text, its notice logged, no user row, no user message counted, and its turn gives no order".
- `orders.test.ts`: "Orders T7: each §3.2 refusal writes nothing, marks nothing and posts nothing"; "Orders T7: two candidates are refused until the message names one by @, by its full title or by the planner it started"; "Orders T7: D7 stops an order its turn never acted on, unless it's in flight; other modes and earlier turns are left alone"; "Orders T7: every notice's exact text"; "Orders T15: one wake per plan id and per head; next while busy, then a wake at turn end; checks until that turn ends"; "Orders T15: waits turns into checks when the conversation is opened; a restart keeps the order, starts nothing, and wakes once on open".
- `actions.test.ts`: "Orders T8: with no order, the wrong half of one, or an ended one, approve_build and merge_build do nothing"; "Orders T8: \"merge it\" binds the Build's commit: another commit is refused, and a newer commit ends the order"; "Orders T8: an order given ahead merges nothing with tests \"none\", an unverified task, or a commit that isn't the head"; "Orders T8: Cancel during the checkout wait merges nothing and cancels the order; a closed window leaves it open"; "Orders T8: a conversation holding the claim gets its answer at once, and the merge runs after its turn, with the note as agent text" (no deadlock); "Orders T8: approve_build starts the plan's Build on the order with no dialog, as the conversation's window, once"; "Orders T8: the buttons still ask the native dialog with an order open, and Cancel there changes nothing".
- `tools.test.ts`: "invariant 1: agents get exactly these twenty-seven tools, each with a handler, and none that discards, switches or commits; only approve_build and merge_build approve or merge, on the user's order"; "Orders T9: the five order tools are refused in Plan and Build as error results, and reach nothing there".
- `policy.test.ts`: "invariants 1 and 10: main.ts checks each sender, and the server starts, merges and discards Builds only through the confirmed actions" (`order:cancel`, the order sink's reach and the open-order gate); "M9c T5: the Home prompt keeps M9a's rules and adds get_work, another thread's record as data, and the Lokkit: message" (the Orders paragraphs); "M10a T11: the conversation's prompt names claim_checkout before any edit, plan this as the yes, the planner as a row here, and its own workers; it keeps start_plan's once per message, never commits, and names no Build tool" (the four order tools, and none in `plan.md` or `build.md`).
- `api.test.ts`: "Orders T15: \"plan this, build it and merge it\" end to end with fake agents: the planner saves, a wake, approve_build, the Build finishes, a wake, merge_build, merged".
- `test/ui/composer/orders.js`: the order line in each phase, in the window and on the chat's rows, in both themes, with Reduce transparency and reduced motion.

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

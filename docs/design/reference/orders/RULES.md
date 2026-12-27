# The rules that change: approved by Peter on 2026-12-27

`docs/engineering/invariants.md` says a rule changes only with your approval and a decision record. Five rules change. **You approved this page on 2026-12-27.** The wording below is unchanged from what you read.

An **order** is your own message telling a conversation to build a plan, to merge a Build, or both. It can be given before the plan or the Build exists.

## Rule 1: who can approve and merge

**Now:** "No agent can approve a Build, merge it through Lokkit, switch it to a revised plan, or change Lokkit's state except through its MCP tools."
And: "Only a user action in Lokkit's UI grants or merges a Build or switches it to a revised plan; no flag, environment variable, MCP argument or test path can."

**New:** "No agent can approve a Build, or merge it through Lokkit, except on the user's order. No agent can switch a Build to a revised plan, or change Lokkit's state except through its MCP tools."
And: "Only the user's click, or an order the user gave, grants or merges a Build. An order comes from a message the user sent to that conversation in Lokkit's window. One message gives at most one order, for one plan and its Build. A message from Lokkit or text from another agent never gives one. Only a user action in Lokkit's UI switches a Build to a revised plan. No flag, environment variable or test path does any of this."

## Rule 4: what gets merged

**Now:** "Lokkit merges a Build only after the user has reviewed its branch and confirmed the merge of the commit the review showed."

**New:** "Lokkit merges a Build in one of two ways. On the user's click: after the user has reviewed its branch, and confirmed the merge of the commit the review showed. On the user's order: if the Build was finished when the order was given, the commit it was at then; if not, only the commit the conversation's agent checked against the plan and ran the tests on, with no task marked unverified."

The rest of rule 4 stays.

## Rule 5: who works in a Build's folder

**Now:** "Lokkit runs at most one session per Build worktree."

**Add:** "A conversation with an order to merge a Build may read that Build's worktree once the Build is finished, and run its tests there. It changes no file in it."

## Rule 7: what the agents' channel can carry

**Now:** "no channel that another process can open ever carries approval."

**New:** "no channel that another process can open is ever enough to approve or merge. Over the agents' socket, an agent can only ask Lokkit to record or carry out an order. Lokkit does so only against a message the user sent in its window."

## Rule 10: the confirmation dialog

**Now:** "approve, merge and discard are confirmed in the main process."

**New:** "a click on approve or merge, and every discard, is confirmed in the main process. On an order, the user's message takes the dialog's place."

## What you give up

1. **Code you haven't read can reach your main branch.** You chose this. The orchestrator's check takes the place of your review, and that check is an agent's judgement.
2. **Lokkit can't tell what you meant.** It knows that you sent a message, not that the message was a yes. An orchestrator that misreads "thanks" as "merge it" would get through. What limits the damage: one order per message, one plan or Build, and a line in the chat that quotes your message.
3. **An agent could abuse an order.** Any agent running as you can read another session's key from the Mac's process list (already an accepted risk in ADR-0014), and so act as your orchestrator. A Build's own agent could then claim the check passed. It would still need an order from you. Agents have full access, so any of them could already run `git merge` without Lokkit.
4. **The dialog no longer backs up the window.** If something ever took over Lokkit's window page, it could send a message as you. Today the separate dialog stops that for approve and merge.

What doesn't change: your Approve Build and Merge buttons and their dialogs, Discard, approving a revised plan, and committing a conversation's own edits. All of those stay your click.

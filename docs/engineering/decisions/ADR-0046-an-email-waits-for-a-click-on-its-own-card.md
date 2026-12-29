---
id: ADR-0046
title: An email waits for a click on its own card
status: Active
date: 2026-12-28
readWhen: touching canUseTool, the ask rule or CLAUDE_SETTINGS' permissions, EMAIL_TOOLS, emailCard, answerEmail or email:answer, the email or emailed chat events, the connections tool, planned or #save in actions.ts, connections:approve or connections:decline, takeConnections, ApprovalCards.tsx, or rules 1 and 10
---

# ADR-0046: An email waits for a click on its own card

## Decision

- **Which calls wait:** `send_message`, `reply` and `forward` of the claude.ai Gmail connector. They are in one table (`EMAIL_TOOLS` in `policy.ts`), by the connector's tool prefix. A second connector that Claude Code numbers ("claude.ai Gmail (2)") is covered too.
- **How they stop:** every launch works out its `ask` rule from the names of all its servers and connectors (`askRules`), so Gmail can't be launched without it. An `ask` rule holds although the session bypasses permissions, for a subagent too. The call then reaches `canUseTool` in `claude.ts`. Everything that isn't a question or in the table is still declined.
- **The card shows the exact call:** every field by its name, the body as plain text, HTML as its source, hidden characters as their codes. Lokkit builds it from the input it holds (`emailCard`). It never guesses: with no recipient in the call, it says that Gmail picks them.
- **Declined with no card:** an email over 50,000 characters or 64 fields, because the user couldn't see all of it; a call with `draftId`, because the draft's own text isn't in it; and any email in a planner or a Build.
- **One click, no second dialog.** The page sends the session, the card's id and yes or no (`email:answer`), and never the email. Send answers `allow` with the input unchanged, once. Don't send answers `deny`, and tells the agent to ask what to change. The email can't be edited on the card.
- **The end is said as it is:** "Sending…" until the tool's own result, then "Sent" or "Not sent" with the reason. When Lokkit can't tell, because the session ended, the connection closed or the call timed out after Send, it says so and never "Sent".
- **Stop, a closed conversation, a crash and quitting send nothing** while the card waits: it reads "Not sent". A switch of agent waits for the answer. A replayed card has no buttons.
- **While it waits, the conversation needs the user:** its row, its tab and the notification "An agent needs you".

**A change to the connections waits for its own card too** (step 6)

- **The agent can only propose.** The `connections` tool, a conversation's only, reads the connections or shows one card with 1 to 8 changes: turn on, turn off, add, remove. It reaches `ConnectionSink`, which has no way to save.
- **Only when the user asked:** in the turn of a message the user sent, which names each connector or server by its letters and digits, whatever the case (`unnamedChange`). One message gives one card. A turn that Lokkit started, a planner and a Build give none. A change the message didn't name shows the line "Settings not changed".
- **The card is what will be saved.** Lokkit works out each row from the change it would make (`planned`), with the whole command or address, and refuses at once what Settings would refuse. The agent's own words aren't on it.
- **Approve saves exactly that, or nothing.** The page sends the card's id. Lokkit plans the change again: if a definition or a list is no longer what the card showed, nothing is saved and the card says so. A save that fails half way puts back what it had saved.
- **It never takes a key.** The agent names a server's variables, never their values. Such a server is added but stays off until the user types them in Settings (`missingValues`).
- **A new message, Don't change, a switch of agent, a closed conversation and a quit** end the card as "Not changed". A replayed card has no buttons.
- **The agent hears the end once,** in fixed words, when the conversation is idle. That turn gives no order and no card.

**Amended on 2026-12-30 by [ADR-0050](ADR-0050-a-large-feature-has-its-own-branch.md):** approving the split of a large feature takes one click on its card in the same way, with no second dialog.

## What this doesn't promise

- **It covers three tools of one connector, and it is not a wall.** An agent has a terminal and full access, so it could send an email another way.
- **Another connector or server** that sends, posts or invites does it without asking. So does a tool that Gmail adds later, until it is in the table.
- **Everything else Gmail can do** runs without asking: an agent can read, label, delete or draft.
- **The name check can't tell whose wish it is.** When the user's message and an email or a page both name the same server, the change an email asked for passes it. A short name can also be part of another word. The card protects the user: nothing changes without a click on the exact change.
- **An agent can still change its own CLI's settings** with its terminal, as before. Lokkit's sessions don't load what it adds there until the user turns it on.
- **Send approves, it doesn't deliver.** What Gmail does next is the tool's answer, as Lokkit got it.

## Why

- A connector brings all its tools, and Peter chose that. An email is the one act in it that reaches other people at once and can't be taken back. Peter approved the words of rules 1 and 10 on 2026-12-28 ([RULES.md](../../design/reference/settings/RULES.md)).
- A hook, a prompt or a tool list would be weaker: an agent can ignore a prompt, and hooks are off (rule 3). The `ask` rule is Claude Code's own.
- Rejected: a native dialog. It can't show a whole email, and it covers the window.
- Rejected: cutting a long email. The user must see all of what they approve.
- Rejected: editing on the card in this version. Don't send and a message do that.
- For the connections, Peter wanted to ask in the chat instead of finding the switch. The change can start a program with the user's permissions, so the yes is a click on what it runs, not the message.
- Rejected: a native dialog after Approve. The card already shows what the dialog would, built from the same data.
- Rejected: taking a key in the chat. It would be in the agent's context and the log.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1 and 10), `architecture.md`, `conventions.md`, `traps.md`
- `docs/design/components/ApprovalCards.md`

Code:

- `src/app/main/policy.ts` (`EMAIL_TOOLS`, `askRules`, `emailTool`, `emailCard`, `parseEmailAnswer`), `claude.ts` (`askEmail`, `answerEmail`), `sessions.ts` (`answerEmail`), `api.ts` (`email:answer`), `notify.ts` (`approval`), `handoff.ts`
- `src/mcp/tools.ts` and `src/app/main/tools.ts` (`connections`, `ConnectionSink`), `policy.ts` (`connectionRequests`, `unnamedChange`, `connectionChange`), `actions.ts` (`planned`, `proposeConnections`, `approveConnections`, `#save`), `sessions.ts` (`takeConnections`, `endConnections`), `src/app/prompts/home.md`
- `src/app/renderer/ApprovalCards.tsx`, `chat.ts`, `Chat.tsx`, `work.ts` (`withCards`)

Evidence:

- The tests named under rule 1 in [invariants](../invariants.md), with a fake query and made-up tools. No test loads a connector or sends an email.
- `test/ui/composer/approvals.js` and `connections.js`: every state of both cards, in Chromium on fixtures.
- The names and fields of Gmail's tools were read from their definitions on 2026-12-28. None was called.
- Not checked yet: the pause on Gmail's own tools, in Lokkit. By Peter's testing rule no check drafts or sends an email, so his first real one is that check.

## Consequences

- Good: the user sees every field of an email before it goes, and one click is enough.
- Good: another connector's sending tools need one line in the table.
- Bad/risk: the names are Gmail's. If the connector renames a tool, that tool no longer waits.
- Good: a change asked for in the chat works from the next turn, without a restart by the user.
- Bad/risk: a message that names a server only in passing lets the agent show a card for it. The user declines it.
- Bad/risk: a conversation stands still while its card waits, for as long as it takes.

## Read when

- touching how an email is stopped, shown, answered or ended, or adding a tool that must wait for the user
- touching what an agent may propose for the connections, how the card is worked out, or how a yes is saved

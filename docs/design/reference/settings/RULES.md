# The rules that change: approved

**Approved by Peter on 2026-12-28, all of it,** including that Lokkit runs the test command itself (rule 4). "You" below is Peter.

`docs/engineering/invariants.md` says a rule changes only with your approval and a decision record. Settings and connections change six rules: 1, 2, 4, 5, 6 and 10. Settings without connections (steps 1 and 2 of the build order) changes no rule.

## Rule 1: what an agent can do in Lokkit

**Add:** "A conversation's agent may propose turning a connector or an MCP server on or off, and adding or removing a server, when the user's message names it. The proposal changes nothing. Only the user's click, on that proposal or in Settings, makes the change, and only exactly as shown. When the Gmail connector sends, replies or forwards, the email goes out only after the user's click on that message."

The rest of rule 1 stays. No agent can change your defaults, commands, notifications or appearance.

## Rule 2: which servers and connectors can run

**Now:** "an MCP server you added to Lokkit's allowlist, in Lokkit's UI, runs with your own permissions in every mode, as the agent does, and can't write Lokkit's app data folder either. The list is empty until you add a server, and no agent, flag or project file can add one."

**New:** "an MCP server you turned on, for one project or for all, runs with your own permissions in every mode, as the agent does, and can't write Lokkit's app data folder either. A claude.ai connector you turned on runs in conversations only, never in a planner or a Build. Everything is off until you turn it on, in Settings or by approving the exact change in the chat. No agent, flag or project file can turn one on without that click."

## Rule 4: who runs the tests before a merge you ordered ahead

**Now:** "if not, only the commit the conversation's agent checked against the plan and ran the tests on, with no task marked unverified."

**New:** "if not, only the commit the conversation's agent checked against the plan, with no task marked unverified, and on which the tests passed. Lokkit runs the project's test command itself, if you set one. If you didn't, the agent runs the tests."

**Rule 5, add:** "Lokkit may run the project's test command in a Build's worktree once the Build is finished."

**This one changes an earlier choice of yours.** For orders, you chose that the orchestrator runs the tests. Lokkit now runs them when a project has a test command, because tests that open a browser or an Electron app can fail inside an agent's sandbox.

## Rule 6: keys and sign-ins

**Now:** "Lokkit never sees, stores or relays an agent's credentials, and never modifies agent binaries. Sign-in runs each CLI's own login command."

**Add:** "A key you type for an MCP server you add is not an agent's credential. Lokkit stores it encrypted, gives it to the agent's CLI only to start or reach that server, and never shows it again. When an MCP server needs a browser sign-in, the agent's CLI does it and keeps the result."

## Rule 10: when a separate macOS dialog asks you

**Add:** "Approving a connection change in the chat, and sending an email, take one click on their card, with no second dialog. Lokkit builds the card from the exact change or message it holds, and the click names only the card. Turning a server on in Settings, and saving a command, still ask in a dialog."

## What you give up

1. **More of your accounts are in reach of an agent.** A connector that is on brings all its tools, as you asked. Only Gmail's send, reply and forward wait for you. An agent can delete or label emails, and another connector can post or send, without asking.
2. **The email card is not a wall.** Agents have a terminal and full access, so one could send email another way.
3. **Lokkit can't tell why the agent asks.** It checks that your message names the connector or server. If you name one and an email also mentions it, that check passes. What protects you is the card: read the command and the project before you approve.
4. **Your keys are encrypted on disk, not hidden from everything.** A server gets its key when it runs, and an agent runs as you, so a determined one could still find it.
5. **macOS may ask for your password after an update.** Lokkit's builds aren't signed with an Apple certificate, so macOS can ask again before Lokkit reads its own encryption key.

## Signing in to an MCP server

Rule 6 above already covers it, so no rule changes for it. You approved its design on 2026-12-28. Only your click starts a sign-in or a sign-out. The agent can't.

---
id: ADR-0045
title: Servers are on per project or for all, and their keys are encrypted
status: Active
date: 2026-12-28
readWhen: touching MCP servers added or switched in Lokkit, settings:server-save, settings:server-remove or settings:connection, Store.connections, secret:encrypt or secret:decrypt, safeStorage, a launch's servers or connectors, settings:connectors, readConnectors, Store.setConnectors, Sessions.#freshen or retryServers, a server's browser sign-in (signins.ts, claudeSignIn, codexSignIn, signin:*, the sign-in line), or rules 2, 6 and 10
---

# ADR-0045: Servers are on per project or for all, and their keys are encrypted

## Decision

**Which servers are on**

- **Three choices for each server:** Off, This project, All projects. A project's own list stays `mcpAllowlist` in its `state.json`. The names on for all projects are `everywhere` in `settings.json`. A project runs both lists together (`Store.serversOn`). "All projects" leaves the project lists as they were, so turning it off brings them back. At most 16 names in each list.
- **Servers can be added in Lokkit,** beside those found in the user's own Claude Code and Codex settings. They are `servers` in `settings.json`, at most 50, each a name with either a command and variables, or an address and an access token. An added server wins over a found one of the same name. A found one is edited in its agent, as before.
- **A command is one program and its arguments,** never a shell line: `commandWords` splits words and quotes, and refuses an unclosed quote and a bare `|`, `>`, `<`, `&`, `;` or `$`. An address is `https`, or `http`; a token goes only to `https` or to this Mac, and never in the address. Web servers are streamable HTTP only.
- **A wider choice asks.** `actions.ts` reads, asks in the native dialog with the whole command and the names of its variables, and reads again: if the definition, the lists or the words of the dialog changed meanwhile, nothing is saved. So does an edit of a server that is on. A narrower choice doesn't ask. Removing asks, and takes the name out of every list and its keys out of the file.
- **No tool and no agent reaches any of it.** The page sends a project's key, a name and a choice. The one exception is the form, whose values the server process checks in full (`parseServerSave`, `serverInputError`).

**Keys**

- **Encrypted, or not saved.** Main has `safeStorage` and the server has the files, so the server asks main over their private channel (`secret:encrypt`, `secret:decrypt`; `secretsOver` in `api.ts`). Only the encrypted text is kept, in `settings.json`. If macOS can't encrypt, the save is refused.
- **Read just before a launch, and not kept.** A server whose key can't be read stays out of the session, and its row says so.
- **A key's text is in no answer, error, log, event, argument or environment of the agent.** Claude Code gets it in the SDK's `mcpServers` option and Codex in `thread/start`'s config: both over stdin. The agent's CLI then gives it to the server. The page learns that a variable has a value, never the value. Main answers null without a reason, because an error's text could hold the key.

**Launches and changes**

- **A launch gets exactly what is on,** worked out once in `#launch`. With nothing on, the options are the same as before. Codex isn't started when its own list for that folder has an added server's name, because the two definitions would merge.
- **A change applies at the next message** (`Sessions.#freshen`). A session keeps the servers it was launched with, as names, definitions and encrypted keys. When an idle conversation or planner is about to get a message, from the user or from Lokkit, and they differ, its agent ends, starts again with `resume`, and gets the message once it answers.
  - One process at a time: the old one and its children are gone before the new one starts. The end isn't reported as an exit; the window shows "Sending…".
  - A conversation with no message yet starts new. One that still holds a handoff keeps it.
  - If the agent doesn't start again, the reason is the answer, nothing was sent, and the text stays in the composer. The next message tries again. An order's wake says so once and then waits for the user.
  - A message to a working agent goes in as before, and the change waits. A Build keeps its servers until it is resumed.
- **A server that only failed is asked for again** at a message, and nothing waits for it: `reconnectMcpServer` in the SDK, `config/mcpServer/reload` in Codex, the latter only while Codex's own list is the one at launch ([traps](../traps.md)).
- **What failed is kept in memory,** per project, and shown on the server's row.

**claude.ai connectors** (step 5)

- **For conversations on Claude Code only.** `#serversOn` gives them to no planner, Build or Codex session, and `claudeOptions` and `codexLaunch` refuse a launch that has one there. They have their own launch parameter (`connectors`), since their names aren't server names.
- **Way A: `strictMcpConfig` stays true,** and each connector that is on goes into the SDK's `mcpServers` under its reported name, as `{ type: "claudeai-proxy", url, id }`. Nothing else can get in, so there is no list to keep right.
- **The same three choices, and no dialog.** Each is saved whole (`{ name, url, id }`): `connectors` in the project's `state.json`, and in `settings.json` for all projects, at most 16 in each. A change applies at the next message, as a server's does. Moving to Codex drops them.
- **The address and the id are the server process's own.** A short Claude Code process lists the account's connectors (`readConnectors`): no message, no tool, no saved session, none of the user's settings, and only `https` servers allowed. The page gets names and states, and sends a name and a choice. One already on keeps the address it was saved with, so it can be narrowed or turned off when the account no longer lists it, but not widened.
- **Read when Connections opens,** and once when the window gets the focus after a visit to claude.ai. Lokkit can't sign in to a connector itself.
- **Two names that Claude Code would turn into the same tool names** never start together (`askRules`), and Gmail's service under a name the email table doesn't have stays off (`connectorError`): Lokkit couldn't show its emails first ([ADR-0046](ADR-0046-an-email-waits-for-a-click-on-its-own-card.md)).

**Browser sign-in to a web server** (step 7)

- **Only the user's click starts, cancels or undoes one,** in Settings → Connections; a chat's line or approved card only opens its dialog there. No tool reaches `signins.ts`. The page sends a server's name and an agent, never an address.
- **Each agent signs in for itself, and its own CLI keeps the result,** for all projects. Lokkit stores no token and never sees one. The CLI runs the browser's way back too: it listens on this Mac until the sign-in ends, so its process lives that long. At most 5 minutes, one sign-in per server at a time; Cancel, closing the window and quitting end the process.
- **Lokkit opens the page, and only the page.** The CLI gives its address to the server process, which checks it (`signInAddress`: `https`, or `http` to this Mac, naming no user) and asks main to open it. It is in no log, event, error or page answer; a CLI's reason is shown on one line with every address left out.
- **The CLI gets exactly the name, address and headers a session gives it** (`Sessions.signInInput`), because both agents keep a sign-in by them. A server on this Mac, or one with an access token, takes no browser sign-in.
- **Claude Code:** `mcpAuthenticate` and `mcpClearAuth`, two calls the SDK has and its types and docs don't, in a process that gets no message. A Claude Code without them says it can't, and for a server in the user's own settings `claude mcp login` is used instead.
- **Codex:** `mcpServer/oauth/login` in a thread that is never saved, with every other server off, and `codex mcp logout` to sign out.
- **A found server's sign-in is the user's own.** Lokkit can sign in to it, but not out. Removing an added server signs every agent on this Mac out of it first, and names one it couldn't.
- **A finished sign-in or sign-out counts as a change** (`signInTimes` in a session's key), so an idle conversation's agent starts again at the next message. A Build has it when its agent next starts.
- **The chat says when a server that is on needs it:** one line per launch and server, from the agent's own report. It isn't "Needs you", and the agent works on without the server. After an approved card, Lokkit asks the agent about each web server it turned on, and the card offers the sign-in.

## Why

- Peter chose per-project connections that can also be on everywhere, and adding servers in Lokkit, and approved the new words of rules 2, 6 and 10 on 2026-12-28 ([RULES.md](../../design/reference/settings/RULES.md)).
- A key can't be a plain file: agents can read Lokkit's data folder ([ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md)).
- `resume` keeps the conversation in the agent. Starting again is one way that works for both agents and gives each exactly what a launch gives.
- Rejected: restarting at the moment of the change. It would end agents in conversations the user isn't looking at, and once per click.
- Rejected: writing servers into the agents' own settings. Lokkit would change files that belong to the user's other sessions.
- Rejected: asking before a narrower choice. Nothing new runs.
- Way A was tried first and worked on Peter's Mac (Claude Code 2.1.358, 2026-12-28, no message sent): only `lokkit` and the one connector connected, in 1.6 s.
- Rejected, way B: `strictMcpConfig: false` with a list of what may load in `managedSettings`. Everything the user has would try to load, and one mistake in the list lets it in. Claude Code also drops that list on a Mac with an administrator's settings.
- A sign-in through each CLI needs no secret in Lokkit and works wherever that agent works. Peter approved its design on 2026-12-28.
- Rejected: Lokkit doing the sign-in itself and giving the agents a token. Lokkit would hold credentials (rule 6), and would have to renew them.
- Rejected: `claude mcp login` for every server. It works only for one that is in Claude Code's own settings.
- Rejected: asking in a dialog for a connector. It runs nothing on this Mac, in conversations only, and Peter approved it that way.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 2, 6 and 10), `architecture.md` (Skills and MCP servers), `conventions.md`, `traps.md`
- `docs/design/components/Settings.md` (Connections, Sign-ins), `ApprovalCards.md` (SignInLine), `Icon.md`

Code:

- `src/app/main/main.ts`, `api.ts` (`secretsOver`, `settings:server-save`, `settings:server-remove`), `policy.ts` (`encryptSecret`, `commandWords`, `serverAddress`, `serverInputError`, `serverConfirmation`, `openServer`), `actions.ts` (`connections`, `setConnection`, `saveServer`, `removeServer`), `store.ts` (`connections`, `serversOn`, `connectorsOn`, `setConnectors`), `sessions.ts` (`connectors`, `connector`, `#serversOn`, `#stale`, `#freshen`, `#retryServers`, `serverTrouble`), `claude.ts` and `codex.ts` (`onServer`, `ready`, `retryServers`), `claude.ts` (`readConnectors`)
- Sign-in: `src/app/main/signins.ts`, `claude.ts` (`claudeSignIn`), `codex.ts` (`codexSignIn`), `sessions.ts` (`signInInput`, `#needsSignIn`, `signedIn`, `endConnections`), `main.ts` (`signin:open`)
- `src/app/renderer/SettingsConnections.tsx`, `ApprovalCards.tsx` (`SignInLine`), `App.tsx` (`sentResult`, `signInServer`)

Evidence:

- The tests named under rules 2, 6 and 10 in [invariants](../invariants.md), and in `sessions.test.ts` the eight that start "servers changed since the launch".
- `test/ui/composer/settings.js` and `sessions.js`: the page, the form and a failed restart, in Chromium on fixtures.
- Codex 0.179.0's reload was run offline, with an empty `CODEX_HOME` and fake servers on this Mac. 0.175.0's wasn't.
- Connectors: the tests named under rules 1 and 2, and those that start "connectors:" in `claude.test.ts`, `policy.test.ts`, `sessions.test.ts` and `SettingsConnections.test.ts`. One live read with this code listed 20 connectors in 2.4 s and left no process, without the data-folder wrapper: a sandbox can't start inside another.
- Sign-in, live on Peter's Mac on 2026-12-28 with a fake server on 127.0.0.1 (`test/fakes/mcp-server.ts`), Claude Code 2.1.358 and Codex 0.179.0, no message sent: for both agents, needed, signed in, signed out, and a refused registration. A sign-in that ran out was seen in Codex's status and at its start. Run without the data-folder wrapper, and without a browser: a script followed the page.
- Not checked yet (checklist §37): a sign-in with a real service, in a real browser or inside Lokkit, and a needed one in a conversation with a message; a connector in a conversation inside Lokkit, with the wrapper; `safeStorage` in `npm start` and in the packaged app; an added server with a real agent.

## Consequences

- Good: a server is set up once, for both agents, and its key is typed once.
- Good: no conversation has to be closed for a change to apply.
- Bad/risk: a server runs with the user's rights and its tools run without asking. An agent runs as the user too, so a determined one could still find a key a server was given.
- Bad/risk: Claude Code's two calls aren't documented, so an update can take them away or change them. The sign-in then says it can't, and an added server needs an access token.
- Bad/risk: a server gets one sign-in per agent, so a user of both signs in twice.
- Bad/risk: saying no on the page Claude Code opened is only noticed after the 5 minutes, or at Cancel.
- Bad/risk: an added server that gets another name or address leaves its old sign-in in the agents.
- Bad/risk: a connector that is on brings all its tools, and only the email tools of Gmail wait for the user. Another connector can post or send without asking.
- Bad/risk: a connector removed and added again on claude.ai can get another id. The saved one then doesn't connect until it is turned off and on.
- Bad/risk: the first message after a change waits for the agent to start again.
- Bad/risk: a found server is known by its name. A change to its definition in the agent's own settings applies at the next launch, with no question.
- Bad/risk: a damaged `settings.json` reads as no added servers and nothing on for all, and the next change replaces it, keys included. The keys must then be typed again.
- Bad/risk: macOS may ask for the password, or refuse the old keys, after an update, because the app has no Apple certificate ([traps](../traps.md)).

## Read when

- touching how a server is added, switched, stored, given to an agent or restarted, a sign-in to one, or rules 2, 6 and 10

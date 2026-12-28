---
id: ADR-0045
title: Servers are on per project or for all, and their keys are encrypted
status: Active
date: 2026-12-28
readWhen: touching MCP servers added or switched in Lokkit, settings:server-save, settings:server-remove or settings:connection, Store.connections, secret:encrypt or secret:decrypt, safeStorage, a launch's servers, Sessions.#freshen or retryServers, or rules 2, 6 and 10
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

## Why

- Peter chose per-project connections that can also be on everywhere, and adding servers in Lokkit, and approved the new words of rules 2, 6 and 10 on 2026-12-28 ([RULES.md](../../design/reference/settings/RULES.md)).
- A key can't be a plain file: agents can read Lokkit's data folder ([ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md)).
- `resume` keeps the conversation in the agent. Starting again is one way that works for both agents and gives each exactly what a launch gives.
- Rejected: restarting at the moment of the change. It would end agents in conversations the user isn't looking at, and once per click.
- Rejected: writing servers into the agents' own settings. Lokkit would change files that belong to the user's other sessions.
- Rejected: asking before a narrower choice. Nothing new runs.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 2, 6 and 10), `architecture.md` (Skills and MCP servers), `conventions.md`, `traps.md`
- `docs/design/components/Settings.md` (Connections), `Icon.md`

Code:

- `src/app/main/main.ts`, `api.ts` (`secretsOver`, `settings:server-save`, `settings:server-remove`), `policy.ts` (`encryptSecret`, `commandWords`, `serverAddress`, `serverInputError`, `serverConfirmation`, `openServer`), `actions.ts` (`connections`, `setConnection`, `saveServer`, `removeServer`), `store.ts` (`connections`, `serversOn`), `sessions.ts` (`#serversOn`, `#stale`, `#freshen`, `#retryServers`, `serverTrouble`), `claude.ts` and `codex.ts` (`onServer`, `ready`, `retryServers`)
- `src/app/renderer/SettingsConnections.tsx`, `App.tsx` (`sentResult`)

Evidence:

- The tests named under rules 2, 6 and 10 in [invariants](../invariants.md), and in `sessions.test.ts` the eight that start "servers changed since the launch".
- `test/ui/composer/settings.js` and `sessions.js`: the page, the form and a failed restart, in Chromium on fixtures.
- Codex 0.179.0's reload was run offline, with an empty `CODEX_HOME` and fake servers on this Mac. 0.175.0's wasn't.
- Not checked yet: `safeStorage` in `npm start` and in the packaged app, and an added server with a real agent (checklist §37).

## Consequences

- Good: a server is set up once, for both agents, and its key is typed once.
- Good: no conversation has to be closed for a change to apply.
- Bad/risk: a server runs with the user's rights and its tools run without asking. An agent runs as the user too, so a determined one could still find a key a server was given.
- Bad/risk: the first message after a change waits for the agent to start again.
- Bad/risk: a found server is known by its name. A change to its definition in the agent's own settings applies at the next launch, with no question.
- Bad/risk: a damaged `settings.json` reads as no added servers and nothing on for all, and the next change replaces it, keys included. The keys must then be typed again.
- Bad/risk: macOS may ask for the password, or refuse the old keys, after an update, because the app has no Apple certificate ([traps](../traps.md)).

## Read when

- touching how a server is added, switched, stored, given to an agent or restarted, or rules 2, 6 and 10

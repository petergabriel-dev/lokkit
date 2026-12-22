---
id: ADR-0035
title: Lokkit runs a verified few of each agent's own commands natively, and keeps personal snippets as Markdown files changed only by name and revision
status: Active
date: 2026-12-22
readWhen: touching commands.ts or a driver's commands() or runCommand(), commands:list or commands:run, the command chat event or its row, snippets.ts, the snippets:* requests or snippets:reveal, the SnippetsDialog, Save as Snippet, or the Snippets and commands groups in the / list
---

# ADR-0035: Lokkit runs a verified few of each agent's own commands natively, and keeps personal snippets as Markdown files changed only by name and revision

## Decision

- **Only a verified inventory runs, and it fails closed.** `commands.ts` holds Lokkit's whole list, in Lokkit's words:
  - Claude Code: `/context`, `/usage`, and `/compact` with optional instructions (one line, at most 2,000 characters).
  - Codex: `/compact`, and `/review` on uncommitted changes, not in a worker's Chat tab.

  Each command was probed live before it was mapped (`spike/chat/CHECKLIST.md`, "The inventory", P19–P25 and R0–R6, 2026-12-21); the exclusions and their reasons are listed there. An agent's own listing text is never shown, and nothing outside the list is offered or run.
  - **Claude Code:** a command is offered only when the SDK's listing marks its name or alias `builtin` and nothing else is named like it. A user's, project's, plugin's or MCP command with the same name or alias could take the dispatch, so that command isn't offered. A listing without builtin markers offers none. The listing is asked for again at each list and each run, so a command that appears mid-session counts.
  - **Codex:** no commands before 0.179.0 (read from initialize's user agent), and none when the version can't be read.
- **A command runs natively, once, never as a message.**
  - **Claude Code:** gets `/name [instructions]` by its normal dispatch. The `<synthetic>` output becomes the command row's plain-text output, never an agent reply.
  - **Codex:** `/compact` is `thread/compact/start` and `/review` is `review/start` with `target: uncommittedChanges`. Stop interrupts the turn named by `turn/started`, not by `review/start`'s answer; a Stop that comes before `turn/started` interrupts once the id arrives.
  - **No emulation:** no command is emulated with a model prompt. Nothing is retried, and a run is stopped after 10 minutes, with what it started, as Stop does. Stop still works after that.
  - **No side effects:** a run counts as no user message, leaves a switch's handoff waiting for the next message, and its turn's end is never a planner's reply.
  - **The row:** one `command` chat event per run, updated by id: running, then done, stopped or failed. If Codex answers and finishes in one read, "running" still goes out first. Closing the conversation mid-command ends its row as failed, in the log too.
- **The window asks; the server decides.** `commands:list { id }` and `commands:run { id, command, args }` act only for the calling window's own live session, through `Sessions`.
  - **When:** a run needs an idle, messaged session, with nothing queued, not stopping, and no other run.
  - **What:** the command must be Lokkit's own for that session's agent and allowed in its mode, and its arguments must pass the exact-key checks.
  - **Rechecked after every wait:** each check runs again after every wait, against the owner window, the session's generation and its driver. A switch, close, reload or turn during a wait runs nothing.
  - **Confirmation:** a command that needs confirming gets the owner window's native dialog in Lokkit's words. None of the verified five does.
  - **Typed text:** typed text that starts with `/` stays text. Claude Code gets it with `client_composed: true`; Codex's `turn/start` text is literal.
- **Snippets are the user's Markdown files, one library for every project and window.**
  - **Files:** each snippet is `<data root>/snippets/<name>.md`, plain UTF-8, inert text. The folder is 0700 and each file 0600.
  - **Names:** letters, numbers, spaces, dots, dashes and underscores; at most 64 characters, NFC, no leading dot or edge space, and unique in any case.
  - **Bodies:** not blank, no NUL, at most 64 KiB.
  - **Set aside, never loaded or written through:** links (opened `O_NOFOLLOW`), non-files, invalid UTF-8, oversized, empty, odd-named and case-twin files. The list names each with its reason.
  - **Reads:** the list reads metadata only; a body is read on demand when picked or opened.
- **Every change names the revision it read.** The revision is a hash of the file's content.
  - **Order:** changes run one at a time and compare the revision first. A stale save, rename or delete is a conflict that changes nothing.
  - **Create:** a temp file, then a hard link, so it never replaces an existing name.
  - **Save:** a temp file, then a rename.
  - **Rename or delete:** moves the old file into `.deleted` (0700), and restores it if the new name can't be made, a failed write included.
  - **Confirmation:** the server confirms a delete natively, after a revision check, and checks again after the dialog.
  - **Requests:** go by name and revision, never by path: `snippets:list`, `read`, `create`, `save` and `remove`. Main answers `snippets:reveal` itself, checking the sender and opening only the real snippets folder in Finder.
- **The UI keeps unsaved work and never overwrites.**
  - **Inserting:** a snippet picked from `/` is read fresh and replaces only its token, as plain text, in one edit that one undo reverses. A `/` or `@` in it stays text. A changed or deleted snippet, a moved draft or caret, or a message over 64 KB inserts nothing.
  - **Save as Snippet:** from File (⌥⌘S), from the `/` list's last action or from the bare composer. It takes the selection, or else the whole draft, as text only (pills and attachments left out), and leaves the draft as it was.
  - **Conflicts:** the SnippetsDialog shows "changed outside Lokkit since you opened it" with Reload, or "was deleted outside Lokkit", and offers Save a Copy ("<name> copy", "copy 2"…).
  - **Unsaved edits:** Back, Cancel, Escape or a second Save as Snippet asks "Discard your changes to <name>?" with Keep Editing focused.

## Why

- The user wanted each agent's own commands and saved prompts in the Composer, alongside M11b's skills (the M11c plan, approved 2026-12-21).
- The agents' command surfaces mix built-ins with skills, aliases, terminal-only commands and commands that change permissions, credentials or Lokkit's own records. Only a verified, small list keeps [invariants 1, 2 and 6](../invariants.md) and [ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md)'s reach unchanged.
- Native operations go through the transports [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md) chose: the SDK's dispatch for Claude Code and app-server requests for Codex. A model prompt pretending to be a command would be neither the command nor reliable.
- Snippets are the user's own text, and editors outside Lokkit change them. No lock spans editors, so a content revision, refusing stale writes and Save a Copy are what keeps an outside edit from being lost.
- Insertion follows [ADR-0034](ADR-0034-skills-and-lokkit-objects-in-a-message.md)'s draft model: the draft is the window's, and an edit is Lokkit's, undoable and plain text.
- Alternatives considered:
  - Passing the agent's own command list through (it would show unverified, shadowed or permission-changing commands).
  - Emulating terminal-only commands with prompts (forbidden by the plan).
  - Snippets in `state.json` (no outside editing, and a migration).
  - Per-project snippets (the plan asked for one personal library).
  - Last-writer-wins saves (an outside edit would be lost silently).
  - A window-side delete confirmation (a forged request could skip it).

## Affects

Docs:

- `docs/design/components/Chat.md` (M11c: native agent commands, the CommandPrompt, Save as Snippet), `docs/design/components/SnippetsDialog.md`
- `docs/engineering/architecture.md` ("Agent commands and snippets in the Composer (built in M11c)", the trust boundaries), `invariants.md` (rules 1, 2 and 10), `traps.md` (the M11c traps)
- `docs/roadmap.md` (M11c), `docs/checklists/live-sessions.md` (§27, CM1–CM10 and SN1–SN10), `spike/chat/CHECKLIST.md` ("The inventory")

Code:

- `src/app/main/commands.ts`: `COMMANDS`, `commandSpec`, `commandInfo`, `claudeCommands`, `codexCommands`, `codexVersion`, `checkArgs`, `claudeCommandText`, `slashLeading`, `COMMAND_REFUSALS`, `COMMAND_TIMEOUT_MS`, `RunningCommand`.
- `src/app/main/claude.ts` and `codex.ts` (`commands()`, `runCommand()`, the command row), `sessions.ts` (`commands`, `runCommand`, `#commandReady`, `commanding`), `handoff.ts` (the command row in a handoff record).
- `src/app/main/snippets.ts` (`Snippets`), `api.ts` (the `commands:*` and `snippets:*` handlers), `main.ts` (`snippets:reveal`, File → Snippets… and Save as Snippet…), `policy.ts` (the parsers, `commandConfirmation`, `snippetDeleteConfirmation`, `WINDOW_METHODS`, `MenuCommand`), `preload/preload.ts`.
- `src/app/renderer/attach.ts` (`slashGroups` with Snippets and commands, the shared-name rule), `draft.ts` (`pickText`), `Chat.tsx` (the Composer's picks, `CommandPrompt`, `CommandRow`, `snippetText`), `chat.ts`, `snippetForm.ts`, `SnippetsDialog.tsx`, `SessionPanel.tsx`, `App.tsx`, `app.css`.

Evidence:

- `commands.test.ts`, and "M11c T3" in `claude.test.ts` and `codex.test.ts`: the listing rules, native runs, Stop, timeouts, failures and literal slash text. Also `codex.test.ts` "M11c T8" (one read, running then done) and "M11c T9" (a Stop before `turn/started`).
- "M11c review" in `snippets`, `codex`, `claude`, `sessions`, `App` and `draft.test.ts`, and in the Chromium matrices `dialog`, `escape`, `slow` and `snippets`: the ten findings of the 2026-12-22 code review.
- `snippets.test.ts` "M11c T4", including outside edits and deletes, two windows, case collisions, links, interrupted writes and the list of 200 (p95 16–29 ms).
- `sessions.test.ts` and `api.test.ts` "M11c T5" and "T8": window authority, a switch, close, reload or turn during a dialog, cancelled and raced deletes, and the Section 2 flow across two projects.
- `attach.test.ts`, `draft.test.ts`, `chat.test.ts` and `snippetForm.test.ts` "M11c T6" to "T8", including filtering 200 cached snippets (p95 under 0.2 ms).
- `test/ui/composer/run.sh`: 175 Chromium checks (`snippets.js`, `slow.js`, `dialog.js`), and screenshots at four viewports, light and dark, with and without Reduce transparency.
- Live: the inventory probes of 2026-12-21. The app checks in §27 of the live-session checklist have not been run yet (they come after all the milestones).

## Consequences

- Good: either agent's own commands run as the agent itself runs them, from the Composer, without a message being sent.
- Good: a forged window request can't run anything outside the inventory, in another window's session, or while the session is busy.
- Good: snippets are portable plain files. An outside edit is never overwritten, and a deleted file stays recoverable in `.deleted`.
- Bad/risk: the list is short by design. A command the agents add later appears only after it is probed and mapped. Codex `/review` covers uncommitted changes only; its other targets weren't probed.
- Bad/risk: Claude Code's verdict depends on the SDK's `builtin` marker. A CLI that stops sending it offers no commands until Lokkit is updated.
- Bad/risk: a slash-leading message Claude Code gets with `client_composed` skips the CLI's turn-start attachment pass until its first tool call ([traps](../traps.md)).
- Bad/risk: no lock spans editors. Two saves between Lokkit's revision check and its rename can still race with an editor that doesn't use rename. Lokkit promises conflict detection, not atomic cross-editor locking.
- Bad/risk: `.deleted` is never emptied by Lokkit.

## Read when

- touching agent commands (the inventory, a driver's runs, `commands:*`, the command row), snippets (storage, the `snippets:*` requests, the SnippetsDialog, Save as Snippet), or the Snippets and commands groups in the `/` list

## Supersedes

- None. Extends [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md) (a driver also runs its agent's verified commands, as native operations on the same transport) and [ADR-0034](ADR-0034-skills-and-lokkit-objects-in-a-message.md) (the `/` list adds Snippets and "<Agent> commands" before Skills; a name shared across groups never picks itself).

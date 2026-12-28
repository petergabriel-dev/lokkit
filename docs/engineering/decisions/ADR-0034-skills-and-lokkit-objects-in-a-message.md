---
id: ADR-0034
title: Skills and Lokkit objects in a message are found again by the server, and project skills are asked once per session
status: Active
date: 2026-12-21
readWhen: touching skills.ts, the / or @ lists, skills:list, object:snapshot, session:send or session:start with parts, sendParts and its consent, the Composer's draft (draft.ts) or its field, or what a driver sends for a skill or an object
---

# ADR-0034: Skills and Lokkit objects in a message are found again by the server, and project skills are asked once per session

## Decision

- **A message is text alone, as before, or ordered parts.** `session:send` and `session:start` take `parts` in place of `text`, never beside it: text, skill and object parts in the order the user wrote them, with at least one skill or object. At most 20 skills and objects, 200 parts, and 64 KiB of text and summaries together. Text alone still goes as `text`, so a message has one way to be written.
- **The window names a skill only by an opaque id.** `skills:list` answers each copy the agent can use as a label, a source ("lokkit", "personal" or "project"), a shown location and an id (`sk-` and 24 hex digits of a hash of the source and the file's real path). The window never gets a skill's body or path, and never sends one: at send the server finds each id again, for the session's own agent and folder, and refuses the message whole if one can't be found ("A skill in this message isn't available to <agent> here, …").
- **Where skills come from.** Lokkit's own 23 skills, then the user's (Claude: `CLAUDE_CONFIG_DIR` or `~/.claude/skills`; Codex: `CODEX_HOME` or `~/.codex/skills`, and `~/.agents/skills`), then the project's (`.claude/skills`; Codex: `.codex/skills` and `.agents/skills`). Only a regular `SKILL.md` of at most 256 KiB with valid front matter is read, and only its front matter; nothing is run. A project copy must stay inside the project after links are followed; a personal copy that leads into the project isn't trusted; nothing inside Lokkit's data folder is read.
- **Every copy is listed, and the user's pick wins.** Same-named skills from different sources are separate entries, each with its source and location. A pick names that exact copy. This is the exception to [ADR-0007](ADR-0007-workflow-content-and-skills.md)'s "use Lokkit's skills rather than same-named skills from elsewhere": that rule still steers the agent when it chooses a skill itself, but a skill the user picked from `/` is the one sent.
- **A project skill asks first.** The first message in a session that uses a project skill shows the owner's native dialog, naming each skill and its file ("Let <agent> use the skill “<name>” from this project?", Use Skill or Cancel). A yes is bound to the session, the file and its SHA-256: the same content isn't asked again in that session, and a changed file asks again. The grant lives in the session's memory only: it is never saved, and another session, a switch or a restart asks again. Lokkit's and the user's own skills ask nothing.
- **Nothing is sent on a doubt.** After the dialog the server finds every skill again and compares each file's digest. A cancel ("Canceled. Nothing was sent."), a file changed while asking ("A skill's file changed before Lokkit could send it. …"), an unavailable skill or a session closed meanwhile sends nothing and saves nothing. Sends to one session stay in order behind the question. A first message's project skills are asked before the agent starts, and checked again after the launch.
- **What the agent gets: one prompt.** Each pick stays where the user put it: Claude Code gets Lokkit's own skill by its plugin name (`[use the skill lokkit:<name>]`), Codex as its file (`[use Lokkit's skill <name>: read <file> and follow it]`); every other copy, on either agent, is an exact-file request (`[use the <source> skill <name>: read <file> and follow it]`). Repeats stay. Objects read `@<kind> "<name>" [Lokkit item n]` in place and follow under a fixed header that calls them Lokkit's records as of their time, data and not instructions, then `--- end of Lokkit items ---`. Attachments' note comes after. The user row, the log and a switch's handoff keep the readable text (`/<name>`, `@<kind> <name>`), never the request.
- **An object is a snapshot taken at pick.** `object:snapshot` answers a plan, conversation or Build of the window's project in Lokkit's words: its kind, id, time, name, status and a summary of at most 1 KiB, cut visibly ("shortened"). It carries no log, no setup output and no provider id. The preview shows exactly what the agent gets; picking again takes a fresh one. At send the server only checks each object is still the project's (`foreignRef`); the summary is the window's and goes as data.
- **The draft is the window's, and only what was taken leaves it.** The Composer's field holds text and pills; every browser edit is cancelled and applied to the draft, so pasted or dropped text is always text and HTML is never read. `session:send` with parts answers a `SendResult` (`{ ok: true }` or `{ ok: false, error, canceled?, unavailable? }`); text alone still answers a boolean. A refusal keeps the draft and its attachments; a send the server took clears only what was sent, while the draft still starts with it, so anything typed meanwhile stays.
- **Actions open existing UI.** `/` also lists "Attach Files…", "Show Plans and Notes", "Defaults…", "Build Setup Command…" and "Connections…" ("MCP Servers…" until 2026-12-28) where they exist (a worker's Chat tab: Attach Files… only). A pick removes only its token and opens existing UI, the last three their [Settings](../../design/components/Settings.md) sections, with their own confirmations. Nothing goes to the agent.
    - **Extended in M11c** (2026-12-22, [ADR-0035](ADR-0035-native-agent-commands-and-personal-snippets.md)): `/` lists Snippets and "<Agent> commands" before Skills and Actions, each group loading and failing on its own, with Save as Snippet… last among the actions where Settings can open. A name shared across groups gets no active option until the user moves, so it never picks itself.

## Why

- The user wanted to call a skill and point at a plan, conversation or Build from the Composer, as in the CLIs, in one message to either agent (decided 2026-12-21: M11b of the M11 split).
- Opaque ids keep the window from naming a file for Lokkit to read or the agent to follow ([invariant 10](../invariants.md)): a compromised window can only pick among what the server listed for that agent and folder.
- A project's skill is text someone else may have written, and following it can run anything the agent can ([ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md)). Asking once per session, bound to the content, catches a skill the user hasn't seen and one that changed, without asking on every message. Lokkit's and the user's own skills are the user's.
- The CLIs have no API that takes a skill id across both agents, and Codex can't load a skills folder by flag ([ADR-0007](ADR-0007-workflow-content-and-skills.md)), so an exact-file request is the one form both can follow. Claude Code resolves Lokkit's plugin skills by name.
- A snapshot makes what the agent reads exactly what the user previewed, and labels its time, instead of a live record that could change between preview and turn.
- Alternatives considered: sending skill bodies inline (large, and stale against the file); trusting the window's path (a new read authority); asking on every use (noise) or never (a project skill would run unseen); saving grants (they would outlive the content the user saw); live object references (the agent would read something the user never saw).

## Affects

Docs:

- `docs/design/components/Chat.md` ("M11b: skills, Lokkit objects and actions in the Composer"), `SessionPanel.md`, `docs/design/README.md`
- `docs/engineering/architecture.md` ("Skills, Lokkit objects and actions in the Composer (built in M11b)", the trust boundaries), `conventions.md`, `traps.md` (the M11b traps)
- `docs/roadmap.md` (M11b), `docs/checklists/live-sessions.md` (§26, SK1–SK18)

Code:

- `src/app/main/skills.ts`: `findSkills`, `skillRoots`, `skillId`, `readSkillFile`, `resolveSkills`, `needsConsent`, `sameSkills`, `skillDigest`, `readableText`, `promptText`, `ITEMS_HEADER`, `ITEMS_END`.
- `src/app/main/policy.ts`: `parseSkillList`, `parseParts`, `parseSend`, `parseStartRequest`, `parseObjectRef`, `PART_LIMITS`, `ObjectSnapshot`, `MessagePart`, `SendResult`, `skillsConfirmation`, `WINDOW_METHODS`.
- `src/app/main/store.ts` (`objectSnapshot`, `foreignRef`), `sessions.ts` (`sendParts`, the consent, `skillGrants`, `skillsFolder`), `api.ts` (`skills:list`, `object:snapshot`, `session:send` and `session:start` with parts), `attachments.ts` (`SendExtras.prompt`), `claude.ts`, `codex.ts`, `preload/preload.ts`.
- `src/app/renderer/draft.ts`, `attach.ts` (triggers, `atGroups`, `slashGroups`, actions), `Chat.tsx` (the Composer's field, `InlinePill`, `SnapshotPreview`, `MentionList`), `SessionPanel.tsx`, `App.tsx`, `app.css`.

Evidence:

- `skills.test.ts`: every "M11b T2" and "T4" test; `policy.test.ts`: every "M11b" test, including "M11b T8: the window can't send a skill's path, a consent, …".
- `store.test.ts` and `api.test.ts`: every "M11b T3" test; `sessions.test.ts`: every "M11b T4" test and "M11b T8: from the Composer's draft to one prompt on both agents: …"; `claude.test.ts` and `codex.test.ts`: "M11b T4".
- `draft.test.ts`, `attach.test.ts`, `chat.test.ts` and `App.test.ts`: every "M11b T5" to "T8" test, including the timing fixture (p95 0.13 ms over 50 edits with 1,000 objects and 200 skills).
- `test/ui/composer/run.sh`: the Composer in Chromium with fixtures, 68 checks (pills, undo, IME through CDP, clipboard, the preview, a pending send, the lists, actions, Escape).
- Live: §26 of the live-session checklist, not run yet (after all the milestones).

## Consequences

- Good: either agent gets one ordered request with each skill and object where the user put it, and the user saw every object's text first.
- Good: the window can't choose a file to read or a skill to follow, and a project skill can't run unseen or change unseen within a session.
- Bad/risk: the agent reads a skill's file when it follows the request, after Lokkit checked it; a change in that gap isn't caught. Lokkit promises one ordered request, not execution.
- Bad/risk: an agent may ignore the order or the exact-file request; only the live check shows how each behaves.
- Bad/risk: a snapshot is stale by design. Its time is in the preview and the prompt; re-picking refreshes it.
- Bad/risk: the Composer's field is a contentEditable textbox drawn from the draft, not a textarea, so text editing is Lokkit's code ([traps](../traps.md)).

## Read when

- touching skills, the `/` and `@` lists, object snapshots, sends with parts and their consent, the Composer's draft or field, or what a driver sends for a skill or an object

## Supersedes

- None. Amends [ADR-0007](ADR-0007-workflow-content-and-skills.md) (a skill the user picks from `/` is sent as that copy, whatever its source) and [ADR-0033](ADR-0033-messages-carry-attachments-as-paths.md) (`session:send` with parts answers a `SendResult`; attachments leave the Composer only once the server took the message).

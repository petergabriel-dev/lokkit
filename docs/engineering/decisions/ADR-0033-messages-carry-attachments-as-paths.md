---
id: ADR-0033
title: Messages carry attachments as paths, checked by the server
status: Active
date: 2026-12-21
readWhen: touching a message's attachments (attach.ts, attachments.ts, the Composer's pills, the sent row's pills and preview), the @ list, attachment:save-image, files:search, attachment:pick or attachment:thumb, the attachments cache, or what a driver sends with a message
---

# ADR-0033: Messages carry attachments as paths, checked by the server

## Decision

- **A message carries attachments as paths.** `session:send` and `session:start` take up to 20 absolute paths beside the text, and the text may be empty only when there are some. The window never sends file contents or a kind the server trusts.
- **The server checks each path at send.** It decides the kind itself: a folder by `stat`, an image by the bytes' own header (PNG, JPEG, GIF, WebP), anything else a file, and `missing` when the path can't be found. The user event and the conversation's log keep only kinds and paths, never bytes.
- **What each agent gets.** Both get the user's text, then Lokkit's fixed note naming each attachment's kind and absolute path. Claude Code also gets up to 10 images inline as image blocks before the text, each at most 3,500,000 bytes and 8,000 px a side, 20 MiB in all; any other image goes as its path, and the note says which. Codex gets paths only.
- **Pasted images are saved outside the data folder and the repository**, under `~/Library/Caches/Lokkit/attachments/<project key>/<uuid>.<ext>`: folders 0700, the file 0600, created with `wx`, image bytes only, at most 10 MiB. Lokkit never cleans them up; a purged one reads "missing".
- **An @ pick is text.** `files:search` lists the session's own folder (a Build's worktree, else the project) through `git ls-files`, and a pick puts `@<relative path>` in the message. It is never an attachment.
- **The renderer may name a path, for attachments only.** This amends [ADR-0011](ADR-0011-app-shell-and-ui-stack.md)'s "the renderer never passes a path". It is bounded: paths go only in `session:send`, `session:start` and `attachment:thumb`; every one is absolute, normalized, at most 4,096 bytes, with no control characters; the server reads at most an image's header and Claude's inline images within the limits. Attach… still uses the Electron process's own dialog (`attachment:pick`).
- **Thumbnails come only from the Electron process.** `attachment:thumb` checks the sender and the header, and answers a `data:` URL from `nativeImage`, or nothing. The renderer draws it in its one `img`, only for a `data:image/` URL.
- **Attachments are no longer a lost terminal feature.** [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)'s consequence "every user loses the CLIs' own terminal features" now excludes attaching files and images; slash commands and the rest stay lost until M11b and M11c.

## Why

- The user wanted to drop a folder, file or screenshot into a conversation, and to reference project files with `@`, as in the CLIs (decided 2026-12-21, `/pi-discuss` and `/pi-plan` for M11a).
- Agents already have full access to read any path a user can attach ([ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md)), so a path gives them what they need without Lokkit copying files. Paths keep the log small and the IPC payloads capped.
- The server deciding kinds from bytes means a renamed file or a hostile window can't make Lokkit inline something that isn't an image.
- Claude Code takes image blocks through the Agent SDK's streaming input; the Codex app-server's image input was out of scope, so Codex reads images by opening them.
- Alternatives considered: sending file contents over IPC (large payloads, and the log would hold copies); saving pasted images in the data folder (agents can't write there, but they need to read it and it would grow the backed-up state) or in the project (they would get committed); an @ pick as a pill (it would lose word order in the sentence).

## Affects

Docs:

- `docs/design/components/Chat.md` ("M11a: attachments and mentions"), `docs/design/README.md`
- `docs/engineering/architecture.md` ("Attachments and the @ list (built in M11a)", the "Paths from the renderer" trust boundary), `conventions.md`, `traps.md` (the four M11a traps)
- `docs/roadmap.md` (M11a), `docs/checklists/live-sessions.md` (§25, AT1–AT16)

Code:

- `src/app/main/policy.ts`: `Attachment`, `ATTACHMENT_LIMITS`, `isAttachmentPath`, `parseSend`, `parseStartRequest`, `parseSaveImage`, `parseFileSearch`, `parseThumb`, `imageInfo`, `attachmentsRoot`, `chatAttachments`, `WINDOW_METHODS`.
- `src/app/main/attachments.ts`: `checkAttachments`, `INLINE_IMAGES`, `attachmentNote`, `saveImage`, `searchFiles`, `sentText`, `userEvent`.
- `src/app/main/git.ts` (`files`), `sessions.ts` (`send`, `start`, `folder`), `api.ts` (`attachment:save-image`, `files:search`), `claude.ts` (image blocks), `codex.ts`, `handoff.ts` (the Attached line).
- `src/app/main/main.ts`: `attachment:pick`, `attachment:thumb`, File → Attach Files… (⇧⌘A); `src/app/preload/preload.ts` (`pathFor`, `pickAttachments`, `thumb`, `saveImage`, `searchFiles`).
- `src/app/renderer/attach.ts`, `Chat.tsx` (`AttachmentPills`, `SentMessage`, `ThumbImage`, `MentionList`, the Composer), `chat.ts`, `SessionPanel.tsx`, `App.tsx`, `WorkerModal.tsx`, `app.css`, `tokens.css`.

Evidence:

- `policy.test.ts`: every "M11a T2" test, and "invariants 1 and 10: main.ts checks each sender, …" for `attachment:pick` and `attachment:thumb`.
- `attachments.test.ts`: every "M11a T3" test.
- `claude.test.ts`: "M11a T4: without attachments the content is the plain string it always was; with images, their blocks then one text block"; `codex.test.ts`: "M11a T4: Codex gets attachments as the note's paths in one text item, never an image; …"; `handoff.test.ts`: "M11a T4: a user row that has attachments keeps them in the record, …".
- `sessions.test.ts` and `api.test.ts`: every "M11a T5" test.
- `attach.test.ts`, `chat.test.ts` and `App.test.ts`: every "M11a T7", "T8" and "T9" test, including "Chat.tsx draws exactly one img".
- Live: §25 of the live-session checklist, not run yet (after all the milestones). Whether the installed `claude` takes the inline image blocks is unverified until AT2.

## Consequences

- Good: a file, folder or screenshot reaches either agent in one gesture, and the log stays small.
- Good: the window can't choose what Lokkit reads or inlines; the server reads bytes only to sniff and inline images.
- Bad/risk: the renderer now names paths. A compromised renderer could ask the server to sniff any file's header or the Electron process for any image's thumbnail; neither reaches an agent without a message the user sent.
- Bad/risk: a pasted image can vanish with the cache, and an older message then shows it missing.
- Bad/risk: Codex doesn't see images unless it opens them, and after more than 20 images in a request Claude's size limit drops to 2,000 px a side ([traps](../traps.md)).

## Read when

- touching attachments, the @ list, the attachments cache, the two main-only handlers, or what a driver sends with a message

## Supersedes

- None. Amends [ADR-0011](ADR-0011-app-shell-and-ui-stack.md) (the renderer may name a path for attachments only) and [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md) (attachments are no longer a lost terminal feature).

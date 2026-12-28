---
id: ADR-0041
title: Tool events carry the whole command and a unified diff with session-relative paths, and the page copies through its own copy event
status: Active
date: 2026-12-27
readWhen: touching the tool event or row (command, diff, summary paths), patchOf, changeDiff or unwrapShell, copyText or anything that writes the clipboard, or how a preview line wraps
---

# ADR-0041: Tool events carry the whole command and a unified diff with session-relative paths, and the page copies through its own copy event

## Decision

- **The whole command rides on the event and the log.** A `tool` event and row get an optional `command`, sent only when `summaryLine` would change it (several lines, runs of spaces, or more than the summary's 200 characters). `chatEvent` refuses a non-string and caps it at 16 KB like `detail`; it is logged with the event, so a saved conversation keeps it. A command cut at 16 KB gets no Copy, because the clipboard would hold a different command. Logs written before this have no `command`, and their rows show the summary.
- **`diff` stays a plain unified-diff string.** `--- path`, then `@@ -a,b +c,d @@` hunks, so the handoff, `read_conversation` and the log keep one text form. Claude Code's comes from the live result's `structuredPatch` (`patchOf`), only on a message with exactly one `tool_result`. Codex's update is sent as it came; its add and delete, sent as plain content, become one hunk with signs (`changeDiff`). The page reads line numbers from the hunk headers (`readDiff`).
- **Paths are session-relative, and Codex's wrapper is removed.** `sessionPath` drops exactly the session's folder and a `/` from file paths in summaries and `---` lines, and never touches a command. `unwrapShell` removes only an exact `/…/sh|bash|zsh -lc|-c '<script>'` wrapper from a Codex command; anything it can't split keeps the command as sent.
- **Copying goes through the page's copy event.** `copyText` in `Preview.tsx` adds a one-time `copy` listener that sets `text/plain`, then calls `document.execCommand("copy")`. No permission, preload or IPC change: `copy.ts`, the `copy:command` channel and the permission handlers in `main.ts` stay as they were.
  - Not `navigator.clipboard`: `main.ts` refuses every web permission, and allowing one would widen what any page can do.
  - Not a `copy:text` channel: `copy:command` deliberately writes only Lokkit's named commands, never text from the page. A channel that writes any text loosens that rule and needs Peter's approval first.
- **A wrapped line's indent comes from `data-in`.** Each line's `code` gets `data-in` (its leading width, a tab counting 2), and `app.css` indents with `attr(data-in type(<number>), 0)`. No `style` attribute, so the CSP and the "no component sets a style attribute" rule stay.

## Why

- Copy must put on the clipboard exactly what ran. The summary is one capped line, and Codex's raw command is wrapped in its shell, so neither is the command the user would paste.
- Line numbers that match the file need the real hunk headers. Claude Code's tool text has none; its `structuredPatch` does. A string keeps every reader of the log unchanged.
- Absolute paths repeat the session's folder on every row and push the file name out of view.
- The copy-event route works inside the existing rules; both alternatives loosen one.

## Affects

Docs:

- `docs/design/components/Chat.md` ("Chat previews (2026-12-27)": D1–D16, the Copy table, the wrap rule)
- `docs/engineering/architecture.md` (Sessions, 4: Tool rows)
- `docs/engineering/conventions.md` (Renderer: Preview rows; Tests: Chat previews)
- `docs/engineering/traps.md` (Codex's add and delete diffs, counting lines in a hunk, Claude Code's history, Codex's shell wrappers, `execCommand("copy")`, case-only names)
- `docs/checklists/live-sessions.md` (§35)

Code:

- `src/app/main/policy.ts` (`ChatEvent`'s `command`, `chatEvent`, `summaryLine`, `sessionPath`)
- `src/app/main/claude.ts` (`Mapper`'s cwd, Bash `command`, `summarize`, `patchOf`)
- `src/app/main/codex.ts` (`unwrapShell`, `changeDiff`, `itemEvents`'s cwd)
- `src/app/renderer/previewText.ts` (`previewOf`, `readDiff`, `marks`, `indentOf`)
- `src/app/renderer/Preview.tsx` (`copyText`, `CopyButton`, `Block`, `ToolPreview`, `CodePreview`)
- `src/app/renderer/DiffView.tsx`
- `src/app/renderer/app.css` (the `data-in` indent)

## Consequences

- Good: Copy gives the exact command, the new code or the output, with no new channel, permission or style attribute.
- Good: the log, the handoff and `read_conversation` keep reading `diff` as text.
- Bad/risk: `execCommand` is deprecated on the web. If Electron drops it, Copy needs the `copy:text` channel, and Peter's approval for it ([traps](../traps.md)).
- Bad/risk: a Codex delete's plain-content form is by analogy with the add, not observed; live check CP1 deletes a file.
- Bad/risk: Claude Code's replayed history has no `structuredPatch`, so edits read from it keep today's text; Lokkit's log keeps the diff.

## Read when

- adding a field to the tool event, or changing what is logged
- changing how a driver builds `diff` or a summary path
- writing anything to the clipboard
- changing how preview lines wrap or indent

## Supersedes

- (none)

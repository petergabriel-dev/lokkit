# Handoff: commands, edits and code in the chat

Every command, file edit, file read and code block in the chat is one closed row. It opens in place, wraps instead of scrolling sideways, shows edits as a diff, and has a Copy button.
Written against `main` at `8d8c209`. Peter approved the design on 2026-12-27.

> **The pictures are only mockups.** The project, file names, commands, agents, models and numbers in them are samples.
> The rules hold for **every** agent and model, including ones Lokkit doesn't have yet. Never write interface code for a named one. Only each agent's own driver may know how that agent sends its data.

**This is a spec, not a patch.** Nothing here was built or run in Lokkit. The design ran in a browser. Copying was tried in a small test app on Electron 45.6.2, on Linux (section 4).

**In this folder**

- `images/`: the approved screens.
- `icons/`: the two icons Lokkit lacks, `copy` and `code`, with their licence.
- `boards/`: the canvas files, to read as source. They only run on the canvas. The row is `boards/Step.dc.html`. Its sizes and colours are in `boards/lokkit.css`, under the `sp-` classes.
- Canvas: <https://claude.ai/artifact/KKsnxbQRxsijnLvWbwV1b9>, page "Chat previews" (private to Peter).

**Before you write code:** read `docs/engineering/invariants.md` (10 above all), `docs/engineering/conventions.md`, `docs/design/components/Chat.md` and ADR-0039.
**If they disagree:** this file wins on what it describes. On everything else, the app and its docs win over the pictures.

**Not in this handoff:** the diff in a Build's Review tab (`.review-diff` in `BuildReview.tsx`). It's being designed separately and is meant to reuse this diff view, so build the view as its own component.

## 1. Decisions

**Peter's:**

- Nothing scrolls sideways.
- Rows start closed and can be opened.
- Edits can be read as diffs.
- Copy takes one click.

**Claude's.** D1 to D9 were in the design Peter approved. D10 to D16 fill gaps the pictures don't show, and Peter hasn't seen them. Each is easy to change.

| # | Detail | Why |
|---|---|---|
| D1 | A failed row starts closed too, with "failed" in `--danger` | The agent's reply says what went wrong |
| D2 | Code of one line is shown whole, with no chevron | Opening it would show the same line |
| D3 | A closed code block shows its first line that isn't blank or `#!…` | `#!/usr/bin/env bash` says nothing |
| D4 | Over 16 lines, an open block shows 14 and "Show all N lines" | Hiding one or two lines isn't worth a click |
| D5 | A failed command shows its **last** 14 lines | Errors are usually at the end |
| D6 | Copy on an edit takes the new code, without + and − | That is what gets pasted |
| D7 | The top line of an open row stays in view while the row scrolls past | Closing and Copy stay in reach |
| D8 | In a diff, the words that changed are marked, when at least 40% of the line is the same | Marks on unlike lines are noise |
| D9 | Copy is always visible, not only on hover | Works without a pointer, and leaves no gap |
| D10 | Paths are shown from the session's folder | A full path pushes the file name out of a cut line |
| D11 | A shell wrapper such as `/bin/zsh -lc '…'` is left out of the line and the copy | The agent adds it. The user wants the command |
| D12 | A command Lokkit had to cut has no Copy | Half a command must not be pasted into a terminal |
| D13 | A failed edit shows no +n −n. Open, it shows the error first, then the edit it tried | Nothing was changed |
| D14 | Code in a **plan** starts open. It still wraps and has Copy | A plan is read before it's approved. Plans share `AgentText` with the chat |
| D15 | `/context` and Lokkit's other commands keep their row. Their output wraps and gets Copy | They aren't the agent's tool calls |
| D16 | Opening a row while the chat follows its end stops the following, if the end is pushed out of view | The next message would pull the row away |

## 2. What the user sees

| Picture | What it shows |
|---|---|
| `1-all-closed.png` | Every row closed: a read, commands, an edit, a 21-line script, and one line of code shown whole |
| `2-edit-open.png` | An edit: line numbers, + and −, changed words, "32 unchanged lines" |
| `3-command-open.png` | A long command in full, then its output |
| `4-code-open.png` | Code from a reply |
| `5-several-files.png` | One edit of two files |
| `6-failed-long-output.png` | The end of a long failed output |
| `7-top-line-stays.png` | The top line staying while a long row scrolls |
| `8` to `13` | Light, 900 × 600, and Reduce transparency |

**Closed row**

- As wide as the message column, on `--code-ground`, `--radius-md`, mono 12/18. Rows next to each other are 4 px apart.
- Left to right: the tool's icon (`toolIcon`, or `code`), one line cut with an ellipsis, the state, a chevron, Copy.
- State: `+3 −2` for an edit, "21 lines" for code, then the check, "running" or "failed". A tool without its own icon keeps its name beside the wrench.
- The line is one button with `aria-expanded`. Copy is a second button beside it, never inside it.

**Open row**

- **Command:** a "Command" block, only when the closed line doesn't show all of it, then an "Output" block with its own Copy. With no output: "No output.", or "No output yet." while it runs.
- **Edit:** the diff. With several files, each has its path as a heading and its own Copy.
- **Read and other tools:** their text.
- **Code:** the code.
- "Show all N lines" sits under the block. When the last lines are shown (D5), it sits in the "Output" heading.

**Wrapping**

- `white-space: pre-wrap; overflow-wrap: anywhere`.
- A line that doesn't fit continues two characters in from its own indent. In `Step.dc.html`, `--in` is the indent. The mockup counts a tab as one character, so in the app count each tab as the tab width (2). Tried with tabs in Chromium: it lines up.

**Diff**

- Line number: the old one on a removed line, the new one on the others. Then the sign, then the text.
- A removed or added line is tinted 11% with `--danger` or `--build`, and its changed words 26%. The sign carries the meaning without colour. Unchanged lines are `--ink-muted`.
- Between parts of a file: "32 unchanged lines". No `@@`, `---` or `+++` on screen.
- Numbers and signs are `user-select: none`, so a selection copies only code.

**Copy**

| Where | Tooltip | What is copied |
|---|---|---|
| Command | Copy command | The whole command |
| Edit, or one of its files | Copy new code | Unchanged and added lines, no signs |
| Code | Copy code | The code |
| Read | Copy text | Its text |
| Output, and other tools | Copy output | The output |

After a click the icon is a check and the tooltip says "Copied" for 1.6 seconds. A `role="status"` says "Copied" once. If it fails, the icon stays and the tooltip says "Couldn't copy".

## 3. What the app has today

- `ToolRow` (`Chat.tsx`) already starts closed. Open, it shows `diff` and `detail` in one `<pre className="chat-code">`.
- Code in replies is always open. `MARKDOWN` overrides only `a` and `img`.
- `.chat-prose pre, .chat-code` (`app.css`) have `overflow-x: auto`. That is the sideways scroll.
- The whole command isn't kept. `summaryLine` (`policy.ts`) joins its lines and cuts it at 200 characters.
- `diffOf` (`claude.ts`) lists all old lines, then all new ones, without line numbers.
- `itemEvents` (`codex.ts`) joins `--- <path>` and Codex's own diff for each file.
- `detail` and `diff` are cut at 16 KB (`CHAT_LIMITS.detail`), ending in `… truncated`.

## 4. Changes

### 4.1 The row (`Chat.tsx`, `app.css`, `Icon.tsx`)

- Make one component for the row and one for the diff, used by `ToolRow`, by code in replies and by the open part of `CommandRow`.
- **Code in replies:** add `pre` to `MARKDOWN`. Its child is the `code` element, whose text is the code. Inline code stays as it is.
- Code that is still streaming in is a closed row whose line count grows. An open one must stay open, so don't key it by its text.
- Remove `overflow-x: auto` and use the wrapping above.
- `style={{ "--in": n }}` works under the app's CSP, because React sets it through the DOM. Never write a `style` attribute as HTML.
- Icons: add `copy` and `code` to `PATHS`. Use `IconButton` for Copy, for its tooltip.
- The top line is sticky and must be opaque, or text shows through it: `--glass-fill` over `--ambient-base`, with a hairline under it. The design's `top` offset cancels its own scroller's padding, so set it for the app's.
- Reduce Motion: the chevron turns without a transition.

### 4.2 Scrolling (`Transcript`)

Opening a row changes the height without a scroll event, so `following` stays true and the next message pulls the view to the end. After a row opens, or shows all its lines, measure again: if the end is 8 px or more below the view, call `setFollowing(el, false)`, and update `top` and `height`. Scrolling back to the end turns it on again, as now. Don't use `onSized={pin}` here. It would jump to the end.

### 4.3 Copying

`navigator.clipboard.writeText` **doesn't work in Lokkit**. `main.ts` refuses every web permission, and `copy.test.ts` keeps it so. `copy:command` takes only a fixed name, so that the page can't send it text. Leave both as they are.

What works: in the click handler, add a one-time `copy` listener that calls `preventDefault()` and `clipboardData.setData("text/plain", text)`, then call `document.execCommand("copy")` and remove the listener. It returns whether it worked.

Tried in Electron 45.6.2 with a sandboxed page, a strict CSP and both permission handlers refusing:

| Way | Result |
|---|---|
| `navigator.clipboard.writeText` | `NotAllowedError: Write permission denied` |
| `document.execCommand("copy")` with the listener | Copied, line breaks and indent intact |

`execCommand` is deprecated on the web, so keep it in one small function. If Electron ever drops it, the replacement is a checked `copy:text` channel in the main process. That would loosen a rule the app set on purpose, so ask Peter first.

### 4.4 The whole command (`policy.ts`, `chat.ts`, drivers)

- Add an optional `command` to the `tool` event and row. A driver sets it when the command isn't the same as its summary line: it's longer, or has line breaks.
- Check and clean it like `detail`, with the same 16 KB cap. When it's cut, it ends in `… truncated`, and D12 applies.
- `chat.ts` replaces a tool row by id, so send `command` with **both** the running and the finished event.
- It must stay optional. Saved conversations don't have it. For those, show the summary, and leave Copy out when the summary ends in `…`.
- **Codex:** remove the wrapper (D11) only on an exact match of a shell path, `-lc` or `-c`, and one quoted argument, and undo that argument's quoting. On anything else, keep the command as sent.

### 4.5 Diffs with line numbers (drivers)

Keep `diff` a plain string. `handoff.ts` gives it to the next agent as text. Make it a normal unified diff: for each file `--- <path>`, then hunks with `@@ -old,count +new,count @@`.

**Claude Code (`claude.ts`)**

- The running event keeps today's text.
- When the result arrives, the SDK message's `tool_use_result` may hold `structuredPatch`, a list of `{ oldStart, oldLines, newStart, newLines, lines }`. Write those as hunks. It's typed `unknown`, so check its shape.
- It's empty for a new file: write one hunk, `@@ -0,0 +1,N @@`. It's also empty when Claude Code couldn't make a diff: keep today's text.
- `history()` passes only `message` to the mapper, so replayed edits have no `structuredPatch` and keep today's text.

**Codex (`codex.ts`)**

- For a changed file, `diff` is hunks, and for a moved one it ends in a `Moved to: …` line. Don't draw that line as code.
- For an added or deleted file, `diff` seems to be the **plain content**, with no + or −. This comes from a copy of Codex's source in another project, not from its documentation, so log one real event first. If so, use `kind` to add the signs and a hunk header.

**Reading it on the page**

- Inside a hunk, count lines from its header. Don't look for `---` there: a removed line that starts with `-- ` looks the same.
- Without hunks, draw + and − with no line numbers. Never make numbers up.
- When the diff was cut at 16 KB, show what there is, then "… truncated", and leave out +n −n, which would be wrong.

### 4.6 Paths

Both drivers know the session's folder (`input.cwd` in `claude.ts`, `launch.cwd` in `codex.ts`). When a path starts with that folder and `/`, leave that part out, in `summary` and in the diff's `---` lines. In a Build the folder is its worktree. Paths outside it stay whole.

## 5. Invariant 10

Everything in these rows is written by an agent. It stays plain text: no HTML, no links, no colours from the output. Changed words are marked with elements around text, never by building HTML. Labels, tooltips and states are Lokkit's own.

## 6. Tests

**These will fail and need updating**

- `App.test.ts:231`: the exact `chat-code` line.
- `chat.test.ts`: around 95 (Markdown code), 121 and 153 to 158 (tool lines), 1217 to 1219.
- `claude.test.ts:157-172` and `codex.test.ts:221-232`, where the diff text changes.
- `policy.test.ts:1189`: add `command`.

`copy.test.ts` should pass **unchanged**.

**Add**

- All rows start closed, a failed one too. One-line code has no toggle.
- Copy's text for each row in the table in section 2, and none for a cut command.
- Reading a diff: one hunk, two hunks, several files, a new file, a deleted file, a removed line that starts with `-- `, no hunks, cut at 16 KB.
- `structuredPatch` present, empty, missing and malformed.
- The shell wrapper: matched, with quotes inside, and not matched.
- A tool event without `command`, from a saved conversation.
- 14 of 17 lines are shown, all of 16, and the last 14 when it failed.
- HTML in a command, a path, a diff and code stays text.

## 7. Docs

- `docs/design/components/Chat.md`: the tool line, its open part ("still scrolls sideways", twice), code in replies, and the command row.
- `docs/design/components/Icon.md`: `copy` and `code`.
- An ADR, if the project wants one, for `command` in the log and for the way of copying.
- `docs/checklists/live-sessions.md`: the checks below.

## 8. Check on a Mac, in the packaged app

With each agent, in a conversation, a Build and a saved conversation:

1. Ask for an edit of an existing file, a new file, and an edit of two files. Line numbers match the file.
2. Ask for a command with several lines. Open it, copy it, and paste it into a text editor.
3. Ask for a long script in a reply. Open it while the reply is still being written. It stays open.
4. Open a row at the end of the chat while the agent works. The view stays there. Scroll to the end, and it follows again.
5. Run something that fails with long output. The error is in view when it's opened.
6. At 900 × 600, in light and dark, and with Reduce transparency: nothing scrolls sideways, and no text shows through the top line.
7. With the keyboard and VoiceOver: open, close, Copy, "Show all". "Copied" is spoken once.

## 9. Limits

- Wide tables in a command's output lose their columns when they wrap.
- Copy gives at most the 16 KB Lokkit keeps, and `… truncated` at the end shows when text was cut. A cut command has no Copy.
- Conversations saved before this change show the old one-line command and diffs without line numbers. If an old command had several lines, its copy has them joined into one, and Lokkit can't tell.
- There is no syntax colouring. It wasn't asked for.

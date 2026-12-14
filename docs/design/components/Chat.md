# Chat

The chat view of a live session in the Worklog style, inside Signal: Transcript, Composer and QuestionCard. Frozen in the M7 plan (`m7-chat-view`), task 1 (2026-12-14), for tasks 8–10. See the [design README](../README.md#chat-worklog). [SessionPanel](SessionPanel.md#m7-chat-view) mounts them in place of the terminal.

## Transcript

The conversation: the user's messages, the agent's text, tool calls, questions and Lokkit's notices.

- **File path:** `src/app/renderer/Chat.tsx` (`Transcript`), `src/app/renderer/chat.ts` (`applyChatEvent`), rules in `app.css`.
- **Base component:** new.
- **Design delta (redesign):** new; replaces the xterm terminal area.
  - Background: `--color-terminal-bg` → `--color-bg`.
  - Type: all-mono 13 px → `--font-ui` `--text-sm` for prose, `--font-mono` for code and tool lines.
  - Mode cue: the mode-colour cursor → a 2 px mode-colour left rule on the user's rows.
- **Props/types:**
  - `{ rows: ChatRow[]; mode: Mode; status: "starting" | "idle" | "working" | "waiting" | "ended" | "error"; onAnswer(id, answers): void }`.
  - `ChatRow` is `user`, `agent`, `tool` (`name`, `summary`, `state: "running" | "ok" | "failed"`, `detail?`, `diff?`), `question` or `notice` (`level: "info" | "error"`).
- **Reducer:** `applyChatEvent` appends deltas to the open agent row, updates a tool row by id, and keeps at most 2,000 rows; older rows are dropped behind one "Earlier rows hidden" line.
- **Variants:**
  - Discuss, Plan and Build: the colour of the user rows' rule.
  - Tool row collapsed or expanded.
- **States:**
  - **Default.**
  - **Hover:** a tool row's line fills `--color-surface`.
  - **Focus-visible:** the 2 px `--color-focus` ring on the tool row's button.
  - **Active:** the pressed tool row.
  - **Disabled:** none.
  - **Loading:** `starting` shows one muted line "starting…"; `working` adds a last muted line "working…".
  - **Empty:** "Send a message to start."
  - **Error:** a notice row in `--color-danger-text` with `role="alert"`.
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-code-bg`, `--color-mode-discuss`, `--color-mode-plan`, `--color-mode-build`, `--color-focus`, `--font-ui`, `--font-mono`, `--text-xs`, `--text-sm`, `--space-1`, `--space-2`, `--space-3`, `--radius-2` and `--size-row`.
- **Layout per breakpoint:**
  - Fills the centre column and scrolls on its own.
  - Rows are full width with `--space-2` by `--space-3` padding, and a 1 px `--color-border` line between turns.
  - Prose is capped at 88ch, left-aligned.
  - A tool row is one `--size-row` line: the name, the summary with an ellipsis, then "running", "ok" or "failed" in words. Its expanded detail is a `pre` on `--color-code-bg` that scrolls sideways.
  - The same at every viewport; at a 320 px centre only the summary shortens.
  - The view follows new rows only while it's already at the bottom.
- **Motion:** none; no token. Nothing to reduce under `prefers-reduced-motion`.
- **Accessibility:**
  - A scroll region with `tabIndex=0` and `aria-label="Conversation"`.
  - A separate visually hidden `role="status"` announces "Agent replied", "Agent needs an answer" and "Session ended" once each, never the streamed text.
  - Each tool row is a native `button` with `aria-expanded`.
- **Agent text** (invariant 10): Markdown rendered to React elements (`react-markdown` with `remark-gfm`), links and images as plain text, no raw HTML. The user's text is plain, with `white-space: pre-wrap`.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## Composer

The message field docked under the Transcript.

- **File path:** `src/app/renderer/Chat.tsx` (`Composer`), rules in `app.css`.
- **Base component:** new; its buttons reuse `.button` and `.button-small`.
- **Design delta (redesign):** new; replaces typing into the terminal.
- **Props/types:** `{ agent: string; status: "starting" | "idle" | "working" | "waiting" | "ended" | "error"; error?: string; onSend(text: string): void; onStop(): void }`.
- **Behaviour:** Enter sends, Shift+Enter adds a line, and nothing is sent during IME composition. A message sent while the agent works waits for the turn to end.
- **Variants:**
  - Idle: Send.
  - Working: Send and Stop.
- **States:**
  - **Default:** the placeholder "Message <agent>…".
  - **Hover and active:** as `.button`.
  - **Focus-visible:** the ring on the textarea and on each button.
  - **Disabled:** `starting`, `ended` and `error` disable the textarea and Send; `ended` adds the line "This thread has ended. Resume it to continue."
  - **Loading:** `working` shows Stop; the textarea stays usable.
  - **Empty:** Send is disabled while the text is blank.
  - **Error:** the `error` text under the field with `role="alert"`. A message over 64 KiB reads "This message is too long."
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-focus`, `--font-ui`, `--text-sm`, `--space-2`, `--space-3`, `--radius-2` and `--size-composer-max`.
- **Layout per breakpoint:** docked at the bottom of the centre column above a 1 px `--color-border` line. The textarea grows from one line to `--size-composer-max` (CSS `field-sizing: content`), then scrolls. Buttons sit on the right, 24 px high. The same at every viewport.
- **Motion:** none; no token.
- **Accessibility:**
  - A labelled `textarea` ("Message to <agent>").
  - Enter sends, Shift+Enter adds a line, Escape stops while working.
  - Stop is also Session → Stop (⌘.).
  - F6 and ⇧F6 leave it through the menu.
  - Activating a panel focuses the textarea.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## QuestionCard

An agent's question, answered in the chat. `Transcript` renders it for a `question` row.

- **File path:** `src/app/renderer/Chat.tsx` (`QuestionCard`), rules in `app.css`.
- **Base component:** new; reuses `.button`.
- **Design delta (redesign):** new; replaces the CLI's own question screen in the terminal.
- **Props/types:** `{ id: string; questions: { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }[]; answers?: Record<string, string>; onAnswer(id: string, answers: Record<string, string>): void }`. At most 4 questions of 4 options each reach the page.
- **Variants:**
  - Single choice (radios) or multiple choice (checkboxes), each with an "Other" text field.
  - Open or answered.
- **States:**
  - **Default.**
  - **Hover:** an option's line fills `--color-surface`.
  - **Focus-visible:** the ring on each input and on the button.
  - **Active:** as `.button`.
  - **Disabled:** once answered, the inputs are disabled and the chosen labels show as text. Submit is disabled until every question has an answer.
  - **Loading:** after Submit, "Sending…" with `aria-busy`.
  - **Empty:** not applicable; a question always has options.
  - **Error:** a refusal under the card with `role="alert"`.
- **Tokens:** `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-focus`, `--font-ui`, `--text-xs`, `--text-sm`, `--space-1`, `--space-2`, `--space-3` and `--radius-2`.
- **Layout per breakpoint:** a full-width row in the transcript. Each question is a block with its header as a chip-sized label, then its options one per line with the description muted beneath, then Submit at the left. The same at every viewport.
- **Motion:** none; no token.
- **Accessibility:** one `fieldset` with a `legend` per question; native radios or checkboxes; arrow keys move within a radio group.
- **Agent text** (invariant 10): every question, header, label and description is plain text.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

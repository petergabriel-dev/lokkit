# Chat

The chat view of a live session in the Worklog style, inside Signal: Transcript, Composer and QuestionCard. Frozen in the M7 plan (`m7-chat-view`), task 1 (2026-12-14), for tasks 8–10. See the [design README](../README.md#chat-worklog). [SessionPanel](SessionPanel.md#m7-chat-view) mounts them in place of the terminal. *Superseded by M10d (Clear Glass), below.*

## Transcript

The conversation: the user's messages, the agent's text, tool calls, questions and Lokkit's notices.

- **File path:** `src/app/renderer/Chat.tsx` (`Transcript`), `src/app/renderer/chat.ts` (`applyChatEvent`), rules in `app.css`.
- **Base component:** new.
- **Design delta (redesign):** new; replaces the xterm terminal area.
  - Background: `--color-terminal-bg` → `--color-bg`. *Superseded by M10d (Clear Glass), below.*
  - Type: all-mono 13 px → `--font-ui` `--text-sm` for prose, `--font-mono` for code and tool lines. *Superseded by M10d (Clear Glass), below.*
  - Mode cue: the mode-colour cursor → a 2 px mode-colour left rule on the user's rows. *Superseded by M10d (Clear Glass), below.*
- **Props/types:**
  - `{ rows: ChatRow[]; mode: Mode; status: "starting" | "idle" | "working" | "waiting" | "ended" | "error"; onAnswer(id, answers): void }`.
  - `ChatRow` is `user`, `agent`, `tool` (`name`, `summary`, `state: "running" | "ok" | "failed"`, `detail?`, `diff?`), `question` or `notice` (`level: "info" | "error"`).
- **Reducer:** `applyChatEvent` appends deltas to the open agent row, updates a tool row by id, and keeps at most 2,000 rows; older rows are dropped behind one "Earlier rows hidden" line.
- **Variants:**
  - Discuss, Plan and Build: the colour of the user rows' rule. *Superseded by M10d (Clear Glass), below.*
  - Tool row collapsed or expanded.
- **States:**
  - **Default.**
  - **Hover:** a tool row's line fills `--color-surface`. *Superseded by M10d (Clear Glass), below.*
  - **Focus-visible:** the 2 px `--color-focus` ring on the tool row's button. *Superseded by M10d (Clear Glass), below.*
  - **Active:** the pressed tool row.
  - **Disabled:** none.
  - **Loading:** `starting` shows one muted line "starting…"; `working` adds a last muted line "working…".
  - **Empty:** "Send a message to start."
  - **Error:** a notice row in `--color-danger-text` with `role="alert"`. *Superseded by M10d (Clear Glass), below.*
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-code-bg`, `--color-mode-discuss`, `--color-mode-plan`, `--color-mode-build`, `--color-focus`, `--font-ui`, `--font-mono`, `--text-xs`, `--text-sm`, `--space-1`, `--space-2`, `--space-3`, `--radius-2` and `--size-row`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:**
  - Fills the centre column and scrolls on its own.
  - Rows are full width with `--space-2` by `--space-3` padding, and a 1 px `--color-border` line between turns. *Superseded by M10d (Clear Glass), below.*
  - Prose is capped at 88ch, left-aligned.
  - A tool row is one `--size-row` line: the name, the summary with an ellipsis, then "running", "ok" or "failed" in words. Its expanded detail is a `pre` on `--color-code-bg` that scrolls sideways. *Superseded by M10d (Clear Glass), below.* *Superseded by Chat previews (2026-12-27), below.*
  - The same at every viewport; at a 320 px centre only the summary shortens.
  - The view follows new rows only while it's already at the bottom. *Superseded by the §28 fixes, below.*
- **Motion:** none; no token. Nothing to reduce under `prefers-reduced-motion`.
- **Accessibility:**
  - A scroll region with `tabIndex=0` and `aria-label="Conversation"`.
  - A separate visually hidden `role="status"` announces "Agent replied", "Agent needs an answer" and "Session ended" once each, never the streamed text. A turn the user stopped (its last row Lokkit's "Stopped." notice) announces "Agent stopped" in place of "Agent replied" (row 77, 2026-12-17). *Superseded by the §28 fixes, below.*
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
  - **Disabled:** `starting`, `ended` and `error` disable the textarea and Send; `ended` adds the line "This thread has ended. Resume it to continue." *Superseded by the §28 fixes, below.*
  - **Loading:** `working` shows Stop; the textarea stays usable.
  - **Empty:** Send is disabled while the text is blank.
  - **Error:** the `error` text under the field with `role="alert"`. A message over 64 KiB reads "This message is too long."
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-focus`, `--font-ui`, `--text-sm`, `--space-2`, `--space-3`, `--radius-2` and `--size-composer-max`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** docked at the bottom of the centre column above a 1 px `--color-border` line. The textarea grows from one line to `--size-composer-max` (CSS `field-sizing: content`), then scrolls. Buttons sit on the right, 24 px high. The same at every viewport. *Superseded by M10d (Clear Glass), below.*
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
  - Single choice (radios) or multiple choice (checkboxes), each with an "Other" text field. *Superseded on 2026-12-27: a planner's single question with one choice has Reply in its place, [below](#lokkit-ui-2026-12-27).*
  - Open or answered.
- **States:**
  - **Default.**
  - **Hover:** an option's line fills `--color-surface`. *Superseded by M10d (Clear Glass), below.*
  - **Focus-visible:** the ring on each input and on the button.
  - **Active:** as `.button`.
  - **Disabled:** once answered, the inputs are disabled and the chosen labels show as text. Submit is disabled until every question has an answer.
  - **Withdrawn** (row 77, 2026-12-17): the user stopped the turn before answering. The inputs are disabled, Submit is gone, and one line under the questions reads "Not answered: stopped" in the answered line's style. The §28 fixes, below, add "Answered in chat".
  - **Loading:** after Submit, "Sending…" with `aria-busy`.
  - **Empty:** not applicable; a question always has options.
  - **Error:** a refusal under the card with `role="alert"`.
- **Tokens:** `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-focus`, `--font-ui`, `--text-xs`, `--text-sm`, `--space-1`, `--space-2`, `--space-3` and `--radius-2`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** a full-width row in the transcript. Each question is a block with its header as a chip-sized label, then its options one per line with the description muted beneath, then Submit at the left. The same at every viewport.
- **Motion:** none; no token.
- **Accessibility:** one `fieldset` with a `legend` per question; native radios or checkboxes; arrow keys move within a radio group.
- **Agent text** (invariant 10): every question, header, label and description is plain text.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## ProposalCard (M8c)

An agent's suggestion for the next step (PlanHandoff, SwitchAgent or SetModel only; retired actions render as a plain summary), acted on only by the user's click. `Transcript` renders it for a `proposal` row. Frozen in the M8c plan (`m8c-proposal-cards`), task 2 (2026-12-16), for task 8. No token change.

- **File path:** `src/app/renderer/Proposal.tsx` (`ProposalCard`, the library's React components and the `<Renderer>` call), rows in `chat.ts`, `Row` in `Chat.tsx`, rules in `app.css`.
- **Base component:** new; reuses `.button.button-small` and the layout of `.chat-question`. OpenUI's `<Renderer>` (`@openuidev/react-lang`) draws the card from the agent's OpenUI Lang, using only Lokkit's own components.
- **Design delta (redesign):** not a redesign; a new row kind in the existing transcript.
- **Props/types:** `{ id: string; ui: string; summary: string; live: boolean; enabled: boolean; cli: Cli; lists: ModelLists; error?: string; onAction(id: string, action: ProposalAction): Promise<void> | void; onDismiss(id: string): void }`. `live` is false for a settled or history row; `enabled` is true only while the session is idle; `cli` is the session's agent, for a SetModel button's label (added in task 8).
- **Variants:**
  - **Clickable (live):** a small "Suggestion" label, the reason, then one button per action and Dismiss last.
  - **Record (not live):** the label, the reason, and each action's label as plain text; no buttons.
- **States:**
  - **Default:** the clickable variant while the session is idle.
  - **Hover and active:** as `.button`.
  - **Focus-visible:** the ring on each button.
  - **Disabled:** live, but the agent is working or waiting on a question: the buttons are disabled and a muted line reads "Available when the agent finishes its turn."
  - **Loading:** after a click, every button is disabled and the card has `aria-busy` until the request answers.
  - **Empty:** a card that fails to render shows its `summary` as plain text.
  - **Error:** the server's refusal under the card with `role="alert"`.
- **Tokens:** `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-focus`, `--font-ui`, `--text-xs`, `--text-sm`, `--space-1`, `--space-2`, `--space-3` and `--radius-2`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** a full-width transcript row, at most 88ch, with a 1 px `--color-border` border, `--radius-2` corners and `--space-3` padding: the "Suggestion" label (chip-sized, as a question's header), the reason, then the buttons in one row that wraps, with Dismiss last. The same at every viewport. *Superseded by M10d (Clear Glass), below.*
- **Motion:** none; no token. OpenUI's wrapper `div` declares an opacity transition that runs only while a `Query()` loads, and Lokkit's library has no queries, so nothing moves and there's nothing to reduce.
- **Accessibility:** `role="group"` labelled by the "Suggestion" label; native `button` elements; Tab order follows the reading order; the disabled line is tied to the buttons with `aria-describedby`; the transcript's status region announces the card's summary once.
- **Agent text** (invariant 10): only the reason is the agent's, shown as plain text. Every button label is Lokkit's (`actionLabel`), with a model's label from Lokkit's own list, never from the card.
- **Inline styles:** Lokkit's components set no `style`. OpenUI's two wrapper `div`s carry `position: relative` and `opacity: 1; transition: opacity 0.2s`, which React sets through the DOM, so the CSP's `style-src 'self'` allows them (the user's decision of 2026-12-16; probe O3 in `spike/openui/CHECKLIST.md`).
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## PlanHandoff (M9a)

Home's card for handing the discussion off to a Plan conversation: the agent, model and effort as dropdowns, then Plan. `ProposalCard` draws it for a `PlanHandoff` action. Frozen in the M9a plan (`m9a-home`), task 1 (2026-12-16), for task 8. Adds no token: Home's mode tokens are used by the header and thread list, not by the card.

- **File path:** `src/app/renderer/Proposal.tsx` (the `PlanHandoff` component in Lokkit's OpenUI library), wiring in `App.tsx`, rules in `app.css`.
- **Base component:** reuse `ProposalCard` (its label, reason, Dismiss, disabled line, error and settling). The selects restyle the Build selects beside Approve Build in `PlansPane.tsx` (the native `select` styled as the small controls, as SessionPicker).
- **Design delta:** not a redesign; a new action inside the existing card.
- **Props/types:** from the card's context: `live`, `pressable`, `lists: ModelLists`, plus `connected: readonly Cli[]` (the agents signed in) and `plannerDefault?: { cli; model?; effort? }` (the project's planner default). From the action: `cli?`, `model?`, `effort?`. The click sends `{ kind: "plan-handoff", cli, model?, effort? }`.
- **Variants:**
  - **Clickable (live):** the "Suggestion" label, the reason, then three labelled selects (Agent, Model, Effort) in one row that wraps, then the Plan button, then Dismiss. *Superseded on 2026-12-27: the selects are one AgentPicker, [below](#lokkit-ui-2026-12-27).*
  - **Record (not live):** the label, the reason, and "Plan with <agent> · <model> · <effort>" as plain text, leaving out a part that wasn't chosen; no controls.
- **Prefill:** the action's own values; else the project's planner default; else Home's own agent with "Default model". An agent, model or effort the lists don't hold is never preselected: the select falls back to the next source.
- **Agent select:** only the agents in `connected`. Changing it resets Model to "Default model" and Effort to the model's default.
- **Model select:** "Default model" first, then the agent's saved list with Lokkit's labels.
- **Effort select:** "Default effort" first, then the chosen model's levels. Disabled while Model is "Default model" or the model lists no levels.
- **States:**
  - **Default:** the clickable variant while Home is idle.
  - **Hover and active:** as `.button` and the small controls.
  - **Focus-visible:** the 2 px `--color-focus` ring with a 2 px offset on each select and button. *Superseded by M10d (Clear Glass), below.*
  - **Disabled:** live, but Home is working or waiting on a question: every select and button is disabled, and the existing line "Available when the agent finishes its turn." is tied to them with `aria-describedby`.
  - **Loading:** after Plan is clicked, every control is disabled and the card has `aria-busy` until the request answers.
  - **Empty:** an agent with no saved list shows only "Default model"; `connected` empty (no agent signed in) shows the reason and "Sign in to an agent to plan." in `--color-text-muted`, with Plan disabled. *Superseded by M10d (Clear Glass), below.*
  - **Error:** the server's refusal under the card in `--color-danger-text` with `role="alert"`; the selects keep the user's choice. *Superseded by M10d (Clear Glass), below.*
- **After success:** the card settles into its record, and Home's transcript gets Lokkit's notice "Planning started with <agent> · <model>." (task 6).
- **Tokens:** `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-focus`, `--font-ui`, `--text-xs`, `--text-sm`, `--space-1`, `--space-2`, `--space-3` and `--radius-2`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the card as ProposalCard (full-width row, at most 88ch). Each select has its label above it at `--text-xs` muted and is at most 16ch wide, ending its option label in an ellipsis; the three wrap as a group before the buttons. The same at every viewport. *Superseded by M10d (Clear Glass), below.*
- **Motion:** none.
- **Accessibility:** native `select` elements, each with a visible `label`; native `button`s; Tab order follows the reading order (Agent, Model, Effort, Plan, Dismiss); the card stays `role="group"` labelled by "Suggestion".
- **Agent text** (invariant 10): only the reason is the agent's, as plain text. Every option label and the button label are Lokkit's; a model's label comes from Lokkit's saved list, never from the card.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## WorkRow (M9b)

One live row in Home's transcript for each planner (a Plan session) and each Build in the project, written by Lokkit from the window's own state, never by an agent. A planner's pending question shows inside its row as the same QuestionCard. Frozen in the M9b plan (`m9b-home-work`), task 1 (2026-12-16), for tasks 7 and 8. Adds no token.

- **File path:** `src/app/renderer/Work.tsx` (`WorkRow`), the items and their places in `src/app/renderer/work.ts`, mounted by `Transcript` for a Home session and by `StartHome`, rules in `app.css`.
- **Base component:** new row. Reuses `.chat-row`, the `.mode-word` chip (the row sets `data-mode` to `plan` or `build`, so the chip takes that mode's colour and tint), `.button.button-small`, [QuestionCard](#questioncard) unchanged, and [ApproveBuildCard](#approvebuildcard-m9b) for an approve item. *Superseded by M10d (Clear Glass), below.*
- **Design delta:** not a redesign; new row kinds in the existing transcript.
- **Props/types:** `{ item: WorkItem; connected: readonly Cli[]; models?: ProjectStateView["models"]; approving?: string; approveError?: string; buildCap?: string; questionErrors?: Readonly<Record<string, string>>; onOpenThread(thread: string): void; onOpenReview(buildId: string): void; onOpenPlan(planId: string): void; onAnswer(session: string, questionId: string, answers: Record<string, string>): void; onApprove(planId: string, choice: { cli?: Cli; model?: string; effort?: string }): void }`.
- **Variants:**
  - **Build row:** the "Build" chip, the plan's title, then "<state> · <done>/<total>" with the words of `buildState` (Building, Paused, Needs you, Plan change, Ready to review, Merged, Discarded). Buttons: Open thread, always; Open review while ready to review; Open plan while a revision waits for approval. Never Merge, Discard, Resume or Approve revision: those stay in the Build's own panel, its review and the Plans pane.
  - **Planner row:** the "Plan" chip, the thread's label (as the thread list shows it), then one state: "Planning…" (starting or working), "Asking you" (a pending question), "Replied" (a turn ended with no pending question), "Idle" (also a turn the user stopped), "Ended" (the session exited, its tab still open) or "Closed" (the tab is gone). Button: Open thread, except for a closed planner with no saved thread.
    - **Asking:** under the line, "From <thread label>" in `--color-text-muted`, then each pending question as a QuestionCard. An answer here is the planner's own answer: the card in the planner's thread reads answered too. *Superseded by M10d (Clear Glass), below.*
    - **Replied:** under the line, the first 3 lines of the planner's last reply, at most 240 characters, ending in "…" when cut, as plain text in `--color-text-muted`. *Superseded by M10d (Clear Glass), below.*
  - **Approve item:** drawn by [ApproveBuildCard](#approvebuildcard-m9b).
- **States:**
  - **Default:** the line and its buttons.
  - **Hover and active:** as `.button`.
  - **Focus-visible:** the 2 px `--color-focus` ring with a 2 px offset on each button and on the QuestionCard's inputs. *Superseded by M10d (Clear Glass), below.*
  - **Disabled:** the QuestionCard while its answer is sending, as QuestionCard.
  - **Loading:** the QuestionCard's "Sending…" with `aria-busy`.
  - **Empty:** with no item, no row is drawn.
  - **Error:** a refused answer under its card in `--color-danger-text` with `role="alert"`, as QuestionCard ("Lokkit couldn't send your answer: the agent isn't waiting for it."). *Superseded by M10d (Clear Glass), below.*
- **Place in the transcript:** a row is placed after the transcript's last row when it first appears. It stays there while it updates (a task done, Planning… and back), and moves to after the last row only when it turns to something that wants the user: needs you, plan change, a revision waiting, ready to review, paused, asking, replied. A row whose work ended (merged, discarded, closed) stays where it is with its final state. Nothing about a row is saved or sent to Home's agent: a new Home, or a reload, lists only open work, after its first row. **M9c:** a new Home places its open rows under a [WhatNowHeading](#whatnowheading-m9c), what wants the user first; and when the user returns to Lokkit after the project's away time with something changed (the [M9c section of SessionPanel](SessionPanel.md#m9c-what-now-on-open-and-on-return)), every open row moves under one new heading after the last row, in that order. A row that isn't open stays where it is. After a gather, a row again moves only when it turns to something new that wants the user.
- **Tokens:** `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-focus`, `--color-mode-plan`, `--color-mode-plan-tint`, `--color-mode-build`, `--color-mode-build-tint`, `--font-ui`, `--text-xs`, `--text-sm`, `--space-1`, `--space-2`, `--space-3`, `--radius-2` and `--size-row`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** a full-width transcript row, at most 88ch, with a 1 px `--color-border` border, `--radius-2` corners and `--space-2` `--space-3` padding. One line at least `--size-row` high: the chip, the title (one line, ending in an ellipsis), the state in `--color-text-muted`, then the buttons pushed right; when the column is narrow the buttons wrap to a second line before the title shrinks below 12ch. A question or preview sits under the line with `--space-2` above it. The same at every viewport. *Superseded by M10d (Clear Glass), below.*
- **Motion:** none; a moved row is not animated, so there is nothing to reduce under `prefers-reduced-motion`.
- **Accessibility:** each row is `role="group"` with `aria-label` "<Build|Planner>: <title>, <state>"; native buttons; the state is words, never colour alone; Tab order follows the reading order. The transcript's status region says once, in Lokkit's words, what a row turned to: "A planner is asking you something", "A planner replied", "Build needs you", "Build ready to review", "Build requested". A row that moves keeps its React key, so focus and a QuestionCard's picks stay with it.
- **Agent text** (invariant 10): the plan's title, the thread's label, the questions and the preview are plain React text: no Markdown, no link, no raw HTML. Every state word and button label is Lokkit's.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## ApproveBuildCard (M9b)

Home's card for a Build a planner requested with `request_build`: the plan, Read plan, and the same Approve Build control as the Plans pane. Frozen in the M9b plan (`m9b-home-work`), task 1 (2026-12-16), for tasks 6–8. Adds no token.

- **File path:** `src/app/renderer/Work.tsx` (the approve item of `WorkRow`), the control `ApproveBuild` in `src/app/renderer/PlansPane.tsx`, rules in `app.css`.
- **Base component:** the WorkRow frame, and [ApproveBuild](PlansPane.md#m9b-the-agent-select-beside-approve-build) reused unchanged.
- **Design delta:** not a redesign; a new row kind in the existing transcript.
- **Props/types:** those of WorkRow; the item carries the plan (`PlanRecord`) and the agent the planner requested.
- **When it shows:** a draft plan with a build request that isn't a Build's revision. It goes once the plan is no longer a draft, the request is cleared, or the plan is cleared. A draft without a request is approved in the Plans pane, as before.
- **Variants:** one: a "Build requested" label (chip-sized, as a question's header), the plan's title, "<n> tasks", a Read plan button, then ApproveBuild (Agent, Build model, Build effort, the suggestion line, Approve Build).
- **Behaviour:** Read plan opens the Plans pane on the plan. Approve Build sends the window's own `build:approve` with the chosen agent, model and effort; the Electron process asks in its native confirmation, which names them. After a start, Home stays selected and the new Build's row appears; the card goes when the plan is no longer a draft.
- **States:** as ApproveBuild: default; hover and active as `.button`; focus-visible ring on each select and button; disabled while a Build is starting, at the Build cap (the reason as visible text), and for a plan with no tasks; loading ("Starting…", `aria-busy`); empty (no saved list: "Agent default" alone and the note to start a session); error (the refusal in `role="alert"`; a cancelled confirmation shows nothing).
- **Tokens:** those of WorkRow, and those of ApproveBuild.
- **Layout per breakpoint:** the WorkRow frame; the label, then the title and task count on one line, then Read plan, then the ApproveBuild block with its selects in one row that wraps. The same at every viewport.
- **Motion:** none.
- **Accessibility:** `role="group"` labelled "Build requested: <title>"; native `select`s with visible labels and native `button`s; Tab order: Read plan, Agent, Build model, Build effort, Approve Build.
- **Agent text** (invariant 10): only the plan's title is agent-written, as plain text. Option labels are Lokkit's, or a model's label from Lokkit's saved list.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## WhatNowHeading (M9c)

The heading over Home's gathered open work. Written by Lokkit, never by an agent; drawn from the window's state, never logged or sent to an agent. Frozen in the M9c plan (`m9c-what-now`), task 1 (2026-12-17), for tasks 6 and 7. Adds no token.

- **File path:** `src/app/renderer/Chat.tsx` (`Transcript`), its entry from `interleave` in `src/app/renderer/work.ts`, rules in `app.css`.
- **Base component:** new entry in the existing transcript; the type rule of StartHome's "Open work" heading (`.start-home-work-title`), under a new class `.work-heading`.
- **Design delta:** not a redesign. Home's transcript gains one heading above the gathered [WorkRow](#workrow-m9b)s.
- **Props/types:** `TranscriptWork` gains `heading?: number`, the row count the last gather was placed at, and `gathered?: number`, a count that changes with each gather. `interleave` returns `{ kind: "heading" }` before the first work row placed at `heading`.
- **Variants:** one. The text "What now?".
- **Order under it:** asking, needs you, plan change, ready to review, Build requested, paused, replied, then building or planning, then idle.
- **States:**
  - **Default:** the heading above the gathered rows.
  - **Hover, focus-visible, active, disabled and loading:** none; the heading isn't interactive.
  - **Empty:** with no row placed at `heading`, no heading is drawn. Only the newest gather has a heading; an earlier one's rows have moved under it.
  - **Error:** none.
- **Tokens:** `--font-ui`, `--text-sm`, `--color-text`, `--space-2`, `--space-3`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** a full-width transcript row, at most 88ch, `--space-3` above and `--space-2` below, semibold. The same at every viewport.
- **Motion:** none. A gather scrolls the transcript to the bottom once, without animation, so there is nothing to reduce under `prefers-reduced-motion`.
- **Accessibility:** an `h3`. The gathered rows keep their `role="group"` labels. The transcript's status region says once per gather, in Lokkit's words: "What now? <n> open." Colour is never the only signal: the heading is text.
- **Agent text** (invariant 10): none. The heading and the announcement are Lokkit's; the rows under it are WorkRows, unchanged.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M10a: Composer and picker (2026-12-19)

Bare: “Describe the work, or say “plan …””. Live: “Write to this conversation, or say “plan …””. In a live conversation disable the picker while starting, working or waiting, with a reason. Only idle changes switch agents or set model and effort.

Plain notices: “Busy: <name> is editing. This conversation makes the change when the checkout is free.” / “<name> is waiting for the checkout.” / “The checkout is free.”

- **File path:** `src/app/renderer/SessionPanel.tsx` (`StartConversation`, `AgentPicker`), `src/app/renderer/Chat.tsx` (`Composer`), `src/app/renderer/App.tsx`, `src/app/renderer/app.css`
- **Base component:** replace `StartHome` with `StartConversation`; reuse `Composer`; new `AgentPicker`, which reuses `SessionPicker` for Model and Effort
- **Design delta (redesign):** the centre's empty view: a title and two agent buttons → a title, a composer and a help line; open work list under it → removed (open work shows in its own conversation); colour, type, radius and spacing → unchanged (Signal) *Superseded by M10d (Clear Glass), below.*
- **Props/types:** `StartConversation { choice: { cli; model?; effort? }; models; connected; busy?: boolean; error?: string; draft: string; onDraft(text); onChoice(choice); onSend(text) }`. `AgentPicker { cli; model?; effort?; models; connected; disabled?: boolean; reason?: string; onChange(choice) }`. `Composer` gains `placeholder?: string`, `picker?: ReactNode`, `value?` and `onChange?` for a kept draft
- **Variants:** bare (no conversation yet); a live conversation's composer uses the same `Composer` with its picker
- **States:** default (field empty, Send disabled); hover and active as today's buttons and selects; focus-visible 2 px `--color-focus`; disabled (picker and field while starting); loading ("Starting…" on Send, `aria-busy`); empty (no signed-in agent: the picker lists both, each "(not signed in)", and Send still works and leads to sign-in); error (the refusal under the composer, `role="alert"`, the draft kept) *Superseded by M10d (Clear Glass), below.*
- **Tokens (by name):** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-danger-text`, `--font-ui`, `--text-sm`, `--space-1` to `--space-4`, `--radius-1`, `--size-row`, `--size-composer-max` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** one column, centred in the centre column, as wide as the column up to the transcript's own maximum; title above, the composer with the picker at its lower left and Send at its lower right, the help line below. The same at 900×600, 1200×800, 1280×800 and 1680×1050; below a 480 px centre column the picker wraps, and Send stays at the lower right (§28 fixes, below)
- **Motion:** none; nothing to reduce
- **Accessibility:** `section` with `aria-labelledby` its `h2`; the field's label is "Message to a new conversation"; Agent, Model and Effort selects each have an accessible name; Enter sends, Shift+Enter adds a line; ⌘T and "+ New conversation" move focus to the field; the start and its refusal are announced in the window's status region; targets at least 24 × 24 px
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10a: work placement (2026-12-19)

Keep placement separately per conversation. Gather only its own workers on first placement and on a qualifying return. Ask only the selected idle, running conversation, never while a Build is ready for review.

- **File path:** `src/app/renderer/work.ts`, `src/app/renderer/App.tsx`, `src/app/renderer/SessionPanel.tsx`
- **Base component:** reuse `WorkRow`, `Transcript` and the "What now?" heading unchanged
- **Design delta (redesign):** unchanged (which rows a transcript holds changes; no visual property does)
- **Props/types:** `workItems(sessions, chats, state, conversation, previous?)`; no component prop changes
- **Variants:** as M9b and M9c
- **States:** default, hover, focus-visible, active, disabled, loading, empty and error are `WorkRow`'s own, unchanged; empty for a conversation with no workers: no rows and no heading
- **Tokens (by name):** none new; `WorkRow`'s existing tokens
- **Layout per breakpoint:** unchanged
- **Motion:** none
- **Accessibility:** unchanged: a new or moved row is announced once in the transcript's status region; a row keeps its React key wherever it moves
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10b: WorkRow with Open, Reply and answered (2026-12-19)

Frozen in the M10b plan (`m10b-window`), task 1, for tasks 4, 7, 8 and 11. Matches the boards Main, Reply, PlanChange, BuildNeeds and Marker. A worker's row is how the conversation reaches it: Open opens the [WorkerModal](WorkerModal.md); Reply answers it in place. Supersedes the M9b WorkRow's buttons, its "Plan" chip and its move rule for replied and paused.

- **File path:** `src/app/renderer/Work.tsx` (`WorkRow`, `ReplyBox`), `src/app/renderer/work.ts` (needs-you, answered, placement), `src/app/renderer/Chat.tsx` (the marker), `src/app/renderer/app.css`
- **Base component:** restyle `WorkRow`; reuse `QuestionCard`, `ApproveBuild` and `.button.button-small`
- **Design delta (redesign):**
  - chip "Plan" → "Planner" (violet, `--color-mode-plan` on `--color-mode-plan-tint`); "Build" unchanged (green) *Superseded by M10d (Clear Glass), below.*
  - "Open thread" → "Open" (opens the WorkerModal on Chat); "Open review" → opens the WorkerModal on Review; "Read plan" → "Read the plan" (opens the planner's WorkerModal on Plan); "Open plan" (a waiting revision) → the plan-change actions below
  - Reply: none → a "Reply" button on every row whose worker hasn't ended (not merged, discarded, or a closed planner with no saved thread)
  - a row that needs the user: plain border → a 1 px `--color-warning-text` border, and its state word in `--color-warning-text` on `--color-warning-bg` (always also in words) *Superseded by M10d (Clear Glass), below.*
  - an answered row: → its state reads "answered" in `--color-text-muted`, and its border returns to `--color-border` *Superseded by M10d (Clear Glass), below.*
  - a Build with a revision waiting: "Open plan" → "Approve revision…", "Show changes", "Dismiss" (moved from the session panel's plan-change lines); Approve revision… asks in the native confirmation as before
- **Reply box:** opens inside the row, under its line: a label "Reply to Planner · <title>" or "Reply to Build · <title>", a textarea (same limits as the Composer: at most 64 KiB), then "Send to planner" or "Send to Build", and "Cancel". Sending to a running worker goes to its own session; to a paused Build or a closed saved planner it resumes the worker with the text as its first message. While sending, the button reads "Sending…" with `aria-busy`. On failure the text stays and the reason shows under it in `--color-danger-text` with `role="alert"` ("Lokkit couldn't resume the planner: …" or "Lokkit couldn't send your reply: …"). On success the box closes and the row reads "answered". The conversation's agent gets nothing. *Superseded by M10d (Clear Glass), below.*
- **Asking:** the row keeps "From <label>" and each pending QuestionCard, and Reply under them. Answering either way makes the row "answered". A Reply is the answer to every question shown, in the user's own words, as Other is (L23). *Superseded on 2026-12-27: with one question and one choice, Reply sits beside Submit, [below](#lokkit-ui-2026-12-27).*
- **Place in the transcript (supersedes M9b):** a row moves to after the last row only when it turns into something that needs the user: asking, Build needs you, plan change, a revision waiting, Build requested, ready to review. Replied and paused update in place and add nothing to the count. A row never lands inside the conversation's running reply: while the conversation's turn runs, new and moved rows wait, then appear after the turn's last row when it ends. An answered row stays where it is until its worker needs the user again.
- **"needs you ↓":** when a row turns into needs-you while the transcript is scrolled up (not within 8 px of the bottom), the view stays put and a "needs you ↓" button floats at the transcript's bottom edge, centred above the composer. Choosing it scrolls the row into view and hides the button; reaching the bottom hides it too. `--color-warning-bg`/`--color-warning-text`, `--radius-2`, `--text-xs` semibold, at least 24 px high. *Superseded by M10d (Clear Glass), below.*
- **Props/types:** `WorkRowProps` loses `onOpenThread`, `onOpenReview`, `onOpenPlan`; gains `onOpen(item: WorkItem, tab?: WorkerTab): void`, `onReply(item: WorkItem, text: string): Promise<string | undefined>` (the refusal, or nothing), `onApproveRevision(buildId: string, planId: string): void`, `onDismiss(buildId: string): void`. `WorkRowProps` gains `answered?: boolean`, from `work.ts`'s `Answered` map (item key → the attention it had when answered), so the counts need no placement (amended in task 7).
- **Variants:** Build row (building, paused, needs you, plan change, revision waiting, ready to review, merged, discarded); planner row (planning, asking, replied, idle, ended, closed); Build requested card; each needs-you or not, answered or not, Reply open or closed
- **States:** default; hover/active as `.button`; focus-visible 2 px ring on every button, select and the textarea; disabled (Send while blank or sending; the plan-change buttons while one is sending); loading "Sending…"; empty (no row); error (as above, and a refused answer as QuestionCard)
- **Tokens (by name):** WorkRow's M9b tokens, plus `--color-warning-bg`, `--color-warning-text`, `--color-danger-text` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** as M9b; on a conversation 550 px or wider the chip, title, state and buttons sit on one line; narrower, the buttons wrap to a second line before the title shrinks below 12ch. The Reply box is full row width. At the 900×600 window (conversation about 610 px) rows stay on one line.
- **Motion:** none
- **Accessibility:** `role="group"` labelled "<Planner|Build>: <title>, <state>"; Reply moves focus into the textarea; Esc in the box is Cancel and returns focus to Reply; the status region announces once what a row turned to (M9b's words) and "Reply sent"; the marker is a native button with its text; Merge and Discard never appear on a row
- **Agent text** (invariant 10): titles, labels, questions and previews stay plain React text; every label is Lokkit's
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10c: CommitOfferCard (2026-12-20)

Frozen in the M10c plan (`m10c-commits`), task 1, for tasks 7 and 8. Matches the boards CommitOffer and SharedFile, with one recorded delta. A conversation's offer to commit its own edits: the agent writes the files and the message through `propose`, Lokkit keeps only files that changed during the conversation's claim, and only the user's Commit commits ([invariant 4](../../engineering/invariants.md)). `Transcript` draws it for a `proposal` row whose event names an offer (`offer: "o-…"`), from the pushed project state's `offers`, in live and saved transcripts alike; `settleProposals` never turns it into a record.

- **File path:** `src/app/renderer/Offer.tsx` (`CommitOfferCard`, `OfferRow`), `src/app/renderer/Chat.tsx` (the `proposal` row that names an offer), `src/app/renderer/app.css`
- **Base component:** new; reuses `.button.button-small`, the M10a waiting block ([BuildReview](BuildReview.md), "M10a: a merge that waits") and the WorkRow card frame
- **Design delta (redesign):** the board's header state "Not committed · on main" → "Not committed": the branch can change before the click, so only the committed state names it ("Committed <sha7> · on <branch>"). Everything else as the boards.
- **Props/types:** `{ offer: OfferView; conversation: string; waiting?: { line: string }; busy?: boolean; error?: string; onCommit(id: string, message: string): void; onDecline(id: string): void; onCancelWait(id: string): void }`, where `OfferView = { id; conversation; files: string[]; message; state: "offered" | "declined" | "committed" | "empty"; commit?: { sha; branch; files: string[] }; taken: { path; conversation; sha }[] }`
- **Variants and text:**
  - **Offered:** a chip "Commit", then "<n> changed file" or "<n> changed files", then "Not committed" in `--color-text-muted`; the files (monospace list); the label "Commit message, written by the conversation"; a text field holding the message (one line, growing to 4 lines for a multi-line message); Commit (primary) and Not now. *Superseded by M10d (Clear Glass), below.*
  - **Declined (Not now):** the header and files, the message as plain text, and a single Commit, which commits that stored message.
  - **Waiting:** the M10a block, "Commit waits for the checkout" / "<name> is editing the checkout. The commit goes in when its turn ends; nothing has changed yet." / "Cancel"; while Lokkit merges or sets up docs: "Lokkit is merging a Build. The commit goes in when it ends; nothing has changed yet."
  - **Committing:** Commit reads "Committing…" with `aria-busy`.
  - **Committed:** the header reads "Committed <sha7> · on <branch>", then the files that went in; no buttons.
  - **Empty:** "Nothing left to commit"; no buttons.
  - **Taken:** one line per file under the buttons, "<file> already went in with <conversation>'s commit <sha7>.", and that file struck from the list (`text-decoration: line-through`, `--color-text-muted`). *Superseded by M10d (Clear Glass), below.*
  - **Gone:** an offer no longer kept (pruned past 500, or unknown) reads "This commit offer is no longer kept."
- **States:** default (offered); hover, focus-visible and active as `.button`; disabled (Commit while the message is blank or over 2,000 characters, and while busy or waiting); loading ("Committing…"); empty ("Nothing left to commit"); error (the server's reason under the buttons in `--color-danger-text`, `role="alert"`, the typed message kept) *Superseded by M10d (Clear Glass), below.*
- **Tokens (by name):** `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--radius-2`, `--space-2`, `--space-3`, `--text-sm`, `--text-xs`, `--font-mono` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** a full-width transcript row, at most 88ch, with a 1 px `--color-border` border, `--radius-2` corners and `--space-3` padding. From a 550 px conversation the chip, count and state sit on one line; narrower, they wrap. The field is full width. Buttons wrap before shrinking under 24 px. *Superseded by M10d (Clear Glass), below.*
- **Motion:** none
- **Accessibility:** `role="group"` labelled "Commit offer: <n> files, <state>"; the field is a labelled `textarea` (`rows` 1 to 4); Commit and Not now are native buttons of at least 24 × 24 px with the focus ring; Not now moves focus to the remaining Commit; the waiting block is `role="status"`; the transcript's status region announces a state change once
- **Agent text** (invariant 10): the files, the message and the conversation names are plain React text; every label and button text is Lokkit's
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10d: Clear Glass (2026-12-20)

The chat view in Clear Glass, keeping the Worklog. Frozen in the M10d plan (`m10d-clear-glass`), task 2 (2026-12-20). Look only: copy, labels, behaviour, keyboard, layout logic and structure are unchanged. A line above marked *Superseded by M10d (Clear Glass), below.* is superseded for its look only; its words and behaviour stand. See the [design README](../README.md#chat-worklog).

- **File path:** the chat, work, proposal and offer rules in `src/app/renderer/app.css`; `Chat.tsx`, `Work.tsx`, `Proposal.tsx` and `Offer.tsx` only if a class is needed.
- **Base component:** restyle Transcript, the "needs you ↓" marker, Composer, QuestionCard, ProposalCard and PlanHandoff, WorkRow with its Reply box, ApproveBuildCard, WhatNowHeading and CommitOfferCard.
- **Design delta (Signal → Clear Glass):**
  - **Transcript:**
    - **Ground:** `--color-bg` → none of its own: the transcript sits on the centre column's glass.
    - **Hairlines between turns:** 1 px `--color-border` → 1 px `--glass-stroke`.
    - **The user's rule:** 2 px in the mode colour → 2 px `--control-stroke`, the same for every conversation and worker.
    - **Prose:** `--font-ui` `--text-sm` → `--type-body` in `--ink`, still capped at 88ch.
    - **Tool line:** one `--size-row` (28 px) line → at least `--size-control` high, on `--code-ground` with `--radius-sm`, SF Mono 12/16 in `--ink-muted`. *Superseded by Chat previews (2026-12-27), below.*
    - **Expanded output or diff:** a `pre` on `--color-code-bg` → on `--code-ground`, `--type-code`, `--radius-sm`; it still scrolls sideways. *Superseded by Chat previews (2026-12-27), below.*
    - **Notices:** muted → `--ink-muted`; an error notice `--color-danger-text` → `--danger`.
  - **"needs you ↓" marker:** `--color-warning-bg` and `--color-warning-text`, `--radius-2`, `--text-xs` → a float glass pill: `--glass-fill-modal` over `--ambient-base`, `--shadow-modal`, `--radius-pill`, `--type-caption` in `--attention`; at least `--size-control` high.
  - **Composer:** a field docked above a 1 px `--color-border` line → a strong glass pane: `--glass-fill-strong` (no sheen), 1 px `--glass-stroke`, `--shadow-glass`, `--radius-xl`, `--space-3` padding. The textarea inside has no border or fill of its own; its placeholder `--ink-muted`. The focus ring goes on the pane (`:focus-within`). The picker: transparent, 1 px `--glass-stroke`, `--radius-md`, `--type-caption` in `--ink-muted`, `--size-button` high; hover `--glass-fill` with `--ink`. Send is the primary Button; Stop a Button; both `--size-button` high (were 24 px).
  - **Cards** (QuestionCard, ProposalCard and PlanHandoff, WorkRow, ApproveBuildCard, CommitOfferCard): a 1 px `--color-border` box with `--radius-2` and `--space-2`/`--space-3` padding → inset glass: 1 px `--glass-stroke`, `--radius-lg`, no fill, no sheen, `--space-3` `--space-4` padding. One fill deep: inside a card only a strong field takes a fill.
  - **Kind chips:** `.mode-word` in the mode colour on its tint, `--radius-2`, `--text-xs` → the Badge: "Planner" `--planner` on `--planner-tint`, "Build" `--build` on `--build-tint`, `--radius-pill`, `--type-caption`.
  - **The "Commit" chip:** → a quiet Badge: `--ink-muted` on `--glass-fill`, `--radius-pill`, `--type-caption`.
  - **Row and card titles:** → `--type-body-strong`. **States and meta** ("Planning…", "Not committed", "From <label>", the reply preview): `--color-text-muted` → `--type-caption` or `--type-body` in `--ink-muted`.
  - **A row that needs the user:** a 1 px `--color-warning-text` border and the state on `--color-warning-bg` → a 1 px `--attention` border and the state word in `--attention`, with no tint behind it.
  - **Answered:** `--color-text-muted`, border back to `--color-border` → the state in `--ink-muted`, the border back to `--glass-stroke`.
  - **Reply box:** → inset glass with `--radius-md` and `--space-3` padding; its label `--type-caption` in `--ink-muted`; the textarea is the strong field (`--glass-fill-strong`, 1 px `--control-stroke`, `--radius-sm`, at least 36 px high); "Send to planner" / "Send to Build" and Cancel as Buttons.
  - **Commit message field:** the strong field, as the Reply box's.
  - **Files** (CommitOfferCard, a taken file): `--font-mono` in `--ink-muted`; a taken file stays struck through (`text-decoration: line-through`) in `--ink-muted`.
  - **Selects** (PlanHandoff, ApproveBuild): the small controls → the Composer's picker, closed; the open menu stays native. Their labels `--type-caption` in `--ink-muted`.
  - **Buttons:** Approve Build and Commit are the primary Button; Not now, Open, Read the plan, Dismiss and the other row actions quiet Buttons; Reply a Button.
  - **Checkout wait** (CommitOfferCard "Commit waits for the checkout"): the M10a warning block → the Alert in `--attention`: 1 px `--attention` border on `--attention-tint`, the title in `--attention`; Cancel a Button.
  - **WhatNowHeading:** `--font-ui` `--text-sm` semibold `--color-text` → `--type-body-strong` in `--ink`.
  - **Radios and checkboxes:** native, unchanged.
  - **Errors:** `--color-danger-text` → `--danger`, `role="alert"` unchanged.
  - **Focus ring:** 2 px `--color-focus` → 2 px `--focus`, offset 2 px; the composer takes it as a whole.
  - **Motion:** unchanged, none; buttons fade their fills as Button.
- **Tokens:** `--glass-fill`, `--glass-fill-strong`, `--glass-fill-modal`, `--glass-stroke`, `--shadow-glass`, `--shadow-modal`, `--ambient-base`, `--code-ground`, `--control-stroke`, `--ink`, `--ink-muted`, `--planner`, `--planner-tint`, `--build`, `--build-tint`, `--attention`, `--attention-tint`, `--danger`, `--action`, `--on-action`, `--focus`, `--surface-solid`, `--surface-solid-raised`, `--type-body`, `--type-body-strong`, `--type-caption`, `--type-code`, `--font-mono`, `--radius-pill`, `--radius-sm`, `--radius-md`, `--radius-lg`, `--radius-xl`, `--size-control`, `--size-button`, `--size-composer-max`, `--space-1` to `--space-4`, plus Button's.
- **States:**
  - **Default:** as above.
  - **Hover:** buttons as Button; the picker `--glass-fill` with `--ink`.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on every button, select, field, input and tool line; on the composer's pane through `:focus-within`.
  - **Active:** a pressed tool line or button, as Button.
  - **Disabled:** as Button (`--ink-muted`, no fill); disabled inputs native.
  - **Loading:** "starting…", "working…", "Sending…", "Starting…", "Committing…" in `--ink-muted`, with `aria-busy` as before.
  - **Empty:** "Send a message to start." and the other empty lines in `--ink-muted`.
  - **Error:** `--danger` with `role="alert"`.
- **Reduce transparency:** the centre column → `--surface-solid`; the composer (strong) → `--surface-solid-raised`; the marker (float) → `--surface-solid-raised`; fields and buttons → `--surface-solid`, a hovered button `--surface-solid-raised`; the primary button stays `--action`; quiet buttons stay transparent; the cards stay clear (inset); `--code-ground` unchanged.
- **Boards:** Main, Reply, Marker, Start (the bare composer), StartSent, PlanChange, ClaimHolder, ClaimWait, CommitOffer, WhatNow, BuildNeeds, SignedOut, SharedFile and Reduced, each with its `Light-*` twin; the worker's chat in PlannerPlan, Bubble and Revision.
- **Decided in the build (2026-12-21), where the plan was silent:**
  - A tool line's hover and a question option's hover: `--color-surface` → `--glass-fill`, as a quiet button's hover.
  - A question's header and "Suggestion": the quiet Badge (`--ink-muted` on `--glass-fill`, `--radius-pill`, `--type-caption`). "Build requested" is a state word on its row: `--type-caption` in `--attention`, as the Main board shows it.
  - A WorkRow line's height: from its padding (`--space-3` `--space-4`) and its `--size-button` buttons, as the Clear Glass WorkerRow, not from `--size-row`.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

## M11a: attachments and mentions (2026-12-21)

Files, folders and images attached to a message, and the @ list of project files. Frozen in the M11a plan (`m11a-attachments`), task 1. Direction "Worklog", picked by the project owner on 2026-12-21 from three described directions (Worklog, Ledger, Tray): description-only, no design files and no snapshot. Clear Glass pins colour, type, radius and motion; nothing here adds a colour token. Additive: no component or token is superseded.

**Rules:**

- **Pills are inset:** 1 px `--glass-stroke`, no fill, `--radius-pill`, `--type-caption`; the kind word in `--ink-muted`, the name in `--ink`. The Composer is already a strong pane on a column, so a filled pill would be a third layer ([legibility rule 2](../README.md#legibility-rules-for-clear-glass)): text stays one fill deep.
- **The kind is said in words:** "folder", "file" or "image", then " · ", then the name. No icon and no glyph: Remove is the word "Remove".
- **An image's thumbnail is the user's own content, not an icon.** It is `--size-thumb` square with `--radius-sm`, and its preview is at most `--size-preview` on its long side. Both come only from Lokkit's Electron process, as `data:` URLs, and only for files that are images. An agent's Markdown images stay plain text.
- **An @ pick is text, not a pill:** it stays in the sentence as `@<project-relative path>`, so word order is kept.
- **The @ list is a float pane** (`--glass-fill-modal` over `--ambient-base`, 1 px `--glass-stroke`, `--shadow-modal`, `--radius-md`). The active option is marked by a 2 px `--control-stroke` rule on its left and `--ink`; the others are `--ink-muted`. Never a second fill.
- **Motion:** none.
- **Tokens added:** the size primitives `--size-thumb` (28 px), `--size-preview` (320 px) and `--size-menu-max` (240 px). *Superseded on 2026-12-27: 392 px, [below](#lokkit-ui-2026-12-27).*
- **Not covered:** [WorkRow](#m10b-workrow-with-open-reply-and-answered-2026-12-19)'s Reply box stays text only.

**Copy:**

- "Attach…"; "Remove"; "Drop to attach".
- Kinds: "folder", "file", "image". States: "missing"; "saving…".
- "Lokkit can attach only files and folders on this Mac, or images."
- "That's more than 20 attachments."
- "No files match."
- "This folder isn't a git repository, so Lokkit can't list its files. Drop or attach a file instead."
- "More files match. Keep typing."
- Announced: "<n> attached"; "<n> files match".

### Composer: pills, Attach…, paste and drop

A file, folder or image dropped on the chat column, pasted into the field or picked with Attach… becomes a pill in the Composer, and Send carries its path. Send is on with text or with at least one pill.

- **File path:** `src/app/renderer/Chat.tsx` (`Composer`, new `AttachmentPills`), new `src/app/renderer/attach.ts` (pure helpers: add with de-duplication and the 20 limit, kind hint from the dropped item, labels), `SessionPanel.tsx` and `App.tsx` (state, the drop zone, the menu command), `app.css`.
- **Base component:** reuse `Composer`; new `AttachmentPills`; Attach… reuses the quiet Button.
- **Design delta:** Composer pane → gains a pill row above the field, shown only when it has pills or a drag is over the column; foot → gains Attach… left of the picker; *Superseded on 2026-12-27: Attach is the paperclip, [below](#lokkit-ui-2026-12-27).* everything else unchanged (frozen in M10d).
- **Props/types:** `Composer` gains `attached?: DraftAttachment[]`, `onAttached?(next)`, `onAttach?()`, `dragging?: boolean`; `onSend(text, paths)`. `DraftAttachment { kind; path; name }`. The owner holds the list (App for the bare composer, beside the draft; SessionPanel for a session), so a failed start keeps it and Send clears it.
- **Variants:** no pills; pills; dragging ("Drop to attach" in the row, a 2 px `--control-stroke` outline on the pane).
- **States:** default; hover and active as Button; focus-visible ring on each Remove and on Attach…; disabled with the field (`starting`, `ended`, `error`); loading (a pasted image saving: its pill reads "image · saving…", Send off until it ends); empty (no row); error (one line under the field, `role="alert"`, the copy above; the draft kept).
- **Tokens:** `--glass-stroke`, `--control-stroke`, `--ink`, `--ink-muted`, `--danger`, `--focus`, `--type-caption`, `--radius-pill`, `--radius-sm`, `--size-control`, `--size-thumb`, `--space-1` to `--space-3`, plus Button's.
- **Layout per breakpoint:** the row wraps; a name is cut at 28ch with an ellipsis, the full path in `title`; the same at every viewport.
- **Motion:** none; nothing to reduce.
- **Accessibility:** the row is a list labelled "Attachments"; each pill reads "<kind> · <name>"; Remove is a button named "Remove <name>", and focus moves to the next pill or the field; adding or removing is announced ("2 attached"); ⇧⌘A and Attach… open the native dialog for the active Composer; a drop anywhere else in the window does nothing.
- **Verification viewports:** 900×600, 1200×800, 1280×800, 1680×1050; light, dark, Reduce transparency.

### Transcript: a sent message's pills and the image preview

A user's row shows its text, if any, then its pills. An image pill is a button that shows its preview under the row.

- **File path:** `src/app/renderer/Chat.tsx` (the user row, `AttachmentPills` read-only), `chat.ts` (`applyChatEvent` keeps `attachments`), `app.css`.
- **Base component:** reuse `AttachmentPills` without Remove.
- **Design delta:** user row → gains a pill line under its text, inside the same 2 px `--control-stroke` rule; a row with no text shows the pills alone; otherwise unchanged.
- **Props/types:** `Transcript` gains `thumbs?(path, size): Promise<string | null>`; without it no image is drawn (tests).
- **Variants:** file, folder, image, image expanded, missing.
- **States:** default; hover `--glass-fill` on an image pill, as a tool line; focus-visible ring; active as a tool line; disabled none; loading (the pill shows its words until the thumbnail arrives); empty (no line); error ("<kind> · <name> · missing" in `--ink-muted`, not a button).
- **Tokens:** `--glass-stroke`, `--glass-fill`, `--ink`, `--ink-muted`, `--focus`, `--type-caption`, `--radius-pill`, `--radius-sm`, `--size-control`, `--size-thumb`, `--size-preview`, `--space-1` to `--space-3`.
- **Layout per breakpoint:** pills wrap; the preview is at most `--size-preview` on its long side, left-aligned under the row; the same at every viewport.
- **Motion:** none.
- **Accessibility:** an image pill is a `button` with `aria-expanded`; the preview is an `img` whose `alt` is the file name; file and folder pills are text; the full path is in `title`.
- **Verification viewports:** as the Composer's.

### MentionList: the @ list

Typing `@` at the start of the text or after white space opens a list of matching project files and folders above the field. It filters as the user types, and a pick replaces the token with `@<project-relative path>` and a space (`@"<path>"` when the path has white space; a folder ends in `/`).

- **File path:** `src/app/renderer/Chat.tsx` (`Composer`, new `MentionList`), `attach.ts` (`mentionAt(text, caret)`, `insertMention`), `SessionPanel.tsx` (passes the search for its session; the bare composer searches the project), `app.css`.
- **Base component:** new `MentionList`, a float pane.
- **Design delta:** new; the Composer is unchanged while the list is closed.
- **Props/types:** `Composer` gains `mentions?: { search(query): Promise<{ ok: true; hits: { path; kind }[]; more: boolean } | { ok: false; error: string }> }`; without it `@` is plain text.
- **Variants:** results; "No files match."; "More files match. Keep typing." as a last line; the not-a-repository line.
- **States:** default; hover as the active option; focus stays in the field (`aria-activedescendant`); active option marked by the 2 px `--control-stroke` rule and `--ink`; disabled with the field; loading keeps the last results; empty and error as the variants.
- **Tokens:** `--glass-fill-modal`, `--ambient-base`, `--glass-stroke`, `--shadow-modal`, `--control-stroke`, `--ink`, `--ink-muted`, `--surface-solid-raised`, `--type-body`, `--type-caption`, `--font-mono`, `--radius-md`, `--size-control`, `--size-menu-max`, `--space-1` to `--space-3`.
- **Layout per breakpoint:** anchored above the Composer, as wide as it; at most `--size-menu-max` high, then it scrolls; each option one line, the path in mono, cut at the start with the file name kept, the kind word at the right.
- **Motion:** none.
- **Accessibility:** the field takes `aria-autocomplete="list"`, `aria-expanded`, `aria-controls` and `aria-activedescendant`; the list is a `listbox` of `option`s named "<path>, <kind>"; ↑ and ↓ move, Enter or Tab picks, Escape closes the list and does not stop the turn, and typing past the token closes it; the result count is announced; under Reduce transparency the pane is `--surface-solid-raised`.
- **Verification viewports:** as the Composer's.

## M11b: skills, Lokkit objects and actions in the Composer (2026-12-21)

Skills, Lokkit objects (plans, conversations, Builds) and Lokkit's own actions, picked from `/` and `@` in the Composer. Frozen in the M11b plan (`m11b-composer`), task 1, for tasks 6 and 7. Extends Clear Glass and M11a: no redesign, no new token, no colour beyond the ones named here. The attachment row and M11a's pills above the field are unchanged. Where the plan was silent, the words and choices below were decided in task 1.

**Rules:**

- **One field, two kinds of content:** the Composer's field holds text and inline pills, in order. A pill is atomic: the caret steps over it, Backspace or Delete next to it removes the whole pill, and it never splits.
- **Inline pills look like M11a's pills:** inset, 1 px `--glass-stroke`, no fill, `--radius-pill`, `--type-caption`, padded `0 --space-2`; the kind word in `--ink-muted`, the name in `--ink`. They sit on the text's baseline and fit its 20 px line, so a line with a pill is no taller than one without. No icon, no glyph, no colour per kind.
- **The kind is said in words:** "skill", "plan", "conversation" or "Build", then " · ", then the name, then for an object " · " and its status as captured. A name is cut at 28ch with an ellipsis; the full name, and a skill's source and file, are in `title`.
- **A skill pill is text with a source:** "skill · <name> · <source>", where the source is "Lokkit", "personal" or "project". It is not a button.
- **An object pill is a snapshot:** its name and status are one button that opens the preview. What the agent gets is the snapshot shown there, as of its time; picking the object again replaces it with a fresh one.
- **Unavailable is said in words and in `--danger`:** a skill the active agent can't use (after an agent switch, or its file is gone) reads "skill · <name> · unavailable", with the last word in `--danger`, and Send stays off until it is removed or picked again.
- **Lists are grouped, never coloured:** the `@` and `/` lists are M11a's float pane with named groups. A group's heading is `--type-caption` in `--ink-muted`, not an option.
- **Plain text in, plain text out:** copying a draft copies plain text (a skill as `/<name>`, an object as `@plan <name>`, `@conversation <name>` or `@build <name>`); pasting never makes a pill, and no HTML is read from the clipboard or a drop.
- **Motion:** none, including under `prefers-reduced-motion`.

**Copy:**

- Kinds: "skill", "plan", "conversation", "Build". Sources: "Lokkit", "personal", "project". State: "unavailable".
- `@` groups: "Files", "Folders", "Plans", "Conversations", "Builds". `/` groups: "Skills", "Actions".
- Actions, in this order, each only where it is available: "Attach Files…", "Show Plans and Notes", "Defaults…", "Build Setup Command…", "Connections…" (called "MCP Servers…" until 2026-12-28). The last three open their [Settings](Settings.md) sections.
- "Nothing matches." (`@`); "No skills or actions match." (`/`); "More match. Keep typing."; the M11a not-a-repository line, under Files only, with the other groups still listed.
- Announced: "<n> matches" (one: "1 match"); "<n> skills and actions".
- "<name> isn't available to <agent>. Remove it or pick it again to send."
- Preview: the title "<Kind>: <name>"; "As of <time>."; "Lokkit sends this to the agent as data, as it was then. Pick it again to refresh."; "Shortened to fit." when the summary was cut; "Close".
- The send's own refusals (a skill not allowed, a changed file, a sign-in) are the server's words in the existing error line, with "Nothing was sent." where nothing was.

### Composer: the field with inline pills

The Composer's field becomes a multiline textbox that holds text and pills, in the bare composer, a live conversation and a worker's Chat tab. WorkRow's Reply box stays a plain textarea.

- **File path:** `src/app/renderer/Chat.tsx` (`Composer`, new `DraftField` and `InlinePill`), `draft.ts` (the ordered draft), `attach.ts` (triggers), `SessionPanel.tsx` and `App.tsx` (the owners), `app.css`.
- **Base component:** reuse the `Composer` shell, its pane, foot, picker, attachment row and buttons; replace its `textarea` with `DraftField`; new `InlinePill`.
- **Design delta:** the field: `textarea` → a `role="textbox"` `aria-multiline="true"` element with the same label, placeholder, `--type-body`, `--ink`, growth to `--size-composer-max` and then scrolling; inline pills new; everything else as M11a.
- **Props/types:** `Composer`'s `value?: string` and `onChange?(text)` become `draft?: Draft` and `onDraft?(next: Draft)`; `onSend(draft, paths)`; `textareaRef` becomes `fieldRef` (a focus handle: `focus()`); new `skills?: ComposerSkills`, `objects?: ComposerObjects`, `actions?: ComposerAction[]` and `unavailable?: string[]` (the ids of picked skills the agent can't use). `Draft` is the ordered parts (text, skill, object) from `draft.ts`.
- **Variants:** empty (the placeholder); populated (text, pills or both); pending (a send in flight: Send reads "Sending…" with `aria-busy`, the field stays editable, and only the content the server acknowledged is cleared, so newer edits stay); invalid (an unavailable skill, or over 64 KiB: the error line and Send off).
- **States:** default as above; hover on an object pill's button: its border `--control-stroke`; active: the same; focus-visible: the 2 px `--focus` ring, offset 2 px, on the pane (`:focus-within`) and on an object pill's button; disabled with the field (`starting`, `ended`, `error`), and Send off with its reason as `title` and in the error line; loading: as M11a, plus "Sending…"; empty: Send off until there is text, a pill or an attachment; error: one line under the field in `--danger` with `role="alert"`, the draft kept.
- **Tokens:** `--glass-stroke`, `--control-stroke`, `--ink`, `--ink-muted`, `--danger`, `--focus`, `--type-body`, `--type-caption`, `--radius-pill`, `--space-1`, `--space-2`, `--size-control`, `--size-composer-max`, plus the Composer's.
- **Layout per breakpoint:** one column; pills wrap with the text, never past the field's edge. At 900×600 the field keeps the centre column's width and wraps; at 1200×800, 1280×800 and 1680×1050 it keeps the centre column's width beside Plans and notes. A worker's Chat tab: the same inside the WorkerModal.
- **Motion:** none.
- **Accessibility:**
  - The field keeps its label ("Message to <agent>", "Message to a new conversation") and `aria-describedby` for the error line.
  - Each pill is one unit for a screen reader: its words as text, the kind first.
  - Tab from the field reaches each object pill's button in order, then Attach…, the picker and Send. Enter or Space on it opens the preview.
  - IME: nothing is triggered, picked or sent while composing.
  - ⌘Z and ⇧⌘Z undo and redo typing, a pick and a pill's removal, in order.
  - Enter sends, Shift+Enter adds a line, Escape stops while working (as before) unless a list or the preview is open.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050; light, dark and Reduce transparency.

### Composer: the object preview

An object pill's button opens its snapshot, exactly as the agent will get it.

- **File path:** `src/app/renderer/Chat.tsx` (new `SnapshotPreview`), `app.css`.
- **Base component:** the dialogs' native `<dialog>` with `showModal()` ([the dialog shell](../README.md#direction-clear-glass)): the modal pane over `--scrim`, Close a Button.
- **Design delta:** new.
- **Props/types:** `SnapshotPreview { snapshot: { kind; name; summary; at; shortened }; onClose() }`.
- **Variants:** whole; shortened ("Shortened to fit." under the summary).
- **States:** default; hover and active on Close as Button; focus-visible ring on Close; disabled none; loading none (the snapshot is already in the draft); empty none; error none.
- **Tokens:** `--glass-fill-modal`, `--scrim`, `--shadow-modal`, `--glass-stroke`, `--radius-xl`, `--ink`, `--ink-muted`, `--type-title`, `--type-body`, `--type-caption`, `--space-3`, `--space-6`, `--surface-solid-raised`, plus Button's.
- **Layout per breakpoint:** centred, `.dialog`'s width, `min(520px, 100vw − 2 × --space-6)` *(corrected 2026-12-27: it never used `--size-modal`)*; the summary is plain text with its line breaks kept and scrolls inside the dialog when long; the same at every viewport.
- **Motion:** none.
- **Accessibility:** `aria-labelledby` its title; focus goes to Close; Escape or Close closes it and returns focus to the pill's button; the summary is plain text, never HTML; the time is in words ("As of 14:02, 21 Dec.").
- **Verification viewports:** as the Composer's.

### MentionList: grouped `@` and `/` lists

M11a's list, grouped, for both triggers. `@` lists files, folders, plans, conversations and Builds; `/` lists the active agent's skills and Lokkit's actions. *Superseded on 2026-12-27: with only `/` typed, each group shows its first few, [below](#lokkit-ui-2026-12-27).*

- **File path:** `src/app/renderer/Chat.tsx` (`MentionList`), `attach.ts`, `SessionPanel.tsx`, `App.tsx` and `WorkerModal.tsx` (each passes its sources and actions), `app.css`.
- **Base component:** reuse `MentionList`, now taking groups.
- **Design delta:** the list → gains group headings; options gain a second, muted column (a skill's source and location, an object's status); the field's `@` now also lists Lokkit's objects; `/` new; the pane, its size and its active-option rule unchanged.
- **Props/types:** `MentionList { id; trigger: "@" | "/"; groups: { label; hits: MentionHit[] }[]; more; note?; active: string; onActive(id); onPick(hit) }`. `MentionHit` is a file, folder, plan, conversation, Build, skill or action, with an opaque `id`, a `label` and a `detail`.
- **Variants:** `@` with results; `@` narrowed (`@plan `, `@thread ` or `@build ` then a query: only that group); `/` with skills and actions; each empty line; the more line; the not-a-repository note under Files.
- **States:** default; hover as the active option; the active option a 2 px `--control-stroke` rule on its left and `--ink`, the others `--ink-muted`; focus stays in the field; disabled with the field; loading keeps the last results and drops an older answer that comes late; empty and error as the variants.
- **Tokens:** `--glass-fill-modal`, `--ambient-base`, `--glass-stroke`, `--shadow-modal`, `--control-stroke`, `--ink`, `--ink-muted`, `--surface-solid-raised`, `--type-body`, `--type-caption`, `--font-mono`, `--radius-md`, `--size-control`, `--size-menu-max`, `--space-1` to `--space-3`.
- **Layout per breakpoint:** anchored above the Composer, as wide as it, at most `--size-menu-max` high, then it scrolls. Each option is one line at least `--size-control` high: the label (a path in `--font-mono`, cut at the start; a name in `--type-body`, cut at the end), then the detail in `--type-caption` `--ink-muted` at the right. The same at every viewport.
- **Motion:** none.
- **Accessibility:**
  - The field takes `aria-autocomplete="list"`, `aria-expanded`, `aria-controls` and `aria-activedescendant`.
  - The list is a `listbox`; each group is a `group` labelled by its heading; each option is named "<label>, <detail>" (a skill: "<name>, <source> skill, <location>").
  - ↑ and ↓ move across groups. Enter, Tab or a click picks. Escape closes the list, keeps the trigger text and does not stop the turn. Space after `/` leaves the text as typed.
  - The count is announced.
  - Picking an action runs it and removes only its `/` token; the rest of the draft stays, and the action's own dialog and confirmations are unchanged.
- **Where it is available:** the bare composer and a live conversation list every action whose UI exists in the window. A worker's Chat tab lists skills and "Attach Files…" only, because the WorkerModal holds focus. Without a source, its group is left out.
- **Verification viewports:** as the Composer's.

## M11c: agent commands and snippets in the Composer (2026-12-21)

The active agent's own commands and the user's snippets, picked from `/` in the Composer, and Save as Snippet. Frozen in the M11c plan (`m11c-commands-snippets`), task 1, for tasks 6 and 7. Extends Clear Glass, M11a and M11b: no redesign, no new token, no colour beyond the ones named here. M11b's pills, preview, `@` list and actions are unchanged. Where the plan was silent, the words and choices below were decided in task 1. Which commands each agent lists is task 2's inventory; this section fixes only how they look and behave.

**Rules:**

- **Four kinds in one list, said in words:** `/` lists, in this order, "Snippets", "<Agent> commands" (for example "Claude Code commands"), "Skills" and "Actions". Each group loads on its own: snippets from the user's library, commands from the live session's agent, skills as M11b. One slow or failed group never holds up another.
- **A snippet is text:** a pick replaces only the `/` token with the snippet's text, as plain text, in one edit that one ⌘Z undoes. Nothing inside it is a trigger: a `/` or `@` in a snippet stays text, and no pill is made from it. Nothing is sent.
- **A command runs once, natively:** a pick of a command with no arguments and no confirmation runs it at once; one with arguments opens the CommandPrompt first; one that needs a confirmation gets the native dialog from Lokkit's Electron process. Only when the server accepts the run is the `/` token removed, and only the token: text, pills and attachments stay. On Cancel, a refusal or an error the draft is unchanged, token included. A command is never sent as a message and never typed into the agent as text.
- **Typed slash text is text:** a `/word` the user didn't pick from the list is sent as written when the user presses Send, as any other text. Lokkit never turns it into a command.
- **A shared name never picks itself:** when the option that would be active first shares its name with another option (a snippet "review" and a skill "review"), the list opens with no active option and Enter neither picks nor sends: the user moves with ↑ or ↓, or clicks. An answer that arrives later and makes the active option's name shared clears it the same way, unless the user moved to it.
- **Commands only where they can run:** the Commands group is listed only for a live session that is idle, with the commands task 2 found eligible for its agent and mode. While the agent works, the group shows one line, "Commands run when <agent> is idle.", and no options. The bare composer has no session, so no Commands group.
- **Lokkit's words, not the agent's:** a command's label is "/<name>" and its detail is Lokkit's own one-line description from the inventory; an agent's listing text is never shown as a command's description.
- **Save as Snippet takes text only:** the selection in the field, or the whole draft when nothing is selected, minus pills (an object's or a skill's pill is left out) and attachments. It opens a new snippet in [Settings](Settings.md#snippets) with that text and leaves the draft as it was.
- **Motion:** none, including under `prefers-reduced-motion`.

**Copy:**

- Groups: "Snippets", "Claude Code commands" or "Codex commands", "Skills", "Actions". Details: a snippet "snippet"; a command its description; skills and actions as M11b.
- A new action, last in Actions where [Settings](Settings.md#snippets) can open: "Save as Snippet…". File menu: "Save as Snippet…" (⌥⌘S), after "Attach Files…".
- Per group, under its heading, not an option: "Loading…"; "Couldn't list snippets."; "Couldn't list <agent>'s commands."; "Commands run when <agent> is idle." While a group is loading and there is nothing to pick, Enter does nothing; once every group has answered, Enter sends text that matches nothing, as before.
- "No snippets, commands, skills or actions match."; "More match. Keep typing." as M11b.
- Shared name, announced and shown as the list's last line: "<n> items are named <name>. Choose one with ↑ or ↓."
- Announced: "<n> matches" (one: "1 match"), as M11b; "Inserted <name>."; "/<name> needs your confirmation." Picking a command announces no outcome: only its end does ([§28 fixes](#28-fixes-2026-12-22)).
- Errors, in the Composer's error line: the server's words, then "Nothing ran." where nothing did; "<name> was deleted or changed. Open the list again." when a snippet can't be read at pick; "That snippet would make this message longer than 64 KB."
- Command prompt: the title "Run /<name>"; the fields' labels and help from the inventory, in Lokkit's words; "Run" and "Cancel"; "Running…".
- Command row: "/<name>" then " · " and "running…", "done", "stopped" or "failed"; "Show output" / "Hide output".

### MentionList: the `/` list with commands and snippets

- **File path:** `src/app/renderer/Chat.tsx` (`MentionList`, `Composer`), `attach.ts` (`slashGroups`, the shared-name rule), `SessionPanel.tsx`, `App.tsx` and `WorkerModal.tsx` (each passes its providers), `app.css`.
- **Base component:** reuse M11b's `MentionList`.
- **Design delta:** `/` gains the Snippets and Commands groups before Skills, a per-group status line, and the shared-name line; the pane, its size, headings and active-option rule unchanged. *Superseded on 2026-12-27: the size and headings changed, [below](#lokkit-ui-2026-12-27).*
- **Props/types:** `MentionList` gains on each group `status?: "loading" | "error" | "idle-only"` and `note?: string`; `active` may be `""` (no active option). `MentionHit` gains `snippet` (`name`, `revision`) and `command` (`id`, `name`, `args`, `confirm`), each with an opaque `id`, a `label` and a `detail`. `Composer` gains `snippets?: ComposerSnippets` (`list()`, `read(name)`), `commands?: ComposerCommands` (`list()`, `run(id, args)`) and `onSaveSnippet?(text)`.
- **Variants:** all four groups; a group loading; a group failed; Commands while working; the shared-name list; each empty line; the more line.
- **States:** default; hover as the active option; active the 2 px `--control-stroke` rule and `--ink`, the others `--ink-muted`; no active option (shared name): no rule anywhere; focus stays in the field; disabled with the field; loading: a group's "Loading…" line in `--ink-muted` and the other groups usable; empty and error as the variants, the error line in `--ink-muted` (it is one group's state, not the Composer's error).
- **Tokens:** M11b's MentionList tokens; no other.
- **Layout per breakpoint:** as M11b: full width above the field, at most `--size-menu-max` high, then it scrolls; each option one line at least `--size-control` high; a command's label in `--font-mono`, a snippet's name in `--type-body` cut at the end. The same at 900×600, 1200×800, 1280×800 and 1680×1050.
- **Motion:** none.
- **Accessibility:**
  - Each group is a `group` labelled by its heading; a status line is text inside its group, not an `option`.
  - A snippet option is named "<name>, snippet"; a command "/<name>, <agent> command, <description>".
  - With no active option the field's `aria-activedescendant` is removed; ↓ goes to the first option, ↑ to the last.
  - The count, a group's failure and the shared-name line are announced once each, through the existing `role="status"`.
  - IME: no list opens, moves or picks while composing (M11b).
  - Escape closes the list and keeps the token, as M11b.
- **Where it is available:** the bare composer: Snippets, Skills and Actions. A live conversation: all four. A worker's Chat tab: Snippets, its agent's eligible commands that need no CommandPrompt, Skills, and "Attach Files…" only; a command that needs arguments is left out there because the WorkerModal holds focus, as M11b.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050; light, dark and Reduce transparency.

### Composer: inserting, running and Save as Snippet

- **File path:** `src/app/renderer/Chat.tsx` (`Composer`), `draft.ts` (one edit that replaces the token with text), `SessionPanel.tsx`, `App.tsx`, `app.css`.
- **Base component:** reuse M11b's Composer.
- **Design delta:** none visible beyond the list, the error line's new words and the pending command; the field, pills, foot and buttons unchanged.
- **Variants:** insert (snippet); run (command, no prompt); prompt (command with arguments: the CommandPrompt); confirm (the native dialog); Save as Snippet.
- **States:** default; a pick pending (a snippet's body or a command's run in flight): the list closes, Send stays as it was, and a second pick or Enter on the same token does nothing until it settles; if the draft, the caret's token or the session changed while it was in flight, the pick is dropped and nothing is inserted or run ("<name> was deleted or changed. Open the list again." for a snippet; nothing at all for a command the server didn't take); error: the error line, the draft kept; disabled with the field.
- **Tokens:** the Composer's; no other.
- **Layout per breakpoint:** unchanged.
- **Motion:** none.
- **Accessibility:** a pick by Enter, Tab or click; after an insert the caret is at the end of the inserted text; after a run focus stays in the field; after the CommandPrompt or the native dialog closes, focus returns to the field with the caret where it was. ⌘Z after an insert restores the token and the caret; ⇧⌘Z inserts again.
- **Verification viewports:** as the list's.

### CommandPrompt: a command's arguments

A command that takes arguments asks for them before it runs.

- **File path:** `src/app/renderer/Chat.tsx` (new `CommandPrompt`), `app.css`.
- **Base component:** the dialogs' native `<dialog>` with `showModal()` ([the dialog shell](../README.md#direction-clear-glass)); its fields the strong field (`.dialog-input`); Run the primary Button, Cancel a Button.
- **Design delta:** new.
- **Props/types:** `CommandPrompt { command: { name; agent; description; args: { key; label; help?; kind: "text" | "choice"; choices?: { value; label }[]; required: boolean; max: number }[] }; onRun(values): Promise<string | undefined>; onCancel() }`; `onRun` resolves to the server's refusal, if any.
- **Variants:** text arguments; a choice (a native select, the Composer's picker look); both.
- **States:** default (empty fields, or a choice's first value); hover and active as Button; focus-visible: the 2 px `--focus` ring, offset 2 px, on each field and button; disabled: Run until every required field has a value, and everything while running; loading: Run reads "Running…" and the dialog has `aria-busy`; empty: no state, a command with no arguments never opens it; error: the refusal under the fields in `--danger` with `role="alert"`, the dialog open and the values kept.
- **Tokens:** `--glass-fill-modal`, `--scrim`, `--shadow-modal`, `--glass-stroke`, `--glass-fill-strong`, `--control-stroke`, `--radius-xl`, `--radius-sm`, `--ink`, `--ink-muted`, `--danger`, `--focus`, `--type-title`, `--type-body`, `--type-caption`, `--font-mono`, `--space-3`, `--space-6`, `--surface-solid`, `--surface-solid-raised`, plus Button's.
- **Layout per breakpoint:** one centred column, `.dialog`'s width, `min(520px, 100vw − 2 × --space-6)` *(corrected 2026-12-27: it never used `--size-modal`)* and inside the window; each label above its field; the description under the title in `--ink-muted`. The same at every viewport.
- **Motion:** none.
- **Accessibility:** `aria-labelledby` its title, `aria-describedby` the description; each field a visible `label`, help joined by `aria-describedby`, `aria-required` where required; focus goes to the first field; Enter in a text field runs when Run is on; Escape or Cancel closes it with nothing run and the draft unchanged, focus back to the field.
- **Reduce transparency:** the pane `--surface-solid-raised`, the fields `--surface-solid`.
- **Verification viewports:** as the list's.

### Transcript: a command's row

What a command did shows in the transcript as Lokkit's row, not as the user's message.

- **File path:** `src/app/renderer/Chat.tsx` (`Transcript`), `chat.ts` (the row), `app.css`.
- **Base component:** reuse the tool line (M10d look).
- **Design delta:** a new row kind drawn as a tool line: "/<name>" in `--font-mono`, then " · " and the state in words; its output, when there is any, expands below as a tool's output `pre` on `--code-ground`. *Superseded by Chat previews (2026-12-27), below.*
- **Variants:** running; done; done with output (collapsed or expanded); stopped; failed (the reason in `--danger` on the line).
- **States:** default; hover `--glass-fill` on a row with output, as a tool line; focus-visible ring on its button; active as a tool line; disabled none; loading "running…" in `--ink-muted`; empty: a command with no output is a line with no button; error: "failed" and the reason in `--danger`, `role="alert"` once.
- **Tokens:** the tool line's (M10d): `--code-ground`, `--glass-fill`, `--ink`, `--ink-muted`, `--danger`, `--focus`, `--font-mono`, `--type-code`, `--radius-sm`, `--size-control`.
- **Layout per breakpoint:** as a tool line; the same at every viewport.
- **Motion:** none.
- **Accessibility:** a row with output is a `button` with `aria-expanded` ("Show output"/"Hide output" as its accessible description); the run's end is announced once, in its own status region ("Ran /<name>.", "/<name> failed." or "/<name> stopped."). Output is plain text in a `pre`, never Markdown or HTML (invariant 10).
- **Verification viewports:** as the list's.

## §28 fixes (2026-12-22)

Frozen in the §28 plan (`lokkit-live-26`), task 1 (2026-12-22). Each line names its finding in the [live-session checklist](../../checklists/live-sessions.md), section 28. Everything not named here stays as above. No new token, no motion.

### Transcript

- **Order (L3):** rows keep the order they first appeared in. A message sent while the agent is writing a reply comes after that reply, live, after a reopen and after a restart. A log from before this fix keeps the order it was saved in.
- **Following (L11, L34):** the view is either following or not.
  - It follows from the start, and again whenever the user scrolls to within 8 px of the bottom, or a message they sent is accepted.
  - While it follows, it stays at the bottom when a row is added or grows and when the pane itself changes size (the Composer growing, a banner, the window).
  - Only the user's own scrolling up stops it. A size change never does.
  - While it doesn't follow, new rows leave the reading position where it is, and so does a send that is refused. "needs you ↓" is unchanged.
- **Announcements (L6, L7):** one per outcome, never for rows replayed from a log.
  - A command's outcome has its own `role="status"` region, so "Session ended" can't replace it.
  - Outcomes: "Ran /<name>.", "/<name> failed." or "/<name> stopped.", each when the run ends. Picking a command announces no outcome.
- **A message that waits (L35, added 2026-12-23):** a message sent while a question of the agent's is open doesn't answer it: it waits behind it. While it does, one line under the message's text and pills, in `--ink-muted` and `--type-caption` at weight 400, `--space-1` above it: "This message waits for your answer to the question above." It goes when the question ends, however it ends. Every message sent since the question has it; one sent before the question doesn't. Said once in the status region when it appears. Never in a saved transcript. No control: the card above takes the answer, and Stop still ends the turn.
- **A message with no words (L36, added 2026-12-23):** Codex can end a message that is empty. It has no row, so it leaves no gap, live or in a saved transcript.
- **Failed command row (L2):** the space above and below the row's text is equal, with and without output.

### QuestionCard

- **Open:** as above.
- **Answered:** the chosen labels, as above.
- **Marks (L41, added 2026-12-23):** an answered card marks the options that were chosen, wherever it is drawn: live, from a saved transcript, or in a planner's row. An answer that is none of the options marks Other and shows its text there. *Superseded on 2026-12-27: a card drawn without Other shows that text on its Answered line only, [below](#lokkit-ui-2026-12-27).* A question with no answer marks nothing. The inputs stay disabled.
- **Answered in chat (L19):** the user typed a message, and the agent got it in place of the options. The inputs are disabled, nothing is selected, Submit is gone, and one line in the answered line's style reads "Answered in chat". It shows only when Lokkit knows the message ended that question, by the question's id: never guessed from a later message.
- **Withdrawn:** ended with no answer. By Stop: "Not answered: stopped", as above. When the agent moved on or its session ended: "Not answered".
- **Not on record:** a saved transcript from before this fix can't say how a question ended. Its card takes no answer and says "How this ended isn't on record."
- The state is kept in the log, so a reopened conversation shows the same one.

### WorkRow

- **Preview (L22):** the planner's last reply as plain words: Markdown marks (headings, emphasis, code, list and quote marks, table rules, link targets) are left out, then cut as above.
- **An untitled planner's name (L38, added 2026-12-23):** its agent, "Plan" and when it started, as "Codex · Plan · Dec 10, 2:32 PM", in its row and its WorkerModal. It doesn't change while the planner works.
- **After a restart (L24, L29):** a saved planner started by this conversation, whose plan has no Build yet, has one row here, "Closed", with Open and Reply. Its place is with the conversation's open work. It counts as nothing that needs the user, and it never shows in another conversation. Reply resumes it once with the text as its message; a refusal keeps the text in the box.

### CommitOfferCard

- **One open card per file and conversation (L25):** offering a file again that is already in this conversation's open offer updates that offer; it makes no second card. The offer keeps its id, its place, its other files and any message the user typed. Files that are new go in their own offer, so an open offer never gains a file.
- **The repeat's row:** in place of a second card, one `--ink-muted` line "Offered again: <files>." and a quiet Button "Show offer", which scrolls the card into view. Focus stays on the button. Nothing scrolls or takes focus by itself.
- **Changed (new state):** a file whose contents aren't what was offered. Under the buttons, in the taken line's style: "<file> changed after this offer. Check it before you commit." A Commit that finds such a change commits nothing and says "Nothing was committed: files changed after this offer. Check them, then press Commit again."; the next Commit is for the contents as they were then. An offer saved before this fix counts as changed on its first Commit.
- **Committed elsewhere:** a file that is clean again, because it was committed with git or put back, is struck from the list with "<file> has nothing left to commit." An offer with no file left is Empty and has no buttons.
- **Two conversations:** each keeps its own offer. The first commit takes the file, as above.
- **Accessibility:** the "changed" line belongs to the card's group. The refusal is `role="alert"`, once.

### Composer

- **Ended (L1):** as soon as the agent's process ends, by itself or with an error, the line reads "This conversation has ended." (in a planner, "This planner has ended.") with a "Resume" Button beside it. The typed draft and its pills stay and can be sent after Resume. While resuming, the button reads "Resuming…" with `aria-busy`; a refusal shows under it with `role="alert"` and keeps the button. With no message sent yet there is nothing to resume, so there is no button. A Build's Resume stays in the [WorkerModal](WorkerModal.md)'s header.
- **Focus when it ends (L46, added 2026-12-23):** if the field has the focus when the session ends, it keeps it, with its ring. The field is then read-only (`aria-readonly`), looks as the disabled field does, and stays a Tab stop, with Resume after it. Typing, Return, Undo, Redo, Cut and Paste change nothing in the draft; Copy works. Opening or switching to an ended session doesn't move the focus into its field. The focus never moves to Resume by itself, so a key pressed mid-word can't resume the session. After Resume the caret is where it was. `starting` and `error` disable the field as before.
- **One line under the field (L10):** what blocks Send now comes before an earlier refusal. Editing the draft, changing its attachments or switching the agent clears the earlier refusal.
- **Skill question (L12):** after Cancel, focus is back in the field with the caret where it was, in the bare composer too.
- **Dropped link (L17):** a drop that carries a web link and no file changes nothing in the draft and says "Lokkit can't attach a link. Paste it into the message instead." under the field, with `role="alert"`.
- **Foot (L9):** Send, and Stop beside it, stay at the lower right at every width. When the pickers don't fit on one line they wrap among themselves, to the left of Send.
- **Pill names (L8, L13):** a pill's button is named by its kind and its name, each once: "skill review", "conversation Fix the login". A conversation's detail doesn't repeat "conversation".
- **Read with the field (L44, accepted 2026-12-23):** a screen reader that enters the field hears an object pill's name twice, from the button's label and from its visible text. Hiding the visible text with `aria-hidden` was tried and reverted: VoiceOver then read the field without the pill at all (§28.4 of the [live-session checklist](../../checklists/live-sessions.md)). Hearing it twice is better than not at all. The pill's own button is read once.
- **Sent text (L14):** an object reads `@plan <name>`, `@conversation <name>` or `@build <name>` in the message's row and on the clipboard. Typing `@thread ` or `@conversation ` narrows the list to conversations. Messages already saved aren't rewritten.

### Copy

- "Lokkit asked this conversation what's next." (was "Lokkit asked Home what's next."; L27)
- "Started from a record of your conversation, which is unchanged." (was "your Home conversation"; L27)

## The plan in chat and "Plan ready" (2026-12-26)

Frozen in the plan "Write each plan once, show it from storage, and revise it with edits" (`p-881f3d6e557d`), task 1 (2026-12-26). Not a redesign: no new token, no motion. Everything not named here stays as above.

### PlanCard

A saved plan in the chat of the planner that saved it. `Transcript` draws it for a notice row that carries a plan's id ("Plan saved: <title> (<id>)"), live or from a saved log. The text is the stored plan, read by its id, never the agent's words in the chat.

- **File path:** `src/app/renderer/PlanCard.tsx`, drawn by `Transcript` through a render prop that `App.tsx` supplies, as `work` is, so `Chat.tsx` doesn't import `PlansPane.tsx`; rules in `app.css`.
- **Base component:** new, in the inset-glass card frame of [CommitOfferCard](#m10c-commitoffercard-2026-12-20) as M10d drew it. Reuses `ApproveBuild` and `Changes` (`PlansPane.tsx`), `AgentText`, `planStatus`, `revisionOf` and a native `<details>`.
- **Design delta:** not a redesign.
- **Props/types:** the plan's record (`PlanRecord`), the project's Builds, `ApproveBuild`'s props, `onApproveRevision(buildId, planId)`, and `onSized()`, called when the content's height changes.
- **Order:** the header (the "Plan" chip, the title, the status in words), which is the `<details>`' summary; then, open: the changes, when it revises another plan; the full plan as Markdown; the approval.
- **Variants:**
  - **Draft:** open, with Approve Build at its end.
  - **Draft that revises another plan:** open; "Changes from <title>" first, then the full plan, then Approve Build.
  - **Revision for a Build:** the same, with "Approve revision…" in place of Approve Build.
  - **Building or completed:** folded, the status in `planStatus`'s words; no approval.
  - **Replaced:** folded, "Replaced by a newer version"; no approval.
  - **Cleared:** folded, "Cleared"; no approval.
- **Folding:** a draft that stops being the draft folds by itself, and one restored opens. A folded card can be opened to read its text; it reads nothing until then.
- **States:**
  - **Default:** as the variant.
  - **Hover and active:** the controls as Button; the summary has none of its own but the pointer.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on the summary and every control.
  - **Disabled:** the approval while a Build starts or at the Build cap, with the reason as visible text.
  - **Loading:** "Loading…" in `--ink-muted` for the text and for the changes; "Starting…" on Approve Build, "Approving…" on Approve revision…, each with `aria-busy`.
  - **Empty:** a plan that isn't in the project's state shows the plain notice line.
  - **Error:** the reason in `--danger` with `role="alert"`: the text or the changes can't be read, or the approval was refused (also when the draft was replaced before the click).
- **Approval:** sends the card's own plan id through the window's `build:approve` or `build:approve-revision`; the native confirmation is unchanged (invariants 1 and 10).
- **Tokens:** `--glass-stroke`, `--radius-lg`, `--space-2`, `--space-3`, `--space-4`, `--ink`, `--ink-muted`, `--planner`, `--planner-tint`, `--danger`, `--focus`, `--type-body`, `--type-body-strong`, `--type-caption`, `--type-code`, `--size-control`, plus those of the parts it reuses.
- **Layout per breakpoint:** a full-width transcript row, at most 88ch, `--space-3` `--space-4` padding. The header wraps when narrow and is at least `--size-control` high. Wide code and tables scroll inside the card, never the transcript. The approval controls wrap before they shrink. The same at every viewport.
- **Following:** when the text loads or a card folds, a transcript that follows stays at its last row; one that doesn't keeps its reading position ([§28 fixes](#28-fixes-2026-12-22), Following).
- **Motion:** none, so nothing changes under `prefers-reduced-motion`.
- **Accessibility:** `role="group"` labelled "Plan: <title>, <status>"; the native summary opens and folds with Enter and Space; Tab order follows the reading order; the status is in words, never colour alone; pointer targets at least 24 px.
- **Agent text** (invariant 10): the plan is agent-written. Its title is plain React text and its text goes through `AgentText` only: no raw HTML, no link, no image. Every status and label is Lokkit's.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

### WorkRow: "Plan ready"

An idle planner whose latest plan is a draft waiting for the user reads "Plan ready", so a finished plan still gets the user's attention now that the planner doesn't ask before it saves.

- **File path:** `src/app/renderer/work.ts` (the state), `src/app/renderer/Work.tsx` (its words).
- **Base component:** reuse [WorkRow](#m10b-workrow-with-open-reply-and-answered-2026-12-19).
- **Design delta:** not a redesign; one new state word.
- **Props/types:** `PlannerState` gains `"plan ready"`.
- **When it shows:** the planner is idle, and its latest plan is a draft with no Build request that isn't a Build's revision. From the window's own state, never the agent's words. An open question still reads "Asking you". It counts as needing the user until they approve, clear or reply; a later version counts again.
- **Variants:** the planner row only.
- **States:** as the "Asking you" row (the `--attention` border and state word), with the reply's preview in `--ink-muted` in place of a question; answered as any row; hover, focus-visible, active, disabled, loading, empty and error unchanged.
- **Tokens:** `--attention`, `--glass-stroke`, `--ink-muted`.
- **Layout per breakpoint:** unchanged.
- **Motion:** none.
- **Accessibility:** the state is in the group's label, "Planner: <label>, Plan ready"; the transcript's status region says once "A plan is ready for you".
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050.

## Orders (2026-12-27)

Frozen in the Orders plan (`p-5f7496e2275b`), task 2 (2026-12-27), from the handoff's sections 6 and 6.2 ([`reference/orders/`](../reference/orders/README.md), pictures `07`–`11`, `14`, `19`). Everything not named here stays as above.

### WorkRow: the order line

- **Where:** an [OrderLine](OrderLine.md) is the last line inside a planner's, a Build's or a Build request's card: after the TaskBar, the preview or ApproveBuild, whichever is last. The Reply box opens under it.
- **Without `said`:** the row shows no message beside the words, because the user's message is right above it. `waits` and `stopped` keep their own text. The message stays in the line's `title` and description.
- **Matching:** a planner's row by `planner`, a Build request by `plan`, a Build's row by `buildId`.
- **Focus:** after Cancel order or Open conversation removes the line, focus goes to the row's Open button.
- **The state word** (`workStateWords`): a Build that is ready to review reads "Done" with an order in `open`, `next` or `checks`, and "Waiting for you" with one in `waits`; with a stopped order it stays "Ready to review". The count the row already adds is kept. `BUILD_STATE_WORDS` doesn't change.
- **Needs you:** not for a ready Build whose order is `open`, `next` or `checks`, nor for a saved plan or Build request with such an order to build. Yes for `waits` and `stopped`, each with an attention of its own that holds the order's id, so a row the user answered earlier asks again.
- **Rank:** `waits` and `stopped` rank with ready to review; a finished Build with an order in `open`, `next` or `checks` ranks with one that's building.
- **Announcements:** the status region says once "An order is waiting for you" or "An order stopped". Nothing for a Build that finishes with an open order.
- **Unchanged:** Merge and Discard never appear on a row. Approve Build, Merge and Request changes stay where they are, with or without an order.

### Transcript: Lokkit's order notices

Lokkit's own notices in the conversation, as its other notices: plain text, never an agent's words. ‹title› is the plan's title, ‹said› the user's message (one line, at most 200 characters), ‹sha7› the merged commit's first seven characters.

| When | Notice |
|---|---|
| Order taken: build, plan saved | "Order: build “‹title›”. From your message: “‹said›”" |
| Order taken: merge, Build finished | "Order: merge “‹title›”. From your message: “‹said›”" |
| Order taken: merge, Build running | "Order: merge “‹title›” when it's done. From your message: “‹said›”" |
| Order taken: build and merge, plan saved | "Order: build “‹title›” and merge it when it's done. From your message: “‹said›”" |
| Order taken: build, before the plan | "Order: build this plan when it's saved. From your message: “‹said›”" |
| Order taken: build and merge, before the plan | "Order: build this plan when it's saved, then merge it. From your message: “‹said›”" |
| Build started | "Build of “‹title›” started on your order." |
| Merged | "Merged “‹title›” as ‹sha7› on your order: “‹said›”", then the agent's note, if any, as agent text |
| Stopped | "Order stopped: ‹reason›. Nothing was merged." For an order to build only, "Nothing was built." If something was built: "Order stopped: ‹reason›. “‹title›” was built, and nothing was merged." A reason that lacks a full stop gets one |
| Canceled | "Order canceled." |
| Lokkit wakes the conversation for a saved plan | "Lokkit asked this conversation to check the plan." |
| Lokkit wakes the conversation for a finished Build | "Lokkit asked this conversation to check the Build." |

- These reach a conversation only while its session is held; otherwise the order line and the notification carry the news.
- The agent's merge note is the only agent text, shown as the agent's own line, plain.
- **Tokens, motion:** the Transcript's notices, unchanged.
- **Verification viewports:** 900 × 600 and 1440 × 900, dark and light, Reduce transparency and Reduce motion.

## Lokkit UI (2026-12-27)

Frozen in the Lokkit UI plan (`p-2e712184b8fb`), task 3 (2026-12-27), from the handoff in [`reference/lokkit-ui/`](../reference/lokkit-ui/README.md). Everything not named here stays as above.

### MentionList: the first few of each group

- **When:** only `/` is typed. Each group shows its first 3 options, or 2 in a window under 760 px high (D1), so all four groups fit without scrolling. One more character, or `@`, lists every match.
- **Heading:** a shortened group says how many there are: "Skills · 3 of 23". The count announced is of the options shown.
- **Shared names:** the shared-name rule looks at every match, not only those shown. When a hidden one shares the first option's name the line reads "2 items are named ‹name›. Keep typing to see them all."
- **Height:** at most `--size-menu-max` (392 px), and never more than the room above the composer, so the list stays inside the window in an empty project too.

### QuestionCard and WorkRow: Reply in your own words

- **A planner's row with exactly one question, with one choice:** Other goes, and "Reply in your own words", a quiet Button, sits beside Submit. It opens the row's Reply box, as Reply does.
- **Several questions, or a multiple choice, keep Other**, with Reply under the cards (D2): one Reply answers every pending question with the same text. A chat's own card, which has no Reply, keeps Other too.
- **Props:** `QuestionCard { reply? }`.

### WorkRow: the task bar

- **TaskBar { done; total }:** a Build's row, unless it's discarded, has a thin bar under its line: one mark per task, `--space-1` high with `--space-1` between them, `--radius-pill`; a finished task in `--build`, the rest in `--glass-stroke`. No tasks: no bar.
- It is `aria-hidden`: "Building · 3/6" beside it says the same, and stays.

### Icons (step 2)

The controls, icons, names and rules are [Icon](Icon.md)'s.

- **Composer:** Attach is the paperclip, then the picker's button at the left; Stop (while a turn runs) and Send are round, at the right, always on one line. A send that is pending keeps `aria-busy` and is named "Starting…" or "Sending…".
- **AttachmentPills and a sent message's pills:** `file` or `folder` in `--ink-muted` in place of the kind's word, which stays as hidden text; an image keeps its thumbnail. Remove is a small `x` named "Remove ‹name›".
- **Tool lines:** the tool's icon in `--ink-muted` in place of its name, which stays as hidden text; a tool Lokkit has no icon for keeps its name in view beside `wrench` (D9). A finished tool ends in `check` with "ok" as hidden text; "running" and "failed" stay words. A command's row (CommandRow) doesn't change. *Superseded by Chat previews (2026-12-27), below.*
- **WorkRow:** Open and Reply are icon buttons. Open review and Reply in your own words keep their words.

### PlanHandoff and ApproveBuildCard: the picker (step 3)

- **A live plan suggestion:** the reason, then "Plan with" (`--type-caption`, `--ink-muted`) and the bordered [AgentPicker](AgentPicker.md) on one line that wraps, then Plan and Dismiss. Only Plan sends the request. With no agent signed in: "Sign in to an agent to plan.", as before.
- **ApproveBuildCard and PlanCard:** "Build with" and the picker, "Suggested by the planner: …" under them when there is one, then Approve Build ([PlansPane](PlansPane.md#lokkit-ui-2026-12-27)).
- **Disabled:** on a card that isn't live, while starting and at the Build cap, as the selects were.

### The centred column (step 2)

- **In the main window** the transcript's rows are at most `--size-transcript` wide and the composer at most `--size-composer`, both centred, with `--space-3` at the sides below that. The transcript stays full width, so its scrollbar is at the pane's edge. The `@` and `/` lists line up with the composer.
- **In the worker window** nothing changes.

- **Tokens:** those above, plus `--size-transcript`, `--size-composer`, `--build`, `--size-icon-line`.
- **Motion:** none added.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

## Chat previews (2026-12-27)

Frozen in the chat previews plan (`p-8585ba6d6720`), task 2 (2026-12-27), for tasks 6–13, from the approved handoff in [`reference/chat-previews/`](../reference/chat-previews/README.md) (README approved by Peter 2026-12-27; D10–D16 approved by the user 2026-12-27). Every command, file edit, file read and code block in the chat is one closed row that opens in place, wraps instead of scrolling sideways, shows edits as a diff with real line numbers, and has a Copy button. It supersedes, where they differ: line 36 and the M10d tool line and expanded output ("still scrolls sideways"), the M11c command row's output `pre`, and the step-2 "Tool lines" bullet (its state counts, chevron and Copy). Build Review's `.review-diff` is out of scope; it will reuse `DiffView` later. Everything not named here stays as above.

### Decisions

- **D1:** a failed row starts closed, with "failed" in `--danger`.
- **D2:** one-line code is shown whole, with no chevron.
- **D3:** a closed code row shows its first line that isn't blank and doesn't start with `#!`.
- **D4:** over 16 lines, an open block shows 14, then "Show all N lines".
- **D5:** a failed command shows its last 14 lines, with "Show all" in the "Output" heading.
- **D6:** an edit's Copy takes the new code, without signs.
- **D7:** an open row's top line stays in view while the row scrolls past.
- **D8:** changed words are marked only when at least 40% of the line is the same.
- **D9:** Copy is always visible.
- **D10:** paths are shown from the session's folder.
- **D11:** Codex's exact shell wrapper is left out of the line and the copy.
- **D12:** a cut command has no Copy.
- **D13:** a failed edit shows no counts. Open, it shows the error first, then the edit it tried.
- **D14:** code in a plan starts open.
- **D15:** a command row (`/context` and Lokkit's other commands) keeps its row, and its output wraps and gets Copy.
- **D16:** opening a row stops the following when the end is pushed out of view.

### Copy

| Where | Name | What is copied |
|---|---|---|
| Command | Copy command | The whole command |
| Edit, or one of its files | Copy new code | Unchanged and added lines, without signs (D6) |
| Code | Copy code | The code |
| Read | Copy text | Its text |
| Output, and other tools | Copy output | The output |

- After a copy: the `check` icon in `--build` and the name "Copied" for 1.6 s; one `role="status"` per row says "Copied" once.
- On failure: the icon stays and the name is "Couldn't copy". Nothing else changes.
- There is no Copy when the text is empty or cut (D12).

### Wrapping

- `white-space: pre-wrap`, `overflow-wrap: anywhere`, `tab-size: 2`.
- A line that doesn't fit continues at its indent + 2ch. A leading space counts 1 and a tab counts 2.
- The indent comes from the line's `data-in` through CSS `attr(data-in type(<number>), 0)`, never a `style` attribute (the app's CSP is `style-src 'self'`).

### Cleanup (task 12)

- **Removed**, with no use left in `src/` or `test/`: `.chat-prose pre` and `.chat-code` (the sideways-scrolling `pre`), `.chat-prose pre code`, `.chat-tool .chat-code`, `.plan-card .chat-prose pre:focus-visible`, and `ToolRow`'s `.chat-tool-summary`.
- **Kept**: `.chat-tool`, `.chat-tool-line`, `.chat-tool-name`, `.chat-tool-state`, `.chat-tool-failed` and `.chat-command*`, which [CommandRow](#transcript-a-commands-row) still draws (D15); `.plan-card .chat-prose`'s own sideways scroll, for a wide Markdown table (A5).

### Icon: `copy` and `code` (task 7)

- **File path:** src/app/renderer/Icon.tsx
- **Base component:** reuse `Icon`
- **Design delta:** unchanged (two shapes added; size, stroke and colour as Icon.md)
- **Props/types:** `IconName` gains `"copy" | "code"`
- **Variants:** `line` size (14 px) in rows; `button` size in Copy
- **States:** default only. Hover, focus-visible, active, disabled, loading, empty and error belong to the button that holds the icon.
- **Tokens:** `--size-icon`, `--size-icon-line`
- **Layout per breakpoint:** the same at every window size
- **Motion:** none, so nothing to reduce under `prefers-reduced-motion`
- **Accessibility:** `aria-hidden`; the name comes from the button or from hidden text
- **Verification viewports:** static render test; seen in task 13 at 900×600, 1200×800, 1280×800 and 1680×1050

### ToolPreview, Block, CopyButton and DiffView (task 8)

- **File path:**
  - `src/app/renderer/Preview.tsx`: `ToolPreview`, `Block`, `CopyButton`, `copyText`.
  - `src/app/renderer/DiffView.tsx`: `DiffView`.
  - `app.css`: the `preview-*` and `diff-*` rules.
  - `Chat.tsx`: `ToolRow` renders `ToolPreview`.
- **Base component:** replace `ToolRow`'s line and `pre.chat-code`; reuse `IconButton` for Copy; new `DiffView`.
- **Design delta:**
  - Width: `fit-content` → the message column's full width.
  - Radius: `--radius-sm` → `--radius-md`.
  - Type: `--type-code-caption` 12/16 → `--type-code-line` 12/18. Block labels and "Show all" use `--type-caption`; "N unchanged lines" uses `--type-note`.
  - Colour: the whole line in `--ink-muted` → the line text in `--ink`; the icon and meta stay `--ink-muted`; `+n` is `--build`; `−n` and "failed" are `--danger`.
  - Spacing: neighbouring rows are `--space-1` apart.
  - Added: `chevron-down`, which turns 180° when open; the Copy `IconButton`; `+n −n` or "N lines".
  - The open part: one sideways-scrolling `pre` → blocks of wrapping lines:
    - `pre-wrap`, `overflow-wrap: anywhere`, `tab-size: 2`;
    - a hanging indent of indent + 2ch through `attr(data-in type(<number>), 0)`;
    - the diff grid: number 3ch, sign 1ch, then the code;
    - "Show all N lines".
  - The open top line: static → sticky at `top: 0`, `--glass-fill` over `--ambient-base`, with 1 px `--glass-stroke` under it and a `--space-half` inset.
- **Props/types:**
  - `ToolPreview { row }` (a tool `ChatRow`).
  - `Block { label?; lines; copy?: { name; text }; tail?; diff? }`.
  - `DiffView { lines: DiffLine[] }`: one file's lines from `readDiff`, with no knowledge of a row, so Build Review can reuse it.
  - `CopyButton { name: string; text: string }`.
- **Variants:**
  - Command: the "Command" block appears only when `command` exists, or when the closed line is visibly cut at the moment it opens (`scrollWidth > clientWidth`). The "Output" block has its own Copy.
  - Edit: one file; or several files, each with its path heading and its own Copy.
  - Read; other.
  - Failed: D1; a command's last 14 lines with "Show all" in the "Output" heading (D5); an edit with the error first and no counts (D13).
  - Running: "running", and "No output yet."
  - A cut command: no Copy anywhere (D12).
  - A truncated diff: "… truncated" after its lines, and no counts.
  - A tool with no icon of its own: its name beside the wrench (ADR-0039).
- **States:**
  - Default.
  - Hover: the line button gets `--glass-fill`, its text `--ink`.
  - Focus-visible: a 2 px `--focus` ring, offset −2 px, on the line and on "Show all"; `IconButton`'s own ring on Copy.
  - Active: as hover.
  - Disabled: none. A row with nothing to copy has no Copy.
  - Loading: "running", and "No output yet."
  - Empty: "No output."
  - Error: "failed" in `--danger`.
  - Copy failed: the icon stays, and the name is "Couldn't copy".
  - Copied: the `check` icon in `--build` and the name "Copied" for 1.6 s. One `role="status"` per row says "Copied" once.
- **Tokens:** `--code-ground`, `--radius-md`, `--radius-xs`, `--type-code-line`, `--type-caption`, `--type-note`, `--ink`, `--ink-muted`, `--build`, `--danger`, `--diff-add`, `--diff-add-mark`, `--diff-del`, `--diff-del-mark`, `--glass-fill`, `--glass-stroke`, `--ambient-base`, `--surface-solid-raised`, `--focus`, `--size-button`, `--size-control`, `--size-icon-line`, `--space-half`, `--space-1`, `--space-2`, `--space-3`, `--duration-fade`, `--ease-out`.
- **Layout per breakpoint:** one column at every window of 900×600 or more. The row is the transcript column's width: at most `--size-transcript` in the main window, full width in the worker window. Nothing scrolls sideways; long lines wrap with the hanging indent.
- **Motion:** the chevron rotates 180° on open and close, with `--duration-fade` and `--ease-out`. Under `prefers-reduced-motion` there is no transition (it joins the block at `app.css:4306`). There is no other motion.
- **Accessibility:**
  - The line is a native button with `aria-expanded`. Its name is the hidden tool name, the line and the state words ("ok" stays hidden text beside the check).
  - Copy is a sibling `IconButton`, never inside the line's button.
  - "Show all N lines" is a button.
  - Line numbers and signs are `user-select: none` but stay in the accessibility tree. Changed words are `<mark>`.
  - Focus stays on the line's button after it toggles.
  - Under Reduce transparency the sticky top line is `--surface-solid-raised` (it joins the block at `app.css:4218`).
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency. The window's minimum is 900×600, so 375 and 768 don't apply.

### CodePreview: code in replies and plans (task 9)

- **File path:** `src/app/renderer/Preview.tsx` (`CodePreview`); `Chat.tsx` (`MARKDOWN`, `AgentText`); `PlanCard.tsx`.
- **Base component:** replace the Markdown `pre` (`.chat-prose pre`).
- **Design delta:**
  - Before: a `pre` that is always open, with `overflow-x: auto`, `--type-code` 13/20 and `--radius-sm`.
  - After: a closed preview row with `--type-code-line` 12/18, `--radius-md`, the `code` icon, the D3 line, "N lines", the chevron, and Copy "Copy code". Open, the lines wrap with the hanging indent. In a plan it starts open.
- **Props/types:** `CodePreview { code: string; open?: boolean }`; `AgentText { text: string; codeOpen?: boolean }`.
- **Variants:** one line (shown whole, with Copy only); several lines; over 16 lines; in a plan (open); streaming.
- **States:**
  - Default.
  - Hover, focus-visible and active: as in task 8.
  - Disabled: none.
  - Loading: a streaming block's count grows.
  - Empty: an empty block has no Copy.
  - Error: none.
  - Copied and copy failed: as in task 8.
- **Tokens:** task 8's, without the `--diff-*` tokens.
- **Layout per breakpoint:** as in task 8, inside the agent text's column.
- **Motion:** as in task 8; under `prefers-reduced-motion` there is no transition.
- **Accessibility:** as in task 8. A one-line block isn't a button and has no `aria-expanded`; its Copy is still a button.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

### CommandRow: the output as a block (task 10)

- **File path:** `src/app/renderer/Chat.tsx` (`CommandRow`), `Preview.tsx` (`Block`).
- **Base component:** reuse `CommandRow`'s closed line; replace its output `pre`.
- **Design delta:**
  - The closed line is unchanged: D15 keeps the row, and `chat.test.ts:1217–1219` still hold.
  - The output goes from a sideways-scrolling `pre` in `--type-code` to an "Output" block: its label in `--type-caption`, wrapping `--type-code-line` lines on `--code-ground`, Copy, and "Show all".
- **Props/types:** unchanged (`row`, a command `ChatRow`).
- **Variants:** with output (a button and the block); without output (a line with no button, as today); failed with a reason (as today).
- **States:**
  - Default, hover, focus-visible and active: as today's line.
  - Disabled: none.
  - Loading: "running…".
  - Empty: no button.
  - Error: "failed" and the reason in `--danger`.
  - Copied and copy failed: as in task 8.
- **Tokens:** task 8's, without the `--diff-*` tokens.
- **Layout per breakpoint:** as in task 8.
- **Motion:** none added; nothing to reduce under `prefers-reduced-motion`.
- **Accessibility:** a button with `aria-expanded` and the "Show output" / "Hide output" description, as today. Copy is a sibling `IconButton` in the block's label row. "Copied" is announced once.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

### Transcript: opening a row stops the following (D16, task 11)

- **File path:** `src/app/renderer/Chat.tsx` (`Transcript`), `Preview.tsx`.
- **Base component:** reuse `Transcript`.
- **Design delta:** unchanged (behaviour only; nothing visual changes).
- **Props/types:** no public props; an internal context `{ opened(): void }`, with a no-op default.
- **Variants:** following, with the end pushed out → it stops; following, with the end still in view → it keeps following; not following → nothing happens.
- **States:** default only; hover, focus-visible, active, disabled, loading, empty and error don't apply.
- **Tokens:** none.
- **Layout per breakpoint:** the same at every window size.
- **Motion:** none, and no scroll jump; nothing to reduce under `prefers-reduced-motion`.
- **Accessibility:** the view never moves away from the row the user just opened. The "needs you ↓" marker is unchanged.
- **Verification viewports:** 900×600 and 1280×800.

## Settings and connections (2026-12-28)

Frozen in the Settings plan (`p-e5c8ea570120`), task 2 (2026-12-28). Everything not named here stays as above.

- **Three new rows,** specified in [ApprovalCards](ApprovalCards.md): the EmailCard (step 5), the ConnectionCard (step 6) and the SignInLine (step 7), plus the "Settings not changed" line (step 6). Each is a chat event of its own, with every label Lokkit's.
- **They sit** in the order they arrived, as wide as the transcript's column. A saved transcript draws them without buttons.
- **Needs you:** a waiting card makes the conversation's status `waiting`, as an open question does. The status region says once "An email is waiting for you" or "A settings change is waiting for you". The two lines don't count and say themselves once as a `status`.
- **A failed test command** (step 3): a command row with "failed", whose line is the project's test command and whose block is the end of its output: plain text, at most 4 KB, opened as any command's output ([Chat previews](#chat-previews-2026-12-27)).
- **The `/` list's actions:** "MCP Servers…" becomes "Connections…". Defaults…, Connections… and Build Setup Command… open their [Settings](Settings.md) sections, and Save as Snippet… opens a new snippet there.
- **A refused restart** (step 4): when Lokkit can't restart the agent to apply a change, the message stays in the Composer and the reason shows as the Composer's error does.

## Finished and stuck work (2026-12-29)

Frozen in the Part 1 plan (`p-565dce41f153`), task 2 (2026-12-29), from the handoff's section 2 ([`reference/several-builds/images/11-told-no-order.png`](../reference/several-builds/images/11-told-no-order.png)). Everything not named here stays as above.

### Transcript: Lokkit tells the conversation

When work in a conversation finishes or needs the user, and no order makes the same event due, Lokkit starts one turn that asks the agent to say what changed. The transcript shows one notice for that turn, then the agent's answer.

- **File path:** `src/app/renderer/Chat.tsx` (`Transcript`), unchanged.
- **Base component:** reuse the Transcript's plain notice (`chat-row chat-notice chat-muted`).
- **Design delta:** none. Type, colour, spacing, layout and motion stay; only the message is new.
- **Props/types:** the existing `notice` event of `ChatEvent`: a unique `id`, `level: "info"`, plain `text`, and no `plan`, so it is never drawn as a PlanCard. No new prop.
- **Order:** the work row first reads its new state, then the notice appears, then the answer. The row keeps moving as it does now (gather, answered, the "needs you ↓" marker); the notice pins nothing.
- **Variants** (‹title› is the plan's title, on one line, in curly quotes):

  | When | Notice |
  |---|---|
  | One piece finished: a plan was saved, or every task of a Build is committed | “Quiet hours” finished. Lokkit told this conversation. |
  | Several finished | “Share a trip” and “Trip reminders” finished. Lokkit told this conversation. |
  | One needs the user: a Build asks, proposes a plan change or stopped by itself | “Quiet hours” needs you. Lokkit told this conversation. |
  | Several need the user | “Quiet hours” and “Map zoom” need you. Lokkit told this conversation. |
  | Both | “Share a trip” finished. “Quiet hours” needs you. Lokkit told this conversation. |

  - Three or more titles read “A”, “B” and “C”. Each piece is named once, and the last sentence comes once.
  - When the line would pass the notice's limit, the titles that don't fit become "and N more". A title is never cut inside a character, and the last sentence always stays.
  - The notice holds titles only: no reason, proposal, tool text or Markdown.
- **States:**
  - **Default:** a muted paragraph.
  - **Hover, focus-visible, active, disabled:** none; the notice isn't a control.
  - **Loading:** the transcript's own "working…" while the agent answers.
  - **Empty:** with nothing to tell there is no notice and no turn.
  - **Error:** the existing error notice (`--danger`, `role="alert"`). The notice above never shows for a turn that didn't start.
- **Tokens:** `--type-body`, `--ink-muted`, `--space-2`, `--space-3`, `--size-transcript`; `--focus` for the scroll region's ring, `--danger` for an error notice. No new token.
- **Layout per breakpoint:** one column at every width, at most `--size-transcript` wide and centred. A long title wraps; it is never cut by the layout and never makes the page scroll sideways.
- **Motion:** none; no token and no trigger. Nothing to reduce under `prefers-reduced-motion`. The view follows it as it follows any new row.
- **Accessibility:** a plain paragraph with no link or control. It moves no focus and has no `role="status"` or `aria-live` of its own: the status region still says "Agent replied" once, for the answer. The region keeps `tabIndex=0` and its label.
- **Verification viewports:** 900×600, 1200×800 and 1440×900, in light, dark and Reduce transparency, each with a short title, three titles and titles at their longest.

## The merge line (2026-12-29)

Frozen in the Part 2 plan (`p-846681066274`), task 2 (2026-12-29), from the handoff's sections 7.3 and 7.4 ([`reference/several-builds/images/08-window-fixing.png`](../reference/several-builds/images/08-window-fixing.png)). Everything not named here stays as above.

### Transcript: a conflict, a correction, and a branch that moved

- **File path:** `src/app/renderer/Chat.tsx` (`Transcript`), unchanged.
- **Base component:** reuse the Transcript's plain notice (`chat-row chat-notice chat-muted`).
- **Design delta:** none; only the messages are new.
- **Props/types:** the existing `notice` event, `level: "info"`, plain `text`, no `plan`.
- **Variants** (‹conversation› is its name, ‹title› a plan's title, each on one line):

  | Where | When | Notice |
  |---|---|---|
  | The Build's chat | Lokkit starts the Build to fix a conflict | ‹conversation› asked this Build to fix a conflict with “‹title›”. |
  | The Build's chat | the same, and no Build is known on the other side | ‹conversation› asked this Build to fix a conflict with “‹branch›”. |
  | The Build's chat | the conversation sent the fix back | ‹conversation› asked this Build to correct how it fixed a conflict. |
  | The conversation | the branch moved after the check | ‹branch› moved, so Lokkit is bringing “‹title›” up to date again. |

  - The notices hold names and titles only: no note, path, reason or tool text. The correction's note is in Review.
  - Lokkit starts the merge itself, so the Build's chat has no `git merge` row for it.
- **States:** default a muted paragraph; hover, focus-visible, active and disabled none, since it isn't a control; loading the transcript's own "working…"; empty no notice; error the existing error notice when the Build's agent can't start.
- **Tokens, layout, motion, accessibility:** as "Lokkit tells the conversation" above. No motion, no new token.
- **Verification viewports:** 900 × 600 and 1440 × 900, in light, dark and Reduce transparency.

### WorkRow: the state words

A Build's row reads "Next to merge", "Waits to merge", "Fixing a conflict" or "Done" with an order in `line`, `behind`, `conflict` or `update` ([OrderLine](OrderLine.md#the-merge-line-2026-12-29)). Such a row doesn't need the user and ranks with one that is building.

## Several features (2026-12-29)

Frozen in the Part 3 plan (`p-5544a65368e4`), task 2 (2026-12-29), from the handoff's sections 7.2 and 7.4 ([`reference/several-builds/images/10-separate-features.png`](../reference/several-builds/images/10-separate-features.png)). One order for several features, whose pieces are on the [GroupCard](GroupCard.md) above the message box. Everything not named here stays as above.

### WorkRow: no second copy

- **While its group is open,** a piece's planner, Build request and Build have no row in the transcript, and "What now?" doesn't gather them. The rows come back when the group ends, open work placed as any new row.
- **Counting:** a piece that needs the user (`needs`, or `ready`) counts once in the conversation's count, the project's tab and "‹n› others need you", as a row does. After the user answered, it doesn't until it asks again. A piece left out says nothing on the card, so its worker counts as its own row would.
- **In "‹n› others need you"** it reads as its worker does. A piece without a planner is named by its title, and stands for its conversation.
- **What a row shows under its line** (a planner's questions, the last reply, a plan change's buttons, the Reply box) is one part that WorkRow and the card share. The row's look, words and order don't change.
- **Announcements:** the transcript's status region says nothing for a piece; the card has its own.

### Transcript: the group's notices

- **File path:** `src/app/renderer/Chat.tsx` (`Transcript`), unchanged. **Base component:** the plain notice (`chat-row chat-notice chat-muted`). **Design delta:** none; only the messages are new.
- **Variants** (‹title› is the piece's title, ‹said› the user's message, each on one line):

  | When | Notice |
  |---|---|
  | The order is taken | Order: plan, build and merge ‹n› features. From your message: “‹said›” |
  | the same, to plan and build | Order: plan and build ‹n› features. From your message: “‹said›” |
  | the same, to plan only | Order: plan ‹n› features. From your message: “‹said›” |
  | A piece is merged | Merged “‹title›” into ‹branch› as ‹sha7›. |
  | Its tests failed | The tests failed, so “‹title›” wasn't merged. |
  | Any other hold | “‹title›” can't go on: ‹reason› |
  | The user answered | You answered “‹title›”: ‹answer› |
  | A piece is left out | “‹title›” is left out of the order. The others go on. |
  | Cancel order | Order canceled. Nothing more is merged. Builds that are running keep going. |

  - A reason that lacks a full stop gets one. After a failed test command its row with the end of the output comes first, as today.
  - A Build that starts on the order, and one brought up to date again, keep the notices of a single order.
  - "The others go on" is left out when no other piece is still at work.
- **States:** default a muted paragraph; hover, focus-visible, active and disabled none; loading none; empty no notice; error the existing error notice.
- **Tokens, layout, motion, accessibility:** as "Lokkit tells the conversation" above. No motion, no new token.
- **Verification viewports:** 900 × 600 and 1440 × 900, in light, dark and Reduce transparency.

## One large feature (2026-12-30)

Frozen in the Part 4 plan (`p-68f5f6ae6495`), task 2 (2026-12-30), from the handoff's sections 7.1 and 7.4 ([`reference/several-builds/images/`](../reference/several-builds/images/), `01-split` to `07-on-main`). Everything not named here stays as above.

### Transcript: the split card

- A waiting split is a [SplitCard](ApprovalCards.md#splitcard-2026-12-30) in the transcript, where its event came. Its replies go out as the message box's do. While it waits, the tab says "Needs you" and the conversation's row "1 needs you".
- A replayed card says how it ended and has no buttons.

### Transcript: the feature's notices

- **File path:** `src/app/renderer/Chat.tsx` (`Transcript`), unchanged. **Base component:** the plain notice. **Design delta (redesign):** none; only the messages are new.
- **Variants** (‹Title› is the feature's title with a capital first letter, ‹branch› its branch, ‹base› the branch it goes into):

  | When | Notice |
  |---|---|
  | The split is approved | Order: plan, build and merge these ‹n› pieces. From your message: “‹said›” |
  | the same, to plan and build | Order: plan and build these ‹n› pieces. From your message: “‹said›” |
  | the same, to plan only | Order: plan these ‹n› pieces. From your message: “‹said›” |
  | A canceled feature goes on, or one is now to be merged | Order: go on with “‹Title›”. From your message: “‹said›” |
  | A piece is merged | Merged “‹piece›” into ‹branch› as ‹sha7›. |
  | A merged piece is opened again for a conflict | ‹base› and “‹Title›” changed the same files, so “‹piece›” is fixing that. |
  | The tests failed on the whole | The tests failed, so “‹Title›” wasn't merged. |
  | Any other hold of the whole | “‹Title›” can't go into ‹base›: ‹reason› |
  | The user answered about the whole | You answered “‹Title›”: ‹answer› |
  | The feature is merged | Merged “‹Title›” into ‹base› as ‹sha7› on your order. |
  | Files in the feature's folder that Lokkit didn't write | Files changed in the folder of “‹Title›”, which only Lokkit changes: ‹file› and N more. Lokkit put them aside with git stash. |

  - One such file: "‹file›." with no "and N more". The other notices of a piece are those of [Several features](#several-features-2026-12-29).
- **Notifications:** a held piece and the held feature say that they need the user. The merge of the whole says it once. A piece that merges into the feature's branch sends none.
- **States, tokens, layout, motion, accessibility:** as "Several features" above. No new token.
- **Verification viewports:** 900 × 600 and 1440 × 900, in light, dark and Reduce transparency.

## A single order waits for its branch (2026-12-30)

Frozen in the plan "Git pane, piece 2" (`p-4000c2c089f0`), task 2 (2026-12-30). Everything not named here stays as above.

- **The order line** on a row has two more phases, `away` and `dirty`, and a longer `open` ([OrderLine](OrderLine.md#a-single-order-waits-for-its-branch-2026-12-30)).
- **The state word:** a Build that is ready to review reads "Waiting for you" with an order in `away` or `dirty`, as with one in `waits`. With the longer `open` nothing changes.
- **Needs you:** yes for `away` and `dirty`, each with an attention of its own that holds the order's id, as `waits` does.
- **Rank:** both rank with `waits`.
- **Announcements:** the status region says once "An order is waiting for you".
- **Tokens, layout, motion:** unchanged.
- **Verification viewports:** 900 × 600 and 1440 × 900, dark and light, Reduce transparency and Reduce motion.

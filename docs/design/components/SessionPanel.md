# SessionPanel

> Pre-M10a records below describe earlier versions. The M10a sections supersede their startup, mode and header controls.

One agent session: its limits header, the CLI-version warning and, from M7, the chat view ([M7 chat view](#m7-chat-view)); until M7 it held a terminal, and the sections before that one describe it as history. Frozen in the M2 plan, task 5. Refused switches and inert links added in the M2 review fixes, task 1 (2026-12-10). The plan-saved notice and PastThreadPanel added in the M3 plan, task 11 (2026-12-10).

- **File path:** `src/app/renderer/SessionPanel.tsx`.
- **Base component:** new.
- **Props/types:**
  - `{ session: { id; cli: "claude" | "codex"; mode: "discuss" | "plan"; status: "starting" | "running" | "exited" | "switching" | "error"; exitCode?: number; error?: string; notice?: string; version?: string; expectedVersion: string }; active: boolean; screenReader: boolean; onSwitchToPlan(id): void }`
  - `notice` is the reason for a refused switch, set only while the session is running.
  - M3: `notice` also carries "Plan saved: <title>" when a plan is saved for the active thread. Otherwise `SessionPanel` is unchanged.
- **Header (28 px):** *Superseded by M10d (Clear Glass), below.*
  - Text: "Claude Code 2.1.340 · Discuss · read-only: can't change the project".
  - The mode word is in its mode colour, with a 3 px left rule in the same colour. *Superseded by M10d (Clear Glass), below.*
- **Version warning** (shown when the version differs), one line below the header:
  - "Claude Code 2.1.341 differs from the last verified 2.1.340. Run the live-session checklist before relying on its limits."
  - It uses `role="status"` and the warning tokens, and can't be dismissed. *Superseded by M10d (Clear Glass), below.*
- **Terminal:**
  - xterm uses `--font-mono` at 13 px. Its theme comes from the `--color-terminal-*` tokens through `getComputedStyle`, read at mount and again when `prefers-color-scheme` changes. *Superseded by M10d (Clear Glass), below.*
  - The fit addon refits on resize and when the panel is shown.
  - `screenReaderMode` follows the `screenReader` prop.
  - OSC title changes are ignored, and there's no links addon.
  - Links carried in output (OSC 8 hyperlinks) do nothing when clicked: no dialog and no navigation.
- **States:**
  - **Default and running:** the live terminal.
  - **Loading** (`starting`): the header shows "starting…" and the terminal is empty.
  - **Exited:**
    - The scrollback stays.
    - Lokkit writes the line "— session ended (exit N) —" through xterm.
    - The header shows "ended".
  - **Error:**
    - No terminal. The message shows in `--color-danger-text` with `role="alert"`. *Superseded by M10d (Clear Glass), below.*
    - Example: "No real `codex` found on PATH (cmux shims skipped). Set LOKKIT_CODEX_BIN."
  - **Hover, active and focus-visible:** on the button, styled as in [OpenProject](OpenProject.md).
  - **Disabled:** the button, while starting or switching.
  - **Empty:** none; the App shows "Start a session: File → New Session (⌘T)."
- **Tokens:** `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-mode-discuss`, `--color-mode-plan`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-focus`, `--color-terminal-bg`, `--color-terminal-fg`, `--color-terminal-selection`, `--size-header`, `--font-ui`, `--font-mono`, `--text-sm`, `--space-2`, `--space-3`, `--duration-fade` and `--ease-out`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** a column of header, optional warning, then the terminal taking the rest, the same at every viewport. Inactive panels are hidden but keep their xterm buffer. M3: the terminal still refits when a side column opens or closes.
- **Motion:** the warning fades in with `--duration-fade` and `--ease-out` when it first appears, and not at all under `prefers-reduced-motion`.
- **Accessibility:**
  - M3: `main` with an `aria-label` of the thread's title, replacing M2's `role="tabpanel"` labelled by its tab in M2's SessionTabs (deleted in M3). The notice uses the existing `aria-live="polite"` status.
  - Activating a panel focuses its terminal.
  - F6, ⇧F6 and ⇧⌘[ / ⇧⌘] leave the terminal. xterm leaves F6 and ⇧F6 unhandled, so they reach the menu's Focus Threads and Focus Plans (live check AP5).
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

## PastThreadPanel

The centre of the window for a selected thread that isn't running. Frozen in the M3 plan, task 11 (2026-12-10).

- **File path:** `src/app/renderer/SessionPanel.tsx` (adds the `PastThreadPanel` export).
- **Base component:** new.
- **Design delta:** not a redesign; existing tokens.
- **Props/types:** `{ thread: { id; cli; mode; title?; lastActiveAt; resumable; planCount; noteCount }; busy: boolean; error?: string; onResume(id) }`.
- **Variants:**
  - Resumable.
  - Not resumable (Codex without a thread id): "This Codex thread can't be resumed. Its plans and notes are still here."
- **States:**
  - **Default:** the header line as in `SessionPanel`, "ended", and a Resume button.
  - **Hover and focus-visible:** as the existing `.button`.
  - **Active:** the pressed button.
  - **Disabled:** not resumable.
  - **Loading:** "Resuming…" with `aria-busy`.
  - **Empty:** not applicable: it always has a thread.
  - **Error:** the refusal or failure with `role="alert"`.
- **Tokens:** those of `SessionPanel`, plus `--color-danger-text`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** fills the centre column, content centred, the same at every viewport.
- **Motion:** none.
- **Accessibility:** `main` with an `aria-label` of the thread's title.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

## Build session and paused Build

A Build session's header and actions, in `SessionPanel` and `PastThreadPanel`. Frozen in the M4a plan, task 20 (2026-12-10).

- **File path:** `src/app/renderer/SessionPanel.tsx` (`SessionPanel` and `PastThreadPanel`).
- **Base component:** reuse both.
- **Design delta:** not a redesign.
- **Props/types:** `mode` accepts `"build"`; adds `build?: { id; done; total; ready; needsUser?; pendingChange?; setup?; status }`, `onStop(id)`, `onReview(buildId)` and `onDiscard(buildId)`.
- **Variants:**
  - Build live.
  - Build paused (`PastThreadPanel`).
  - Build merged or discarded (`PastThreadPanel`, no actions).
- **States:**
  - **Default:** the header reads "Claude Code 2.1.341 · Build · can change only its worktree · 2/7". The limits text comes from `MODE_LIMITS` for all modes, so Discuss and Plan still read "read-only: can't change the project".
  - **Needs you:** a line under the header, "Needs you: <reason>", in the warning tokens with `role="status"`. *Superseded by M10d (Clear Glass), below.*
  - **Setup warning:** a line, "Setup command failed (exit 1). See Review."
  - **Ready:** "Ready to review".
  - **Hover, focus-visible and active:** as `.button`.
  - **Disabled:** the buttons while starting.
  - **Loading:** "starting…" and "Resuming…" with `aria-busy`.
  - **Error:** with `role="alert"`.
  - **Empty:** none.
- **Buttons:** the live header has Review and Stop Build. A paused Build has Resume, Review and Discard Build. There's no Switch to Plan in Build.
- **Tokens:** those of `SessionPanel`, plus `--color-mode-build`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the column is unchanged. The needs-you and setup lines sit where the version warning does.
- **Motion:** none beyond the existing warning fade.
- **Accessibility:** status goes through the existing `aria-live="polite"` region. Lokkit still writes nothing into a running terminal.
- **Agent text** (invariant 10): the reason and the setup text go through `plain()` and React escaping.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

## Build state that isn't cut off, and a plan change

A Build's header keeps its progress and state visible at every width, and the panel shows a plan change the Build agent proposed. Frozen in the M4b plan, task 20 (2026-12-11). Settles roadmap row 51 for the header.

- **File path:** `src/app/renderer/SessionPanel.tsx` (`SessionPanel` and `PastThreadPanel`), `labels.ts` and `app.css`.
- **Base component:** reuse both.
- **Design delta:** not a redesign; layout only.
- **Props/types:** `build` gains `planChange?: { reason; delivered; error?; revision? }`; `SessionPanel` and `PastThreadPanel` add `onReadRevision(planId)`, `onApproveRevision(buildId, planId)`, `onDismissPlanChange(buildId)` and `onRedeliver(buildId)`; `BuildState` adds "plan change".
- **Variants:** live Build header; paused Build panel.
- **States:**
  - **Default, hover, focus-visible and active:** as `.button`.
  - **Disabled:** the buttons while a request is in flight.
  - **Loading:** "Approving…" with `aria-busy`.
  - **Error:** with `role="alert"`.
  - **Empty:** none.
  - **Plan change with the planner:** "Plan change proposed: <reason>. Waiting for the planner's revision; the planner may be asking you a question in its session." with Dismiss proposal (row 65, M6).
  - **Revision ready:** "The planner revised the plan." with Read revision, Approve revision… and Dismiss proposal.
  - **Delivery failed:** "Lokkit couldn't open the planner: <error>" with Send to planner again and Dismiss proposal.
- **Tokens:** those the component uses now, with `--color-warning-bg` and `--color-warning-text` for the lines. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** in the header the CLI, mode and limits shrink with an ellipsis, and the progress and state never do. The plan-change lines sit where "Needs you" does, and wrap. The same at every viewport.
- **Motion:** none.
- **Accessibility:** the lines use `role="status"`; buttons are native; Lokkit still writes nothing into a running terminal.
- **Agent text** (invariant 10): the reason and the error go through `plain()` and React escaping.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M5 redesign (Signal), frozen in plan B

SessionPanel and PastThreadPanel in the Signal direction, with the Build header wrapping at narrow widths (MF11), path-aware error wrapping and the terminal's full palette. Frozen in M5 plan B, task 3 (2026-12-12), for task 7. See the [design README](../README.md#direction-signal).

- **File path:** `src/app/renderer/SessionPanel.tsx` and its rules in `src/app/renderer/app.css`.
- **Base component:** restyle SessionPanel and PastThreadPanel.
- **Markup:**
  - The header is two groups: `.panel-what` and `.panel-state` (progress, the `aria-live` status and the buttons; `flex: none`, `margin-left: auto`).
  - `.panel-what` holds `.panel-who` (CLI, version and the mode chip; never shrinks) and `.panel-limits` (" · " and the limits; width 0, grows into the space left, ellipsis). Its narrowest width is the CLI and mode in full, so the state group wraps to the second line before the mode word is cut (review fix, 2026-12-12; it replaced a 12ch minimum that cut "Discuss" at 900×600).
  - `.panel-header` wraps (`flex-wrap: wrap`), with `min-height: var(--size-header)` in place of a fixed height and `--space-1` block padding.
  - The `aria-live` status stays the same element with the same text.
  - The session error and PastThreadPanel's error render through one helper that puts a `<wbr />` after each "/", as React children (invariant 10: no raw HTML).
- **Design delta (redesign, before → Signal):**
  - **Header height:** a fixed `--size-header` → at least `--size-header`, wrapping to two lines when progress, state and buttons don't fit beside the identity.
  - **Header fill and rule:** `--color-surface` fill, a 3 px mode rule and a bottom border → a band filled with the active mode's tint (`--color-mode-discuss-tint`, `--color-mode-plan-tint` or `--color-mode-build-tint`), no left rule, a 1 px `--color-border` bottom border. *Superseded by M10d (Clear Glass), below.*
  - **Mode word:** mode-colour semibold → a chip (mode colour on its tint, `--radius-2`, padding 0 `--space-1`, `--text-xs` semibold). *Superseded by M10d (Clear Glass), below.*
  - **Version warning:** fades in → no fade.
  - **Terminal colours:** bg and fg only → `--color-terminal-bg`, `--color-terminal-fg`, `--color-terminal-selection`, `--color-terminal-cursor` and the 16 ANSI tokens `--color-terminal-black` … `--color-terminal-bright-white`, read by `theme()` from the panel's own terminal element. Inside `.panel`, `--color-terminal-cursor` takes the mode colour. xterm's `minimumContrastRatio` is 4.5. The theme is read again on a colour-scheme change and on a mode change. *Superseded by M10d (Clear Glass), below.*
  - **Error text:** breaks anywhere → breaks after "/" (`overflow-wrap: break-word` on `.panel-error`).
  - **PastThreadPanel title:** `--text-sm` semibold → `--text-md` semibold. *Superseded by M10d (Clear Glass), below.*
- **Props/types:** unchanged.
- **Variants:** Discuss, Plan and Build (live); past thread and paused Build; merged or discarded Build; plan-change lines.
- **States:**
  - **Default and running:** as above.
  - **Hover and active:** on buttons, as Button ([OpenProject](OpenProject.md#m5-redesign-signal-frozen-in-plan-b)).
  - **Focus-visible:** the button ring.
  - **Disabled:** buttons while starting or switching.
  - **Loading:** "starting…" and "Switching…" with `aria-busy`.
  - **Empty:** the App's "Start a session" text.
  - **Error:** `role="alert"` in `--color-danger-text`, with path-aware wrapping. *Superseded by M10d (Clear Glass), below.*
- **Tokens:** `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-mode-discuss`, `--color-mode-plan`, `--color-mode-build`, `--color-mode-discuss-tint`, `--color-mode-plan-tint`, `--color-mode-build-tint`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-focus`, `--color-terminal-bg`, `--color-terminal-fg`, `--color-terminal-selection`, `--color-terminal-cursor`, the 16 ANSI tokens above, `--size-header`, `--radius-2`, `--font-ui`, `--font-mono`, `--text-xs`, `--text-sm`, `--text-md`, `--space-1` to `--space-3`, `--duration-fade` and `--ease-out`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:**
  - A 320 px centre (900×600 with both side columns open): the header wraps to two lines, never cut off, with no sideways scroll (MF11).
  - A centre of about 480 px or more (1200 px and up): one line.
  - The terminal refits whenever the header's height changes (the existing ResizeObserver).
- **Motion:** only the band's background colour crossfades over `--duration-fade` with `--ease-out` on a mode change. Nothing moves under `prefers-reduced-motion`. *Superseded by M10d (Clear Glass), below.*
- **Accessibility:** `main` named by the thread; the `aria-live="polite"` status unchanged; native buttons at least 24 px high; mode and limits in words; xterm's screen reader mode unchanged; F6 and ⇧F6 leave the terminal; Lokkit writes nothing into a running CLI's terminal.
- **Verification viewports:** 900×600 (both side columns open, a live Build ready to review), 1200×800, 1280×800 and 1680×1050, light and dark.

## M7 chat view

SessionPanel's body moves from the terminal to the chat view, in the Worklog style inside Signal. Frozen in the M7 plan (`m7-chat-view`), task 1 (2026-12-14), for task 11; the sign-in state for task 12 and Switch to Plan for task 13. See the [design README](../README.md#chat-worklog) and [Chat](Chat.md). The sections above stay as history; where they disagree, this one wins.

- **File path:** `src/app/renderer/SessionPanel.tsx`, rules in `app.css`.
- **Base component:** restyle SessionPanel; reuse PastThreadPanel.
- **Design delta (redesign):**
  - **Body:** an xterm terminal on `--color-terminal-bg`, mono 13 px, mode-colour cursor → [Transcript](Chat.md#transcript) over [Composer](Chat.md#composer) on `--color-bg`. *Superseded by M10d (Clear Glass), below.*
  - **Header status words:** "starting…", "ended", "switching to Plan…" → those plus "working…" and "waiting for you".
  - **Limits text:** "read-only: can't change the project" and "can change only its worktree" → "full access: told not to change the project" for Discuss and Plan, and "full access: told to stay in its worktree" for Build.
  - **Exited line:** written into the terminal → a notice row "Session ended (exit N)".
  - **Unchanged (Signal):** the header band, mode chip, Build lines, plan-change lines and the version warning. *Superseded by M10d (Clear Glass), below.*
- **Props/types:** removes `screenReader`; adds `rows: ChatRow[]`, `onSend(id, text)`, `onStop(id)` and `onAnswer(id, questionId, answers)`. `session.status` adds `"idle" | "working" | "waiting"` in place of `"running"`.
- **Variants:**
  - Discuss, Plan and Build, live; unchanged otherwise.
- **States:**
  - **Default:** idle.
  - **Hover, active and focus-visible:** buttons, as before.
  - **Disabled:** buttons while starting or switching.
  - **Loading:** "starting…", "working…".
  - **Empty:** the Transcript's empty line.
  - **Error:** `role="alert"` with path-aware wrapping, as before.
- **Tokens:** those of the Signal section above without the `--color-terminal-*` tokens, plus `--color-bg` and `--color-code-bg`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:**
  - A column of header, optional warning lines, the Transcript taking the rest, then the Composer.
  - At a 320 px centre the header still wraps to two lines (MF11).
  - Inactive panels stay mounted and keep their rows.
- **Motion:** only the header band's existing crossfade on a mode change, `--duration-fade` with `--ease-out`; none under `prefers-reduced-motion`. *Superseded by M10d (Clear Glass), below.*
- **Accessibility:**
  - `main` named by the thread.
  - The existing `aria-live="polite"` status carries the state words.
  - Activating a panel focuses the Composer; F6 and ⇧F6 leave it.
- **Verification viewports:** 900×600 (both side columns open, a live Build), 1200×800, 1280×800 and 1680×1050, light and dark.

### Signed out

The panel's error state when the agent's CLI reports it isn't signed in. Frozen for M7 task 12.

- **File path:** `src/app/renderer/SessionPanel.tsx` (the error state).
- **Base component:** reuse SessionPanel's error state and `.button`.
- **Design delta (redesign):** unchanged; an existing state gains one button and one line of text.
- **Props/types:** `session.signedOut?: boolean`; `onSignIn(cli)`; `onCheckSignIn(cli)`.
- **Text:** "Not signed in to <agent>." with a "Sign in…" button. The login's output lines show as notice rows, plain text with URLs not clickable.
- **Variants:**
  - Can start the login: "Sign in…" starts the CLI's own login command.
  - Must use Terminal: the command to run in Terminal, and a "Check again" button.
- **States:**
  - **Default.**
  - **Hover, active and focus-visible:** as `.button`.
  - **Disabled:** while the login runs.
  - **Loading:** "Waiting for sign-in…" with `aria-busy`.
  - **Empty:** none.
  - **Error:** the CLI's failure text with `role="alert"`.
- **Tokens:** those of SessionPanel's error state.
- **Layout per breakpoint:** as the error state, at every viewport.
- **Motion:** none.
- **Accessibility:** native buttons; the result is announced through the existing status.
- **Verification viewports:** 900×600 and 1280×800, light and dark.

## M8b: SessionPicker

*Removed on 2026-12-28 (worker window cleanup, [below](#cleanup-2026-12-28)). [Settings](Settings.md) → Defaults keeps `.picker-select`.*


### SessionPicker

- **File path:** `src/app/renderer/SessionPanel.tsx` (adds the `SessionPicker` export), rules in `app.css`.
- **Base component:** new, built from native `select` elements styled as the existing small controls (`.button`'s height, border and radius).
- **Design delta:** not a redesign; existing tokens.
- **Props/types:** `{ models: { id: string; label: string; efforts: string[] }[]; model?: string; effort?: string; disabled: boolean; reason?: string; onChange(model: string, effort: string | undefined): void }`.
- **Variants:**
  - **With effort levels:** a Model select and an Effort select.
  - **Without effort levels** (the chosen model lists none): the Effort select is hidden.
  - **Build session:** no selects. The Build's model and effort show as header text ("· <model label> · <effort>"), or nothing when the Build uses the agent's default.
- **States:**
  - **Default:** the saved model and effort selected.
  - **Hover, focus-visible and active:** as the existing small controls; focus-visible is the 2 px `--color-focus` ring with a 2 px offset. *Superseded by M10d (Clear Glass), below.*
  - **Disabled:** while the session is starting, working, waiting for an answer or switching. `reason` is the select's `title` ("Wait for the turn to end.").
  - **Loading:** one disabled option, "Models…", until the session reports its list.
  - **Empty:** the list has no models: one option, "Agent default", and the select is disabled.
  - **Error:** the server refused the change. The refusal shows in the header's existing status, and the select returns to the saved value.
- **Tokens:** `--color-control-border`, `--color-surface`, `--color-text`, `--color-text-muted`, `--color-focus`, `--font-ui`, `--text-xs`, `--radius-2`, `--space-1`, `--space-2`. *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** in the header's button group. Each select is at most 16ch wide and ends its label in an ellipsis; the options carry the full label. At a narrow centre the group wraps to the header's second line with the buttons (MF11), and the mode chip is never cut.
- **Motion:** none.
- **Accessibility:** each `select` has a visible `label` ("Model", "Effort") at `--text-xs` muted; keyboard as native. A change is announced through the header's `aria-live="polite"` status ("Model: <label>", "Effort: <level>"). Model labels are agent-written and render as plain text. *Superseded by M10d (Clear Glass), below.*
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark, and a 320 px centre.

## M10a: StartConversation (2026-12-19)

Removed: StartHome, Switch to Plan and the Code band. Opening selects the latest past conversation with Resume, or this empty view. Nothing starts until Send. Sign-in keeps the draft and sends it once on success.

“What are we working on?” / “Describe the work, or say “plan …”” / “Starts on the project's default. Nothing is created until you send.”

- **File path:** `src/app/renderer/SessionPanel.tsx` (`StartConversation`, `AgentPicker`), `src/app/renderer/Chat.tsx` (`Composer`), `src/app/renderer/App.tsx`, `src/app/renderer/app.css`
- **Base component:** replace `StartHome` with `StartConversation`; reuse `Composer`; new `AgentPicker`, which reuses `SessionPicker` for Model and Effort
- **Design delta (redesign):** the centre's empty view: a title and two agent buttons → a title, a composer and a help line; open work list under it → removed (open work shows in its own conversation); colour, type, radius and spacing → unchanged (Signal) *Superseded by M10d (Clear Glass), below.*
- **Props/types:** `StartConversation { choice: { cli; model?; effort? }; models; connected; busy?: boolean; error?: string; draft: string; onDraft(text); onChoice(choice); onSend(text) }`. `AgentPicker { cli; model?; effort?; models; connected; disabled?: boolean; reason?: string; onChange(choice) }`. `Composer` gains `placeholder?: string`, `picker?: ReactNode`, `value?` and `onChange?` for a kept draft
- **Variants:** bare (no conversation yet); a live conversation's composer uses the same `Composer` with its picker
- **States:** default (field empty, Send disabled); hover and active as today's buttons and selects; focus-visible 2 px `--color-focus`; disabled (picker and field while starting); loading ("Starting…" on Send, `aria-busy`); empty (no signed-in agent: the picker lists both, each "(not signed in)" or, since the §28 fixes, "(not found)", and Send still works and leads to sign-in: *superseded with no agent signed in, see [First message](#first-message-agents-suggestions-and-git-2026-12-26)*); error (the refusal under the composer, `role="alert"`, the draft kept) *Superseded by M10d (Clear Glass), below.*
- **Tokens (by name):** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-danger-text`, `--font-ui`, `--text-sm`, `--space-1` to `--space-4`, `--radius-1`, `--size-row`, `--size-composer-max` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** one column, centred in the centre column, as wide as the column up to the transcript's own maximum; title above, the composer with the picker at its lower left and Send at its lower right, the help line below. The same at 900×600, 1200×800, 1280×800 and 1680×1050; below a 480 px centre column the picker wraps, and Send stays at the lower right (§28 fixes, below)
- **Motion:** none; nothing to reduce
- **Accessibility:** `section` with `aria-labelledby` its `h2`; the field's label is "Message to a new conversation"; Agent, Model and Effort selects each have an accessible name; *Superseded on 2026-12-27: one AgentPicker, [below](#lokkit-ui-2026-12-27).* Enter sends, Shift+Enter adds a line; ⌘T and "+ New conversation" move focus to the field; the start and its refusal are announced in the window's status region; targets at least 24 × 24 px
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10a: a conversation's header (2026-12-19)

After limits: “Holds the checkout” or “Waiting for the checkout”, otherwise no chip. Show the title or agent · date, one line, controls replaced, at most 60 characters.

- **File path:** `src/app/renderer/SessionPanel.tsx`, `src/app/renderer/Chat.tsx`, `src/app/renderer/App.tsx`, `src/app/renderer/app.css`
- **Base component:** restyle `SessionPanel`'s header for a conversation; reuse `Composer` and `AgentPicker`
- **Design delta (redesign):** header line: "<agent> <version> · Home · limits" → "<name> · <agent> <version> · limits"; *Superseded on 2026-12-27: a live conversation's header drops the agent and version, [below](#lokkit-ui-2026-12-27).* header controls for a conversation: `SessionPicker` and Switch… → removed from the header, as `AgentPicker` in the composer; new: one checkout chip after the limits; composer placeholder: "Message <agent>…" → "Write to this conversation, or say “plan …”"; a planner's and a Build's header and composer → unchanged (their panel is M10b's); band colour, type and spacing → unchanged *Superseded by M10d (Clear Glass), below.*
- **Props/types:** `SessionPanel` gains `checkout?: "holds" | "waits"` and `name?: string`; it passes `picker` and `placeholder` to `Composer` for a conversation only
- **Variants:** conversation (free, holds, waits); planner and Build as today
- **States:** default; hover; focus-visible; active; disabled (the picker while the conversation is starting, working or waiting, with the reason as its title, as `SessionPicker` does today); loading ("starting…"); empty ("Send a message to start." can no longer show for a conversation); error (today's error line)
- **Tokens (by name):** `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-mode-home`, `--color-mode-home-tint`, `--color-warning-bg`, `--color-warning-text`, `--color-focus`, `--font-ui`, `--text-sm`, `--space-1` to `--space-3`, `--radius-1` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** the header wraps to two lines when narrow, as MF11 set it: name, agent and limits above (may shorten), chip and state below (never cut); the picker sits at the composer's lower left and wraps below a 480 px centre column, with Send still at the lower right (§28 fixes, below)
- **Motion:** none new; the band's existing crossfade is unchanged and respects `prefers-reduced-motion` *Superseded by M10d (Clear Glass), below.*
- **Accessibility:** the chip is text in the header's `aria-live` status, so a change is announced once; each select has an accessible name; the notices are plain text rows
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10b: the conversation in the window (2026-12-19)

Frozen in the M10b plan (`m10b-window`), task 1, for tasks 11, 12 and 13. Matches the boards Main, PaneHidden, WhatNow and SignedOut. The centre shows only conversations; a planner's or a Build's panel moves into the [WorkerModal](WorkerModal.md)'s Chat tab.

- **File path:** `src/app/renderer/SessionPanel.tsx` (`SessionPanel`, `PastThreadPanel`, `SignIn`), `src/app/renderer/App.tsx`, `src/app/renderer/app.css`
- **Base component:** restyle `SessionPanel`'s conversation header, `PastThreadPanel` for a conversation, and `SignIn`
- **Design delta (redesign):**
  - conversation header: right side gains a quiet text button "Hide plans and notes" / "Show plans and notes" (`aria-pressed`), on live and past conversations and on the bare composer *Superseded on 2026-12-27: an icon button with the same names, [below](#lokkit-ui-2026-12-27).*
  - conversation band: `--color-mode-home-tint` → `--color-surface` (conversations carry no colour); the "Home" chip is already gone (M10a) *Superseded by M10d (Clear Glass), below.*
  - a past conversation: a header, the counts and Resume → the same header and Resume, then its saved transcript, read-only (from the window's `thread:log`, the same Transcript with no composer), with its workers' live rows placed in it as in a live conversation. Resume keeps its place above the transcript's end, as a bar: "This conversation has ended." + "Resume". A conversation with no log shows "Lokkit has no saved record of this conversation." instead of the transcript.
  - Signed out: "Not signed in to <agent>." + "Sign in…" (+ "Check again") → adds "Switch to <other agent>" when that agent is signed in. In a started conversation it switches the conversation's agent (the existing switch, a fresh session with a handoff); in the bare composer it sets the picker to the other agent. When the other agent is signed out too, the switch is not shown.
  - a planner's and a Build's panels: centre → the WorkerModal's Chat tab, unchanged inside
- **Props/types:** `SessionPanel` gains `plansShown: boolean`, `onTogglePlans(): void`; `PastThreadPanel` gains `log?: LoggedEvent[] | null`, `work?: TranscriptWork`, `plansShown`, `onTogglePlans`; `SignIn` gains `other?: { cli: Cli; label: string }` and `onSwitchAgent?(cli: Cli): void`
- **Variants:** live conversation; past conversation (with log, without); bare composer; signed out (can switch, can't)
- **States:** default; hover; focus-visible; active (`aria-pressed` on the toggle); disabled (Resume while resuming; Switch while signing in); loading ("resuming…", "Loading the conversation…"); empty (no log line above); error (the resume error, the sign-in error with `role="alert"`)
- **Tokens (by name):** `--color-bg`, `--color-surface`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-focus`, `--font-ui`, `--text-sm`, `--space-1` to `--space-3`, `--radius-1` *Superseded by M10d (Clear Glass), below.*
- **Layout per breakpoint:** header as M10a (wraps before cutting); the toggle sits at the header's right and wraps with the state line; the Resume bar is full width at the transcript's end
- **Motion:** none new
- **Accessibility:** the toggle is a native button with `aria-pressed` and visible text; the past transcript is native text; Switch is a native button with its full text
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark

## M10d: Clear Glass (2026-12-20)

The conversation's panel in Clear Glass. Frozen in the M10d plan (`m10d-clear-glass`), task 2 (2026-12-20). Look only: copy, labels, behaviour, keyboard, layout logic and structure are unchanged. A line above marked *Superseded by M10d (Clear Glass), below.* is superseded for its look only; its words and behaviour stand. See the [design README](../README.md#direction-clear-glass).

- **File path:** the panel rules in `src/app/renderer/app.css`; `src/app/renderer/SessionPanel.tsx` only if a class is needed.
- **Base component:** restyle SessionPanel's header and its status, PastThreadPanel with its Resume bar, SignIn (signed out), SessionPicker and AgentPicker, and StartConversation. The chat view inside is [Chat](Chat.md#m10d-clear-glass-2026-12-20)'s.
- **Design delta (Signal → Clear Glass):**
  - **Centre column:** `--color-bg` → a glass pane, as the [App shell](OpenProject.md#m10d-clear-glass-2026-12-20).
  - **Header fill and rule:** a tinted band (`--color-surface` for a conversation, a mode tint for a worker) with a 1 px `--color-border` bottom border → no fill, a 1 px `--glass-stroke` hairline under it. Still at least `--size-header` high, wrapping as MF11 set it.
  - **Name:** `--text-sm` → `--type-title`.
  - **Agent, model, version and limits:** → `--type-caption`, `--ink-muted`.
  - **Chips** (the checkout chip; a worker's mode chip): mode colour or warning colours on a tint, `--radius-2`, `--text-xs` → a quiet Badge: `--ink-muted` on `--glass-fill`, `--radius-pill`, `--type-caption`.
  - **Status words** ("starting…", "working…", "waiting for you", "ended"): → `--type-caption`, `--ink-muted`.
  - **"Hide plans and notes" / "Show plans and notes":** a quiet Button.
  - **PastThreadPanel:** the title `--text-md` semibold → `--type-title`; "This conversation has ended." `--ink-muted`; Resume a Button.
  - **Signed out:** the error line with its buttons → the Alert in `--attention`: 1 px `--attention` border on `--attention-tint`, "Not signed in to <agent>." as its title in `--attention`; "Sign in…", "Check again" and "Switch to <other agent>" as Buttons. The login's output stays notice rows.
  - **SessionPicker and AgentPicker selects:** *(AgentPicker's superseded on 2026-12-27, [below](#lokkit-ui-2026-12-27); SessionPicker's stay)* the small controls' `--color-control-border`, `--color-surface`, `--radius-2` and `--text-xs` → the Composer's picker: transparent, 1 px `--glass-stroke`, `--radius-md`, `--type-caption`, `--ink-muted`, `--size-button` high; hover `--glass-fill` with `--ink`. The open menu stays native. Their labels `--type-caption`, `--ink-muted`.
  - **StartConversation:** the title "What are we working on?" `--text-lg` → `--type-display`; the composer is the Chat's Composer; the help line `--ink-muted`.
  - **Errors:** `--color-danger-text` → `--danger`, `role="alert"` and path-aware wrapping unchanged.
  - **Motion:** the band's crossfade on a mode change → none (there is no band); button fills fade as Button.
- **Tokens:** `--glass-fill`, `--glass-sheen`, `--glass-edge`, `--glass-stroke`, `--shadow-glass`, `--ink`, `--ink-muted`, `--attention`, `--attention-tint`, `--danger`, `--focus`, `--surface-solid`, `--surface-solid-raised`, `--type-display`, `--type-title`, `--type-body`, `--type-body-strong`, `--type-caption`, `--radius-pill`, `--radius-md`, `--radius-lg`, `--size-header`, `--size-button`, `--space-1` to `--space-3`, `--duration-fade` and `--ease-out`, plus Button's and the Composer's.
- **States:**
  - **Default:** as above.
  - **Hover:** buttons as Button; a picker `--glass-fill` with `--ink`.
  - **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on buttons and selects.
  - **Active:** the toggle's `aria-pressed`, as Button.
  - **Disabled:** buttons as Button; a disabled picker keeps `--ink-muted` with no fill, its reason as its title.
  - **Loading:** "starting…", "resuming…", "Loading the conversation…", "Waiting for sign-in…" in `--ink-muted`.
  - **Empty:** "Lokkit has no saved record of this conversation." in `--ink-muted`; StartConversation for an empty project.
  - **Error:** `--danger` with `role="alert"`; signed out is the `--attention` Alert.
- **Reduce transparency:** the centre column → `--surface-solid`; the header has no fill; buttons as Button; the pickers stay transparent; the Alert keeps `--attention-tint`; the composer as Chat's.
- **Boards:** Main, Start, StartSent, ClaimHolder, ClaimWait, WhatNow, SignedOut, PaneHidden, MinCollapse and Reduced, each with its `Light-*` twin.
- **Warnings** (the version warning, and a worker panel's "Needs you: <reason>", setup and plan-change lines, `.panel-warning`): Decided in the build (2026-12-21), from the Clear Glass rule that `--attention` marks what needs the user: Signal's warning colours map one to one, `--color-warning-text` → `--attention` and `--color-warning-bg` → `--attention-tint`, drawn as the attention Alert (`--attention` border on `--attention-tint`, `--radius-md`). Their words stay.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

## M11b: the Composer's sources (2026-12-21)

Frozen in the M11b plan (`m11b-composer`), task 1. Nothing in the panel's look changes. The panel passes its Composer what `/` and `@` list, as [Chat](Chat.md#m11b-skills-lokkit-objects-and-actions-in-the-composer-2026-12-21) specifies.

- **File path:** `src/app/renderer/SessionPanel.tsx`, `App.tsx`.
- **Base component:** reuse `SessionPanel` and `StartConversation`.
- **Design delta:** none visible; new props only.
- **Props/types:** `SessionPanel` and `StartConversation` pass `skills` (the session's agent and folder; the bare composer, the picked agent and the project), `objects` (the project's plans, conversations and Builds), `actions` (as Chat's "Where it is available") and the draft as `draft`/`onDraft`.
- **Variants:** bare; live conversation; past conversation (no composer, so nothing).
- **States:** an agent switch, in the picker or with Switch to <other agent>, keeps the draft and marks the skills the new agent can't use unavailable (Chat's invalid variant); nothing is removed on the user's behalf.
- **Tokens:** none new.
- **Layout per breakpoint:** as M10d.
- **Motion:** none.
- **Accessibility:** as Chat's Composer.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050; light, dark and Reduce transparency.

## §28 fixes (2026-12-22)

Frozen in the §28 plan (`lokkit-live-26`), task 1 (2026-12-22). Each line names its finding in the [live-session checklist](../../checklists/live-sessions.md), section 28. Everything not named here stays as above. No new token, no motion.

- **Agent exit (L1):** when the agent's process ends by itself, the panel stays as it was, its header reads "ended", and the Composer offers Resume at once ([Chat](Chat.md#28-fixes-2026-12-22), "Composer"). Closing the conversation first is no longer needed. Resume keeps the conversation's id, transcript and draft. Focus moves from Resume to the field once it runs; after a refusal it stays on Resume.
- **AgentPicker (L30):** an agent whose program isn't found reads "<agent> (not found)"; one found and signed out reads "<agent> (not signed in)", as before. Sending with a missing agent says why it can't start, as before, and never offers sign-in.
- **AgentPicker (L9):** the pickers wrap among themselves; Send never moves to the left.
- **SignIn:** unchanged, for a signed-out agent only.

## First message: agents, suggestions and git (2026-12-26)

What StartConversation adds for a first message: a note when no agent is ready, three suggestions, and a note when the project can't take a Build. Frozen in the plan `p-ce2d96d533b2`, task 2, from the approved boards in [`reference/onboarding/`](../reference/onboarding/README.md). The title, the composer, the picker and the help line don't change.

- **Superseded above:** M10a's "Send still works and leads to sign-in" when **no** agent is signed in: Send is now off, and the note leads to [Welcome and agents](OpenProject.md#welcome-and-agents). With another agent ready and the picked one signed out, Send still leads to the SignIn panel, as before.
- **Order under the help line:** the no-agent note (or the SignIn panel), the suggestions, the git note, with `--space-3` between parts.
- **Layout per breakpoint:** one column as before. It scrolls when it is taller than the window, so the title is never cut off at 900×600.
- **Verification viewports:** 900×600, 1200×800, 1440×900 and 1680×1050, in light, dark and Reduce transparency.

### No agent is ready

- **File path:** `src/app/renderer/SessionPanel.tsx` (`StartConversation`), `src/app/renderer/Chat.tsx` (`Composer`), `src/app/renderer/App.tsx`.
- **Base component:** reuse StartConversation and Composer; the note reuses the attention Alert's rules (`.checkout-wait`).
- **Design delta:** no agent signed in: Send leads to sign-in → Send off, with the note under the help line.
- **Copy:** "No agent is ready" / "Your first message needs one. What you type here is kept." / "Set up an agent".
- **Props/types:** StartConversation gains `noAgent?: boolean` and `onSetUp()`; Composer gains `hold?: boolean`, which keeps Send and Return off while the field stays editable.
- **Variants:** with and without the note.
- **States:**
  - **Default:** the note shows once every agent has been checked and none is ready.
  - **Hover, focus-visible and active:** the shared Button's.
  - **Disabled:** Send, while held.
  - **Loading:** no note while an agent is still being checked. A status check that couldn't run shows no note either, and leaves Send on.
  - **Empty:** the draft may be empty.
  - **Error:** the refusal under the field, as before. The note hides while the SignIn panel shows.
- **Behaviour:** "Set up an agent" opens Welcome and agents over the project. Continue comes back to the same draft, attachments and picker, with focus in the field. Nothing is sent: only Send starts an agent ([invariant 1](../../engineering/invariants.md)).
- **Tokens:** `--attention`, `--attention-tint`, `--ink`, `--ink-muted`, `--radius-md`, `--space-1` to `--space-4`, `--type-body`, `--type-body-strong`, `--size-button` and `--focus`.
- **Motion:** none.
- **Accessibility:** the note is `role="status"`; "Set up an agent" is a native button; focus goes to Welcome and agents' h1, then back to the field on Continue.

### Suggestions and the git note

- **File path:** `src/app/renderer/SessionPanel.tsx`, `src/app/renderer/App.tsx`, `src/app/renderer/app.css`.
- **Base component:** new Suggestions and GitNote inside StartConversation; reuse Button and Welcome and agents' command box.
- **Design delta:** under the help line: nothing → the suggestions, then the git note.
- **Props/types:** `{ suggestions: boolean; onSuggest(text); git?: { need?; folder?; top?; ready }; gitBusy?: boolean; onGitCheck(); onGitHide(); onOpenTop(); onCopy(command) }`.
- **Suggestions**, under "Or begin with one of these". They show while the project has no conversations and the field is empty or still holds a suggestion, with nothing attached. Picking one fills the field, puts the caret at its end, and sends nothing.

  | Row | Tag | Fills the field with |
  |---|---|---|
  | Explain how this project is put together | Discuss | Explain how this project is put together, and where to start reading. |
  | Find one small thing worth fixing | Discuss | Find one small thing worth fixing, and tell me about it before you change anything. |
  | Plan a change | Plan | `plan ` |

  "plan" alone, in any case and with nothing attached, isn't sent from this field.
- **GitNote's variants**, one at a time, in this order. Each has "Not now", quiet, which puts the notes away until the window closes.

  | Case | Title | Text | Command | Button |
  |---|---|---|---|---|
  | No tools | Builds need git | Git isn't installed on this Mac. You can talk and plan here now. Before your first Build, run this in Terminal, then check again. | `xcode-select --install` | Check again |
  | Not a repository | Builds need git | This folder isn't a git repository. You can talk and plan here now. Before your first Build, run this in the folder, then make a first commit. | `git init` | Check again |
  | Inside a repository | Builds run from the top folder | “web” is inside the repository “tides”. You can talk and plan here, but a Build needs the repository's top folder. | | Open tides |
  | No commits | Builds need a first commit | This repository has no commits yet. You can talk and plan here now. Before your first Build, make a first commit. | | Check again |
  | No name or email | Git doesn't know your name yet | Lokkit commits each finished task as you. Before your first Build, set the name and email git should use. | `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"` | Check again |
  | Ready, after a note | | This project is ready for Builds. | | |

- **States:**
  - **Default:** as the boards.
  - **Hover and active:** `--glass-fill` on a suggestion row; buttons as the shared Button.
  - **Focus-visible:** the 2 px `--focus` ring.
  - **Disabled and loading:** Check again reads "Checking…", with `aria-disabled` and `aria-busy`.
  - **Empty:** neither shows.
  - **Error:** a check that failed shows no note. A refused top folder shows in the window's alert.
- **Tokens:** `--glass-stroke`, `--glass-fill`, `--code-ground`, `--ink`, `--ink-muted`, `--radius-sm`, `--radius-md`, `--radius-lg`, `--space-1` to `--space-4`, `--size-header`, `--size-button`, `--type-body`, `--type-body-strong`, `--type-caption`, `--type-code-caption`, `--focus`, `--duration-fade` and `--ease-out`.
- **Layout per breakpoint:** the column's full width. A suggestion row is at least `--size-header` high, its text cut with an ellipsis before its tag. The git note is an inset pane: transparent, with a 1 px `--glass-stroke`; its text is at most 66ch.
- **Motion:** `--duration-fade` on row fills only; none under `prefers-reduced-motion`.
- **Accessibility:** the suggestions are native buttons under an h3; the note is a section named by its h3; "This project is ready for Builds." is `role="status"`. Focus stays on Check again while it runs, then moves to the new note's button or the field. The folder's and the repository's names are untrusted plain text ([invariant 10](../../engineering/invariants.md)).
- **Reduce transparency:** a hovered suggestion row → `--surface-solid-raised`; the inset note stays clear.

## Lokkit UI (2026-12-27)

Frozen in the Lokkit UI plan (`p-2e712184b8fb`), task 3 (2026-12-27), from the handoff in [`reference/lokkit-ui/`](../reference/lokkit-ui/README.md). Everything not named here stays as above.

- **Header of a live conversation (D10):** its name, its state, the limits text, the checkout chip and the Plans and notes button. No agent, model or version: the picker names the agent. The handoff's pictures leave out the limits text and the chip; both stay. A conversation with no name yet shows its agent, so the header is never empty.
- **Header of an ended conversation:** it has no picker, so it keeps the agent. The version warning line doesn't change, and neither do a planner's and a Build's headers. *A planner's and a Build's headers are superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27).*
- **The Plans and notes button:** `panel-right`, named "Show plans and notes" or "Hide plans and notes", with `aria-pressed` ([Icon](Icon.md)). In the bare composer too.
- **The picker:** the bare [AgentPicker](AgentPicker.md) beside the paperclip, in the conversation and the new conversation, in place of the three selects. Tab goes from the field to Attach, the picker, then Send.
  - **New conversation:** a choice is what the first message starts with. An agent that isn't ready can be chosen and shows the sign-in panel, as before.
  - **Started, idle:** a model or effort applies from the next turn. Another agent switches only with "Switch to ‹agent›"; if the button is then off, the focus goes to the message field once the switch ends and the field opens again.
  - **Working, waiting or starting:** off, with the reasons it had.
- **SessionPicker** stays in a planner's own header and in the DefaultsDialog. *A planner's header is superseded by the worker window (2026-12-27), [below](#worker-window-2026-12-27): it has the bare AgentPicker in its message box. The DefaultsDialog kept its own selects until [Settings](Settings.md) replaced it (2026-12-28).*
- **The centred column:** [Chat](Chat.md#lokkit-ui-2026-12-27). An ended conversation's bar lines up with where the composer would be.
- **States:** default, hover, focus-visible, active, disabled, loading, empty and error stay as above inside the column.
- **Tokens:** `--size-transcript`, `--size-composer`, `--space-3`, plus Icon's and AgentPicker's.
- **Motion:** none.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

## Worker window (2026-12-27)

Frozen in the worker window plan (`p-e0c76082914d`), task 2 (2026-12-27), for task 6, from the handoff in [`reference/worker-window/`](../reference/worker-window/README.md) (pictures `09`, `12`). `SessionPanel` inside the [WorkerModal](WorkerModal.md#worker-window-2026-12-27)'s Chat tab. Conversations in the main window don't change.

- **File path:** `src/app/renderer/SessionPanel.tsx` (window mode), `src/app/renderer/Chat.tsx` (`Composer`'s stop name only), with its rules in `app.css`.
- **Base component:** restyle `SessionPanel` in window mode; reuse the bare [AgentPicker](AgentPicker.md).
- **Design delta:**
  - **Panel header** (`panel-who`, limits, choice, progress, status, Review, Stop Build, `SessionPicker`, Switch…) → none in the window. Agent, model, effort, version and limits are in the window's "…" Details; Review is a tab; Pause Build is in "…".
  - **Under the tabs, still:** the version warning, `BuildLines` ("Read revision" still opens Plan & tasks), the session's error and `SignIn`.
  - **Status words:** in the header → one quiet line (`--type-caption`, `--ink-muted`, `aria-live="polite"`) above the message box, only for a shown notice, "starting…", "restarting…", "switching to {x}…", "waiting for sign-in…" or "not signed in" (D15). Words the window's state already says ("working…", "idle", "waiting for you") aren't repeated.
  - **Planner's model and effort:** header selects → the bare AgentPicker in the message box, wired to `onSetModel` and `onSwitch` as in a conversation, and off with its reason unless the session is idle (D8). A Build never gets a picker: its agent and model were chosen at approval.
  - **Column:** the transcript 24 px wider than the composer → one column, `min(100%, --size-composer)` (768 px), centred; at 900×600 it fills the content width minus `--space-6` on each side.
  - **Message box:** placeholders "Message the Build" and "Message the planner". The square is named and tooltipped "Stop this turn" in this window only; conversations keep "Stop". Send stays beside it.
  - **With no live session:** the saved chat, and "This Build is paused. Resume it to continue." or "This planner has ended." in the window's bar.
- **Props/types:** `SessionPanel` gets `inWindow?: boolean`; `Composer` gets `stopName?: string`, defaulting to "Stop".
- **Variants:** Build live; Build saved (paused, merged, discarded); planner live; planner saved.
- **States:** default; hover (the composer as today); focus-visible (`--focus`); active; disabled (the picker off unless idle, with its reason); loading ("Loading…" for a saved log); empty n/a; error (`p.panel-error`, `SignIn`).
- **Tokens:** `--size-composer`, `--type-body`, `--type-caption`, `--ink`, `--ink-muted`, `--glass-stroke`, `--space-1`, `--space-3`, `--space-6`, plus AgentPicker's and Icon's.
- **Motion:** none new.
- **Accessibility:** the quiet line is `aria-live="polite"`; the stop button's name and tooltip are "Stop this turn"; the picker keeps AgentPicker's roles and keyboard.
- **Verification viewports:** 900×600 and 1440×900, in light, dark and Reduce transparency.

### Cleanup (2026-12-28)

Worker window plan, task 12. Removed because nothing used them once the window had no panel header: `SessionPicker`, the panel header's choice and progress (`.panel-choice`, `.panel-progress`), its Review, Stop Build and Switch… buttons, the `onStopBuild`, `onReview` and `onSwitchMenu` props, and the page's `showSwitchMenu` (App and the preload). Main's `menu:switch` handler stays, unused by the page. `onSetModel` stays for the planner's bare picker; `.picker-label` and `.picker-select` stayed for the DefaultsDialog and Approve Build; since 2026-12-28 `.picker-select` is Settings'.

## The group card (2026-12-29)

Frozen in the Part 3 plan (`p-5544a65368e4`), task 2 (2026-12-29). A conversation with an open order for several features shows its [GroupCard](GroupCard.md).

- **File path:** `src/app/renderer/SessionPanel.tsx` (`SessionPanel`, `PastThreadPanel`).
- **Base component:** reuse both panels. **Design delta:** between the transcript and the message box: nothing → the card, or the stack of cards. Transcript, message box and the ended conversation's bar: unchanged.
- **Where:** a live conversation: after the transcript, before the message box. An ended one: after the transcript, above "This conversation has ended." and Resume. Never in the worker window.
- **Props/types:** both panels gain `groups?: ReactNode`, which `App.tsx` supplies, as it does the plans; without it nothing changes.
- **Room:** the transcript gives way first, then the stack of cards, which scrolls by itself. The message box is always whole: with eight pieces and three questions at 900 × 600 too.
- **Following:** a transcript that follows stays at its last row when the card appears, folds or changes its height ([§28 fixes](#28-fixes-2026-12-22) and [Chat](Chat.md#28-fixes-2026-12-22)).
- **States, tokens, motion, accessibility:** the card's own. The panel adds none.
- **Verification viewports:** 900 × 600, 900 × 701 and 1440 × 900, in light, dark and Reduce transparency.

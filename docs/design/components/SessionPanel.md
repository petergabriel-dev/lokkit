# SessionPanel

One agent session: its limits header, the CLI-version warning and, from M7, the chat view ([M7 chat view](#m7-chat-view)); until M7 it held a terminal, and the sections before that one describe it as history. Frozen in the M2 plan, task 5. Refused switches and inert links added in the M2 review fixes, task 1 (2026-12-10). The plan-saved notice and PastThreadPanel added in the M3 plan, task 11 (2026-12-10).

- **File path:** `src/app/renderer/SessionPanel.tsx`.
- **Base component:** new.
- **Props/types:**
  - `{ session: { id; cli: "claude" | "codex"; mode: "discuss" | "plan"; status: "starting" | "running" | "exited" | "switching" | "error"; exitCode?: number; error?: string; notice?: string; version?: string; expectedVersion: string }; active: boolean; screenReader: boolean; onSwitchToPlan(id): void }`
  - `notice` is the reason for a refused switch, set only while the session is running.
  - M3: `notice` also carries "Plan saved: <title>" when a plan is saved for the active thread. Otherwise `SessionPanel` is unchanged.
- **Variants:** Claude Code · Discuss, which has the Switch to Plan button; Codex · Discuss and both Plan variants, which have none. Codex can't switch, because `codex resume` keeps a thread's first prompt; its Discuss prompt covers Plan on request instead (live-session checklist, row B, 2026-12-10).
- **Header (28 px):**
  - Text: "Claude Code 2.1.340 · Discuss · read-only: can't change the project".
  - The mode word is in its mode colour, with a 3 px left rule in the same colour.
  - The Switch to Plan button, in Claude Code · Discuss only, sits on the right.
- **Version warning** (shown when the version differs), one line below the header:
  - "Claude Code 2.1.341 differs from the last verified 2.1.340. Run the live-session checklist before relying on its limits."
  - It uses `role="status"` and the warning tokens, and can't be dismissed.
- **Terminal:**
  - xterm uses `--font-mono` at 13 px. Its theme comes from the `--color-terminal-*` tokens through `getComputedStyle`, read at mount and again when `prefers-color-scheme` changes.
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
    - Switch to Plan stays enabled in Claude Code · Discuss.
    - **Failed switch:** the relaunch itself failed. The session ends as above, but the line reads "— Switch to Plan failed: <reason> —".
  - **Switching:** the button is disabled with `aria-busy`, its label reads "Switching…", and the header status shows " · switching to Plan…". ⇧⌘P does nothing while switching.
  - **While a CLI is running, Lokkit writes nothing into the terminal.** The CLI draws the whole screen, so a line Lokkit writes lands inside it, for example in Claude's input box (live check RF3). Lokkit's terminal lines are only for a session whose CLI has ended: the Exited and Failed switch lines.
  - **Refused switch:**
    - Main refused Switch to Plan before touching the Discuss process, for example "Send your first message, then switch to Plan."
    - The session returns to running and keeps its input and scrollback.
    - The header status shows " · <reason>" in the existing `aria-live="polite"` status, so screen readers announce it; like the rest of the title, it ends in an ellipsis when it doesn't fit. It clears at the next keystroke in the terminal, the next switch, or the session's next status change.
    - The button stays enabled.
  - **Error:**
    - No terminal. The message shows in `--color-danger-text` with `role="alert"`.
    - Example: "No real `codex` found on PATH (cmux shims skipped). Set LOKKIT_CODEX_BIN."
  - **Hover, active and focus-visible:** on the button, styled as in [OpenProject](OpenProject.md).
  - **Disabled:** the button, while starting or switching.
  - **Empty:** none; the App shows "Start a session: File → New Session (⌘T)."
- **Tokens:** `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-mode-discuss`, `--color-mode-plan`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-focus`, `--color-terminal-bg`, `--color-terminal-fg`, `--color-terminal-selection`, `--size-header`, `--font-ui`, `--font-mono`, `--text-sm`, `--space-2`, `--space-3`, `--duration-fade` and `--ease-out`.
- **Layout per breakpoint:** a column of header, optional warning, then the terminal taking the rest, the same at every viewport. Inactive panels are hidden but keep their xterm buffer. M3: the terminal still refits when a side column opens or closes.
- **Motion:** the warning fades in with `--duration-fade` and `--ease-out` when it first appears, and not at all under `prefers-reduced-motion`.
- **Accessibility:**
  - M3: `main` with an `aria-label` of the thread's title, replacing M2's `role="tabpanel"` labelled by its tab in M2's SessionTabs (deleted in M3). The notice uses the existing `aria-live="polite"` status.
  - Switch to Plan is a native button and also a menu item, ⇧⌘P. The menu item does nothing in other sessions.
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
- **Tokens:** those of `SessionPanel`, plus `--color-danger-text`.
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
  - **Needs you:** a line under the header, "Needs you: <reason>", in the warning tokens with `role="status"`.
  - **Setup warning:** a line, "Setup command failed (exit 1). See Review."
  - **Ready:** "Ready to review".
  - **Hover, focus-visible and active:** as `.button`.
  - **Disabled:** the buttons while starting.
  - **Loading:** "starting…" and "Resuming…" with `aria-busy`.
  - **Error:** with `role="alert"`.
  - **Empty:** none.
- **Buttons:** the live header has Review and Stop Build. A paused Build has Resume, Review and Discard Build. There's no Switch to Plan in Build.
- **Tokens:** those of `SessionPanel`, plus `--color-mode-build`.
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
- **Tokens:** those the component uses now, with `--color-warning-bg` and `--color-warning-text` for the lines.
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
  - **Header fill and rule:** `--color-surface` fill, a 3 px mode rule and a bottom border → a band filled with the active mode's tint (`--color-mode-discuss-tint`, `--color-mode-plan-tint` or `--color-mode-build-tint`), no left rule, a 1 px `--color-border` bottom border.
  - **Mode word:** mode-colour semibold → a chip (mode colour on its tint, `--radius-2`, padding 0 `--space-1`, `--text-xs` semibold).
  - **Version warning:** fades in → no fade.
  - **Terminal colours:** bg and fg only → `--color-terminal-bg`, `--color-terminal-fg`, `--color-terminal-selection`, `--color-terminal-cursor` and the 16 ANSI tokens `--color-terminal-black` … `--color-terminal-bright-white`, read by `theme()` from the panel's own terminal element. Inside `.panel`, `--color-terminal-cursor` takes the mode colour. xterm's `minimumContrastRatio` is 4.5. The theme is read again on a colour-scheme change and on a mode change.
  - **Error text:** breaks anywhere → breaks after "/" (`overflow-wrap: break-word` on `.panel-error`).
  - **PastThreadPanel title:** `--text-sm` semibold → `--text-md` semibold.
- **Props/types:** unchanged.
- **Variants:** Discuss, Plan and Build (live); past thread and paused Build; merged or discarded Build; plan-change lines.
- **States:**
  - **Default and running:** as above.
  - **Hover and active:** on buttons, as Button ([OpenProject](OpenProject.md#m5-redesign-signal-frozen-in-plan-b)).
  - **Focus-visible:** the button ring.
  - **Disabled:** buttons while starting or switching.
  - **Loading:** "starting…" and "Switching…" with `aria-busy`.
  - **Empty:** the App's "Start a session" text.
  - **Error:** `role="alert"` in `--color-danger-text`, with path-aware wrapping.
- **Tokens:** `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-mode-discuss`, `--color-mode-plan`, `--color-mode-build`, `--color-mode-discuss-tint`, `--color-mode-plan-tint`, `--color-mode-build-tint`, `--color-warning-bg`, `--color-warning-text`, `--color-danger-text`, `--color-focus`, `--color-terminal-bg`, `--color-terminal-fg`, `--color-terminal-selection`, `--color-terminal-cursor`, the 16 ANSI tokens above, `--size-header`, `--radius-2`, `--font-ui`, `--font-mono`, `--text-xs`, `--text-sm`, `--text-md`, `--space-1` to `--space-3`, `--duration-fade` and `--ease-out`.
- **Layout per breakpoint:**
  - A 320 px centre (900×600 with both side columns open): the header wraps to two lines, never cut off, with no sideways scroll (MF11).
  - A centre of about 480 px or more (1200 px and up): one line.
  - The terminal refits whenever the header's height changes (the existing ResizeObserver).
- **Motion:** only the band's background colour crossfades over `--duration-fade` with `--ease-out` on a mode change (Switch to Plan). Nothing moves under `prefers-reduced-motion`.
- **Accessibility:** `main` named by the thread; the `aria-live="polite"` status unchanged; native buttons at least 24 px high; Switch to Plan keeps ⇧⌘P; mode and limits in words; xterm's screen reader mode unchanged; F6 and ⇧F6 leave the terminal; Lokkit writes nothing into a running CLI's terminal.
- **Verification viewports:** 900×600 (both side columns open, a live Build ready to review), 1200×800, 1280×800 and 1680×1050, light and dark.

## M7 chat view

SessionPanel's body moves from the terminal to the chat view, in the Worklog style inside Signal. Frozen in the M7 plan (`m7-chat-view`), task 1 (2026-12-14), for task 11; the sign-in state for task 12 and Switch to Plan for task 13. See the [design README](../README.md#chat-worklog) and [Chat](Chat.md). The sections above stay as history; where they disagree, this one wins.

- **File path:** `src/app/renderer/SessionPanel.tsx`, rules in `app.css`.
- **Base component:** restyle SessionPanel; reuse PastThreadPanel.
- **Design delta (redesign):**
  - **Body:** an xterm terminal on `--color-terminal-bg`, mono 13 px, mode-colour cursor → [Transcript](Chat.md#transcript) over [Composer](Chat.md#composer) on `--color-bg`.
  - **Header status words:** "starting…", "ended", "switching to Plan…" → those plus "working…" and "waiting for you".
  - **Limits text:** "read-only: can't change the project" and "can change only its worktree" → "full access: told not to change the project" for Discuss and Plan, and "full access: told to stay in its worktree" for Build.
  - **Exited line:** written into the terminal → a notice row "Session ended (exit N)".
  - **Unchanged (Signal):** the header band, mode chip, Build lines, plan-change lines and the version warning.
- **Props/types:** removes `screenReader`; adds `rows: ChatRow[]`, `onSend(id, text)`, `onStop(id)` and `onAnswer(id, questionId, answers)`. `session.status` adds `"idle" | "working" | "waiting"` in place of `"running"`.
- **Variants:**
  - Discuss, Plan and Build, live; unchanged otherwise.
  - Switch to Plan: the button and ⇧⌘P show in Discuss for both agents, Claude Code and Codex. The switch sends a fixed Lokkit message into the running session, with no restart; it's refused before the first message and while a switch is under way, as before.
- **States:**
  - **Default:** idle.
  - **Hover, active and focus-visible:** buttons, as before.
  - **Disabled:** buttons while starting or switching.
  - **Loading:** "starting…", "working…".
  - **Empty:** the Transcript's empty line.
  - **Error:** `role="alert"` with path-aware wrapping, as before.
- **Tokens:** those of the Signal section above without the `--color-terminal-*` tokens, plus `--color-bg` and `--color-code-bg`.
- **Layout per breakpoint:**
  - A column of header, optional warning lines, the Transcript taking the rest, then the Composer.
  - At a 320 px centre the header still wraps to two lines (MF11).
  - Inactive panels stay mounted and keep their rows.
- **Motion:** only the header band's existing crossfade on a mode change, `--duration-fade` with `--ease-out`; none under `prefers-reduced-motion`.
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

## M8b: SessionPicker, Switch… and Code mode

The model and effort selects, the Switch… button and Code, the fourth mode, in the session header. Frozen in the M8b plan (`m8b-conversations`), task T1 (2026-12-15): SessionPicker for T6, Switch… and Code for T13. The sections above stay as history; where they disagree, this one wins.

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
  - **Hover, focus-visible and active:** as the existing small controls; focus-visible is the 2 px `--color-focus` ring with a 2 px offset.
  - **Disabled:** while the session is starting, working, waiting for an answer or switching. `reason` is the select's `title` ("Wait for the turn to end.").
  - **Loading:** one disabled option, "Models…", until the session reports its list.
  - **Empty:** the list has no models: one option, "Agent default", and the select is disabled.
  - **Error:** the server refused the change. The refusal shows in the header's existing status, and the select returns to the saved value.
- **Tokens:** `--color-control-border`, `--color-surface`, `--color-text`, `--color-text-muted`, `--color-focus`, `--font-ui`, `--text-xs`, `--radius-2`, `--space-1`, `--space-2`.
- **Layout per breakpoint:** in the header's button group, before Switch to Plan. Each select is at most 16ch wide and ends its label in an ellipsis; the options carry the full label. At a narrow centre the group wraps to the header's second line with the buttons (MF11), and the mode chip is never cut.
- **Motion:** none.
- **Accessibility:** each `select` has a visible `label` ("Model", "Effort") at `--text-xs` muted; keyboard as native. A change is announced through the header's `aria-live="polite"` status ("Model: <label>", "Effort: <level>"). Model labels are agent-written and render as plain text.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark, and a 320 px centre.

### Switch… and Code mode

- **File path:** `src/app/renderer/SessionPanel.tsx`, `src/app/renderer/labels.ts`, rules in `app.css`; the native menus in `src/app/main/main.ts`.
- **Base component:** reuse the header, `.button` and `.mode-word`.
- **Design delta:** not a redesign. Code is a fourth mode drawn exactly as the other three: its chip is `--color-mode-code` on `--color-mode-code-tint`, its header band is `--color-mode-code-tint`, and its user-message rule is `--color-mode-code`.
- **Props/types:** `session.mode` adds `"code"`; SessionPanel adds `onSwitchMenu(id)`; `MenuCommand` adds `{ type: "switch"; cli?: Cli; mode?: "code" }`. `MODE_LABELS.code` is "Code". The limits text for Code is "full access: changes your checkout; you commit".
- **Variants:**
  - **Discuss:** Switch to Plan and Switch….
  - **Plan and Code:** Switch… only.
  - **Build:** neither.
- **Switch… menu:** a native menu, opened by the button, listing only the valid targets: "Code" in Discuss and Plan, and "<other agent>" (Claude Code or Codex) in Discuss, Plan and Code. The Session menu has the same items, "Switch to Code" and "Switch to <agent>", which do nothing where they don't apply. File → New Session gains "Claude Code · Code" and "Codex · Code", with no shortcut.
- **States:**
  - **Default:** enabled while the session is idle.
  - **Hover, focus-visible and active:** as `.button`.
  - **Disabled:** while starting, working, waiting for an answer or switching.
  - **Loading:** the button reads "Switching…" with `aria-busy`, and the header status shows " · switching to <target>…".
  - **Empty:** not applicable.
  - **Error:** a refusal ("Wait for the turn to end.", "Codex isn't signed in.", "A Code conversation is already running in this project. Close it first.") shows in the header status; the session carries on.
- **After a switch:** the transcript keeps every row, then a notice row "Switched to <agent>. It starts from a record of this conversation." The header names the new agent and mode.
- **Tokens:** `--color-mode-code`, `--color-mode-code-tint`, and those of the Signal header.
- **Layout per breakpoint:** Switch… is last in the header's button group and wraps with it (MF11).
- **Motion:** the header band's existing crossfade on a mode change, `--duration-fade` with `--ease-out`; none under `prefers-reduced-motion`.
- **Accessibility:** a native button named "Switch…" that opens a native menu, so the menu is keyboard-reachable and announced by the OS. The result is announced through the header status. The mode is always also shown in words.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark, and a 320 px centre.

## M9a: Home's header and Start Home

Home, the fifth mode, in the session panel, and the centre's empty state that starts it. Frozen in the M9a plan (`m9a-home`), task 1 (2026-12-16), for task 9. The sections above stay as history; where they disagree, this one wins.

### Home's header

- **File path:** `src/app/renderer/SessionPanel.tsx`, `src/app/renderer/labels.ts`, rules in `app.css`.
- **Base component:** reuse the header, `.mode-word`, SessionPicker and Switch….
- **Design delta:** not a redesign. Home is a fifth mode drawn as the other four: its chip is `--color-mode-home` on `--color-mode-home-tint`, its header band is `--color-mode-home-tint`, and its user-message rule is `--color-mode-home`.
- **Props/types:** `session.mode` adds `"home"`. `MODE_LABELS.home` is "Home". The limits text for Home is "full access: changes your checkout; you commit".
- **Variants:** Home has SessionPicker and Switch…; its Switch… menu lists only the other agent. No Switch to Plan, and no Code item.
- **States:** as [Switch… and Code mode](#switch-and-code-mode): default, hover, focus-visible, active, disabled (starting, working, waiting, switching), loading ("Switching…"), error (the refusal in the header status). Empty: not applicable.
- **Tokens:** `--color-mode-home`, `--color-mode-home-tint`, and those of the Signal header.
- **Layout per breakpoint:** unchanged; the button group wraps (MF11).
- **Motion:** the header band's existing crossfade; none under `prefers-reduced-motion`.
- **Accessibility:** unchanged; the mode is also in words.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark, and a 320 px centre.

### StartHome (the centre's empty state)

- **File path:** `src/app/renderer/SessionPanel.tsx` (adds the `StartHome` export), mounted by `App.tsx` where "Start a session: File → New Session (⌘T)." was, rules in `app.css`.
- **Base component:** new, from `.button` and the empty-state title style (`--text-lg` semibold).
- **Design delta:** not a redesign. The centre's empty line "Start a session: File → New Session (⌘T)." → a title "Start Home with" and one button per agent: "Claude Code", "Codex".
- **Props/types:** `{ starting?: Cli; error?: string; onStart(cli: Cli): void }`.
- **Variants:** one.
- **When it shows:** a project is open, no thread is selected, and no Home is live: the window found no Home default, the default's agent isn't signed in, or the user closed Home. Closing Home selects nothing, even with other tabs open, so this view and its open work show (M9b row 76); closing any other tab selects its neighbour.
- **Behaviour:** a click starts Home with that agent (and the saved default's model when the agent matches) and saves it as the Home default. An agent that isn't signed in starts a tab that shows the existing sign-in panel; once signed in, Home starts in place.
- **States:**
  - **Default:** both buttons enabled.
  - **Hover, focus-visible and active:** as `.button`; the 2 px `--color-focus` ring with a 2 px offset.
  - **Disabled:** both buttons while a start is pending.
  - **Loading:** the pressed button reads "Starting Home…" with `aria-busy`.
  - **Empty:** not applicable; this is the empty state.
  - **Error:** the start's refusal under the buttons in `--color-danger-text` with `role="alert"`; the buttons stay.
- **Tokens:** `--color-text`, `--color-text-muted`, `--color-danger-text`, `--color-focus`, `--font-ui`, `--text-lg`, `--text-sm`, `--space-2`, `--space-3`, `--space-6`.
- **Layout per breakpoint:** centred in the centre column; the title, then the buttons in a row that wraps; the same at every viewport.
- **Motion:** none.
- **Accessibility:** the title is a heading; the buttons are native and reachable by Tab; F6 lands on the first button when the thread list is empty; the window's status region announces "Home started with <agent>." when the start succeeds.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M9b: Home's work rows, and Start Home's open work

Where Home's [WorkRow](Chat.md#workrow-m9b)s show. Frozen in the M9b plan (`m9b-home-work`), task 1 (2026-12-16), for task 8. No token change.

- **File path:** `src/app/renderer/SessionPanel.tsx` (`SessionPanel` passes the rows to `Transcript` for a Home session; `StartHome` gains a list), `src/app/renderer/Chat.tsx` (`Transcript`), rules in `app.css`.
- **Base component:** reuse `Transcript` and `StartHome`.
- **Design delta (M9a → M9b):**
  - **Home's transcript:** its own rows → its own rows with each WorkRow at its place (WorkRow, "Place in the transcript"). Live or ended, a Home tab shows them. Other modes are unchanged.
  - **StartHome:** the title and the agent buttons → the same, then, when there is open work, an "Open work" heading (`--text-sm` semibold) and the WorkRows in a list, `--space-3` under the buttons.
- **Props/types:** `Transcript` gains `work?: { placed: readonly Placement[]; render(item: WorkItem): ReactNode; announce?: string }`; `StartHome` gains `work?: ReactNode`.
- **States:** as WorkRow's own. Loading: a starting Home shows "starting…" above its rows. Empty: no open work means no rows and no "Open work" heading.
- **Behaviour:** Open thread selects that thread's row. Open review selects the Build's thread and opens its review. Open plan and Read plan open the Plans pane on that plan. Approve Build from Home's card leaves Home selected. The transcript follows a new or moved row only while it is already at the bottom.
- **Tokens:** those of WorkRow; `--space-3`.
- **Layout per breakpoint:** rows sit in the transcript's flow; in StartHome the list is as wide as the title block, at most 88ch. The same at every viewport.
- **Motion:** none.
- **Accessibility:** the "Open work" heading labels the list (`aria-labelledby`); the transcript's status region announces a row's change once (WorkRow).
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M9c: What now? on open and on return

Where Home's [WhatNowHeading](Chat.md#whatnowheading-m9c) shows, and how Lokkit asks Home what's next. Frozen in the M9c plan (`m9c-what-now`), task 1 (2026-12-17), for task 7. No token change.

- **File path:** `src/app/renderer/App.tsx` (the gather and the request), `src/app/renderer/Chat.tsx` (`Transcript`), rules in `app.css`.
- **Base component:** reuse `Transcript`, WorkRow and the existing info notice row (`.chat-notice.chat-muted`).
- **Design delta (M9b → M9c):**
  - **A new Home:** its open rows → the same rows under "What now?", what wants the user first.
  - **On return:** nothing → after Lokkit was in the background at least the project's away time (File → Defaults…, 5 minutes when unset) and one of the project's Build or planner events notified meanwhile, focusing the project's window moves every open row under one new "What now?" heading after Home's last row.
  - **Lokkit asks Home:** on such a return, when Home is running and idle and no Build of the project is ready to review, Lokkit sends Home a fixed message. Home's transcript shows the info notice "Lokkit asked Home what's next." in place of a user row, then Home's reply as any reply. Nothing else shows when it's skipped.
  - **StartHome:** unchanged; with no Home running, the open work stays under "Open work".
- **Props/types:** `Transcript`'s `work` gains `heading?` and `gathered?` (WhatNowHeading).
- **States:**
  - **Default:** as above.
  - **Loading:** Home's "working…" while it answers, as any turn.
  - **Empty:** no open work, no heading and no gather; a return still may ask Home.
  - **Error:** none shown: a refused or skipped request changes nothing.
- **Behaviour:** the gather scrolls the transcript to the bottom once and announces once (WhatNowHeading). The notice is logged with Home's conversation, so history, resume and a switch's handoff read it as Lokkit's; the heading and rows are not.
- **Tokens:** those of WorkRow and WhatNowHeading.
- **Layout per breakpoint:** the heading and rows in the transcript's flow, at most 88ch. The same at every viewport.
- **Motion:** none.
- **Accessibility:** the heading is an `h3`; the notice is plain text in the transcript, not `role="alert"`; the status region's announcement is the gather's.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

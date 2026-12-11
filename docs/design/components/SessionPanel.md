# SessionPanel

One agent session: its limits header, the CLI-version warning and the terminal. Frozen in the M2 plan, task 5. Refused switches and inert links added in the M2 review fixes, task 1 (2026-12-10). The plan-saved notice and PastThreadPanel added in the M3 plan, task 11 (2026-12-10).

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
  - **Plan change with the planner:** "Plan change proposed: <reason>. Waiting for the planner's revision." with Dismiss proposal.
  - **Revision ready:** "The planner revised the plan." with Read revision, Approve revision… and Dismiss proposal.
  - **Delivery failed:** "Lokkit couldn't open the planner: <error>" with Send to planner again and Dismiss proposal.
- **Tokens:** those the component uses now, with `--color-warning-bg` and `--color-warning-text` for the lines.
- **Layout per breakpoint:** in the header the CLI, mode and limits shrink with an ellipsis, and the progress and state never do. The plan-change lines sit where "Needs you" does, and wrap. The same at every viewport.
- **Motion:** none.
- **Accessibility:** the lines use `role="status"`; buttons are native; Lokkit still writes nothing into a running terminal.
- **Agent text** (invariant 10): the reason and the error go through `plain()` and React escaping.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

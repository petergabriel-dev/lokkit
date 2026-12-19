# DefaultsDialog

M10a (2026-12-19). The project's defaults: the agent, model and effort a conversation starts with, and those a planner starts with when a conversation hands off. Opened from File → Defaults…. Frozen in the M9a plan (`m9a-home`), task 1 (2026-12-16), for task 10. No token change.

- **File path:** `src/app/renderer/DefaultsDialog.tsx`; the menu item and IPC in `src/app/main/main.ts`; the request in `src/app/main/api.ts`.
- **Base component:** restyle `SetupCommandDialog` (the native `<dialog>` shell, its title, buttons, scrim and focus handling, as its [M5 redesign](SetupCommandDialog.md#m5-redesign-signal-frozen-in-plan-b)).
- **Design delta:** not a redesign. The single command field → two labelled rows of three selects.
- **Props/types:** `{ open: boolean; defaults: { home?: Choice; planner?: Choice }; lists: ModelLists; connected: readonly Cli[]; onSave(next: { home?: Choice; planner?: Choice }): Promise<string | undefined>; onClose(): void }`, where `Choice` is `{ cli; model?; effort? }` and `onSave` resolves to the server's refusal, if any.
- **Variants:** one.
- **Content:**
  - The title "Defaults".
  - A row "Conversations" and a row "Planner", each with Agent, Model and Effort selects, as the [PlanHandoff](Chat.md#planhandoff-m9a) card's selects: Agent lists Claude Code and Codex (an agent that isn't signed in is still listed, with " (not signed in)" after its name); Model starts with "Default model"; Effort starts with "Default effort" and is disabled while the model is the default or lists no levels.
  - A help line: "A new conversation starts with these. A planner uses them unless you pick others on the card. Choosing on the card also updates Planner."
  - Cancel and Save.
- **States:**
  - **Default:** the saved defaults selected; a row with no saved default shows "Not set" in its Agent select, and its other selects disabled.
  - **Hover and active:** as `.button` and the small controls.
  - **Focus-visible:** the 2 px `--color-focus` ring on each select and button.
  - **Disabled:** Save until something changed and while saving; Effort as above.
  - **Loading:** Save reads "Saving…" and the dialog has `aria-busy`.
  - **Empty:** "Default model" only, when an agent has no saved list.
  - **Error:** the server's refusal under the rows in `--color-danger-text` with `role="alert"`; the dialog stays open.
- **Behaviour:** Save sends the request; there is no native confirmation, because a default grants nothing and every start checks it again. Saved defaults reach the window in the project's state.
- **Tokens:** those of SetupCommandDialog's M5 redesign: `--color-surface`, `--color-bg`, `--color-border`, `--color-control-border`, `--color-text`, `--color-text-muted`, `--color-focus`, `--color-danger-text`, `--color-scrim`, `--font-ui`, `--text-sm`, `--text-md`, `--text-xs`, `--size-row`, `--space-1` to `--space-3`, `--space-6`, `--space-inset`, `--radius-1` and `--radius-2`.
- **Layout per breakpoint:** `min(520px, 100vw − 2 × --space-6)` wide and inside the window at every viewport. Each row's label above its three selects, which wrap; each select at most 16ch.
- **Motion:** none.
- **Accessibility:** a native `<dialog>` opened with `showModal()` (focus trap, Escape cancels), `aria-labelledby` its title; each row is a `fieldset` with its `legend` ("Conversations", "Planner"); each select has a visible `label`; focus returns to where it was on close.
- **Agent text** (invariant 10): none. Model labels come from Lokkit's saved lists and render as text.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

## M9c: Away time

A third row: how long Lokkit must be in the background before a conversation gathers open work under "What now?" on return. Frozen in the M9c plan (`m9c-what-now`), task 1 (2026-12-17), for task 7. No token change.

- **File path:** `src/app/renderer/DefaultsDialog.tsx`, rules in `app.css`.
- **Base component:** reuse DefaultsDialog: a third `fieldset.defaults-row`, and the dialog's text field rule (`.dialog-input`, as SetupCommandDialog's).
- **Design delta:** not a redesign. Two rows → three: Conversations, Planner, What now?.
- **Props/types:** the defaults value gains `awayMinutes?: number`; `onSave` sends it with the roles in one request.
- **Variants:** one. Legend "What now?", label "Away time (minutes)", a number input (`min=1`, `max=240`, `step=1`, `inputMode="numeric"`), and the help line "After Lokkit has been in the background this long and something changed, a conversation gathers open work under What now? and suggests what's next. 1 to 240; 5 if empty."
- **States:**
  - **Default:** the saved value, or empty with the placeholder "5".
  - **Hover and active:** as `.dialog-input`.
  - **Focus-visible:** the 2 px `--color-focus` ring with a 2 px offset.
  - **Disabled:** while saving.
  - **Loading:** Save reads "Saving…" and the dialog has `aria-busy`, as the other rows.
  - **Empty:** saves as unset: 5 minutes.
  - **Error:** a value that isn't a whole number from 1 to 240 shows "Enter a whole number of minutes from 1 to 240." under the field in `--color-danger-text` with `role="alert"`; the input has `aria-invalid`; Save is disabled. The server checks again and refuses anything else.
- **Tokens:** those of DefaultsDialog; no new token.
- **Layout per breakpoint:** the row under Planner; the label above the input; the input 8ch wide. The same at every viewport.
- **Motion:** none.
- **Accessibility:** a `fieldset` with its `legend`; a visible `label`; the help line and the error joined to the input by `aria-describedby`.
- **Agent text** (invariant 10): none.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

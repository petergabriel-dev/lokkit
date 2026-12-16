# DefaultsDialog

The project's defaults: the agent, model and effort Home starts with, and those a planner starts with when Home hands off. Opened from File → Defaults…. Frozen in the M9a plan (`m9a-home`), task 1 (2026-12-16), for task 10. No token change.

- **File path:** `src/app/renderer/DefaultsDialog.tsx`; the menu item and IPC in `src/app/main/main.ts`; the request in `src/app/main/api.ts`.
- **Base component:** restyle `SetupCommandDialog` (the native `<dialog>` shell, its title, buttons, scrim and focus handling, as its [M5 redesign](SetupCommandDialog.md#m5-redesign-signal-frozen-in-plan-b)).
- **Design delta:** not a redesign. The single command field → two labelled rows of three selects.
- **Props/types:** `{ open: boolean; defaults: { home?: Choice; planner?: Choice }; lists: ModelLists; connected: readonly Cli[]; onSave(next: { home?: Choice; planner?: Choice }): Promise<string | undefined>; onClose(): void }`, where `Choice` is `{ cli; model?; effort? }` and `onSave` resolves to the server's refusal, if any.
- **Variants:** one.
- **Content:**
  - The title "Defaults".
  - A row "Home" and a row "Planner", each with Agent, Model and Effort selects, as the [PlanHandoff](Chat.md#planhandoff-m9a) card's selects: Agent lists Claude Code and Codex (an agent that isn't signed in is still listed, with " (not signed in)" after its name); Model starts with "Default model"; Effort starts with "Default effort" and is disabled while the model is the default or lists no levels.
  - A help line: "Home starts with these when the project opens. A planner uses them unless you pick others on the card. Choosing on the card also updates Planner."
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
- **Accessibility:** a native `<dialog>` opened with `showModal()` (focus trap, Escape cancels), `aria-labelledby` its title; each row is a `fieldset` with its `legend` ("Home", "Planner"); each select has a visible `label`; focus returns to where it was on close.
- **Agent text** (invariant 10): none. Model labels come from Lokkit's saved lists and render as text.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, light and dark.

# AgentPicker

One button that opens one pane to choose the agent, its model and its effort, with what is left of each plan limit. Frozen in the Lokkit UI plan (`p-2e712184b8fb`), task 3 (2026-12-27), for tasks 10 to 12. From the handoff's section 5 ([`reference/lokkit-ui/`](../reference/lokkit-ui/README.md)), `picker.png` and `more-agents-and-small-window.png`.

- **File path:** `src/app/renderer/AgentPicker.tsx`, with its rules in `src/app/renderer/app.css`.
- **Base component:** new, in place of `AgentPicker` in `SessionPanel.tsx`; reuses [Icon](Icon.md) and `.button`.
- **Design delta (redesign):** three native selects → one button and a two-column pane. Differences from the pictures: effort levels are written as the agent reports them.
- **Props/types:** `AgentPicker { agents: PickerAgent[]; lists; value: AgentChoice; onChange(choice); onSwitch?(choice); disabled?; reason?; bare?; describedBy? }` (`describedBy`: the id of the caption beside it, "Plan with" or "Build with"); `PickerAgent { cli; label; note?; found }`. `onSwitch` marks a started conversation. Pure helpers: `pickLabel`, `pickNotes`, `splitAgents`.
- **No name of an agent, model, level or limit is in the code.** They come from what the agent reports, and are plain text ([invariant 10](../../engineering/invariants.md)).

## Where (handoff 5.1)

| Before | Now |
|---|---|
| The three selects in the composer and the new conversation ([SessionPanel](SessionPanel.md)) | The bare button, beside the paperclip |
| The three selects in a plan suggestion ([Chat, PlanHandoff](Chat.md#planhandoff-m9a)) | "Plan with" and the bordered button |
| The three selects in `ApproveBuild` ([PlansPane](PlansPane.md)), in the chat, the plan's card and the planner's Plan tab | "Build with" and the bordered button; "Suggested by the planner: …" stays under it |

[Settings](Settings.md) → Defaults and a planner's own header keep their selects.

## The button

- **Label:** "‹agent› · ‹model› · ‹effort›". A default model reads "Default"; a default effort is left out. A long label ends in "…". A `chevron-down` follows it.
- **Accessible name:** "Agent, model and effort: ‹label›".
- **Variants:** bare (no border, in the composer); bordered (1 px `--glass-stroke`, in cards). `--size-button` high, `--type-caption`, `--ink-muted`.
- **States:** hover `--glass-fill` with `--ink`; focus-visible the 2 px `--focus` ring; open (`aria-expanded`) as hover; disabled as the selects were, with the same reason as its `title`, and an open pane closes. With no agent to offer it reads "No agent signed in" and is disabled.
- In the composer it gives way first: at 900×600 its label shortens, and Attach and Send stay whole.

## The pane

- **Size:** `--size-picker` (420 px) wide at every window size: agents at the left (`--size-picker-agents`, 184 px), the chosen agent's models at the right, effort along the bottom, split by `--glass-stroke` hairlines.
- **Place:** in the top layer beside its button, on the side with more room, never outside the window. What doesn't fit scrolls inside, also at 900×600.
- **Look:** a float pane: `--glass-fill-modal` over `--ambient-base`, 1 px `--glass-stroke`, `--shadow-modal`, `--radius-lg`. Headings `--type-caption`, `--ink-muted`.
- **An option:** at least `--size-option` (32 px) high, `--radius-sm`, its name in `--type-body` and its note under it in `--type-caption`. Efforts are `--size-button` high, in one row that wraps.
- **States of an option:**
  - **Default:** `--ink`; an effort, or an agent that isn't ready, `--ink-muted`.
  - **Hover and active:** `--float-hover`.
  - **Selected:** `--float-selected`, `--type-body-strong`, and `check` on agents and models.
  - **Focus-visible:** the 2 px `--focus` ring, drawn inside the row.
  - **Disabled:** none: an agent or model at its limit can still be chosen (D7).
- **Agents:** every agent the place offers, each with its reason when it isn't ready ("Not signed in", "Not found"). From five agents, those found on the Mac and the chosen one show, with the rest behind "Show N more".
- **Models:** "Default", then the agent's saved list. In a started conversation with a model set, "Default" isn't offered: choosing it does nothing there. With no list yet, "Default" and "Start a ‹agent› session once to list its models."
- **Effort:** "Default", then the model's levels as the agent reports them; the row is hidden for a model with none.
- **Choosing:** applies at once and the pane stays open. A new agent resets the model and effort to the default.
- **Another agent in a started conversation** changes nothing yet. A line says "This starts a fresh ‹agent› session, with a handoff from this conversation.", with "Switch to ‹agent›", the primary button. Only that button switches. Closing the pane drops the pick.
- **Motion:** none.
- **Reduce transparency:** the pane → `--surface-solid-raised`.

## What's left (handoff 5.4)

| Where | Shows |
|---|---|
| An agent that's signed in | The limit its closed Usage row shows with no model in use: "5 hours · 72% left", or "Limit reached" |
| An agent that isn't ready | Its reason |
| A model | Nothing, unless a limit of its own is under 20%: "Weekly · 18% left", or "Limit reached" |
| A line under the models | The used-up limit that applies: "Weekly limit reached. Resets Monday, 8 AM." Otherwise a limit for every model under 20%, other than the one shown: "Weekly: 12% left. Resets Monday, 8 AM." |

- `--ink-muted`, and `--attention` under 20%, always with the words. "5 hours" reads "5-hour" before "limit reached".
- **Loading, empty and error:** no numbers yet, no limits, or a failed first read: no note, never a guess. After a later failure the last numbers stay.
- The rules are [UsagePanel](UsagePanel.md)'s own (`glanceLimits`, `limitApplies`), so the panel and the picker can't disagree. Opening the pane reads nothing.

## Accessibility

- The button has `aria-haspopup="dialog"` and `aria-expanded`; the pane is a `dialog` named "Agent, model and effort".
- Agent, Model and Effort are three groups of native radios, each named by its heading. Arrows move and choose, Tab goes to the next group. A note is part of its option's name.
- Opening puts the focus on the chosen agent. Escape or a click outside closes the pane, and Escape returns the focus to the button. In the worker window the first Escape closes only the pane, the second the window.
- Return and Escape in the pane never send a message or stop a turn.

- **Tokens:** `--size-picker`, `--size-picker-agents`, `--size-option`, `--size-button`, `--size-icon-line`, `--float-selected`, `--float-hover`, `--ambient-base`, `--glass-fill`, `--glass-fill-modal`, `--glass-stroke`, `--shadow-modal`, `--surface-solid-raised`, `--radius-lg`, `--radius-md`, `--radius-sm`, `--ink`, `--ink-muted`, `--attention`, `--focus`, `--type-body`, `--type-body-strong`, `--type-caption`, `--space-1` to `--space-4`.
- **Verification viewports:** 900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

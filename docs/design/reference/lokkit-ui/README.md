# Handoff: Lokkit UI

One handoff for all the approved UI work that isn't in the app yet. It replaces `lokkit-ui-handoff.zip` and `lokkit-usage-handoff.zip`; don't use those.
Written against `main` at `faa02a8`. Code paths are under `src/app/renderer/` unless given in full.

> **The pictures are only mockups.** Claude Code, Codex, Grok Build, Opus, Sonnet, GPT-5, the project, and every number in them are samples.
> The rules below hold for **every** agent, model and limit, including ones Lokkit doesn't have yet.
> Never write code for a named model or agent. Take names, models, effort levels and limits from what the agent reports.

## 1. What gets built, in this order

| Step | What | How it comes | Section |
|---|---|---|---|
| 1 | Five changes and the Usage rows | `lokkit-ui.patch`, with tests | 3 |
| 2 | Icons for everyday controls, and one centred column | Spec | 4 |
| 3 | One button for agent, model and effort, showing what's left | Spec | 5 |
| 4 | Plans and notes as one list, hidden at the start | Spec | 6 |

Each step works on its own, so each can be its own commit or Build. No step needs a main-process, store or IPC change.

**In this folder**

- `lokkit-ui.patch`: applies to `faa02a8` with `git apply`. It was tried in a scratch copy; the repo was not touched. Review it like anyone else's work. It doesn't include the design docs (section 7).
- `images/app/`: Lokkit's own window with test data, for step 1. `images/mockups/`: the design, for steps 2 to 4.
- `icons/`: the 17 icons and their licence.
- `boards/`: the canvas files, to read as source. They only run on the canvas. Sizes are in `boards/lokkit.css`, under the `ch-` classes.
- Canvas: <https://claude.ai/artifact/KKsnxbQRxsijnLvWbwV1b9> (private to Peter).

**Before you write code:** read `docs/engineering/invariants.md`, `docs/engineering/conventions.md` and ADR-0038.
**If they disagree:** this file wins on what it describes. On everything else, the app and its design docs win over the pictures. The onboarding screens have their own handoff and are already in the app.

## 2. Decisions

**Peter's:**

- The five changes in step 1, and keeping Clear Glass.
- A closed Usage row shows the 5-hour limit. Another limit shows only when it is under 20% (one yellow line) or used up (it takes the row).
- Icons in place of words in the chat. This ends the rule "Lokkit uses no emoji and no icons" (`docs/design/README.md:180`). Still no emoji.
- One button that opens one picker for agent, model and effort, with what's left shown in it.
- Plans and notes: one list with no tabs, grouped by what a plan needs, each plan's notes inside it. It starts hidden.

**Claude's.** Peter approved the designs, not these details one by one. Build them as written; each is easy to change.

| # | Detail | Why |
|---|---|---|
| D1 | The `/` list shows 3 per group, or 2 in a window under 760 px high. Typing more, or `@`, lists every match | The four groups fit without scrolling |
| D2 | Other stays when a planner asks several questions or a multiple choice, and where there is no Reply button | One Reply answers every pending question, so Reply alone would lose answers |
| D3 | In a review, the first commit starts open and one is open at a time. All start folded when the merge is refused | The refusal is then in view |
| D4 | Merge doesn't wait for every commit to be opened | As today. Folding does make it easier to merge something unread |
| D5 | A limit for one model counts only while that model is in use: in the conversation in view, or the new conversation's choice | Someone on another model isn't stopped by it |
| D6 | If several limits are used up, the row shows the last one to reset | You can't work until then |
| D7 | An agent or model at its limit can still be chosen | The numbers can be minutes old |
| D8 | Anything that starts, ends, sends work on or can't be undone keeps its words | Icons alone are harder to learn |
| D9 | A tool Lokkit has no icon for keeps its name in view, beside a wrench | An unknown name says more than a wrench |
| D10 | The header drops the agent, model and version of a live conversation, and keeps the limits text | The picker names the agent; the limits must be in words |
| D11 | A planner with no saved plan isn't in the list | It has no plan yet. Its row in the chat shows it |
| D12 | Plans and notes hides again when the window crosses 1,200 px | As the narrow window does today |

## 3. Step 1: the patch

| # | Change | Files | Picture in `images/app/` |
|---|---|---|---|
| 1 | The `/` list opens with the first few of each group | `attach.ts`, `Chat.tsx`, `tokens.css` | `1-slash-list*.png` |
| 2 | Each Build has a thin bar, one mark per task | `PlansPane.tsx`, `Work.tsx`, `app.css` | `2-task-bar.png` |
| 3 | "Reply in your own words" in place of Other | `Chat.tsx`, `Work.tsx` | `3-reply*.png` |
| 4 | Commits in a review fold | `BuildReview.tsx`, `app.css` | `4-5-*.png` |
| 5 | Dialogs are solid | `app.css` | `4-5-*.png` |
| 6 | A closed Usage row warns about other limits | `UsagePanel.tsx`, `App.tsx`, `app.css` | `6-usage.png`, `6-any-agent-any-model.png` |
| 7 | The Usage bar's empty part shows in light mode | `app.css` | `6-usage.png` |

**The `/` list.** A shortened group's heading reads "Skills · 3 of 23".
- **Trap, shared names:** `activeHit` and `sharedNote` look at all hits, not only the shown ones. Otherwise a hidden item with the same name lets Enter pick the wrong one.
- **Trap, the empty project:** its composer sits mid-window, so the list's height is limited to the room above it. It is set through `element.style`, which the CSP allows; a `style` attribute in markup is not.

**The task bar.** `TaskBar` is `aria-hidden`, because "Building · 3/6" beside it says the same. Keep those words.

**Reply.** `QuestionCard` takes an optional `reply`. `WorkRow` passes it only for exactly one question with one choice (D2).

**Dialogs.** `.dialog` gets `--ambient-base` as its last background layer, as float panes already have.

**Usage rows.**

| Limits that apply | The row shows |
|---|---|
| None under 20% | The 5-hour limit. Without one, the weekly limit, then the first reported |
| Another one under 20% | The same, plus one yellow line: "‹limit›: 18% left" |
| Another one used up | That limit: "Limit reached", an empty bar, "‹limit› · resets Mon, 8 AM". No yellow line |
| The 5-hour one used up | "Limit reached", "5 hours · resets in 1h 20m". The yellow line still shows if another is under 20% |

- `glanceLimits(limits, model)` returns `{ limit, near }`. `limitApplies(limit, model)` decides D5: it compares the part of the limit's label after " · " with the model's label and id, word for word, ignoring case.
- **Trap:** a provider's name for a limit may match no model. Such a limit shows only in the expanded row. That is the safe way to fail. Don't fix it with a list of names.

## 4. Step 2: icons, and one centred column

Picture: `images/mockups/chat.png`.

### 4.1 Which controls

| Control | Icon | Name (accessible name and tooltip) |
|---|---|---|
| Attach… | `paperclip` | Attach files |
| Send, also in a worker's chat | `arrow-up`, round | Send |
| Stop the turn (composer) | `square`, filled, round | Stop |
| New conversation, moved to the right of the "Conversations" heading | `square-pen` | New conversation |
| Show or hide Plans and notes | `panel-right` | as today, with `aria-pressed` |
| Close, in the worker window and on the narrow Plans and notes | `x` | Close; Hide plans and notes |
| Remove an attachment | `x` | Remove ‹name› |
| Open, on a worker's row | `maximize-2` | Open |
| Reply, on a worker's row | `reply` | Reply |
| Open its Build, in Plans and notes | `hammer` | Open its Build |

These replace words that aren't buttons:

| Where | Icon | Rule |
|---|---|---|
| Attachment kind | `file`, `folder` | An image keeps its thumbnail. The kind stays as hidden text |
| A tool's line | `file` read, `pencil` edit, `square-terminal` command, else `wrench` | The name stays as hidden text, or in view with `wrench` (D9) |
| A tool that finished | `check` | "running" and "failed" stay as words, never an icon |

**Keep words on:** Approve Build, Approve revision…, Merge, Request changes, Discard, Resume, End planner, Stop on a Build, Open review, Submit, Reply in your own words, Plan, Commit, Not now, Sign in…, Switch to ‹agent›, and every button inside a settings dialog.

While a send is pending the button keeps `aria-busy`, and "Starting…" or "Sending…" becomes its accessible name.

### 4.2 How to draw them

- One `Icon` component that returns inline SVG, with the paths copied from `icons/`. It is `aria-hidden`; the button carries `aria-label`. No package is needed. Keep the licence text (ISC) with the file.
- 16 px in a 28 px button (`--size-button`), 14 px in lines and pills, 12 px for Remove in a 24 px target (`--size-control`). `stroke-width` 1.75, `currentColor`.
- **Tooltip:** shows on hover after 350 ms and on keyboard focus. The native `title` doesn't show on focus, so it isn't enough. [WCAG 1.4.13](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus) also asks that Escape hides it and that the pointer can move onto it. The canvas's CSS-only version does neither.
- **Trap:** Escape in the composer's field stops the agent. The tooltip's Escape applies only while an icon button has the focus or the pointer, and must not reach the field.
- **Trap:** scrolling panes clip a tooltip at their edges. Put it in the top layer (`popover="manual"`), or open it towards the middle.

### 4.3 One column

- In the main window, messages are at most 720 px wide and the message box 768 px, both centred: `padding-inline: max(var(--space-3), calc((100% - 720px) / 2))` on `.chat-transcript`, and `max-width` with auto side margins on `.chat-composer`. The bar of an ended conversation follows it.
- The transcript itself stays full width, so its scrollbar stays at the pane's edge. The worker window doesn't change.

### 4.4 The header

- A live conversation: its name, its state, the limits text, the checkout chip, the toggle (D10). **The pictures leave out the limits text and the chip. Keep both.**
- An ended conversation has no picker, so its header keeps the agent. The version warning line doesn't change.

## 5. Step 3: the agent picker

Pictures: `images/mockups/picker.png`, `more-agents-and-small-window.png`. The behaviour is `pickVals()` in `boards/Main.dc.html`.

### 5.1 Where

| Today | Then |
|---|---|
| `AgentPicker` in the composer and in the new conversation (`SessionPanel.tsx`) | The button, beside Attach |
| The three selects in a plan suggestion (`PlanHandoff`, `Proposal.tsx`) | "Plan with" and the button |
| The three selects in `ApproveBuild` (`PlansPane.tsx`), in the chat and in the planner's Plan tab | "Build with" and the button. "Suggested by the planner: …" stays under it |

`DefaultsDialog` keeps its selects. So does the `SessionPicker` in a planner's own header.

### 5.2 The button and the pane

- The button reads "‹agent› · ‹model› · ‹effort›". A default model reads "Default"; effort is left out while it is the default. Its accessible name is "Agent, model and effort: …". A long name ends in "…".
- It is off when the selects are today, with the same reason as its `title`.
- The pane is 420 px wide: agents on the left, the chosen agent's models on the right, effort along the bottom. It opens above the button when there is more room there, and scrolls inside when it doesn't fit.
- **Agents:** all that Lokkit knows, each with its reason when it isn't ready ("Not signed in", "Not found"). From five agents, those found on the Mac show first and the rest are behind "Show N more", as in onboarding.
- `ApproveBuild` and `PlanHandoff` offer only signed-in agents, plus the one the planner asked for, as today.
- **Models and effort levels** come from the agent's saved list. A model with no levels hides the effort row. With no list yet, show "Default" and today's line, "Start a ‹agent› session once to list its models."
- A choice applies at once and the pane stays open. A new agent resets the model and effort to the default.
- **Another agent in a started conversation:** picking it changes nothing yet. A line says "This starts a fresh ‹agent› session, with a handoff from this conversation.", with a "Switch to ‹agent›" button. Only that button calls `onSwitch`.
- **Trap:** in a started conversation, picking the default model does nothing today: `onChange` ignores a choice with no model. Leave "Default" out there once a model is set, or it looks broken.

### 5.3 Keyboard

- Agent, Model and Effort are three radio groups. Arrows move and choose, Tab moves between groups, Escape closes and returns the focus to the button. A click outside closes it.
- Use the native `popover="auto"`, drawn beside its button. It then sits above the worker window, which is a modal `dialog`. In Chromium the first Escape closes only the pane, the second the dialog.
- Position it through `element.style`, for the CSP.

### 5.4 What's left

| Where | Shows |
|---|---|
| An agent that's signed in | The limit its closed Usage row would show with no model in use: "5 hours · 72% left", or "Limit reached" |
| An agent that isn't ready | Its reason |
| A model | Nothing, unless a limit of its own is under 20%: "Weekly · 18% left", or "Limit reached" |
| A line under the models | The used-up limit that applies: "Weekly limit reached. Resets Monday, 8 AM." Otherwise a limit for every model under 20%, other than the one shown: "Weekly: 12% left. Resets Monday, 8 AM." |

- `--ink-muted`, and `--attention` under 20%. "5 hours" reads "5-hour" before "limit reached".
- No numbers yet, no limits, or a failed first read: no note. After a later failure, the last numbers stay.
- Use the patch's `glanceLimits` and `limitApplies`, so the panel and the picker can't disagree.
- **Trap, where the numbers live:** `UsagePanel` owns the reads and unmounts when Conversations is hidden. Move `usageReads` and its timer up to something that stays mounted, and pass the answers to both. Keep the minute tick from redrawing all of `App`, and keep ADR-0038's limits on how often it reads. Opening the picker reads nothing.

## 6. Step 4: Plans and notes

Picture: `images/mockups/plans-and-notes.png`. The behaviour is `libraryVals()` in `boards/Main.dc.html`.

### 6.1 Hidden at the start

- `plansVisible(width, choice)` returns `false` when there is no choice, at every width. The rest of the rule stays (D12). The choice isn't saved, so each launch starts hidden.
- The header button, ⌥⌘2 and ⇧F6 show it, as today. Set Up Engineering Docs… still opens it.
- **What moves out of sight:** "This project has no engineering docs." and its button sit in this pane. With the pane hidden, a new project finds them through File → Set Up Engineering Docs…, or once the pane is opened. `state.error` also shows in the conversations list, so it isn't lost.

### 6.2 The groups

In this order. A group with nothing in it isn't drawn. Each heading has its count.

| Group | Plans | At the start |
|---|---|---|
| Needs you | Any plan with an item that `needsCount` counts (6.3) | Open, can't fold |
| In progress | Other plans with status `active`: Building, Paused, or answered and working again | Open, can't fold |
| Drafts | Other plans with status `draft` | Open, can't fold |
| Done | `completed` | Folded |
| Cleared | `cleared`, replaced versions included | Folded |
| Notes without a plan | See 6.4 | Folded |

- Inside a group: plans of the conversation in view first, then the newest. This ends M10b's rule that the pane follows no selection. `PlansPane` needs the conversation's id.
- **A row:** the title, then "‹state› · ‹conversation›", the state in `--attention` when it needs you. Then the task bar while a Build runs, then "2 notes". Pressing the row opens the plan as today. A plan with a Build has the `hammer` button.
- The state is `planStatus`'s words. A plain draft whose planner waits for the user reads "Asking you" or "Plan ready" in place of "Draft".
- It stays read-only: no Approve, Clear, Restore or Merge in it. Opening a plan that has no planner still shows it in place, with "← Plans".

### 6.3 Which plans need you

Use what the conversation list already counts, so the two can't disagree. For every conversation's items (`workByConversation`) that pass `needsYou` and not `isAnswered`:

| Item | Its plan |
|---|---|
| `build` | the Build's `plan` |
| `approve` | `plan` |
| `planner` | `latestPlan(plans, session)`. None yet: skip it (D11) |

`App.tsx` works out the set of plan ids and passes it in. Don't work it out again from `planStatus`: it doesn't know what the user has answered.

### 6.4 Which notes belong to a plan

**Trap:** a note has no plan id, only the `thread` that saved it. So:

1. The thread is a Build's: the Build's plan.
2. The thread is a planner's (`mode` is `plan`): that planner's `latestPlan`. When a revision replaces a plan, its notes move with it.
3. Anything else, such as a conversation's own notes: "Notes without a plan", with the conversation's name, this conversation's first.

- A plan's notes fold under a button, "2 notes", with `aria-expanded` and the name "2 notes on ‹title›". No notes: no button.
- A note reads "‹Type› · ‹when›", then its text, newest first. Add the singular words ("Decision", "Constraint"); `NOTE_HEADINGS` has only plurals. `NoteGroups` stays for the planner's Notes tab.
- What is folded lives in component state and isn't saved.
- Notes and titles are agent text: plain React text only (invariant 10).

### 6.5 Focus

- **Trap:** `focusPlans` looks for the selected tab, which is gone. ⇧F6 goes to the first plan row, else the first fold button, else the pane.
- "← Plans" returns the focus to the plan's row. When the plan is in a folded group by then, open that group first.
- Below 1,200 px the pane still lies over the chat, gets the `x`, and closes with Escape.
- Nothing at all: "No plans or notes yet."

## 7. Docs to update

Add dated lines and mark the old ones superseded, as these files already do.

| File | Step 1 | Steps 2 to 4 |
|---|---|---|
| `docs/design/README.md` | The modal (21), `--size-menu-max` (101), legibility rules 1 and 4, the contrast table, copied from the new output of `tokens.test.ts` | No icons (180), the pickers, the Float list, the three columns |
| `docs/design/components/Chat.md` | Other (87), Asking (283), `--size-menu-max` (385), both grouped lists (512, 562), QuestionCard (651) | The composer's buttons, pills, tool lines, worker rows, PlanHandoff, the column |
| `docs/design/components/BuildReview.md` | The commit list (23), the refused review | |
| `docs/design/components/PlansPane.md` | The bar in the list | A new section; M10b's tabs, "follows no selection" and "shown at 1,200 px" end |
| `docs/design/components/SessionPanel.md` | | The header, the picker, the toggle |
| `docs/design/components/ThreadList.md` | | New conversation's place |
| `docs/design/components/WorkerModal.md` | The dialog's background | Close |
| `docs/design/components/UsagePanel.md` | `using`, the collapsed row, the short weekday, Low and Limit reached, the bar's track | Where the reads live |
| `docs/engineering/conventions.md` | What `UsagePanel.tsx` holds (60), `.dialog`'s glass (110) | The `Icon` file |
| `docs/engineering/architecture.md` | | When usage is read (104), Plans and notes (407) |
| `docs/checklists/live-sessions.md` | §32: `usage.js` prints 25 PASS lines, not 21. The Mac checks below | The Mac checks below |

An ADR for "Lokkit uses icons" is worth writing, because it reverses a written rule.

## 8. Checks

### Done, for the patch, on Linux with Chromium

- Types are clean, and 279 of 279 renderer tests pass: the 274 there were, some updated to the new look, plus 5 new ones. Other test folders weren't run; the patch doesn't touch their code.
- The whole browser matrix in `test/ui/composer/run.sh`, before and after, with ⌘ swapped for Ctrl. All 17 other matrices pass with the patch: 427 checks. The patch updates four of them (`foot`, `lists`, `snippets`, `usage`) and adds 7 checks.
- `open`, the Open a project screen, fails here **with and without** the patch, on different lines each run. The patch doesn't touch that screen's code. A Mac run has to settle it.
- Looked at: 1280×800 dark and light, and 900×600 dark. The Usage pictures were taken from its own patch, which is the same code.

**Steps 2 to 4 are a spec. No app code was written or tested for them.**

### Tests that will need new words in steps 2 to 4

`App.test.ts` (the foot's button, Send, the toggle, `plansVisible`, the library), `chat.test.ts` (Send, Stop, Attach…, the pills, the tool line), `WorkerModal.test.ts` (Close). The browser checks find most buttons by name, so keeping today's names keeps those working. `foot.js`, `setup.js` and `plan.js` use the selects. `foot.js` presses "+ New conversation", and `usage.js` checks its place and tab order.

### Still to do on a Mac

1. After each step: `npm test`, then `sh test/ui/composer/run.sh` from Terminal.app. It should print no FAIL.
2. Type `/` in a conversation and in an empty project, at 900×600 and at full size. The whole list stays inside the window.
3. Answer a planner's single question with an option, and another with "Reply in your own words". Then have it ask two at once: both still have Other.
4. Open and fold commits in a review with Tab and Return.
5. Sign in to every agent, switch between conversations on different models, and watch the closed Usage rows. Expand them and write down each model limit's name: it has to match a model in that agent's list. This hasn't been tried with real accounts.
6. Reach every icon with Tab. Each shows its name, and VoiceOver says it.
7. Open the picker in the composer, on a Build request, and in the planner's window. In each, Escape closes only the picker.
8. In a started conversation, pick another agent and press Escape. Nothing has changed.
9. For each plan under "Needs you", the conversation it names counts it too.
10. Turn on Reduce transparency, in light and dark, and look at a dialog, the picker, Plans and notes, and the Usage bars.

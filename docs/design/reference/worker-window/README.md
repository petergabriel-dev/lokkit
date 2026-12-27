# Handoff: the Build, Plan and Review window

One header instead of two. Rare actions sit behind "…". The plan reads as text, with one task list beside it. Review has the finished tasks on the left and the picked task's changes on the right. The buttons that decide something stay in a bar at the bottom.
Written against `main` at `8d8c209`. Peter approved the design on 2026-12-27.

> **The pictures are only mockups.** The project, plans, code, agents, models and numbers in them are samples.
> The rules hold for **every** agent and model, including ones Lokkit doesn't have yet. Never write interface code for a named one.

**This is a spec, not a patch.** Nothing here was built or run in Lokkit. The design ran in a browser. The git and speed facts in section 5 were tested on Linux.

**In this folder**

- `images/`: the approved screens.
- `icons/`: `ellipsis`, the one icon Lokkit lacks, with its licence (Lucide, ISC).
- `boards/`: the canvas files, to read as source. They only run on the canvas. The window is in `App.dc.html`. Its sizes and colours are the `wk-` classes in `lokkit.css`, and the diff's are the `sp-` classes.
- Canvas: <https://claude.ai/artifact/KKsnxbQRxsijnLvWbwV1b9>, pages "Main path" and "Planner and Build" (private to Peter).

**Before you write code:** read `docs/engineering/invariants.md` (1, 4, 9 and 10), `docs/engineering/conventions.md`, `docs/engineering/traps.md` ("The WorkerModal is a `.dialog` too", "A percentage height cap still applies…"), `docs/design/components/WorkerModal.md`, `BuildReview.md`, `SessionPanel.md` and `PlansPane.md`, and ADR-0039.
**If they disagree:** this file wins on what it describes. On everything else, the app and its docs win over the pictures.

**Two handoffs touch this one**

- **`lokkit-chat-previews-handoff.zip` comes first.** Review uses its diff view and its Copy. If it isn't built yet, build that diff component first, then this.
- **`lokkit-orders-handoff.zip`** lets the orchestrator approve and merge on Peter's order. It can come before or after this one. After is simpler. Its order line ("Merges when it's done", with **Cancel order**) goes between this header and the tabs, where `.worker-error` is, so it shows on every tab. Peter approved its drawing: see section 6 of that handoff, and the page "Orders" on the canvas. This handoff changes no rule about who may approve or merge.

## 1. Decisions

**Peter's**

- Declutter the three tabs, and split Review in two.
- Pausing or discarding a Build may take one more click.
- Peter doesn't use the "full access · told to stay in its worktree" line. It moves behind "…". Peter didn't ask to delete it.

**Claude's, in the design Peter approved**

| # | Detail | Why |
|---|---|---|
| D1 | The window is at most 1120 px wide, was 920 | A list and a diff don't fit side by side in 920 |
| D2 | "Stop" becomes "Pause Build" | It pauses. The square in the message box stops only the current turn |
| D3 | "Request changes…" opens the text box, which is closed until then | It took space on every review |
| D4 | No bar in Review while the Build is still building | Nothing can be decided yet |
| D5 | Merge errors scroll with the changes. Only the bar is fixed | At 900 × 600 a fixed error would cover the changes |
| D6 | Task lists don't show commit ids. Review does | They only matter next to the changes |
| D7 | "Approve Build…" and "Merge…" get an ellipsis | Both open a confirmation, like "Approve revision…" already does |

**Claude's, not drawn, so Peter hasn't seen them.** They cover things the app has today and the pictures leave out. Each is easy to change.

| # | Detail |
|---|---|
| D8 | A planner's model, effort and Switch move from the panel header into its message box, as the same bare `AgentPicker` conversations use |
| D9 | "Clear draft" goes in "…". "Restore" shows in the Plan tab's bar when the plan is cleared |
| D10 | A plan's status, "Based on", "Replaced by", "Show changes", warnings and the Build agent's proposal stay, above the plan text |
| D11 | A plan change that drops tasks lists them last, under "Removed", and the bar says "Removes 1 task." |
| D12 | Review's warnings, and every refusal besides uncommitted files, show at the top of the right side |
| D13 | "Refresh" goes in "…" as "Refresh changes", only on the Review tab |
| D14 | "Merge waits for the checkout" shows in the bar, above the buttons |
| D15 | The panel's passing notices ("switching to…", "waiting for sign-in…") become one quiet line above the message box |
| D16 | **The plan's text is shown whole, its "Section 4 — Tasks" included.** The pictures leave that section out. In real plans it holds each task's Given, When, Then and files, which appear nowhere else, and it's part of what the user approves |
| D17 | "…" shows Access for a planner too ("told not to change the project") |

## 2. What the user sees

| Picture | What it shows |
|---|---|
| `01`, `02` | Review ready, first and second task picked |
| `03` | Request changes, open |
| `04` | Merge refused, with the commit offers |
| `05` | Review while the Build is still building: no bar |
| `06` | The native merge confirmation. It doesn't change |
| `07`, `08` | Plan & tasks, and a plan change waiting |
| `09` | A Build's chat with "…" open |
| `10`, `11` | A planner's plan, with and without a Build request |
| `12`, `13` | A planner's chat and notes |
| `14` | "2 others need you", open. It doesn't change |
| `15`, `16` | Light |
| `17` to `19` | 900 × 600 |
| `20` | Reduce transparency |

**The window**

- `min(100% − 2 × --space-6, --size-modal)` wide with `--size-modal: 1120px`, and at most 760 px high. At 900 × 600 it fills the window minus the inset, as now. The same size on every tab, so nothing jumps.
- Four rows: header, tabs, content, bar. The content takes what's left and scrolls. The bar doesn't. A tab with nothing to decide has no bar.

**Header**, one row, padding 16 / 16 / 8 / 24:

- Badge (Planner or Build), title (`--type-heading`, one line, ellipsis), state in words (`--type-caption`; `--attention` when it needs the user).
- On the right: "N others need you", **Resume** (only when a Build is paused), "…", Close.

**"…"**, name and tooltip "Details and actions": a 320 px float pane, `--radius-lg`.

- Details: From, Agent (name, version, model, effort), Branch, Access (the words of `MODE_LIMITS`). A planner has no Branch. Leave out a row with no value.
- Under a hairline, only the actions that apply now:

| Worker | Actions |
|---|---|
| Build, running | Pause Build, Discard Build… |
| Build, paused | Discard Build… (Resume is in the header) |
| Build, on Review | Refresh changes, above the others |
| Planner, running | End planner |
| Planner, ended with a saved chat | Resume planner |
| Planner, on Plan with a draft | Clear draft, too |
| Merged or discarded | None, only the details |

- Discard is in `--danger`. While one runs it reads "Pausing…", "Discarding…", "Ending…" or "Resuming…", and the others are off.

**Chat**: messages and message box in one centred 768 px column. The square is "Stop this turn", and Send is beside it. Placeholders: "Message the Build", "Message the planner". When there's no live session: the saved chat, and today's line ("This Build is paused. Resume it to continue.") in the bar.

**Plan, and Plan & tasks**

- Left: the plan as formatted text, at most 66ch wide and centred, 14/22, headings 15/20 semibold, padding 24.
- The text is the whole plan, as saved. The samples in the pictures are shorter than real plans, which also have their numbered sections (D16).
- Right: 340 px (272 px when the content is 900 px or narrower), a hairline between. "5 tasks", "2 done". One line each: a check and muted text when done, a spinner on the one being built, its number otherwise.
- Build requested: the bar has "Build with", the picker and **Approve Build…**. The cap's reason, "Suggested by the planner" and errors go in the bar too, above that line.
- Plan change waiting: an attention alert above the text, "The Build wants to change this plan", with the agent's reason. The text and the task list are the **revised** plan's. New tasks have a "New" badge. Bar: "Adds 1 task. The 2 finished tasks stay as they are.", **Dismiss**, **Approve revision…** (primary).
- Plan change with no revised plan yet: the alert, the current plan, and only Dismiss.

**Review**

- Left, 300 px (240 px when narrow): "5 finished tasks", then one button each: title, "2 files +7 −1". The picked one has `aria-current="true"` and `--glass-fill-strong`. While building, "3 more tasks to go" follows. A commit made after Request changes is in the list too, with "changes" before its file count.
- Right: the task's title and short commit, then each file as its own block, 16 px apart, on `--code-ground`, `--radius-md`: path, "New file" or "Deleted", +n −n, Copy, then the diff.
- The first task is picked to begin with, also when the merge is refused. Picking another scrolls the right side to its top.
- Nothing yet: "Nothing to review yet" and "Each finished task shows up here with its changes."
- Bar, only when the Build is ready: a sentence, **Request changes…**, **Merge…** (primary).

| When | The bar says |
|---|---|
| It will fast-forward | "5 commits, ready to go into main" |
| `main` has moved | "5 commits. main has moved, so Lokkit will make a merge commit." |
| The index gets rebuilt, or record numbers clash | The same facts `reviewSummary` gives today, as extra sentences |
| Refused for uncommitted files | "Merge refused. Commit the changes above first." in `--danger`, Merge off |
| Refused for anything else | "Can't merge yet. See why above." in `--danger`, Merge off |
| Waiting for the checkout | Today's `CheckoutWaitBlock` with Cancel merge, both buttons off |
| Merged just now | "Merged as 1234567 (fast-forward)." and any warnings, no buttons |

- Request changes opens in the bar: "What should change?", the text box with the focus in it, "The Build gets this and carries on.", **Cancel**, **Request changes** (off while empty). Sent: the window goes to Chat. Refused: the text stays, with the reason. Cancel keeps the text until the window closes.

**Notes**: the text, then "Decision · Today, 14:02" under it, hairlines between. Newest first.

## 3. What the app has today

All in `src/app/renderer/`.

| Where | What |
|---|---|
| `WorkerModal.tsx`, `WorkerModal` | The first header: badge, state, "from", title, actions, count, Close |
| `SessionPanel.tsx`, `SessionPanel` | The second header, inside Chat: agent, version, limits, choice, progress, status, Review, Stop Build, `SessionPicker`, Switch… |
| `WorkerModal.tsx`, `BuildActions` and `PlannerActions` | Stop, Resume, Discard. End planner, Resume, and the focus rules of L29 |
| `WorkerModal.tsx`, `BuildTasks` | Kept, Added and Removed lists, then all the tasks again. **No plan text** |
| `PlansPane.tsx`, `PlanDetail` | Buttons first, then the tasks, then the plan as plain text in a `<pre>`, which lists the tasks again |
| `BuildReview.tsx`, `BuildReview` | Folding commits, the raw git diff in a `<pre>` that scrolls sideways, the text box, then the buttons at the very end |
| `App.tsx`, `renderWorker` and `panelFor` | Builds all of these |

## 4. Changes

**Header and size**

1. `tokens.css`: `--size-modal: 1120px`. In code, only `.dialog.worker-modal` uses it. `Chat.md` and `SnippetsDialog.md` name it too, so correct those lines if their dialogs use another width.
2. `WorkerModal`: one header row, a "…" button, and a new `foot` slot for the bar. The tab panel stops being the only scroller: the split tabs scroll each side by itself.
3. Make "…" a native `popover="auto"`, positioned like `.agent-pane`, so it's in the top layer and the first Escape closes only it. Changing tab closes it.
4. `SessionPanel` in this window: no header. Its Review, Stop Build and Close buttons go. The version warning, `BuildLines`, the session's error and `SignIn` stay, under the tabs. "Read revision" goes to Plan & tasks, as now.
5. Its status words go in one `aria-live="polite"` line above the message box, and only when they say more than the window's own state (D15).
6. A planner's message box gets the bare `AgentPicker`, wired to `onSetModel` and `onSwitch` as for conversations. It's off with a reason unless the session is idle. A Build's agent and model were chosen at approval, so a Build never gets a picker.

**Plan**

7. Read the text with `getPlan`, as today, in both tabs. Draw it with `AgentText`, memoised as `PlanText` in `PlanCard.tsx` does.
8. Never cut or fold any of that text (D16). The list on the right is the short version: titles and progress. What goes is the second and third list that Lokkit draws itself today.
9. Use `taskChanges` for New and Removed. The task "being built" is the first one without a tick, and only while the session is working.
10. `ApproveBuild` is shared with `PlanCard` and the conversation's row. Its new label applies there too. Move its layout into the bar here, and leave its choice logic alone.

**Review**

11. Two panes, each with its own scroll and `tabIndex={0}`. Draw only the picked task.
12. Turn each commit's diff into files with a pure function that has its own tests (section 5). Give the result to the shared diff view. Parse once per commit id, not on every render.
13. The bar sits outside the scroll. This reverses L43 ("one scroll") for the buttons only. Give the bar no height cap and no scroll of its own.
14. `MergeRefusedOffers`, the other refusals, `error` and the warnings go at the top of the right side, in that order. After a refusal, scroll that side to its top.
15. On reload, keep the picked task if its commit is still there. Otherwise pick the first.
16. A merged Build opened on Review gets "there's nothing to review" from the server. Show it where the empty state goes, not as an error.

**Focus**

| After | Focus goes to |
|---|---|
| Opening the window | The selected tab, as now |
| Escape in "…" | "…" |
| Pause Build | Resume in the header |
| Resume (Build or planner) | The message field, as L29 |
| End planner | "…". "Planner ended." is still said once |
| Request changes… | The text box. Cancel: back to Request changes… |
| Refresh changes | "…", in every outcome (was L42) |
| All offers committed, reload allows the merge | Merge (L40) |
| The same reload, still refused | The refusal's title (was Refresh) |
| Merge that has to wait | Cancel merge, only if Merge had it, as now |

A second press of Return after a refresh must never reach Merge.

**The icon**: add `ellipsis` to `Icon.tsx`. Feather had the same drawing as `more-horizontal`, so add it to that licence's list in the file. ADR-0039 and `Icon.md` say to keep words on actions like Stop and Discard. They do: the words are inside "…".

## 5. Reading a git diff

`reviewBuild` gives each commit's `files` (status and path) and `diff`, the raw text of `git diff-tree -p`. These were tested with git 2.43 and Lokkit's own flags:

- **Take paths from `files`, never from the diff.** The diff quotes and escapes names with accents, quotes or tabs. `files` and the diff's sections come in the same order, so pair them by order.
- **A type change (`T`) is one entry in `files` but two sections** in the diff: a deletion, then a new file.
- A rename is a `D` and an `A`, because of `--no-renames`.
- **Only `diff --git` at the start of a line, outside a hunk, starts a file.** Inside a hunk, count lines from its `@@` header. A removed line that starts with `-- ` looks just like a `---` header.
- `@@ … @@` can have text after it. Leave that text out.
- "\ No newline at end of file" is a note, not a line of code.
- Split on `\n` only. Files with Windows line endings keep a `\r`: don't show it, and keep it in Copy.
- No hunks at all: "Binary file", "File mode changed", or "Empty file".
- "17 unchanged lines" comes from the hunks' line numbers: before the first and between them. Show nothing after the last, since the file's length isn't known.
- **Cut diffs:** a commit's text stops at 256 KB, and a review's at 2 MB. Show what there is, then today's "Diff truncated." or "Diff left out: truncated at the size limit." Leave out +n −n on that task and on the cut file, since they'd be wrong. Drop a half line at the end.
- If a diff can't be paired with `files`, show its raw text, wrapped, in one block. Never hide a change.
- Copy gives the new code that's shown: unchanged and added lines. A deleted file has no Copy.

**Speed**, measured in Chrome on a Linux machine, layout and paint of one diff:

| Lines | Plain | `content-visibility: auto` on blocks of about 500 lines |
|---|---|---|
| 1,000 | 104 ms | 79 ms |
| 3,000 | 281 ms | 49 ms |
| 5,800 | 540 ms | 62 ms |
| 10,000 | 712 ms | 50 ms |

So draw one task at a time, and split long files into such blocks with `contain-intrinsic-size`.

## 6. What must not change

- **Invariants 1, 4 and 9:** the page only asks. Approve sends the plan id on screen. Approve revision sends the revision on screen. Merge sends the `head` that was reviewed. Main still confirms each in its own native dialog, with the same words.
- **Invariant 10:** plan text, reasons, task titles, paths and diffs are agent text. Draw them only as React text or through `AgentText`. No raw HTML.
- Escape, Close and ⌘W hide the window and end nothing. Session menu commands still act on this worker (L28). F6 does nothing here.
- The bubble only informs. It opens nothing.
- Refused offers keep L25, L37 and L45.
- No new server request, stored data or ADR is needed.

## 7. Tests

Found by searching, not by running. Expect a few more.

**Will fail, and should change with the design**

- `WorkerModal.test.ts`: the header, "one native modal", a planner's tabs, T10 header actions, Plan & tasks, "Review in the modal", and L29.
- `App.test.ts`: the ones on the panel header and limits (from 143 and 1111), Approve Build's label (376 to 398, 1608, 1674), a merge that waits (1174), the merge refusal (1387), and folding commits (1452).
- `chat.test.ts:550`: Approve Build's label.
- `test/ui/composer/`: `foot.js` (looks for "Refresh" and "Diff of Task 0", and the window's column), `offers.js` (one scroll, focus on Refresh), and `sessions.js` (reads `.worker-actions`). Check `plan.js`, `picker.js` and `icons.js`.

**Add**

- The diff reader: each line of section 5, with real git output as fixtures.
- "…" shows the right actions for each row of its table, and none for a merged Build.
- Merge sends the reviewed `head`, whichever task is picked.
- The Plan tab shows the saved text whole, Section 4 included.
- Refresh by keyboard, then Return again: nothing merges.
- In a browser at 900 × 600: the bar is fully visible in every state of its table, both sides scroll, and nothing scrolls sideways.
- Escape closes "…" first, then the window.
- A revision that removes a task lists it.

## 8. Docs to update

`docs/design/components/`: `WorkerModal.md`, `BuildReview.md` (L40, L42, L43 and "The commits fold"), `SessionPanel.md`, `PlansPane.md`, `Icon.md`. Also `docs/engineering/architecture.md` ("The WorkerModal"), the trap about `.review-actions`, and `docs/checklists/live-sessions.md` (22.2 and the steps that press Stop, Refresh or Discard). Mark old lines as superseded, as those files already do.

## 9. Check on a Mac

1. Open a running Build. There's one header. Pause it from "…", then resume it.
2. Read a plan with a Build requested. Scroll: Approve Build… stays in view. Press it, then cancel the native dialog.
3. Let a Build ask for a plan change. The new task has its badge. Approve it.
4. Review a ready Build. Pick each task, and copy a file into an editor.
5. Leave an uncommitted file in the checkout and merge. Commit from the refusal. Merge turns on and has the focus, and nothing merges by itself.
6. Request changes. The window goes to Chat and the Build carries on.
7. Do 2, 4 and 5 again at 900 × 600, in light, and with Reduce transparency.
8. Do it all once with the keyboard only, and once with VoiceOver.

## 10. Limits

- Section 4 comes from reading the code. The names and places are real at `8d8c209`, but nothing was compiled.
- The speed numbers are from Linux and a plain page, so only the comparison between the columns carries over.
- D8 to D17 have no picture. If one looks crowded once built, ask Peter before adding a new row to the window.

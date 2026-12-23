# Handoff: Open a project

Replaces Lokkit's "Open a project" screen, and makes Lokkit reopen the last project at launch.
Design approved by Peter on 2026-12-23. Written against `main` at `6cd4613`; line numbers are from that commit.

- **Boards:** <https://claude.ai/artifact/LmM1hbUztmnv7e5y5jp11h#page-open>, top row. The two rows marked "Earlier option" are rejected: don't build them.
- **In this folder:** `images/` (what it looks like) and `boards/` (the exact markup, sizes and motion). The images were captured with a fallback font; the app uses the macOS system font.
- **Before you write code:** read `docs/engineering/invariants.md` and `conventions.md`.
- **If they disagree:** this file wins over the boards on behaviour. The boards win on look.

## 1. What gets built

1. At launch, Lokkit reopens the last project on its most recent conversation. No agent starts.
2. With no project to reopen, the window shows one of two screens:
   - **First run**, when Lokkit has no saved projects: the glass folder, a title, one line and one button.
   - **Recents**, when it has some: a list on the left, a preview of the selected project on the right.
3. A project whose folder is gone can be located from Recents, which brings its saved state back.
4. A folder can be dropped on the first-run screen to open it.

### When the screen shows

| Situation | Result |
|---|---|
| Launch, last project's folder is fine | That project opens. This screen never appears. |
| Launch, last project's folder is gone | Recents, with that project selected |
| Launch, last project is refused by `checkProject` | Recents, with that project selected. Opening it gives the reason. |
| Launch, nothing saved | First run |
| Dock icon clicked with every window closed | Recents, or First run if nothing is saved |
| ⌘O with no window focused | Same as the row above (`createWindow()`, as today) |
| ⌘O with a project open | Unchanged: the macOS folder picker |

## 2. Decisions

**Peter's:** list and preview combined; reopen the last project at launch; no text about agents or access on this screen; the glass-folder first run.

**Mine, not yet confirmed by him.** Build them as written; each is easy to change.

| # | Decision | Why |
|---|---|---|
| D1 | Save the last project in a new file, `projects/last.json` | See 3.1. Conversation times alone pick the wrong project. |
| D2 | With several project windows open at quit, only the last focused one reopens | Smallest thing that does what he asked |
| D3 | Recents lists at most 6 projects | Six 44 px rows fill the card's 276 px without scrolling |
| D4 | Locating a folder keeps the native confirmation that Re-link has now | It merges state, then deletes the old state folder |
| D5 | Dropping works on First run only | Only that screen says it does |

**Not in scope:** removing a project from the list, pinning, search, a recents view inside an open project, and changing which folders `checkProject` refuses.

## 3. Main process and store

### 3.1 The last project (`store.ts`)

The list needs no new saved data. The last project does: if you open project B only to read it, A still has the newest conversation, so A would reopen. A project opened without starting anything has no state folder at all.

- Add `<root>/last.json`: `{ "version": 1, "path": "<real path>" }`. Write it as `models.json` is written: a temp file, then a rename, mode 0600.
- Write it when a window gets a project and when a project window gains focus, and only if the path changed.
- A missing, unreadable or unknown-version file means "none saved". Then use the project with the newest `lastActiveAt`, so the first launch after this update also reopens something.
- A failed write is logged and never blocks opening.
- `orphans()` filters entries by `KEY`, so it already ignores this file.

### 3.2 The recents list (`store.ts`)

Add `recentProjects()`, reading the same folders as `orphans()`:

```ts
interface RecentProject {
	key: string;            // the state folder's name; the window opens a project by this
	name: string;           // basename of the path
	path: string;           // for display, with the home folder as "~"
	missing: boolean;       // !existsSync(path)
	lastActiveAt?: string;  // newest over all its threads, planners and Builds included
	ready: number;          // buildViews(state).filter((b) => b.ready).length
	conversations: { id: string; name: string; lastActiveAt: string }[]; // mode "home", newest first, at most 3
}
```

- Sort by `lastActiveAt`, newest first; projects with none go last, by name. Return the first 6.
- If the last project isn't among those 6, it replaces the sixth. If it has no state folder it can't be listed: select the first row instead, or show First run if the list is empty.
- Name conversations with `conversationName`, as the Conversations column does.
- If `project.json` can't be read, leave the project out. If only `state.json` can't be read, list it with no conversations: opening it shows the store's own error, as today.

### 3.3 Channels

Answer these in `main.ts`, beside `project:open`, not through `WINDOW_METHODS`: the server has no project to attach them to yet. `main.ts` asks the server through `peer.handle`, as `relink:list` does.

| Channel | Payload | Does |
|---|---|---|
| `project:recent` | none | `{ projects: RecentProject[]; selected?: key }`; `selected` is the last project's key |
| `project:open-recent` | `{ key, conversation? }` | Finds the path from the key, then opens it |
| `project:locate` | `{ key }` | Section 3.5 |
| `project:open-dropped` | `{ path }` | Checks and opens the path |

- Every handler uses `senderWindow` and `guard`, checks exact keys, and is refused if the window already has a project.
- **Send keys, not paths.** The page names a saved project by key and main finds its path. For a drop, the preload takes the `File`, calls `webUtils.getPathForFile` and invokes the channel itself, so the page never handles the path. An empty path is refused.
- Split `openProject` (`main.ts` l.211) after the dialog into a shared `openChecked(state, path)`. It keeps today's rules: one window per project, and "elsewhere" when another window has it.
- `{ status: "opened" }` gains an optional `conversation`. If the project is already open elsewhere, that window comes forward and stays on its current conversation.

### 3.4 Launch (`main.ts` `start()`)

After `startServer()`, ask for the last project, run `checkProject` on it, and call `createWindow(project)` or `createWindow()`. If the request fails, log it and call `createWindow()`. Leave `activate` and `second-instance` calling `createWindow()`.

### 3.5 Locate Folder…

1. Find the orphan by key with `relink:list`. If it's no longer one, return an error; the window reads the list again.
2. Show the folder picker, then run `checkProject` on the choice.
3. Show the existing re-link confirmation. Split its dialog and `relink:apply` out of `confirmRelink`, which needs an open project today.
4. Apply the re-link, then open the project. In that order the window's first state is complete.

Cancel at either dialog changes nothing. File → Re-link Moved Project… stays.

### 3.6 Refusals (`policy.ts` `checkProject`)

The alert needs a title and a reason, so a failed check also returns `name` and `reason`. Keep `message` for the other callers, as `Lokkit can't open “<name>”: <reason>`. The refusals themselves don't change.

| Case | `reason` |
|---|---|
| Not an absolute path | Lokkit needs its full path. |
| Missing or unreadable | It doesn't exist or can't be read. |
| Not a folder (such as a dropped file) | It isn't a folder. |
| `* ? [ ] { }` in the path | Its path contains *, ?, [, ], { or }. Rename or move the folder. |
| Inside a temp folder | It's in a temporary folder (`<root>`). Choose a folder somewhere else. |
| Contains a temp folder | It contains a temporary folder (`<root>`). Choose another folder. |

`policy.test.ts` (l.254, l.259) and `sessions.test.ts` (l.489) match "temporary folder" and "contains a temporary folder"; these strings still do. `checkWorktree` is untouched.

## 4. The window

### 4.1 `App.tsx`

- **Stop the flash at launch.** `project` starts as `null`, which draws this screen until `getProject()` answers. With reopening, that would flash on every launch. Start it as `undefined` and draw only the background until the project, and the recents if there's no project, are known.
- **Open on a chosen conversation.** `onProjectState` (l.948) selects the newest conversation once per project. If the open result named a conversation that still exists, select that one instead.
- Move `OpenProject` into its own file, `OpenProject.tsx`. It's no longer a few lines.

### 4.2 Recents

From `boards/OpenBoth.dc.html`. `lk-*` classes are the board's; use the app's own classes and tokens.

- **Card:** `.open-project`'s glass, `max-width` 480 → 800 px, `--space-6` padding, `--space-4` gaps. Title in `--type-heading`.
- **Left:** 280 px, pulled out by `--space-3` so its text lines up with the title. Rows match a conversation row: `--size-row` high, name in `--type-body-strong`, time below in 12/16 `--ink-muted`; the selected row is strong glass.
- **Right:** a hairline, then the name (`--type-title`), the path (one line, ellipsis, full path in `title`), "Recent conversations" and up to three rows, each with its name and time.
- **Badge:** "1 Build ready to review" or "2 Builds ready to review", in `--build` on `--build-tint`. None at zero.
- **Buttons:** primary "Open <name> ↩" at the bottom of the preview. Below a hairline, a plain "Open Project… ⌘O".
- **Times:** "Just now", "5 minutes ago", "2 hours ago" (today), "Yesterday", "Dec 18", and "Dec 18, 2025" for another year. Add this to `labels.ts`, with the clock and locale passed in for tests.

| Input | Does |
|---|---|
| Click a row | Selects it and shows its preview |
| Double-click a row, Return on a row, or Open | Opens the project on its newest conversation |
| Click a conversation | Opens the project on that conversation |
| ↑ ↓ Home End | Moves the selection. One Tab stop for the list, as in `ThreadList` |

Focus the selected row when the screen appears, so Return works straight away.

**Folder not found** (`images/folder-not-found-dark.png`)
- In the row, "Folder not found" in `--attention` replaces the time.
- In the preview: "Folder not found", then "It may have been moved, renamed or deleted. If you moved it, locate it to bring back its conversations, plans and notes."
- The primary button is "Locate Folder…", labelled "Locate the folder of <name>" for VoiceOver. No badge and no conversations. Return and double-click do nothing on this row.

**Refused** (`images/refused-900x600-light.png`)
- An alert above the footer, `role="alert"`: 1 px `--danger` border, `--radius-md`, title "Lokkit can't open “<name>”" in `--danger`, then the reason. It clears on the next attempt.

**No board, so follow this:** a project with no conversations shows "No conversations yet." in `--ink-muted` under the heading. While main is opening something, every button is disabled and the one pressed reads "Opening…" with `aria-busy`.

### 4.3 First run

From `boards/OpenFirst.dc.html`. No card: everything sits on the background, centred.

- **Folder:** 340 × 250 px, `aria-hidden`, plain elements and tokens, no image file. Back to front: back panel, tab, conversation card (neutral), Build card (`--build`), plan card (`--planner`), clear front pane. Copy positions from the board.
- **Title:** "Open a project", in `--type-display` with `--tracking-display`.
- **Line:** "Choose a folder, or drop one here.", 15/20, `--ink-muted`.
- **Button:** primary, 36 px high, "Open Project… ⌘O".
- **Motion:** pointing at the button, focusing it with the keyboard, or dragging a folder over the window lifts and fans the cards. `transform` only, `--duration-modal` (200 ms), `--ease-out`. With Reduce Motion, nothing moves.
- **Don't focus the button on load,** or the cards start lifted. Use `:focus-visible`.
- **Drop:** reuse `dropZone` from `Chat.tsx`. The board drops its lift whenever the pointer crosses a child element; `dropZone` already handles that. Exactly one folder opens. More than one shows "Drop one folder at a time." A file gets "It isn't a folder."
- **Refused, no board:** the same alert as Recents, below the button, at most 480 px wide.

### 4.4 Shared

- **Fix the ⌘O contrast.** `.hint` is `--ink-muted`, which is 1.66:1 (dark) and 2.47:1 (light) on the primary button; text needs 4.5:1. Inside `.button-primary`, use `--on-action`. Keep `--ink-muted` on the plain button.
- **No agent or access text** on this screen. The current line goes.
- **Reduce transparency:** card, rows, folder panes and buttons use `--surface-solid` or `--surface-solid-raised`, as elsewhere in `app.css`.
- Names, paths and titles are untrusted text (invariant 10): plain text only, through the existing `plain` helper.

## 5. Suggested tasks

1. **Store:** `last.json`, `recentProjects()`, tests.
2. **Opening:** `checkProject`'s name and reason, `openChecked`, the four channels, the preload, tests.
3. **Launch:** reopen the last project; the "not known yet" state in `App.tsx`; opening on a chosen conversation.
4. **Recents:** screen, times, keyboard, missing and refused states.
5. **First run:** folder, motion, drop.
6. **Locate Folder…**
7. **Docs and live checks** (Section 7).

Tasks 1 and 2 come first. Task 3 is useful without 4–6.

## 6. Tests

- **Store:** order, the cap of 6, the last project kept in the list, missing folders, each kind of unreadable file, `ready` counts, `last.json` missing, corrupt and rewritten.
- **Opening:** an unknown key, extra keys, a window that already has a project, a project open elsewhere, an empty dropped path.
- **Locate:** both cancels change nothing; a failed re-link opens nothing; a success opens with the old conversations.
- **Labels:** every time form, including midnight and the new year.
- **Render:** each state above, singular and plural badge, no "Claude" or "Codex" from Lokkit's own copy. A conversation with no title is still named after its agent.
- **Contrast** (`tokens.test.ts`): the hint on the primary button is at least 4.5:1 in both themes.

`npm test` and `npm run typecheck` pass before each commit.

## 7. Docs and live checks

- `docs/design/components/OpenProject.md`: a new dated section. The M10d line "derived, no board" no longer holds.
- `docs/design/README.md`: `--type-display` is reserved for "What are we working on?"; add First run. `--type-heading` is listed for the modal title; add the Recents title.
- `docs/engineering/architecture.md`: "Open a project" (step 1) and "Re-link" (step 9). `conventions.md`: the new channels. A new ADR for `last.json` and reopening at launch. The roadmap entry and the user `README.md` (l.32).
- Add these to `docs/checklists/live-sessions.md`. Run them with a separate `--user-data-dir` (`dev-workflow.md`), never on Peter's own data.

| ID | Step | Expected |
|---|---|---|
| OP1 | Start with an empty data folder | First run, no flash of anything else |
| OP2 | Open a project, start a conversation, quit, start again | It reopens on that conversation; no `claude` or `codex` process starts |
| OP3 | Open A and B, use A, click into B without typing, quit, start | B reopens |
| OP4 | Rename the last project's folder, then start | Recents, that project selected, "Folder not found" |
| OP5 | Locate it and confirm | It opens with its conversations, plans and notes |
| OP6 | Repeat OP4 and cancel each dialog in turn | Nothing changes |
| OP7 | Close every window, click the Dock icon | Recents |
| OP8 | In Recents, use only the keyboard: ↓, Return | The second project opens |
| OP9 | Click the third conversation in the preview | The project opens on that one |
| OP10 | On First run, drop a folder, a file, then two folders | Opens; "It isn't a folder."; "Drop one folder at a time." |
| OP11 | On First run, drag a folder slowly across the picture | The cards stay up, with no flicker |
| OP12 | Open a folder in `/private/tmp` from each screen | The alert, title and reason |
| OP13 | Both screens at 900×600 and 1440×900, light, dark, Reduce Motion, Reduce transparency | Match the boards; nothing clipped |
| OP14 | VoiceOver through both screens | Every row, state and button is read; the folder picture is skipped |

## 8. Known limits

- After locating a moved project, old Claude Code conversations may not resume. This is true of Re-link today (`traps.md`, l.420), and its confirmation says so.
- A project opened but never used in Lokkit doesn't appear in Recents, because it has no state folder. It still reopens at launch.
- An external drive that isn't connected shows as "Folder not found". Reconnecting it and reopening the screen fixes it.
- The boards' hover and drop motion was never tested by hand. Check it in OP10 and OP11.
- Project names and dates on the boards are samples.

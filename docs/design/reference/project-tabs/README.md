# Handoff: project tabs

Projects open as tabs in one Lokkit window, not as separate windows. Closing a tab hides the project and leaves its agents running.
Written against `main` at `85c8bba`. Peter approved the design on 2026-12-27.

> **The pictures are only mockups.** The project names, agents, models, times and counts in them are samples.
> The rules hold for **every** agent and model, including ones Lokkit doesn't have yet. Never write code for a named one.

**This is a spec, not a patch.** Nothing here was built or run in Lokkit. The window setup was tried in a small test app on Electron 45.6.2, on Linux. Section 4 says what that showed, and section 8 what only a Mac can show.

**In this folder**

- `images/`: the approved screens.
- `icons/`: the two icons Lokkit lacks, `plus` and `loader-circle`, with their licence.
- `boards/`: the canvas files, to read as source. They only run on the canvas. Sizes are in `boards/lokkit.css`, under the `tb-` classes; words and tab widths are in `boards/Main.dc.html`.
- Canvas: <https://claude.ai/artifact/KKsnxbQRxsijnLvWbwV1b9>, page "Project tabs" (private to Peter).

**Before you write code:** read `docs/engineering/invariants.md`, `docs/engineering/conventions.md`, ADR-0011, ADR-0019 and ADR-0036.
**If they disagree:** this file wins on what it describes. On everything else, the app and its design docs win over the pictures.

## 1. Decisions

**Peter's:**

- Lokkit draws its own tabs, in Clear Glass. Not macOS's window tabs, and not a list of projects in the sidebar.
- Closing a tab doesn't stop its agents. The project is hidden and keeps working.
- A closed tab comes back when its agent finishes or needs the user. Not on every reply.
- Opening the project again, or clicking the Dock icon, brings it back.
- File gets **Stop Agents and Close**.
- Closing the whole window hides it in the same way. Quitting (⌘Q) stops everything, as now.

**Claude's.** D1 to D6 were in the design Peter approved. D7 to D12 fill gaps the pictures don't show, and Peter hasn't seen them. Each is easy to change.

| # | Detail | Why |
|---|---|---|
| D1 | A returning tab goes to the end of the strip. It never takes the focus or switches the project | The user may be typing elsewhere |
| D2 | "Finished" clears when the user looks at the project. "Needs you" stays until it's answered | Looking isn't answering |
| D3 | A project that already needs the user when it's closed waits in the list, and doesn't come straight back | Otherwise that tab can't be closed |
| D4 | ⇧⌘W closes the tab, ⌥⇧⌘W stops and closes, ⌃Tab and ⌃⇧Tab move between tabs, ⌘1 to ⌘9 pick one. ⌘T, ⌘W and ⇧⌘[ ] stay with conversations | Conversation shortcuts are already learned |
| D5 | Close Window loses its shortcut | ⇧⌘W now closes a tab |
| D6 | Tabs shrink to 136 px. Those that don't fit are in the list | Names stay readable |
| D7 | With several agents in one project, "finishes" means the last one finishes. "Needs you" shows as soon as any one does | One mark per project |
| D8 | An agent that stops with an error counts as "Needs you", until the user looks at the project | "Finished" would be untrue |
| D9 | A project closed while something needs the user returns when something **new** needs them, or when its remaining agents finish | It stays findable without coming back at once |
| D10 | A closed project with nothing running or waiting isn't under "Closed, not finished". It's under Recent, and opens as it was left | There is nothing to stop |
| D11 | Stop Agents and Close, and Stop in the list, don't ask first | Same as closing a window today. Saved work is kept |
| D12 | Tabs aren't restored after quitting. Lokkit reopens the last project, as now | Not asked for |

## 2. What the user sees

| Picture | What it shows |
|---|---|
| `1-three-projects.png` | The strip: tabs, +, and the list button at the right |
| `2-open-another.png` | + adds an "Open a project" tab with today's open screen |
| `3-closed-while-working.png` | The note after closing a project that is still working |
| `4-the-list.png` | The list: Closed, not finished; Open; Recent |
| `5-comes-back.png`, `6-finished.png` | A tab back with "Needs you", and one marked "Finished" |
| `7-tab-menu.png`, `8-file-menu.png` | Right-click menu and File menu. macOS draws both |
| `9-many-projects.png` | More tabs than fit |
| `10` to `15` | Light, 900 × 600, and Reduce transparency |

**The strip** is 40 px high and replaces the title bar. macOS's own window buttons sit in it, and its empty part moves the window.

**A tab**

- 30 px high, 212 px wide at most and 136 px at least.
- Its mark is a folder, or a turning ring while an agent works. On the tab in view, and on hover, the close button takes the mark's place.
- The tab in view shows no state, since the project itself does.
- Other tabs show "Needs you" or "Finished". Under 190 px wide these become "!" and a check, with the words in the tooltip and the accessible name.
- "Needs you" wins over working, and working wins over "Finished".
- The tab in view is always in the strip, even when others are left out.

**The button at the right** says only what applies, for example "1 needs you", "2 more", "1 working in background". With nothing to say, it is just the arrow.

- "Needs you" there counts projects that are out of sight: closed ones, and tabs that don't fit.
- The list opens a project on click. Closed ones also have Stop.

**The note** shows after closing a project that is working or needs the user. It closes on Keep working, a click elsewhere, Escape, or when that tab comes back.

- Working: "**<project> is still working.** Its tab comes back when the agent finishes or needs you." Buttons: Stop agents, Keep working.
- Needs the user: "**<project> still needs you.** It waits in the list of projects until you answer." Buttons: Stop agents, Keep waiting.

**Closing the last tab** leaves one "Open a project" tab.
**Welcome and agents** (first launch) shows the strip with only the window buttons.

**Accessibility:** the tabs are a `tablist` with arrow keys. Each tab's name includes its state. Closing and coming back are announced once, politely. The ring and the return animation stop under Reduce motion.

## 3. The plan in short

One `BrowserWindow`. Its own page draws the strip. Each project is its own `WebContentsView` below it, running today's `index.html` and `App` with today's preload.

This keeps what ADR-0011 protects: every project still has its own sandboxed page and can only reach its own project. It also makes hiding simple, because a hidden view keeps its page, chats, drafts and scroll position.

Don't put several projects into one React page. `App.tsx` and every request assume one project per page.

## 4. What the test app showed

| Tried | Result | So |
|---|---|---|
| `BrowserWindow.fromWebContents` with a project view's page | Returns the shared window, for every view | `senderWindow` can't use it any more. **Every tab would pass as the same owner** |
| Hide a view, then show it | Same page, typed text still there | Hide, never reload |
| Send IPC to a hidden view, and to a view in a hidden window | Both arrive and are answered | A hidden page can still report its state |
| Timers in a hidden view | About one tick a second. `requestAnimationFrame` stops | Don't report state from a timer or a frame |
| Hide the view that has the focus | Nothing has the focus | Focus the next view yourself |
| Load a page in a new, hidden view | The view in use lost the focus | Focus the selected view again after a load |
| Change the strip, or show a view without focusing it | Focus stays where it was | A tab can come back quietly |
| Resize the window | Views keep their old size | Set the bounds on `resize` |
| `removeChildView`, or destroying the window | The view's page stays alive | Call `webContents.close()` yourself |
| A see-through view on top of a project | Works, shadow included | The list can float over the project |
| `preventDefault` in the window's `close`, then `hide()` | Window and pages live on | Closing the window can hide it |

## 5. Main process

**`main.ts`: one window, many tabs**

- Replace `WindowState` with one window state and a `Tab`: `{ id, view, project, state, open, order }`. `id` is a counter that is never reused. The server already treats `owner` as an opaque number, so it needs no change.
- `senderWindow(event)` becomes `senderTab(event)`: look the tab up by `event.sender.id`. Keep the main-frame and URL checks. This is the line that keeps projects apart (invariant 10), so test it first.
- `send(owner, …)` goes to that tab's page. `state:changed` and `notify` match tabs by project, closed ones included.
- Dialogs and native menus use the one window. If a hidden project asks for a native confirm, select that project first, so the user sees what they're confirming.
- `createWindow` splits in two: the window with its strip, and `createTab(project?)`. The `did-start-navigation` and `render-process-gone` handlers move to each view.
- Window options: add `titleBarStyle: "hidden"` and `trafficLightPosition`, about `{ x: 16, y: 16 }`. Keep 1200 × 800 and the 900 × 600 minimum.
- Layout: the selected view fills everything under the first 40 px. Set it on `resize`, on select, and when full screen starts or ends.

**Opening (`opening.ts`)**

- `focus` now selects a tab, and puts it back in the strip if it was closed. `create` makes a new tab. "One window per project" becomes "one tab per project". `#openChecked` keeps its shape.
- The open screen's requests still need a tab with no project, and the "Open a project" tab is one. Keep that rule.
- ⌘O and + from a project go to that tab, making it if there is none. ⌘O also opens the folder picker, as now.
- The list and File → Open Recent need recent projects while a project is open. Main asks the server (`recent:list`, `recent:path`) itself. Don't loosen `project:recent` for project pages.

**Closing, stopping and quitting**

| Action | What happens |
|---|---|
| Close a tab | Hide the view, mark it closed, focus the next tab. No `owner:closed` |
| Stop Agents and Close, or Stop | `owner:closed` with `final: true`, `notifier.forget`, then `webContents.close()` and drop the tab |
| Close an "Open a project" tab | Destroy it. It has nothing to keep |
| Close the window | Unless quitting: `preventDefault`, then hide. In full screen, leave full screen first and hide on `leave-full-screen`, or macOS can leave an empty black screen (not tried here) |
| Dock icon (`activate`), a second start, a notification's click | Show the hidden window. A notification also selects its project |
| Quit | As now |

`activate` can't test `getAllWindows().length === 0` any more, because the hidden window counts. `second-instance` and `showProject` need `show()` too.

**The tab's state**

- The project page works it out, since it already has every session and Build. It sends one of `needs`, `working`, `error` or an empty string, on a new channel, whenever that changes.
  - `needs`: any count in `needs` (`App.tsx:1259`) is above zero, or a session is `waiting`. The second part matters: `needs` leaves out a plain conversation's own question.
  - `error`: a working session ended by itself (status `error`, or `exited` with a failing exit code), or a Build turned to `paused` without the user stopping it.
  - `working`: a session is starting, working or switching, or a Build is running.
- It also sends how many things need the user, for D9, and whether Welcome and agents is showing.
- Main checks the message (known words, whole numbers) and works out the rest: "Finished" is a change from `working` to empty while the project isn't in view.
- Main decides when a closed tab returns: on "Finished", on `error`, or when the needs count goes up.

An agent that ends its reply with a question in plain text reads as "Finished". Lokkit can't tell the difference, and shouldn't guess from the text.

**Things that follow the selected tab**

- `opening.remember` and the "returned" command (M9c) run when the window gets the focus. They must also run when the user switches tabs.
- `toFocused` sends to the selected tab. With the window hidden, show it first.
- The window's title is the selected project's.

**Notifications** stay as ADR-0019 has them. A project out of view in a focused window is now covered by its tab's mark.

**Menus:** File as in `8-file-menu.png`, without the "New" labels, which only mark what changed. Open Recent is a submenu, rebuilt when the list of projects changes. Put the tab shortcuts in the Window menu.

## 6. Renderer

- **A second page for the strip:** `strip.html` with its own small entry, and a second `input` in `electron.vite.config.ts`. Same CSP, tokens and `Icon`.
- **Its own preload,** with only: the tabs, select, close, stop, add, open a recent project by its key, show the tab menu. It gets no project channel, and project pages don't get these. Main checks the sender both ways.
- **`isAllowedNavigation`** allows one page. Give each view the one URL it may load, and don't widen it to "either page" for all of them.
- **The list and the note** can't be drawn by the strip: project views cover everything under it. Use a third, see-through view on top, filling the area under the strip. It exists only while one of them is open. A click outside or Escape closes it and gives the focus back.
- **No blur** behind the list. It uses the solid float surface the app already has, and a blur can't reach another view.
- **The background** is on `body` (`app.css:17`). Two pages would each draw it and leave a seam under the strip. Draw it once in the strip's page, which fills the whole window, and make the project pages' `body` and views see-through.
- **Tab widths:** the CSP refuses `style` attributes in HTML. Use flex with a minimum and maximum width.
- **Drag region:** `app-region: drag` on the strip, `no-drag` on every button. In full screen the window buttons go away, so drop the space kept for them.
- **Less height:** pages lose the title bar's share at 900 × 600. The open screen and first-message screen must scroll when they don't fit.
- **`UsagePanel`** stops reading while its page is hidden. That's right for hidden projects. Check that it reads again when shown.

## 7. Order of work, tests and docs

Each step leaves a working app, so each can be its own commit or Build.

1. **Tabs under the hood.** One window, one view per project, `senderTab`, owner per tab, and the strip with select, + and close. In this step, closing still stops the agents.
2. **Closing hides.** Tab states, coming back, Stop Agents and Close, hiding the window, Dock and notifications.
3. **The rest.** The list, the note, many tabs, Open Recent and the shortcuts.

**Tests to add**

- A project page's request reaches only its own project, with two tabs open. The strip can't call a project request, and a project page can't call the strip's.
- Closing a tab sends no `owner:closed`. Stopping sends one, with `final: true`.
- State rules as plain functions: the order of states, "Finished", D3, D7, D8 and D9.
- `openChecked`: a project already open, closed or new.
- `opening.test.ts:291-299` checks exact lines of `main.ts` and will fail. Update it to the new rules, don't delete it.

**Docs to update**

- A new ADR for tabs. It amends ADR-0011 (one window per project; a session ends when its window closes) and ADR-0036 (one window per project).
- `architecture.md`: every "window" that now means a tab, and the notification flow.
- `traps.md`: the rows on ⇧⌘W and on Open Project… with no window. Add the `fromWebContents` trap from section 4.
- `docs/design/components/`: a new `ProjectTabs.md`, and the changes to `OpenProject.md`.
- `docs/checklists/live-sessions.md`: the checks below.

Invariants 1, 7 and 10 stay as they are. If a step seems to need one changed, stop and ask Peter.

## 8. Check on a Mac

1. Two projects with an agent working in each: every reply lands in its own project.
2. Close one while it works. The agent goes on, and the tab returns once, without taking the focus while you type in the other.
3. Close one that needs you. It stays closed, and is in the list.
4. Close the window while an agent works, then click the Dock icon. Everything is as you left it. Do it again from full screen.
5. Stop Agents and Close, then ⌘Q: Activity Monitor shows no agent left.
6. The window buttons line up with the tabs. The empty strip drags the window, and buttons don't.
7. VoiceOver reads each tab's name and state. ⌃Tab, ⌘1 and ⇧⌘W work with the cursor in the message box.
8. Light, dark, Reduce transparency, Reduce motion and 900 × 600, with no seam under the strip.
9. Leave a closed project working for over ten minutes. Its tab still comes back.

## 9. Limits to know about

- **One window.** A project can't be dragged out, or shown beside another. Peter hasn't said whether that's needed.
- **No macOS notification for an ordinary conversation.** Only planners and Builds send one (ADR-0019). With the window closed, a finished conversation shows only when Lokkit is opened again. Changing that needs its own decision.
- **Hidden projects use memory** until they're stopped or Lokkit quits.
- **Hidden agents use plan limits** out of sight, with the same access as before. That's why the strip says how many are working.

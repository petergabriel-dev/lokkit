---
id: ADR-0036
title: Lokkit reopens the project last looked at, and its page opens a saved project only by key
status: Active
date: 2026-12-24
readWhen: touching opening.ts, last.json, recentProjects or savedPath in store.ts, the project:* channels, the recent:* or last:* requests, what the first window opens on, the First run or Recents screens, Locate Folder… or the Re-link confirmation
---

# ADR-0036: Lokkit reopens the project last looked at, and its page opens a saved project only by key

## Decision

- **The last project is saved in its own file**, `<userData>/projects/last.json`: `{ "version": 1, "path": "<real path>" }`.
  - **Written** when a window gets a project and when a project's window gains focus, unless Lokkit is quitting. A temp file, then a rename, mode 0600; the same path again writes nothing. Nothing waits for the write, and a failure is only logged.
  - **Read** once, before the first window. A missing, damaged or unknown-version file counts as none saved, and then the project with the newest conversation time is the last one.
- **Only that one project reopens**, in the first window, if its folder still passes `checkProject`. Otherwise the open screen shows, with that project selected. A window made later with none open, from the Dock icon or a second start, begins on the open screen.
- **Reopening starts no agent** ([invariant 1](../invariants.md)). The window selects the project's newest conversation, from Lokkit's own log, as opening a project always has.
- **The page names a saved project by its key, never by a path.**
  - `project:recent` gives the page each project's key, name and path as text to show. `project:open-recent` and `project:locate` take exactly `{ key }`; the server finds the path.
  - A dropped folder's path is read by the preload, with `webUtils.getPathForFile`, and goes straight to the Electron process (`project:open-dropped`).
  - All of them check the sender, take exact keys and are refused in a window that already has a project ([invariant 10](../invariants.md)). They are answered by the Electron process and stay out of `WINDOW_METHODS`.
  - Every way in ends in one `#openChecked`, which runs `checkProject` and keeps one window per project.
- **Locate Folder… shares Re-link's confirmation.** For a saved project whose folder is gone, the user picks the folder, `checkProject` runs, the native confirmation shows, the saved state moves, and only then does the project open. File → Re-link Moved Project… uses the same confirm-and-apply (`Opening.relink`). The confirmation now also says how many unmerged Builds can't go on after the move.

**Amended by ADR-0040 for project tabs (2026-12-27; [ADR-0040](ADR-0040-project-tabs-in-one-window.md)):** "window" above now means a project's tab in Lokkit's one window. `#openChecked` keeps one tab per project; the last project reopens in the first tab; a tab made later with no project begins on the open screen, and File → Open Recent opens a saved project by key, in a new tab, or selects its tab if it is open (`Opening.saved`, `Opening.openSaved`). Tabs aren't restored after quitting (D12).

## Why

- The user wanted a restart to land back in the last project's latest conversation with no clicks (the plan and its handoff, approved 2026-12-23).
- **Conversation times alone pick the wrong project.** A thread's `lastActiveAt` moves with its sessions, planners and Builds included, not with what the user looks at. Reading project B without writing in it would reopen A, and so would a Build still working in A. The times are only the fallback, so the first start after this update also reopens something.
- **One window, not all of them:** it is the smallest thing that does what the user asked (the handoff's D2).
- **A key, not a path:** agent text is drawn in that page. A page that could name any path could ask Lokkit to open any folder. A key reaches only projects already saved, and `checkProject` still runs on what it stands for.
- **State moves before the project opens**, so the window's first state already has the old conversations.
- Alternatives considered:
  - The newest `lastActiveAt` with no file (the wrong project, above).
  - Sending the clicked conversation with `project:open-recent` (the page can keep it and select it itself, so the channel stays `{ key }`).

## Affects

Docs:

- `docs/design/components/OpenProject.md` ("First run and Recents"), `docs/design/reference/open-project/`
- `docs/engineering/architecture.md` ("Open a project", the store, "Re-link"), `conventions.md` (layout, IPC, tests), `traps.md` ("A moved project's unmerged Builds can't go on", "Renaming a project's folder only in letter case opens it empty")
- `docs/roadmap.md` ("Open a project"), `docs/checklists/live-sessions.md` (§29, OP1–OP15)

Code:

- `src/app/main/opening.ts`: `Opening` (`last`, `remember`, `pick`, `recent`, `openRecent`, `openDropped`, `locate`, `orphans`, `relink`, `#openChecked`), `RecentProjects`, `OpeningCalls`.
- `src/app/main/store.ts`: `setLastProject`, `lastProject`, `recentProjects`, `savedPath`, `orphans` (`Orphan.builds`), the private `#last`, `#saved`, `#savedProject` and `#writeRoot`. `relink` is unchanged.
- `src/app/main/api.ts`: `last:get`, `last:set`, `recent:list`, `recent:path`.
- `src/app/main/main.ts`: `bindProject`, the `browser-window-focus` handler, the first `createWindow`, and the `project:recent`, `project:open-recent`, `project:open-dropped` and `project:locate` handlers.
- `src/app/main/policy.ts`: `checkProject`'s `ProjectRefusal`, `parseProjectKey`, `parseDroppedPath`, `relinkConfirmation`.
- `src/app/preload/preload.ts`: `recentProjects`, `openRecent`, `openDropped`, `locateProject`.
- `src/app/renderer/OpenProject.tsx`, and `App.tsx` (`openProject`, `openOn`, `project` starting `undefined`).

Evidence:

- `opening.test.ts`: every way in, both cancels, each refusal, the launch cases, and Locate against a real store.
- `store.test.ts` ("open screen: …"), `api.test.ts` (`recent:*`, `last:*`), `policy.test.ts` (the parsers, the sender check, the confirmation with 0, 1 and 2 Builds).
- Measured in the Build: 0.3 ms for the launch's request with `last.json` and 10 ms without, and 14–20 ms for the list, with 50 projects.
- Not yet seen in the app: §29 of the live-session checklist hasn't been run.

## Consequences

- Good: a restart returns to the project the user was in, even if they only read it.
- Good: a forged page message can open only a project already saved, or none.
- Good: a moved project is found again from the window that shows it missing, with no need to open it empty first.
- Bad/risk: a second project's window isn't reopened. It's one click away in Recents.
- Bad/risk: a project opened but never used has no saved state, so it isn't in Recents, though it still reopens at launch.
- Bad/risk: a last project on a dead network share can hold up the launch while `checkProject` waits.
- Bad/risk: unmerged Builds don't survive a move, and a rename only in letter case opens the project empty ([traps](../traps.md)).

## Read when

- touching how a window gets its project, what reopens at launch, `last.json`, the recents list, the `project:*` channels, Locate Folder… or Re-link

## Supersedes

- None. Extends [ADR-0015](ADR-0015-threads-notes-resume-and-relink.md) (a moved project can also be re-linked before it opens) and [ADR-0014](ADR-0014-state-in-app-data-reached-over-unix-socket.md) (`last.json` beside the projects' folders).

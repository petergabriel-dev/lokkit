---
id: ADR-0040
title: Lokkit shows projects as tabs it draws in one window, each a sandboxed view, and closing a tab or the window hides it
status: Active
date: 2026-12-27
readWhen: touching tabs.ts, the strip or overlay pages, strip.ts (the preload), the tab:state, tabs:* or overlay:* channels, how a sender is checked, what closing a tab or the window does, the Window or File menus' tab items, or how a notification's click finds its project
---

# ADR-0040: Lokkit shows projects as tabs it draws in one window, each a sandboxed view, and closing a tab or the window hides it

## Decision

- **One window, with tabs Lokkit draws.** The window's own page is the strip (`strip.html`, with the `strip.cjs` preload). Each project is a tab: a `WebContentsView` running the app's own `index.html` with `preload.cjs`, sandboxed and context-isolated, with the same navigation, permission and CSP rules as before. Only the selected view is shown; the others keep their pages. So ADR-0011's isolation holds: every project still has its own page, which reaches only its own project. Not native macOS tabs, and never several projects in one React page.
- **A request's owner is its tab, found by sender id.** `senderTab` looks the tab up by `event.sender.id` (`Tabs.bySender`) and checks its main frame and URL (`urlOf`). `BrowserWindow.fromWebContents` would return the shared window for every view, so `main.ts` never calls it, and a test fails if it does. The strip's `tabs:*` requests are answered only from the strip's page (`fromStrip`), and the overlay's `overlay:*` only from the overlay's (`fromOverlay`), each with an exact-key parser.
- **Tab ids come from a counter and are never reused.** A tab's id is its owner for the server, so a late event for a closed tab can't reach a new one.
- **Closing hides; Stop ends.**
  - Close Tab (⇧⌘W, or the tab's ×) hides the project and keeps its page and agents. No `owner:closed` is sent.
  - Stop Agents and Close (⌥⇧⌘W), and Stop in the list, end the tab's sessions for good and close its page (`Tabs.stop`). Neither asks first (D11).
  - Closing the window hides it with every tab, leaving full screen first. The Dock icon, a second start, a confirm and a menu command show it again. ⌘Q ends every agent, as before.
- **The page reports its tab state; main applies the rules.** Each project page sends `tab:state` from a React effect when its state changes, never from a timer or a frame, which a hidden page slows or stops (`tabReport` in `work.ts`). Main checks it (`parseTabReport`) and `Tabs.apply` follows handoff §1's rules:
  - D1: a returning tab goes to the end of the strip, never selected or focused.
  - D2: Finished clears when the user looks; Needs you stays until answered.
  - D3: a project that already needs the user when closed waits in the list.
  - D4, D5: ⇧⌘W closes a tab and ⌥⇧⌘W stops and closes it; ⌃Tab, ⌃⇧Tab and ⌘1–⌘9 move between tabs; ⌘T, ⌘W and ⇧⌘[ ] stay with conversations. Close Window loses its shortcut.
  - D6: tabs shrink to 136 px; those that don't fit are in the list.
  - D7: with several agents, finishing means the last one; Needs you shows as soon as any one needs it.
  - D8: an agent that stops with an error is Needs you until the user looks.
  - D9: a project closed while it needs the user comes back when something new needs them, or its agents finish.
  - D10: a closed project with nothing running or waiting is under Recent.
  - D11: Stop doesn't ask first.
  - D12: tabs aren't restored after quitting; Lokkit reopens the last project, as ADR-0036 decided.
- **The list and the note are an overlay view.** A see-through `WebContentsView` on `strip.html#overlay`, with the strip's preload, added on top of the project while open and closed with `removeChildView` and `webContents.close()`. It holds the Projects list (closed and not finished, open, recent) or the note after closing a tab that is working or needs the user.
- **ADR-0019's focus rule is unchanged:** notifications still show only while no Lokkit window is focused. A notification's click now selects the project's tab and shows the window (`showProject`).

## Why

- The owner approved one window with a tab per project, where closing hides rather than ends work, in the project tabs design (handoff section 1, D1–D6); plan `p-6c4fb11c2aad` built it.
- A view per project keeps ADR-0011's page-per-project boundary, and a hidden view keeps its chats, drafts and scroll, so hiding needs no reload or saved UI state.
- The test app showed what had to change (handoff section 4): `fromWebContents` gives one window for every view; a hidden page's timers slow to about once a second and its frames stop; hiding or loading a view leaves nothing focused; views keep their size on resize; and `removeChildView` leaves the page alive ([traps](../traps.md)).
- Alternative ruled out (handoff section 3): several projects in one React page. Every request and `App.tsx` assume one project per page, and one page could then reach every project.

## Affects

Docs:

- `docs/design/components/ProjectTabs.md`, `docs/design/reference/project-tabs/`
- `docs/engineering/architecture.md` ("Project tabs", the server process, sessions, the trust boundary), `conventions.md` (layout, IPC, tests), `traps.md` (the five view traps, ⇧⌘W, menu items), `dev-workflow.md` (the strip and overlay matrices)
- `README.md`, `docs/roadmap.md` ("Project tabs"), `docs/checklists/live-sessions.md` (§34, TB1–TB14)

Code:

- `src/app/main/tabs.ts`: `Tabs` (`add`, `select`, `bySender`, `apply`, `close`, `closeOthers`, `stop`, `takeBack`, `list`, `setShown`), `TabCalls`, `fromRecent`, `QUIET`, `ANNOUNCE`.
- `src/app/main/main.ts`: `createWindow`, `addTab`, `senderTab`, `fromStrip`, `fromOverlay`, `urlOf`, `stripOnly`, `overlayOnly`, `tabsView`, `sendStrip`, `selectTab`, `layout`, `focusSelected`, `closeTab`, `dropTab`, `closeOthers`, `afterClosing`, `showOverlay`, `closeOverlay`, `toggleList`, `showNote`, `showProject`, `openFromEmpty`, `setAppMenu`, and the `tab:state` handler.
- `src/app/main/policy.ts`: `parseTabReport`, `parseTabId`, `parseNoteAction`, `MAX_TAB_COUNT`.
- `src/app/main/opening.ts`: `saved`, `openSaved`.
- `src/app/preload/strip.ts`; `src/app/preload/preload.ts` (`reportTab`).
- `src/app/renderer/strip.html`, `stripPage.tsx`, `Strip.tsx`, `stripFit.ts`, `Overlay.tsx`, `strip.css`; `work.ts` (`tabReport`), `App.tsx` (the report effect), `UsagePanel.tsx` (`whenShown`).

Evidence:

- `tabs.test.ts`, `work.test.ts`, `policy.test.ts`, `opening.test.ts`, `notify.test.ts`, `Strip.test.ts`, `stripFit.test.ts`, `Overlay.test.ts`, `App.test.ts`, `UsagePanel.test.ts`. In the Build, `npm test` failed only where the sandbox blocks `ps`.
- Not yet seen in the app or a browser: neither started in the Build. `test/ui/composer/strip.js`, `overlay.js` and `shots-tabs.js`, and §34 of the live-session checklist, haven't been run.

## Consequences

- Good: closing a tab or the window no longer ends a project's work, and a finished or stuck project comes back where the user can see it, without taking the focus.
- Good: one sender rule, by id, covers project pages, the strip and the overlay.
- Bad/risk: hidden projects keep their pages and agents running, so memory grows with open projects until Stop or Quit.
- Bad/risk: a timer-based report or a sender check by window would silently break; tests pin both.
- Bad/risk: D7–D12 fill gaps the approved pictures don't show, and the owner hasn't seen them yet. Each is a small change in `tabs.ts`.

## Read when

- touching the tabs, the strip, the overlay, a sender check, what closing does, or the tab menus

## Supersedes

- None. Amends [ADR-0011](ADR-0011-app-shell-and-ui-stack.md) (one window per project, and a session ending when its window closes) and [ADR-0036](ADR-0036-lokkit-reopens-the-last-project-and-the-page-opens-one-by-key.md) (one window per project, and windows made later).

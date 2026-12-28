---
id: ADR-0043
title: Settings is one page, and each request names its project by key
status: Active
date: 2026-12-28
readWhen: touching Settings.tsx or SettingsConnections.tsx, the settings:* requests, the gear, ⌘, or how a command opens or closes Settings, leaving(), a per-project setting, settings.json, the theme, Keep the Mac awake, a link that leaves Lokkit, or what the / list's Defaults…, Build Setup Command…, Connections… and Save as Snippet… open
---

# ADR-0043: Settings is one page, and each request names its project by key

## Decision

- **One page.** [Settings](../../design/components/Settings.md) (`Settings.tsx`) replaces four dialogs: the setup command, the MCP servers, the defaults and the snippets. The gear in the strip, Lokkit → Settings… (⌘,), and the `/` list open it. File keeps Save as Snippet…, Set Up Engineering Docs… and Re-link Moved Project….
- **It lies over the project's own page,** in the same WebContentsView. The app under it stays mounted and hidden, so drafts, transcripts, scroll and running work are kept. No new window, view or preload.
- **Main sends commands, the page decides.** The gear and ⌘, send `{ type: "settings" }`, which opens or closes; one that names a `section` only opens. A click on a tab sends `close-settings`. ⌘W does nothing. Every other menu command first leaves Settings, then runs, because a dialog opened inside a hidden element freezes the page ([traps](../traps.md)).
- **A project under Settings is out of view:** its page reports `settings: true` (`TabReport`), so its tab says Needs you or Finished as an unselected one does, no tab is drawn selected, and closing Settings counts as looking.
- **Each request names a project by its key,** never by its path, and never means "this window's project". The page may change another project's settings.
  - `project:recent` gives the page the saved projects, and `selected`, the tab's own key.
  - `settings:project`, `settings:defaults`, `settings:setup-command`, `settings:connections` and `settings:connection` each carry `{ key, … }` with exact keys. `api.ts`' `settings()` finds the folder with `store.savedPath`, or takes the tab's own project when nothing is saved for it yet. Any other key is refused and writes nothing.
  - The rules of each setting didn't change: `Store` checks every value, and the setup command and a server's switch still ask in Lokkit's native dialog, read again after it, and save nothing if something changed. No tool reaches them ([invariant 1](../invariants.md)).
- **A choice saves at once; text has a Save button.** One row saves at a time, on top of the values saved by then, so two tabs can't undo each other. The away time saves on Return or when its field is left.
- **Nothing typed is lost without asking.** The open snippet holds `settingsHold`, and every way out goes through `leaving()`: the ×, Escape, the gear, a tab, another section and another command.
- **A sign-in made in Settings never sends the draft** a refused Send kept (`withoutSending`; [invariant 1](../invariants.md)).
- **Where each setting is kept:**
  - per project, in its `state.json`: the defaults, the away time, the setup command and the MCP allowlist, as before;
  - for the user, on this Mac: snippets, as Markdown files ([ADR-0035](ADR-0035-native-agent-commands-and-personal-snippets.md)), and the agents' sign-ins, which are the agents' own ([ADR-0002](ADR-0002-users-sign-in-to-their-own-agents.md));
  - in the page's `localStorage`: only the section used last, checked when read. Nothing that decides behaviour goes there.
  - for every project: `settings.json`, below.
- **`settings.json` holds the whole app's settings,** beside `models.json` in the store's root: `{ version: 1, appearance, keepAwake, quiet }`, where `quiet` lists the notification switches turned off ([ADR-0019](ADR-0019-notifications-from-lokkits-own-build-state.md)).
  - Only the server writes it (`Store.setAppSetting`), one named value per request (`settings:set { name, value }`, checked by `parseAppSetting`). No tool reaches it.
  - It fails closed. A missing file gives the start values (`START_SETTINGS`). A damaged file, another version, or a name or value Lokkit doesn't know gives them too, with an error line on the page. Reading never writes; the user's next change replaces the file.
  - After a save the server sends `settings:changed` to main, which applies it and sends it to every tab. A failed save sends nothing, so nothing on screen changes.
  - A later field is optional, with a start value and a case in `isAppSetting`.
- **Appearance** sets `nativeTheme.themeSource`. `init`'s answer carries the settings, so main sets it before the first window. The CSS didn't change: it reads `prefers-color-scheme`.
- **Keep the Mac awake** (off at first) holds one `prevent-app-suspension` blocker while an agent works in any tab, open or closed (`KeepAwake` and `Tabs.working` in `tabs.ts`). Main decides again after each change to a tab or a setting, and lets go at quit.
- **Two links leave Lokkit,** by name: `settings:link { name }` opens claude.ai's connectors page or the Mac's Notifications settings, from the fixed list `OUTSIDE_LINKS` in `policy.ts`. It is the only `shell.openExternal`, and no page sends an address.

## Why

- Four dialogs under one menu were hard to find, showed one project at a time, and left no room for notifications, connectors or appearance. Peter approved one page, as drawn, on 2026-12-28 ([the handoff](../../design/reference/settings/README.md)).
- A key says which project a change is for when the page can show any of them, and gives a page nothing it could turn into a path. It is the rule Recents already follow ([ADR-0036](ADR-0036-lokkit-reopens-the-last-project-and-the-page-opens-one-by-key.md)).
- Rejected: a settings window or a view of its own, which would need its own preload and its own copy of the sign-in state, and couldn't take a draft's text for a snippet.
- Rejected: a request with no key for "this project". A page left open while its tab changed project would save to the wrong one.

## Affects

Docs:

- `docs/engineering/architecture.md` (Settings), `conventions.md` (a per-project setting), `docs/design/components/Settings.md`, `ProjectTabs.md` (the gear)

Code:

- `src/app/renderer/Settings.tsx`, `SettingsConnections.tsx`, `Agents.tsx` (`AgentList`, shared with Welcome), `App.tsx` (`openSettings`, `leaving`, `withoutSending`, `onCommand`), `attach.ts`, `Strip.tsx`, `app.css`, `tokens.css`
- `src/app/main/api.ts` (`settings()`), `actions.ts` (`setConnection`), `policy.ts` (`SETTINGS_SECTIONS`, `MenuCommand`, the parsers), `store.ts` (`savedPath`, `recentProjects`, `appSettings`, `setAppSetting`), `tabs.ts` (`TabReport.settings`, `KeepAwake`), `main.ts`, `src/app/preload/`
- Removed: `SetupCommandDialog.tsx`, `McpServersDialog.tsx`, `DefaultsDialog.tsx`, `SnippetsDialog.tsx`, their CSS and specs, and `setupCommand` in the project state a page gets

Evidence:

- `api.test.ts`: "settings: each request names one saved project by its key: another project, no project open, or the tab's own before anything is saved; an unknown key or an extra field is refused and writes nothing".
- `actions.test.ts`: "settings: a server's switch changes that server only, asks, and is refused past 16; a change during the reads is never undone".
- `tabs.test.ts`: "settings: a project under Settings is out of view: its tab says what needs the user, and closing Settings is looking at it".
- `App.test.ts`: "Settings: opens over the mounted project or open screen at the last section, closes with the focus back, and never in a hidden dialog".
- `store.test.ts`: "settings.json: a missing file gives the start values; a damaged one, another version or an unknown value gives them with an error, and only a change writes".
- `api.test.ts`: "settings.json: settings:set saves one setting, then tells main once, for every tab; a failed write answers an error and tells no one".
- `tabs.test.ts`: "Keep the Mac awake: one blocker at most, held only while the switch is on and an agent works in any tab, open or closed".
- `policy.test.ts`: "settings.json: settings:set takes exactly { name, value } with a value that setting can have; a change goes to every tab, whatever its project" and "General: the theme is set from init's answer before the first window, and one blocker is updated on every change and let go at quit". The links are in "invariants 1 and 10: main.ts checks each sender, …".
- Not checked yet: the theme at launch and the macOS link in the real app (checklist §37).
- `test/ui/composer/settings.js` and `settings-snippets.js`: opening, closing, the focus, each section, and the question before typed text is lost, in Chromium on fixtures.

## Consequences

- Good: every setting has one place, and any saved project's settings can be changed without opening it.
- Good: a new option is a row in a section, not a dialog and a menu item.
- Bad/risk: a page can name any saved project, so a page taken over by an attacker could change another project's defaults, which grant nothing. The setup command and a server's switch still need the native dialog, which names what will run.
- Bad/risk: a `settings.json` from a newer Lokkit reads as unknown, and the next change replaces it. The page says so first.
- Bad/risk: Apple doesn't document the Notifications settings address, so a macOS update could break that link.
- Bad/risk: the page covers the conversation. What needs the user shows only on the tab until Settings closes.

## Read when

- touching the Settings page, the `settings:*` requests, a per-project or whole-app setting, a link out of Lokkit, the gear or ⌘,, or how Settings opens and closes

## Supersedes

- None. Replaces the dialogs that [ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md), [ADR-0004](ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0028](ADR-0028-home-is-a-coordinator-conversation.md), [ADR-0030](ADR-0030-home-regathers-open-work-and-lokkit-asks-home-whats-next-on-return.md) and [ADR-0035](ADR-0035-native-agent-commands-and-personal-snippets.md) named; their rules stand.

# Settings

One page for every setting, opened by the gear in the strip, by Lokkit → Settings… (⌘,) and by the `/` list. It replaces four dialogs: McpServersDialog, SetupCommandDialog, DefaultsDialog and SnippetsDialog. Frozen in the Settings plan (`p-e5c8ea570120`), task 2 (2026-12-28), from the approved handoff in [`reference/settings/`](../reference/settings/README.md) (Clear Glass, matched as drawn; approved 2026-12-28): `images/01`–`10`, `15`–`23`, `25`–`29`, `32`–`42`, `46`, `47`, `49`–`51`, `53`, `54` and `boards/Settings.dc.html`.

- **Read with:** the handoff's sections 2, 3, 5, 7 and 9. The chat's cards and lines are in [ApprovalCards](ApprovalCards.md), the gear in [ProjectTabs](ProjectTabs.md#the-gear-2026-12-28).
- **Samples:** the pictures' projects, connectors, servers, agents, versions, commands and addresses are samples. No code names one.
- **Steps:** the page ships in seven steps. "(step N)" says when a part arrives; a part without one is there from step 1.
- **"Not drawn"** marks a state no picture shows. Its words are frozen here.

## The page

- **File path:** `src/app/renderer/Settings.tsx` (the page, its section list, header, `Segmented`, and the General, Notifications, Agents, Defaults, Builds and Snippets sections), `src/app/renderer/SettingsConnections.tsx` (Connections), rules in `src/app/renderer/app.css`.
- **Base component:** new page, from the existing glass panes, conversation-row and picker-select styles; reuses `AgentRow`, `IconButton`, `Icon` and Button.
- **Design delta (redesign):** four separate dialogs → one page that fills the window under the strip. Two glass panes with a `--space-2` gutter and margin, as the project's columns: the section list on the left, one section on the right.
- **Props/types:** `{ section; projectKey; projects; onSection(section); onProject(key); onClose() }` and each section's own.

### Section list

- A `nav` named "Settings", `--size-sidebar` wide, padded `--space-3` by `--space-2`, headed "Settings" in `--type-title`.
- **Its rows, in order:** General (step 2), Notifications (step 2), Agents, Connections, Defaults, Builds, Snippets.
- **A row:** a button at least `--size-button-large` (36 px) high, `--radius-md`, padded `--space-1` by `--space-3`, `--type-body-strong`; rows are `--space-half` apart. Hover `--float-hover` in light and `--glass-fill` in dark. The current one has `aria-current="page"` and fills `--float-selected` in light, `--glass-fill-strong` in dark (the same value). Focus-visible: the 2 px `--focus` ring inset 2 px.
- **With no saved project** (D14), Connections, Defaults and Builds aren't listed.

### Header and column

- **The header** doesn't scroll: the section's name as the page's `h1` in `--type-title`; at the right the Project select or "For all projects", then × (an `IconButton` named "Close settings"). A `--glass-stroke` hairline under it. Padded `--space-3`, and `--space-6` at the left.
- **Project** is a visible label in `--type-caption` with a native select, at least `--size-select-min` (148 px) wide. It shows for Connections, Defaults and Builds. The other sections show "For all projects" in `--type-caption`, `--ink-muted`.
- **The column** scrolls on its own, padded `--space-6` (`--space-8` at the bottom), and holds the section centred, at most `--size-transcript` (720 px) wide, its parts `--space-8` apart.
- **A part:** its head is an `h2` in `--type-title` with one line of `--ink-muted` text under it, at most `--size-setting-copy` (60ch) wide, and at most one button at the right. Then its list or fields, `--space-3` apart.
- **A list:** an inset pane (`--glass-stroke` hairline, `--radius-lg`, no shadow). Rows are at least `--size-setting-row` (52 px) high, split by hairlines, padded `--space-2` with `--space-4` at the left. A row's name is `--type-body-strong`; the lines under it are `--type-detail`, `--ink-muted`. Controls sit at the right and line up.
- **An empty list** is an inset pane padded `--space-4`, with one sentence and at most one button.

### Segmented

One choice of a few, that acts at once.

- **Props/types:** `{ name; options: { value; label }[]; value; on(value): boolean; disabled?; onPick(value) }`.
- **Look:** a 1 px `--glass-stroke` box, `--radius-md`, padded `--space-half`. A segment is at least `--size-control` high, padded `0 --space-segment` (10 px), `--radius-segment` (7 px), `--type-caption`, `--ink-muted`; hover `--ink`.
- **Variants:** the chosen segment **fills** (`--action` with `--on-action`) when it means "on": This project, All projects, On. It is **quiet** (`--float-selected` in light, `--glass-fill-strong` in dark, with `--ink`) for Off, and always for Appearance, for "Kind of server" and for "Turn it on for".
- **States:** default; hover; focus-visible, the 2 px `--focus` ring inset 2 px, outside by 2 px on a filled segment; active as hover; disabled `aria-disabled`, still focusable; asking (the native dialog is open): `aria-busy`, the choice stays where it was until the answer.
- **Accessibility:** a `radiogroup` named by its row, `role="radio"` with `aria-checked`. One Tab stop, on the chosen one. ← → ↑ ↓ move the focus and, where the choice only saves (Appearance, Off and On, the form's), pick; a server's or connector's arrows only move the focus, and Space or Return picks, because a pick there can open a dialog.

### Opening, closing and focus

- It opens at the section used last (General the first time; Agents until step 2), on the project of the tab it was opened from. A command that names a section opens there.
- It covers the project and stops nothing: agents, Builds, questions and the Composer's draft stay. An open worker window closes first, which ends nothing.
- **Closes on:** the gear again, Esc, ×, or a click on any tab, the selected one included. ⌘W does nothing while it is open.
- **Esc closes the innermost thing first:** the dialog (form or sign-ins), the row's menu, the snippet, the page.
- **Focus** moves to the current section's row on open, and back to where it was on close.
- **Motion:** the page appears with no motion. Fills fade over `--duration-fade`; nothing under `prefers-reduced-motion`.
- **Loading** (not drawn): a section that waits shows "Loading…" in `--ink-muted` in its own place; the page and the other sections don't wait.
- **Error:** the reason in an Alert line (`--danger`, `role="alert"`) above the section. A failed save puts the old value back.
- **Reduce transparency:** both panes `--surface-solid`; lists stay clear; fields `--surface-solid-raised`; the current row and a quiet chosen segment `--surface-solid-raised` with a hairline.

## General (step 2)

A list named "General", with two rows.

| Row | Line under it | Choices | Start |
|---|---|---|---|
| Appearance | none | Match the Mac, Light, Dark (never filled) | Match the Mac |
| Keep the Mac awake | While an agent is working. The screen can still turn off, and closing the lid works as usual. | Off, On | Off |

- **Error** (not drawn), above the list: "Lokkit couldn't read your settings, so it's using the start values. Your next change replaces the file." A failed save: "Lokkit couldn't save that. Nothing changed."

## Notifications (step 2)

- **Head:** "Tell me when" · "Lokkit sends a macOS notification while you're in another app."

| Row | Line under it |
|---|---|
| An agent needs you | It asks you something, stops, or waits for your approval. |
| A Build is ready to review | none |
| A plan is ready | Or a planner has replied. |
| A merge you ordered is done | none |

- Each row has Off and On; all start On. With one off there is no banner, bounce or badge, and "What now?" still counts the event.
- **Under the list:** "If none show up, macOS may be blocking them." with the quiet button "Open macOS settings" and `external-link` at `line` size. Its accessible name is "Open macOS settings for notifications".

## Agents

- **Head:** "Your agents" · "You need one to send a message." with the quiet button "Check again" ("Checking…" with `aria-busy` while it runs).
- **Rows:** Welcome and agents' `AgentRow`, with its words, states, sign-in and commands unchanged ([OpenProject](OpenProject.md#first-launch-agents-then-first-run-2026-12-26)): the agent's name, its version or its state in words under it, and "Signed in" or "Sign in…" at the right.
  - The board shows "Signed in with an API key" as the line of an agent signed in that way. It shows only when Lokkit knows it (step 5 reads the kind of sign-in for the Connectors section); until then the row keeps its version.
- **Then:** "Agents have full access to your Mac" · "They run as you, and can change any file or run any command without asking first. Only Lokkit's own data is protected.", at most `--size-setting-note` (64ch) wide.

## Connections

One project at a time. Above everything else an error line, when there is one. Under everything: "Changes apply from your next message. All projects includes ones you open later." (step 4; until then "Changes apply to conversations, planners and Builds you start next.", not drawn).

### Connectors (step 5)

- **Head:** "Connectors" · "From your claude.ai account. Only conversations on Claude Code can use them, never planners or Builds." with the quiet button "Open claude.ai" and `external-link`.
- **A row:** the connector's name without its "claude.ai " prefix; one line under it with what applies, joined by a space: "Shows you each email before it's sent." (a connector in the email table), then "Also on in ‹projects›"; and Off, This project, All projects. No choice asks.
- **Folded:** a fold button, "‹n› more need sign-in on claude.ai" ("1 more needs sign-in on claude.ai"), with `chevron-right` that turns 90° over `--duration-fade` and `aria-expanded`. Open, it is a list of names, each with "Sign in on claude.ai" and `external-link`.
- **Signed out, or signed in with an API key:** an empty pane, "Sign in to Claude Code with your claude.ai account to see your connectors." and "Open Agents", which opens that section.
- **Not drawn:**
  - Loading: "Loading your connectors…" in the list's place. Servers don't wait for it.
  - None: "No connectors yet. Add them on claude.ai."
  - Error: the reason, with "Try again".
  - On, but no longer listed: the row stays, with "Not in your claude.ai account now." It can only be turned off or narrowed.
  - On, but needing a sign-in now: the same, with "Needs sign-in on claude.ai."; it is in the fold too, with its button.
  - On, with no list to look in (signed out, an API key, or an error): the rows that are on stay under the message, with no line about the account, and can only be turned off or narrowed.
  - No row shows until Lokkit has read what is on here: one that is on never shows as Off.
- **Read** when Connections opens, not again for another project, and once when the window gets the focus after "Open claude.ai" or a sign-in button. No timer.
- **Accessibility:** loading and its end are announced politely.

### MCP servers

- **Head:** "MCP servers" · "They run in conversations, planners and Builds, outside the agent's sandbox, with your permissions." with the button "Add server…" and `plus` (step 4).
- **A row:** the name; the lines that apply, in this order; and the scope.
  1. "Didn't start. Lokkit tries again with your next message." in `--danger`, 600 (step 4). Or "Lokkit can't read this server's key. Edit it to enter it again." (not drawn).
  2. "Needs sign-in", or "‹agent› needs sign-in" when only one agent is left, in `--attention`, 600, with the button "Sign in…" before the scope (step 7). "Checking…" in `--ink-muted` while Lokkit checks (not drawn).
  3. "Also on in ‹projects›" (step 4).
  4. Where it came from ("Added here", "From Claude Code", "From Codex", "From Claude Code and Codex"), then its command or address in `--type-code-caption`, cut with "…", whole in its `title`.
- **The scope:** Off, This project, All projects (All projects from step 4).
- **What asks:** a wider choice (Off to on, one project to all). The native dialog's words are in [Native dialogs](#native-dialogs). Cancel leaves the choice where it was. A narrower choice doesn't ask from step 4; until then turning one off asks as the dialog did.
- **On, but found nowhere:** the row stays with "Not in your Claude Code or Codex settings now." and can only be turned off (today's rule, its words not drawn).
- **Said,** politely and not shown: "‹name› is off.", "‹name› is on in this project.", "‹name› is on in all projects.", "Added ‹name›.", "Saved ‹name›." and "Removed ‹name›."
- **Read again** when anything is saved, in any tab, and after a refusal; the rows stay meanwhile. When a row goes with the focus in it, the focus moves to "Add server…".
- **Empty:** "No MCP servers yet. The ones you set up in Claude Code or Codex show here too."
- **Not drawn:** loading, "Loading servers…"; a read failure, the reason with "Try again".
- **What reaches the page:** names, where they came from, the command or address, and variables' names with whether each has a value. Never a value, a header or a project's own servers.

### The row's menu (step 4)

- **Button:** an `IconButton` with `ellipsis`, named "More for ‹name›", tooltip "More", `aria-expanded`, `aria-haspopup="menu"`.
- **Pane:** a float pane under it, right-aligned, `--radius-lg`, padded `--space-1`; rows at least `--size-option` high, `--radius-sm`. It opens upward when there is no room under it.
- **Added here** (`--size-row-menu`, 160 px): "Sign-ins…" (step 7, a server that signs in), "Edit…", "Remove…" in `--danger`.
- **Found** (`--size-row-menu-wide`, 240 px): "Sign-ins…" (step 7), then the line "Lokkit found it in ‹Claude Code›'s settings. Edit or remove it there."
- **On, but found nowhere:** no menu; its choices keep the others' line.
- **Keyboard:** opens on the first item; ↑ ↓ Home End move; Esc or Tab closes and the focus goes back to the button. A click outside closes it.

### The server form (step 4)

- **Base component:** `ServerForm`, on the native `<dialog>` with the dialog styles: a modal pane over `--scrim`, at most `--size-server-form` (520 px) wide, `--radius-xl`, padded `--space-6`. It scrolls inside at 900×600 and its buttons stay in view.
- **Title:** "Add an MCP server", or "Edit ‹name›".
- **Kind of server** (Segmented, quiet): "Runs on this Mac", "At a web address".
- **Fields,** each with a visible label in `--type-detail`, `--ink-muted`:
  - "Name", placeholder "chrome-devtools".
  - On this Mac: "Command", mono, placeholder "npx chrome-devtools-mcp@latest". Then "Keys and other variables": rows of "Variable name" (placeholder "API_KEY"), "Value" (a password field, placeholder "Value") and × named "Remove variable"; then the quiet button "Add a variable" with `plus`.
  - At a web address: "Address", mono, placeholder "https://". Then "Access token, if it needs one", a password field. Under it, from step 7, in `--type-detail`: "Leave it empty if the server signs you in through your browser. Lokkit asks you to sign in after you add it."
  - "Turn it on for" (Segmented, quiet): the project's name, "All projects". Not drawn: a server being edited that is off here starts at Off, a third choice only an edit has.
- **Foot note:** "Lokkit encrypts keys and tokens on this Mac and doesn't show them in the chat."
- **Buttons:** "Cancel" and the primary "Add…" or "Save…"; "Saving…" while it runs (not drawn). Add… is disabled until the name and the command or address are filled and the name has no error.
- **A kept value** (editing) shows the placeholder "Saved. Leave empty to keep it." (not drawn), never its text. Typed values are cleared from the page when the form closes.
- **Errors,** each under its field, `role="alert"`, `--danger`, tied with `aria-describedby`:
  - Name: "Use letters, numbers, dashes and underscores." and "There's already a server named ‹name›." Not drawn: "A name is at most 64 characters." and "Lokkit uses this name itself."
  - Command, not drawn: "Lokkit runs this without a shell. Enter one command and its arguments."; "Close the quote."; "A command is at most 500 characters."; "Remove the hidden characters."
  - Address, not drawn: "Enter an address that starts with https:// or http://."; "An access token only goes to an https address, or to this Mac."; "An address is at most 500 characters."
  - Variables, not drawn: "Use letters, numbers and underscores, not starting with a number."; "There are two variables named ‹name›."; "Enter a value for ‹name›."
  - Anything else the server process refuses shows above the buttons. The form keeps what was typed.
- **Accessibility:** a labelled modal dialog; the focus starts in Name and goes back to its opener; Esc is Cancel. Lokkit asks in the native dialog before it saves a server that will run.

### Sign-ins (step 7)

- **Base component:** `SignInDialog`, on the server form's shell.
- **Title:** "Sign in to ‹name›"; "Signed in to ‹name›" once every agent is.
- **Under it:** "Your browser opens the sign-in page for ‹host›. Each agent keeps its own sign-in, and uses it in all your projects." (D15; the board says "Your browser opens ‹host›.") Once every agent is signed in: "Each agent keeps its own sign-in, and uses it in all your projects."
- **A row for each agent** that can run this server and that the user is signed in to:

| State | Line | Buttons |
|---|---|---|
| Checking (not drawn) | Checking… | none |
| Not signed in | Not signed in | Sign in |
| Waiting | Waiting for your browser… | Open the page again (`external-link`), Cancel |
| Signed in | Signed in | Sign out (quiet; only for a server added here) |
| Not finished | The sign-in wasn't finished. (`--danger`), with the CLI's reason under it as plain text (not drawn) | Try again |
| Refused | This server doesn't accept ‹agent›. (`--danger`) | none |
| Can't (not drawn) | This version of Claude Code can't sign in from Lokkit. (`--danger`) | none |
| Check failed (not drawn) | Lokkit couldn't check ‹name› in ‹agent›. | Sign in |

- **Under the list,** for a server added here that refused an agent: "If the server gives you an access token, you can add that instead." and "Edit server…".
- **Not drawn:** a sign-in that couldn't start, a page that didn't open and a sign-out that failed say why over the last button. Signing in with another agent cancels the one that waits. The dialog closes when its server is turned off or removed elsewhere.
- **After a removal** (not drawn): "Removed ‹name›. Lokkit couldn't sign ‹agent› out of it, so it may still be signed in there.", above the lists.
- **Last button:** "Not now" while no agent is signed in, else "Done"; primary once every agent is.
- **One primary button at a time:** the first agent that isn't signed in, while none is waiting.
- **Accessibility:** each line is a `status`; buttons are named with their agent: "Sign in with ‹agent›", "Try again with ‹agent›", "Sign out of ‹name› in ‹agent›". Not drawn: "Open the page again for ‹agent›" and "Cancel the sign-in with ‹agent›"; the row's button is "Sign in to ‹name›…". The focus stays on what comes next: Cancel while one waits, else the primary button, else the last one; never Sign out. It goes back to the button that opened the dialog, or to the row's "…". Esc closes the dialog before the page and ends a sign-in that waits.
- **After Remove,** if an agent couldn't be signed out (not drawn): "Removed ‹name›. Lokkit couldn't sign out of it in ‹agent›."

## Defaults

One project at a time. Each choice saves at once; there is no Save button and no native dialog, because a default grants nothing and every start checks it again.

- **Conversations** · "A new conversation starts with these."
- **Planners** · "A planner uses these unless you pick others when you start it."
  - Each has Agent, Model and Effort: native selects in one row of three, wrapping when narrow, with visible labels. Agent lists "Not set" and each agent, one that isn't signed in still listed with " (not signed in)". Model starts with "Default model", Effort with "Default effort".
  - Model and Effort are disabled while the agent is "Not set"; Effort also while the model is the default or lists no levels. A disabled select has a dashed border and keeps `--ink-muted`. Changing the agent sets the other two back.
- **What now?** · "After Lokkit has been in the background this long and something changed, a conversation gathers open work and suggests what's next."
  - "Away time (minutes)", a field `--size-away` (88 px) wide, `inputMode="numeric"`, placeholder "5". Empty means 5 minutes. It saves on Return and on leaving the field.
  - Wrong: "Enter a whole number of minutes from 1 to 240.", `role="alert"`, tied with `aria-describedby`, the input `aria-invalid`; nothing is saved.
- **Saving:** the row is `aria-busy` and its selects are `aria-disabled`; a refusal puts the old value back and shows the server's reason under the row.
- **Accessibility:** each part is a `fieldset` named by its heading.

## Builds

One project at a time. Two commands, each a line of at most 2,000 characters in a mono strong field labelled "Command", with its own primary "Save…". Save only sends the request; Lokkit asks in a native dialog.

- **Setup command** · "Runs in each new Build worktree, outside any sandbox, before the agent works there. Leave it empty to run nothing." Under the field: "`LOKKIT_PROJECT` is your project's folder."
- **Test command** (step 3) · "When you order a merge ahead, Lokkit runs this in the Build's worktree first, outside any sandbox. If it fails, nothing is merged and you're asked. Leave it empty and the agent picks the tests." Placeholder "npm test".
  - It runs only before a merge ordered **ahead**. "Merge it" on a finished Build, and the Merge button, don't run it. It ends after 10 minutes.
  - Tests that leave files git doesn't ignore make the merge check refuse: the order stops with that reason. Ignore what the tests write.
- **States:** Save… is `aria-disabled` while nothing changed and while saving; "Saving…" with `aria-busy`; an error under the field with `role="alert"`. Cancel in the native dialog keeps what was typed.

## Snippets

The user's personal snippets, for all projects: one Markdown file each, inserted from the Composer's `/` list. The list, then one snippet in its place.

- **Props/types:** `{ snippets: SnippetsApi; folder; initialText? }`. `SnippetsApi` is unchanged: `list`, `read`, `create`, `save`, `remove`, `reveal`, each answering with the server's words. With `initialText` it opens on a new snippet.
- **List:** "Your snippets" · "Short texts you can insert from / in any message." with the button "New snippet" and `plus`. A row is a button, `--size-setting-row` high, with the name, the start of its text cut with "…", and `chevron-right`. Under the list the folder in `--type-code-caption`, `--ink-muted`, and the quiet button "Show in Finder".
- **One snippet:** the quiet button "All snippets"; "Name"; "Text", a field of 8 lines that grows to `--size-composer-max` and then scrolls; "Save" (primary) and, for a saved one, "Delete…" at the right in `--danger`. Saving keeps the form open on the snippet.
- **Kept from the dialog (not drawn; its words stand):**
  - Loading, "Loading…". Empty: "No snippets yet. Save one from a message with Save as Snippet…, or choose New snippet." Not loaded: a labelled list "Not loaded", each file with its reason: "It's a link."; "It isn't a file."; "It isn't UTF-8 text."; "It isn't plain text."; "It's empty."; "It's over 64 KB."; "Its name starts with a dot."; "Its name has characters Lokkit doesn't use."; "‹name› has the same name in another case."; "Lokkit lists at most 1,000 snippets." Files with a dot name that aren't Markdown aren't listed.
  - Help under Name: "Names use letters, numbers, spaces, dots, dashes and underscores."
  - Field errors: "Enter a name."; "A name is at most 64 characters."; "Use letters, numbers, spaces, dots, dashes and underscores, not starting with a dot."; "A snippet named ‹name› already exists."; "Enter some text."; "That's more than 64 KB."
  - Changed outside Lokkit: an attention Alert above the fields, "‹name› changed outside Lokkit since you opened it." or "‹name› was deleted outside Lokkit.", with "Reload" (only when the file still exists) and "Save a Copy" ("‹name› copy", then "‹name› copy 2"). The text stays until the user chooses.
  - Unsaved changes: leaving in any way replaces the buttons with "Discard your changes to ‹name›?", "Keep Editing" (focused) and "Discard". It guards All snippets, Esc, another section, ×, the gear and a click on a tab.
- **Behaviour:** the list is read again on open and on All snippets. Every save, rename and delete names the revision Lokkit read; a file that changed since is never overwritten. Save as Snippet… opens the form with the message's text and an empty name; the Composer's draft is unchanged.
- **Busy without losing focus:** while a request runs, buttons are `aria-disabled` and fields read-only; nothing is `disabled`.
- **Focus:** opening one moves to Name; going back returns to its row; Save keeps it; Reload and Save a Copy move to Text; a cancelled or refused Delete… keeps it on Delete….

## Native dialogs

macOS draws them. Cancel is the default and the Escape button. The text is built in `policy.ts` from the server's own data; a command shows whole.

| When | Title | Detail | Button |
|---|---|---|---|
| A server gets wider (step 4) | Let ‹name› run in ‹project›? · Let ‹name› run in all your projects? | ‹command›, then "It runs in conversations, planners and Builds, outside the agent's sandbox, with your permissions. Agents use its tools without asking." | Allow |
| Remove a server (step 4) | Remove ‹name›? | "It's on in all your projects.", "It's on in ‹projects›." or "It isn't on in any project.", then "Lokkit also deletes its saved keys." or, for one that signs in (step 7), "Lokkit also signs out of it." | Remove |
| Setup command | Save this setup command? · Remove the setup command? | ‹command›, then "Lokkit runs it in every new Build worktree, outside any sandbox, before the agent works there." · "New Build worktrees will start without one." | Save · Remove |
| Test command (step 3) | Save this test command? · Remove the test command? | ‹command›, then "Lokkit runs it in a Build's worktree, outside any sandbox, before a merge you ordered ahead." · "Before a merge you ordered ahead, the agent picks the tests to run." | Save · Remove |
| Delete a snippet | Delete the snippet ‹name›? | Lokkit keeps its file in the snippets folder's .deleted folder. | Delete |

A server's dialog also lists its variables' names under the command, when it has some.

## Text and trust (invariant 10)

Server names, commands, addresses, CLI reasons and snippet text are plain text: never markup, never a link. The page never gets a key, a sign-in address or a connector's address, and never sends a path.

## Tokens

New (2026-12-28): `--size-setting-row`, `--size-select-min`, `--size-row-menu`, `--size-row-menu-wide`, `--size-server-form`, `--size-away`, `--size-setting-copy`, `--size-setting-note`, `--radius-segment`, `--space-segment`, `--type-detail`. No new colour.

Reused: `--size-sidebar`, `--size-transcript`, `--size-button-large`, `--size-button`, `--size-control`, `--size-option`, `--size-icon`, `--size-icon-line`, `--size-composer-max`, `--radius-sm`, `--radius-md`, `--radius-lg`, `--radius-xl`, `--space-half`, `--space-1` to `--space-8`, `--type-title`, `--type-body`, `--type-body-strong`, `--type-caption`, `--type-code`, `--type-code-caption`, `--ink`, `--ink-muted`, `--glass-fill`, `--glass-fill-strong`, `--glass-fill-modal`, `--glass-sheen`, `--glass-stroke`, `--ambient-base`, `--float-selected`, `--float-hover`, `--control-stroke`, `--action`, `--on-action`, `--attention`, `--attention-tint`, `--danger`, `--focus`, `--scrim`, `--shadow-glass`, `--shadow-modal`, `--surface-solid`, `--surface-solid-raised`, `--duration-fade`, `--duration-modal`, `--ease-out`.

## Verification viewports

900×600, 1280×800 and 1680×1050, in light, dark and Reduce transparency, with `NESTED=1 ONLY=settings sh test/ui/composer/run.sh`, next to the pictures. Nothing scrolls sideways at 900×600.

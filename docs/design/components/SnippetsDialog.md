# SnippetsDialog

M11c (2026-12-21). The user's personal snippets: short saved texts, one Markdown file each, shared by every project and window, inserted from the Composer's `/` list. Opened from File → Snippets…, and straight into its editor from Save as Snippet… (File menu, ⌥⌘S, or the `/` action). Frozen in the M11c plan (`m11c-commands-snippets`), task 1, for task 7. Clear Glass; no new token. Where the plan was silent, the words and choices below were decided in task 1.

- **File path:** `src/app/renderer/SnippetsDialog.tsx`; the menu items in `src/app/main/main.ts`; the requests in `src/app/main/api.ts`; rules in `app.css`.
- **Base component:** reuse DefaultsDialog: the native `<dialog>` shell with its [M10d look](DefaultsDialog.md#m10d-clear-glass-2026-12-20) (modal pane over `--scrim`, title, buttons, focus handling); fields are the strong field (`.dialog-input`); buttons are Button.
- **Design delta:** new. One dialog with three views: the list, the editor and the conflict. It is `.dialog`'s width, `min(520px, 100vw − 2 × --space-6)` *(corrected 2026-12-27: it never used `--size-modal`)*.
- **Props/types:** `SnippetsDialog { open: boolean; initialText?: string; folder: string; snippets: SnippetsApi; onClose(): void }`, where `SnippetsApi` has `list(): Promise<{ ok: true; items: { name; revision }[]; invalid: string[] } | { ok: false; error }>`, `read(name)`, `create(name, text)`, `save(name, revision, text, newName?)`, `remove(name, revision)` and `reveal()`, each resolving to the server's answer. With `initialText` it opens on the editor for a new snippet.

## Views

- **List:** the title "Snippets"; under it the folder as a caption in `--font-mono`, "Saved in <folder>", and a quiet Button "Show in Finder"; the names in a list, sorted by name, each one a row button that opens its editor; "New Snippet…" (a Button) and "Close" (a quiet Button) at the foot. Files Lokkit can't read as a snippet are listed after the others under "Not loaded", each with its reason, as text, not buttons.
- **Editor:** the title "New Snippet" or the snippet's name; "Back" (a quiet Button) at the top left, back to the list; a "Name" field and a "Text" field (a multiline strong field, growing to `--size-composer-max` and then scrolling); the help line "Insert it from / in any message. Names use letters, numbers, spaces, dots, dashes and underscores."; at the foot "Delete…" (a Button in `--danger` words, only for a saved snippet), "Cancel" and "Save" (the primary Button). Saving a new snippet or a renamed one keeps the editor open on it, and the list shows it.
- **Conflict:** shown in the editor, above the fields, as the Alert in `--attention` (1 px `--attention` border on `--attention-tint`): "<name> changed outside Lokkit since you opened it." or "<name> was deleted outside Lokkit." Its buttons: "Reload" (only when the file still exists; your edits are replaced by the file's text) and "Save a Copy" (saves your text as a new snippet named "<name> copy", then "<name> copy 2" and so on). Your text stays in the fields until you choose.
- **Discard guard:** Back, Cancel, Close, Escape or a reopen with unsaved edits replaces the foot with "Discard your changes to <name>?" and "Keep Editing" (focused) and "Discard". Nothing is lost without a Discard, however often Escape is pressed.

## States

- **Default:** the list, or the editor with the saved text.
- **Hover and active:** buttons as Button; a list row as a quiet Button (`--glass-fill` on hover).
- **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on each row, field and button.
- **Disabled:** Save until the name and text are valid and something changed, and while saving; everything while a request is in flight (how: §28 fixes, below).
- **Loading:** the list reads "Loading…" in `--ink-muted` until it arrives; Save reads "Saving…"; the dialog has `aria-busy` while either runs.
- **Empty:** "No snippets yet. Save one from a message with Save as Snippet…, or choose New Snippet…"
- **Error:** under the fields, or under the list, in `--danger` with `role="alert"`; the dialog stays open and the text is kept. Each field's own error joins it by `aria-describedby` and sets `aria-invalid`.

## Copy

- Titles: "Snippets", "New Snippet", "<name>".
- Buttons: "Show in Finder", "New Snippet…", "Close", "Back", "Delete…", "Cancel", "Save", "Saving…", "Reload", "Save a Copy", "Keep Editing", "Discard".
- Field errors: "Enter a name."; "A name is at most 64 characters."; "Use letters, numbers, spaces, dots, dashes and underscores, not starting with a dot."; "A snippet named <name> already exists."; "Enter some text."; "That's more than 64 KB."
- Not loaded reasons: "It's a link."; "It isn't a file."; "It isn't UTF-8 text."; "It isn't plain text."; "It's empty."; "It's over 64 KB."; "Its name starts with a dot."; "Its name has characters Lokkit doesn't use."; "<name> has the same name in another case."; "Lokkit lists at most 1,000 snippets."
- Delete is confirmed natively by Lokkit's Electron process: "Delete the snippet <name>?", the detail "Lokkit keeps its file in the snippets folder's .deleted folder.", buttons "Delete" and "Cancel" (default and Escape). A Cancel changes nothing.

## Behaviour

- **Fresh on open:** the list is read again each time the dialog opens and on Back; nothing is cached across opens.
- **Revisions:** every save, rename and delete names the revision Lokkit read. If the file changed or went since, the server refuses and the editor shows the conflict; Lokkit never overwrites a change it didn't read.
- **Save as Snippet:** opens the editor with the text and an empty name; the draft in the Composer is unchanged. Pills and attachments never come with it.
- **No motion,** including under `prefers-reduced-motion`.

## Tokens

`--glass-fill-modal`, `--scrim`, `--shadow-modal`, `--glass-stroke`, `--glass-fill`, `--glass-fill-strong`, `--control-stroke`, `--attention`, `--attention-tint`, `--danger`, `--ink`, `--ink-muted`, `--focus`, `--type-title`, `--type-body`, `--type-body-strong`, `--type-caption`, `--font-mono`, `--radius-xl`, `--radius-md`, `--radius-sm`, `--space-1` to `--space-3`, `--space-6`, `--size-control`, `--size-button`, `--size-composer-max`, `--surface-solid`, `--surface-solid-raised`, plus Button's.

## Layout per breakpoint

One centred, scrollable column, `.dialog`'s width and inside the window at every viewport; the list scrolls inside the pane; labels above fields; the foot's buttons on one line, wrapping when narrow. The same at 900×600, 1200×800, 1280×800 and 1680×1050.

## Accessibility

- A native `<dialog>` opened with `showModal()`, `aria-labelledby` its title; Escape is Back from the editor (through the discard guard) and Close from the list.
- The list is a `ul` of buttons named by the snippet; "Not loaded" is a labelled list of text.
- Each field has a visible `label`; the help line joins Text by `aria-describedby`.
- Focus: on open, the first row (list) or the Name field (editor); on Back, the row of the snippet you left; on close, back where it was (the Composer, for Save as Snippet).
- Errors, the conflict and the discard question are announced (`role="alert"`); the conflict's buttons follow it in tab order.
- **Reduce transparency:** the pane `--surface-solid-raised`; fields `--surface-solid`; the Alert keeps its border on `--surface-solid-raised`.

## Agent text (invariant 10)

None. Snippet names and text are the user's, shown as plain text; Markdown in a snippet is never rendered.

## Verification viewports

900×600, 1200×800, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

## §28 fixes (2026-12-22)

Frozen in the §28 plan (`lokkit-live-26`), task 1 (2026-12-22). Each line names its finding in the [live-session checklist](../../checklists/live-sessions.md), section 28. Everything not named here stays as above. No new token, no motion.

- **Dot files (L4):** a Markdown file whose name starts with a dot is listed under "Not loaded" with "Its name starts with a dot." Lokkit names it without opening it. Its own `.deleted` folder and temporary files aren't listed, and neither are dot files that aren't Markdown (`.DS_Store`).
- **Busy without losing focus (L5):** while a request is in flight, buttons are `aria-disabled` and do nothing when pressed, and fields are read-only. None is `disabled`, so focus stays where it is. They look as Button's and the field's disabled states do. Save is `aria-disabled` too while there is nothing valid to save.
- **Focus after each action:**
  - Save, saved or refused: stays on Save (or in the field Enter was pressed in). A new or renamed snippet too.
  - A conflict appears: stays where it was; the conflict is announced.
  - Reload or Save a Copy, done: the Text field, since their buttons are gone. Refused: stays on the button.
  - Delete…, canceled or refused: stays on Delete….

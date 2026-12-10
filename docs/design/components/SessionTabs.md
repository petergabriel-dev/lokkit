# SessionTabs

> **Superseded in M3 (2026-12-10)** by [ThreadList](ThreadList.md). M3's cleanup task deletes this page and `SessionTabs.tsx`.

The strip of agent sessions in a project window. Frozen in the M2 plan, task 6.

- **File path:** `src/app/renderer/SessionTabs.tsx`.
- **Base component:** new.
- **Props/types:** `{ sessions: { id; cli; mode; status }[]; activeId?: string; onSelect(id): void; onClose(id): void; onNew(): void }`.
- **Variants:** none.
- **Tab label:**
  - "Claude Code · Discuss" or "Codex · Plan", with the mode word in its mode colour.
  - A status suffix in words: "starting…", "ended" or "failed".
  - The active tab has a 2 px bottom rule in its mode colour.
  - Max width 240 px, with an ellipsis and the full label in `title`.
- **The "+" button:** `aria-label="New session"`. It calls `showNewSessionMenu`, which opens the native menu of four session types.
- **The close button:** a sibling of the tab, not nested, with `tabindex="-1"` and `aria-label="Close <label> session"`. The keyboard path is Session → Close Session, ⌘W. Close Window is ⇧⌘W (live check AP7: Ctrl-F2 doesn't reach the menu bar in Lokkit).
- **States:**
  - **Default:** the label in `--color-text-muted`.
  - **Hover:** `--color-text`.
  - **Active (selected):** `--color-surface` background, `--color-text` and the mode rule.
  - **Focus-visible:** a 2 px `--color-focus` outline.
  - **Disabled:** none.
  - **Loading:** the "starting…" suffix.
  - **Empty:** only the "+" button is shown.
  - **Error:** the "failed" suffix.
- **Tokens:** `--color-bg`, `--color-surface`, `--color-border`, `--color-text`, `--color-text-muted`, `--color-mode-discuss`, `--color-mode-plan`, `--color-focus`, `--size-tab`, `--font-ui`, `--text-sm`, `--space-1`, `--space-2`, `--space-3` and `--radius-1`.
- **Layout per breakpoint:** a 32 px strip, left-aligned tabs and horizontal scroll on overflow, the same at every viewport.
- **Motion:** none.
- **Accessibility:**
  - `role="tablist"` with `aria-label="Sessions"`.
  - Each tab has `role="tab"`, `aria-selected` and `aria-controls`, and its panel ([SessionPanel](SessionPanel.md)) is labelled by it.
  - Roving `tabindex`: Left and Right move between tabs, Home and End jump to the ends, and Enter and Space select.
  - F6 focuses the active tab.
- **Verification viewports:** 900×600, 1280×800 and 1680×1050, light and dark.

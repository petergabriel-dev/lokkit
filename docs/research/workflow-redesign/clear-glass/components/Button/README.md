# Button

A glass button with a verb-first, sentence-case label ("Approve Build", "Open review", "Reply").

- **Provide:** a `<button class="lk-btn">` with its label as text.
- **Primary** (`lk-btn--primary`, `action` on `on-action`): at most one per view, for the thing the view is for: Send, Approve Build, Merge.
- **Quiet** (`lk-btn--quiet`): secondary actions in a row: Open, Dismiss.
- **Danger** (`lk-btn--danger`): Discard only. Its label says what it does; colour alone never does.
- **Size:** `size-button` (28px) high, never under `size-control` (24px).
- **Don't:** use icons without words, or two primaries side by side.

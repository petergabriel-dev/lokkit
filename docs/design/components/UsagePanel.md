# UsagePanel

How much of each connected agent's plan limit is left, and when it resets: a second glass pane under Conversations in the window's left column. Frozen in the Usage panel plan (`p-a830c16bf056`), task 1 (2026-12-26), for tasks 4 and 5. No new token.

- **File path:** `src/app/renderer/UsagePanel.tsx`, with its rules in `src/app/renderer/app.css`; mounted by `App.tsx`.
- **Base component:** new, on Clear Glass's column pane. Native `details` and `summary` for each agent, native `meter` for each bar.
- **Design delta:** not a redesign. The mockup agreed with the user is matched, except "72% left" for "72%", because Claude Code's own screen shows the share used.
- **Props/types:**
  - `UsageRows { agents: { cli: Cli; limits?: UsageLimit[]; at?: string; failed?: boolean }[]; now: Date; onRetry(cli: Cli): void }`: draws, and holds no state.
  - `UsageLimit { window: "5h" | "weekly" | "other"; label: string; scoped?: true; left: number; resetsAt?: string }`: `left` is a whole percentage, 0 to 100; `scoped` marks a limit on one model or feature.
  - `UsagePanel { connected: readonly Cli[]; turns: Partial<Record<Cli, number>> }`: owns the clock, the answers and the reads, and draws `UsageRows`. `turns` goes up when a turn of that agent ends.
- **Variants:** a row collapsed or expanded, each on its own; a plain row, with no disclosure, when the agent has no limits to show (loading, empty, or an error with no numbers).

## Content

- **Heading:** "Usage", then one row per connected agent: Claude Code, then Codex.
- **Collapsed row:** the triangle, the agent's name and, at the right, what is left; the bar; the reset time. It shows the agent's 5-hour limit, else its weekly limit, else its first one; a scoped limit never stands in for an unscoped one of the same window.
  - The 5-hour limit's line is only the reset time: "Resets in 2h 14m".
  - Any other limit names its window first: "Weekly · resets Monday, 8 AM", or "Weekly" alone with no reset time.
- **Expanded row:** the summary keeps only the triangle and the agent's name. Under it, every limit in the order the agent reports them: its label ("5 hours", "Weekly", "Weekly · Opus") and what is left, the bar, the reset time.
- **What is left:** "72% left". Under 20%: "Low · 18% left". At 0: "Limit reached".
- **Reset time,** on the user's 12- or 24-hour clock:
  - under 24 hours away: "Resets in 2h 14m", "Resets in 2h", "Resets in 14m"; the last minute reads "Resets in 1m";
  - under 6 days: "Resets Monday, 8 AM", with minutes only when they aren't zero ("8:30 AM"); a 24-hour clock always shows them ("08:00");
  - later: "Resets Jan 2, 8 AM";
  - no time, or one already past: no reset line.

## States

- **Default:** as above, on a clear row.
- **Hover:** the summary fills with `--glass-fill`.
- **Focus-visible:** the 2 px `--focus` ring, offset 2 px, on the summary and on Try again.
- **Active:** as hover.
- **Disabled:** none.
- **Loading:** the name with "Checking…", until the first answer. A later read shows nothing: the numbers stay.
- **Empty:** the name with "No limits reported", for a connected agent with no plan limits, such as one on an API key.
- **Error with no numbers:** the name, "Couldn't read limits" and a Try again button. Try again goes back to "Checking…" and leaves focus on the agent's row, since its button is gone.
- **Error with old numbers:** the last numbers, and "Updated 12 minutes ago" under the row, collapsed or expanded. Never a guess.
- **Low (under 20%):** the words and the bar in `--attention`.
- **Limit reached (0):** the words in `--attention`, over an empty bar.
- **No connected agent:** the panel isn't drawn, and Conversations fills the column.

## Look

- **Pane:** the column glass: `--glass-fill` with `--glass-sheen`, 1 px `--glass-stroke`, `--radius-lg`, `--shadow-glass`.
- **Heading:** `--type-title`, `--ink`, padded as "Conversations".
- **Agent's name:** `--type-body-strong`, `--ink`. **Labels, what is left, reset times and states:** `--type-caption`, `--ink-muted`; what is left in `--ink`.
- **Bar:** `--space-1` high, `--radius-pill`, `--ink-muted` on a `--glass-fill-strong` track. It shows what is left, so it empties as the limit is used.
- **Row:** `--radius-md`, transparent until hovered, at least `--size-control` high. The triangle is the system's own disclosure marker; the names, the plain rows' names and the expanded limits share one left edge after it.
- **Long names:** a label takes one line and shortens with an ellipsis (its `title` holds it in full); what is left is never cut.
- **Tokens:** `--glass-fill`, `--glass-sheen`, `--glass-stroke`, `--shadow-glass`, `--glass-fill-strong`, `--ink`, `--ink-muted`, `--attention`, `--focus`, `--surface-solid`, `--surface-solid-raised`, `--radius-lg`, `--radius-md`, `--radius-pill`, `--space-1` to `--space-4`, `--size-control`, `--size-sidebar`, `--type-title`, `--type-body-strong`, `--type-caption`, `--duration-fade` and `--ease-out`, plus Button's.
- **Contrast:** `--ink`, `--ink-muted` and `--attention` on a column, pairs [`tokens.test.ts`](../../../src/app/renderer/tokens.test.ts) already measures ([Contrast](../README.md#contrast)).
- **Reduce transparency:** the pane → `--surface-solid`; a hovered row and the bar's track → `--surface-solid-raised`; Try again as Button.

## Layout per breakpoint

- The left column's `--size-sidebar` (248 px) at every window size. The column is a wrapper with no look of its own: [ThreadList](ThreadList.md), which takes the free height and scrolls, a `--space-2` gap, then this panel.
- The panel is as tall as its rows, at most half of the column, then it scrolls inside. It never scrolls sideways.
- At 900×600 with both agents expanded, "+ New conversation" and at least three conversation rows stay visible.
- Hiding Conversations (⌥⌘1) hides Usage too: both are in the left column.

## Motion

- Only the row's hover fill, over `--duration-fade` with `--ease-out`; none under `prefers-reduced-motion`. Expanding is instant.

## Accessibility

- A `section` named by its "Usage" heading.
- Each `summary` takes Tab, Enter and Space. Collapsed, it reads as "Claude Code, 5 hours, 72% left, resets in 2h 14m"; expanded, as "Claude Code".
- Tab goes from "+ New conversation" to the first agent's row, then on to the composer. F6 still focuses the conversations list.
- Bars are `aria-hidden`: the words carry the value. A low limit is said in words, never by colour alone.
- No live region: a number that changes is never announced.
- Targets are at least 24 px high.
- A label is the provider's own text: plain text through React's escaping only ([invariant 10](../../engineering/invariants.md)).

## Verification viewports

900×600, 1280×800 and 1680×1050, in light, dark and Reduce transparency.

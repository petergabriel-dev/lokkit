# OrderLine

One line that says what the user ordered a conversation to do with a plan or a Build: build it, merge it, or both. No order, no line. Frozen in the Orders plan (`p-5f7496e2275b`), task 2 (2026-12-27), for tasks 12, 13 and 16. From the handoff's section 6.1 ([`reference/orders/`](../reference/orders/README.md), pictures `01`–`21`), approved as drawn on 2026-12-27. Adds one token, `--order-fill`.

The snapshot's `boards/lokkit.css` (`.od`, `.wk-order`) is visual input only. Every value below is a token; no raw value from the boards reaches code.

## Where

- **[WorkerModal](WorkerModal.md#orders-2026-12-27):** between the header (with `.worker-error` first) and the tabs, so it shows on every tab. A refusal and an order can show together, the refusal first. The window shows the user's message beside the words.
- **[WorkRow](Chat.md#orders-2026-12-27):** the last line inside the planner's, the Build's or the Build request's card. The Reply box opens under it. The row leaves the message out, because it is right above it.
- **Not in Plans and notes** ([PlansPane](PlansPane.md#orders-2026-12-27)).
- **Matching:** an order belongs to a planner by `planner`, to a Build request or a plan window by `plan`, and to a Build by `buildId`.

## Phases

Main says which phase it is (`OrderView.phase`); the window never works one out.

| Phase | Icon | Words | Beside them | Buttons |
|---|---|---|---|---|
| `open`, planner, build only | `git-merge` | Builds when the plan is saved | “‹said›” (window only) | Cancel order |
| `open`, planner, build and merge | `git-merge` | Builds when the plan is saved, then merges when it's done | “‹said›” (window only) | Cancel order |
| `open`, Build | `git-merge` | Merges when it's done | “‹said›” (window only) | Cancel order |
| `next` (D11) | `git-merge` | ‹conversation› checks it next | “‹said›” (window only) | Cancel order |
| `checks`, Build | `loader-circle`, turning | ‹conversation› is checking it before it merges | “‹said›” (window only) | Cancel order |
| `checks`, plan (D12) | `loader-circle`, turning | ‹conversation› is checking the plan before it builds | “‹said›” (window only) | Cancel order |
| `tests`, Build (2026-12-28) | `loader-circle`, turning | Lokkit is running the tests before it merges | “‹said›” (window only) | Cancel order |
| `waits`, Build | `clock` | Waits until you open ‹conversation› | It checks the Build there, then merges it. | Open conversation, Cancel order |
| `waits`, plan | `clock` | Waits until you open ‹conversation› | It checks the plan there, then builds it. | Open conversation, Cancel order |
| `stopped` | `circle-alert` | Order stopped | ‹reason› Nothing was merged. | none: it's over (D1) |

- **Tests** (2026-12-28, the Settings plan, step 3; not drawn): only in a project with a test command, and only for a merge ordered ahead, after the conversation has checked the Build. Cancel order ends the command. It doesn't need the user. When the tests don't pass the order stops with one of "The test command failed (exit ‹code›)", "The test command took longer than 10 minutes" or "Lokkit couldn't run the test command", and the conversation gets a row with the end of the output ([Chat](Chat.md#settings-and-connections-2026-12-28)).
- **Stopped:** for an order to build only, "Nothing was built." in place of "Nothing was merged." A reason that lacks a full stop gets one.
- `waits` and `stopped` show their own text beside the words in both places; the other phases show “‹said›” there in the window, and nothing on a row.
- **Waits (D10)** and **stopped** count as needing the user; the other phases don't ([Chat](Chat.md#orders-2026-12-27)).

## Look

- **The line:** one flex row, `gap: var(--space-2)`, at least `--size-button-large` (36 px) high, `align-items: center`, padded `0 var(--space-1) 0 var(--space-3)`, a 1 px `--glass-stroke` border, `--radius-md`, `--order-fill` behind (light `--steel-950-a04`, dark `--white-a06`).
- **Icon:** [Icon](Icon.md) at `line` size (`--size-icon-line`, 14 px), `--ink-muted`.
- **Words:** `--type-body-strong`, `--ink`. They wrap anywhere and are never cut.
- **Beside them:** `--type-body`. They fill the rest of the row. For `open`, `next`, `checks` and `tests`: `--ink-muted`, one line, cut with "…". For `waits` and `stopped`: `--ink`, wrapping, so a reason is never cut.
- **Text padding:** the words and the text beside them are padded `var(--space-1)` top and bottom, so wrapped text keeps clear of the border while a one-line row stays 36 px.
- **Buttons:** at the end (`margin-left: auto`), `gap: var(--space-1)`, the quiet text button (`button button-quiet`, `--size-button` high) with visible words. Never icons alone.
- **Waits and stopped:** the border, the icon and the words are `--attention`, with `--attention-tint` behind in place of `--order-fill`.
- **At 900 × 600:** the same row; the text beside the words is cut first, then the words wrap.
- **On a row:** the line spans the card's inner width.
- **Reduce transparency:** the line joins `app.css`'s block: `--surface-solid` behind; for `waits` and `stopped`, `--attention-tint` laid over `--surface-solid`.

## Behaviour

- **Cancel order** acts at once, with no confirmation: it takes nothing away, the order can be given again, and the Build or the planner keeps working. It calls `window.lokkit.cancelOrder(id)`, the window request `order:cancel { id }` for the window's own project. No tool reaches it. It is never called just "Cancel", which next to a Build reads as canceling the Build.
- **Open conversation** closes the worker window, selects that conversation, and resumes it if it isn't live. Lokkit then wakes it.
- **Focus:** after a button removes the line, focus goes to the selected tab (window) or the row's Open button (row). It never falls to the page.

## States

- **Default:** as its phase.
- **Hover, focus-visible, active:** the buttons as the quiet Button, with the 2 px `--focus` ring offset 2 px. The line itself takes no focus.
- **Disabled:** Cancel order is `aria-disabled="true"` while its request is pending, so it keeps focus; a second press does nothing.
- **Loading:** the turning `loader-circle` in `checks` and `tests`.
- **Empty:** no order renders nothing.
- **Error:** a refused Cancel shows its one-line refusal under the line, `--type-body` in `--danger`, plain text, `role="alert"`, `margin-top: var(--space-1)`. The line and Cancel order stay.

## Motion

- `loader-circle` turns once per `--duration-spin`, linear, infinite, in `checks` and `tests` only: a new `@keyframes` in `app.css`, the same as `strip.css`'s `tab-spin`.
- `prefers-reduced-motion: reduce` sets `animation: none`; the rule joins `app.css`'s reduced-motion block.
- No other motion: the line appears, changes and goes without a transition.

## Accessibility

- The line is `role="status"`, so a change is read out once.
- The whole message is in the line's `title` and in an `aria-describedby` text, "From your message: “‹said›”", in both places (on a row too, where it isn't shown).
- Native buttons with visible labels "Cancel order" and "Open conversation"; the tab order is the buttons in reading order.
- The icon is `aria-hidden`. Every phase is in words, never colour alone.
- `said`, `reason` and conversation names are plain React text on one line: never markup, never a link (invariant 10).
- AA contrast in both themes, composited over the worker window and over a card on a column: `--ink`, `--ink-muted` and `--attention` on `--order-fill`, and `--ink` and `--attention` on `--attention-tint` (`tokens.test.ts`, "the order line…").

## Frontend Component Spec (task 13)

- **File path:** `src/app/renderer/OrderLine.tsx` (new), placed by `WorkerModal.tsx` (after `.worker-error`) and `Work.tsx` (`WorkRow`: after `TaskBar`, after `.work-preview`, after `ApproveBuild`); styles in `src/app/renderer/app.css`; wiring in `App.tsx`.
- **Base component:** new. Buttons reuse `button button-quiet`; icons reuse `Icon` with `size="line"`.
- **Design delta (redesign):** OrderLine: nothing → the drawn line. WorkerModal: header → error → tabs becomes header → error → order line → tabs. WorkRow: the card's last line (TaskBar, preview or ApproveBuild) is followed by the order line, and ReplyBox moves under it. Everything else unchanged.
- **Props/types:** `order: OrderView`; `withSaid: boolean` (true in the window); `onCancel(id): Promise<string | undefined>` (a refusal or nothing); `onOpen(conversationId): void`; `focusAfter(): void`.
- **Variants:** the ten rows of the phase table.
- **States:** as above.
- **Tokens (by name):** `--order-fill`, `--glass-stroke`, `--radius-md`, `--attention`, `--attention-tint`, `--ink`, `--ink-muted`, `--danger`, `--focus`, `--space-1`, `--space-2`, `--space-3`, `--space-6`, `--size-button-large`, `--size-button`, `--size-icon-line`, `--type-body`, `--type-body-strong`, `--duration-spin`, `--surface-solid`.
- **Layout per breakpoint:** as Look; the window is desktop only.
- **Motion:** as Motion.
- **Accessibility:** as Accessibility.
- **No `style` attribute.** Colours, spacing, radius, type and motion come only from tokens.
- **Verification viewports:** 900 × 600 and 1440 × 900 (a desktop-only window, drawn at these sizes), dark and light, Reduce transparency and Reduce motion.

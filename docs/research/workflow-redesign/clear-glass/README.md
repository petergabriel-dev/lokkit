Lokkit is a Mac app where you talk to conversations, and each conversation hands work to its own planners and Builds. This system draws it in **clear glass**: transparent panes floating on a quiet field, seen by their lit edges and never frosted. Build every Lokkit screen from these tokens and the components below.

## Content fundamentals

- Write plain, short sentences. Address the user as "you".
- Use sentence case everywhere: "Open review", "Approve Build", "2 need you".
- Lokkit writes every label. Agent-written text (plans, replies, tool output) shows as plain text only: no links, no raw HTML.
- Say states in words, always: "Asking you", "Needs you: tests fail on CI", "Ready to review", "Building · 3/7", "Merged". Colour only repeats the word.
- Name workers by kind and title: "Planner · Session tokens", "Build · Rate limiter".
- Lokkit uses no emoji and no icons. The only glyphs are text arrows: "↓" in the needs-you marker and "▾" on pickers.

## Visual foundations

### The field

- Paint the window with `lk-ambient`: `ambient-base` with two broad radial pools, `ambient-pool-cool` from the top-left and `ambient-pool-glow` from the bottom-right.
- Keep the field quiet. Never put photos, wallpaper, video or a busy gradient behind glass: clear glass shows everything behind it.

### Glass

- Use clear glass for every surface: `glass-fill` for the three columns, the modal's content and buttons, and `glass-fill-strong` for what you act on (the selected conversation, the composer, a text field).
- Give a pane inside a pane (worker rows, plan and note cards, commit cards, the Reply box) `lk-glass--inset`: edge and hairline, no fill, no sheen.
- Keep `blur-glass` at 0. Clear glass is never frosted.
- Make glass visible with its edge, not with blur. Every pane takes a 1px `glass-stroke` hairline and `shadow-glass`, whose inset top line is the lit edge (`glass-edge`). Panes take a faint `glass-sheen` from the top-left corner, except `glass-fill-strong`.
- Use `glass-fill-modal` only for the worker modal and the needs-you bubble, and always over `scrim`.

### Legibility rules for clear glass

1. Glass with text on it sits over the field, or over content dimmed by `scrim`. Never over readable text. A pane that has to sit over content (the needs-you bubble, a menu) is `lk-glass--float`: it carries the field's colour with it.
2. One fill deep. Text sits on at most a column plus one `glass-fill-strong`. Each extra fill lightens the ground: in dark, a third layer drops muted text under 3:1.
3. Content that scrolls under a glass bar fades out before it reaches the bar's text.
4. Content that shows through a pane you read on stays under 1.3:1 against that pane's ground, a primary button behind the modal included. The `scrim` (0.92 dark, 0.30 light) and `glass-fill-modal` (0.84 in light) values are set for that.
5. When the user turns on Reduce transparency, columns, buttons and fields become `surface-solid`, and what you act on (strong, modal and float panes, the selected conversation, a hovered button) becomes `surface-solid-raised`. Inset panes stay clear. Every text token holds 4.5:1 on `surface-solid` and 6.4:1 on `surface-solid-raised`. To show it in a mockup, set `data-transparency="reduced"` on the root.

### Colour

- Conversations carry no colour.
- `planner` (violet) and `build` (green) mark workers only: their chips, their rows' kind word and their modal header. Always beside the word Planner or Build.
- `attention` marks what needs the user: the count on a conversation row, a worker row that is asking, and the "needs you ↓" marker.
- `danger` is for refusals and errors (an Alert, role=alert) and the Discard label. An Alert that waits on the user, such as a sign-in, is `attention`.
- `action` on `on-action` is the one primary button in a view.
- Worst-case contrast, measured on every real ground: a column over the lightest pool, a column plus a strong fill, a button, the modal over a primary button, the bubble, and `surface-solid`:

| Pair | Dark | Light |
|---|---|---|
| `ink` | 7.9:1 | 12.9:1 |
| `ink-muted` | 4.7:1 | 5.2:1 |
| `planner` on `planner-tint` | 4.6:1 | 5.0:1 |
| `build` on `build-tint` | 4.9:1 | 4.8:1 |
| `attention` on `attention-tint` | 5.1:1 | 5.0:1 |
| `danger` | 4.6:1 | 4.7:1 |
| `focus` ring | 5.3:1 | 4.6:1 |
| `control-stroke` | 3.4:1 | 3.4:1 |

### Type

- Use the macOS system font (`sans`) and SF Mono (`mono`). There are no font files.
- Set transcript text in `body`; names, row titles and button labels in `body-strong`; chips, counts, states and times in `caption`; column titles in `title`; the modal title in `heading`; tool lines and output in `code`.
- Use `display` once: the empty project's greeting, "What are we working on?".

### Space, radius, layout

- Lay the window out as three glass columns on the field with `space-2` gutters: Conversations (`size-sidebar`), the selected conversation, and Plans and notes (`size-pane`). The minimum window is 900 × 600.
- Pad columns and cards with `space-4`, rows and controls with `space-3`, and the modal with `space-6`.
- Grow radii with the surface: `radius-pill` for chips, `radius-md` for buttons and conversation rows, `radius-lg` for worker rows and columns, `radius-xl` for the composer and the modal.
- Keep every pointer target at `size-control` (24px) or more. Buttons are `size-button` (28px) high, conversation rows `size-row` (44px).
- The transcript is a Worklog: flat full-width rows split by `glass-stroke` hairlines, prose capped at 88ch, with no bubbles and no avatars. The user's own messages take a 2px `control-stroke` rule on the left.

### Focus, states, motion

- Focus is one ring: 2px solid `focus`, offset 2px, on every control. The composer takes it as a whole.
- Hover raises a pane from `glass-fill` to `glass-fill-strong`. Selection adds `shadow-glass` and the hairline.
- Fade fills over 150ms with `cubic-bezier(0.2, 0, 0, 1)`. Fade the modal in and lift it 8px over 200ms. Under Reduce motion, nothing moves.

## Components

- **GlassSurface:** the clear pane and its three fills.
- **Button:** a glass button, plus the primary, quiet and danger variants.
- **Badge:** a kind (Planner, Build) or a count ("2 need you").
- **ConversationRow:** one conversation in the left column, with its count.
- **WorkerRow:** a planner or Build inside its conversation, with Reply and Approve Build.
- **Composer:** the message box, with its agent and model picker. Bare in an empty project.
- **WorkerModal:** a worker opened for focused work, with tabs and the needs-you bubble.
- **Alert:** something refused or stopped, said in words, with what to do next: `danger`, or `attention` when it waits on the user.

Load `tokens.css`, then `components/bundle.css`, and use the `lk-` classes as each component's guidelines say. The components are plain HTML and CSS, with no script bundle.

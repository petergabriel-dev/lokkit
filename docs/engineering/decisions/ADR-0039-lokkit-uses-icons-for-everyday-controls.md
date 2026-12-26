---
id: ADR-0039
title: Lokkit uses 17 inline icons for everyday controls, each with a name and a tooltip, and keeps words on what matters
status: Active
date: 2026-12-27
readWhen: touching Icon.tsx, adding or changing an icon, an icon-only button or a tooltip, turning a worded button into an icon, or adding an icon package
---

# ADR-0039: Lokkit uses 17 inline icons for everyday controls, each with a name and a tooltip, and keeps words on what matters

## Decision

- **Icons stand for everyday controls:** Attach files, Send, Stop the turn, New conversation, Plans and notes, Close, Remove, Open, Reply and Open its Build. They also stand for an attachment's kind, a tool's kind and a finished tool. This replaces the design README's rule "Lokkit uses no emoji and no icons".
- **There are 17, drawn inline.** `Icon.tsx` holds their paths, from the handoff, with their licences (Lucide, ISC; six from Feather, MIT). No package and no icon font.
- **Every icon-only button has a name and a tooltip.** `IconButton` puts one `name` in `aria-label` and in the tooltip. The tooltip shows after 350 ms under the pointer and on keyboard focus, and Escape hides it without reaching anything else.
- **Words stay on anything that starts, ends, sends work on or can't be undone,** such as Approve Build, Merge, Discard, Resume, End planner, Stop Build and Open review. Send and Stop the turn, in the composer, are the two exceptions.
- **An icon alone never carries a state or an unknown thing.** "running" and "failed" stay words, and a tool Lokkit has no icon for keeps its name in view beside the wrench.
- **There is still no emoji.**

## Why

- **The same few words repeated down the chat:** each worker's row and the composer had their own. An icon takes less room. The project owner chose icons for them in the Lokkit UI handoff.
- **Icons alone are harder to learn,** so a wrong guess may only cost something easy to undo. That is where the line for words lies.
- **A name on each** keeps the window usable by keyboard and VoiceOver, and lets the checks go on finding buttons by name.
- Alternatives considered:
  - Words everywhere, as before: clear, but it keeps the repeated words the owner chose to drop.
  - An icon package: a dependency for 17 small shapes that rarely change.
  - The native `title` as the tooltip: it doesn't show on keyboard focus, and can't be hidden with Escape or moved onto (WCAG 1.4.13).

## Affects

Docs:

- `docs/design/README.md` ("Icons", and the superseded rule above it), `docs/design/components/Icon.md` (which controls), `docs/design/reference/lokkit-ui/README.md` (sections 2 and 4)
- `docs/engineering/conventions.md` (layout, tests), `traps.md` ("Escape with the pointer on an icon still reaches the field")
- `docs/checklists/live-sessions.md` (§33, M6)

Code:

- `src/app/renderer/Icon.tsx`: `Icon`, `IconButton`, `onTooltipKey`; `app.css` (`.icon`, `.button-icon`, `.tooltip`); `tokens.css` (`--size-icon`, `--size-icon-line`, `--size-icon-small`, `--size-button`)
- `Chat.tsx`, `ThreadList.tsx`, `SessionPanel.tsx`, `WorkerModal.tsx`, `Work.tsx`, `PlansPane.tsx` and `AgentPicker.tsx`, which use them

Evidence:

- `Icon.test.ts`; `test/ui/composer/icons.js`: 21 of 21 checks passed in Chromium on 2026-12-27.
- Not yet tried with VoiceOver: M6 in §33 of the live-session checklist hasn't been run.

## Consequences

- Good: titles get more of each row, and a new everyday control needs one path and one name.
- Bad/risk: a new user has to learn the icons or wait for a tooltip.
- Bad/risk: each new icon is copied in by hand, with its licence. More than a handful would be a reason to look at a package again.

## Read when

- touching an icon, an icon-only button, a tooltip, or the words on a button

## Supersedes

- No ADR. It replaces the rule "Lokkit uses no emoji and no icons" in `docs/design/README.md`.

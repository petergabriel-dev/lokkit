---
id: ADR-0027
title: Lokkit draws agent proposals with OpenUI
status: Active
date: 2026-12-16
readWhen: adding, upgrading or removing an @openuidev package or zod; touching Proposal.tsx, jitless.ts or proposalLibrary; letting agents draw UI anywhere else; changing the CSP
---

# ADR-0027: Lokkit draws agent proposals with OpenUI

## Decision

- **Lokkit uses OpenUI's language and React renderer** (M8c, 2026-12-16, the user's choice), pinned exactly: `@openuidev/react-lang` 1.3.0, `@openuidev/lang-core` 1.3.0 and `zod` 4.6.7. They bring `@openuidev/devtools` 0.3.2, `@openuidev/observability` 0.0.4 and `lucide-react` 0.575.0 (ISC). M8c uses them for proposal cards only ([ADR-0026](ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md)).
- **Lokkit's own component library.** `proposalLibrary` in `src/app/main/proposals.ts` defines the six components with `defineComponent` and `createLibrary` from `@openuidev/lang-core`, once: the server builds it with placeholder renderers to parse, and `Proposal.tsx` with its React components to draw. No OpenUI component library (`@openuidev/react-ui`) is installed. `proposals.ts` imports no Node built-in and only types from `policy.ts`, so both processes bundle it.
- **The server parses before anything is shown.** `parseProposal` runs lang-core's `createParser(library.toJSONSchema(), library.root)` and then Lokkit's own checks; the renderer gets only cards the server accepted, as finished strings (`isStreaming={false}`). Before drawing, `proposalParses` checks again; a card that doesn't parse shows its summary.
- **`<Renderer>` draws the card.** Its two wrapper `div`s set inline `position: relative` and `opacity: 1; transition: opacity 0.2s` through the DOM, which `style-src 'self'` allows; the user accepted them on 2026-12-16. Lokkit's components set no `style`. A click goes through `useTriggerAction` to `onAction`, and `proposalAction` checks it.
- **zod never tests for `eval`.** `src/app/renderer/jitless.ts` sets `z.config({ jitless: true })` and is the renderer entry's first import. Without it, zod's `new Function` test is reported as a CSP violation.
- **OpenUI's telemetry is off.** lang-core's `postinstall` reports each install to PostHog unless `OPENUI_TELEMETRY_DISABLED` or `DO_NOT_TRACK` is set. Every process Lokkit starts gets both, without `OPENUI_RUNTIME_TELEMETRY_ENABLED` (`withoutTelemetry` in `policy.ts`), the Build setup command included; the README and dev-workflow tell users to set them for a manual install. The runtime telemetry code in the renderer bundle is opt-in and can't send: the sandboxed page has no `process.env`, and `connect-src 'none'` blocks the request.
- **What a later plan may add, each with its own probes:** agent-drawn UI in any chat (more components in Lokkit's library, still checked by the server); `@openuidev/react-ui` in place of `Chat.tsx`, which may need its own CSP decision (its styles and assets).
- **How to remove OpenUI:** delete `Proposal.tsx` and `jitless.ts`; draw a card from `parseProposal`'s checked actions as plain React buttons; replace `proposalLibrary` and lang-core's parser in `proposals.ts` with a parser for the same five calls; drop the three packages and `withoutTelemetry`'s two variables. The `propose` tool, the log event and the window requests stay as they are.

## Why

- The user wants agents to draw UI in Lokkit, and proposal cards first. OpenUI gives agents a compact language they write well and a React renderer that draws only the components Lokkit defines.
- One library for parse and draw means what the server accepted is what the page shows.
- **Evidence:** the probes in `spike/openui/CHECKLIST.md`, 2026-12-16:
  - **O1 PASS:** the packages install at the pinned versions; `lucide-react` is ISC.
  - **O2 FAIL, kept by the user's decision:** lang-core's `postinstall` sends install telemetry; turned off as above.
  - **O3 PASS** once zod is `jitless` from a module imported first: no CSP violation in a sandboxed Electron window under Lokkit's CSP, no network request.
  - **O4 and O5 PASS:** the parser runs in plain Node and refuses unknown components and arguments; it doesn't flag a root of another component (O5d), so Lokkit checks it.
  - **O6 FAIL on the wrapper `style` attributes, accepted by the user.**
  - **O7 PASS:** a click reaches `onAction` with its type and params.
  - **O8 PASS:** `O8-claude PASS 3/3 valid cards`; `O8-codex PASS 3/3 valid cards`.
  - **Task 8 visual check:** light and dark at four viewports, `violations []`, requests only the page's own three files.
  - **Tests:** `proposals.test.ts` ("proposals.ts imports no Node built-in and only types from policy.ts"); `policy.test.ts` ("every child Lokkit starts has OpenUI's install and runtime telemetry off"); `chat.test.ts` (the card's states); `App.test.ts` (`jitless.ts` first, no `style` in `Proposal.tsx`).

## Rejected

- **Lokkit's own card format and renderer.** Smaller now, but a second format to replace when agents draw other UI.
- **`@openuidev/react-ui` now.** Proposal cards need six components; a full component library would bring styles and assets that need their own CSP review.
- **Allowing `'unsafe-eval'` for zod.** `jitless` makes it unnecessary.
- **Allowing inline styles in general.** Only OpenUI's two wrapper styles are accepted; Lokkit's own components still set none.

## Affects

Docs:

- `docs/engineering/conventions.md` (the inline-style exception, `jitless.ts`)
- `docs/engineering/architecture.md`
- `docs/engineering/traps.md`
- `docs/engineering/dev-workflow.md` and `README.md` (telemetry off for a manual install)
- [ADR-0011](ADR-0011-app-shell-and-ui-stack.md) (the UI stack)

Code:

- `package.json`, `package-lock.json`
- `src/app/main/proposals.ts`
- `src/app/main/policy.ts` (`NO_TELEMETRY`, `withoutTelemetry`), `src/app/main/main.ts`
- `src/app/renderer/Proposal.tsx`, `src/app/renderer/jitless.ts`, `src/app/renderer/main.tsx`
- `spike/openui/`

## Consequences

- Good: agents write cards they get right (O8), and adding a component later is a library change with the same server check.
- Bad/risk: three more runtime packages and their dependencies to keep pinned and probed on upgrade; an upgrade reruns O1 to O8.
- Bad/risk: OpenUI's install telemetry is on by default for anyone who installs without the two variables.
- Bad/risk: the renderer bundle grew (OpenUI and zod); the page still loads only its own files.

## Read when

- adding, upgrading or removing an `@openuidev` package or `zod`
- touching `Proposal.tsx`, `jitless.ts` or `proposalLibrary`
- letting agents draw UI anywhere else, or changing the CSP

## Supersedes

- None. Amends [ADR-0011](ADR-0011-app-shell-and-ui-stack.md) (OpenUI and zod join the UI stack; two OpenUI wrapper styles are allowed under `style-src 'self'`).

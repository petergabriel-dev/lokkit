---
name: grill-with-docs
description: Grilling session that challenges your plan against the existing domain model, sharpens terminology, and updates documentation (CONTEXT.md, ADRs) inline as decisions crystallise. Use when user wants to stress-test a plan against their project's language and documented decisions.
disable-model-invocation: true
---

Interview me relentlessly about every aspect of this plan until we reach a shared understanding. Walk down each branch of the design tree, resolving dependencies between decisions one-by-one. For each question, provide your recommended answer.

Ask the questions one at a time, waiting for feedback on each question before continuing.

If a question can be answered by exploring the codebase, explore the codebase instead.

## Tool mapping

- **Notes:** use Lokkit's `add_notes` tool when it's available for high-confidence session facts; otherwise keep a concise notes list in chat. Chat notes are not repository documentation.
- **Writing docs:** in Discuss and Plan you can't write project files. Propose each `CONTEXT.md` or ADR change as a docs-tagged task in the plan (`[DOCS:<area>]`, and `[DOCS:decisions]` with `[ADR:new]`, `[ADR:update]` or `[ADR:supersede]` for an ADR). In Build, write them as the plan says.

## Domain awareness

During codebase exploration, also look for existing documentation. When the project has `docs/engineering/` (with its ADRs in `docs/engineering/decisions/`), prefer it over `CONTEXT.md` and `docs/adr/`: use its files and its ADR format, and treat the layout below as the fallback.

### File structure

Most repos have a single context:

```
/
├── CONTEXT.md
├── docs/
│   └── adr/
│       ├── 0001-event-sourced-orders.md
│       └── 0002-postgres-for-write-model.md
└── src/
```

If a `CONTEXT-MAP.md` exists at the root, the repo has multiple contexts. The map points to where each one lives:

```
/
├── CONTEXT-MAP.md
├── docs/
│   └── adr/                          ← system-wide decisions
├── src/
│   ├── ordering/
│   │   ├── CONTEXT.md
│   │   └── docs/adr/                 ← context-specific decisions
│   └── billing/
│       ├── CONTEXT.md
│       └── docs/adr/
```

Create files lazily — only when you have something to write, and only where the mode allows (see Tool mapping). If no `CONTEXT.md` exists, create one when the first term is resolved. If no `docs/adr/` exists, create it when the first ADR is needed.

## During the session

### Capture session memory

Use Lokkit's `add_notes` when available; otherwise keep a concise notes list in chat. Capture high-confidence session facts as they emerge:

- `requirement`: requirements the user confirms
- `decision`: decisions made during the grilling session
- `constraint`: constraints that shape the plan
- `question`: unresolved questions that must be answered later
- `implementation`: facts discovered by inspecting the codebase

Do not use notes for ordinary transcript summaries, speculative ideas, or content that belongs directly in `CONTEXT.md` or an ADR. Treat notes as branch/session memory; treat `CONTEXT.md` and ADRs as repository documentation.

When a resolved term or relationship is domain language, update `CONTEXT.md` inline (in Discuss and Plan, add it to the plan's docs task instead). When a decision meets the ADR criteria below, offer an ADR. When something is useful but not yet ready for repo documentation, capture it in notes.

### Challenge against the glossary

When the user uses a term that conflicts with the existing language in `CONTEXT.md`, call it out immediately. "Your glossary defines 'cancellation' as X, but you seem to mean Y — which is it?"

### Sharpen fuzzy language

When the user uses vague or overloaded terms, propose a precise canonical term. "You're saying 'account' — do you mean the Customer or the User? Those are different things."

### Discuss concrete scenarios

When domain relationships are being discussed, stress-test them with specific scenarios. Invent scenarios that probe edge cases and force the user to be precise about the boundaries between concepts.

### Cross-reference with code

When the user states how something works, check whether the code agrees. If you find a contradiction, surface it: "Your code cancels entire Orders, but you just said partial cancellation is possible — which is right?"

### Update CONTEXT.md inline

When a term is resolved, update `CONTEXT.md` right there in Build, or add it to the plan's docs task in Discuss and Plan. Don't batch these up — capture them as they happen. Use the format in [CONTEXT-FORMAT.md](./CONTEXT-FORMAT.md).

Don't couple `CONTEXT.md` to implementation details. Only include terms that are meaningful to domain experts.

### Offer ADRs sparingly

Only offer to create an ADR when all three are true:

1. **Hard to reverse** — the cost of changing your mind later is meaningful
2. **Surprising without context** — a future reader will wonder "why did they do it this way?"
3. **The result of a real trade-off** — there were genuine alternatives and you picked one for specific reasons

If any of the three is missing, skip the ADR. Use the format in [ADR-FORMAT.md](./ADR-FORMAT.md).

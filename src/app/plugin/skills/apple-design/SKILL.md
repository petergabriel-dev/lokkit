---
name: apple-design
description: Apply Apple's principles for direct manipulation, fluid gestures, momentum, interruptibility, and motion restraint to web interfaces.
license: MIT (see ../THIRD_PARTY_NOTICES.md)
---

# Apple Design

Read [references/guide.md](references/guide.md) for gesture, motion, typography, and material guidance. Translate platform ideas to the web deliberately; preserve accessibility, direct control, and current project conventions.

## Lokkit workflow

- **Discuss/Plan:** freeze motion purpose, trigger, semantic token names, gesture behavior, and `prefers-reduced-motion` in the frontend plan; plan a design-docs task that places web-applicable tokens in `docs/design/`.
- **Build:** implement only frozen choices. No unplanned platform styling or taste changes; missing spec -> stop and propose the fix with Lokkit's `propose_plan_change` tool.
- **A read-only review in Discuss:** findings only, especially around gesture control and accessibility.

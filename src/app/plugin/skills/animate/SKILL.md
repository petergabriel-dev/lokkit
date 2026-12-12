---
name: animate
description: Design or implement web animation with deliberate choices about purpose, frequency, properties, easing, interruption, and accessibility. Use when asked to add or refine web motion.
license: MIT (see ../THIRD_PARTY_NOTICES.md)
---

# Animate

Use the build sequence in [references/guide.md](references/guide.md), then consult [references/recipes.md](references/recipes.md) for matching patterns. Prefer existing CSS and project tokens; choose motion only when purpose and frequency justify it.

## Lokkit workflow

- **Discuss/Plan:** recommend motion specs in the frontend plan: meaning/purpose, trigger, semantic token names, and `prefers-reduced-motion`. Plan a design-docs task that adds or updates web-applicable token values in `docs/design/` before component tasks.
- **Build:** implement frozen spec literally. No unplanned motion, taste changes, or new dependencies. Missing or wrong spec -> stop and propose the fix with Lokkit's `propose_plan_change` tool.
- **A read-only review in Discuss:** findings only, checked against spec and accessibility requirements.

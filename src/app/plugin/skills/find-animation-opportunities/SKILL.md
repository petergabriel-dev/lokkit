---
name: find-animation-opportunities
description: Identify rare, high-confidence interface moments that benefit from motion, while rejecting unnecessary animation. Use when asked what could be animated.
license: MIT (see ../THIRD_PARTY_NOTICES.md)
---

# Find Animation Opportunities

Sweep the UI and apply every gate in [references/guide.md](references/guide.md). Report evidence, frequency, purpose, and exact token-backed motion; include rejected candidates. Restraint matters more than count.

## Lokkit workflow

- **Discuss/Plan:** recommend motion specs with meaning, trigger, semantic token names, and `prefers-reduced-motion`; plan a design-docs task that records web-applicable token values in `docs/design/`.
- **Build:** implement only opportunities already frozen in the spec. Otherwise stop and propose the change with Lokkit's `propose_plan_change` tool; do not create standalone plans.
- **A read-only review in Discuss:** findings only, with `file:line` evidence.

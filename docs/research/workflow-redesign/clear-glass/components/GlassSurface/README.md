# GlassSurface

A clear pane: the field shows straight through it, with no blur. You see it by its lit top edge (`shadow-glass`), its hairline (`glass-stroke`) and a faint sheen from the top-left corner (`glass-sheen`).

- **Provide:** a block element with class `lk-glass`, on a parent that paints the field (`lk-ambient`).
- **Variants:** `lk-glass` for columns and free-standing panes; add `lk-glass--inset` for a pane inside a pane (worker rows, cards, the Reply box): edge and hairline only; add `lk-glass--strong` for something you act on (the selected row, the composer, an open Reply box); use `lk-glass--modal` only over `scrim`; use `lk-glass--float` for a pane that sits over content (the needs-you bubble, a menu): it carries the field's colour with it, so nothing reads through behind its text.
- **Do:** float panes on the field with `space-2` gutters; keep what passes behind glass quiet.
- **Don't:** put a pane straight over readable text, add `backdrop-filter` blur, put a fill on a pane inside a pane (use `lk-glass--inset`), or add sheen to `lk-glass--strong`: in dark, stacked fills push muted text under 4.5:1.
- **Reduce transparency:** columns, buttons and fields turn `surface-solid`; strong, modal and float panes, the selected conversation and a hovered button turn `surface-solid-raised`; inset panes stay clear. The system setting does it through `prefers-reduced-transparency`; to show it in a mockup, put `data-transparency="reduced"` on the root.

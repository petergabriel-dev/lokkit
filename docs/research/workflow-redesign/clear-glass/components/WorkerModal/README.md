# WorkerModal

A worker opened for focused work: a large clear-glass modal over the dimmed window. One layer only; the native Approve and Merge confirmations are the only dialogs above it.

- **Provide:** `.lk-scrim` over the window, holding `<section class="lk-glass lk-glass--modal lk-modal" role="dialog" aria-modal="true">` with a head, `.lk-tabs` (role=tablist) and `.lk-modal__body`.
- **Head:** the kind Badge, the title in `heading`, the state in words; on the right, the quiet "2 others need you" button (counted across all conversations) and, for a Build, Stop, Resume and Discard.
- **Tabs:** Planner: Chat · Plan · Notes. Build: Chat · Plan & tasks · Review. "Open review" on a Build row opens on Review.
- **Others need you:** the count opens `.lk-bubble` in `lk-glass--float` (it sits over the modal's content), a list that only informs; it never switches workers. Switching means closing the modal and picking another worker.
- **Close:** Esc or Close returns to the conversation where the user was.
- **Legibility:** what shows through the modal is dimmed by `scrim` to under 1.3:1 against the modal's ground, so it never competes with the modal's text. Cards inside the modal (commits, notes, a question) are `lk-glass--inset`.

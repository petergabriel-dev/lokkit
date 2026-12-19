# WorkerRow

A planner or Build inside its conversation's transcript: one live row that updates in place and moves to the end only when it starts needing the user.

- **Provide:** `<article class="lk-glass lk-glass--inset lk-worker">` (it sits inside the conversation's column, so it takes no fill of its own) with a head (kind Badge, `.lk-worker__title`, `.lk-worker__state` in words), an optional body line, and actions.
- **Needs you:** add `lk-worker--needs`: the state word turns `attention` and the edge turns `attention`. The state always says what is needed: "Asking you", "Needs you: <reason>", "Build requested", "Ready to review".
- **Reply:** the Reply button opens `.lk-reply` (also `lk-glass--inset`) under the head, labelled "Reply to Planner · <title>" or "Reply to Build · <title>". It sends to that worker's own session, never through the conversation.
- **Approve Build:** on a planner's row that requested one, with its agent, model and effort, as the one primary button.
- **Answered:** add `lk-worker--answered`; the state reads "Answered" and the row stops moving.
- **Click:** the row's Open button opens the WorkerModal.

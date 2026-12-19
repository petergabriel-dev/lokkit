# ConversationRow

One conversation in the left column: its name, a meta line, and a count when any of its workers needs the user.

- **Provide:** `<button class="lk-conv">` holding `.lk-conv__name`, `.lk-conv__meta` and, only when the count is above zero, `.lk-conv__count` with an attention Badge. Set `aria-current="true"` on the selected row.
- **Meta line:** the agent and model, or "Editing" while this conversation holds the checkout claim.
- **Past conversations:** add `lk-conv--past`; the meta line says "Ended".
- **Height:** `size-row` (44px). The selected row is `glass-fill-strong` with `shadow-glass`; others are bare until hover.
- **Don't:** colour a conversation, or show planners and Builds as rows here: they live inside their conversation.

# Composer

Where the user writes to a conversation, or, in an empty project, starts one. Docked at the foot of the centre column; centred under the greeting when the project is empty.

- **Provide:** `<form class="lk-glass lk-glass--strong lk-composer">` with a `.lk-composer__field` textarea and a `.lk-composer__bar` holding the agent picker (`.lk-picker`, "Claude Code · Opus ▾", starting on the project's default) and the primary Send button.
- **Empty project:** show `display` "What are we working on?" above it. Nothing exists until the first message is sent; then the conversation appears in the left list.
- **Keys:** Enter sends; Shift+Enter adds a line. The field grows to `size-composer-max`, then scrolls.
- **Focus:** the whole composer takes the focus ring (`:focus-within`).

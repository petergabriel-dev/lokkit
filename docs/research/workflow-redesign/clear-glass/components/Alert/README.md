# Alert

Something was refused or can't go on: a merge that was refused, an agent that isn't signed in, a merge waiting for the checkout. Lokkit writes it; it says what happened first, then what to do.

- **Provide:** `<div class="lk-alert" role="alert">` with `.lk-alert__title` (one sentence, in words), a plain line saying what to do, and optionally `.lk-alert__list` (files, in mono) and `.lk-alert__actions`.
- **Variants:** `lk-alert` (`danger`) for a refusal or an error; add `lk-alert--attention` when it waits on the user and one action clears it (Sign in…), or when work is only waiting (a merge waiting for the checkout).
- **Where:** in the place the action was taken: a refused merge in the Build's Review tab, a signed-out agent at the end of its conversation. Never as a toast.
- **Do:** say "Nothing was changed" when that's true; name files and conversations.
- **Don't:** use colour alone, or stack two alerts. One primary button at most.

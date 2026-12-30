# Rule changes for Git, approved by Peter

> **Approved** (Peter, 2026-12-30, "Approve all of it"), including commits by a conversation when asked. Copy the wording into `invariants.md` as it is. Parts 1 and 2 of the handoff change no rule.

Four of the ten rules in `invariants.md` need new words: 1, 4, 5 and 10. The other six stay as they are.

In short: Lokkit may switch branches, commit any file you tick, pull and push. It does so only when you click it, or when your own message asks a conversation for it.

## Rule 1: what an agent can ask Lokkit for

Nothing is taken out. **Add** before "When the Gmail connector sends, replies or forwards":

> "In the turn of a message the user sent to it in Lokkit's window, a conversation's agent may ask Lokkit to switch the project folder to another branch, make a branch, commit, pull or push, only when that message asks for it. None of these is an order: none approves or merges a Build. When open work would have to wait for the branch being left, the switch needs the user's click on its card. No planner and no Build can ask for any of this."

## Rule 4: what gets committed, pulled and pushed

**Now:** "Lokkit commits a conversation's edits only when the user clicks Commit on its offer: exactly the offer's files that are still uncommitted, with the message shown at the click, on the branch checked out. Agents still never commit. Commit, like merge and docs setup, waits while a conversation holds the checkout claim, and Lokkit holds the checkout while it commits, merges or sets up docs."

**New:** "Lokkit commits files in the project folder only when the user clicks Commit, on a conversation's offer or in Git, or when the user's message asks a conversation for it: exactly the files that were offered, ticked or asked for and are still uncommitted, on the branch checked out. A click commits with the message shown at the click. Lokkit never commits an agent settings file there. Agents still never commit. Lokkit pulls and pushes only when the user clicks it or the user's message asks for it. A push sends one branch, is never forced, and never follows a merge by itself. A pull that would conflict changes nothing. When the user asks a conversation to fix such a conflict, it does so in a folder of its own, and the result reaches the branch only when the user clicks Commit. Commit, switch and pull, like merge and docs setup, wait while a conversation holds the checkout claim, and Lokkit holds the checkout while it does any of them."

## Rule 5: who works in which folder

**Add** after "runs the tests there.":

> "A pull that conflicts gets a worktree of its own, where only the conversation the user asked fixes it."

## Rule 10: which clicks have a second dialog

**Now:** "Approving a connection change in the chat, approving a split, and sending an email, take one click on their card, with no second dialog. Lokkit builds the card from the exact change, split or message it holds, and the click names only the card."

**New:** "Approving a connection change in the chat, approving a split, switching branches on a card, and sending an email, take one click on their card, with no second dialog. Lokkit builds the card from the exact change, split, switch or message it holds, and the click names only the card. In Git, committing, pulling and pushing take one click, with no second dialog, and so does switching, unless open work would have to wait."

## What you give up

- **You can commit work that no agent checked.** Today Lokkit commits only files that an agent changed and offered. In Git you can tick anything, including a half-finished edit or a file with a password in it. You see each file and its changes first, but nothing else checks them.
- **A push can't be taken back.** Until now everything Lokkit did stayed on your Mac. Once pushed, others may already have it.
- **Lokkit can't tell what you meant.** It knows that you sent a message, not that the message asked for a push. If the agent misreads you, the push has happened. The chat shows a line with your own words for each one.
- **Lokkit doesn't run your git hooks.** That is so today, and it now matters for pushes: a check you set up to run before a push is skipped. Projects with Git LFS can't push from Lokkit at all, because LFS sends its files in that hook.

## What doesn't change

- Merging a Build works as it does now, with the same review, checks and orders. A finished Build merges only into the branch it came from, and only when that branch has nothing uncommitted.
- Agents never run commit, push or switch themselves. They ask Lokkit. Nothing stops an agent that ignores this, as today.
- Planners and Builds can't switch, commit in your project folder, pull or push.
- No force push, no deleting of branches, no rewriting of history.

## One thing that wasn't in the drawing

The drawing shows a conversation that switches, pulls and pushes when you ask. The wording above also lets it **commit** when you ask, as in "commit this and push". Without that it would have to refuse half of that sentence. Peter was told this on the approval card and approved it.

---
id: ADR-0032
title: A conversation offers to commit its own edits, and Lokkit commits them only on the user's click
status: Active
date: 2026-12-20
readWhen: touching commit offers (offers.ts, the CommitOffer card, Offer.tsx), the checkout claim's snapshot or release, git's fingerprint or commitOffer, offer:commit or offer:decline, the merge refusal for uncommitted changes, or state.json's offers
---

# ADR-0032: A conversation offers to commit its own edits, and Lokkit commits them only on the user's click

## Decision

- **The offer is a card.** After a turn that changed files, the conversation shows one card through `propose` with one `CommitOffer(files, message)` action, allowed only in a conversation and only alone on its card ([ADR-0026](ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md)). The agent writes the files and the message. Only the user's Commit commits; no tool commits ([invariant 1](../invariants.md)).
- **Lokkit checks the files against the claim.** When Lokkit grants a conversation the checkout claim ([ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md)), it fingerprints the checkout's uncommitted files (status letters and blob hash) before `claim_checkout` answers. A file counts as changed during the claim only if it is uncommitted and its fingerprint is new or different. Lokkit keeps only listed files that changed during the claim, are repository-relative with no `..`, no leading `/`, no NUL or newline, aren't agent settings files, and are still uncommitted; it tells the agent which it dropped and why.
- **A late offer.** At the claim's release Lokkit keeps, in memory, the files that changed during it, until that conversation's next claim. A CommitOffer in a later turn may list those files if they are still uncommitted with the same fingerprint. Memory only: a restart loses them.
- **No card, a notice.** When a claim ends with files changed and no offer made, Lokkit adds an info notice to the conversation: "Changed with no commit offer: <files>. Ask for one, or commit them with git." No message to the agent and no extra turn.
- **Offers are saved.** `state.json` version 6 holds a project's offers: conversation, files, message, state (offered, declined, committed or empty), the commit, and the files other commits took. At most 500 are kept; past that the oldest committed or empty offer goes. Offers are independent, one per card, including several from one conversation.
- **The shared-file rule.** A file in two open offers goes in with the first commit; the other offer records it and says "<file> already went in with <conversation>'s commit <sha7>." An offer with nothing left reads "Nothing left to commit".
- **The card.** The message is editable; Commit commits the field's text. Not now is saved as declined and leaves a single Commit. No native confirmation: the card shows the files and message, and the click is the approval.
- **Committing.** Commit waits for any claim, as merge and docs setup do, with Cancel, and Lokkit holds the checkout while it commits. It commits only the offer's remaining files that are still uncommitted (`git commit --only`, literal pathspecs) on the branch checked out, with the trailer `Lokkit-Conversation: <id>`. It refuses a detached HEAD or a missing git identity and writes nothing then.
- **A refused merge lists the offers.** A merge refused for uncommitted changes lists every open offer with its own Commit, the same offers as the cards, and the files in no offer, which the user commits with git. Committing moves the branch, so the next merge is a merge commit, "Merge Build: <title>".

## Why

- The user wanted a conversation's small edits to reach git without leaving Lokkit, while keeping the click as the only gate (decided 2026-12-20, `/pi-discuss` and `/pi-plan` for M10c).
- The agent knows what it meant to change and can say why in the message. The claim is the only time one conversation edits alone, so checking its list against the claim keeps it from sweeping in another conversation's files or older changes.
- Alternatives considered: Lokkit computing the files alone (rejected by the user in favour of the agent's list, kept as the check); the agent's list unchecked (it could commit files it never touched); offers in memory only (lost on every restart); a native confirmation for each commit (a dialog for every small edit).

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1, 4 and 10)
- `docs/design/components/Chat.md` ("M10c: CommitOfferCard"), `docs/design/components/BuildReview.md` ("M10c: merge refused with the open offers")

Code:

- Filled in when M10c's tasks land.

## Consequences

- Good: a small edit goes from a conversation to a commit in one click, and a refused merge can be cleared from the review.
- Good: the agent can't commit, and can't get a file into an offer that didn't change during its claim.
- Bad/risk: an agent that claims and edits in the same message may edit before the snapshot, and that file drops from its offer; the prompt tells it to claim alone and wait.
- Bad/risk: a file the user edits by hand during a claim counts as the conversation's change.
- Bad/risk: `state.json` version 6 is refused by older builds; back up first.

## Read when

- touching commit offers, the claim's snapshot or release, git's fingerprint or commitOffer, the offer window requests, the merge refusal for uncommitted changes, or `state.json`'s offers

## Supersedes

- None. Amends [ADR-0026](ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md) and [ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md); reverses ADR-0031's "Lokkit still never commits a conversation's changes".

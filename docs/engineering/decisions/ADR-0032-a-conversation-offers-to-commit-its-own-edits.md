---
id: ADR-0032
title: A conversation offers to commit its own edits, and Lokkit commits them only on the user's click
status: Active
date: 2026-12-20
readWhen: touching commit offers (offers.ts, the CommitOffer card, Offer.tsx), the checkout claim's snapshot or release, git's fingerprint or commitOffer, offer:commit or offer:decline, the merge refusal for uncommitted changes, what a repeated or overlapping offer does, or state.json's offers
---

# ADR-0032: A conversation offers to commit its own edits, and Lokkit commits them only on the user's click

## Decision

- **The offer is a card.** After a turn that changed files, the conversation shows one card through `propose` with one `CommitOffer(files, message)` action, allowed only in a conversation and only alone on its card ([ADR-0026](ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md)). The agent writes the files and the message. Only the user's Commit commits; no tool commits ([invariant 1](../invariants.md)).
- **Lokkit checks the files against the claim.** When Lokkit grants a conversation the checkout claim ([ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md)), it fingerprints the checkout's uncommitted files (status letters and a SHA-1 of each file's content) before `claim_checkout` answers. A file counts as changed during the claim only if it is uncommitted and its fingerprint is new or different. Lokkit keeps only listed files that changed during the claim, are repository-relative with no `..`, no leading `/`, no NUL or newline, aren't agent settings files, and are still uncommitted; it tells the agent which it dropped and why.
- **A late offer.** At the claim's release Lokkit keeps, in memory, the files that changed during it, until that conversation's next claim. A CommitOffer in a later turn may list those files if they are still uncommitted with the same fingerprint. Memory only: a restart loses them.
- **No card, a notice.** When a claim ends with files changed and no offer made, Lokkit adds an info notice to the conversation: "Changed with no commit offer: <files>. Ask for one, or commit them with git." No message to the agent and no extra turn.
- **Offers are saved.** `state.json` version 6 holds a project's offers: conversation, files, message, state (offered, declined, committed or empty), the commit, and the files other commits took. At most 500 are kept; past that the oldest committed or empty offer goes. Offers are independent, one per card, including several from one conversation.
- **The shared-file rule.** A file in two open offers goes in with the first commit; the other offer records it and says "<file> already went in with <conversation>'s commit <sha7>." An offer with nothing left reads "Nothing left to commit".
- **The card.** The message is editable; Commit commits the field's text. Not now is saved as declined and leaves a single Commit. No native confirmation: the card shows the files and message, and the click is the approval.
- **Committing.** Commit waits for any claim, as merge and docs setup do, with Cancel, and Lokkit holds the checkout while it commits. It commits only the offer's remaining files that are still uncommitted (`git commit --only`, literal pathspecs) on the branch checked out, with the trailer `Lokkit-Conversation: <id>`. It refuses a detached HEAD or a missing git identity and writes nothing then.
- **A refused merge lists the offers.** A merge refused for uncommitted changes lists every open offer with its own Commit, the same offers as the cards, and the files in no offer, which the user commits with git. Committing moves the branch, so the next merge is a merge commit, "Merge Build: <title>".

**Amended for L25 (2026-12-22; the §28 fixes, approved by the user with their plan):** offers were independent, so a repeat made a second card for the same files, and a file committed with git kept its Commit. Offers now follow the checkout:

- **One open offer per file and conversation.** A file the conversation already has in an open offer (offered or declined) updates that offer, which keeps its id, place, state and other files. It takes the new message only when the repeat covers everything it has left. Only the files in no open offer of that conversation make a new offer, so an open offer never gains a file. The repeat is a line, "Offered again: <files>." with Show offer, not a second card.
- **Conversations stay independent.** Two conversations may each hold an open offer of one file; the shared-file rule above settles it at the first commit.
- **A clean file is retired for good.** A file no longer uncommitted (committed with git, or put back) leaves the offer, and a later edit of it needs a new offer. With nothing left the offer reads "Nothing left to commit" and has no button.
- **A Commit is only for contents the user could check.** The offer saves what each file held. Under Lokkit's hold the files are read again; if one holds neither what was offered when the user clicked nor what the last refused Commit saw, nothing is committed, the card names the file, and the next Commit is for what was there then. Staging a file is no change. An offer from before this counts as changed once.
- **When Lokkit looks:** when the project's window opens it, at a fresh claim and at a claim's release, when a merge is refused for uncommitted changes, and under a Commit. During a claim, opening and a refused merge leave the offers to that claim's release. It doesn't look in between: a file committed with git keeps its Commit until one of these.
- **The approval is unchanged.** Only the user's Commit commits, for that offer's files only. Updating, retiring and refusing never commit, and no tool reaches any of them except by offering ([invariants 1 and 4](../invariants.md)).

## Why

- The user wanted a conversation's small edits to reach git without leaving Lokkit, while keeping the click as the only gate (decided 2026-12-20, `/pi-discuss` and `/pi-plan` for M10c).
- The agent knows what it meant to change and can say why in the message. The claim is the only time one conversation edits alone, so checking its list against the claim keeps it from sweeping in another conversation's files or older changes.
- Alternatives considered: Lokkit computing the files alone (rejected by the user in favour of the agent's list, kept as the check); the agent's list unchecked (it could commit files it never touched); offers in memory only (lost on every restart); a native confirmation for each commit (a dialog for every small edit).
- L25: the live run of 2026-12-22 showed two cards for the same files, a refusal that listed a file twice, and a Commit left on files already committed with git. A Commit that took whatever a file held by then would commit contents the user never saw.

## Affects

Docs:

- `docs/engineering/invariants.md` (rules 1, 4 and 10)
- `docs/design/components/Chat.md` ("M10c: CommitOfferCard"), `docs/design/components/BuildReview.md` ("M10c: merge refused with the open offers")
- `docs/engineering/architecture.md` ("Commit offers (built in M10c)"), `conventions.md`, `traps.md` (the three M10c traps), `dev-workflow.md` ("State version 6")
- `docs/roadmap.md` (M10c), `docs/checklists/live-sessions.md` (§23, CM1–CM12)

Code:

- `src/app/main/offers.ts`: the snapshot at a fresh claim, the diff at release, the notice, the late offer, and `commit` under Lokkit's hold.
- `src/app/main/git.ts`: `fingerprint` and `commitOffer`.
- `src/app/main/store.ts`: `state.json` version 6, `addOffer`, `declineOffer`, `recordCommit`, `recordEmpty`, `isOfferPath`, `offerMessage`.
- `src/app/main/sessions.ts`: `claim`'s `fresh`, `SessionEvents.released`, `holds`, `notice`, and the commit's wait (`{ offer }`).
- `src/app/main/proposals.ts` (`CommitOffer`), `tools.ts` (`propose` saves the offer; `claim_checkout` awaits the snapshot), `api.ts` (`offer:commit`, `offer:decline`, the project state's `offers`), `policy.ts` (`OfferView`, the parsers, `CHECKOUT_COMMIT`), `src/app/preload/preload.ts`.
- `src/app/main/builds.ts`: the merge refused for uncommitted changes, `UNCOMMITTED_REFUSAL` with `uncommitted: true`.
- `src/app/renderer/Offer.tsx` (`CommitOfferCard`, `OfferRow`, `MergeRefusedOffers`), `Chat.tsx`, `chat.ts`, `BuildReview.tsx`, `SessionPanel.tsx`, `App.tsx`, `labels.ts` (`offerWait`), `app.css`.
- `src/app/prompts/home.md`: claim alone and wait; one CommitOffer after a turn that changed files; never commit.

Evidence:

- `offers.test.ts`: every "M10c T5" test, against real git with fake sessions.
- `git.test.ts`: "M10c T4: fingerprint of 1,000 files under 500 ms"; "M10c T4: commitOffer commits only the paths given and still changed, leaves other staged and unstaged files alone, and refuses detached HEAD and no identity with nothing written".
- `store.test.ts`: "M10c T3: version 6 adds offers; every older version migrates; a bad offer refuses the file"; "M10c T3: recordCommit marks taken files on the other open offers in one write".
- `api.test.ts`: "M10c T6: offer:commit and offer:decline refuse a bad payload and a missing project; the state names each offer's conversation; Not now keeps the offer, Commit commits it".
- `App.test.ts`: "M10c T8: a merge refused for uncommitted changes lists the open offers with Commit, the files in no offer, and, once all went in, Merge again; other refusals as today".
- The invariants' rules 1, 4 and 10 name the rest.
- L25, `offers.test.ts`: "L25: a repeat updates the conversation's open offer, a partial overlap offers only the new files, and no open offer gains a file"; "L25: two conversations keep their own offers of one file, after a restart too"; "L25: a file committed with git or put back is retired for good, at open, at a claim and under Commit; staging is no change"; "L25: a change while Commit waits, even one offered again, commits nothing; the next Commit is for what was there then; one from before this counts as changed"; "L25: a double click makes one commit; a file that became a folder is never committed for its offer; an offer isn't checked while the checkout is held".
- L25, `store.test.ts`: "L25: offers from before the fix that list a file twice are reconciled: the newest keeps it, in one write, and none when nothing changes". `chat.test.ts`: "L25: the card names changed and clean files, and an offer with no file left has no button, whatever its saved state"; "L25: a file offered again is one muted line with Show offer in place of a second card, live and replayed; the card is drawn once".
- Live: §23 of the live-session checklist, run on 2026-12-22 (its findings are in §28); L25 in the app on 2026-12-23 (§28.2, LV5).

## Consequences

- Good: a small edit goes from a conversation to a commit in one click, and a refused merge can be cleared from the review.
- Good: the agent can't commit, and can't get a file into an offer that didn't change during its claim.
- Bad/risk: an agent that claims and edits in the same message may edit before the snapshot, and that file drops from its offer; the prompt tells it to claim alone and wait.
- Bad/risk: a file the user edits by hand during a claim counts as the conversation's change.
- Bad/risk: `state.json` version 6 is refused by older builds; back up first. L25 adds optional keys to an offer (`prints`, `changed`, `clean`) and keeps version 6.
- Good (L25): a file has one Commit per conversation, and a Commit never takes contents that changed unseen.
- Bad/risk (L25): a file committed with git keeps its Commit until Lokkit next looks; pressing it commits nothing and settles the card.

## Read when

- touching commit offers, the claim's snapshot or release, git's fingerprint or commitOffer, the offer window requests, the merge refusal for uncommitted changes, or `state.json`'s offers

## Supersedes

- None. Amends [ADR-0026](ADR-0026-agents-propose-next-steps-as-cards-and-only-a-click-acts.md) and [ADR-0031](ADR-0031-conversations-and-the-checkout-claim.md); replaces ADR-0031's "Users still commit conversation edits themselves" (they still may, with git).

// Commit offers (M10c, ADR-0032): a conversation offers to commit its own edits, and Lokkit commits
// them only on the user's Commit (invariant 4). The agent names the files; Lokkit keeps only those that
// changed during the conversation's claim of the checkout (invariant 5), which it fingerprints when it
// grants the claim, before claim_checkout answers. No tool reaches `commit`: only the window's
// offer:commit does (invariant 1). Runs no git itself: git.ts does. Snapshots and each conversation's
// last-claim changes live in memory only, so a restart loses them.
import { isAgentSettings, type Git } from "./git.ts";
import type { CheckoutWait } from "./policy.ts";
import { isOfferPath, offerMessage, StoreError, type OfferRecord, type Store } from "./store.ts";

type Prints = Map<string, string>;

/** The parts of Sessions an offer needs: the checkout's wait, a notice, and whether a conversation holds its claim. */
export interface OfferSessions {
	waitForCheckout(project: string, what: CheckoutWait, owner: number): Promise<(() => void) | undefined>;
	notice(id: string, text: string): void;
	holds(id: string): boolean;
}

export interface OffersOptions {
	store: Pick<Store, "snapshot" | "addOffer" | "recordCommit" | "recordEmpty">;
	git: Pick<Git, "fingerprint" | "commitOffer">;
	sessions: OfferSessions;
}

export type CommitResult = { ok: true; offer: OfferRecord } | { ok: false; error: string; canceled?: true };

/** A claim in progress: the checkout as it was when Lokkit granted it, or why Lokkit couldn't read it. */
interface Claim {
	project: string;
	before?: Prints;
	error?: string;
	offered: boolean;
}

/** At most this many files are named in the no-offer notice; the rest are counted. */
const NOTICE_FILES = 10;

/**
 * Files changed between two fingerprints: uncommitted now, with a print that is new or different. A
 * file that became clean doesn't count, so another commit can't be taken for this conversation's change.
 */
export function changedFiles(before: Prints, after: Prints): Prints {
	return new Map([...after].filter(([path, print]) => before.get(path) !== print));
}

export function noOfferNotice(files: readonly string[]): string {
	const shown = files.slice(0, NOTICE_FILES).join(", ");
	const more = files.length > NOTICE_FILES ? ` and ${files.length - NOTICE_FILES} more` : "";
	return `Changed with no commit offer: ${shown}${more}. Ask for one, or commit them with git.`;
}

export class Offers {
	readonly #o: OffersOptions;
	/** Claims in progress, by conversation. */
	readonly #claims = new Map<string, Claim>();
	/** Each conversation's last finished claim: the files it changed, with their prints at release. */
	readonly #last = new Map<string, { project: string; changed: Prints }>();

	constructor(options: OffersOptions) {
		this.#o = options;
	}

	/** A fresh claim: fingerprint the checkout. Awaited before claim_checkout answers, so the agent hasn't edited yet. */
	async claimed(project: string, id: string): Promise<void> {
		this.#last.delete(id);
		const claim: Claim = { project, offered: false };
		this.#claims.set(id, claim);
		try {
			claim.before = await this.#o.git.fingerprint(project);
		} catch (error) {
			claim.error = describe(error);
		}
	}

	/** The claim ended: keep what changed during it, and say so when no offer was made. */
	async released(project: string, id: string): Promise<void> {
		const claim = this.#claims.get(id);
		if (!claim || claim.project !== project) return;
		this.#claims.delete(id);
		if (!claim.before) return;
		let after: Prints;
		try {
			after = await this.#o.git.fingerprint(project);
		} catch {
			return;
		}
		// A newer claim by the same conversation started meanwhile: its own record wins.
		if (this.#claims.has(id)) return;
		const changed = changedFiles(claim.before, after);
		this.#last.set(id, { project, changed });
		if (changed.size && !claim.offered) this.#o.sessions.notice(id, noOfferNotice([...changed.keys()]));
	}

	/**
	 * A conversation's CommitOffer: keeps the listed files that changed during its claim (this one, or
	 * its last finished one when they're still as it left them), saves the offer, and says which files it
	 * dropped and why. Throws a StoreError, with nothing saved, when none is left.
	 */
	async offer(project: string, id: string, files: readonly unknown[], message: string): Promise<{ offer: OfferRecord; dropped: { path: string; reason: string }[] }> {
		const text = offerMessage(message);
		const claim = this.#claims.get(id);
		const current = claim?.project === project && this.#o.sessions.holds(id) ? claim : undefined;
		const last = this.#last.get(id);
		if (current && !current.before) throw new StoreError(`Lokkit couldn't record the checkout when you claimed it${current.error ? ` (${current.error})` : ""}, so it can't offer a commit for this claim. The user can commit these files with git.`);
		if (!current && last?.project !== project) throw new StoreError("Lokkit has no change of yours to offer: claim the checkout and make the change, then offer to commit it in the same turn.");
		let now: Prints;
		try {
			now = await this.#o.git.fingerprint(project);
		} catch (error) {
			throw new StoreError(`Lokkit couldn't read the checkout: ${describe(error)}`);
		}
		const candidates = current ? changedFiles(current.before!, now) : new Map([...last!.changed].filter(([path, print]) => now.get(path) === print));
		const kept: string[] = [];
		const dropped: { path: string; reason: string }[] = [];
		for (const file of files) {
			const path = String(file);
			if (!isOfferPath(file)) dropped.push({ path: path.slice(0, 200), reason: "it isn't a path inside the project" });
			else if (isAgentSettings(file)) dropped.push({ path, reason: "it's an agent settings file, which Lokkit never commits" });
			else if (!candidates.has(file)) dropped.push({ path, reason: current ? "it didn't change during your claim of the checkout" : "it isn't as your last claim left it, or it's already committed" });
			else if (!kept.includes(file)) kept.push(file);
		}
		if (!kept.length) throw new StoreError(`None of those files can be offered: ${dropped.map((d) => `${d.path} (${d.reason})`).join("; ")}.`);
		const offer = this.#o.store.addOffer(project, id, kept, text);
		if (current) current.offered = true;
		return { offer, dropped };
	}

	/**
	 * The user's Commit, from the card or the merge refusal: waits for any claim, then, under Lokkit's
	 * hold, commits the offer's files no other commit took, with the message the card showed. Released in finally.
	 */
	async commit(owner: number, project: string, id: string, message: string): Promise<CommitResult> {
		let text: string;
		try {
			text = offerMessage(message);
			this.#open(project, id);
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
		const release = await this.#o.sessions.waitForCheckout(project, { offer: id }, owner);
		if (!release) return { ok: false, error: "Canceled.", canceled: true };
		try {
			const offer = this.#open(project, id);
			const remaining = offer.files.filter((path) => !offer.taken.some((t) => t.path === path));
			const done = await this.#o.git.commitOffer(project, remaining, `${text}\n\nLokkit-Conversation: ${offer.conversation}\n`);
			if (done === null) return { ok: true, offer: this.#o.store.recordEmpty(project, id) };
			if ("refused" in done) return { ok: false, error: done.refused };
			return { ok: true, offer: this.#o.store.recordCommit(project, id, done) };
		} catch (error) {
			return { ok: false, error: errorText(error) };
		} finally {
			release();
		}
	}

	#open(project: string, id: string): OfferRecord {
		const offer = this.#o.store.snapshot(project).offers?.find((o) => o.id === id);
		if (!offer) throw new StoreError("That commit offer is no longer kept.");
		if (offer.state === "committed") throw new StoreError("That offer is already committed.");
		if (offer.state === "empty") throw new StoreError("That offer has nothing left to commit.");
		return offer;
	}
}

function describe(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function errorText(error: unknown): string {
	return error instanceof StoreError ? error.message : `Lokkit couldn't commit: ${describe(error)}`;
}

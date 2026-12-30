// Commit offers (M10c, ADR-0032): a conversation offers to commit its own edits, and Lokkit commits
// them only on the user's Commit (invariant 4). The agent names the files; Lokkit keeps only those that
// changed during the conversation's claim of the checkout (invariant 5), which it fingerprints when it
// grants the claim, before claim_checkout answers. No tool reaches `commit`: only the window's
// offer:commit does (invariant 1). Runs no git itself: git.ts does. Snapshots and each conversation's
// last-claim changes live in memory only, so a restart loses them.
// L25: offers follow the checkout. A repeat updates the conversation's open offer; a file committed elsewhere
// or put back is retired; and a Commit is only for contents the user could have checked.
import { contentOfPrint, isAgentSettings, type Git } from "./git.ts";
import type { CheckoutView, CheckoutWait } from "./policy.ts";
import { isOfferPath, isOpenOffer, offerLeft, offerMessage, StoreError, type OfferRecord, type SavedOffer, type Store } from "./store.ts";

type Prints = Map<string, string>;

/** The parts of Sessions an offer needs: the checkout's wait, a notice, and whether a conversation holds its claim. */
export interface OfferSessions {
	waitForCheckout(project: string, what: CheckoutWait, owner: number): Promise<(() => void) | undefined>;
	notice(id: string, text: string): void;
	holds(id: string): boolean;
	checkout(project: string): Pick<CheckoutView, "holder">;
}

export interface OffersOptions {
	store: Pick<Store, "snapshot" | "addOffer" | "reconcileOffers" | "recordChecked" | "recordCommit" | "recordEmpty">;
	git: Pick<Git, "fingerprint" | "commitOffer">;
	sessions: OfferSessions;
}

export type CommitResult = { ok: true; offer: OfferRecord } | { ok: false; error: string; canceled?: true };

/** A Commit whose files aren't what was offered, nor what the last such refusal saw (Chat.md, "CommitOfferCard", L25). */
export const OFFER_CHANGED = "Nothing was committed: files changed after this offer. Check them, then press Commit again.";

/** A claim in progress: the checkout as it was when Lokkit granted it, or why Lokkit couldn't read it. */
interface Claim {
	project: string;
	before?: Prints;
	error?: string;
	offered: boolean;
	/** Lokkit moves the folder under this claim: settles once `before` counts what that did. */
	moving?: Promise<void>;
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

/**
 * What a claim found (`before`), after Lokkit moved the folder from one fingerprint to another: a file the move touched is
 * as the move left it, one the conversation had edited stays its change, and any other stays as the claim found it.
 * git's letters for an untouched file can change with the branch.
 */
export function afterMove(before: Prints, from: Prints, to: Prints): Prints {
	const next: Prints = new Map();
	for (const [path, print] of to) {
		const was = from.get(path), found = before.get(path);
		const touched = was === undefined || contentOfPrint(was) !== contentOfPrint(print);
		if (touched || found === was) next.set(path, print);
		else if (found !== undefined) next.set(path, found);
	}
	return next;
}

export function noOfferNotice(files: readonly string[]): string {
	const shown = files.slice(0, NOTICE_FILES).join(", ");
	const more = files.length > NOTICE_FILES ? ` and ${files.length - NOTICE_FILES} more` : "";
	return `Changed with no commit offer: ${shown}${more}. Ask for one, or commit them with git.`;
}

const contentsOf = (prints: Prints): Map<string, string> => new Map([...prints].map(([path, print]) => [path, contentOfPrint(print)]));

export class Offers {
	readonly #o: OffersOptions;
	/** Claims in progress, by conversation. */
	readonly #claims = new Map<string, Claim>();
	/** Each conversation's last finished claim: the files it changed, with their prints at release. */
	readonly #last = new Map<string, { project: string; changed: Prints }>();
	/** Commits asked for and not answered: a second click on the same offer gets the first one's answer. */
	readonly #committing = new Map<string, Promise<CommitResult>>();
	/** Offers saved so far. A checkout read before the last one can't say what that offer's files hold. */
	#saves = 0;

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
			return;
		}
		// Before the agent's first edit: a file committed with git since its offer is retired, so a new edit gets a new offer.
		this.#save(project, claim.before);
	}

	/**
	 * L25: brings the project's open offers in line with the checkout: when its window opens it, and when a merge is
	 * refused for uncommitted changes. While something holds the checkout it does nothing: that claim's end does.
	 */
	async reconcile(project: string): Promise<void> {
		const free = () => !this.#o.sessions.checkout(project).holder;
		try {
			if (!this.#o.store.snapshot(project).offers?.some(isOpenOffer) || !free()) return;
			const saves = this.#saves;
			const now = await this.#o.git.fingerprint(project);
			if (saves === this.#saves && free()) this.#save(project, now);
		} catch (error) {
			console.error(`lokkit: couldn't check the commit offers: ${describe(error)}`);
		}
	}

	#save(project: string, now: Prints): void {
		try {
			this.#o.store.reconcileOffers(project, contentsOf(now));
		} catch (error) {
			console.error(`lokkit: couldn't update the commit offers: ${describe(error)}`);
		}
	}

	/**
	 * Who these uncommitted files come from, for the files panel. `changed`: the conversations that have the file in an
	 * open offer, or whose last claim left it exactly as it is now; nobody is guessed. `editing`: the conversation that
	 * holds the checkout, with the files that changed since its claim began, or all of them where Lokkit couldn't read the
	 * folder then.
	 */
	async whose(project: string, paths: readonly string[]): Promise<{ changed: Map<string, string[]>; editing?: { conversation: string; files: Set<string> } }> {
		const now = await this.#o.git.fingerprint(project, paths);
		const contents = contentsOf(now);
		const changed = new Map<string, string[]>();
		const add = (path: string, id: string) => {
			if (!changed.get(path)?.includes(id)) changed.set(path, [...(changed.get(path) ?? []), id]);
		};
		const offers = (this.#o.store.snapshot(project).offers ?? []).filter(isOpenOffer).map((offer) => ({ by: offer.conversation, left: new Set(offerLeft(offer)) }));
		for (const path of paths) {
			for (const { by, left } of offers) if (left.has(path)) add(path, by);
			for (const [id, last] of this.#last) {
				const print = last.project === project ? last.changed.get(path) : undefined;
				if (print !== undefined && contentOfPrint(print) === contents.get(path)) add(path, id);
			}
		}
		const holder = this.#o.sessions.checkout(project).holder;
		if (!holder || !("thread" in holder)) return { changed };
		const before = this.#claims.get(holder.thread)?.before;
		return { changed, editing: { conversation: holder.thread, files: new Set(before ? changedFiles(before, now).keys() : paths) } };
	}

	/**
	 * ADR-0055: Lokkit switches or pulls for a conversation, which may hold the checkout itself. What the move made
	 * uncommitted, such as a file the other branch doesn't ignore, isn't that conversation's change, and its edits from
	 * before the move still are. Without a claim it only moves. The caller has Lokkit's hold, so the claim's end is
	 * looked at after this.
	 */
	async moved<T>(project: string, id: string, move: () => Promise<T>): Promise<T> {
		const claim = this.#claims.get(id);
		if (claim?.project !== project || !claim.before) return move();
		const { promise, resolve } = Promise.withResolvers<void>();
		claim.moving = promise;
		try {
			const from = await this.#o.git.fingerprint(project).catch(() => undefined);
			try {
				return await move();
			} finally {
				// ponytail: an edit the conversation makes while git moves the folder counts as the move's. Upgrade path: compare with the trees.
				const to = from && await this.#o.git.fingerprint(project).catch(() => undefined);
				if (from && to) claim.before = afterMove(claim.before, from, to);
				else {
					claim.before = undefined;
					claim.error = "it couldn't read the folder around a switch or a pull";
				}
			}
		} finally {
			claim.moving = undefined;
			resolve();
		}
	}

	/** The claim ended: keep what changed during it, and say so when no offer was made. */
	async released(project: string, id: string): Promise<void> {
		const claim = this.#claims.get(id);
		if (!claim || claim.project !== project) return;
		this.#claims.delete(id);
		if (!claim.before) return;
		const saves = this.#saves;
		let after: Prints;
		try {
			after = await this.#o.git.fingerprint(project);
		} catch {
			return;
		}
		if (saves === this.#saves && !this.#o.sessions.checkout(project).holder) this.#save(project, after);
		// A newer claim by the same conversation started meanwhile: its own record wins.
		if (this.#claims.has(id)) return;
		const changed = changedFiles(claim.before, after);
		this.#last.set(id, { project, changed });
		if (changed.size && !claim.offered) this.#o.sessions.notice(id, noOfferNotice([...changed.keys()]));
	}

	/**
	 * A conversation's CommitOffer: keeps the listed files that changed during its claim (this one, or
	 * its last finished one when they're still as it left them), saves the offer, and says which files it
	 * dropped and why. A file already in this conversation's open offer updates that one (`again`). Throws a
	 * StoreError, with nothing saved, when none is left.
	 */
	async offer(project: string, id: string, files: readonly unknown[], message: string): Promise<SavedOffer & { dropped: { path: string; reason: string }[] }> {
		const text = offerMessage(message);
		const claim = this.#claims.get(id);
		await claim?.moving;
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
		const saved = this.#o.store.addOffer(project, id, kept, text, contentsOf(now));
		this.#saves++;
		if (current) current.offered = true;
		return { ...saved, dropped };
	}

	/**
	 * The user's Commit, from the card or the merge refusal: waits for any claim, then, under Lokkit's
	 * hold, commits the offer's files no other commit took, with the message the card showed. Released in finally.
	 *
	 * L25: the click is for the files the offer had left then, holding what was offered or what the last refusal saw.
	 * Under the hold they're read again: one that's clean is retired, and one that holds anything else, whether it was
	 * edited or offered again while the click waited, refuses the whole commit until the user has looked again.
	 */
	commit(owner: number, project: string, id: string, message: string): Promise<CommitResult> {
		const key = `${project}\0${id}`;
		const pending = this.#committing.get(key);
		if (pending) return pending;
		const commit = this.#commit(owner, project, id, message).finally(() => this.#committing.delete(key));
		this.#committing.set(key, commit);
		return commit;
	}

	async #commit(owner: number, project: string, id: string, message: string): Promise<CommitResult> {
		let text: string;
		const allowed = new Map<string, (string | undefined)[]>();
		try {
			text = offerMessage(message);
			const offer = this.#open(project, id);
			for (const path of offerLeft(offer)) {
				const print = offer.prints?.find((p) => p.path === path);
				allowed.set(path, [print?.offered, print?.checked]);
			}
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
		const release = await this.#o.sessions.waitForCheckout(project, { offer: id }, owner);
		if (!release) return { ok: false, error: "Canceled.", canceled: true };
		try {
			let offer = this.#open(project, id);
			const left = offerLeft(offer);
			const now = contentsOf(await this.#o.git.fingerprint(project, left));
			this.#o.store.reconcileOffers(project, now, new Set(left));
			offer = this.#find(project, id);
			if (offer.state === "empty") return { ok: true, offer };
			const remaining = offerLeft(offer);
			if (remaining.some((path) => !allowed.get(path)?.includes(now.get(path)))) {
				this.#o.store.recordChecked(project, id, now);
				return { ok: false, error: OFFER_CHANGED };
			}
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

	#find(project: string, id: string): OfferRecord {
		const offer = this.#o.store.snapshot(project).offers?.find((o) => o.id === id);
		if (!offer) throw new StoreError("That commit offer is no longer kept.");
		return offer;
	}

	#open(project: string, id: string): OfferRecord {
		const offer = this.#find(project, id);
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

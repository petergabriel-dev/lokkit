// M10c (ADR-0032): a conversation's offer to commit its own edits (docs/design/components/Chat.md,
// "M10c: CommitOfferCard"). The files, the message and the conversation names are agent- or user-written:
// plain React text only (invariant 10). Every label and button is Lokkit's. Only Commit commits, through
// the window's offer:commit (invariant 4).
import { useEffect, useId, useRef, useState } from "react";
import type { CheckoutView, OfferView } from "../main/policy.ts";
import { CheckoutWaitBlock } from "./BuildReview.tsx";
import { offerWait } from "./labels.ts";

/** The longest commit message, in characters (store.ts MAX_OFFER_MESSAGE). */
export const MAX_OFFER_MESSAGE = 2000;

/** What the Transcript, and the merge refusal, need to draw the project's offers: the state and App's handlers. */
export interface OfferProps {
	offers: readonly OfferView[];
	checkout?: CheckoutView;
	/** A Commit sent and not answered yet, by offer id. */
	busy: Readonly<Record<string, boolean>>;
	/** The server's refusal of an offer's last Commit or Not now, by offer id. */
	errors: Readonly<Record<string, string>>;
	onCommit(id: string, message: string): void;
	onDecline(id: string): void;
	onCancelWait(id: string): void;
}

export interface CommitOfferCardProps {
	offer: OfferView;
	/** The offering conversation's name. */
	conversation: string;
	waiting?: { line: string };
	busy?: boolean;
	error?: string;
	onCommit(id: string, message: string): void;
	onDecline(id: string): void;
	onCancelWait(id: string): void;
}

export const OFFER_GONE = "This commit offer is no longer kept.";
export const OFFER_WAIT_TITLE = "Commit waits for the checkout";
export const OFFER_MESSAGE_LABEL = "Commit message, written by the conversation";

const sha7 = (sha: string) => sha.slice(0, 7);
const fileCount = (n: number) => `${n} changed ${n === 1 ? "file" : "files"}`;

/** An open offer's files left to commit: not taken by another offer's commit, and not clean since (L25). */
export const offerLeft = (offer: OfferView): string[] => offer.files.filter((path) => !offer.taken.some((t) => t.path === path) && !offer.clean?.includes(path));

/** L25: an offer's state as it reads: one still saved as open with no file left has nothing to commit, so it has no button. */
export const offerState = (offer: OfferView): OfferView["state"] =>
	(offer.state === "offered" || offer.state === "declined") && offerLeft(offer).length === 0 ? "empty" : offer.state;
const isOpen = (offer: OfferView): boolean => offerState(offer) === "offered" || offerState(offer) === "declined";

/** The header's state: only a committed offer names its branch, since the branch can change before the click. */
export function offerHeader(offer: OfferView): string {
	if (offer.state === "committed" && offer.commit) return `Committed ${sha7(offer.commit.sha)} · on ${offer.commit.branch}`;
	if (offerState(offer) === "empty") return "Nothing left to commit";
	return "Not committed";
}

/** What the transcript's status region says once when an offer settles; nothing for the other changes. */
export function offerAnnouncement(offer: OfferView): string | undefined {
	if (offer.state === "committed" && offer.commit) return `Committed ${sha7(offer.commit.sha)} on ${offer.commit.branch}.`;
	if (offerState(offer) === "empty") return "Nothing left to commit.";
	return undefined;
}

/** The card's props for one offer id from App's OfferProps; undefined when the offer is no longer kept. */
export function offerCardProps(props: OfferProps, id: string): CommitOfferCardProps | undefined {
	const offer = props.offers.find((o) => o.id === id);
	if (!offer) return undefined;
	const waiting = offerWait(props.checkout, id);
	return {
		offer, conversation: offer.name, ...(waiting ? { waiting } : {}), ...(props.busy[id] ? { busy: true } : {}),
		...(props.errors[id] ? { error: props.errors[id] } : {}),
		onCommit: props.onCommit, onDecline: props.onDecline, onCancelWait: props.onCancelWait,
	};
}

export function CommitOfferCard({ offer, waiting, busy = false, error, onCommit, onDecline, onCancelWait }: CommitOfferCardProps) {
	const field = useId();
	// What the user typed, once they have: an offer updated by a repeat (L25) shows its new message until then, never over theirs.
	const [typed, setTyped] = useState<string>();
	const commitRef = useRef<HTMLButtonElement>(null);
	const declined = useRef(false);
	const state = offerState(offer);
	const open = isOpen(offer);
	const files = offer.state === "committed" && offer.commit ? offer.commit.files : offer.files;
	const taken = new Map(state === "committed" ? [] : offer.taken.map((t) => [t.path, t]));
	const clean = state === "committed" ? [] : (offer.clean ?? []).filter((path) => !taken.has(path));
	const changed = open ? (offer.changed ?? []).filter((path) => offerLeft(offer).includes(path)) : [];
	const fits = (message: string) => message.trim() !== "" && message.trim().length <= MAX_OFFER_MESSAGE;
	// Not now has no field, so a typed message that can't be sent gives way to the offer's.
	const text = typed !== undefined && (state === "offered" || fits(typed)) ? typed : offer.message;
	const valid = fits(text);
	const off = busy || waiting !== undefined;
	const stateWord = state === "committed" ? "committed" : state === "empty" ? "nothing left to commit" : "not committed";

	// Not now moves focus to the Commit that remains.
	useEffect(() => {
		if (offer.state !== "declined" || !declined.current) return;
		declined.current = false;
		commitRef.current?.focus();
	}, [offer.state]);

	return (
		<div className="offer-card" data-offer={offer.id} role="group" aria-label={`Commit offer: ${files.length} ${files.length === 1 ? "file" : "files"}, ${stateWord}`}>
			<div className="offer-head">
				<span className="offer-chip">Commit</span>
				<span className="offer-count">{fileCount(files.length)}</span>
				<span className={state === "committed" ? "offer-state" : "offer-state offer-muted"}>{offerHeader(offer)}</span>
			</div>
			<ul className="offer-files">
				{files.map((path) => <li key={path} className={taken.has(path) || clean.includes(path) ? "offer-taken" : undefined}>{path}</li>)}
			</ul>
			{state === "offered" && (
				<div className="offer-message">
					<label className="offer-label" htmlFor={field}>{OFFER_MESSAGE_LABEL}</label>
					<textarea id={field} className="offer-field" value={text} rows={Math.min(4, Math.max(1, text.split("\n").length))}
						disabled={busy} onChange={(e) => setTyped(e.target.value)} />
				</div>
			)}
			{state === "declined" && <p className="offer-message offer-text">{text}</p>}
			{open && (
				<div className="offer-actions">
					<button type="button" className="button button-small button-primary" ref={commitRef} disabled={!valid} aria-disabled={off || undefined}
						aria-busy={busy && !waiting ? true : undefined} onClick={() => !off && onCommit(offer.id, text)}>
						{busy && !waiting ? "Committing…" : "Commit"}
					</button>
					{state === "offered" && (
						<button type="button" className="button button-small button-quiet" aria-disabled={off || undefined} onClick={() => {
							if (off) return;
							declined.current = true;
							onDecline(offer.id);
						}}>Not now</button>
					)}
				</div>
			)}
			{open && waiting && <CheckoutWaitBlock title={OFFER_WAIT_TITLE} line={waiting.line} cancel="Cancel" onCancel={() => onCancelWait(offer.id)} />}
			{[...taken.values()].map((t) => (
				<p key={t.path} className="offer-taken-line">{`${t.path} already went in with ${t.conversation}'s commit ${sha7(t.sha)}.`}</p>
			))}
			{clean.map((path) => <p key={path} className="offer-taken-line">{`${path} has nothing left to commit.`}</p>)}
			{changed.map((path) => <p key={path} className="offer-taken-line">{`${path} changed after this offer. Check it before you commit.`}</p>)}
			{/* A settled offer says so itself: a refusal from before it settled would ask for a press there's no button for. */}
			{error && open && <p className="offer-error" role="alert">{error}</p>}
		</div>
	);
}

/**
 * L25: a file offered again: the line, and Show offer, which scrolls the one card into view. Focus stays on the button.
 * The files are agent-written: plain text.
 */
export function OfferAgain({ id, files }: { id: string; files: readonly string[] }) {
	return (
		<div className="offer-again">
			<p className="chat-muted">{`Offered again: ${files.join(", ")}.`}</p>
			<button type="button" className="button button-small button-quiet" onClick={(event) => {
				const cards = event.currentTarget.closest(".chat-transcript")?.querySelectorAll<HTMLElement>(".offer-card") ?? [];
				Array.from(cards).find((card) => card.dataset.offer === id)?.scrollIntoView({ block: "nearest" });
			}}>Show offer</button>
		</div>
	);
}

/**
 * A transcript row for a proposal event that names an offer: the card, or the line for an offer no longer
 * kept. With no offers given (a view App draws without the project's state), Lokkit's summary only.
 */
export function OfferSlot({ id, summary, offers }: { id: string; summary: string; offers: OfferProps | undefined }) {
	if (!offers) return <p className="chat-notice chat-muted">{summary}</p>;
	const props = offerCardProps(offers, id);
	if (!props) return <p className="chat-notice chat-muted">{OFFER_GONE}</p>;
	return <CommitOfferCard key={props.offer.id} {...props} />;
}

/**
 * M10c: one offer in the merge refusal (BuildReview.md, "M10c: merge refused with the open offers"): the
 * conversation, its files and its message's first line, and Commit, which commits the stored message. The
 * card's waiting, committing, committed, empty, changed and error states show inline. L25: `files` is what the block
 * lists here, each file in one row only; the changed line names every file of the offer that changed, since Commit asks
 * about them all.
 */
export function OfferRow({ offer, files, waiting, busy = false, error, onCommit, onCancelWait }: Omit<CommitOfferCardProps, "conversation" | "onDecline"> & { files: readonly string[] }) {
	const off = busy || waiting !== undefined;
	const changed = isOpen(offer) ? (offer.changed ?? []).filter((path) => offerLeft(offer).includes(path)) : [];
	const first = offer.message.split("\n", 1)[0]!;
	// L45: the row takes the focus once its Commit is gone (L37), so its name says how it ended.
	const ended = offerAnnouncement(offer);
	return (
		<div className="offer-row" role="group" aria-label={`${offer.name}: ${files.length} ${files.length === 1 ? "file" : "files"}${ended ? `. ${ended}` : ""}`}>
			<div className="offer-row-text">
				<span className="offer-row-name">{offer.name}</span>
				<span className="offer-row-files">{files.join(", ")}</span>
				<span className="offer-row-message">{`“${first}”`}</span>
				{changed.length > 0 && <span className="offer-row-changed">{`Changed after this offer: ${changed.join(", ")}.`}</span>}
			</div>
			<div className="offer-row-side">
				{isOpen(offer) ? (
					<button type="button" className="button button-small" aria-disabled={off || undefined} aria-busy={busy && !waiting ? true : undefined}
						onClick={() => !off && onCommit(offer.id, offer.message)}>
						{busy && !waiting ? "Committing…" : "Commit"}
					</button>
				) : (
					<span className={offer.state === "committed" ? "offer-state" : "offer-state offer-muted"}>{offerHeader(offer)}</span>
				)}
			</div>
			{isOpen(offer) && waiting && <CheckoutWaitBlock title={OFFER_WAIT_TITLE} line={waiting.line} cancel="Cancel" onCancel={() => onCancelWait(offer.id)} />}
			{error && isOpen(offer) && <p className="offer-error" role="alert">{error}</p>}
		</div>
	);
}

export const MERGE_REFUSED_TITLE = "Merge refused. Nothing was changed.";
export const MERGE_REFUSED_LINE = "The checkout has changes that aren't committed. Commit them here or in each conversation, or with git, then merge again.";
export const NOT_IN_OFFER = "Not in any offer, so commit them with git:";
export const ALL_COMMITTED = "Everything is committed now. Merge again when you're ready.";

/**
 * What the refusal block lists: the offers shown (open ones, newest first, and those committed or emptied since
 * the block first showed), the refused files in none of them, and whether everything went in with an offer.
 *
 * L25: each file is in one row only: an open offer whose contents match the checkout now, else the newest open one, else
 * the newest settled one. A row left with no file isn't shown.
 */
export function refusalOffers(offers: readonly OfferView[], files: readonly string[], seen: ReadonlySet<string>): { rows: { offer: OfferView; files: string[] }[]; loose: string[]; done: boolean } {
	const shown = [...offers].reverse().filter((o) => isOpen(o) || seen.has(o.id));
	const listed = (o: OfferView) => (isOpen(o) ? offerLeft(o) : o.state === "committed" && o.commit ? o.commit.files : o.files);
	const owner = new Map<string, OfferView>();
	const rank = (o: OfferView, path: string) => (!isOpen(o) ? (o.state === "committed" ? 2 : 3) : o.changed?.includes(path) ? 1 : 0);
	for (const offer of shown) {
		for (const path of listed(offer)) {
			const now = owner.get(path);
			if (!now || rank(offer, path) < rank(now, path)) owner.set(path, offer);
		}
	}
	const rows = shown.map((offer) => ({ offer, files: listed(offer).filter((path) => owner.get(path) === offer) })).filter((row) => row.files.length > 0);
	// A file an offer names that is clean now needs nothing, whatever the refusal listed when it was made.
	const clean = new Set(shown.flatMap((o) => o.clean ?? []));
	const loose = files.filter((path) => !owner.has(path) && !clean.has(path));
	const done = !shown.some(isOpen) && loose.length === 0;
	return { rows, loose, done };
}

/** M10c: the merge refused for uncommitted changes, with the project's open offers to commit from the review. */
export function MergeRefusedOffers({ files, offers, onAllCommitted }: { files: readonly string[]; offers: OfferProps | undefined; onAllCommitted(): void }) {
	const seen = useRef(new Set<string>());
	// L40: a reloaded review that is still refused starts over: a file it lists isn't committed, whatever went in before.
	const from = useRef(files);
	if (from.current !== files) {
		from.current = files;
		seen.current = new Set();
	}
	const all = offers?.offers ?? [];
	for (const offer of all) if (isOpen(offer)) seen.current.add(offer.id);
	const { rows, loose, done } = refusalOffers(all, files, seen.current);
	const block = useRef<HTMLDivElement>(null);
	// L37: a Commit that settles its offer takes its own button away. The focus it leaves on the page goes to the line
	// that says how it ended, never to another offer's Commit, which a second press of the key would send.
	const pressed = useRef<string>(undefined);
	useEffect(() => {
		const id = pressed.current;
		if (id === undefined || all.some((o) => o.id === id && isOpen(o))) return;
		pressed.current = undefined;
		if (document.activeElement !== document.body) return;
		const lines = block.current?.querySelectorAll<HTMLElement>(done ? ".review-refused-line:last-child" : ".offer-row");
		const line = lines?.[done ? 0 : rows.findIndex((row) => row.offer.id === id)] ?? block.current?.querySelector<HTMLElement>(".review-refused-title");
		if (!line) return;
		line.tabIndex = -1;
		line.focus();
	});
	// L40: once each time the last offer settles, after the focus has moved above. Never for a block that starts with nothing open.
	const open = useRef(false);
	useEffect(() => {
		if (done && open.current) onAllCommitted();
		open.current = !done;
	}, [done]);
	return (
		<div className="review-refused" role="alert" ref={block}>
			<p className="review-refused-title">{MERGE_REFUSED_TITLE}</p>
			<p className="review-refused-line">{MERGE_REFUSED_LINE}</p>
			{done ? <p className="review-refused-line">{ALL_COMMITTED}</p> : rows.map(({ offer, files: listed }) => {
				const props = offers ? offerCardProps(offers, offer.id) : undefined;
				return props && <OfferRow key={offer.id} {...props} files={listed} onCommit={(id, message) => {
					pressed.current = id;
					props.onCommit(id, message);
				}} />;
			})}
			{!done && loose.length > 0 && (
				<>
					<p className="review-refused-line">{NOT_IN_OFFER}</p>
					<ul className="review-files">{loose.map((path) => <li key={path}>{path}</li>)}</ul>
				</>
			)}
		</div>
	);
}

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

/** The header's state: only a committed offer names its branch, since the branch can change before the click. */
export function offerHeader(offer: OfferView): string {
	if (offer.state === "committed" && offer.commit) return `Committed ${sha7(offer.commit.sha)} · on ${offer.commit.branch}`;
	if (offer.state === "empty") return "Nothing left to commit";
	return "Not committed";
}

/** What the transcript's status region says once when an offer settles; nothing for the other changes. */
export function offerAnnouncement(offer: OfferView): string | undefined {
	if (offer.state === "committed" && offer.commit) return `Committed ${sha7(offer.commit.sha)} on ${offer.commit.branch}.`;
	if (offer.state === "empty") return "Nothing left to commit.";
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
	const [message, setMessage] = useState(offer.message);
	const commitRef = useRef<HTMLButtonElement>(null);
	const declined = useRef(false);
	const open = offer.state === "offered" || offer.state === "declined";
	const files = offer.state === "committed" && offer.commit ? offer.commit.files : offer.files;
	const taken = new Map(open ? offer.taken.map((t) => [t.path, t]) : []);
	const text = offer.state === "offered" ? message : offer.message;
	const valid = text.trim() !== "" && text.trim().length <= MAX_OFFER_MESSAGE;
	const stateWord = offer.state === "committed" ? "committed" : offer.state === "empty" ? "nothing left to commit" : "not committed";

	// Not now moves focus to the Commit that remains.
	useEffect(() => {
		if (offer.state !== "declined" || !declined.current) return;
		declined.current = false;
		commitRef.current?.focus();
	}, [offer.state]);

	return (
		<div className="offer-card" role="group" aria-label={`Commit offer: ${files.length} ${files.length === 1 ? "file" : "files"}, ${stateWord}`}>
			<div className="offer-head">
				<span className="offer-chip">Commit</span>
				<span className="offer-count">{fileCount(files.length)}</span>
				<span className={offer.state === "committed" ? "offer-state" : "offer-state offer-muted"}>{offerHeader(offer)}</span>
			</div>
			<ul className="offer-files">
				{files.map((path) => <li key={path} className={taken.has(path) ? "offer-taken" : undefined}>{path}</li>)}
			</ul>
			{offer.state === "offered" && (
				<div className="offer-message">
					<label className="offer-label" htmlFor={field}>{OFFER_MESSAGE_LABEL}</label>
					<textarea id={field} className="offer-field" value={message} rows={Math.min(4, Math.max(1, message.split("\n").length))}
						disabled={busy} onChange={(e) => setMessage(e.target.value)} />
				</div>
			)}
			{offer.state === "declined" && <p className="offer-message offer-text">{offer.message}</p>}
			{open && (
				<div className="offer-actions">
					<button type="button" className="button button-small button-primary" ref={commitRef} disabled={!valid || busy || waiting !== undefined}
						aria-busy={busy && !waiting ? true : undefined} onClick={() => onCommit(offer.id, text)}>
						{busy && !waiting ? "Committing…" : "Commit"}
					</button>
					{offer.state === "offered" && (
						<button type="button" className="button button-small button-quiet" disabled={busy || waiting !== undefined} onClick={() => {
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
			{error && <p className="offer-error" role="alert">{error}</p>}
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

/** An open offer's files that no other offer's commit took. */
export const offerLeft = (offer: OfferView): string[] => offer.files.filter((path) => !offer.taken.some((t) => t.path === path));
const isOpen = (offer: OfferView) => (offer.state === "offered" || offer.state === "declined") && offerLeft(offer).length > 0;

/**
 * M10c: one offer in the merge refusal (BuildReview.md, "M10c: merge refused with the open offers"): the
 * conversation, its files and its message's first line, and Commit, which commits the stored message. The
 * card's waiting, committing, committed, empty and error states show inline.
 */
export function OfferRow({ offer, waiting, busy = false, error, onCommit, onCancelWait }: Omit<CommitOfferCardProps, "conversation" | "onDecline">) {
	const files = offer.state === "committed" && offer.commit ? offer.commit.files : offerLeft(offer);
	const first = offer.message.split("\n", 1)[0]!;
	return (
		<div className="offer-row" role="group" aria-label={`${offer.name}: ${files.length} ${files.length === 1 ? "file" : "files"}`}>
			<div className="offer-row-text">
				<span className="offer-row-name">{offer.name}</span>
				<span className="offer-row-files">{files.join(", ")}</span>
				<span className="offer-row-message">{`“${first}”`}</span>
			</div>
			<div className="offer-row-side">
				{isOpen(offer) ? (
					<button type="button" className="button button-small" disabled={busy || waiting !== undefined} aria-busy={busy && !waiting ? true : undefined}
						onClick={() => onCommit(offer.id, offer.message)}>
						{busy && !waiting ? "Committing…" : "Commit"}
					</button>
				) : (
					<span className={offer.state === "committed" ? "offer-state" : "offer-state offer-muted"}>{offerHeader(offer)}</span>
				)}
			</div>
			{isOpen(offer) && waiting && <CheckoutWaitBlock title={OFFER_WAIT_TITLE} line={waiting.line} cancel="Cancel" onCancel={() => onCancelWait(offer.id)} />}
			{error && <p className="offer-error" role="alert">{error}</p>}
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
 */
export function refusalOffers(offers: readonly OfferView[], files: readonly string[], seen: ReadonlySet<string>): { rows: OfferView[]; loose: string[]; done: boolean } {
	const rows = [...offers].reverse().filter((o) => isOpen(o) || seen.has(o.id));
	const covered = new Set(rows.flatMap((o) => (isOpen(o) ? offerLeft(o) : o.state === "committed" && o.commit ? o.commit.files : [])));
	const loose = files.filter((path) => !covered.has(path));
	const done = !rows.some(isOpen) && loose.length === 0;
	return { rows, loose, done };
}

/** M10c: the merge refused for uncommitted changes, with the project's open offers to commit from the review. */
export function MergeRefusedOffers({ files, offers }: { files: readonly string[]; offers: OfferProps | undefined }) {
	const seen = useRef(new Set<string>());
	const all = offers?.offers ?? [];
	for (const offer of all) if (isOpen(offer)) seen.current.add(offer.id);
	const { rows, loose, done } = refusalOffers(all, files, seen.current);
	return (
		<div className="review-refused" role="alert">
			<p className="review-refused-title">{MERGE_REFUSED_TITLE}</p>
			<p className="review-refused-line">{MERGE_REFUSED_LINE}</p>
			{done ? <p className="review-refused-line">{ALL_COMMITTED}</p> : rows.map((offer) => {
				const props = offers ? offerCardProps(offers, offer.id) : undefined;
				return props && <OfferRow key={offer.id} {...props} />;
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

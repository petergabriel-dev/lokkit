import { useEffect, useId, useRef, useState, type Ref, type RefObject } from "react";
import type { BuildReview as ReviewData, ReviewCommit } from "../main/builds.ts";
import type { BuildView } from "../main/policy.ts";
import { commitStats, readCommitDiff, type CommitDiff } from "./diff.ts";
import { DiffFileView, RawDiff } from "./Diff.tsx";
import { reviewSummary } from "./labels.ts";
import { MergeRefusedOffers, type OfferProps } from "./Offer.tsx";
import { WorkerBody } from "./WorkerModal.tsx";

export type { ReviewData };

interface Props {
	build: Pick<BuildView, "id" | "status" | "baseBranch" | "branch" | "ready" | "pendingChange"> & Partial<Pick<BuildView, "done" | "total">>;
	/** The name of the conversation the Build belongs to: who asked for a correction of a conflict's fix (ADR-0048). */
	conversation?: string;
	/** The plan's title: the view's accessible name, known before the review loads. */
	title: string;
	review?: ReviewData;
	loading: boolean;
	error?: string;
	/** What the last Merge did, announced to screen readers. */
	notice?: string;
	busy?: "merge" | "changes";
	/** Reloads the review: "…"'s Refresh changes, and L40's reload once the last refused offer is committed. */
	onRefresh(): void;
	/** Sends the request with the commit this review shows. The main process confirms with the user (invariant 4). */
	onMerge(head: string): void;
	onRequestChanges(note: string): void;
	/** Request changes…: App holds the note and whether the box is open, for each Build, until the window closes. */
	note: string;
	onNote(text: string): void;
	asking: boolean;
	onAsk(open: boolean): void;
	/** Why the last request for changes was refused: under the text box, which keeps the text. */
	askError?: string;
	/** M10a: the merge waits for the checkout: who holds it, and the block's line (checkoutWait). */
	waiting?: { name: string; line: string };
	/** M10a: Cancel merge: the window sends checkout:cancel-wait for this Build. */
	onCancelMerge?(): void;
	/** M10c: the project's commit offers and App's handlers, the same as the transcript's cards. */
	offers?: OfferProps;
}

/**
 * M10a: an action that waits for the project's checkout: a title, one line, and its Cancel button, in a status
 * region so the wait is announced once. The review's merge and the Plans pane's docs setup draw it.
 */
export function CheckoutWaitBlock({ title, line, cancel, onCancel, buttonRef }: { title: string; line: string; cancel: string; onCancel(): void; buttonRef?: Ref<HTMLButtonElement> }) {
	return (
		<div className="checkout-wait" role="status">
			<p className="checkout-wait-title">{title}</p>
			<p className="checkout-wait-line">{line}</p>
			<button type="button" className="button button-small" ref={buttonRef} onClick={onCancel}>{cancel}</button>
		</div>
	);
}

const MAX_NOTE = 2000;
const NO_FILES: readonly string[] = [];
const NO_COMMITS: readonly ReviewCommit[] = [];
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// Each commit's diff, read once per sha. Only the review on screen is kept: reading another drops the rest.
const READ = new Map<string, CommitDiff>();
/** What git couldn't show: never kept, so a refreshed review reads it again. */
const UNREAD: CommitDiff = { files: [], truncated: false };

/** The review's commits read into files, each once per sha; the cache keeps only these. */
export function readReview(commits: readonly ReviewCommit[]): ReadonlyMap<string, CommitDiff> {
	const keep = new Set(commits.map((c) => c.sha));
	for (const sha of READ.keys()) if (!keep.has(sha)) READ.delete(sha);
	for (const commit of commits) if ((READ.get(commit.sha) ?? UNREAD) === UNREAD) READ.set(commit.sha, commit.unread ? UNREAD : readCommitDiff(commit));
	return READ;
}

/** The picked commit: the one asked for while the review still has it, else the first, also when the merge is refused. */
export const pickCommit = (commits: readonly ReviewCommit[], picked: string | undefined): ReviewCommit | undefined =>
	commits.find((c) => c.sha === picked) ?? commits[0];

/** A commit's title; an update's is Lokkit's own words, whatever its message says. */
const titleOf = (commit: ReviewCommit, branch: string) => commit.kind === "update" ? `Brought up to date with ${branch}` : commit.title;

/**
 * A commit's line under its title: "changes · 2 files +7 −1"; the counts only when the diff is whole, each when not zero.
 * An update's says whether it had a conflict.
 */
function PickStats({ commit, read }: { commit: ReviewCommit; read: CommitDiff }) {
	const { files, adds, dels } = commitStats(read);
	if (commit.kind === "update" && (!commit.conflict || commit.unread)) return <span className="review-pick-stats">{commit.conflict ? "conflict fixed" : "No conflicts"}</span>;
	// A file left as git had it is in the diff and not in `files`: the raw diff's own headers count it.
	const all = commit.kind === "update" && "raw" in read ? new Set(read.raw.match(/^diff --git .*$/gm)).size : files;
	return (
		<span className="review-pick-stats">
			{commit.kind === "changes" ? "changes · " : commit.kind === "update" ? "conflict fixed · " : ""}{count(all, "file")}
			{adds !== undefined && adds > 0 && <> <span className="diff-plus">+{adds}</span></>}
			{dels !== undefined && dels > 0 && <> <span className="diff-minus">−{dels}</span></>}
		</span>
	);
}

/** The picked commit's changes: one block per file, or the whole diff when it can't be read into files, so nothing is hidden. */
function CommitChanges({ commit, read }: { commit: ReviewCommit; read: CommitDiff }) {
	if (commit.files.length === 0 && !commit.diff && !commit.truncated) return <p className="muted">No files changed.</p>;
	if ("raw" in read) {
		return (
			<>
				{read.raw ? <RawDiff text={read.raw} /> : read.truncated && <p className="diff-note">Diff left out: truncated at the size limit.</p>}
				{read.raw && read.truncated && <p className="diff-note diff-cut">Diff truncated.</p>}
			</>
		);
	}
	return <>{read.files.map((file) => <DiffFileView key={file.path} file={file} />)}</>;
}

/** An update's changes (ADR-0048): only what was changed by hand; the other side's commits were reviewed as their own. */
function UpdateChanges({ commit, read }: { commit: ReviewCommit; read: CommitDiff }) {
	if (commit.conflict && commit.unread) return <p className="error review-error" role="alert">Lokkit couldn't read how the conflict was fixed. Use Refresh changes in “…”.</p>;
	return (
		<>
			<p className="muted">{commit.conflict ? "Only what was changed to fix the conflict. Lines with <<<<<<< and >>>>>>> show where the two sides differed." : "Nothing was changed by hand."}</p>
			{/* Without a conflict, there is a diff only where Lokkit rebuilt the generated docs. */}
			{(commit.files.length > 0 || commit.diff !== "" || commit.truncated) && <CommitChanges commit={commit} read={read} />}
		</>
	);
}

export interface ReviewBarProps {
	ids: string;
	active: boolean;
	ready: boolean;
	review?: ReviewData;
	notice?: string;
	busy?: "merge" | "changes";
	waiting?: { name: string; line: string };
	onCancelMerge?(): void;
	note: string;
	onNote(text: string): void;
	asking: boolean;
	onAsk(open: boolean): void;
	askError?: string;
	canMerge: boolean;
	canRequest: boolean;
	refs: {
		cancel: RefObject<HTMLButtonElement | null>; merge: RefObject<HTMLButtonElement | null>; ask: RefObject<HTMLButtonElement | null>;
		box: RefObject<HTMLTextAreaElement | null>; fromMerge: RefObject<boolean>; cancelled: RefObject<boolean>;
	};
	onMerge(head: string): void;
	onRequestChanges(note: string): void;
}

/**
 * The Review bar: its sentence (plain text) or the refusal's short line, Request changes… and Merge…; the merge wait above
 * them (D14); or the open Request changes box. Merge… sends the head of the review shown, never a picked task's commit
 * (invariant 4); main confirms it natively. No hooks: BuildReview holds the state and the refs.
 */
export function ReviewBar({ ids, active, ready, review, notice, busy, waiting, onCancelMerge, note, onNote, asking, onAsk, askError, canMerge, canRequest, refs, onMerge, onRequestChanges }: ReviewBarProps) {
	const refused = review !== undefined && "refused" in review.merge;
	const waits = waiting !== undefined;
	const sentence = review ? reviewSummary(review) : "";
	return (
		<div className="worker-bar">
			{active && waiting && onCancelMerge && (
				<CheckoutWaitBlock title="Merge waits for the checkout" line={waiting.line} cancel="Cancel merge" onCancel={onCancelMerge} buttonRef={refs.cancel} />
			)}
			{active && asking ? (
				<div className="worker-ask">
					<label className="worker-ask-label" htmlFor={`${ids}-note`}>What should change?</label>
					<textarea id={`${ids}-note`} ref={refs.box} className="review-note" rows={3} maxLength={MAX_NOTE} value={note} aria-describedby={`${ids}-hint`}
						onChange={(event) => onNote(event.target.value)} />
					<p id={`${ids}-hint`} className="muted worker-ask-hint">The Build gets this and carries on.</p>
					{askError && <p className="error" role="alert">{askError}</p>}
					<div className="worker-bar-line">
						<span className="worker-bar-acts">
							<button type="button" className="button button-small" onClick={() => {
								refs.cancelled.current = true;
								onAsk(false);
							}}>Cancel</button>
							<button type="button" className="button button-small button-primary" disabled={!canRequest} aria-busy={busy === "changes"} onClick={() => onRequestChanges(note.trim())}>
								{busy === "changes" ? "Sending…" : "Request changes"}
							</button>
						</span>
					</div>
				</div>
			) : (
				<div className="worker-bar-line">
					<p className={refused ? "worker-bar-text review-bar-refused" : "worker-bar-text"}>
						{!notice && sentence}
						<span className="review-notice" aria-live="polite">{notice}</span>
					</p>
					{active && (
						<span className="worker-bar-acts">
							<button type="button" className="button button-small" ref={refs.ask} disabled={!ready || busy !== undefined || waits} onClick={() => onAsk(true)}>Request changes…</button>
							<button type="button" className="button button-small button-primary" ref={refs.merge} disabled={!canMerge || waits} aria-busy={busy === "merge" && !waits} onClick={() => {
								refs.fromMerge.current = true;
								// The commit this review showed, whichever task is picked (invariant 4).
								if (review) onMerge(review.head);
							}}>
								{busy === "merge" && !waits ? "Merging…" : "Merge…"}
							</button>
						</span>
					)}
				</div>
			)}
		</div>
	);
}

// A Build's commits, task by task: the finished tasks on the left, the picked one's changes on the right, then Merge
// and Request changes. Commit titles, file names, diffs, the setup command's output and the agent's findings are
// agent-written: they render only as React text, never as markup or links (invariant 10).
// M10b: the WorkerModal's Review tab; its Close and Esc take the user back (no Back to conversation).
export function BuildReview({ build, conversation, title, review, loading, error, notice, busy, onRefresh, onMerge, onRequestChanges, note, onNote, asking, onAsk, askError, waiting, onCancelMerge, offers }: Props) {
	const ids = useId();
	// Cancel merge takes focus when the wait starts only if Merge had it (the click that started it).
	const cancel = useRef<HTMLButtonElement>(null);
	const fromMerge = useRef(false);
	const waits = waiting !== undefined;
	useEffect(() => {
		if (waits && fromMerge.current) cancel.current?.focus();
		if (!waits) fromMerge.current = false;
	}, [waits]);
	// L40: Merge is off until a review allows it, so once the last offer is committed the review reloads by itself. The
	// refusal goes with it: the focus it held goes to Merge, which still asks before it merges, or to the refusal's title.
	const merge = useRef<HTMLButtonElement>(null);
	const reloading = useRef(false);
	useEffect(() => {
		if (loading || !reloading.current) return;
		reloading.current = false;
		if (document.activeElement !== document.body) return;
		if (merge.current && !merge.current.disabled) return merge.current.focus();
		const line = changes.current?.querySelector<HTMLElement>(".review-refused-title");
		if (!line) return;
		line.tabIndex = -1;
		line.focus();
	}, [loading]);
	// Request changes…: the focus goes into the box when it opens, and back to Request changes… on Cancel.
	const box = useRef<HTMLTextAreaElement>(null);
	const ask = useRef<HTMLButtonElement>(null);
	const wasAsking = useRef(asking);
	const cancelled = useRef(false);
	useEffect(() => {
		if (asking && !wasAsking.current) box.current?.focus();
		if (!asking && cancelled.current) ask.current?.focus();
		cancelled.current = false;
		wasAsking.current = asking;
	}, [asking]);
	const active = build.status === "active";
	const refused = review && "refused" in review.merge ? review.merge : undefined;
	const setup = review?.setup && (review.setup.timedOut || review.setup.exit !== 0) ? review.setup : undefined;
	// Merge is of the commit shown here: nothing to send until a review has loaded and allows it.
	const canMerge = active && review !== undefined && !refused && !loading && !busy;
	const canRequest = active && build.ready && !busy && note.trim().length > 0;

	// The picked commit: the first to begin with, also when the merge is refused; kept over a reload while its sha is there.
	const commits = review?.commits ?? NO_COMMITS;
	const read = readReview(commits);
	const [picked, setPicked] = useState<string>();
	const shown = pickCommit(commits, picked);
	const changes = useRef<HTMLElement>(null);
	// A refusal is at the top of the changes: they scroll there, at once.
	const refusal = (refused ? refused.refused : "") + (error ?? "");
	useEffect(() => {
		if (refusal && changes.current) changes.current.scrollTop = 0;
	}, [refusal]);
	const tasks = commits.filter((c) => c.kind === "task").length;
	const toGo = active && !build.ready && build.total !== undefined && build.done !== undefined ? build.total - build.done : 0;
	// A merged or discarded Build has nothing to review: the server says so, in the empty state's place.
	const over = !active && !review && error !== undefined;

	const top = (
		<>
			{active && refused?.uncommitted && <MergeRefusedOffers files={refused.files ?? NO_FILES} offers={offers} onAllCommitted={() => {
				reloading.current = true;
				onRefresh();
			}} />}
			{active && refused && !refused.uncommitted && (
				<div className="review-refused" role="alert">
					<p className="review-refused-title" tabIndex={-1}>{refused.refused}</p>
					{refused.files && <ul className="review-files">{refused.files.map((path) => <li key={path}>{path}</li>)}</ul>}
				</div>
			)}
			{error && !over && <p className="error review-error" role="alert">{error}</p>}
			{review && (
				<>
					{build.pendingChange && <p className="muted">{build.pendingChange.by === "conversation" ? `${conversation ?? "The conversation"} asked for a correction: ` : "You asked for changes: "}{build.pendingChange.note}</p>}
					{review.updating !== undefined && review.updating.files.length > 0 && (
						<div className="panel-warning review-warning" role="status">
							{review.baseBranch} has moved, and these files conflict. The Build is fixing them:
							<ul className="review-files">{review.updating.files.map((path) => <li key={path}>{path}</li>)}</ul>
						</div>
					)}
					{review.uncommitted.length > 0 && (
						<div className="panel-warning review-warning" role="status">
							{count(review.uncommitted.length, "file")} in the worktree {review.uncommitted.length === 1 ? "isn't" : "aren't"} committed, so the Build can't be merged yet:
							<ul className="review-files">{review.uncommitted.map((path) => <li key={path}>{path}</li>)}</ul>
						</div>
					)}
					{review.leftOut.length > 0 && (
						<div className="panel-warning review-warning" role="status">
							The agent changed its own settings files. Lokkit never commits them, and they go when the worktree does:
							<ul className="review-files">{review.leftOut.map((path) => <li key={path}>{path}</li>)}</ul>
						</div>
					)}
					{review.docs.errors.length + review.docs.warnings.length > 0 && (
						<div className="panel-warning review-warning" role="status">
							The docs check found {count(review.docs.errors.length, "error")} and {count(review.docs.warnings.length, "warning")}:
							<ul className="review-files">
								{[...review.docs.errors, ...review.docs.warnings].map((finding, i) => <li key={i}>{finding.path}: {finding.message}</li>)}
							</ul>
						</div>
					)}
					{setup && (
						<div className="panel-warning review-warning" role="status">
							{setup.timedOut ? "The setup command ran past its time limit and was stopped." : `The setup command failed${setup.exit === null ? "" : ` (exit ${setup.exit})`}.`}
							{setup.tail && <> Its last output:<pre className="review-diff" tabIndex={0} aria-label="Setup command output">{setup.tail}</pre></>}
						</div>
					)}
				</>
			)}
		</>
	);

	// The bar (D4): only while the Build is active and ready, and once to say a merge went in.
	const bar = (active && build.ready) || notice ? (
		<ReviewBar ids={ids} active={active} ready={build.ready} review={review} notice={notice} busy={busy} waiting={waiting} onCancelMerge={onCancelMerge}
			note={note} onNote={onNote} asking={asking} onAsk={onAsk} askError={askError} canMerge={canMerge} canRequest={canRequest}
			refs={{ cancel, merge, ask, box, fromMerge, cancelled }} onMerge={onMerge} onRequestChanges={onRequestChanges} />
	) : undefined;

	return (
		<WorkerBody foot={bar}>
			<div className="worker-split worker-split-review review" data-mode="build" role="group" aria-label={`Review: ${title}`}>
				<section className="review-list" tabIndex={0} aria-label="Finished tasks">
					{loading && !review && <p className="muted review-list-note" aria-live="polite">Loading review…</p>}
					{review && (
						<>
							<h3 className="review-list-head">{count(tasks, "finished task")}</h3>
							<ul className="review-picks">
								{commits.map((commit) => (
									<li key={commit.sha}>
										<button type="button" className="review-pick" aria-current={commit.sha === shown?.sha || undefined} onClick={() => {
											setPicked(commit.sha);
											if (changes.current) changes.current.scrollTop = 0;
										}}>
											<span className="review-pick-title">{titleOf(commit, review.baseBranch)}</span>
											<PickStats commit={commit} read={read.get(commit.sha)!} />
										</button>
									</li>
								))}
							</ul>
						</>
					)}
					{toGo > 0 && <p className="muted review-togo">{count(toGo, "more task")} to go</p>}
				</section>
				<section className="review-changes" ref={changes} tabIndex={0} aria-label={shown ? `Changes: ${titleOf(shown, review!.baseBranch)}` : "Changes"}>
					{top}
					{shown ? (
						<>
							<div className="review-task">
								<h3 className="review-task-title">{titleOf(shown, review!.baseBranch)}</h3>
								<span className="review-sha">{shown.sha.slice(0, 7)}</span>
							</div>
							{shown.kind === "update" ? <UpdateChanges key={shown.sha} commit={shown} read={read.get(shown.sha)!} /> : <CommitChanges key={shown.sha} commit={shown} read={read.get(shown.sha)!} />}
						</>
					) : (review || over) && (
						<div className="review-empty">
							{over ? <p className="muted">{error}</p> : (
								<>
									<p className="review-empty-title">Nothing to review yet</p>
									<p className="muted">Each finished task shows up here with its changes.</p>
								</>
							)}
						</div>
					)}
				</section>
			</div>
		</WorkerBody>
	);
}

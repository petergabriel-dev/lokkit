import { useEffect, useRef, useState, type Ref } from "react";
import type { BuildReview as ReviewData, ReviewCommit } from "../main/builds.ts";
import type { BuildView } from "../main/policy.ts";
import { commitStats, readCommitDiff, type CommitDiff } from "./diff.ts";
import { DiffFileView, RawDiff } from "./Diff.tsx";
import { MergeRefusedOffers, type OfferProps } from "./Offer.tsx";
import { WorkerBody } from "./WorkerModal.tsx";

export type { ReviewData };

interface Props {
	build: Pick<BuildView, "id" | "status" | "baseBranch" | "branch" | "ready" | "pendingChange"> & Partial<Pick<BuildView, "done" | "total">>;
	/** The plan's title: the view's accessible name, known before the review loads. */
	title: string;
	review?: ReviewData;
	loading: boolean;
	error?: string;
	/** What the last Merge did, announced to screen readers. */
	notice?: string;
	busy?: "merge" | "changes";
	onRefresh(): void;
	/** Sends the request with the commit this review shows. The main process confirms with the user (invariant 10). */
	onMerge(head: string): void;
	onRequestChanges(note: string): void;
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

/** The review's commits read into files, each once per sha; the cache keeps only these. */
export function readReview(commits: readonly ReviewCommit[]): ReadonlyMap<string, CommitDiff> {
	const keep = new Set(commits.map((c) => c.sha));
	for (const sha of READ.keys()) if (!keep.has(sha)) READ.delete(sha);
	for (const commit of commits) if (!READ.has(commit.sha)) READ.set(commit.sha, readCommitDiff(commit));
	return READ;
}

/** The picked commit: the one asked for while the review still has it, else the first, also when the merge is refused. */
export const pickCommit = (commits: readonly ReviewCommit[], picked: string | undefined): ReviewCommit | undefined =>
	commits.find((c) => c.sha === picked) ?? commits[0];

/** A commit's line under its title: "changes · 2 files +7 −1"; the counts only when the diff is whole, each when not zero. */
function PickStats({ commit, read }: { commit: ReviewCommit; read: CommitDiff }) {
	const { files, adds, dels } = commitStats(read);
	return (
		<span className="review-pick-stats">
			{commit.kind === "changes" ? "changes · " : ""}{count(files, "file")}
			{adds !== undefined && adds > 0 && <> <span className="diff-plus">+{adds}</span></>}
			{dels !== undefined && dels > 0 && <> <span className="diff-minus">−{dels}</span></>}
		</span>
	);
}

/** The picked commit's changes: one block per file, or the whole diff when it can't be read into files, so nothing is hidden. */
function CommitChanges({ commit, read }: { commit: ReviewCommit; read: CommitDiff }) {
	if (commit.files.length === 0) return <p className="muted">No files changed.</p>;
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

// A Build's commits, task by task: the finished tasks on the left, the picked one's changes on the right, then Merge
// and Request changes. Commit titles, file names, diffs, the setup command's output and the agent's findings are
// agent-written: they render only as React text, never as markup or links (invariant 10).
// M10b: the WorkerModal's Review tab; its Close and Esc take the user back (no Back to conversation).
export function BuildReview({ build, title, review, loading, error, notice, busy, onRefresh, onMerge, onRequestChanges, waiting, onCancelMerge, offers }: Props) {
	const [note, setNote] = useState("");
	// Cancel merge takes focus when the wait starts only if Merge had it (the click that started it).
	const cancel = useRef<HTMLButtonElement>(null);
	const fromMerge = useRef(false);
	const waits = waiting !== undefined;
	useEffect(() => {
		if (waits && fromMerge.current) cancel.current?.focus();
		if (!waits) fromMerge.current = false;
	}, [waits]);
	// L40: Merge is off until a review allows it, so once the last offer is committed the review reloads by itself. The
	// refusal goes with it: the focus it held goes to Merge, which still asks before it merges, or to Refresh.
	const merge = useRef<HTMLButtonElement>(null);
	const refresh = useRef<HTMLButtonElement>(null);
	const reloading = useRef(false);
	useEffect(() => {
		if (loading || !reloading.current) return;
		reloading.current = false;
		if (document.activeElement === document.body) (merge.current?.disabled ? refresh : merge).current?.focus();
	}, [loading]);
	const active = build.status === "active";
	const refused = review && "refused" in review.merge ? review.merge : undefined;
	const setup = review?.setup && (review.setup.timedOut || review.setup.exit !== 0) ? review.setup : undefined;
	// Merge is of the commit shown here: nothing to send until a review has loaded and allows it.
	const canMerge = active && review !== undefined && !refused && !loading && !busy;
	// L42: Refresh isn't disabled while it can't run, which would drop the focus its press left there.
	const off = loading || busy !== undefined;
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
					{build.pendingChange && <p className="muted">You asked for changes: {build.pendingChange.note}</p>}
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

	const foot = (
		<div className="review-actions">
			<p className="review-notice" aria-live="polite">{notice}</p>
			{active && (
				<label className="review-field">
					<span>Request changes</span>
					<textarea className="review-note" rows={2} maxLength={MAX_NOTE} value={note} disabled={!build.ready || busy !== undefined}
						onChange={(event) => setNote(event.target.value)} />
				</label>
			)}
			{active && waiting && onCancelMerge && (
				<CheckoutWaitBlock title="Merge waits for the checkout" line={waiting.line} cancel="Cancel merge" onCancel={onCancelMerge} buttonRef={cancel} />
			)}
			{active && (
				<div className="review-buttons">
					<button type="button" className="button button-small" disabled={!canRequest || waits} aria-busy={busy === "changes"} onClick={() => onRequestChanges(note.trim())}>
						{busy === "changes" ? "Sending…" : "Request changes"}
					</button>
					<button type="button" className="button button-small button-primary" ref={merge} disabled={!canMerge || waits} aria-busy={busy === "merge" && !waits} onClick={() => {
						fromMerge.current = true;
						if (review) onMerge(review.head);
					}}>
						{busy === "merge" && !waits ? "Merging…" : "Merge"}
					</button>
					<button type="button" className="button button-small" ref={refresh} aria-disabled={off || undefined} onClick={() => !off && onRefresh()}>Refresh</button>
				</div>
			)}
		</div>
	);

	return (
		<WorkerBody foot={foot}>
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
											<span className="review-pick-title">{commit.title}</span>
											<PickStats commit={commit} read={read.get(commit.sha)!} />
										</button>
									</li>
								))}
							</ul>
						</>
					)}
					{toGo > 0 && <p className="muted review-togo">{count(toGo, "more task")} to go</p>}
				</section>
				<section className="review-changes" ref={changes} tabIndex={0} aria-label={shown ? `Changes: ${shown.title}` : "Changes"}>
					{top}
					{shown ? (
						<>
							<div className="review-task">
								<h3 className="review-task-title">{shown.title}</h3>
								<span className="review-sha">{shown.sha.slice(0, 7)}</span>
							</div>
							<CommitChanges key={shown.sha} commit={shown} read={read.get(shown.sha)!} />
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

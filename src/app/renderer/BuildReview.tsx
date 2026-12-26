import { useEffect, useRef, useState, type Ref } from "react";
import type { BuildReview as ReviewData } from "../main/builds.ts";
import type { BuildView } from "../main/policy.ts";
import { reviewSummary } from "./labels.ts";
import { MergeRefusedOffers, type OfferProps } from "./Offer.tsx";

export type { ReviewData };

interface Props {
	build: Pick<BuildView, "id" | "status" | "baseBranch" | "branch" | "ready" | "pendingChange">;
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
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// A Build's commits, task by task, with Merge and Request changes. Commit titles, file names, diffs,
// the setup command's output and the agent's findings are agent-written: they render only as React
// text, never as markup or links (invariant 10).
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
	// One commit open at a time, the first to begin with; none when the merge is refused, so the refusal is near.
	const [picked, setPicked] = useState<string | null>();
	const shown = picked === undefined ? (refused ? null : review?.commits[0]?.sha ?? null) : picked;
	const canRequest = active && build.ready && !busy && note.trim().length > 0;

	return (
		<section className="review review-modal" data-mode="build" aria-label={`Review: ${title}`}>
			{/* The modal's header carries the title; the intro line says what Merge does. How the Build would merge wraps under it (row 54). */}
			<p className="review-intro">Task by task, oldest first. Merging takes the reviewed commits into main.</p>
			<p className="review-summary">
				{review ? reviewSummary(review) : `${build.baseBranch} ← ${build.branch}`}
			</p>
			<div className="review-body">
				{loading && <p className="muted" aria-live="polite">Loading review…</p>}
				{error && <p className="error review-error" role="alert">{error}</p>}
				<p className="review-notice" aria-live="polite">{notice}</p>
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
						{review.commits.length === 0 && <p className="muted">No commits yet.</p>}
						{review.commits.map((commit) => {
							const open = commit.sha === shown;
							return (
								<section key={commit.sha} className="review-commit" aria-labelledby={`commit-${commit.sha}`}>
									<h2 id={`commit-${commit.sha}`}>
										<button type="button" className="review-commit-toggle" aria-expanded={open} onClick={() => setPicked(open ? null : commit.sha)}>
											<span className="review-commit-title">{commit.title}</span>
											<span className="review-sha">{commit.kind === "changes" ? "changes · " : ""}{commit.sha.slice(0, 7)}</span>
											<span className="review-commit-show" aria-hidden="true">{open ? "Hide" : "Show"}</span>
										</button>
									</h2>
									{open && (
										<>
											{commit.files.length > 0
												? <ul className="review-files">{commit.files.map((file) => <li key={file.path}>{file.status} {file.path}</li>)}</ul>
												: <p className="muted">No files changed.</p>}
											{commit.diff && <pre className="review-diff" tabIndex={0} aria-label={`Diff of ${commit.title}`}>{commit.diff}</pre>}
											{commit.truncated && <p className="muted">{commit.diff ? "Diff truncated." : "Diff left out: truncated at the size limit."}</p>}
										</>
									)}
								</section>
							);
						})}
					</>
				)}
			</div>
			<div className="review-actions">
				{active && (
					<>
						<label className="review-field">
							<span>Request changes</span>
							<textarea className="review-note" rows={2} maxLength={MAX_NOTE} value={note} disabled={!build.ready || busy !== undefined}
								onChange={(event) => setNote(event.target.value)} />
						</label>
						{refused?.uncommitted && <MergeRefusedOffers files={refused.files ?? NO_FILES} offers={offers} onAllCommitted={() => {
							reloading.current = true;
							onRefresh();
						}} />}
						{refused && !refused.uncommitted && (
							<div className="muted review-reason">
								{refused.refused}
								{refused.files && <ul className="review-files">{refused.files.map((path) => <li key={path}>{path}</li>)}</ul>}
							</div>
						)}
					</>
				)}
				{active && waiting && onCancelMerge && (
					<CheckoutWaitBlock title="Merge waits for the checkout" line={waiting.line} cancel="Cancel merge" onCancel={onCancelMerge} buttonRef={cancel} />
				)}
				<div className="review-buttons">
					{active && (
						<>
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
						</>
					)}
				</div>
			</div>
		</section>
	);
}

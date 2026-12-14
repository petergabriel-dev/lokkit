import { useState } from "react";
import type { BuildReview as ReviewData } from "../main/builds.ts";
import type { BuildView } from "../main/policy.ts";
import { reviewSummary } from "./labels.ts";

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
	onBack(): void;
	onRefresh(): void;
	/** Sends the request with the commit this review shows. The main process confirms with the user (invariant 10). */
	onMerge(head: string): void;
	onRequestChanges(note: string): void;
}

const MAX_NOTE = 2000;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

// A Build's commits, task by task, with Merge and Request changes. Commit titles, file names, diffs,
// the setup command's output and the agent's findings are agent-written: they render only as React
// text, never as markup or links (invariant 10).
export function BuildReview({ build, title, review, loading, error, notice, busy, onBack, onRefresh, onMerge, onRequestChanges }: Props) {
	const [note, setNote] = useState("");
	const active = build.status === "active";
	const refused = review && "refused" in review.merge ? review.merge : undefined;
	const setup = review?.setup && (review.setup.timedOut || review.setup.exit !== 0) ? review.setup : undefined;
	// Merge is of the commit shown here: nothing to send until a review has loaded and allows it.
	const canMerge = active && review !== undefined && !refused && !loading && !busy;
	const canRequest = active && build.ready && !busy && note.trim().length > 0;

	return (
		<main className="panel review" data-mode="build" aria-label={`Review: ${title}`}>
			{/* The plan's title alone, so it isn't cut off; how the Build would merge wraps under it (row 54). */}
			<div className="panel-header">
				<span className="panel-title"><span className="panel-what">{title}</span></span>
			</div>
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
						{review.commits.map((commit) => (
							<section key={commit.sha} className="review-commit" aria-labelledby={`commit-${commit.sha}`}>
								<h2 id={`commit-${commit.sha}`}>
									{commit.title} <span className="muted review-sha">{commit.kind === "changes" ? "changes · " : ""}{commit.sha.slice(0, 7)}</span>
								</h2>
								{commit.files.length > 0
									? <ul className="review-files">{commit.files.map((file) => <li key={file.path}>{file.status} {file.path}</li>)}</ul>
									: <p className="muted">No files changed.</p>}
								{commit.diff && <pre className="review-diff" tabIndex={0} aria-label={`Diff of ${commit.title}`}>{commit.diff}</pre>}
								{commit.truncated && <p className="muted">{commit.diff ? "Diff truncated." : "Diff left out: truncated at the size limit."}</p>}
							</section>
						))}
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
						{refused && (
							<div className="muted review-reason">
								{refused.refused}
								{refused.files && <ul className="review-files">{refused.files.map((path) => <li key={path}>{path}</li>)}</ul>}
							</div>
						)}
					</>
				)}
				<div className="review-buttons">
					{active && (
						<>
							<button type="button" className="button button-small" disabled={!canRequest} aria-busy={busy === "changes"} onClick={() => onRequestChanges(note.trim())}>
								{busy === "changes" ? "Sending…" : "Request changes"}
							</button>
							<button type="button" className="button button-small" disabled={!canMerge} aria-busy={busy === "merge"} onClick={() => review && onMerge(review.head)}>
								{busy === "merge" ? "Merging…" : "Merge"}
							</button>
							<button type="button" className="button button-small" disabled={loading || busy !== undefined} onClick={onRefresh}>Refresh</button>
						</>
					)}
					<button type="button" className="button button-small" onClick={onBack}>Back to conversation</button>
				</div>
			</div>
		</main>
	);
}

// The worker window's Plan and Plan & tasks tabs (docs/design/components/WorkerModal.md, "Plan, and Plan & tasks"):
// the plan's whole saved text on the left, never cut or folded (D16), and one list of its tasks on the right. The
// text is agent text: it goes through AgentText only (invariant 10), and it is exactly the saved body (invariant 9).
import { useEffect, useState } from "react";
import type { BuildView, Cli, DiffResult, PlanResult, ProjectStateView } from "../main/policy.ts";
import type { PlanTask } from "../main/plans.ts";
import type { PlanRecord } from "../main/store.ts";
import { Icon } from "./Icon.tsx";
import { planStatus } from "./labels.ts";
import { PlanText } from "./PlanCard.tsx";
import { ApproveBuild, buildOf, Changes, withOrder, type BuildChoice } from "./PlansPane.tsx";
import { revisionOf } from "./work.ts";

/** A plan read with getPlan. */
export type PlanBody = Extract<PlanResult, { ok: true }>;

/** A revision's tasks against the Build's plan, by task id (stable for the same title): kept, added and removed. */
export function taskChanges(current: readonly PlanTask[], revision: readonly PlanTask[]): { kept: PlanTask[]; added: PlanTask[]; removed: PlanTask[] } {
	const before = new Set(current.map((t) => t.id));
	const after = new Set(revision.map((t) => t.id));
	return { kept: revision.filter((t) => before.has(t.id)), added: revision.filter((t) => !before.has(t.id)), removed: current.filter((t) => !after.has(t.id)) };
}

export interface WorkerPlanProps {
	body: PlanBody;
	plan: PlanRecord;
	plans: readonly PlanRecord[];
	/** For the plan's status line and whether it is a Build's revision. */
	builds: BuildView[];
	/** Orders: for its Build's words in the status line (`planStatus`). */
	orders?: ProjectStateView["orders"];
	/** The Build's ticks: a ticked task is done. */
	ticks?: readonly { task: string; commit: string }[];
	/** The Build's session is working: its first task without a tick turns. */
	working?: boolean;
	/** A Build's waiting plan change: the agent's reason, and the revised plan once it is saved. */
	change?: { reason: string; revision?: PlanBody };
	/** "Based on" and "Replaced by" switch the plan shown. */
	onOpen?(id: string): void;
}

/** The two panes: "Plan", the text with what's said about it above, and "Tasks", the list with each task's progress. */
export function WorkerPlan({ body, plan, plans, builds, orders, ticks, working = false, change, onOpen }: WorkerPlanProps) {
	const revisionFor = revisionOf(builds, plan);
	// A revision opens with its changes shown: they are what the user approves.
	const [showChanges, setShowChanges] = useState(revisionFor !== undefined);
	const [diff, setDiff] = useState<DiffResult>();
	useEffect(() => {
		if (!showChanges || diff || !plan.basedOn) return;
		let live = true;
		void window.lokkit.diffPlan(plan.id).then((result) => live && setDiff(result));
		return () => {
			live = false;
		};
	}, [showChanges, diff, plan.id, plan.basedOn]);

	const title = (id: string) => plans.find((p) => p.id === id)?.title ?? id;
	// With a revised plan, its text and its list; until then, the current plan's (D11).
	const shown = change?.revision ?? body;
	const changes = change?.revision ? taskChanges(body.tasks, change.revision.tasks) : undefined;
	const added = new Set(changes?.added.map((t) => t.id));
	const done = new Set(ticks?.map((t) => t.task));
	const doing = working ? shown.tasks.find((t) => !done.has(t.id))?.id : undefined;
	const doneCount = shown.tasks.filter((t) => done.has(t.id)).length;

	return (
		<div className="worker-split worker-split-plan">
			<section className="worker-doc" tabIndex={0} aria-label="Plan">
				<div className="worker-doc-in">
					<p className="muted worker-doc-status">{planStatus(plan, withOrder(buildOf(builds, plan), orders), revisionFor !== undefined)}</p>
					{(plan.basedOn || plan.replacedBy) && onOpen && (
						<p className="plan-lineage">
							{plan.basedOn && <button type="button" className="pane-link" onClick={() => onOpen(plan.basedOn!)}>Based on {title(plan.basedOn)}</button>}
							{plan.replacedBy && <button type="button" className="pane-link" onClick={() => onOpen(plan.replacedBy!)}>Replaced by {title(plan.replacedBy)}</button>}
						</p>
					)}
					{plan.basedOn && (
						<div>
							<button type="button" className="pane-link" aria-pressed={showChanges} onClick={() => setShowChanges((v) => !v)}>
								{showChanges ? "Hide changes" : "Show changes"}
							</button>
							{showChanges && <Changes diff={diff} />}
						</div>
					)}
					{change && (
						// The Build agent's reason is agent text: plain text only (invariant 10).
						<div className="worker-change" role="alert">
							<p className="worker-change-title">The Build wants to change this plan</p>
							<p>{change.reason}</p>
						</div>
					)}
					{shown.warnings.length > 0 && (
						<section aria-label="Warnings">
							<h3 className="worker-doc-head">Warnings ({shown.warnings.length})</h3>
							<ul className="plan-warnings">{shown.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
						</section>
					)}
					{/* Only while its revision waits for approval: the body read before the approval still carries it (row 66). */}
					{body.proposal && revisionFor && (
						<section className="plan-proposal" aria-label="The Build agent's proposal">
							<h3 className="worker-doc-head">The Build agent's proposal</h3>
							<p>{body.proposal.reason}</p>
							<pre className="plan-text">{body.proposal.text}</pre>
						</section>
					)}
					<PlanText text={shown.text} />
				</div>
			</section>
			<section className="worker-tasks" tabIndex={0} aria-label="Tasks">
				<h3 className="worker-tasks-head">
					<span>{shown.tasks.length} {shown.tasks.length === 1 ? "task" : "tasks"}</span>
					{ticks !== undefined && <span>{doneCount} done</span>}
				</h3>
				{shown.tasks.length === 0 ? <p className="muted worker-tasks-none">No tasks.</p> : (
					<ol className="worker-task-list">
						{shown.tasks.map((t, i) => {
							const state = done.has(t.id) ? "done" : t.id === doing ? "doing" : "todo";
							return (
								<li key={t.id} data-s={state}>
									<span className="worker-task-mark">
										{state === "done" ? <><Icon name="check" size="line" /><span className="visually-hidden">done</span></>
											: state === "doing" ? <><Icon name="loader-circle" size="line" /><span className="visually-hidden">being built</span></>
												: i + 1}
									</span>
									<span className="worker-task-title">{t.title}</span>
									{added.has(t.id) && <span className="worker-task-new">New</span>}
								</li>
							);
						})}
					</ol>
				)}
				{changes && changes.removed.length > 0 && (
					<>
						<h3 className="worker-tasks-head worker-tasks-removed">Removed</h3>
						<ul className="worker-task-list" aria-label="Removed">
							{changes.removed.map((t) => <li key={t.id} data-s="removed"><span className="worker-task-mark" aria-hidden="true">–</span><span className="worker-task-title">{t.title}</span></li>)}
						</ul>
					</>
				)}
			</section>
		</div>
	);
}

export interface PlanBarProps {
	plan: PlanRecord;
	builds: BuildView[];
	onRestore(id: string): Promise<string | undefined>;
	onApprove?(planId: string, choice: BuildChoice): void;
	onApproveRevision?(buildId: string, planId: string): void;
	/** The agent that would build it: the planner's request, or the planner's own (as builds.ts reads it). */
	agent?: Cli;
	/** The agents signed in, for the picker (M9b). */
	connected?: readonly Cli[];
	/** Each agent's last reported model list, from the project state (M8b). */
	models?: ProjectStateView["models"];
	/** The plan whose Build is starting, or the revision being approved, if any. */
	approving?: string;
	approveError?: string;
	/** Why no Build can start: the project's open Builds are at the cap. Main counts them (M6). */
	buildCap?: string;
}

/** A planner's Plan bar for the plan it shows: Approve Build… on a draft, Approve revision… on a Build's revision, Restore when cleared, else none. */
export function planBarKind(plan: PlanRecord, builds: readonly BuildView[], canApprove: boolean): "approve" | "revision" | "restore" | undefined {
	if (plan.status === "cleared") return "restore";
	if (plan.status !== "draft") return undefined;
	if (revisionOf(builds, plan)) return "revision";
	return canApprove ? "approve" : undefined;
}

/**
 * A planner's Plan bar (D9). Each approval sends the id of the plan shown, and main confirms it natively with the same
 * words (invariants 1 and 9). `approveError` is the shown plan's only: App passes no other. Clear draft is in "…".
 */
export function PlanBar({ plan, builds, onRestore, onApprove, onApproveRevision, agent, connected = [], models, approving, approveError, buildCap }: PlanBarProps) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();
	const kind = planBarKind(plan, builds, onApprove !== undefined);
	if (kind === "approve") {
		return <ApproveBuild bar plan={plan} agent={agent} models={models} connected={connected} approving={approving} error={approveError} buildCap={buildCap} onApprove={onApprove!} />;
	}
	const revisionFor = kind === "revision" ? revisionOf(builds, plan) : undefined;
	if (revisionFor && onApproveRevision) {
		return (
			<div className="worker-bar">
				{approveError && <p className="error" role="alert">{approveError}</p>}
				<div className="worker-bar-line">
					<span className="worker-bar-acts">
						<button type="button" className="button button-small button-primary" disabled={approving !== undefined} aria-busy={approving === plan.id || undefined}
							onClick={() => onApproveRevision(revisionFor.id, plan.id)}>
							{approving === plan.id ? "Approving…" : "Approve revision…"}
						</button>
					</span>
				</div>
			</div>
		);
	}
	if (kind !== "restore") return null;
	const restore = async () => {
		setBusy(true);
		setError(undefined);
		try {
			setError(await onRestore(plan.id));
		} finally {
			setBusy(false);
		}
	};
	return (
		<div className="worker-bar">
			{error && <p className="error" role="alert">{error}</p>}
			<div className="worker-bar-line">
				<span className="worker-bar-acts">
					<button type="button" className="button button-small" disabled={busy} aria-busy={busy} onClick={() => void restore()}>Restore</button>
				</span>
			</div>
		</div>
	);
}

const tasks = (n: number) => `${n} ${n === 1 ? "task" : "tasks"}`;

/** A plan change's sentence, each part only when non-zero: "Adds 1 task. Removes 2 tasks. The 2 finished tasks stay as they are." */
export function changeSentence(changes: { added: readonly unknown[]; removed: readonly unknown[] }, finished: number): string {
	return [
		changes.added.length > 0 && `Adds ${tasks(changes.added.length)}.`,
		changes.removed.length > 0 && `Removes ${tasks(changes.removed.length)}.`,
		finished > 0 && (finished === 1 ? "The 1 finished task stays as it is." : `The ${finished} finished tasks stay as they are.`),
	].filter(Boolean).join(" ");
}

export interface ChangeBarProps {
	buildId: string;
	/** The Build's plan, and the revised plan once it is read; Approve revision… shows only with the revised text shown. */
	body?: PlanBody;
	revision?: PlanBody;
	finished: number;
	busy?: "approve" | "dismiss";
	error?: string;
	onApproveRevision(buildId: string, planId: string): void;
	onDismiss(buildId: string): void;
}

/**
 * A Build's Plan & tasks bar on a plan change: the sentence, Dismiss and Approve revision… (primary). Approve revision…
 * sends the id of the revision whose text is shown; main confirms it natively (invariants 1 and 9).
 */
export function ChangeBar({ buildId, body, revision, finished, busy, error, onApproveRevision, onDismiss }: ChangeBarProps) {
	const sentence = body && revision ? changeSentence(taskChanges(body.tasks, revision.tasks), finished) : "";
	return (
		<div className="worker-bar">
			{error && <p className="error" role="alert">{error}</p>}
			<div className="worker-bar-line">
				{sentence && <p className="worker-bar-text">{sentence}</p>}
				<span className="worker-bar-acts">
					<button type="button" className="button button-small" disabled={busy !== undefined} aria-busy={busy === "dismiss" || undefined} onClick={() => onDismiss(buildId)}>
						{busy === "dismiss" ? "Dismissing…" : "Dismiss"}
					</button>
					{revision && (
						<button type="button" className="button button-small button-primary" disabled={busy !== undefined} aria-busy={busy === "approve" || undefined}
							onClick={() => onApproveRevision(buildId, revision.plan.id)}>
							{busy === "approve" ? "Approving…" : "Approve revision…"}
						</button>
					)}
				</span>
			</div>
		</div>
	);
}

/** Reads a plan's body with getPlan, once per id: undefined while it loads. */
export function usePlanBody(id: string | undefined): PlanResult | undefined {
	const [read, setRead] = useState<{ id: string; result: PlanResult }>();
	useEffect(() => {
		if (id === undefined) return;
		let live = true;
		void window.lokkit.getPlan(id).then((result) => live && setRead({ id, result }));
		return () => {
			live = false;
		};
	}, [id]);
	return read && read.id === id ? read.result : undefined;
}

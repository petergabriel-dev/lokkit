import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { BuildView, Cli, DiffResult, ModelOption, PlanResult, ProjectStateView } from "../main/policy.ts";
import type { SectionDiff } from "../main/plans.ts";
import type { NoteRecord, PlanRecord } from "../main/store.ts";
import { IconButton } from "./Icon.tsx";
import { CLI_LABELS, conversationName, planStatus, planThreadName, when } from "./labels.ts";
import { CheckoutWaitBlock } from "./BuildReview.tsx";
import { SessionPicker } from "./SessionPanel.tsx";
import { revisionOf } from "./work.ts";

interface Props {
	state: ProjectStateView;
	/** M10b: opens the plan's planner in the WorkerModal, on Plan. Called only for a plan whose thread is a planner's. */
	onOpenPlan(planId: string): void;
	/** M10b: opens the plan's Build in the WorkerModal. */
	onOpenBuild(buildId: string): void;
	/** M10b: below 1,200 px it overlays the conversation's right side; Esc closes it and returns focus. */
	overlay?: boolean;
	onClose?(): void;
	/** Asks to set up the project's engineering docs. The main process confirms with the user. */
	onInitDocs?(): void;
	/** Docs setup is waiting for the user's confirmation, or running. */
	docsBusy?: boolean;
	/** Why docs setup was refused, or what it couldn't do. */
	docsError?: string;
	/** What docs setup did: its commit, or what it left for the user. */
	docsNotice?: string;
	/** M10a: docs setup waits for the checkout: who holds it, and the block's line (checkoutWait). */
	docsWaiting?: { name: string; line: string };
	/** M10a: Cancel setup: the window sends checkout:cancel-wait for the docs setup. */
	onCancelSetup?(): void;
	/** Opens this plan when it changes. `at` makes the same plan open again. */
	show?: { plan: string; at: number };
}

/** M10b: the width at and above which the library is a column, and below which it's hidden until opened. */
export const PLANS_WIDE = 1200;

/** M10b: the user's last show or hide, with the side of 1,200 px it was made on. */
export type PlansChoice = { shown: boolean; wide: boolean } | undefined;

/**
 * M10b: whether the library shows. With no choice: shown at 1,200 px and wider, hidden below. A choice wins at any
 * width until the window crosses 1,200 px again.
 */
export function plansVisible(width: number, choice: PlansChoice): boolean {
	const wide = width >= PLANS_WIDE;
	return choice !== undefined && choice.wide === wide ? choice.shown : wide;
}

type Tab = "plans" | "notes";
const TABS: { id: Tab; label: string }[] = [{ id: "plans", label: "Plans" }, { id: "notes", label: "Notes" }];
const ORDER: Record<PlanRecord["status"], number> = { draft: 0, active: 1, completed: 2, cleared: 3 };
const NOTE_TYPES = ["requirement", "decision", "constraint", "question", "preference", "implementation", "lesson"] as const satisfies readonly NoteRecord["type"][];
const NOTE_HEADINGS: Record<NoteRecord["type"], string> = {
	requirement: "Requirements", decision: "Decisions", constraint: "Constraints", question: "Questions",
	preference: "Preferences", implementation: "Implementation", lesson: "Lessons",
};
const CHANGE: Record<SectionDiff["change"], string> = { same: "same", changed: "changed", added: "added", removed: "removed" };

/** A plan's Build: the one that's running or merged; a discarded Build left its plan a draft. */
export const buildOf = (builds: BuildView[], plan: PlanRecord): BuildView | undefined =>
	plan.status === "active" || plan.status === "completed" ? builds.find((b) => b.plan === plan.id && b.status !== "discarded") : undefined;

/** A plan's status in words, with its Build's (labels.ts `planStatus`). */
function PlanStatus({ plan, builds }: { plan: PlanRecord; builds: BuildView[] }) {
	const words = planStatus(plan, buildOf(builds, plan), revisionOf(builds, plan) !== undefined);
	return plan.status === "active" ? <span className="plan-progress">{words}</span> : <>{words}</>;
}

/** Focuses the pane's selected tab (⇧F6). */
export function focusPlans(): void {
	document.querySelector<HTMLElement>('.pane-tab[aria-selected="true"]')?.focus();
}

// M10b: a read-only library of every plan and note in the project; it follows no selection. Every action on a plan
// lives in its planner's WorkerModal or on its Build's row: no Approve, Clear, Restore or revision here.
// Agent text (titles, plan bodies, notes) is rendered only as React text: never markup, never a link (invariant 10).
export function PlansPane({ state, onOpenPlan, onOpenBuild, overlay = false, onClose, onInitDocs, docsBusy, docsError, docsNotice, docsWaiting, onCancelSetup, show }: Props) {
	const [tab, setTab] = useState<Tab>("plans");
	// A plan with no planner (an old or adopted thread) opens read-only here, as before.
	const [planId, setPlanId] = useState<string>();
	const tabs = useRef<HTMLDivElement>(null);
	const scroller = useRef<HTMLDivElement>(null);
	const opener = useRef<Element | null>(null);
	useEffect(() => {
		if (overlay) opener.current = document.activeElement;
	}, [overlay]);

	const threads = new Map(state.threads.map((t) => [t.id, t]));
	const threadName = (id: string): string => planThreadName(threads.get(id));
	/** A plan's or note's conversation: its planner's, or its own when it carries one. */
	const conversationOf = (thread: string | undefined, own?: string): string | undefined => {
		const id = own ?? (thread === undefined ? undefined : threads.get(thread)?.startedBy);
		const record = id === undefined ? undefined : threads.get(id);
		return record ? conversationName(record) : undefined;
	};

	const openPlan = (id: string | undefined) => {
		if (id !== undefined && threads.get(state.plans.find((p) => p.id === id)?.thread ?? "")?.mode === "plan") return onOpenPlan(id);
		setPlanId(id);
		scroller.current?.scrollTo({ top: 0 });
	};

	useEffect(() => {
		if (!show) return;
		setTab("plans");
		openPlan(show.plan);
		// openPlan is recreated each render; only a new request opens a plan.
	}, [show?.plan, show?.at]);

	// A plan that's no longer in the state closes its detail.
	const plan = state.plans.find((p) => p.id === planId);
	useEffect(() => {
		if (planId !== undefined && !plan) setPlanId(undefined);
	}, [planId, plan]);

	const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
		const index = TABS.findIndex((t) => t.id === tab);
		const next = { ArrowRight: (index + 1) % TABS.length, ArrowLeft: (index - 1 + TABS.length) % TABS.length, Home: 0, End: TABS.length - 1 }[event.key];
		if (next === undefined) return;
		event.preventDefault();
		setTab(TABS[next]!.id);
		tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
	};
	const close = () => {
		onClose?.();
		(opener.current as HTMLElement | null)?.focus?.();
	};
	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if (!overlay || event.key !== "Escape" || !onClose) return;
		event.preventDefault();
		close();
	};
	const noop = async () => undefined;

	return (
		<aside className="pane" data-overlay={overlay || undefined} aria-label="Plans and notes" onKeyDown={onKeyDown}>
			<div className="pane-head">
				<h2 className="pane-title">Plans and notes</h2>
				{overlay && onClose && <IconButton icon="x" name="Hide plans and notes" onClick={close} />}
			</div>
			<div className="pane-tabs" role="tablist" aria-label="Plans and notes" ref={tabs} onKeyDown={onTabKey}>
				{TABS.map((t) => (
					<button key={t.id} type="button" role="tab" id={`pane-tab-${t.id}`} className="pane-tab" aria-selected={tab === t.id}
						aria-controls={`pane-panel-${t.id}`} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}>
						{t.label}
					</button>
				))}
			</div>
			<div className="pane-body" ref={scroller} role="tabpanel" id={`pane-panel-${tab}`} aria-labelledby={`pane-tab-${tab}`}>
				{state.error && <p className="error pane-message" role="alert">{state.error}</p>}
				{tab === "plans" && (plan
					? <PlanDetail key={plan.id} plan={plan} plans={state.plans} builds={state.builds} threadName={threadName} onOpen={openPlan} onClear={noop} onRestore={noop} readOnly />
					: (
						<>
							{state.docsMissing && (
								<div className="pane-offer">
									<p className="pane-message">This project has no engineering docs.</p>
									{docsWaiting && onCancelSetup ? (
										<CheckoutWaitBlock title="Docs setup waits for the checkout" line={docsWaiting.line} cancel="Cancel setup" onCancel={onCancelSetup} />
									) : onInitDocs && (
										<button type="button" className="button button-small" disabled={docsBusy} aria-busy={docsBusy || undefined} onClick={onInitDocs}>
											{docsBusy ? "Setting up…" : "Set up docs…"}
										</button>
									)}
								</div>
							)}
							{docsError && <p className="error pane-message" role="alert">{docsError}</p>}
							<p className="muted pane-message pane-notice" aria-live="polite">{docsNotice}</p>
							<PlanList plans={state.plans} builds={state.builds} conversationOf={conversationOf} onOpen={openPlan} onOpenBuild={onOpenBuild} />
						</>
					))}
				{tab === "notes" && (state.notes.length
					? <NoteGroups notes={state.notes} conversationOf={(n) => conversationOf(n.thread)} />
					: <p className="muted pane-message">No notes yet.</p>)}
			</div>
		</aside>
	);
}

interface ListProps {
	plans: ProjectStateView["plans"];
	builds: BuildView[];
	conversationOf(thread: string | undefined, own?: string): string | undefined;
	onOpen(id: string): void;
	onOpenBuild(buildId: string): void;
}

/** A Build's tasks, one mark each, done ones filled. The words beside it say the same, so it is hidden from screen readers. */
export function TaskBar({ done, total }: { done: number; total: number }) {
	if (total < 1) return null;
	return <div className="task-bar" aria-hidden="true">{Array.from({ length: total }, (_, i) => <i key={i} data-done={i < done || undefined} />)}</div>;
}

/** M10b: each plan's title, then "<state> · <conversation>", and "Open its Build" when it has one; cleared plans apart. */
function PlanList({ plans, builds, conversationOf, onOpen, onOpenBuild }: ListProps) {
	const [showCleared, setShowCleared] = useState(false);
	const cleared = plans.filter((p) => p.status === "cleared").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	const shown = plans.filter((p) => p.status !== "cleared").sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.createdAt.localeCompare(a.createdAt));
	const meta = (p: ListProps["plans"][number]) => [planStatus(p, buildOf(builds, p), revisionOf(builds, p) !== undefined), conversationOf(p.thread, p.conversation)].filter(Boolean).join(" · ");
	return (
		<>
			{shown.length === 0 && <p className="muted pane-message">No plans yet.</p>}
			{shown.length > 0 && (
				<ul className="pane-list">
					{shown.map((p) => {
						const build = buildOf(builds, p);
						return (
							<li key={p.id}>
								<button type="button" className="pane-row" data-plan-id={p.id} onClick={() => onOpen(p.id)}>
									<span className="pane-row-title">{p.title}</span>
									<span className="pane-row-meta">{meta(p)}</span>
								</button>
								{build?.status === "active" && !build.ready && <TaskBar done={build.done} total={build.total} />}
								{build && <IconButton icon="hammer" name="Open its Build" className="pane-build" onClick={() => onOpenBuild(build.id)} />}
							</li>
						);
					})}
				</ul>
			)}
			{cleared.length > 0 && (
				<>
					<button type="button" className="button button-small" aria-pressed={showCleared} onClick={() => setShowCleared((v) => !v)}>
						{showCleared ? `Hide cleared (${cleared.length})` : `Show cleared (${cleared.length})`}
					</button>
					{showCleared && (
						<ul className="pane-list pane-cleared" aria-label="Cleared plans">
							{cleared.map((p) => (
								<li key={p.id} className="pane-cleared-row">
									<span className="pane-row-title">{p.title}</span>
									<span className="pane-row-meta">{meta(p)}</span>
									<button type="button" className="pane-link" onClick={() => onOpen(p.id)}>Open</button>
								</li>
							))}
						</ul>
					)}
				</>
			)}
		</>
	);
}

/** The agent, model and effort a Build is approved with (M9b): none is the planner's request and the agent's default. */
export interface BuildChoice {
	cli?: Cli;
	model?: string;
	effort?: string;
}

const AGENTS: readonly Cli[] = ["claude", "codex"];

export interface ApproveBuildProps {
	plan: PlanRecord;
	/** The agent the planner asked for, else the planner's own: where the Agent select starts. */
	agent?: Cli;
	/** Each agent's last reported model list, from the project state (M8b). */
	models?: ProjectStateView["models"];
	/** The agents signed in: the Agent select's choices, with `agent`. */
	connected: readonly Cli[];
	/** The plan whose Build is starting, if any. */
	approving?: string;
	error?: string;
	/** Why no Build can start: the project's open Builds are at the cap. Main counts them (M6). */
	buildCap?: string;
	onApprove(planId: string, choice: BuildChoice): void;
	/** More actions on Approve Build's line: the Plans pane's Clear. */
	children?: ReactNode;
}

/**
 * What ApproveBuild shows and sends, from the user's picks so far (pure, for the tests). The agent: the
 * user's, else the planner's request, else the planner's own, else the first signed in. The model and
 * effort: the user's, else the planner's suggestion for the agent it asked for while that agent's list
 * still has it, else the agent's default.
 */
export function approveChoice({ plan, agent, models, connected, picked, choice }: {
	plan: PlanRecord; agent?: Cli; models?: ProjectStateView["models"]; connected: readonly Cli[]; picked?: Cli; choice?: { model?: string; effort?: string };
}) {
	const cli = picked ?? agent ?? connected[0];
	const agents = AGENTS.filter((c) => c === cli || c === agent || connected.includes(c));
	const list: ModelOption[] | undefined = cli ? models?.[cli] : undefined;
	const request = plan.buildRequest;
	const suggested = request?.model !== undefined && request.cli === cli ? list?.find((m) => m.id === request.model) : undefined;
	const suggestedEffort = suggested && request?.effort !== undefined && suggested.efforts.includes(request.effort) ? request.effort : undefined;
	const current = choice ?? (suggested ? { model: suggested.id, ...(suggestedEffort !== undefined ? { effort: suggestedEffort } : {}) } : {});
	const chosen = list?.find((m) => m.id === current.model);
	// A list that changed since the pick drops a model it no longer has, and an effort that model doesn't offer.
	const model = chosen?.id;
	const effort = chosen && current.effort !== undefined && chosen.efforts.includes(current.effort) ? current.effort : undefined;
	// The agent goes with the request only once the user picked it, or when there was none to fall back on:
	// otherwise main reads the planner's request itself, and refuses one that changed during the dialog.
	const send: BuildChoice = {
		...(cli !== undefined && (picked !== undefined || agent === undefined) ? { cli } : {}),
		...(model !== undefined ? { model } : {}),
		...(effort !== undefined ? { effort } : {}),
	};
	return { cli, agents, list, suggested, suggestedEffort, model, effort, send };
}

/**
 * Approve Build with the agent, model and effort that build the plan (M9b, PlansPane.md): in the Plans
 * pane and in Home's card. It only sends the request: main checks the choice against the agent's saved
 * list and confirms with the user in a native dialog that names them (invariants 1 and 10).
 */
export function ApproveBuild({ plan, agent, models, connected, approving, error, buildCap, onApprove, children }: ApproveBuildProps) {
	const ids = useId();
	const [picked, setPicked] = useState<Cli>();
	const [choice, setChoice] = useState<{ model?: string; effort?: string }>();
	const { cli, agents, list, suggested, suggestedEffort, model, effort, send } = approveChoice({ plan, agent, models, connected, picked, choice });
	const off = approving !== undefined || buildCap !== undefined;
	const capped = buildCap !== undefined;
	return (
		<>
			{/* The agent, model and effort, before the button that starts it: the confirmation names them. */}
			<div className="plan-choice">
				<label className="picker">
					<span className="picker-label">Agent</span>
					<select className="picker-select" value={cli ?? ""} disabled={off || agents.length === 0}
						onChange={(e) => {
							const next = agents.find((c) => c === e.target.value);
							if (!next) return;
							// A new agent resets the model and effort to its defaults.
							setPicked(next);
							setChoice({});
						}}>
						{agents.length === 0 && <option value="" disabled>No agent signed in</option>}
						{agents.map((c) => <option key={c} value={c}>{CLI_LABELS[c]}</option>)}
					</select>
				</label>
				<SessionPicker models={list ?? []} model={model} effort={effort} labels={["Build model", "Build effort"]} defaults
					disabled={off} onChange={(next, level) => setChoice({ ...(next !== undefined ? { model: next } : {}), ...(level !== undefined ? { effort: level } : {}) })} />
				{!list && cli && <p className="muted plan-choice-note">Start a {CLI_LABELS[cli]} session once to list its models.</p>}
				{suggested && <p className="muted plan-choice-note">Suggested by the planner: {suggested.label}{suggestedEffort !== undefined ? ` · ${suggestedEffort}` : ""}</p>}
			</div>
			<p className="plan-actions">
				{/* Starting covers the setup command too, which can take minutes. At the cap, the reason is visible
				    text under the actions and the button's description, not a tooltip. */}
				<button type="button" className="button button-small button-primary" disabled={off || plan.taskCount === 0 || cli === undefined} aria-busy={approving === plan.id}
					aria-describedby={capped ? `${ids}-cap` : undefined}
					title={plan.taskCount === 0 ? "This plan has no tasks to build." : undefined} onClick={() => onApprove(plan.id, send)}>
					{approving === plan.id ? "Starting…" : "Approve Build"}
				</button>
				{children}
			</p>
			{capped && <p id={`${ids}-cap`} className="muted plan-cap">{buildCap}</p>}
			{error && <p className="error" role="alert">{error}</p>}
		</>
	);
}

export interface PlanDetailProps {
	plan: PlanRecord;
	plans: PlanRecord[];
	builds: BuildView[];
	threadName(id: string): string;
	onOpen(id: string | undefined): void;
	onClear(id: string): Promise<string | undefined>;
	onRestore(id: string): Promise<string | undefined>;
	onApprove?(planId: string, choice: BuildChoice): void;
	onApproveRevision?(buildId: string, planId: string): void;
	/** The agent that would build it: the planner's request, or the planner's own (as builds.ts reads it). */
	agent?: Cli;
	/** The agents signed in, for the Agent select (M9b). */
	connected?: readonly Cli[];
	/** Each agent's last reported model list, from the project state (M8b). */
	models?: ProjectStateView["models"];
	/** The plan whose Build is starting, or the revision being approved, if any. */
	approving?: string;
	approveError?: string;
	/** Why no Build can start: the project's open Builds are at the cap. Main counts them (M6). */
	buildCap?: string;
	/** M10b: in the WorkerModal's Plan tab: no "← Plans", and Clear reads "Clear draft". */
	inModal?: boolean;
	/** M10b: in the library: no action at all (no Approve, Clear, Restore or revision). */
	readOnly?: boolean;
}

export function PlanDetail({ plan, plans, builds, threadName, onOpen, onClear, onRestore, onApprove, onApproveRevision, approving, approveError, buildCap, agent, models, connected = [], inModal = false, readOnly = false }: PlanDetailProps) {
	const build = buildOf(builds, plan);
	// A draft the planner saved as a Build's revision: approving it switches that Build, not starts one.
	const revisionFor = revisionOf(builds, plan);
	// Approve Build, with its agent, model and effort (M9b): on a draft that isn't a revision.
	const approvable = !readOnly && plan.status === "draft" && !revisionFor && onApprove !== undefined;
	const [body, setBody] = useState<PlanResult>();
	const [diff, setDiff] = useState<DiffResult>();
	// A revision opens with its changes shown: they are what the user approves.
	const [showChanges, setShowChanges] = useState(revisionFor !== undefined);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();

	// A plan's text never changes after it's saved, so it's read once per plan.
	useEffect(() => {
		let live = true;
		void window.lokkit.getPlan(plan.id).then((result) => live && setBody(result));
		return () => {
			live = false;
		};
	}, [plan.id]);

	useEffect(() => {
		if (!showChanges || diff) return;
		let live = true;
		void window.lokkit.diffPlan(plan.id).then((result) => live && setDiff(result));
		return () => {
			live = false;
		};
	}, [showChanges, diff, plan.id]);

	const title = (id: string) => plans.find((p) => p.id === id)?.title ?? id;
	const change = async (action: (id: string) => Promise<string | undefined>) => {
		setBusy(true);
		setError(undefined);
		try {
			setError(await action(plan.id));
		} finally {
			setBusy(false);
		}
	};

	// Restore or Clear: on Approve Build's line when it shows.
	const clear = plan.status === "cleared" ? (
		<button type="button" className="button button-small" disabled={busy} aria-busy={busy} onClick={() => void change(onRestore)}>Restore</button>
	) : (
		// A plan that's being built, or was built, stays: its Build's history points at it.
		<button type="button" className="button button-small" disabled={busy || plan.status !== "draft" || approving === plan.id} aria-busy={busy}
			title={plan.status === "draft" ? undefined : "A plan that is being built, or was built, can't be cleared."} onClick={() => void change(onClear)}>
			{inModal ? "Clear draft" : "Clear"}
		</button>
	);

	return (
		<div className="plan">
			{!inModal && <button type="button" className="button button-small" data-back onClick={() => onOpen(undefined)}>← Plans</button>}
			<h2 className="plan-title">{plan.title}</h2>
			<p className="muted plan-meta"><PlanStatus plan={plan} builds={builds} /> · saved {when(plan.createdAt)} · {threadName(plan.thread)}</p>
			{build && <p className="plan-progress">{build.done} of {build.total} tasks done</p>}
			{(plan.basedOn || plan.replacedBy) && (
				<p className="plan-lineage">
					{plan.basedOn && <button type="button" className="pane-link" onClick={() => onOpen(plan.basedOn)}>Based on {title(plan.basedOn)}</button>}
					{plan.replacedBy && <button type="button" className="pane-link" onClick={() => onOpen(plan.replacedBy)}>Replaced by {title(plan.replacedBy)}</button>}
				</p>
			)}
			{readOnly ? null : approvable ? (
				<ApproveBuild plan={plan} agent={agent} models={models} connected={connected} approving={approving} error={approveError} buildCap={buildCap} onApprove={onApprove!}>
					{clear}
				</ApproveBuild>
			) : (
				<>
					<p className="plan-actions">
						{revisionFor && onApproveRevision && (
							<button type="button" className="button button-small" disabled={approving !== undefined} aria-busy={approving === plan.id || undefined}
								onClick={() => onApproveRevision(revisionFor.id, plan.id)}>
								{approving === plan.id ? "Approving…" : "Approve revision…"}
							</button>
						)}
						{clear}
					</p>
					{approveError && plan.status === "draft" && <p className="error" role="alert">{approveError}</p>}
				</>
			)}
			{error && <p className="error" role="alert">{error}</p>}
			{plan.basedOn && (
				<>
					<button type="button" className="pane-link" aria-pressed={showChanges} onClick={() => setShowChanges((v) => !v)}>
						{showChanges ? "Hide changes" : "Show changes"}
					</button>
					{showChanges && <Changes diff={diff} />}
				</>
			)}
			{/* Only while its revision waits for approval: the body read before the approval still carries it (row 66). */}
			{body?.ok && body.proposal && revisionFor && (
				// Written by the Build's agent, not the user: shown only as text (invariant 10).
				<section className="plan-proposal" aria-label="The Build agent's proposal">
					<h3>The Build agent's proposal</h3>
					<p>{body.proposal.reason}</p>
					<pre className="plan-text">{body.proposal.text}</pre>
				</section>
			)}
			{!body && <p className="muted" aria-live="polite">Loading…</p>}
			{body && !body.ok && <p className="error" role="alert">{body.error}</p>}
			{body?.ok && (
				<>
					{body.warnings.length > 0 && (
						<>
							<h3>Warnings ({body.warnings.length})</h3>
							<ul className="plan-warnings">{body.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
						</>
					)}
					<h3>Tasks ({body.tasks.length})</h3>
					{body.tasks.length > 0
						? (
							<ol className="plan-tasks">
								{body.tasks.map((t) => {
									const commit = build?.ticks.find((tick) => tick.task === t.id)?.commit;
									return (
										<li key={t.id} data-done={commit !== undefined || undefined}>
											{t.title}
											{commit !== undefined && (
												<span className="plan-task-done"> <span aria-hidden="true">✓</span><span className="visually-hidden">done, commit</span> <code>{commit.slice(0, 7)}</code></span>
											)}
										</li>
									);
								})}
							</ol>
						)
						: <p className="muted">No tasks.</p>}
					<h3>Plan</h3>
					<pre className="plan-text">{body.text}</pre>
				</>
			)}
		</div>
	);
}

/** How a plan differs from the one it's based on, section by section: here and in the plan's card in the chat. */
export function Changes({ diff }: { diff: DiffResult | undefined }) {
	if (!diff) return <p className="muted" aria-live="polite">Loading…</p>;
	if (!diff.ok) return <p className="error" role="alert">{diff.error}</p>;
	return (
		<section className="plan-changes" aria-label={`Changes from ${diff.base.title}`}>
			<h3>Changes from {diff.base.title}</h3>
			{diff.sections.length === 0 && <p className="muted">No sections.</p>}
			<ul>
				{diff.sections.map((s, i) => (
					<li key={i}>
						<span className="plan-section">{s.heading || "Before the first heading"}</span> · {CHANGE[s.change]}
						{s.lines && <pre className="plan-text">{s.lines.join("\n")}</pre>}
					</li>
				))}
			</ul>
		</section>
	);
}

/** M10b: notes grouped by type, as the library shows them; the WorkerModal's Notes tab uses it too. */
export function NoteGroups({ notes, conversationOf }: { notes: readonly NoteRecord[]; conversationOf?(note: NoteRecord): string | undefined }) {
	return (
		<>
			{NOTE_TYPES.map((type) => {
				const group = notes.filter((n) => n.type === type);
				if (group.length === 0) return null;
				return (
					<section key={type} className="notes">
						<h2>{NOTE_HEADINGS[type]} ({group.length})</h2>
						<ul>
							{group.map((n) => (
								<li key={n.id}>
									<span className="note-text">{n.text}</span>
									<span className="muted note-time">{[when(n.createdAt), conversationOf?.(n)].filter(Boolean).join(" · ")}</span>
								</li>
							))}
						</ul>
					</section>
				);
			})}
		</>
	);
}

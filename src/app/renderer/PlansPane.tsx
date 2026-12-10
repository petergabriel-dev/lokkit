import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { DiffResult, PlanResult, ProjectStateView } from "../main/policy.ts";
import type { SectionDiff } from "../main/plans.ts";
import type { NoteRecord, PlanRecord } from "../main/store.ts";
import { planThreadName, when } from "./labels.ts";

interface Props {
	state: ProjectStateView;
	/** The selected thread's saved id, for the notes of "This thread". */
	activeThreadId?: string;
	/** Each resolves with the refusal's message, or undefined when done. */
	onClear(id: string): Promise<string | undefined>;
	onRestore(id: string): Promise<string | undefined>;
}

type Tab = "plans" | "notes";
const TABS: { id: Tab; label: string }[] = [{ id: "plans", label: "Plans" }, { id: "notes", label: "Notes" }];
const STATUS: Record<PlanRecord["status"], string> = { draft: "Draft", active: "Active", completed: "Completed", cleared: "Cleared" };
const ORDER: Record<PlanRecord["status"], number> = { draft: 0, active: 1, completed: 2, cleared: 3 };
const NOTE_TYPES = ["requirement", "decision", "constraint", "question", "preference", "implementation", "lesson"] as const satisfies readonly NoteRecord["type"][];
const NOTE_HEADINGS: Record<NoteRecord["type"], string> = {
	requirement: "Requirements", decision: "Decisions", constraint: "Constraints", question: "Questions",
	preference: "Preferences", implementation: "Implementation", lesson: "Lessons",
};
const BACK = "\u0000back";
const CHANGE: Record<SectionDiff["change"], string> = { same: "same", changed: "changed", added: "added", removed: "removed" };

/** Focuses the pane's selected tab (⇧F6). */
export function focusPlans(): void {
	document.querySelector<HTMLElement>('.pane-tab[aria-selected="true"]')?.focus();
}

// Agent text (titles, plan bodies, notes) is rendered only as React text: never markup, never a link (invariant 10).
export function PlansPane({ state, activeThreadId, onClear, onRestore }: Props) {
	const [tab, setTab] = useState<Tab>("plans");
	const [planId, setPlanId] = useState<string>();
	const tabs = useRef<HTMLDivElement>(null);
	const scroller = useRef<HTMLDivElement>(null);

	const threadName = (id: string): string => {
		return planThreadName(state.threads.find((t) => t.id === id));
	};

	// Where focus goes after the user opens or closes a plan (F8, F9). Switching tabs sets nothing,
	// so focus stays on the tab; a detail that closes on its own (re-link) moves no focus either.
	const focusAfter = useRef<string | undefined>(undefined);

	const openPlan = (id: string | undefined) => {
		focusAfter.current = id === undefined ? (planId ?? "") : BACK;
		setPlanId(id);
		scroller.current?.scrollTo({ top: 0 });
	};

	useEffect(() => {
		const target = focusAfter.current;
		if (target === undefined) return;
		focusAfter.current = undefined;
		const body = scroller.current;
		const element = target === BACK
			? body?.querySelector<HTMLElement>("[data-back]")
			: body?.querySelector<HTMLElement>(`[data-plan-id="${CSS.escape(target)}"]`) ?? body?.querySelector<HTMLElement>("button");
		element?.focus();
	}, [planId]);

	// A plan that's no longer in the state (after a re-link, say) closes its detail.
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

	return (
		<aside className="pane" aria-label="Plans and notes">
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
					? <PlanDetail key={plan.id} plan={plan} plans={state.plans} threadName={threadName} onOpen={openPlan} onClear={onClear} onRestore={onRestore} />
					: <PlanList plans={state.plans} threadName={threadName} onOpen={openPlan} />)}
				{tab === "notes" && <NoteList notes={state.notes} activeThreadId={activeThreadId} />}
			</div>
		</aside>
	);
}

interface ListProps {
	plans: PlanRecord[];
	threadName(id: string): string;
	onOpen(id: string): void;
}

function PlanList({ plans, threadName, onOpen }: ListProps) {
	const [showCleared, setShowCleared] = useState(false);
	const cleared = plans.filter((p) => p.status === "cleared").length;
	const shown = plans.filter((p) => showCleared || p.status !== "cleared")
		.sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.createdAt.localeCompare(a.createdAt));
	return (
		<>
			{plans.length === 0 && <p className="muted pane-message">No plans yet. In Plan, ask the agent to save the plan.</p>}
			{shown.length > 0 && (
				<ul className="pane-list">
					{shown.map((p) => (
						<li key={p.id}>
							<button type="button" className="pane-row" data-plan-id={p.id} onClick={() => onOpen(p.id)}>
								<span className="pane-row-title">{p.title}</span>
								<span className="pane-row-meta">
									{STATUS[p.status]} · saved {when(p.createdAt)} · {threadName(p.thread)} · 0/{p.taskCount} tasks
								</span>
							</button>
						</li>
					))}
				</ul>
			)}
			{cleared > 0 && (
				<button type="button" className="pane-link" aria-pressed={showCleared} onClick={() => setShowCleared((v) => !v)}>
					{showCleared ? `Hide cleared (${cleared})` : `Show cleared (${cleared})`}
				</button>
			)}
		</>
	);
}

interface DetailProps {
	plan: PlanRecord;
	plans: PlanRecord[];
	threadName(id: string): string;
	onOpen(id: string | undefined): void;
	onClear(id: string): Promise<string | undefined>;
	onRestore(id: string): Promise<string | undefined>;
}

function PlanDetail({ plan, plans, threadName, onOpen, onClear, onRestore }: DetailProps) {
	const [body, setBody] = useState<PlanResult>();
	const [diff, setDiff] = useState<DiffResult>();
	const [showChanges, setShowChanges] = useState(false);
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

	return (
		<div className="plan">
			<button type="button" className="pane-link" data-back onClick={() => onOpen(undefined)}>← Plans</button>
			<h2 className="plan-title">{plan.title}</h2>
			<p className="muted plan-meta">{STATUS[plan.status]} · saved {when(plan.createdAt)} · {threadName(plan.thread)}</p>
			{(plan.basedOn || plan.replacedBy) && (
				<p className="plan-lineage">
					{plan.basedOn && <button type="button" className="pane-link" onClick={() => onOpen(plan.basedOn)}>Based on {title(plan.basedOn)}</button>}
					{plan.replacedBy && <button type="button" className="pane-link" onClick={() => onOpen(plan.replacedBy)}>Replaced by {title(plan.replacedBy)}</button>}
				</p>
			)}
			{(plan.status === "draft" || plan.status === "cleared") && (
				<p>
					<button type="button" className="button button-small" disabled={busy} aria-busy={busy}
						onClick={() => void change(plan.status === "draft" ? onClear : onRestore)}>
						{plan.status === "draft" ? "Clear" : "Restore"}
					</button>
				</p>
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
						? <ol className="plan-tasks">{body.tasks.map((t) => <li key={t.id}>{t.title}</li>)}</ol>
						: <p className="muted">No tasks.</p>}
					<h3>Plan</h3>
					<pre className="plan-text">{body.text}</pre>
				</>
			)}
		</div>
	);
}

function Changes({ diff }: { diff: DiffResult | undefined }) {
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

function NoteList({ notes, activeThreadId }: { notes: NoteRecord[]; activeThreadId?: string }) {
	const [scope, setScope] = useState<"thread" | "all">("thread");
	const effective = activeThreadId === undefined ? "all" : scope;
	const shown = effective === "all" ? notes : notes.filter((n) => n.thread === activeThreadId);
	return (
		<>
			<label className="pane-scope">
				<span className="muted">Show</span>
				<select value={effective} onChange={(event) => setScope(event.target.value as "thread" | "all")}>
					<option value="thread" disabled={activeThreadId === undefined}>This thread</option>
					<option value="all">All threads</option>
				</select>
			</label>
			{shown.length === 0 && <p className="muted pane-message">No notes yet.</p>}
			{NOTE_TYPES.map((type) => {
				const group = shown.filter((n) => n.type === type);
				if (group.length === 0) return null;
				return (
					<section key={type} className="notes">
						<h2>{NOTE_HEADINGS[type]} ({group.length})</h2>
						<ul>
							{group.map((n) => (
								<li key={n.id}>
									<span className="note-text">{n.text}</span>
									<span className="muted note-time">{when(n.createdAt)}</span>
								</li>
							))}
						</ul>
					</section>
				);
			})}
		</>
	);
}

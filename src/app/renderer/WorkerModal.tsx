// The worker modal (M10b, docs/design/components/WorkerModal.md): a planner or a Build opened in a large native
// <dialog> over the window, so the conversation stays where it was underneath. showModal() keeps focus inside; Esc
// closes the bubble first, else the modal; focus returns to the control that opened it. One layer: it never opens
// another modal, and the "others need you" bubble only informs (no item is a button). The native confirmations
// (Approve Build, Approve revision, Merge, Discard) stay main's (invariants 1, 4 and 10).
// Agent text (titles, plan bodies, notes, the transcript) is plain React text; every label is Lokkit's.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { BuildView, ChatEvent, PlanResult } from "../main/policy.ts";
import type { PlanTask } from "../main/plans.ts";
import type { NoteRecord, PlanRecord } from "../main/store.ts";
import { Transcript, type Thumbs, type TranscriptPlans } from "./Chat.tsx";
import { savedChat } from "./chat.ts";
import { IconButton } from "./Icon.tsx";
import { OrderLine, type OrderLineProps } from "./OrderLine.tsx";
import { NoteGroups, PlanDetail, type PlanDetailProps } from "./PlansPane.tsx";
import { latestPlan, type WorkerTab } from "./work.ts";

export type WorkerKind = "planner" | "build";

/** One item that needs the user elsewhere, for the bubble: "<conversation> · <Planner|Build> · <title> · <state>". */
export interface WaitingItem {
	key: string;
	conversation: string;
	kind: "Planner" | "Build" | "Build requested";
	title: string;
	state: string;
}

export const WORKER_TABS: Readonly<Record<WorkerKind, readonly { id: WorkerTab; label: string }[]>> = {
	planner: [{ id: "chat", label: "Chat" }, { id: "plan", label: "Plan" }, { id: "notes", label: "Notes" }],
	build: [{ id: "chat", label: "Chat" }, { id: "tasks", label: "Plan & tasks" }, { id: "review", label: "Review" }],
};

/** The tab a worker opens on: the one asked for when that kind has it, else Chat. */
export const workerTab = (kind: WorkerKind, tab: WorkerTab | undefined): WorkerTab =>
	tab !== undefined && WORKER_TABS[kind].some((t) => t.id === tab) ? tab : "chat";

/** "1 other needs you", "<n> others need you"; nothing at 0. */
export const othersWords = (n: number): string => (n === 0 ? "" : n === 1 ? "1 other needs you" : `${n} others need you`);

/** The bubble's items, grouped by conversation in the order each first appears. */
export function groupWaiting(items: readonly WaitingItem[]): WaitingItem[] {
	const order = new Map<string, number>();
	for (const item of items) if (!order.has(item.conversation)) order.set(item.conversation, order.size);
	return items.map((item, i) => ({ item, i })).sort((a, b) => order.get(a.item.conversation)! - order.get(b.item.conversation)! || a.i - b.i).map(({ item }) => item);
}

export { latestPlan };

export interface WorkerModalProps {
	open: boolean;
	kind: WorkerKind;
	/** The state in words: Planning…, Asking you, Building · 3/7, Paused… */
	state: string;
	/** The conversation that started it, for "· from <conversation>". */
	conversation?: string;
	title: string;
	tab: WorkerTab;
	/** The rows that need the user elsewhere: the count and the bubble. */
	others: readonly WaitingItem[];
	/** The header's actions, before the count: a Build's Stop, Resume and Discard; a planner's End planner or Resume. */
	actions?: ReactNode;
	/** A refusal, under the header. */
	error?: string;
	/** Orders: the worker's order, as its line, between the refusal and the tabs on every tab, with the user's message. */
	order?: Omit<OrderLineProps, "withSaid" | "focusAfter">;
	/** The selected tab's panel. */
	children: ReactNode;
	onTab(tab: WorkerTab): void;
	onClose(): void;
}

export function WorkerModal({ open, kind, state, conversation, title, tab, others, actions, error, order, children, onTab, onClose }: WorkerModalProps) {
	const dialog = useRef<HTMLDialogElement>(null);
	const tabs = useRef<HTMLDivElement>(null);
	const opener = useRef<Element | null>(null);
	const [bubble, setBubble] = useState(false);
	const ids = useId();
	const list = WORKER_TABS[kind];
	const selected = workerTab(kind, tab);

	// Only `open` opens or closes it; on open, focus goes to the selected tab, and back to the opener on close.
	useLayoutEffect(() => {
		const element = dialog.current;
		if (!element) return;
		if (open && !element.open) {
			opener.current = document.activeElement;
			setBubble(false);
			element.showModal();
			tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
		} else if (!open && element.open) {
			element.close();
			(opener.current as HTMLElement | null)?.focus?.();
		}
	}, [open]);
	useEffect(() => () => (opener.current as HTMLElement | null)?.focus?.(), []);

	const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
		const index = list.findIndex((t) => t.id === selected);
		const next = { ArrowRight: (index + 1) % list.length, ArrowLeft: (index - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[event.key];
		if (next === undefined) return;
		event.preventDefault();
		onTab(list[next]!.id);
		tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
	};

	const count = othersWords(others.length);
	return (
		<dialog ref={dialog} className="dialog worker-modal" data-kind={kind} aria-labelledby={`${ids}-title`} onCancel={(event) => {
			// Esc: the bubble first, then the modal; the parent closes it, so `open` stays the one source of truth.
			event.preventDefault();
			if (bubble) setBubble(false);
			else onClose();
		}}>
			<header className="worker-header">
				<div className="worker-heading">
					<p className="worker-line">
						<span className="mode-word">{kind === "planner" ? "Planner" : "Build"}</span>
						<span className="worker-state">{state}</span>
						{conversation !== undefined && <span className="worker-from">· from {conversation}</span>}
					</p>
					<h2 id={`${ids}-title`} className="worker-title">{title}</h2>
				</div>
				<div className="worker-actions">
					{actions}
					{count && (
						<span className="worker-others">
							<button type="button" className="worker-count" aria-expanded={bubble} aria-controls={`${ids}-bubble`} onClick={() => setBubble((v) => !v)}>{count}</button>
							{bubble && (
								<div id={`${ids}-bubble`} className="worker-bubble" role="region" aria-label={count}><WaitingList items={others} /></div>
							)}
						</span>
					)}
					<IconButton icon="x" name="Close" onClick={onClose} />
				</div>
			</header>
			{error && <p className="error worker-error" role="alert">{error}</p>}
			{/* Once a button takes the line away, focus goes to the selected tab, never to the page. */}
			{order && <OrderLine {...order} withSaid focusAfter={() => tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()} />}
			<div className="worker-tabs" role="tablist" aria-label={kind === "planner" ? "Planner" : "Build"} ref={tabs} onKeyDown={onTabKey}>
				{list.map((t) => (
					<button key={t.id} type="button" role="tab" id={`${ids}-tab-${t.id}`} className="worker-tab" aria-selected={selected === t.id}
						aria-controls={`${ids}-panel`} tabIndex={selected === t.id ? 0 : -1} onClick={() => onTab(t.id)}>
						{t.label}
					</button>
				))}
			</div>
			<div className="worker-panel" role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-tab-${selected}`}>
				{open && children}
			</div>
		</dialog>
	);
}

/** The bubble's list: text only, grouped by conversation; no item is a button, and it switches nothing. */
export function WaitingList({ items }: { items: readonly WaitingItem[] }) {
	return (
		<ul>
			{groupWaiting(items).map((item) => <li key={item.key}>{`${item.conversation} · ${item.kind} · ${item.title} · ${item.state}`}</li>)}
		</ul>
	);
}

/**
 * A closed or ended worker's saved transcript, read-only (the window's thread:log): no composer, the `ended` line
 * in its place. `events` is undefined while it loads, null when Lokkit has no saved record.
 */
export function SavedLog({ events, ended, thumbs, plans }: { events: readonly ChatEvent[] | null | undefined; ended: string; thumbs?: Thumbs; plans?: TranscriptPlans }) {
	if (events === undefined) return <p className="muted worker-message" aria-live="polite">Loading…</p>;
	if (events === null) return <p className="muted worker-message">Lokkit has no saved record of this worker.</p>;
	const chat = savedChat(events);
	return (
		<div className="worker-log">
			<Transcript rows={chat.rows} hidden={chat.hidden} mode="plan" status="ended" onAnswer={() => {}} {...(plans ? { plans } : {})} {...(thumbs ? { thumbs } : {})} />
			<p className="muted worker-ended">{ended}</p>
		</div>
	);
}

/** The planner's Notes tab: its own notes, grouped by type. */
export function PlannerNotes({ notes, thread }: { notes: readonly NoteRecord[]; thread: string | undefined }) {
	const own = thread === undefined ? [] : notes.filter((n) => n.thread === thread);
	return own.length ? <div className="worker-body"><NoteGroups notes={own} /></div> : <p className="muted worker-message">No notes yet.</p>;
}

/** A Build's Chat when its session isn't running: the line in place of the composer. */
export function buildEndedLine(status: BuildView["status"]): string {
	return status === "merged" ? "This Build was merged." : status === "discarded" ? "This Build was discarded." : "This Build is paused. Resume it to continue.";
}

type HeaderBuild = Pick<BuildView, "status" | "live">;

/**
 * A Build's header actions, each only when it applies: Stop while its session runs (ends the session, which pauses
 * the Build; no confirmation), Resume while paused, Discard while active (main's native confirmation). A merged or
 * discarded Build has none. While one runs, all are disabled and it reads busy.
 */
export function BuildActions({ build, busy, onStop, onResume, onDiscard }: { build: HeaderBuild; busy?: "stop" | "resume" | "discard"; onStop(): void; onResume(): void; onDiscard(): void }) {
	if (build.status !== "active") return null;
	const running = build.live === true;
	const off = busy !== undefined;
	const action = (id: "stop" | "resume" | "discard", label: string, busyLabel: string, run: () => void) => (
		<button type="button" className={id === "discard" ? "button button-small button-danger" : "button button-small"} disabled={off} aria-busy={busy === id || undefined} onClick={run}>{busy === id ? busyLabel : label}</button>
	);
	return (
		<>
			{running ? action("stop", "Stop", "Stopping…", onStop) : action("resume", "Resume", "Resuming…", onResume)}
			{action("discard", "Discard", "Discarding…", onDiscard)}
		</>
	);
}

/**
 * L29: a planner's one header action. End planner while its session runs (it ends that session and nothing else, with
 * no confirmation, since the planner can be resumed); Resume once it has ended or was closed with a saved conversation;
 * neither with nothing saved. A busy button stays in place and focusable, so a refusal leaves focus on it; `blocked`
 * holds End planner while the session restarts. Focus follows the user's own click: to Resume after End planner, to the
 * message field once the planner runs again. "Planner ended." is said here once, on every tab.
 */
export function PlannerActions({ running, resumable, busy, blocked = false, onEnd, onResume }: { running: boolean; resumable: boolean; busy?: "end" | "resume"; blocked?: boolean; onEnd(): void; onResume(): void }) {
	const status = useRef<HTMLSpanElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const was = useRef(running);
	const clicked = useRef(false);
	const [said, setSaid] = useState("");
	useEffect(() => {
		if (busy !== undefined) return;
		const mine = clicked.current;
		clicked.current = false;
		if (was.current === running) return;
		was.current = running;
		setSaid(running ? "" : "Planner ended.");
		if (!mine) return;
		const dialog = status.current?.closest("dialog");
		const next = running ? dialog?.querySelector<HTMLElement>('[role="textbox"][contenteditable="true"]') : button.current;
		(next ?? dialog?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus();
	}, [running, busy]);
	const off = busy !== undefined || (running && blocked);
	const run = running ? onEnd : onResume;
	const label = busy === "end" ? "Ending…" : busy === "resume" ? "Resuming…" : running ? "End planner" : "Resume";
	return (
		<>
			<span ref={status} className="visually-hidden" role="status">{said}</span>
			{(running || resumable || busy !== undefined) && (
				<button ref={button} type="button" className="button button-small" aria-disabled={off || undefined} aria-busy={busy !== undefined || undefined}
					onClick={() => {
						if (off) return;
						clicked.current = true;
						run();
					}}>{label}</button>
			)}
		</>
	);
}

/** A revision's tasks against the Build's plan, by task id (stable for the same title): kept, added and removed. */
export function taskChanges(current: readonly PlanTask[], revision: readonly PlanTask[]): { kept: PlanTask[]; added: PlanTask[]; removed: PlanTask[] } {
	const before = new Set(current.map((t) => t.id));
	const after = new Set(revision.map((t) => t.id));
	return { kept: revision.filter((t) => before.has(t.id)), added: revision.filter((t) => !before.has(t.id)), removed: current.filter((t) => !after.has(t.id)) };
}

export interface BuildTasksProps {
	build: Pick<BuildView, "id" | "status" | "ticks" | "planChange">;
	/** The Build's plan, read with getPlan; undefined while it loads. */
	plan: PlanResult | undefined;
	/** The waiting revision, read with getPlan, when one waits. */
	revision?: PlanResult;
	/** While Approve revision… or Dismiss is sending. */
	busy?: "approve" | "dismiss";
	onApproveRevision(buildId: string, planId: string): void;
	onDismiss(buildId: string): void;
}

const TaskList = ({ tasks }: { tasks: readonly PlanTask[] }) => <ul className="plan-tasks">{tasks.map((t) => <li key={t.id}>{t.title}</li>)}</ul>;

/**
 * A Build's Plan & tasks: each task with ✓ and its commit when done; while a revision waits, the Build's reason, the
 * revision's tasks as Kept, Added and Removed, Approve revision… (main's native confirmation) and Dismiss.
 */
export function BuildTasks({ build, plan, revision, busy, onApproveRevision, onDismiss }: BuildTasksProps) {
	const waiting = build.status === "active" ? build.planChange : undefined;
	const revisionId = waiting?.revision;
	const changes = plan?.ok && revision?.ok ? taskChanges(plan.tasks, revision.tasks) : undefined;
	return (
		<div className="worker-body">
			{waiting && (
				// The Build agent's reason is agent text: plain text only (invariant 10).
				<section className="worker-revision" aria-label="Plan change">
					<h3>Plan change</h3>
					<p>{waiting.reason}</p>
					{revisionId && !revision && <p className="muted" aria-live="polite">Loading…</p>}
					{revision && !revision.ok && <p className="error" role="alert">{revision.error}</p>}
					{changes && (
						<>
							{([["Kept", changes.kept], ["Added", changes.added], ["Removed", changes.removed]] as const).map(([heading, tasks]) => (
								<div key={heading}>
									<h3>{heading} ({tasks.length})</h3>
									{tasks.length ? <TaskList tasks={tasks} /> : <p className="muted">None.</p>}
								</div>
							))}
						</>
					)}
					<p className="plan-actions">
						{revisionId && (
							<button type="button" className="button button-small" disabled={busy !== undefined} aria-busy={busy === "approve" || undefined}
								onClick={() => onApproveRevision(build.id, revisionId)}>
								{busy === "approve" ? "Approving…" : "Approve revision…"}
							</button>
						)}
						<button type="button" className="button button-small" disabled={busy !== undefined} aria-busy={busy === "dismiss" || undefined} onClick={() => onDismiss(build.id)}>
							{busy === "dismiss" ? "Dismissing…" : "Dismiss"}
						</button>
					</p>
				</section>
			)}
			{!plan && <p className="muted" aria-live="polite">Loading…</p>}
			{plan && !plan.ok && <p className="error" role="alert">{plan.error}</p>}
			{plan?.ok && (
				<>
					<h3>Tasks ({plan.tasks.length})</h3>
					{plan.tasks.length ? (
						<ol className="plan-tasks">
							{plan.tasks.map((t) => {
								const commit = build.ticks.find((tick) => tick.task === t.id)?.commit;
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
					) : <p className="muted">No tasks.</p>}
				</>
			)}
		</div>
	);
}

/** The Plan & tasks tab: reads the Build's plan and its waiting revision, then draws BuildTasks. */
export function BuildTasksTab(props: Omit<BuildTasksProps, "plan" | "revision"> & { planId: string }) {
	const [plan, setPlan] = useState<PlanResult>();
	const [revision, setRevision] = useState<PlanResult>();
	const revisionId = props.build.status === "active" ? props.build.planChange?.revision : undefined;
	useEffect(() => {
		let live = true;
		void window.lokkit.getPlan(props.planId).then((result) => live && setPlan(result));
		return () => {
			live = false;
		};
	}, [props.planId]);
	useEffect(() => {
		setRevision(undefined);
		if (revisionId === undefined) return;
		let live = true;
		void window.lokkit.getPlan(revisionId).then((result) => live && setRevision(result));
		return () => {
			live = false;
		};
	}, [revisionId]);
	return <BuildTasks {...props} plan={plan} revision={revision} />;
}

/** The planner's Plan tab when it has none yet. */
export const NO_PLAN_YET = "No plan yet. The planner saves one when it's ready.";

/**
 * The planner's Plan tab: its latest plan's detail (PlanDetail in the modal: no "← Plans", "Clear draft"), with
 * ApproveBuild while a Build is requested and Restore when cleared; "Based on" and "Replaced by" switch the plan shown.
 */
export function PlannerPlan({ plans, thread, initial, ...detail }: Omit<PlanDetailProps, "plan" | "plans" | "onOpen" | "inModal"> & { plans: PlanRecord[]; thread: string | undefined; initial?: string | undefined }) {
	// The plan the library opened, else the latest.
	const [shown, setShown] = useState<string | undefined>(initial);
	const plan = plans.find((p) => p.id === shown) ?? latestPlan(plans, thread);
	if (!plan) return <p className="muted worker-message">{NO_PLAN_YET}</p>;
	return <div className="worker-body"><PlanDetail key={plan.id} {...detail} plan={plan} plans={plans} onOpen={setShown} inModal /></div>;
}

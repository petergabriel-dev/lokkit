// The worker modal (M10b, docs/design/components/WorkerModal.md): a planner or a Build opened in a large native
// <dialog> over the window, so the conversation stays where it was underneath. showModal() keeps focus inside; Esc
// closes the bubble first, else the modal; focus returns to the control that opened it. One layer: it never opens
// another modal, and the "others need you" bubble only informs (no item is a button). The native confirmations
// (Approve Build, Approve revision, Merge, Discard) stay main's (invariants 1, 4 and 10).
// Agent text (titles, plan bodies, notes, the transcript) is plain React text; every label is Lokkit's.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { BuildView, ChatEvent, PlanResult, ProjectStateView } from "../main/policy.ts";
import type { NoteRecord, PlanRecord } from "../main/store.ts";
import { Transcript, type Thumbs, type TranscriptPlans } from "./Chat.tsx";
import { savedChat } from "./chat.ts";
import { IconButton } from "./Icon.tsx";
import { noteWhen } from "./labels.ts";
import { OrderLine, type OrderLineProps } from "./OrderLine.tsx";
import { buildOf, NOTE_WORDS } from "./PlansPane.tsx";
import { latestPlan, type WorkerTab } from "./work.ts";
import { ChangeBar, PlanBar, planBarKind, usePlanBody, WorkerPlan, type PlanBarProps } from "./WorkerPlan.tsx";

export type WorkerKind = "planner" | "build";

/** One item that needs the user elsewhere, for the bubble: "<conversation> · <Planner|Build> · <title> · <state>". */
export interface WaitingItem {
	key: string;
	conversation: string;
	/** "Piece": one of an order for several that has no planner yet. "Feature": a whole large feature, which its conversation asks about. */
	kind: "Planner" | "Build" | "Build requested" | "Piece" | "Feature";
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

/** The "…" pane's details; a row with no value is left out. */
export interface WorkerDetails {
	/** The conversation that started it. */
	from?: string;
	/** Name, version, model and effort. */
	agent?: string;
	/** A Build's branch. */
	branch?: string;
	/** What it may change, in MODE_LIMITS' words. */
	access?: string;
	/** A piece of a large feature: the feature's branch. */
	mergesInto?: string;
}

export interface WorkerModalProps {
	open: boolean;
	kind: WorkerKind;
	/** The state in words: Planning…, Asking you, Building · 3/7, Paused… */
	state: string;
	/** The worker needs the user: its state in --attention. */
	attention?: boolean;
	title: string;
	tab: WorkerTab;
	/** The rows that need the user elsewhere: the count and the bubble. */
	others: readonly WaitingItem[];
	details: WorkerDetails;
	/** The "…" pane's actions, only those that apply now: BuildActions or PlannerActions. */
	menu?: ReactNode;
	/** A paused Build's Resume, in the header. */
	resume?: ReactNode;
	/** Words said once, outside the pane (a hidden pane says nothing): PlannerEnded. */
	status?: ReactNode;
	/** A refusal, between the header and the tabs. */
	error?: string;
	/** Orders: the worker's order, as its line, between the refusal and the tabs on every tab, with the user's message. */
	order?: Omit<OrderLineProps, "withSaid" | "focusAfter">;
	/** The selected tab's panel. */
	children: ReactNode;
	onTab(tab: WorkerTab): void;
	onClose(): void;
}

const DETAILS = [["From", "from"], ["Agent", "agent"], ["Branch", "branch"], ["Access", "access"], ["Merges into", "mergesInto"]] as const;

export function WorkerModal({ open, kind, state, attention, title, tab, others, details, menu, resume, status, error, order, children, onTab, onClose }: WorkerModalProps) {
	const dialog = useRef<HTMLDialogElement>(null);
	const tabs = useRef<HTMLDivElement>(null);
	const pane = useRef<HTMLDivElement>(null);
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
			if (pane.current?.matches(":popover-open")) pane.current.hidePopover();
			element.close();
			(opener.current as HTMLElement | null)?.focus?.();
		}
	}, [open]);
	useEffect(() => () => (opener.current as HTMLElement | null)?.focus?.(), []);
	// Changing tab closes "…".
	useEffect(() => {
		if (pane.current?.matches(":popover-open")) pane.current.hidePopover();
	}, [selected]);

	const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
		const index = list.findIndex((t) => t.id === selected);
		const next = { ArrowRight: (index + 1) % list.length, ArrowLeft: (index - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[event.key];
		if (next === undefined) return;
		event.preventDefault();
		onTab(list[next]!.id);
		tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
	};

	const count = othersWords(others.length);
	const rows = DETAILS.filter(([, key]) => details[key]);
	return (
		<dialog ref={dialog} className="dialog worker-modal" data-kind={kind} aria-labelledby={`${ids}-title`} onCancel={(event) => {
			// Esc: the bubble first, then the modal; the parent closes it, so `open` stays the one source of truth.
			// An open "…" is a popover in the top layer: the first Escape closes only it, before this.
			event.preventDefault();
			if (bubble) setBubble(false);
			else onClose();
		}}>
			<header className="worker-head">
				<span className="mode-word">{kind === "planner" ? "Planner" : "Build"}</span>
				<h2 id={`${ids}-title`} className="worker-title">{title}</h2>
				<span className="worker-state" data-attention={attention || undefined}>{state}</span>
				<div className="worker-tools">
					{count && (
						<span className="worker-others">
							<button type="button" className="worker-count" aria-expanded={bubble} aria-controls={`${ids}-bubble`} onClick={() => setBubble((v) => !v)}>{count}</button>
							{bubble && (
								<div id={`${ids}-bubble`} className="worker-bubble" role="region" aria-label={count}><WaitingList items={others} /></div>
							)}
						</span>
					)}
					{resume}
					<IconButton icon="ellipsis" name="Details and actions" className="worker-more-button" popoverTarget={`${ids}-more`} aria-haspopup="dialog" />
					<div ref={pane} id={`${ids}-more`} popover="auto" className="worker-more" role="group" aria-label="Details and actions">
						{rows.length > 0 && (
							<dl>{rows.map(([term, key]) => <div key={key}><dt>{term}</dt><dd>{details[key]}</dd></div>)}</dl>
						)}
						{menu && <div className="worker-acts">{menu}</div>}
					</div>
					<IconButton icon="x" name="Close" onClick={onClose} />
				</div>
				{status}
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

/**
 * A tab's content: a scrolling area, and an optional bar at its foot that stays in view, with no height cap and no
 * scroll of its own (traps: a percentage height cap still applies). Each split tab scrolls each side itself.
 */
export function WorkerBody({ children, foot }: { children: ReactNode; foot?: ReactNode }) {
	return (
		<div className="worker-body">
			<div className="worker-scroll">{children}</div>
			{foot !== undefined && foot !== null && foot !== false && <div className="worker-foot">{foot}</div>}
		</div>
	);
}

/**
 * After an action in "…": the pane closes and focus goes to "…", the header's Resume, or the message field, whichever
 * is there, else "…". The open window is the one worker modal.
 */
export function settleFocus(to: "more" | "resume" | "field") {
	const dialog = document.querySelector<HTMLDialogElement>("dialog.worker-modal[open]");
	if (!dialog) return;
	const pane = dialog.querySelector<HTMLElement>(".worker-more");
	if (pane?.matches(":popover-open")) pane.hidePopover();
	const target = to === "field" ? dialog.querySelector<HTMLElement>('[role="textbox"][contenteditable="true"]') : to === "resume" ? dialog.querySelector<HTMLElement>(".worker-resume") : null;
	(target ?? dialog.querySelector<HTMLElement>(".worker-more-button"))?.focus();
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
 * A closed or ended worker's saved transcript, read-only (the window's thread:log): no composer, the `ended` line in
 * the bar. `events` is undefined while it loads, null when Lokkit has no saved record.
 */
export function SavedLog({ events, ended, thumbs, plans }: { events: readonly ChatEvent[] | null | undefined; ended: string; thumbs?: Thumbs; plans?: TranscriptPlans }) {
	if (events === undefined) return <WorkerBody><p className="muted worker-message" aria-live="polite">Loading…</p></WorkerBody>;
	if (events === null) return <WorkerBody><p className="muted worker-message">Lokkit has no saved record of this worker.</p></WorkerBody>;
	const chat = savedChat(events);
	return (
		<WorkerBody foot={<p className="muted worker-ended">{ended}</p>}>
			<div className="worker-log">
				<Transcript rows={chat.rows} hidden={chat.hidden} mode="plan" status="ended" onAnswer={() => {}} {...(plans ? { plans } : {})} {...(thumbs ? { thumbs } : {})} />
			</div>
		</WorkerBody>
	);
}

/** The planner's Notes tab: its own notes, newest first, each text over "<Type> · <when>". A list. */
export function PlannerNotes({ notes, thread }: { notes: readonly NoteRecord[]; thread: string | undefined }) {
	// Newest first; ISO times sort as text.
	const own = thread === undefined ? [] : notes.filter((n) => n.thread === thread).sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
	const now = new Date();
	return (
		<WorkerBody>
			{own.length ? (
				<ul className="worker-notes">
					{own.map((n) => (
						<li key={n.id}>
							<span className="worker-note-text">{n.text}</span>
							<span className="worker-note-when">{[NOTE_WORDS[n.type], noteWhen(n.createdAt, now)].filter(Boolean).join(" · ")}</span>
						</li>
					))}
				</ul>
			) : <p className="muted worker-message">No notes yet.</p>}
		</WorkerBody>
	);
}

/** A Build's Chat when its session isn't running: the line in place of the composer. */
export function buildEndedLine(status: BuildView["status"]): string {
	return status === "merged" ? "This Build was merged." : status === "discarded" ? "This Build was discarded." : "This Build is paused. Resume it to continue.";
}

type BuildBusy = "stop" | "resume" | "discard";

/** An action row in "…": a busy one reads busy; while any runs the others are off, by `aria-disabled` so focus stays. */
function Act({ label, busyLabel, busy, off, danger, run }: { label: string; busyLabel: string; busy: boolean; off: boolean; danger?: boolean; run(): void }) {
	return (
		<button type="button" className={danger ? "worker-act worker-act-danger" : "worker-act"} aria-disabled={off || undefined} aria-busy={busy || undefined}
			onClick={() => !off && run()}>{busy ? busyLabel : label}</button>
	);
}

/**
 * A Build's actions in "…", each only when it applies: Pause Build while its session runs (ends the session, which
 * pauses the Build; no confirmation), Discard Build… while active (main's native confirmation). A merged or discarded
 * Build has none, and a paused one's Resume is in the header (BuildResume). On the Review tab, Refresh changes comes
 * first (D13). Focus after each: Pause → Resume in the header; Resume → the message field (L29); Discard, Refresh
 * changes (in every outcome, so a second Return never reaches Merge) or a refusal → "…", with the pane closed.
 */
export function BuildActions({ build, busy, error, refresh, onStop, onDiscard }: {
	build: Pick<BuildView, "status" | "live">; busy?: BuildBusy; error?: string; refresh?: { busy: boolean; onRefresh(): void }; onStop(): void; onDiscard(): void;
}) {
	const refreshing = refresh?.busy === true;
	const refreshed = useRef(false);
	useEffect(() => {
		if (refreshing || !refreshed.current) return;
		refreshed.current = false;
		settleFocus("more");
	}, [refreshing]);
	const running = build.live === true;
	const pending = useRef<BuildBusy | undefined>(undefined);
	if (busy !== undefined) pending.current = busy;
	useEffect(() => {
		const was = pending.current;
		if (was === undefined || busy !== undefined) return;
		if (error !== undefined || was === "discard") settleFocus("more");
		else if (was === "stop" && !running) settleFocus("resume");
		else if (was === "resume" && running) settleFocus("field");
		else return;
		pending.current = undefined;
	}, [busy, running, error]);
	if (build.status !== "active") return null;
	const off = busy !== undefined || refreshing;
	return (
		<>
			{refresh && <Act label="Refresh changes" busyLabel="Refreshing…" busy={refreshing} off={off} run={() => {
				refreshed.current = true;
				refresh.onRefresh();
			}} />}
			{running && <Act label="Pause Build" busyLabel="Pausing…" busy={busy === "stop"} off={off} run={onStop} />}
			<Act label="Discard Build…" busyLabel="Discarding…" busy={busy === "discard"} off={off} danger run={onDiscard} />
		</>
	);
}

/** A paused Build's Resume, in the header; "Resuming…" while it starts. */
export function BuildResume({ busy, off, onResume }: { busy: boolean; off: boolean; onResume(): void }) {
	return (
		<button type="button" className="button button-small worker-resume" aria-disabled={off || busy || undefined} aria-busy={busy || undefined}
			onClick={() => !(off || busy) && onResume()}>{busy ? "Resuming…" : "Resume"}</button>
	);
}

/**
 * L29: a planner's action in "…". End planner while its session runs (it ends that session and nothing else, with no
 * confirmation, since the planner can be resumed); Resume planner once it has ended or was closed with a saved
 * conversation; neither with nothing saved. `blocked` holds End planner while the session restarts. Focus follows the
 * user's own click: to "…" after End planner, to the message field once the planner runs again, to "…" on a refusal.
 * `clear`, while the Plan tab shows a draft: Clear draft (D9), after which focus is on "…" whatever the outcome.
 */
export function PlannerActions({ running, resumable, busy, blocked = false, error, clear, onEnd, onResume }: {
	running: boolean; resumable: boolean; busy?: "end" | "resume" | "clear"; blocked?: boolean; error?: string; clear?: () => void; onEnd(): void; onResume(): void;
}) {
	const was = useRef(running);
	const clicked = useRef<"session" | "clear" | undefined>(undefined);
	useEffect(() => {
		if (busy !== undefined) return;
		const mine = clicked.current;
		clicked.current = undefined;
		if (mine === "clear" || (mine && error !== undefined)) return settleFocus("more");
		if (was.current === running) return;
		was.current = running;
		if (mine) settleFocus(running ? "field" : "more");
	}, [running, busy, error]);
	const session = running || resumable || busy === "end" || busy === "resume";
	if (!session && !clear) return null;
	const off = busy !== undefined;
	return (
		<>
			{session && (
				<Act label={running ? "End planner" : "Resume planner"} busyLabel={busy === "end" ? "Ending…" : "Resuming…"} busy={busy === "end" || busy === "resume"} off={off || (running && blocked)}
					run={() => {
						clicked.current = "session";
						(running ? onEnd : onResume)();
					}} />
			)}
			{clear && (
				<Act label="Clear draft" busyLabel="Clearing…" busy={busy === "clear"} off={off}
					run={() => {
						clicked.current = "clear";
						clear();
					}} />
			)}
		</>
	);
}

/** "Planner ended." said once when a planner's session ends, on every tab; outside "…", which says nothing hidden. */
export function PlannerEnded({ running }: { running: boolean }) {
	const was = useRef(running);
	const [said, setSaid] = useState("");
	useEffect(() => {
		if (was.current === running) return;
		was.current = running;
		setSaid(running ? "" : "Planner ended.");
	}, [running]);
	return <span className="visually-hidden" role="status">{said}</span>;
}

export interface BuildTasksProps {
	build: Pick<BuildView, "id" | "status" | "ticks" | "planChange">;
	/** The Build's plan, read with getPlan; undefined while it loads. */
	plan: PlanResult | undefined;
	/** The waiting revision, read with getPlan, when one waits. */
	revision?: PlanResult | undefined;
	/** The project's plans and Builds, for the plan's status and lineage. */
	plans: readonly PlanRecord[];
	builds: BuildView[];
	/** Orders: for the plan's status words. */
	orders?: ProjectStateView["orders"];
	/** The Build's session is working: its next task turns. */
	working?: boolean;
	/** While Approve revision… or Dismiss is sending. */
	busy?: "approve" | "dismiss";
	/** Why the last Approve revision… or Dismiss was refused: in the bar. */
	error?: string;
	onApproveRevision(buildId: string, planId: string): void;
	onDismiss(buildId: string): void;
}

/**
 * A Build's Plan & tasks: the plan's whole text beside its one task list (WorkerPlan). While a plan change waits, the
 * Build's reason above the text, the revised plan's text and list once it is saved, and Approve revision… (main's
 * native confirmation) and Dismiss in the bar.
 */
export function BuildTasks({ build, plan, revision, plans, builds, orders, working, busy, error, onApproveRevision, onDismiss }: BuildTasksProps) {
	const waiting = build.status === "active" ? build.planChange : undefined;
	const revisionId = waiting?.revision;
	const record = plan?.ok ? plan.plan : undefined;
	// Approve revision… only with the revised text shown, and for the revision that waits (invariant 9).
	const revised = revision?.ok && revision.plan.id === revisionId ? revision : undefined;
	const refused = error ?? (revision && !revision.ok ? revision.error : undefined);
	const foot = waiting && (
		<ChangeBar buildId={build.id} {...(plan?.ok ? { body: plan } : {})} {...(revised ? { revision: revised } : {})} finished={new Set(build.ticks.map((t) => t.task)).size}
			{...(busy ? { busy } : {})} {...(refused ? { error: refused } : {})}
			onApproveRevision={onApproveRevision} onDismiss={onDismiss} />
	);
	return (
		<WorkerBody foot={foot}>
			{!plan && <p className="muted worker-message" aria-live="polite">Loading…</p>}
			{plan && !plan.ok && <p className="error worker-message" role="alert">{plan.error}</p>}
			{plan?.ok && record && (
				<WorkerPlan body={plan} plan={record} plans={plans} builds={builds} orders={orders} ticks={build.ticks} working={working}
					{...(waiting ? { change: { reason: waiting.reason, ...(revised ? { revision: revised } : {}) } } : {})} />
			)}
		</WorkerBody>
	);
}

/** The Plan & tasks tab: reads the Build's plan and its waiting revision, then draws BuildTasks. */
export function BuildTasksTab(props: Omit<BuildTasksProps, "plan" | "revision"> & { planId: string }) {
	const plan = usePlanBody(props.planId);
	const revisionId = props.build.status === "active" ? props.build.planChange?.revision : undefined;
	const revision = usePlanBody(revisionId);
	return <BuildTasks {...props} plan={plan} revision={revision} />;
}

/** The planner's Plan tab when it has none yet. */
export const NO_PLAN_YET = "No plan yet. The planner saves one when it's ready.";

/** The plan a planner's Plan tab shows: the one asked for (the library's, or "Based on" and "Replaced by"), else its latest. */
export const shownPlan = (plans: readonly PlanRecord[], thread: string | undefined, id: string | undefined): PlanRecord | undefined =>
	(id === undefined ? undefined : plans.find((p) => p.id === id)) ?? latestPlan(plans as PlanRecord[], thread);

/**
 * The planner's Plan tab: the plan shown (App keeps which, so "…" and the bar act on it) as WorkerPlan; "Based on" and
 * "Replaced by" switch it. The bar, once its text is shown: Approve Build… while approvable, Approve revision… on a
 * revision and Restore when cleared (PlanBar). Clear draft is in "…".
 */
export function PlannerPlan({ plan, plans, orders, onShow, ...bar }: Omit<PlanBarProps, "plan"> & { plan: PlanRecord | undefined; plans: PlanRecord[]; orders?: ProjectStateView["orders"]; onShow(id: string): void }) {
	const body = usePlanBody(plan?.id);
	if (!plan) return <WorkerBody><p className="muted worker-message">{NO_PLAN_YET}</p></WorkerBody>;
	const kind = planBarKind(plan, bar.builds, bar.onApprove !== undefined);
	return (
		<WorkerBody foot={body?.ok && kind && <PlanBar key={plan.id} {...bar} plan={plan} />}>
			{!body && <p className="muted worker-message" aria-live="polite">Loading…</p>}
			{body && !body.ok && <p className="error worker-message" role="alert">{body.error}</p>}
			{body?.ok && <WorkerPlan key={plan.id} body={body} plan={plan} plans={plans} builds={bar.builds} orders={orders} ticks={buildOf(bar.builds, plan)?.ticks} onOpen={onShow} />}
		</WorkerBody>
	);
}

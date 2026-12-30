// Home's work rows (M9b, ADR-0029): one live row per Build and per planner (a Plan session), and one
// approve item per draft plan a planner asked to build, derived from the window's own state. Lokkit
// writes them, never an agent; they're never logged or sent to Home's agent. Pure, so `npm test`
// covers it: no React and no I/O.
import type { ChatRow, Cli, GroupView, OrderPhase, PieceState, PieceView, ProjectStateView, TabReport } from "../main/policy.ts";
import type { NoteRecord, PlanRecord } from "../main/store.ts";
import { endsStopped, isOpenQuestion, isWaitingCard, type ChatState } from "./chat.ts";
import { AWAY_MINUTES, buildState, CLIS, featureTitle, isAwayMinutes, planThreadName, threadLabel, type BuildState } from "./labels.ts";
import type { SessionView } from "./SessionPanel.tsx";

type BuildView = ProjectStateView["builds"][number];
export type QuestionRow = Extract<ChatRow, { kind: "question" }>;

/** A planner's one state, in the row's words: Planning…, Asking you, Plan ready, Replied, Idle, Ended, Closed. */
export type PlannerState = "planning" | "asking" | "plan ready" | "replied" | "idle" | "ended" | "closed";
export const PLANNER_STATE_WORDS: Readonly<Record<PlannerState, string>> = {
	planning: "Planning…", asking: "Asking you", "plan ready": "Plan ready", replied: "Replied", idle: "Idle", ended: "Ended", closed: "Closed",
};

/** Orders: a row's order, by its id and phase (the state's `orders`). */
export type WorkOrder = { id: string; phase: OrderPhase };

/**
 * Each item's `attention` is what it wants from the user: when it changes to a new non-empty value
 * the row moves to the bottom. Building, working and idle have none.
 */
export type WorkerItem = ({
	/** Orders: the user's order for this row's work: a planner's by `planner` or its latest plan, a Build request's by `plan`, a Build's by `buildId`. */
	order?: WorkOrder;
}) & (
	| {
		kind: "build"; key: string; build: string; thread: string; title: string; state: BuildState; done: number; total: number;
		/** A waiting revision's plan id, for Open plan. */
		revision?: string;
		/** Why it needs the user, or proposes a plan change, in its own words. */
		reason?: string;
		attention: string;
	}
	| {
		kind: "planner"; key: string;
		/** Its session id, which is its thread's; none while it starts. */
		session: string | null;
		/** The thread is saved, so Open thread can resume it once the tab is gone. */
		saved: boolean;
		label: string; state: PlannerState;
		/** Pending questions, while asking. */
		questions: QuestionRow[];
		/** While replied or plan ready: the first 3 lines of its last reply, at most 240 characters. */
		preview?: string;
		/** L24, L29: ended or closed, saved, and its latest plan has no Build yet: its conversation still lists it as open work. */
		unbuilt?: true;
		attention: string;
	}
	| {
		kind: "approve"; key: string; plan: string; title: string; request: NonNullable<PlanRecord["buildRequest"]>;
		/** The plan itself, for ApproveBuild: its tasks and the planner's suggestion. */
		record: PlanRecord;
		attention: string;
	});

/**
 * One piece of an open order for several (ADR-0049), or, as number 0 and with no worker, a question about a whole large
 * feature (ADR-0050), which stands for its conversation. A piece stands for the worker's own item, which is on the card and not in
 * the transcript while the order is open: `worker` is that item, if the piece has one yet, and `covers` the keys of every
 * item it stands for (its planner's, Build request's and Build's).
 */
export interface PieceItem {
	kind: "piece";
	key: string;
	group: string;
	number: number;
	title: string;
	state: PieceState;
	worker?: WorkerItem;
	covers: string[];
	attention: string;
	order?: undefined;
}

export type WorkItem = WorkerItem | PieceItem;

/** The worker's own item: a piece's, or the item itself. */
export const workerOf = (item: WorkItem): WorkerItem | undefined => (item.kind === "piece" ? item.worker : item);

/** Orders: an order that waits for the user: its conversation is closed, or the project folder isn't ready (ADR-0052). */
const orderWaits = (order: WorkOrder | undefined): boolean => order?.phase === "waits" || order?.phase === "away" || order?.phase === "dirty";
/** Orders: an order that waits for the user or `stopped` asks for them. */
export const orderAsks = (order: WorkOrder | undefined): boolean => orderWaits(order) || order?.phase === "stopped";
/** Orders: an order in any other phase takes the user's step for them, so its row doesn't ask. */
export const orderCovers = (order: WorkOrder | undefined): boolean => order !== undefined && !orderAsks(order);
/** Orders: what a row with an order wants: one that asks does so again under the order's own attention (`away` and `dirty` are one wait); a covering order takes the step `attention` asks for when `covered`. */
const orderAttention = (order: WorkOrder | undefined, attention: string, covered: boolean): string =>
	order && orderAsks(order) ? `order:${order.id}:${order.phase === "dirty" ? "away" : order.phase}` : covered && orderCovers(order) ? "" : attention;
type Orders = ProjectStateView["orders"];
const workOrder = (orders: Orders, match: (o: NonNullable<Orders>[number]) => boolean): WorkOrder | undefined => {
	const order = orders?.findLast(match);
	return order && { id: order.id, phase: order.phase };
};

/** M10b: the WorkerModal's tabs: a planner's Chat, Plan and Notes; a Build's Chat, Plan & tasks and Review. */
export type WorkerTab = "chat" | "plan" | "notes" | "tasks" | "review";

/**
 * M10b: a row's worker can be opened: a Build always (merged and discarded read-only), a planner once it has a
 * thread, and a closed one only if it was saved. A Build request opens its planner.
 */
export function canOpen(item: WorkItem): boolean {
	if (item.kind === "piece") return item.worker !== undefined && canOpen(item.worker);
	if (item.kind !== "planner") return true;
	return item.session !== null && (item.state !== "closed" || item.saved);
}

/**
 * M10b: Reply shows on every row whose worker hasn't ended: not a merged or discarded Build, not a planner still
 * starting, and an ended or closed planner only when it was saved (Reply resumes it). Not a Build request.
 */
export function canReply(item: WorkerItem): boolean {
	if (item.kind === "approve") return false;
	if (item.kind === "build") return item.state !== "merged" && item.state !== "discarded";
	if (item.session === null) return false;
	return item.state === "ended" || item.state === "closed" ? item.saved : true;
}

/** A work row's place in Home's transcript: after `at` of its rows (hidden ones counted). */
export interface PlacedWork {
	item: WorkerItem;
	at: number;
}

/** Home's rows for one host, in placement order: a row that moves goes last. */
export interface WorkPlacement {
	host: string | undefined;
	placed: readonly PlacedWork[];
	/** M9c: the row count the last gather placed its open rows at, where "What now?" goes. */
	heading?: number;
	/** M10b: rows that turned to need the user during the conversation's turn; they move when it ends. */
	held?: readonly string[];
	/** M10b: the host's first gather waits for its running turn to end. */
	waiting?: true;
}

export const NO_WORK: WorkPlacement = { host: undefined, placed: [] };

export const PREVIEW_LINES = 3;
export const PREVIEW_CHARS = 240;

/** The active Build whose waiting plan change this draft revises. */
export const revisionOf = (builds: readonly BuildView[], plan: PlanRecord): BuildView | undefined =>
	plan.status === "draft" ? builds.find((b) => b.status === "active" && b.planChange?.revision === plan.id) : undefined;

/** The rows after a session's last user row, from the end: what its current turn said. */
function sinceLastUser(rows: readonly ChatRow[]): ChatRow[] {
	const out: ChatRow[] = [];
	for (let i = rows.length - 1; i >= 0 && rows[i]!.kind !== "user"; i--) out.push(rows[i]!);
	return out.reverse();
}

/** Question rows that haven't ended, only while the session is waiting. L39: a message the user typed since ends none. */
export function pendingQuestions(chat: ChatState | undefined, status: SessionView["status"]): QuestionRow[] {
	if (status !== "waiting" || !chat) return [];
	return chat.rows.filter(isOpenQuestion);
}

/** A planner's latest plan: the newest its thread saved, cleared ones too (they show Restore). */
export function latestPlan(plans: readonly PlanRecord[], thread: string | undefined): PlanRecord | undefined {
	if (thread === undefined) return undefined;
	let latest: PlanRecord | undefined;
	for (const p of plans) if (p.thread === thread && (!latest || p.createdAt > latest.createdAt)) latest = p;
	return latest;
}

// The longest part of a line, and the most lines, whose marks are taken out: the excerpt shows 240 characters of 3.
const WORDS_CHARS = 2000;

/** Markdown's inline marks left out: links and images keep their words, code its text. An unclosed ** goes too. */
function withoutMarks(text: string): string {
	// Code spans and escaped characters are set aside, so nothing in them reads as a mark.
	const kept: string[] = [];
	const keep = (word: string) => `\uE000${kept.push(word) - 1}\uE001`;
	return text
		.replace(/[\uE000\uE001]/g, "")
		.replace(/(`+)([^`]+)\1/g, (_, _ticks, inner: string) => keep(inner.trim()))
		.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, (_, mark: string) => keep(mark))
		.replace(/!?\[([^[\]\n]*)\](?:\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s+"[^"\n]*")?\)|\[[^[\]\n]*\])/g, "$1")
		.replace(/<(https?:\/\/[^\s<>]+)>/g, "$1")
		.replace(/(\*\*|~~)(?=\S)([^]*?\S)\1/g, "$2")
		.replace(/(?<![\w*])\*(?=[^\s*])([^*]*[^\s*])\*(?![\w*])/g, "$1")
		.replace(/(?<!\w)(__?)(?=[^\s_])([^]*?[^\s_])\1(?!\w)/g, "$2")
		.replace(/(^|\s)\*\*(?=\S)/g, "$1")
		.replace(/\uE000(\d+)\uE001/g, (_, i: string) => kept[Number(i)] ?? "");
}

/**
 * L22: the first `lines` lines of an agent's reply as plain words, for a work row's excerpt: heading, list, quote, code
 * and table marks, rules and link targets left out. `more` when the reply goes on. Text in, text out: never markup
 * (invariant 10), and only what the excerpt can show is read, so a long reply costs no more.
 * ponytail: the marks agents write, not a Markdown parser; use one if a reply's excerpt ever needs it.
 */
export function plainWords(markdown: string, lines: number): { text: string; more: boolean } {
	const out: string[] = [];
	let fence = "";
	let more = false;
	for (const raw of markdown.split("\n", 200)) {
		const line = raw.slice(0, WORDS_CHARS);
		const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
		if (mark && (fence === "" || mark.startsWith(fence))) {
			fence = fence === "" ? mark : "";
			continue;
		}
		let words = line;
		if (fence === "") {
			// A rule, a heading's underline or a table's rule: no words.
			if (/^\s*(?:([-*_])(?:\s*\1){2,}|=+|\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?)\s*$/.test(line) && /[-=*_]{2}|[|]|[-*_]\s+[-*_]/.test(line)) continue;
			words = line.replace(/^\s*(?:>\s?)+/, "").replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/, "").replace(/^\s{0,3}#{1,6}\s+/, "").replace(/\s+#+\s*$/, "");
			if (/^\s*\|.*\|\s*$/.test(words)) words = words.trim().slice(1, -1).split("|").map((cell) => cell.trim()).filter(Boolean).join(" · ");
		}
		// Blank lines before the first words aren't a line of the excerpt.
		if (out.length === 0 && words.trim() === "") continue;
		if (out.length === lines) {
			more ||= words.trim() !== "";
			if (more) break;
			continue;
		}
		out.push(words);
	}
	return { text: withoutMarks(out.join("\n")).trim(), more };
}

/** The last agent row after the last user row, in plain words (L22): its first 3 lines, at most 240 characters, "…" when cut. */
export function replyPreview(chat: ChatState | undefined): { id: string; text: string } | undefined {
	if (!chat) return undefined;
	const reply = sinceLastUser(chat.rows).findLast((r) => r.kind === "agent");
	if (!reply || reply.text.trim() === "") return undefined;
	const words = plainWords(reply.text, PREVIEW_LINES);
	// A reply that is only marks keeps them: it's still a reply.
	let text = words.text || reply.text.trim().slice(0, PREVIEW_CHARS);
	let cut = words.more;
	const chars = Array.from(text);
	if (chars.length > PREVIEW_CHARS) {
		text = chars.slice(0, PREVIEW_CHARS - 1).join("");
		cut = true;
	}
	return { id: reply.id, text: cut ? `${text.trimEnd()}…` : text };
}

function buildItem(build: BuildView, plans: readonly PlanRecord[], orders: Orders): WorkerItem {
	const state = buildState(build, build.live ?? false);
	const revision = build.planChange?.revision;
	const waiting = revision !== undefined && plans.some((p) => p.id === revision && p.status === "draft") ? revision : undefined;
	const reason = state === "plan change" ? build.planChange!.reason : state === "needs you" ? build.needsUser!.reason : undefined;
	const order = workOrder(orders, (o) => o.buildId === build.id);
	// A Build that finishes under an order to merge it asks nothing: the order merges it, also while Lokkit has its session
	// closed to bring it up to date (ADR-0048).
	const attention = orderAttention(order,
		state === "needs you" ? `needs:${build.needsUser!.at}`
		: state === "plan change" ? `change:${build.planChange!.at}:${waiting ?? ""}`
		: state === "ready to review" || state === "paused" ? state
		: "", state === "ready to review" || order?.phase === "update");
	return {
		kind: "build", key: `build:${build.id}`, build: build.id, thread: build.thread,
		title: plans.find((p) => p.id === build.plan)?.title ?? "Untitled plan",
		state, done: build.done, total: build.total, ...(waiting ? { revision: waiting } : {}), ...(reason !== undefined ? { reason } : {}), ...(order ? { order } : {}), attention,
	};
}

type SavedThread = ProjectStateView["threads"][number];
/** A saved planner's name. L38: with no title it's dated by its start, which stays the same while it works. */
export const savedLabel = (record: SavedThread): string => threadLabel({ cli: record.cli, mode: record.mode, lastActiveAt: record.createdAt, ...(record.title !== undefined ? { title: record.title } : {}) });

/** L29: a saved planner whose latest plan, if it has one, no Build builds or revises to. */
function isUnbuilt(thread: string, state: Pick<ProjectStateView, "builds" | "plans">): boolean {
	const plan = latestPlan(state.plans, thread);
	return !plan || !state.builds.some((b) => b.plan === plan.id || b.planChange?.revision === plan.id);
}

/** L24, L29: a planner this project saved that has no session in the window, as after a restart: one row, Closed. */
const closedPlanner = (record: SavedThread, project: Pick<ProjectStateView, "plans" | "orders">): WorkerItem => {
	const order = plannerOrder(record.id, project);
	return { kind: "planner", key: `planner:${record.id}`, session: record.id, saved: true, label: savedLabel(record), state: "closed", questions: [], unbuilt: true, ...(order ? { order } : {}), attention: orderAttention(order, "", false) };
};

/** Orders: a planner's order to build: by the planner, or by its latest plan, before any Build. */
function plannerOrder(thread: string | null, { plans, orders }: Pick<ProjectStateView, "plans" | "orders">): WorkOrder | undefined {
	if (thread === null) return undefined;
	const plan = latestPlan(plans, thread)?.id;
	return workOrder(orders, (o) => o.buildId === undefined && (o.planner === thread || (plan !== undefined && o.plan === plan)));
}

// The attention of a planner whose draft waits, before the plan's id.
const PLAN_READY = "plan:";

/** Its latest plan, while that's a draft waiting for the user: a requested Build and a Build's revision have rows of their own. */
function waitingDraft(thread: string | null, state: Pick<ProjectStateView, "builds" | "plans">): PlanRecord | undefined {
	const plan = latestPlan(state.plans, thread ?? undefined);
	return plan?.status === "draft" && !plan.buildRequest && !revisionOf(state.builds, plan) ? plan : undefined;
}

/** Whether the user has written to the planner since it saved this plan, from its row or in its own chat. */
function repliedSince(chat: ChatState | undefined, plan: string): boolean {
	const saved = chat?.rows.findLastIndex((r) => r.kind === "notice" && r.plan === plan) ?? -1;
	return saved >= 0 && chat!.rows.slice(saved).some((r) => r.kind === "user");
}

function plannerItem(session: SessionView, chat: ChatState | undefined, project: Pick<ProjectStateView, "builds" | "plans" | "threads" | "orders">): WorkerItem {
	const record = session.id === null ? undefined : project.threads.find((t) => t.id === session.id);
	const label = record ? savedLabel(record) : planThreadName({ cli: session.cli, mode: session.mode });
	const questions = pendingQuestions(chat, session.status);
	// A turn the user stopped ends on the drivers' "Stopped." notice: idle, not a reply (row 75).
	const preview = session.status === "idle" && !(chat && endsStopped(chat.rows)) ? replyPreview(chat) : undefined;
	const draft = session.status === "idle" ? waitingDraft(session.id, project) : undefined;
	const state: PlannerState =
		session.status === "exited" || session.status === "error" ? "ended"
		: questions.length ? "asking"
		: draft ? "plan ready"
		: preview ? "replied"
		: session.status === "idle" ? "idle"
		: "planning";
	const order = plannerOrder(session.id, project);
	// A draft asks for the user until they reply; then the planner's answer is a reply, and its next version asks again.
	// Orders: a draft an order will build asks nothing.
	const ready = draft !== undefined && !repliedSince(chat, draft.id);
	const attention = state === "asking" ? `ask:${questions.map((q) => q.id).join(",")}`
		: orderAttention(order, ready ? `${PLAN_READY}${draft.id}` : preview ? `reply:${preview.id}` : "", ready);
	return {
		kind: "planner", key: `planner:${session.id ?? session.key}`, session: session.id, saved: record !== undefined, label, state, questions,
		...(preview ? { preview: preview.text } : {}), ...(state === "ended" && record && isUnbuilt(record.id, project) ? { unbuilt: true as const } : {}), ...(order ? { order } : {}), attention,
	};
}

// Each item's shape, so an unchanged item keeps its object and React and placeWork see no change.
const SIGNATURES = new WeakMap<WorkItem, string>();
const signature = (item: WorkItem): string => {
	let sig = SIGNATURES.get(item);
	if (sig === undefined) SIGNATURES.set(item, (sig = JSON.stringify(item)));
	return sig;
};

/**
 * A piece's item. What it wants is a held piece's own question or reason, else what its worker wants. One left out no longer
 * says anything itself, so a planner of it that still asks counts as it would in a row.
 */
function pieceItem(group: GroupView, piece: PieceView, own: ReadonlyMap<string, WorkerItem>, plans: readonly PlanRecord[]): PieceItem {
	const planner = `planner:${piece.planner}`;
	// A planner whose Build runs may already plan something else, which is a row of its own.
	const planned = piece.planner !== undefined && (piece.buildId === undefined || latestPlan(plans, piece.planner)?.id === piece.plan);
	const covers = [...(piece.buildId !== undefined ? [`build:${piece.buildId}`] : []), ...(planned ? [planner] : []), ...(piece.plan !== undefined ? [`approve:${piece.plan}`] : [])];
	const worker = own.get(covers[0] ?? "");
	const attention = piece.state === "needs" ? (piece.at !== undefined ? `hold:${piece.at}` : worker?.attention || piece.state)
		: piece.state === "ready" ? worker?.attention || piece.state
		: piece.state === "out" && worker && needsYou(worker) ? worker.attention : "";
	return { kind: "piece", key: `piece:${group.id}:${piece.number}`, group: group.id, number: piece.number, title: piece.title, state: piece.state, ...(worker ? { worker } : {}), covers, attention };
}

/** What a whole large feature asks the user, if it does. */
const wholeItem = ({ id, feature, whole }: GroupView): PieceItem[] =>
	feature && whole?.state === "needs" ? [{ kind: "piece", key: `whole:${id}`, group: id, number: 0, title: featureTitle(feature.title), state: "needs", covers: [], attention: `hold:${whole.at}` }] : [];

/** The branch a piece of an open large feature merges into, by its planner's thread or its Build; none for any other work. */
export const mergesInto = (groups: ProjectStateView["groups"], worker: string): string | undefined =>
	groups?.find((g) => g.feature && g.pieces.some((p) => p.planner === worker || p.buildId === worker))?.branch;

/**
 * The conversation's own Builds, its planners in the window, its saved ones with no Build yet (L29) and its Build
 * requests, in that order (M10a: none for no conversation), after the pieces of its open orders for several, which stand for theirs. An item equal to one in `previous` is that object, and with nothing changed `previous` itself comes back.
 */
export function workItems(
	sessions: readonly SessionView[],
	chats: Readonly<Record<string, ChatState>>,
	state: Pick<ProjectStateView, "builds" | "plans" | "threads" | "orders" | "groups">,
	conversation: string | undefined,
	previous: readonly WorkItem[] = [],
): readonly WorkItem[] {
	// M10a: only this conversation's own workers: the planners it started, and the Builds and Build requests of its plans.
	if (conversation === undefined) return previous.length ? [] : previous;
	const startedBy = new Map(state.threads.map((t) => [t.id, t.startedBy]));
	const own: WorkerItem[] = [
		...state.builds.filter((b) => b.conversation === conversation).map((b) => buildItem(b, state.plans, state.orders)),
		...sessions.filter((s) => s.mode === "plan" && (s.startedBy ?? (s.id === null ? undefined : startedBy.get(s.id))) === conversation)
			.map((s) => plannerItem(s, s.id === null ? undefined : chats[s.id], state)),
		...state.threads.filter((t) => t.mode === "plan" && t.startedBy === conversation && !sessions.some((s) => s.id === t.id) && isUnbuilt(t.id, state)).map((t) => closedPlanner(t, state)),
		...state.plans
			.filter((p) => p.conversation === conversation && p.status === "draft" && p.buildRequest && !revisionOf(state.builds, p))
			.map((p): WorkerItem => {
				const order = workOrder(state.orders, (o) => o.buildId === undefined && o.plan === p.id);
				return { kind: "approve", key: `approve:${p.id}`, plan: p.id, title: p.title, request: p.buildRequest!, record: p, ...(order ? { order } : {}), attention: orderAttention(order, `request:${p.buildRequest!.at}`, true) };
			}),
	];
	const byKey = new Map(own.map((i) => [i.key, i]));
	const pieces = (state.groups ?? []).filter((g) => g.conversationId === conversation).flatMap((g) => [...g.pieces.map((p) => pieceItem(g, p, byKey, state.plans)), ...wholeItem(g)]);
	const covered = new Set(pieces.flatMap((p) => p.covers));
	const fresh: WorkItem[] = [...pieces, ...own.filter((i) => !covered.has(i.key))];
	const before = new Map(previous.map((i) => [i.key, i]));
	const items = fresh.map((item) => {
		const old = before.get(item.key);
		return old && signature(old) === signature(item) ? old : item;
	});
	return items.length === previous.length && items.every((item, i) => item === previous[i]) ? previous : items;
}

/**
 * M10b: what needs the user, and so moves its row and counts on its conversation: a planner asking, or with
 * a draft the user hasn't replied to; a Build that needs you, has a plan change (a revision waiting included)
 * or is ready to review; and a Build request. Replied and paused update in place and count nothing. Orders: an
 * order that waits for the user or `stopped` needs them; one in any other phase takes a draft's, a Build
 * request's or a finished Build's step for them. ADR-0049: a piece that waits for the user, or is ready for their review.
 */
export function needsYou(item: WorkItem): boolean {
	if (item.kind === "piece") return item.attention !== "";
	if (orderAsks(item.order)) return true;
	if (item.kind === "approve") return !orderCovers(item.order);
	if (item.kind === "planner") return item.state === "asking" || item.attention.startsWith(PLAN_READY);
	return item.state === "needs you" || item.state === "plan change" || (item.state === "ready to review" && !orderCovers(item.order));
}

/** M10b: each row the user answered (a QuestionCard or a Reply), by item key, with the attention it had then. */
export type Answered = ReadonlyMap<string, string>;

/**
 * Answered until its attention changes to a new value: a new question or state needs the user again. Going quiet
 * (no attention: the worker took the answer and is working) keeps it answered; the window drops an entry once its
 * row asks again (`pruneAnswered`).
 */
export const isAnswered = (item: WorkItem, answered: Answered): boolean => {
	// A piece's worker is answered as itself, on the card or where it is open.
	const at = answered.get(item.key) ?? (item.kind === "piece" && item.worker ? answered.get(item.worker.key) : undefined);
	return at !== undefined && (item.attention === at || item.attention === "");
};

/** The answered entries still true for `items`: one whose row turned to a new attention goes. `answered` itself when none goes. */
export function pruneAnswered(answered: Answered, items: Iterable<WorkItem>): Answered {
	let next: Map<string, string> | undefined;
	for (const item of items) {
		const key = item.kind === "piece" && item.worker ? item.worker.key : item.key;
		if (answered.has(key) && !isAnswered(item, answered)) (next ??= new Map(answered)).delete(key);
	}
	return next ?? answered;
}

/** Each conversation's count with its own cards that wait for the user's click, a merged clash's from the state, for the list: the tab counts such a conversation by its status. */
export const withCards = (needs: Readonly<Record<string, number>>, chats: Readonly<Record<string, ChatState>>, fixes: ProjectStateView["fixes"] = []): Record<string, number> => {
	const all = { ...needs };
	for (const { state, conversation } of fixes) if (state === "ready") all[conversation] = (all[conversation] ?? 0) + 1;
	for (const [id, chat] of Object.entries(chats)) {
		const cards = chat.rows.filter(isWaitingCard).length;
		if (cards) all[id] = (all[id] ?? 0) + cards;
	}
	return all;
};

/** M10b: a conversation's count in the list: its rows that need the user and that they haven't answered. */
export const needsCount = (items: readonly WorkItem[], answered: Answered): number =>
	items.reduce((n, item) => (needsYou(item) && !isAnswered(item, answered) ? n + 1 : n), 0);

/**
 * M10b: every conversation's items, for the list's counts and the modal's "others need you": each conversation
 * that has a Build, a planner or a Build request. Unchanged lists keep their objects, and with
 * nothing changed `previous` itself comes back.
 */
export function workByConversation(
	sessions: readonly SessionView[],
	chats: Readonly<Record<string, ChatState>>,
	state: Pick<ProjectStateView, "builds" | "plans" | "threads" | "orders" | "groups">,
	previous: Readonly<Record<string, readonly WorkItem[]>> = {},
): Readonly<Record<string, readonly WorkItem[]>> {
	const startedBy = new Map(state.threads.map((t) => [t.id, t.startedBy]));
	const conversations = new Set<string>();
	for (const b of state.builds) if (b.conversation !== undefined) conversations.add(b.conversation);
	for (const s of sessions) {
		const by = s.mode === "plan" ? (s.startedBy ?? (s.id === null ? undefined : startedBy.get(s.id))) : undefined;
		if (by !== undefined) conversations.add(by);
	}
	for (const p of state.plans) if (p.conversation !== undefined && p.status === "draft" && p.buildRequest) conversations.add(p.conversation);
	for (const t of state.threads) if (t.mode === "plan" && t.startedBy !== undefined) conversations.add(t.startedBy);
	for (const g of state.groups ?? []) conversations.add(g.conversationId);
	const next: Record<string, readonly WorkItem[]> = {};
	let same = Object.keys(previous).length === conversations.size;
	for (const c of conversations) {
		next[c] = workItems(sessions, chats, state, c, previous[c]);
		if (next[c] !== previous[c]) same = false;
	}
	return same ? previous : next;
}

/** M10b: the rows that need the user in every conversation, but the open worker's, for the modal's count and bubble. */
export function othersNeedingYou(all: Readonly<Record<string, readonly WorkItem[]>>, answered: Answered, open?: string): { conversation: string; item: WorkItem }[] {
	const out: { conversation: string; item: WorkItem }[] = [];
	for (const [conversation, items] of Object.entries(all)) {
		for (const item of items) if ((open === undefined || (item.key !== open && workerOf(item)?.key !== open)) && needsYou(item) && !isAnswered(item, answered)) out.push({ conversation, item });
	}
	return out;
}

type Threads = ProjectStateView["threads"];
type Plan = ProjectStateView["plans"][number];

/**
 * The plans that need the user, from the same items the conversations' counts count, so the two can't disagree
 * (PlansPane.md "Lokkit UI"). Each with the words that replace "Draft" when it is a plain draft whose planner waits. A
 * planner that asks before it has a plan has none here (D11): its row in the chat shows it.
 */
export function plansNeedingYou(all: Readonly<Record<string, readonly WorkItem[]>>, answered: Answered, { plans, builds }: Pick<ProjectStateView, "plans" | "builds">): ReadonlyMap<string, string | undefined> {
	const out = new Map<string, string | undefined>();
	for (const needing of othersNeedingYou(all, answered)) {
		const item = workerOf(needing.item);
		if (!item) continue;
		if (item.kind === "planner") {
			const plan = latestPlan(plans, item.session ?? undefined);
			if (plan) out.set(plan.id, plan === waitingDraft(item.session, { plans, builds }) ? PLANNER_STATE_WORDS[item.state] : out.get(plan.id));
			continue;
		}
		const id = item.kind === "approve" ? item.plan : builds.find((b) => b.id === item.build)?.plan;
		if (id !== undefined) out.set(id, out.get(id));
	}
	return out;
}

export type PlanGroup = "needs" | "progress" | "drafts" | "done" | "cleared";
const GROUPS: readonly PlanGroup[] = ["needs", "progress", "drafts", "done", "cleared"];
const GROUP_OF: Readonly<Record<PlanRecord["status"], PlanGroup>> = { active: "progress", draft: "drafts", completed: "done", cleared: "cleared" };

/** The conversation in view first, then the newest. */
const newestFirst = <T extends { createdAt: string }>(items: readonly T[], here: (item: T) => boolean): T[] =>
	[...items].sort((a, b) => Number(here(b)) - Number(here(a)) || b.createdAt.localeCompare(a.createdAt));

/** A plan's conversation: its own, or its planner's. */
export const planConversation = (plan: Plan, threads: Threads): string | undefined => plan.conversation ?? threads.find((t) => t.id === plan.thread)?.startedBy;

/** Plans and notes' groups in their order, without the empty ones: what needs the user first, whatever its status. */
export function groupPlans({ plans, threads }: Pick<ProjectStateView, "plans" | "threads">, needing: ReadonlyMap<string, unknown>, conversation?: string): { group: PlanGroup; plans: Plan[] }[] {
	const sorted = newestFirst(plans, (p) => conversation !== undefined && planConversation(p, threads) === conversation);
	return GROUPS.map((group) => ({ group, plans: sorted.filter((p) => (needing.has(p.id) ? "needs" : GROUP_OF[p.status]) === group) })).filter((g) => g.plans.length > 0);
}

export interface LooseNote {
	note: NoteRecord;
	/** The conversation that saved it, or whose worker did; none once its thread is gone. */
	conversation?: string;
}

/**
 * Which plan each note belongs to; a note names only the thread that saved it. A Build's go to the Build's plan, a
 * planner's to its latest plan, so they move when a revision replaces it. The rest belong to no plan.
 */
export function notesByPlan({ notes, plans, builds, threads }: Pick<ProjectStateView, "notes" | "plans" | "builds" | "threads">, conversation?: string): { of: ReadonlyMap<string, NoteRecord[]>; loose: LooseNote[] } {
	const of = new Map<string, NoteRecord[]>();
	const loose: LooseNote[] = [];
	for (const note of newestFirst(notes, () => false)) {
		const thread = threads.find((t) => t.id === note.thread);
		const build = builds.find((b) => b.thread === note.thread);
		const plan = build ? plans.find((p) => p.id === build.plan) : thread?.mode === "plan" ? latestPlan(plans, thread.id) : undefined;
		if (plan) {
			const list = of.get(plan.id);
			if (list) list.push(note);
			else of.set(plan.id, [note]);
			continue;
		}
		const from = build?.conversation ?? thread?.startedBy ?? (thread?.mode === "home" ? thread.id : undefined);
		loose.push({ note, ...(from !== undefined ? { conversation: from } : {}) });
	}
	const here = (n: LooseNote) => conversation !== undefined && n.conversation === conversation;
	return { of, loose: [...loose.filter(here), ...loose.filter((n) => !here(n))] };
}

/** Open work is added to Home; ended work only updates a row already there. L29: a saved planner with no Build yet is open work. */
const isOpen = (item: WorkerItem): boolean =>
	item.kind === "approve" || (item.kind === "build" ? item.state !== "merged" && item.state !== "discarded" : item.unbuilt === true || (item.state !== "ended" && item.state !== "closed"));

/**
 * M9c: what wants the user first, under "What now?": asking, needs you, plan change, ready to review,
 * Build requested or plan ready, paused, replied, then building or planning, then idle.
 */
export function workRank(item: WorkItem): number {
	// On the card, never among the rows.
	if (item.kind === "piece") return 8;
	// Orders: waiting or stopped ranks with ready to review (a planner's question still first); a finished Build an
	// order merges, with building.
	if (orderAsks(item.order) && !(item.kind === "planner" && item.state === "asking")) return 3;
	if (item.kind === "approve") return 4;
	if (item.kind === "planner") return item.state === "asking" ? 0 : needsYou(item) ? 4 : item.state === "replied" || item.state === "plan ready" ? 6 : item.state === "planning" ? 7 : 8;
	switch (item.state) {
		case "needs you": return 1;
		case "plan change": return 2;
		case "ready to review": return orderCovers(item.order) ? 7 : 3;
		case "paused": return item.order?.phase === "update" ? 7 : 5;
		default: return 7;
	}
}

/** Placed rows in workRank's order; rows of one rank keep their order. */
const byRank = (placed: readonly PlacedWork[]): PlacedWork[] =>
	placed.map((p, i) => ({ p, i })).sort((a, b) => workRank(a.p.item) - workRank(b.p.item) || a.i - b.i).map(({ p }) => p);

/**
 * M9c (ADR-0030): every open placed row moves to `count`, what wants the user first, under the "What
 * now?" heading there. A row that isn't open stays where it is. With no open row, or one already
 * gathered at `count` in order, `previous` itself comes back.
 */
export function gatherWork(previous: WorkPlacement, count: number): WorkPlacement {
	const stay = previous.placed.filter((p) => !isOpen(p.item));
	const open = previous.placed.filter((p) => isOpen(p.item));
	if (!open.length) return previous;
	const gathered = byRank(open).map((p) => (p.at === count ? p : { item: p.item, at: count }));
	const placed = [...stay, ...gathered];
	if (previous.heading === count && placed.every((p, i) => p === previous.placed[i])) return previous;
	return { host: previous.host, placed, heading: count };
}

/**
 * Home's work rows after `items` changed. A new host starts empty. An open item not yet placed goes
 * after row `count`. A placed item updates in place, and moves to `count` only when its attention
 * turns to a new value that needs the user (M10b: replied and paused update in place): a task done never
 * moves it. A placed planner that's gone reads "closed" and stays; a placed approve item that's gone is
 * removed; a merged or discarded Build stays. A piece of an open order for several has no row (ADR-0049): the rows it stands
 * for go, and come back as new ones once that order is over. With nothing changed, `previous` itself comes back.
 *
 * M10b: while `busy` (the conversation's turn runs) no row lands inside its reply: a new item waits unplaced,
 * a row that turns to need the user updates in place and is held, and a first gather waits. When the turn
 * ends they go after row `count`, its last row.
 */
export function placeWork(previous: WorkPlacement, host: string | undefined, items: readonly WorkItem[], count: number, busy = false): WorkPlacement {
	// M10b: a host's first gather while its turn runs waits for the turn to end.
	if (previous.host !== host && busy) return { host, placed: [], waiting: true };
	if (previous.host === host && previous.waiting) {
		if (busy) return previous;
		return placeWork(NO_WORK, host, items, count);
	}
	const start = previous.host === host ? previous.placed : [];
	const wasHeld = new Set(previous.host === host ? previous.held : []);
	const held: string[] = [];
	const byKey = new Map(items.flatMap((i) => (i.kind === "piece" ? [] : [[i.key, i] as const])));
	const onCard = new Set(items.flatMap((i) => (i.kind === "piece" ? i.covers : [])));
	let changed = start !== previous.placed;
	const kept: PlacedWork[] = [];
	const moved: PlacedWork[] = [];
	for (const placed of start) {
		if (onCard.has(placed.item.key)) {
			changed = true;
			continue;
		}
		const item = byKey.get(placed.item.key);
		byKey.delete(placed.item.key);
		if (!item) {
			if (placed.item.kind === "approve") {
				changed = true;
				continue;
			}
			if (placed.item.kind === "planner" && (placed.item.state !== "closed" || placed.item.unbuilt)) {
				const { preview: _, unbuilt: _built, ...rest } = placed.item;
				kept.push({ item: { ...rest, state: "closed", questions: [], attention: "" }, at: placed.at });
				changed = true;
			} else kept.push(placed);
			continue;
		}
		const turned = item.attention !== "" && item.attention !== placed.item.attention && needsYou(item);
		if ((turned || wasHeld.has(item.key)) && busy) {
			// Held: updated in place until the turn ends.
			held.push(item.key);
			kept.push(item === placed.item ? placed : { item, at: placed.at });
			if (item !== placed.item || !wasHeld.has(item.key)) changed = true;
		} else if (turned || (wasHeld.has(item.key) && needsYou(item))) {
			moved.push({ item, at: count });
			changed = true;
		} else if (item !== placed.item) {
			kept.push({ item, at: placed.at });
			changed = true;
		} else kept.push(placed);
	}
	const added: PlacedWork[] = [];
	if (!busy) for (const item of byKey.values()) if (isOpen(item)) added.push({ item, at: count });
	if (wasHeld.size !== held.length) changed = true;
	if (!changed && !added.length) return previous;
	// M9c: a new host's first open rows come gathered, what wants the user first, under "What now?".
	if (previous.host !== host) return added.length ? { host, placed: byRank(added), heading: count } : { host, placed: [] };
	return {
		host, placed: [...kept, ...moved, ...added],
		...(previous.heading !== undefined ? { heading: previous.heading } : {}),
		...(held.length ? { held } : {}),
	};
}

/**
 * M9c (ADR-0030): what the user's return to this project does. Away for at least the project's away
 * time (5 minutes when unset): gather Home's open rows, and ask Home what's next when it's running and
 * idle. Shorter: nothing.
 */
export function returnAction(awayMs: number, awayMinutes: number | undefined, home: Pick<SessionView, "id" | "status"> | undefined): { gather: boolean; ask?: string } {
	const minutes = isAwayMinutes(awayMinutes) ? awayMinutes : AWAY_MINUTES.default;
	if (!(awayMs >= minutes * 60_000)) return { gather: false };
	return home?.id && home.status === "idle" ? { gather: true, ask: home.id } : { gather: true };
}

/**
 * M10b: the row the "needs you ↓" marker points to: the newest row in `next` that is new, moved, or turned to
 * a new thing it needs since `previous`. A row already at the bottom moves nowhere when it turns (L26), so its
 * place alone doesn't tell. One in `held` waits in place for the conversation's turn, and points once it moves.
 */
export function newlyNeedingYou(previous: readonly PlacedWork[], next: readonly PlacedWork[], held: readonly string[] = []): string | undefined {
	if (previous === next) return undefined;
	const before = new Map(previous.map((p) => [p.item.key, p]));
	let key: string | undefined;
	for (const p of next) {
		const old = before.get(p.item.key);
		if (needsYou(p.item) && (old?.at !== p.at || (old.item.attention !== p.item.attention && !held.includes(p.item.key)))) key = p.item.key;
	}
	return key;
}

export type TranscriptEntry = { kind: "row"; row: ChatRow } | { kind: "work"; item: WorkerItem } | { kind: "heading" };

/**
 * Home's rows with each work row after the row count it was placed at, in placement order. Rows
 * placed before the hidden cut come first. M9c: one "What now?" heading entry before the first work
 * row placed at `heading`, and none when no row is placed there.
 */
export function interleave(rows: readonly ChatRow[], hidden: number, placed: readonly PlacedWork[], heading?: number): TranscriptEntry[] {
	const order = placed.map((p, i) => ({ p, i })).sort((a, b) => a.p.at - b.p.at || a.i - b.i);
	const out: TranscriptEntry[] = [];
	let next = 0;
	let headed = heading === undefined;
	for (const { p } of order) {
		const upTo = Math.min(Math.max(p.at - hidden, 0), rows.length);
		for (; next < upTo; next++) out.push({ kind: "row", row: rows[next]! });
		if (!headed && p.at === heading) {
			out.push({ kind: "heading" });
			headed = true;
		}
		out.push({ kind: "work", item: p.item });
	}
	for (; next < rows.length; next++) out.push({ kind: "row", row: rows[next]! });
	return out;
}

/**
 * What the transcript's status region says once when rows turn to something that wants the user, in
 * Lokkit's words: the newest such row's. Nothing for a row that only updated, or one that went quiet.
 */
export function workAnnouncement(previous: WorkPlacement, next: WorkPlacement): string | undefined {
	if (previous === next) return undefined;
	const before = new Map((previous.host === next.host ? previous.placed : []).map((p) => [p.item.key, p.item.attention]));
	let said: string | undefined;
	for (const { item } of next.placed) {
		if (item.attention === "" || before.get(item.key) === item.attention) continue;
		const words = orderWaits(item.order) ? "An order is waiting for you" : item.order?.phase === "stopped" ? "An order stopped"
			: item.kind === "approve" ? "Build requested"
			: item.kind === "planner" ? (item.state === "asking" ? "A planner is asking you something" : needsYou(item) ? "A plan is ready for you" : "A planner replied")
			: item.state === "needs you" ? "Build needs you" : item.state === "ready to review" ? "Build ready to review" : undefined;
		if (words) said = words;
	}
	return said;
}

/** The most a count in the report says: `MAX_TAB_COUNT` in policy.ts, whose parser refuses more. */
export const TAB_COUNT_CAP = 1000;

/** A session that ended badly: its agent exited with a failing or unknown code or an error, or it errored. A Stop or an End leaves no exit code. */
const failedSession = (s: Pick<SessionView, "status" | "exitCode" | "error">): boolean =>
	s.status === "error" || (s.status === "exited" && (s.exitCode === null || (s.exitCode !== undefined && s.exitCode !== 0) || s.error !== undefined));

/**
 * What this page reports of its tab, for the strip and the list (ProjectTabs.md). Lokkit's counts and CLI ids only.
 * - `needs`: each conversation's count (planners, Builds and Build requests, `needsCount`), plus each conversation asking its own question
 *   or with a card that waits (`carded`, their ids): a connection card outlasts the turn that showed it.
 * - `failed`: each session that ended badly after its agent exited by itself, plus each active Build that is neither running nor
 *   ready whose own session ended by itself. A session the user stopped is gone from the list; one ended before a merge has no exit code.
 * - `working`: a session starting, working or switching, a running Build, or Lokkit running the tests of a Build or a whole feature or bringing one up to date for an order; `agents` are
 *   the sessions' and Builds', in CLIS order.
 */
export function tabReport(sessions: readonly SessionView[], needs: Readonly<Record<string, number>>, builds: readonly BuildView[], welcome: boolean, settings = false, orders: Orders = undefined, carded: readonly string[] = [], groups: ProjectStateView["groups"] = undefined): TabReport {
	const asking = sessions.filter((s) => s.mode === "home" && (s.status === "waiting" || (s.id !== null && carded.includes(s.id)))).length;
	const ended = new Map(sessions.filter((s) => s.id !== null).map((s) => [s.id!, s]));
	const stalled = builds.filter((b) => {
		const own = ended.get(b.thread);
		return b.status === "active" && !b.live && !b.ready && own?.status === "exited" && own.exitCode !== undefined && !failedSession(own);
	}).length;
	const busy = sessions.filter((s) => s.status === "starting" || s.status === "working" || s.status === "switching");
	const live = builds.filter((b) => b.status === "active" && b.live);
	const using = new Set<Cli>([...busy.map((s) => s.cli), ...live.map((b) => b.cli)]);
	return {
		needs: Math.min(TAB_COUNT_CAP, Object.values(needs).reduce((sum, n) => sum + n, 0) + asking),
		failed: Math.min(TAB_COUNT_CAP, sessions.filter(failedSession).length + stalled),
		working: busy.length > 0 || live.length > 0 || [...(orders ?? []).map((o) => o.phase), ...(groups ?? []).map((g) => g.whole?.state)].some((now) => now === "tests" || now === "update"),
		agents: CLIS.filter((cli) => using.has(cli)),
		welcome,
		settings,
	};
}

// Home's work rows (M9b, ADR-0029): one live row per Build and per planner (a Plan session), and one
// approve item per draft plan a planner asked to build, derived from the window's own state. Lokkit
// writes them, never an agent; they're never logged or sent to Home's agent. Pure, so `npm test`
// covers it: no React and no I/O.
import type { ChatRow, ProjectStateView } from "../main/policy.ts";
import type { PlanRecord } from "../main/store.ts";
import { endsStopped, type ChatState } from "./chat.ts";
import { AWAY_MINUTES, buildState, isAwayMinutes, planThreadName, threadLabel, type BuildState } from "./labels.ts";
import type { SessionView } from "./SessionPanel.tsx";

type BuildView = ProjectStateView["builds"][number];
export type QuestionRow = Extract<ChatRow, { kind: "question" }>;

/** A planner's one state, in the row's words: Planning…, Asking you, Replied, Idle, Ended, Closed. */
export type PlannerState = "planning" | "asking" | "replied" | "idle" | "ended" | "closed";

/**
 * Each item's `attention` is what it wants from the user: when it changes to a new non-empty value
 * the row moves to the bottom. Building, working and idle have none.
 */
export type WorkItem =
	| {
		kind: "build"; key: string; build: string; thread: string; title: string; state: BuildState; done: number; total: number;
		/** A waiting revision's plan id, for Open plan. */
		revision?: string;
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
		/** While replied: the first 3 lines of its last reply, at most 240 characters. */
		preview?: string;
		attention: string;
	}
	| {
		kind: "approve"; key: string; plan: string; title: string; request: NonNullable<PlanRecord["buildRequest"]>;
		/** The plan itself, for ApproveBuild: its tasks and the planner's suggestion. */
		record: PlanRecord;
		attention: string;
	};

/** A work row's place in Home's transcript: after `at` of its rows (hidden ones counted). */
export interface PlacedWork {
	item: WorkItem;
	at: number;
}

/** Home's rows for one host, in placement order: a row that moves goes last. */
export interface WorkPlacement {
	host: string | undefined;
	placed: readonly PlacedWork[];
	/** M9c: the row count the last gather placed its open rows at, where "What now?" goes. */
	heading?: number;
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

/** Question rows with no answers after the last user row, only while the session is waiting. */
export function pendingQuestions(chat: ChatState | undefined, status: SessionView["status"]): QuestionRow[] {
	if (status !== "waiting" || !chat) return [];
	return sinceLastUser(chat.rows).filter((r): r is QuestionRow => r.kind === "question" && r.answers === undefined);
}

/** The last agent row after the last user row: its first 3 lines, at most 240 characters, "…" when cut. */
export function replyPreview(chat: ChatState | undefined): { id: string; text: string } | undefined {
	if (!chat) return undefined;
	const reply = sinceLastUser(chat.rows).findLast((r) => r.kind === "agent");
	if (!reply || reply.text.trim() === "") return undefined;
	const lines = reply.text.trim().split("\n");
	let text = lines.slice(0, PREVIEW_LINES).join("\n");
	let cut = lines.length > PREVIEW_LINES;
	const chars = Array.from(text);
	if (chars.length > PREVIEW_CHARS) {
		text = chars.slice(0, PREVIEW_CHARS - 1).join("");
		cut = true;
	}
	return { id: reply.id, text: cut ? `${text.trimEnd()}…` : text };
}

function buildItem(build: BuildView, plans: readonly PlanRecord[]): WorkItem {
	const state = buildState(build, build.live ?? false);
	const revision = build.planChange?.revision;
	const waiting = revision !== undefined && plans.some((p) => p.id === revision && p.status === "draft") ? revision : undefined;
	const attention =
		state === "needs you" ? `needs:${build.needsUser!.at}`
		: state === "plan change" ? `change:${build.planChange!.at}:${waiting ?? ""}`
		: state === "ready to review" || state === "paused" ? state
		: "";
	return {
		kind: "build", key: `build:${build.id}`, build: build.id, thread: build.thread,
		title: plans.find((p) => p.id === build.plan)?.title ?? "Untitled plan",
		state, done: build.done, total: build.total, ...(waiting ? { revision: waiting } : {}), attention,
	};
}

function plannerItem(session: SessionView, chat: ChatState | undefined, threads: ProjectStateView["threads"]): WorkItem {
	const record = session.id === null ? undefined : threads.find((t) => t.id === session.id);
	const label = record ? threadLabel({ cli: record.cli, mode: record.mode, lastActiveAt: record.lastActiveAt, ...(record.title !== undefined ? { title: record.title } : {}) }) : planThreadName({ cli: session.cli, mode: session.mode });
	const questions = pendingQuestions(chat, session.status);
	// A turn the user stopped ends on the drivers' "Stopped." notice: idle, not a reply (row 75).
	const preview = session.status === "idle" && !(chat && endsStopped(chat.rows)) ? replyPreview(chat) : undefined;
	const state: PlannerState =
		session.status === "exited" || session.status === "error" ? "ended"
		: questions.length ? "asking"
		: preview ? "replied"
		: session.status === "idle" ? "idle"
		: "planning";
	const attention = state === "asking" ? `ask:${questions.map((q) => q.id).join(",")}` : state === "replied" ? `reply:${preview!.id}` : "";
	return {
		kind: "planner", key: `planner:${session.key}`, session: session.id, saved: record !== undefined, label, state, questions,
		...(state === "replied" ? { preview: preview!.text } : {}), attention,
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
 * The conversation's own Builds, its planners in the window and its Build requests, in that order (M10a: none for
 * no conversation). An item equal to one in `previous` is that object, and with nothing changed `previous` itself comes back.
 */
export function workItems(
	sessions: readonly SessionView[],
	chats: Readonly<Record<string, ChatState>>,
	state: Pick<ProjectStateView, "builds" | "plans" | "threads">,
	conversation: string | undefined,
	previous: readonly WorkItem[] = [],
): readonly WorkItem[] {
	// M10a: only this conversation's own workers: the planners it started, and the Builds and Build requests of its plans.
	if (conversation === undefined) return previous.length ? [] : previous;
	const startedBy = new Map(state.threads.map((t) => [t.id, t.startedBy]));
	const fresh: WorkItem[] = [
		...state.builds.filter((b) => b.conversation === conversation).map((b) => buildItem(b, state.plans)),
		...sessions.filter((s) => s.mode === "plan" && (s.startedBy ?? (s.id === null ? undefined : startedBy.get(s.id))) === conversation)
			.map((s) => plannerItem(s, s.id === null ? undefined : chats[s.id], state.threads)),
		...state.plans
			.filter((p) => p.conversation === conversation && p.status === "draft" && p.buildRequest && !revisionOf(state.builds, p))
			.map((p): WorkItem => ({ kind: "approve", key: `approve:${p.id}`, plan: p.id, title: p.title, request: p.buildRequest!, record: p, attention: `request:${p.buildRequest!.at}` })),
	];
	const before = new Map(previous.map((i) => [i.key, i]));
	const items = fresh.map((item) => {
		const old = before.get(item.key);
		return old && signature(old) === signature(item) ? old : item;
	});
	return items.length === previous.length && items.every((item, i) => item === previous[i]) ? previous : items;
}

/** Open work is added to Home; ended work only updates a row already there. */
const isOpen = (item: WorkItem): boolean =>
	item.kind === "approve" || (item.kind === "build" ? item.state !== "merged" && item.state !== "discarded" : item.state !== "ended" && item.state !== "closed");

/**
 * M9c: what wants the user first, under "What now?": asking, needs you, plan change, ready to review,
 * Build requested, paused, replied, then building or planning, then idle.
 */
export function workRank(item: WorkItem): number {
	if (item.kind === "approve") return 4;
	if (item.kind === "planner") return item.state === "asking" ? 0 : item.state === "replied" ? 6 : item.state === "planning" ? 7 : 8;
	switch (item.state) {
		case "needs you": return 1;
		case "plan change": return 2;
		case "ready to review": return 3;
		case "paused": return 5;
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
 * turns to a new non-empty value: a task done never moves it. A placed planner that's gone reads
 * "closed" and stays; a placed approve item that's gone is removed; a merged or discarded Build stays.
 * With nothing changed, `previous` itself comes back.
 */
export function placeWork(previous: WorkPlacement, host: string | undefined, items: readonly WorkItem[], count: number): WorkPlacement {
	const start = previous.host === host ? previous.placed : [];
	const byKey = new Map(items.map((i) => [i.key, i]));
	let changed = start !== previous.placed;
	const kept: PlacedWork[] = [];
	const moved: PlacedWork[] = [];
	for (const placed of start) {
		const item = byKey.get(placed.item.key);
		byKey.delete(placed.item.key);
		if (!item) {
			if (placed.item.kind === "approve") {
				changed = true;
				continue;
			}
			if (placed.item.kind === "planner" && placed.item.state !== "closed") {
				const { preview: _, ...rest } = placed.item;
				kept.push({ item: { ...rest, state: "closed", questions: [], attention: "" }, at: placed.at });
				changed = true;
			} else kept.push(placed);
			continue;
		}
		if (item.attention !== "" && item.attention !== placed.item.attention) {
			moved.push({ item, at: count });
			changed = true;
		} else if (item !== placed.item) {
			kept.push({ item, at: placed.at });
			changed = true;
		} else kept.push(placed);
	}
	const added: PlacedWork[] = [];
	for (const item of byKey.values()) if (isOpen(item)) added.push({ item, at: count });
	if (!changed && !added.length) return previous;
	// M9c: a new host's first open rows come gathered, what wants the user first, under "What now?".
	if (previous.host !== host) return added.length ? { host, placed: byRank(added), heading: count } : { host, placed: [] };
	return { host, placed: [...kept, ...moved, ...added], ...(previous.heading !== undefined ? { heading: previous.heading } : {}) };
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

export type TranscriptEntry = { kind: "row"; row: ChatRow } | { kind: "work"; item: WorkItem } | { kind: "heading" };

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
		const words = item.kind === "approve" ? "Build requested"
			: item.kind === "planner" ? (item.state === "asking" ? "A planner is asking you something" : item.state === "replied" ? "A planner replied" : undefined)
			: item.state === "needs you" ? "Build needs you" : item.state === "ready to review" ? "Build ready to review" : undefined;
		if (words) said = words;
	}
	return said;
}

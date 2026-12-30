// The chat view's state: rows built from the main process's chat events, which policy.ts's
// chatEvent has already capped and cleaned (invariant 10). Pure, so `npm test` covers it.
import type { ChatEvent, ChatRow } from "../main/policy.ts";

/** At most this many rows stay in the page; older ones go behind one "Earlier rows hidden" line. */
export const MAX_ROWS = 2000;

export interface ChatState {
	rows: ChatRow[];
	/** How many older rows were dropped. */
	hidden: number;
}

export const EMPTY_CHAT: ChatState = { rows: [], hidden: 0 };

/** Lokkit's own notice for a turn the user stopped, as claude.ts and codex.ts write it before the turn's end. */
export const STOPPED_NOTICE = "Stopped.";

/** The rows end on Lokkit's notice for a turn the user stopped. */
export function endsStopped(rows: readonly ChatRow[]): boolean {
	const last = rows.at(-1);
	return last?.kind === "notice" && last.level === "info" && last.text === STOPPED_NOTICE;
}

/**
 * One event applied: a delta appends to its agent row, or opens it; `text` replaces that row's
 * text; a tool or question row is updated by id, or appended. Status and conversation events don't
 * make rows: the panel reads them.
 */
export function applyChatEvent(state: ChatState, event: ChatEvent): ChatState {
	switch (event.type) {
		case "user":
			return append(state, { kind: "user", id: event.id, text: event.text, ...(event.attachments?.length ? { attachments: event.attachments } : {}) });
		case "delta":
		case "text": {
			const at = find(state.rows, "agent", event.id);
			if (at === -1) {
				// L36: Codex can end a message with no words (a log can hold one too): nothing to show, so no row and no gap.
				if (event.type === "text" && event.text.trim() === "") return state;
				const row: ChatRow = { kind: "agent", id: event.id, text: event.text };
				// L3: replayed from the log, a reply goes before the row that appeared while it was being written.
				const before = event.type === "text" && event.before !== undefined ? state.rows.findLastIndex((r) => r.id === event.before && r.kind !== "agent") : -1;
				return before === -1 ? append(state, row) : capped([...state.rows.slice(0, before), row, ...state.rows.slice(before)], state.hidden);
			}
			const row = state.rows[at] as Extract<ChatRow, { kind: "agent" }>;
			return replace(state, at, { ...row, text: event.type === "delta" ? row.text + event.text : event.text });
		}
		case "tool": {
			const { type: _, ...tool } = event;
			const next: ChatRow = { kind: "tool", ...tool };
			const at = find(state.rows, "tool", event.id);
			return at === -1 ? append(state, next) : replace(state, at, next);
		}
		case "command": {
			// M11c: one row per run, updated by id as it runs and ends.
			const { type: _, ...command } = event;
			const next: ChatRow = { kind: "command", ...command };
			const at = find(state.rows, "command", event.id);
			return at === -1 ? append(state, next) : replace(state, at, next);
		}
		case "question": {
			const at = find(state.rows, "question", event.id);
			const next: ChatRow = { kind: "question", id: event.id, questions: event.questions };
			return at === -1 ? append(state, next) : replace(state, at, next);
		}
		case "settled": {
			// L19: how this question ended, by its own id. An answer already shown stays.
			const at = find(state.rows, "question", event.id);
			const row = state.rows[at] as Extract<ChatRow, { kind: "question" }> | undefined;
			if (!row || row.answers !== undefined) return state;
			return replace(state, at, { kind: "question", id: row.id, questions: row.questions, ...(event.how === "answered" ? { answers: event.answers } : event.how === "stopped" ? { withdrawn: true as const } : { ended: event.how }) });
		}
		case "email": {
			const { type: _, id, ...card } = event;
			return append(state, { kind: "email", id, card, state: "waiting" });
		}
		case "emailed": {
			const at = find(state.rows, "email", event.id);
			if (at === -1) return state;
			const { kind, id, card } = state.rows[at] as Extract<ChatRow, { kind: "email" }>;
			return replace(state, at, { kind, id, card, state: event.state, ...(event.reason ? { reason: event.reason } : {}) });
		}
		case "connections":
			return append(state, { kind: "connections", id: event.id, changes: event.changes, state: "waiting" });
		case "connectionsEnded": {
			const at = find(state.rows, "connections", event.id);
			if (at === -1) return state;
			const { kind, id, changes } = state.rows[at] as Extract<ChatRow, { kind: "connections" }>;
			return replace(state, at, { kind, id, changes, state: event.state, ...(event.needs ? { needs: event.needs } : {}), ...(event.signIn ? { signIn: event.signIn } : {}) });
		}
		case "connectionsRefused":
			return append(state, { kind: "connectionsRefused", id: event.id, action: event.action, name: event.name });
		case "split": {
			const { type: _, id, ...split } = event;
			return append(state, { kind: "split", id, split, state: "waiting" });
		}
		case "splitEnded": {
			const at = find(state.rows, "split", event.id);
			return at === -1 ? state : replace(state, at, { ...(state.rows[at] as Extract<ChatRow, { kind: "split" }>), state: event.state });
		}
		case "switchAsk": {
			// The same card again, with other work: the click that found it did nothing.
			const { type: _, ...asked } = event;
			const at = find(state.rows, "switch", event.id);
			const next: ChatRow = { kind: "switch", ...asked, state: "waiting" };
			return at === -1 ? append(state, next) : replace(state, at, next);
		}
		case "switchEnded": {
			const at = find(state.rows, "switch", event.id);
			return at === -1 ? state : replace(state, at, { ...(state.rows[at] as Extract<ChatRow, { kind: "switch" }>), state: event.state });
		}
		case "pullFix":
			return append(state, { kind: "pullFix", id: event.id, fix: event.fix });
		case "signIn": {
			const at = find(state.rows, "signIn", event.id);
			const next: ChatRow = { kind: "signIn", id: event.id, name: event.name, state: event.state };
			return at === -1 ? append(state, next) : replace(state, at, next);
		}
		case "notice": {
			// A Stop withdraws the turn's unanswered questions: their cards take no answer (row 77).
			const stopped = event.level === "info" && event.text === STOPPED_NOTICE;
			return append(stopped ? withdrawQuestions(state) : state, { kind: "notice", id: event.id, level: event.level, text: event.text, ...(event.plan ? { plan: event.plan } : {}) });
		}
		case "proposal":
			// One clickable card at a time (M8c): a new one makes every earlier one a record.
			return append(settleProposals(state), { kind: "proposal", id: event.id, ui: event.ui, summary: event.summary, ...(event.offer ? { offer: event.offer, ...(event.again?.length ? { again: event.again } : {}) } : {}) });
		default:
			return state;
	}
}

/** Events replayed in order, as a resumed thread's history. */
export function chatFrom(events: readonly ChatEvent[], start: ChatState = EMPTY_CHAT): ChatState {
	return events.reduce(applyChatEvent, start);
}

/**
 * A resumed thread's earlier rows, from its log, before the rows that arrived live while it was
 * read. The log holds every row the window was sent, so a row in both (the same kind and id) shows
 * once. Ids are unique across launches (each driver prefixes its own per launch).
 */
export function withHistory(past: ChatState, now: ChatState): ChatState {
	const ids = new Set(now.rows.map((r) => `${r.kind}:${r.id}`));
	// Cards from history are records (M8c): what they proposed was for a session that has ended.
	// L19: so are their questions: the session that asked is gone, and only a logged end says how one went.
	const earlier = closeQuestions(settleProposals(past)).rows.filter((r) => !ids.has(`${r.kind}:${r.id}`))
		// L6: a command that ran before is never said to have ended now.
		// Nor does a connection change made then, or a sign-in needed then, offer Settings now.
		.map((r) => (r.kind === "command" || r.kind === "connections" || r.kind === "signIn" ? { ...r, replayed: true as const } : r));
	const rows = [...earlier, ...now.rows];
	const over = Math.max(0, rows.length - MAX_ROWS);
	return { rows: rows.slice(over), hidden: past.hidden + now.hidden + over };
}

/**
 * Every proposal card becomes a record (M8c): after a switch, Switch to Plan, a model or effort
 * change, a card-started thread, or Dismiss. The same state when there's nothing to settle.
 */
export function settleProposals(state: ChatState): ChatState {
	// M10c: a commit offer's card is never a record: it reads its offer's saved state.
	const open = (r: ChatState["rows"][number]) => r.kind === "proposal" && !r.settled && r.offer === undefined;
	if (!state.rows.some(open)) return state;
	return { rows: state.rows.map((r) => (open(r) ? { ...r, settled: true as const } : r)), hidden: state.hidden };
}

/** A question the agent still waits on: no answer, and no other end on record (L19). */
export const isOpenQuestion = (r: ChatRow): r is Extract<ChatRow, { kind: "question" }> => r.kind === "question" && r.answers === undefined && !r.withdrawn && !r.ended;

/** A card that waits for the user's click: an email, a change to the connections, a large feature's split, or a switch to another branch. */
export const isWaitingCard = (r: ChatRow): r is Extract<ChatRow, { kind: "email" | "connections" | "split" | "switch" }> => (r.kind === "email" || r.kind === "connections" || r.kind === "split" || r.kind === "switch") && r.state === "waiting";

/** L35: the user's messages sent while a question of the agent's, or an email, is open, by id, with what they wait for: they aren't its answer. */
export function waitingMessages(rows: readonly ChatRow[]): ReadonlyMap<string, "question" | "email"> {
	const asked = rows.findIndex((r) => isOpenQuestion(r) || (r.kind === "email" && r.state === "waiting"));
	const behind = rows[asked]?.kind === "email" ? "email" : "question";
	return new Map(asked === -1 ? [] : rows.slice(asked).flatMap((r) => (r.kind === "user" ? [[r.id, behind] as const] : [])));
}

/**
 * L19: a saved transcript's questions with no end on record take no answer, and don't claim how they ended. An email's
 * Send is logged before its tool runs: with none it wasn't sent, and with no end after it nobody can tell. A connection
 * change is logged as approved once it is saved: with no end it wasn't made. Nor did a split without one start, or a switch
 * happen. The same state when there's none.
 */
export function closeQuestions(state: ChatState): ChatState {
	const open = (r: ChatRow) => isOpenQuestion(r) || (r.kind === "email" && r.state === "sending") || isWaitingCard(r);
	if (!state.rows.some(open)) return state;
	return { rows: state.rows.map((r) => (!open(r) ? r : r.kind === "connections" ? { ...r, state: "notChanged" as const } : r.kind === "split" ? { ...r, state: "notStarted" as const } : r.kind === "switch" ? { ...r, state: "notSwitched" as const } : r.kind === "email" ? { ...r, state: r.state === "waiting" ? "notSent" as const : "unknown" as const } : { ...r, ended: "unknown" as const } as ChatRow)), hidden: state.hidden };
}

/** A saved transcript, read-only: its rows from its log, with every question ended (L19). */
export const savedChat = (events: readonly ChatEvent[]): ChatState => closeQuestions(chatFrom(events));

/** Every unanswered question row marked withdrawn. The same state when there's none. */
function withdrawQuestions(state: ChatState): ChatState {
	if (!state.rows.some(isOpenQuestion)) return state;
	return { rows: state.rows.map((r) => (isOpenQuestion(r) ? { ...r, withdrawn: true as const } : r)), hidden: state.hidden };
}

/** Marks a question row answered, so its card shows the answers and takes no more. */
export function answerQuestion(state: ChatState, id: string, answers: Record<string, string>): ChatState {
	const at = find(state.rows, "question", id);
	if (at === -1) return state;
	return replace(state, at, { ...(state.rows[at] as Extract<ChatRow, { kind: "question" }>), answers });
}

// From the end: the row an event updates is nearly always one of the last.
function find(rows: readonly ChatRow[], kind: ChatRow["kind"], id: string): number {
	for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.kind === kind && rows[i]!.id === id) return i;
	return -1;
}

function append(state: ChatState, row: ChatRow): ChatState {
	return capped([...state.rows, row], state.hidden);
}

function capped(rows: ChatRow[], hidden: number): ChatState {
	const over = rows.length - MAX_ROWS;
	return over > 0 ? { rows: rows.slice(over), hidden: hidden + over } : { rows, hidden };
}

function replace(state: ChatState, at: number, row: ChatRow): ChatState {
	const rows = state.rows.slice();
	rows[at] = row;
	return { rows, hidden: state.hidden };
}

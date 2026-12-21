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
			if (at === -1) return append(state, { kind: "agent", id: event.id, text: event.text });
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
		case "notice": {
			// A Stop withdraws the turn's unanswered questions: their cards take no answer (row 77).
			const stopped = event.level === "info" && event.text === STOPPED_NOTICE;
			return append(stopped ? withdrawQuestions(state) : state, { kind: "notice", id: event.id, level: event.level, text: event.text });
		}
		case "proposal":
			// One clickable card at a time (M8c): a new one makes every earlier one a record.
			return append(settleProposals(state), { kind: "proposal", id: event.id, ui: event.ui, summary: event.summary, ...(event.offer ? { offer: event.offer } : {}) });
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
	const earlier = settleProposals(past).rows.filter((r) => !ids.has(`${r.kind}:${r.id}`));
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

/** Every unanswered question row marked withdrawn. The same state when there's none. */
function withdrawQuestions(state: ChatState): ChatState {
	const open = (r: ChatRow) => r.kind === "question" && r.answers === undefined && !r.withdrawn;
	if (!state.rows.some(open)) return state;
	return { rows: state.rows.map((r) => (open(r) ? { ...(r as Extract<ChatRow, { kind: "question" }>), withdrawn: true as const } : r)), hidden: state.hidden };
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
	const rows = [...state.rows, row];
	const over = rows.length - MAX_ROWS;
	return over > 0 ? { rows: rows.slice(over), hidden: state.hidden + over } : { rows, hidden: state.hidden };
}

function replace(state: ChatState, at: number, row: ChatRow): ChatState {
	const rows = state.rows.slice();
	rows[at] = row;
	return { rows, hidden: state.hidden };
}

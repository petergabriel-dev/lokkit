// M10b: the Conversations list's rows (ThreadList.md, M10b). Pure, so `npm test` covers it: no React and no I/O.
import type { ProjectStateView } from "../main/policy.ts";
import type { SessionView } from "./SessionPanel.tsx";
import type { ThreadRow } from "./ThreadList.tsx";

/** A saved thread that Resume can continue. One with no agent session id resumes from its log (M8b). */
export const isResumable = (t: ProjectStateView["threads"][number]): boolean => (t.cli === "claude" ? t.claudeSessionId : t.codexThreadId) !== undefined || t.logged === true;

/**
 * The project's conversations, live and past in one list, newest activity first: each conversation's own
 * activity (its saved thread's `lastActiveAt`, or when this window started it), so a worker's event never
 * reorders the list. Workers aren't listed: they're rows in their conversation. Each row carries `needs`, its
 * conversation's count from `needs` (by thread id). A session and its saved thread share an id, so each shows once.
 */
export function threadRows(sessions: readonly SessionView[], state: ProjectStateView, started: ReadonlyMap<string, string>, needs: Readonly<Record<string, number>> = {}): ThreadRow[] {
	const saved = new Map(state.threads.map((t) => [t.id, t]));
	// One pass each over plans and notes, so a long list costs no per-row search (M10a T13 NFR).
	const plans = new Map<string, number>();
	for (const p of state.plans) if (p.status !== "cleared") plans.set(p.thread, (plans.get(p.thread) ?? 0) + 1);
	const notes = new Map<string, number>();
	for (const n of state.notes) if (n.thread) notes.set(n.thread, (notes.get(n.thread) ?? 0) + 1);
	const counts = (id: string | null) => ({ planCount: id ? plans.get(id) ?? 0 : 0, noteCount: id ? notes.get(id) ?? 0 : 0, needs: id ? needs[id] ?? 0 : 0 });
	const { holder, waiting = [] } = state.checkout ?? {};
	const held = holder && "thread" in holder ? holder.thread : undefined;
	const checkout = (id: string | null) => (id === null ? {} : id === held ? { checkout: "holds" as const } : waiting.includes(id) ? { checkout: "waits" as const } : {});
	const live = sessions.filter((s) => s.mode === "home").map((s): ThreadRow => {
		const thread = s.id ? saved.get(s.id) : undefined;
		const model = s.model ?? thread?.model;
		return {
			id: s.key, cli: s.cli, mode: s.mode, title: thread?.title, live: s.status,
			lastActiveAt: thread?.lastActiveAt ?? started.get(s.key) ?? new Date(0).toISOString(),
			resumable: thread ? isResumable(thread) : false,
			...(model !== undefined ? { model } : {}), ...counts(s.id), ...checkout(s.id),
		};
	});
	const open = new Set(sessions.map((s) => s.id));
	const past = state.threads.filter((t) => t.mode === "home" && !open.has(t.id)).map((t): ThreadRow => ({
		id: t.id, cli: t.cli, mode: "home", title: t.title, lastActiveAt: t.lastActiveAt, resumable: isResumable(t),
		...(t.model !== undefined ? { model: t.model } : {}), ...counts(t.id),
	}));
	// Newest activity first; a tie keeps live before past, each in its own order.
	return [...live, ...past].map((row, i) => ({ row, i })).sort((a, b) => b.row.lastActiveAt.localeCompare(a.row.lastActiveAt) || a.i - b.i).map(({ row }) => row);
}

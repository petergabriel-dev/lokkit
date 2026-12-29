// Orders for several pieces of work (ADR-0049): which new pieces get their planner now, what that planner starts from,
// whether a piece can go on, and where each one stands, for the card.
// This module only chooses and reads, from the saved state and the running sessions, as line.ts does; orders.ts has the work done.
import { buildState, conversationName } from "../renderer/labels.ts";
import { MAX_OPEN_BUILDS, takesPlace, type GroupView, type OrderPhase, type OrderView, type PieceState, type PieceView, type WholeView } from "./policy.ts";
import { buildViews, isHeld, openPieces, pieceFinished, pieceOf, type FeatureGroup, type GroupPiece, type GroupRecord, type Hold, type OrderRecord, type PieceRecord, type PlanRecord, type ProjectState } from "./store.ts";

export interface GroupContext {
	/** Threads with a running agent. */
	live: { has(thread: string): boolean };
	/** Whether a thread has a conversation record. A planner Lokkit saved but never sent its message to has none. */
	recorded(thread: string): boolean;
	/** Pieces (pieceKey) whose planner is being started. */
	starting: { has(piece: string): boolean };
}

export const pieceKey = (group: string, number: number): string => `${group}:${number}`;

/** A planner works on it, or it has a plan. One whose planner's start was cut off isn't: that starts once more. */
function started({ group, piece, number, order }: GroupPiece, { live, recorded, starting }: GroupContext): boolean {
	const planner = order?.planner ?? piece.planner;
	return starting.has(pieceKey(group.id, number)) || (order?.plan ?? piece.plan) !== undefined || (planner !== undefined && (live.has(planner) || recorded(planner)));
}

/**
 * The pieces it needs that aren't in yet: merged into the feature, saved as a plan in an order for plans only, or left out
 * (ADR-0050). An order without a merge is finished as the Build starts, and its code is there only once the user merged it.
 */
const waitsFor = (state: ProjectState, group: GroupRecord, { after = [] }: PieceRecord): number[] => after.filter((n) => {
	const piece = group.pieces[n - 1]!;
	const isIn = () => !group.build || group.merge || state.builds.find((b) => b.id === state.orders?.find((o) => o.id === piece.order)?.buildId)?.mergeCommit !== undefined;
	return !piece.dropped && !(pieceFinished(state, group, piece) && isIn());
});

/**
 * The pieces whose planner starts now, oldest order first. A project has as many places as it may have open Builds: each
 * open Build takes one, and so does each started piece that has no Build yet, isn't finished and doesn't wait for the
 * user. A piece starts only while its conversation is open, and once the pieces it needs are in: until then it takes no place.
 */
export function nextPieces(state: ProjectState, context: GroupContext): GroupPiece[] {
	const going = openPieces(state).filter(({ group, piece }) => !isHeld(piece) && !pieceFinished(state, group, piece));
	const taken = state.builds.filter(takesPlace).length + going.filter((p) => p.order?.buildId === undefined && started(p, context)).length;
	return going.filter((p) => context.live.has(p.group.conversation) && !started(p, context) && waitsFor(state, p.group, p.piece).length === 0).slice(0, Math.max(0, MAX_OPEN_BUILDS - taken));
}

/** Every piece of an open feature ordered merged is in or left out, and nothing about the whole waits for the user: what is left is to take it into main (ADR-0050). */
export const isWhole = (state: ProjectState, group: GroupRecord): group is FeatureGroup =>
	group.feature !== undefined && group.state === "open" && group.merge && !isHeld(group) && group.pieces.some((p) => !p.dropped) && group.pieces.every((p) => p.dropped || pieceFinished(state, group, p));

/**
 * Whether Lokkit may go on with this order: every gate before a start, an update, the tests and a merge asks this. A single
 * order ends when something is wrong; a piece's stays open, but goes nowhere while the piece is held, or while its Build
 * needs the user, has a plan change or has the user's own change request.
 */
export function goesOn(state: ProjectState, order: OrderRecord): boolean {
	if (order.state !== "open" || order.group === undefined) return order.state === "open";
	const at = pieceOf(state, order);
	const build = state.builds.find((b) => b.id === order.buildId);
	return at !== undefined && !isHeld(at.piece)
		&& !(build && (build.needsUser || build.planChange || (build.pendingChange && build.pendingChange.by !== "conversation")));
}

/** The end of the record a piece's planner starts from: which piece it plans, and the others, with what each waits for in a large feature. Agent text, as data. */
export function pieceBlock({ pieces, feature }: Pick<GroupRecord, "pieces" | "feature">, number: number): string {
	const mine = pieces[number - 1]!;
	const others = pieces.flatMap((p, i) => i === number - 1 ? [] : [`${i + 1}. ${p.title}${p.after ? ` (after ${p.after.join(", ")})` : ""}: ${p.line}${p.dropped ? " (left out since)" : ""}`]);
	return [`${feature ? "The user approved this split." : "The user ordered these together."} You plan piece ${number} of ${pieces.length}: ${mine.title}. ${mine.line}`, "The other pieces, each with its own planner:", ...others].join("\n");
}

/** A planner's current draft: its newest plan, while that's a draft. */
export const currentDraft = (state: ProjectState, planner: string | undefined): PlanRecord | undefined => {
	const plan = state.plans.findLast((p) => p.thread === planner);
	return plan?.status === "draft" ? plan : undefined;
};

export interface GroupViewContext extends Omit<GroupContext, "live"> {
	/** The project's running sessions, with their status. */
	status: ReadonlyMap<string, string>;
	/** The orders as the window gets them, with their phase. */
	orders: readonly OrderView[];
	/** Why the project folder isn't ready for this group, if it isn't. */
	folder(group: string): string | undefined;
	/** What Lokkit or the conversation is doing with a large feature whose pieces are all in. */
	whole(group: FeatureGroup): WholeView["state"];
}

/** What a phase of the line, the check or the tests is on the card. The other phases leave the state to the piece's records. */
const ON_THE_LINE: Partial<Record<OrderPhase, PieceState>> = { tests: "tests", checks: "check", update: "update", conflict: "conflict", line: "next", next: "next", behind: "behind", waits: "behind" };

/** What the user is asked, or the reason, and since when. */
const holdView = ({ reason, at, question, options }: Hold): Pick<PieceView, "reason" | "at" | "question" | "options"> => ({ reason, at, ...(question !== undefined ? { question } : {}), ...(options ? { options } : {}) });

/** Every open order for several pieces, oldest first, with where each piece stands (GroupCard.md). */
export function groupViews(state: ProjectState, context: GroupViewContext): GroupView[] {
	const builds = buildViews(state);
	return (state.groups ?? []).filter((g) => g.state === "open").map((group) => {
		const conversation = state.threads.find((t) => t.id === group.conversation);
		const folder = context.folder(group.id);
		const { feature } = group;
		const whole: WholeView | undefined = feature && isHeld(group) ? { state: "needs", ...holdView(group.hold!) } : isWhole(state, group) ? { state: context.whole(group) } : undefined;
		return {
			id: group.id, conversation: conversation ? conversationName(conversation) : "a conversation", conversationId: group.conversation, said: group.said,
			build: group.build, merge: group.merge, branch: feature?.branch ?? group.baseBranch, ...(context.status.has(group.conversation) ? {} : { waits: true as const }), ...(folder !== undefined ? { folder } : {}),
			...(feature ? { feature: { title: feature.title, base: group.baseBranch } } : {}), ...(whole ? { whole } : {}),
			pieces: group.pieces.map((piece, i): PieceView => {
				const order = state.orders?.find((o) => o.id === piece.order);
				const view = context.orders.find((o) => o.id === piece.order);
				const build = builds.find((b) => b.id === order?.buildId);
				const named = state.plans.find((p) => p.id === (order?.plan ?? piece.plan));
				const planner = order?.planner ?? piece.planner ?? named?.thread;
				const plan = named?.id ?? currentDraft(state, planner)?.id;
				const after = waitsFor(state, group, piece);
				const now = build ? builtState(group, piece, build, context, view) : plannedState(state, group, piece, i + 1, planner, after, context, view);
				const hold = now === "needs" && isHeld(piece) ? piece.hold : undefined;
				return {
					number: i + 1, title: piece.title, state: now, ...(now === "after" ? { after } : {}), ...(planner !== undefined ? { planner } : {}), ...(plan !== undefined ? { plan } : {}),
					...(build ? { buildId: build.id, done: build.done, total: build.total } : {}),
					...(now === "conflict" ? { with: names(state, group, state.builds.find((b) => b.id === build!.id)!.pendingUpdate?.with ?? []), files: [...view!.files ?? []] } : now === "tests" ? { with: together(state, group, build!.id) } : {}),
					...(hold ? holdView(hold) : {}),
				};
			}),
		};
	});
}

/** A piece with a Build, which for a merged piece of a feature may be open again. In an order without a merge it keeps its Build's own state until the user merges it. */
function builtState(group: GroupRecord, piece: PieceRecord, build: ReturnType<typeof buildViews>[number], { status }: GroupViewContext, order: OrderView | undefined): PieceState {
	if (piece.dropped || build.status === "discarded") return "out";
	if (build.status === "merged") return "done";
	const own = buildState(build, status.has(build.thread));
	if (isHeld(piece) || own === "needs you" || own === "plan change") return "needs";
	const line = group.merge && order ? ON_THE_LINE[order.phase] : undefined;
	if (line === "conflict" && build.pendingChange) return "fixing";
	// Finished, and not in the line: its agent's turn is about to end, or it's looked at again in a moment.
	return line ?? (own === "" ? "building" : own === "paused" ? "paused" : group.merge ? "behind" : "ready");
}

/** A piece without a Build: its plan, else its planner, else what it waits for (`after`). A planner that isn't at work and saved no plan needs the user. */
function plannedState(state: ProjectState, group: GroupRecord, piece: PieceRecord, number: number, planner: string | undefined, after: readonly number[], { status, recorded, starting }: GroupViewContext, order: OrderView | undefined): PieceState {
	if (piece.dropped) return "out";
	if (pieceFinished(state, group, piece)) return "done";
	if (isHeld(piece)) return "needs";
	if (order?.phase === "place") return "place";
	if (order && (order.phase === "checks" || order.phase === "next" || order.phase === "waits")) return "plan-check";
	if (starting.has(pieceKey(group.id, number))) return "planning";
	const now = planner === undefined ? undefined : status.get(planner);
	if (now === undefined) return planner !== undefined && (recorded(planner) || order?.plan !== undefined) ? "paused" : after.length ? "after" : "place";
	return now === "starting" || now === "working" ? "planning" : "needs";
}

/** What these Builds are known by: a piece of this order by its title there, any other by its plan's. */
const names = (state: ProjectState, group: GroupRecord, builds: readonly string[]): string[] => builds.flatMap((id) => {
	const plan = state.builds.find((b) => b.id === id)?.plan;
	return group.pieces.find((p) => p.order !== undefined && state.orders?.find((o) => o.id === p.order)?.buildId === id)?.title ?? state.plans.find((p) => p.id === plan)?.title ?? [];
});

/** What was merged into the branch since this Build began, so its tests run on both. */
function together(state: ProjectState, group: GroupRecord, id: string): string[] {
	const { createdAt } = state.builds.find((b) => b.id === id)!;
	return names(state, group, state.builds.filter((b) => b.status === "merged" && b.baseBranch === (group.feature?.branch ?? group.baseBranch) && (b.mergedAt ?? "") > createdAt).map((b) => b.id));
}

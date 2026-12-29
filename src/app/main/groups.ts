// Orders for several pieces of work (ADR-0049): which new pieces get their planner now, and what that planner starts from.
// This module only chooses, from the saved state and the running sessions, as line.ts does; orders.ts has the work done.
import { MAX_OPEN_BUILDS } from "./policy.ts";
import { isHeld, openPieces, pieceFinished, type GroupPiece, type GroupRecord, type ProjectState } from "./store.ts";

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
 * The pieces whose planner starts now, oldest order first. A project has as many places as it may have open Builds: each
 * open Build takes one, and so does each started piece that has no Build yet, isn't finished and doesn't wait for the
 * user. A piece starts only while its conversation is open.
 */
export function nextPieces(state: ProjectState, context: GroupContext): GroupPiece[] {
	const going = openPieces(state).filter(({ group, piece }) => !isHeld(piece) && !pieceFinished(state, group, piece));
	const taken = state.builds.filter((b) => b.status === "active").length + going.filter((p) => p.order?.buildId === undefined && started(p, context)).length;
	return going.filter((p) => context.live.has(p.group.conversation) && !started(p, context)).slice(0, Math.max(0, MAX_OPEN_BUILDS - taken));
}

/** The end of the record a piece's planner starts from: which piece it plans, and the others. Agent text, as data. */
export function pieceBlock({ pieces }: Pick<GroupRecord, "pieces">, number: number): string {
	const mine = pieces[number - 1]!;
	const others = pieces.flatMap((p, i) => i === number - 1 ? [] : [`${i + 1}. ${p.title}: ${p.line}${p.dropped ? " (left out since)" : ""}`]);
	return [`The user ordered these together. You plan piece ${number} of ${pieces.length}: ${mine.title}. ${mine.line}`, "The other pieces, each with its own planner:", ...others].join("\n");
}

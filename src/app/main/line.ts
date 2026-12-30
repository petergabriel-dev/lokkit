// The line (ADR-0048): Builds that merge on an order given ahead merge one at a time in each project, so each one is
// brought up to date with what merged before it, then checked and tested. This module only chooses, from the saved state
// and the running sessions; orders.ts keeps who holds the line and asks for the work, and actions.ts does it.
import { goesOn, isWhole } from "./groups.ts";
import { buildViews, pieceOf, type BuildRecord, type FeatureGroup, type OrderRecord, type ProjectState } from "./store.ts";

/** One in the line, by the id of its order: a finished Build, or a whole large feature under its group's (ADR-0050). */
export type Place = { id: string; order: OrderRecord; build: BuildRecord; group?: undefined } | { id: string; group: FeatureGroup; order?: undefined; build?: undefined };

export interface LineContext {
	/** Threads with a running agent. */
	live: { has(thread: string): boolean };
	/** Orders Lokkit is at work on, and whole features by their group's id: an update, a start of the Build's agent, the tests or the merge. */
	busy: { has(order: string): boolean };
	/** Conflicts and corrections (fixKey) whose agent was started since Lokkit opened. */
	started: { has(key: string): boolean };
	/** The order that holds the line. It keeps its place until it ends, or until nothing can go on with it. */
	holder?: string;
	/** Whether the project folder isn't ready for it (ADR-0051): it stands last, so it never holds the line. Not asked about what is busy. */
	away?(place: Place): boolean;
}

/** An order to merge a Build that was given before the Build was finished: only these stand in the line. */
export const givenAhead = (order: OrderRecord): boolean => order.merge && order.buildId !== undefined && order.head === undefined;

/** The conflict or the correction a Build's agent has to fix now, by when it came (its commit is recorded before a correction is cleared, so not by the commits); none when nothing waits for the agent. */
export function fixKey(build: BuildRecord): string | undefined {
	if (build.pendingUpdate?.files.length) return `${build.id} update ${build.pendingUpdate.from} ${build.pendingUpdate.at}`;
	if (build.pendingChange?.by === "conversation") return `${build.id} correction ${build.pendingChange.at}`;
	return undefined;
}

/** The Build of an open order given ahead, once every task is committed. */
export function finishedBuild(state: ProjectState, order: OrderRecord): BuildRecord | undefined {
	const build = givenAhead(order) && order.state === "open" ? state.builds.find((b) => b.id === order.buildId && b.status === "active") : undefined;
	const view = build && buildViews({ ...state, builds: [build] })[0]!;
	return view && view.total > 0 && view.done >= view.total ? build : undefined;
}

const latest = (...times: readonly (string | undefined)[]): string => times.map((at) => at ?? "").sort().at(-1)!;

/**
 * The orders in the line, the one that holds it first. A finished Build stands in it while its conversation is open; one
 * with a conflict or a correction while its agent runs, or until that agent was started once. So a paused fix or a
 * closed conversation lets the next one go ahead. After the holder: what Lokkit is at work on, then a Build with an
 * update or a correction still open, then the one that finished first. A piece that can't go on has no place, and joins
 * again at the end (ADR-0049). A large feature stands in it as one Build does, from the moment its last piece is in (ADR-0050).
 * What waits for the project folder lets everything else go ahead, and has its place again once the folder is ready (ADR-0051).
 */
export function line(state: ProjectState, { live, busy, started, holder, away }: LineContext): Place[] {
	const places: { place: Place; rank: number; finished: string }[] = [];
	const rankOf = (place: Place, open: boolean) => !busy.has(place.id) && away?.(place) ? 4 : place.id === holder ? 0 : busy.has(place.id) ? 1 : open ? 2 : 3;
	for (const order of state.orders ?? []) {
		// Its order has just ended, but Lokkit isn't done with the merge: nothing else moves until then.
		const build = finishedBuild(state, order) ?? (order.id === holder && busy.has(order.id) ? state.builds.find((b) => b.id === order.buildId) : undefined);
		if (!build || (!busy.has(order.id) && !goesOn(state, order))) continue;
		const key = fixKey(build);
		const stands = busy.has(order.id) || (key === undefined ? live.has(order.conversation) : live.has(build.thread) || (live.has(order.conversation) && !started.has(key)));
		if (!stands) continue;
		const last = build.ticks.at(-1)?.at ?? "";
		const finished = order.group === undefined ? last : latest(last, build.followUps.findLast((f) => f.update === undefined)?.at, pieceOf(state, order)?.piece.hold?.answeredAt);
		const place = { id: order.id, order, build };
		places.push({ place, rank: rankOf(place, key !== undefined || build.pendingUpdate !== undefined), finished });
	}
	for (const group of state.groups ?? []) {
		const { id } = group;
		if (group.feature === undefined || !(busy.has(id) || (isWhole(state, group) && live.has(group.conversation)))) continue;
		const merged = state.builds.filter((b) => b.baseBranch === group.feature!.branch).map((b) => b.mergedAt);
		const place = { id, group: group as FeatureGroup };
		places.push({ place, rank: rankOf(place, false), finished: latest(...merged, group.hold?.answeredAt) });
	}
	return places.sort((a, b) => a.rank - b.rank || (a.finished < b.finished ? -1 : a.finished > b.finished ? 1 : 0)).map(({ place }) => place);
}

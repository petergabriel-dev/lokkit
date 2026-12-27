// Orders (ADR-0041): the user tells a conversation to build a plan, merge its Build, or both, and Lokkit records
// that as an order bound to that one user message (invariants 1, 4, 7 and 10). This module accepts, names and ends
// orders; actions.ts carries them out. No Electron: the store and the session reads are injected, as offers.ts has
// them. `take` runs with no await from its first check to the store write, so one message gives at most one order.
// What is in flight and what each turn took live in memory only.
import { conversationName } from "../renderer/labels.ts";
import type { OrderView } from "./policy.ts";
import type { OrderMessage } from "./sessions.ts";
import { conversationOf, lastRecorded, StoreError, type BuildRecord, type OrderRecord, type PlanRecord, type ProjectState, type Store } from "./store.ts";

/** The parts of Sessions an order needs: the message it comes from, whether a planner runs, and Lokkit's notice. */
export interface OrderSessions {
	orderMessage(id: string): OrderMessage | string;
	markOrder(id: string): void;
	live(id: string): boolean;
	postNotice(id: string, text: string): void;
}

export interface OrdersOptions {
	store: Pick<Store, "snapshot" | "takeOrder" | "endOrder" | "tracker">;
	sessions: OrderSessions;
	now?: () => Date;
	/** A notification: an order merged its Build, or an order stopped. Lokkit's words only, never the reason. */
	notify?(project: string, title: string, kind: "orderMerged" | "orderStopped"): void;
}

export type OrderWhat = "build" | "merge" | "build_and_merge";
export const ORDER_WHATS: readonly OrderWhat[] = ["build", "merge", "build_and_merge"];
export type OrderAnswer = { ok: true; order: OrderRecord; text: string } | { ok: false; error: string };

export const AMBIGUOUS = "More than one plan or Build could be meant. Ask the user to name it with @ in their next message.";
// ponytail: refused until the order line holds Cancel order (Task 15 of the Orders plan accepts these).
export const AHEAD = "Lokkit can't take an order given ahead yet.";
export const NOT_OWN = "That isn't this conversation's own plan, planner or Build, so Lokkit takes no order for it.";
export const UNDECIDED = "The conversation ended its turn without deciding";
export const CANCELED_NOTICE = "Order canceled.";

/** A reason ends with a full stop, so it reads as a sentence before Lokkit's own. */
const sentence = (reason: string) => /[.!?…]$/.test(reason) ? reason : `${reason}.`;

/** The chat notice when an order is taken: what it allows, in Lokkit's words, quoting the user's message. */
export function takenNotice(order: Pick<OrderRecord, "build" | "merge" | "plan" | "head" | "said">, title: string): string {
	const from = `From your message: “${order.said}”`;
	if (order.plan === undefined) return order.merge ? `Order: build this plan when it's saved, then merge it. ${from}` : `Order: build this plan when it's saved. ${from}`;
	if (order.build && order.merge) return `Order: build “${title}” and merge it when it's done. ${from}`;
	if (order.build) return `Order: build “${title}”. ${from}`;
	return order.head !== undefined ? `Order: merge “${title}”. ${from}` : `Order: merge “${title}” when it's done. ${from}`;
}

export const startedNotice = (title: string) => `Build of “${title}” started on your order.`;
export const mergedNotice = (title: string, sha: string, said: string) => `Merged “${title}” as ${sha.slice(0, 7)} on your order: “${said}”`;

/** The chat notice when an order stops, saying what was and wasn't done. */
export function stoppedNotice(order: Pick<OrderRecord, "build" | "merge" | "buildId">, reason: string, title: string): string {
	const why = `Order stopped: ${sentence(reason)}`;
	if (!order.merge) return `${why} Nothing was built.`;
	return order.build && order.buildId !== undefined ? `${why} “${title}” was built, and nothing was merged.` : `${why} Nothing was merged.`;
}

/** One piece of work an order could be for: a plan, a running planner with no draft, or a Build. */
interface Candidate {
	plan?: PlanRecord;
	planner?: string;
	build?: BuildRecord;
}

const titleOf = (state: ProjectState, planId: string | undefined) => state.plans.find((p) => p.id === planId)?.title ?? "this plan";

export class Orders {
	readonly #o: OrdersOptions;
	/** Orders being approved or merged (actions.ts marks them): never undecided. */
	readonly #flying = new Set<string>();
	/** Orders whose approve or merge Lokkit took on (it answered "starting" or "merging"): D7 leaves them be. */
	readonly #acted = new Set<string>();
	/** Each conversation's orders taken in its current turn, for D7 when that turn ends. */
	readonly #taken = new Map<string, Set<string>>();
	/** Orders seen open, so one the store stops (a Discard, a change request) gets its notice once. */
	/** When each conversation last got a message from the user: get_work lists the orders that ended since. */
	readonly #messaged = new Map<string, string>();
	// ponytail: only orders seen since Lokkit started; one taken before a restart and stopped by the store after it
	// gets no notice. Seed this from each project's state on first read if that matters.
	readonly #open = new Set<string>();

	constructor(options: OrdersOptions) {
		this.#o = options;
	}

	/**
	 * take_order: records the order the user's current message gives, for one of this conversation's own plans,
	 * planners or Builds. Synchronous from the first check to the store write. Only the immediate forms for now:
	 * building a saved draft, and merging a finished Build at the commit it's at.
	 */
	take(sessionId: string, input: { what: OrderWhat; plan?: string; planner?: string }): OrderAnswer {
		const { store, sessions } = this.#o;
		const message = sessions.orderMessage(sessionId);
		if (typeof message === "string") return { ok: false, error: message };
		if (!ORDER_WHATS.includes(input.what)) return { ok: false, error: 'what must be "build", "merge" or "build_and_merge".' };
		if ((input.plan === undefined) === (input.planner === undefined)) return { ok: false, error: "Name exactly one of plan and planner." };
		const build = input.what !== "merge";
		const merge = input.what !== "build";
		let state: ProjectState;
		try {
			state = store.snapshot(message.project);
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		const target = this.#target(state, sessionId, input.plan, input.planner, build);
		if ("error" in target) return { ok: false, error: target.error };
		const candidates = this.#candidates(state, sessionId, build);
		const named = this.#named(state, message, target, candidates.length);
		if (named) return { ok: false, error: named };
		if (target.planner !== undefined || (build && merge)) return { ok: false, error: AHEAD };
		let head: string | undefined;
		if (merge) {
			let ready = false;
			try {
				ready = store.tracker(message.project, target.build!.id).ready;
			} catch (error) {
				return { ok: false, error: describe(error) };
			}
			if (!ready) return { ok: false, error: AHEAD };
			head = lastRecorded(target.build!);
		}
		const plan = target.plan!;
		let order: OrderRecord;
		try {
			order = store.takeOrder(message.project, {
				conversation: sessionId, build, merge, plan: plan.id, said: message.said,
				...(target.build ? { buildId: target.build.id } : {}), ...(head !== undefined ? { head } : {}),
			});
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		sessions.markOrder(sessionId);
		this.#open.add(order.id);
		const taken = this.#taken.get(sessionId) ?? new Set();
		taken.add(order.id);
		this.#taken.set(sessionId, taken);
		sessions.postNotice(sessionId, takenNotice(order, plan.title));
		const text = merge
			? `Lokkit recorded the order to merge “${plan.title}” at ${head!}. Call merge_build with plan ${plan.id} and checked ${head!}.`
			: `Lokkit recorded the order to build “${plan.title}”. Call approve_build with plan ${plan.id}.`;
		return { ok: true, order, text };
	}

	/**
	 * stop_order: the conversation ends its own open order for a plan or planner: canceled when the user took it
	 * back, else stopped with its one-line reason.
	 */
	end(project: string, sessionId: string, input: { plan?: string; planner?: string; why: "user" | "problem"; reason: string }): OrderAnswer {
		if ((input.plan === undefined) === (input.planner === undefined)) return { ok: false, error: "Name exactly one of plan and planner." };
		if (input.why !== "user" && input.why !== "problem") return { ok: false, error: 'why must be "user" or "problem".' };
		let state: ProjectState;
		try {
			state = this.#o.store.snapshot(project);
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		const savedBy = (planId: string | undefined) => state.plans.find((p) => p.id === planId)?.thread;
		const order = (state.orders ?? []).find((o) => o.conversation === sessionId && o.state === "open"
			&& (input.plan !== undefined ? o.plan === input.plan || (o.plan === undefined && o.planner === savedBy(input.plan)) : o.planner === input.planner || savedBy(o.plan) === input.planner));
		if (!order) return { ok: false, error: "This conversation has no open order for that plan or planner." };
		const ended = input.why === "user" ? this.#end(project, order, "canceled") : this.#end(project, order, "stopped", input.reason);
		if (!ended.ok) return ended;
		return { ok: true, order: ended.order, text: input.why === "user" ? "The order is canceled. Tell the user." : "The order is stopped. Tell the user why." };
	}

	/** The window's Cancel order, for an order of the window's own project. No tool reaches it. */
	cancel(project: string, id: string): { ok: true } | { ok: false; error: string } {
		let order: OrderRecord | undefined;
		try {
			order = this.#o.store.snapshot(project).orders?.find((o) => o.id === id);
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		if (!order) return { ok: false, error: "That order is no longer kept." };
		const ended = this.#end(project, order, "canceled");
		return ended.ok ? { ok: true } : ended;
	}

	/**
	 * Ends an open order from an ordered path or a refusal the user must settle, with its notice. A stopped order
	 * needs its reason. An order that already ended is refused, and nothing is posted.
	 */
	stop(project: string, id: string, reason: string): OrderAnswer {
		let order: OrderRecord | undefined;
		try {
			order = this.#o.store.snapshot(project).orders?.find((o) => o.id === id);
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		return order ? this.#end(project, order, "stopped", reason) : { ok: false, error: "That order is no longer kept." };
	}

	/** The user sent the conversation a message (api.ts hears every user row). */
	messaged(sessionId: string): void {
		this.#messaged.set(sessionId, (this.#o.now?.() ?? new Date()).toISOString());
	}

	/**
	 * get_work's orders: the conversation's open ones, and those that ended since the user's last message, oldest
	 * first. ponytail: before a first message since Lokkit started, only the open ones.
	 */
	list(project: string, sessionId: string): OrderRecord[] {
		const since = this.#messaged.get(sessionId);
		return (this.#o.store.snapshot(project).orders ?? []).filter((o) => o.conversation === sessionId
			&& (o.state === "open" || (since !== undefined && o.endedAt !== undefined && o.endedAt >= since)));
	}

	/** actions.ts marks an order while it approves or merges; false when it already is (a second call at once). */
	fly(id: string): boolean {
		if (this.#flying.has(id)) return false;
		this.#flying.add(id);
		return true;
	}

	/** The approve or merge passed its checks and goes on behind the answer, so the order was decided. */
	acted(id: string): void {
		this.#acted.add(id);
	}

	landed(id: string): void {
		this.#flying.delete(id);
	}

	flying(id: string): boolean {
		return this.#flying.has(id);
	}

	/**
	 * D7: a conversation's turn ended. An open order it took in that turn, whose approve or merge was never taken on
	 * and isn't in flight, stops: an order must not hang. A refused call leaves it undecided.
	 */
	idle(project: string, sessionId: string, mode: string): void {
		if (mode !== "home") return;
		const taken = this.#taken.get(sessionId);
		this.#taken.delete(sessionId);
		if (!taken?.size) return;
		let orders: OrderRecord[];
		try {
			orders = this.#o.store.snapshot(project).orders ?? [];
		} catch (error) {
			console.error(`lokkit: couldn't read the orders: ${describe(error)}`);
			return;
		}
		for (const order of orders) {
			if (taken.has(order.id) && order.state === "open" && !this.#flying.has(order.id) && !this.#acted.has(order.id)) this.#end(project, order, "stopped", UNDECIDED);
		}
		for (const id of taken) this.#acted.delete(id);
	}

	/** The user pressed Cancel on a merge's wait for the checkout: an open order to merge that Build is canceled. */
	waitCanceled(project: string, buildId: string): void {
		let orders: OrderRecord[];
		try {
			orders = this.#o.store.snapshot(project).orders ?? [];
		} catch {
			return;
		}
		for (const order of orders) if (order.state === "open" && order.merge && order.buildId === buildId) this.#end(project, order, "canceled");
	}

	/**
	 * The store changed: an order it stopped (a Discard, a change request, a moved head…) gets its notice once, and
	 * an order whose merge was in flight when its Build was merged gets the "merged on your order" notification.
	 */
	changed(project: string): void {
		let state: ProjectState;
		try {
			state = this.#o.store.snapshot(project);
		} catch {
			return;
		}
		for (const order of state.orders ?? []) {
			if (order.state === "open") this.#open.add(order.id);
			else if (!this.#open.delete(order.id)) continue;
			else if (order.state === "stopped") this.#announce(project, order);
			// Done while its merge_build was in flight: the ordered merge, not the user's own Merge.
			else if (order.state === "done" && order.merge && this.#flying.has(order.id)) this.#o.notify?.(project, titleOf(state, order.plan), "orderMerged");
		}
	}

	/**
	 * The orders a window shows, with their phase: open ones ("checks" while the conversation is on it: in the turn
	 * that took it, or with its merge in flight), and stopped ones until the user acts on that plan or Build. Ended
	 * otherwise, an order isn't sent. `next`, `waits` and the plan form of `checks` come with orders given ahead.
	 */
	views(state: ProjectState): OrderView[] {
		const taken = new Set([...this.#taken.values()].flatMap((ids) => [...ids]));
		const views: OrderView[] = [];
		for (const order of state.orders ?? []) {
			if (order.state !== "open" && (order.state !== "stopped" || acted(state, order))) continue;
			const thread = state.threads.find((t) => t.id === order.conversation);
			const checking = order.merge && order.buildId !== undefined && (taken.has(order.id) || this.#flying.has(order.id));
			views.push({
				id: order.id, phase: order.state === "stopped" ? "stopped" : checking ? "checks" : "open", build: order.build, merge: order.merge,
				...(order.planner !== undefined ? { planner: order.planner } : {}), ...(order.plan !== undefined ? { plan: order.plan } : {}),
				...(order.buildId !== undefined ? { buildId: order.buildId } : {}),
				conversation: thread ? conversationName(thread) : "a conversation", conversationId: order.conversation, said: order.said,
				...(order.reason !== undefined ? { reason: order.reason } : {}),
				...(order.state === "stopped" && order.build && order.buildId !== undefined ? { built: true as const } : {}),
			});
		}
		return views;
	}

	#end(project: string, order: OrderRecord, to: "canceled" | "stopped", reason?: string): OrderAnswer {
		// Before the write, whose change callback would otherwise post this notice too.
		const seen = this.#open.delete(order.id);
		let ended: OrderRecord;
		try {
			ended = this.#o.store.endOrder(project, order.id, to, reason);
		} catch (error) {
			if (seen) this.#open.add(order.id);
			return { ok: false, error: describe(error) };
		}
		this.#announce(project, ended);
		return { ok: true, order: ended, text: "" };
	}

	#announce(project: string, order: OrderRecord): void {
		let title = "this plan";
		try {
			title = titleOf(this.#o.store.snapshot(project), order.plan);
		} catch {
			// The notice still says what happened.
		}
		const text = order.state === "canceled" ? CANCELED_NOTICE : stoppedNotice(order, order.reason ?? UNDECIDED, title);
		this.#o.sessions.postNotice(order.conversation, text);
		if (order.state === "stopped") this.#o.notify?.(project, title, "orderStopped");
	}

	/** What the order names, if it's this conversation's own and can be ordered at all; else why not. */
	#target(state: ProjectState, conversation: string, planId: string | undefined, planner: string | undefined, build: boolean): Candidate | { error: string } {
		if (planner !== undefined) {
			const thread = state.threads.find((t) => t.id === planner && t.mode === "plan");
			if (!thread || thread.startedBy !== conversation) return { error: NOT_OWN };
			if (!build) return { error: "A planner has no Build to merge. Name the plan of the Build." };
			// A planner with a saved draft: the order is for that draft.
			const draft = state.plans.find((p) => p.thread === planner && p.status === "draft");
			if (draft) return { plan: draft };
			if (!this.#o.sessions.live(planner)) return { error: "That planner isn't running and has no saved plan, so there's nothing to build." };
			return { planner };
		}
		const plan = state.plans.find((p) => p.id === planId);
		if (!plan || conversationOf(state, plan.id) !== conversation) return { error: NOT_OWN };
		if (!build) {
			const found = state.builds.find((b) => b.plan === plan.id && b.status === "active");
			return found ? { plan, build: found } : { error: `“${plan.title}” has no Build to merge.` };
		}
		if (plan.status !== "draft") return { error: `“${plan.title}” isn't a saved draft, so there's nothing to build.` };
		return { plan };
	}

	/** §3.3: for building, the conversation's drafts and its running planners with no draft; for merging, its active Builds. */
	#candidates(state: ProjectState, conversation: string, build: boolean): Candidate[] {
		if (!build) {
			return state.builds.filter((b) => b.status === "active" && conversationOf(state, b.plan) === conversation)
				.map((b) => ({ build: b, ...(state.plans.find((p) => p.id === b.plan) ? { plan: state.plans.find((p) => p.id === b.plan)! } : {}) }));
		}
		const drafts = state.plans.filter((p) => p.status === "draft" && conversationOf(state, p.id) === conversation).map((plan) => ({ plan }));
		const planners = state.threads.filter((t) => t.mode === "plan" && t.startedBy === conversation && this.#o.sessions.live(t.id)
			&& !state.plans.some((p) => p.thread === t.id && p.status === "draft")).map((t) => ({ planner: t.id }));
		return [...drafts, ...planners];
	}

	/**
	 * Whether the message names the target, when it must: its @ objects must include the target whenever it has any,
	 * and with several candidates the target must be named by an @ object, the plan's full title, or the planner this
	 * message started. Undefined when it does; the refusal when it doesn't.
	 */
	#named(state: ProjectState, message: OrderMessage, target: Candidate, candidates: number): string | undefined {
		// The ids that stand for the target: its plan, its Build, its planner.
		const ids = new Set([target.plan?.id, target.plan?.thread, target.planner, target.build?.id].filter((id): id is string => id !== undefined));
		const byObject = message.named.some((ref) => ids.has(ref.id));
		if (message.named.length && !byObject) return AMBIGUOUS;
		if (candidates <= 1 || byObject) return undefined;
		const title = target.plan?.title.trim().toLowerCase();
		if (title && message.text.toLowerCase().includes(title)) return undefined;
		if (message.handedTo !== undefined && ids.has(message.handedTo)) return undefined;
		return AMBIGUOUS;
	}
}

/** D8: whether the user ordered this Build merged: then it isn't "ready" for them, since the conversation checks it first. */
export function mergeOrdered(state: ProjectState, buildId: string): boolean {
	return (state.orders ?? []).some((o) => o.state === "open" && o.merge && o.buildId === buildId);
}

/**
 * Whether the user acted on a stopped order's plan or Build after it stopped, so its line hides: a Build of that
 * plan was made, its Build was merged or discarded, a change request or follow-up was recorded, or a newer order
 * names the same work. Worked out from records, so the order keeps no field for it.
 */
function acted(state: ProjectState, order: OrderRecord): boolean {
	const ended = order.endedAt ?? "";
	const build = state.builds.find((b) => b.id === order.buildId);
	if (state.builds.some((b) => b.plan === order.plan && b.createdAt > ended)) return true;
	if (build && (build.status === "discarded" || (build.mergedAt ?? "") > ended || (build.pendingChange?.at ?? "") > ended || build.followUps.some((f) => f.at > ended))) return true;
	return (state.orders ?? []).some((o) => o.id !== order.id && o.at > ended
		&& ((order.plan !== undefined && o.plan === order.plan) || (order.buildId !== undefined && o.buildId === order.buildId) || (order.planner !== undefined && o.planner === order.planner)));
}

function describe(error: unknown): string {
	if (error instanceof StoreError) return error.message;
	return error instanceof Error ? error.message : String(error);
}

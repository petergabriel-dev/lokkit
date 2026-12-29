// Orders (ADR-0042): the user tells a conversation to build a plan, merge its Build, or both, and Lokkit records
// that as an order bound to that one user message (invariants 1, 4, 7 and 10). This module accepts, names and ends
// orders; actions.ts carries them out. No Electron: the store and the session reads are injected, as offers.ts has
// them. `take` runs with no await from its first check to the store write, so one message gives at most one order.
// What is in flight and what each turn took live in memory only.
// Orders to merge a Build given ahead stand in a line (line.ts, ADR-0048): one Build in each project at a time is brought
// up to date, checked, tested and merged. This module keeps who holds it and has the work done (`advance`, actions.ts).
// It also tells each conversation, once, that its work finished or got stuck (ADR-0047): after the orders, which say it
// themselves for what they are due for.
import { conversationName } from "../renderer/labels.ts";
import { nextPieces, pieceKey } from "./groups.ts";
import { finishedBuild, fixKey, givenAhead, line, type Place } from "./line.ts";
import { CHAT_LIMITS, ORDER_BUILD_NOTICE, ORDER_BUILD_READY, ORDER_BUILD_READY_TESTED, ORDER_PLAN_NOTICE, ORDER_PLAN_READY, seen, type OrderPhase, type OrderView } from "./policy.ts";
import type { OrderMessage, WorkKey } from "./sessions.ts";
import { buildViews, conversationOf, IN_GROUP, lastRecorded, openPieces, pieceOf, StoreError, titlesOf, workEvents, workInGroup, type BuildRecord, type GroupInput, type GroupRecord, type OrderRecord, type PlanRecord, type ProjectState, type Store, type WorkEvent } from "./store.ts";

/**
 * The parts of Sessions an order needs: the message it comes from, whether a planner runs, Lokkit's notice, the
 * project's live sessions and their status, and the wake.
 */
export interface OrderSessions {
	orderMessage(id: string): OrderMessage | string;
	/** `several`: it ordered several pieces, whose planners Lokkit starts, so it takes no start_plan either. */
	markOrder(id: string, several?: boolean): void;
	live(id: string): boolean;
	postNotice(id: string, text: string): void;
	liveSessions(project: string): { thread: string; status: string }[];
	orderWake(id: string, message: string, notice: string, key: string): boolean;
	workWake(id: string, keys: readonly string[], record: () => { changed: readonly WorkKey[]; notice: string } | undefined): boolean;
}

export interface OrdersOptions {
	store: Pick<Store, "snapshot" | "takeOrder" | "endOrder" | "takeGroup" | "leaveOutPiece" | "cancelGroup" | "holdPiece" | "hasConversation" | "tracker" | "markTold" | "recordStop" | "clearStop">;
	sessions: OrderSessions;
	now?: () => Date;
	/** A notification: an order merged its Build, or an order stopped. Lokkit's words only, never the reason. */
	notify?(project: string, title: string, kind: "orderMerged" | "orderStopped" | "orderWaits"): void;
	/** An order's phase changed with nothing saved: the project's windows are sent the state again. */
	push?(project: string): void;
	/**
	 * The next step for the order that holds the line (ADR-0048): `update` brings its finished Build up to date, `fix` gives
	 * the Build's agent the conflict or the correction that waits. Without it (tests), a finished Build counts as up to date.
	 */
	advance?(project: string, order: OrderRecord, step: LineStep, signal: AbortSignal): Promise<Advanced>;
	/** Starts the planner of a piece that has a free place (ADR-0049): actions.ts. Answers why it couldn't, if it couldn't. */
	startPiece?(project: string, group: string, piece: number): Promise<string | undefined>;
}

export type LineStep = "update" | "fix";
/**
 * `head`: the Build is up to date at that commit, so its conversation can check it. `again`: look at the line again.
 * `closed`: the conversation closed before the Build's agent could start. `wait`: Lokkit quits, or couldn't even save why
 * it stops, so nothing is tried again until something else changes.
 */
export type Advanced = { head: string } | "again" | "closed" | "wait";

export type OrderWhat = "build" | "merge" | "build_and_merge";
export const ORDER_WHATS: readonly OrderWhat[] = ["build", "merge", "build_and_merge"];
/** order_several (ADR-0049): what the user's message asked for, for every piece. */
export type SeveralWhat = "plan" | "plan_and_build" | "plan_build_and_merge";
export const SEVERAL_WHATS: readonly SeveralWhat[] = ["plan", "plan_and_build", "plan_build_and_merge"];
export interface SeveralInput {
	what: SeveralWhat;
	/** A piece with neither planner nor plan is new. */
	pieces: readonly { title: string; line: string; planner?: string; plan?: string }[];
}
export type EndInput = { plan?: string; planner?: string; group?: string; piece?: number; why: "user" | "problem"; reason: string };
export type OrderAnswer = { ok: true; order: OrderRecord; text: string } | { ok: false; error: string };

export const AMBIGUOUS = "More than one plan or Build could be meant. Ask the user to name it with @ in their next message.";
export const NOT_OWN = "That isn't this conversation's own plan, planner or Build, so Lokkit takes no order for it.";
export const UNDECIDED = "The conversation ended its turn without deciding";
export const CANCELED_NOTICE = "Order canceled.";
export const GROUP_CANCELED_NOTICE = "Order canceled. Nothing more is merged. Builds that are running keep going.";
const ONE_PIECE = "That order is one piece of a larger one. Cancel the whole order instead.";
const ASK_INSTEAD = "That is part of an order for several pieces, which goes on for the others. Call ask_about_piece with what is wrong and what the user can choose.";
export const NOT_ITS_TURN = "Builds ordered ahead merge one at a time, and it isn't this one's turn yet. Lokkit asks you to check it when it is. End your turn.";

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

/** The same for an order for several pieces (Chat.md, "Several features"). */
export const groupNotice = ({ build, merge, pieces, said }: Pick<GroupRecord, "build" | "merge" | "pieces" | "said">): string =>
	`Order: ${merge ? "plan, build and merge" : build ? "plan and build" : "plan"} ${pieces.length} features. From your message: “${said}”`;
/** `others`: another piece is still at work. */
export const leftOutNotice = (title: string, others: boolean) => `“${title}” is left out of the order.${others ? " The others go on." : ""}`;

/** `reason` as the card shows it, in Lokkit's words or the agent's. */
export const holdNotice = (title: string, reason: string) => `“${title}” can't go on: ${sentence(reason)}`;

export const startedNotice = (title: string) => `Build of “${title}” started on your order.`;
export const mergedNotice = (title: string, sha: string, said: string) => `Merged “${title}” as ${sha.slice(0, 7)} on your order: “${said}”`;

/** In the Build's chat, as its agent gets a conflict or a correction (ADR-0048): `other` is the plan on the other side, or the branch. */
export const conflictNotice = (conversation: string, other: string) => `${conversation} asked this Build to fix a conflict with “${other}”.`;
/** In the conversation, when the branch moved after it checked the Build. */
export const movedNotice = (branch: string, title: string) => `${branch} moved, so Lokkit is bringing “${title}” up to date again.`;
export const correctionNotice = (conversation: string) => `${conversation} asked this Build to correct how it fixed a conflict.`;

/** The chat notice when an order stops, saying what was and wasn't done. */
export function stoppedNotice(order: Pick<OrderRecord, "build" | "merge" | "buildId">, reason: string, title: string): string {
	const why = `Order stopped: ${sentence(reason)}`;
	if (!order.merge) return `${why} Nothing was built.`;
	return order.build && order.buildId !== undefined ? `${why} “${title}” was built, and nothing was merged.` : `${why} Nothing was merged.`;
}

/**
 * What the chat shows as Lokkit tells a conversation of its work (Chat.md, "Finished and stuck work"): each piece named
 * once, then one last sentence. Titles that would pass the notice's limit become "and N more".
 */
export function workNotice(events: readonly Pick<WorkEvent, "kind" | "title">[]): string {
	const titles = (finished: boolean) => events.filter((e) => finished === (e.kind === "draft" || e.kind === "ready"))
		.map((e) => `“${seen(e.title).replace(/\s+/g, " ").trim() || "Untitled plan"}”`);
	const groups = [[titles(true), "finished", "finished"], [titles(false), "needs you", "need you"]] as const;
	for (let most = events.length; ; most--) {
		const said = groups.filter(([names]) => names.length).map(([names, one, many]) =>
			`${LIST.format(names.length > most ? [...names.slice(0, most), `${names.length - most} more`] : names)} ${names.length === 1 ? one : many}.`);
		const text = [...said, "Lokkit told this conversation."].join(" ");
		if (most <= 1 || Buffer.byteLength(text, "utf8") <= CHAT_LIMITS.field) return text;
	}
}
/** “A”, “B” and “C”. */
const LIST = new Intl.ListFormat("en-GB");

/** What an open order is due for: a plan to check (keyed by its id) or a finished Build (keyed by its head). */
interface Due {
	kind: "plan" | "build";
	key: string;
}

/** The due key of the order that would say this itself; only a saved plan and a finished Build have one. */
const orderKey = (event: WorkEvent): string | undefined => event.kind === "draft" ? `plan:${event.plan}` : event.kind === "ready" ? `head:${event.key}` : undefined;

/** A planner's current draft: its newest plan, while that's a draft. */
const currentDraft = (state: ProjectState, planner: string | undefined): PlanRecord | undefined => {
	const plan = state.plans.findLast((p) => p.thread === planner);
	return plan?.status === "draft" ? plan : undefined;
};

/** One piece of work an order could be for: a plan, a running planner with no draft, or a Build. */
interface Candidate {
	plan?: PlanRecord;
	planner?: string;
	build?: BuildRecord;
}

const idOf = ({ build, plan, planner }: Candidate): string | undefined => build?.id ?? plan?.id ?? planner;
const workOf = ({ build, plan, planner }: Candidate): Pick<OrderRecord, "planner" | "plan" | "buildId"> =>
	({ ...(plan ? { plan: plan.id } : planner !== undefined ? { planner } : {}), ...(build ? { buildId: build.id } : {}) });

type Ended = { ok: true } | { ok: false; error: string };

/** The conversation's own open order for a plan or planner. */
const ownOrder = (state: ProjectState, conversation: string, { plan, planner }: { plan?: string; planner?: string }): OrderRecord | undefined => {
	const savedBy = (planId: string | undefined) => state.plans.find((p) => p.id === planId)?.thread;
	return (state.orders ?? []).find((o) => o.conversation === conversation && o.state === "open"
		&& (plan !== undefined ? o.plan === plan || (o.plan === undefined && o.planner === savedBy(plan)) : o.planner === planner || savedBy(o.plan) === planner));
};

const titleOf = (state: ProjectState, planId: string | undefined) => state.plans.find((p) => p.id === planId)?.title ?? "this plan";

export class Orders {
	readonly #o: OrdersOptions;
	/** Orders being approved or merged (actions.ts marks them): never undecided. */
	readonly #flying = new Set<string>();
	/** Orders whose approve or merge Lokkit took on (it answered "starting" or "merging"): D7 leaves them be. */
	readonly #acted = new Set<string>();
	/** Orders whose Build Lokkit runs the test command on, before the merge: at which commit, and what ends it. */
	readonly #tests = new Map<string, { buildId: string; head: string; stop: AbortController }>();
	/** Each conversation's orders taken in its current turn, for D7 when that turn ends. */
	readonly #taken = new Map<string, Set<string>>();
	/** Orders seen open, so one the store stops (a Discard, a change request) gets its notice once. */
	/** When each conversation last got a message from the user: get_work lists the orders that ended since. */
	readonly #messaged = new Map<string, string>();
	// ponytail: only orders seen since Lokkit started; one taken before a restart and stopped by the store after it
	// gets no notice. Seed this from each project's state on first read if that matters.
	readonly #open = new Set<string>();
	/** Each running conversation's wakes: the plan ids and heads it was woken for, so it's woken once for each. Dropped at its exit. */
	readonly #woken = new Map<string, Set<string>>();
	/** Each conversation's orders it was woken for, until that turn ends: their phase is "checks", and D7 applies. */
	readonly #checking = new Map<string, Set<string>>();
	/** The order that holds each project's line, until it ends or nothing can go on with it. */
	readonly #holders = new Map<string, string>();
	/** Orders the line is at work on, with what ends it. `shown`: an update that has begun, not only the question whether one is needed. */
	readonly #moving = new Map<string, { step: LineStep; stop: AbortController; shown: boolean }>();
	/** The line's word that the holder's Build is up to date at `head`. `fresh`: it was asked just now, so the conversation may be woken on it. */
	readonly #current = new Map<string, { head: string; fresh: boolean }>();
	/** Conflicts and corrections whose agent was started since Lokkit opened (fixKey). */
	readonly #started = new Set<string>();
	/** Orders whose "waiting for you" notification was sent, while they wait: once each time one starts waiting. */
	readonly #waiting = new Set<string>();
	/** Pieces (pieceKey) whose planner is being started. */
	readonly #starting = new Set<string>();
	/** Projects seen, so a session's exit (which names no project) looks in each. */
	readonly #projects = new Set<string>();
	/** Projects whose untold work is looked at on the next pass of the event loop, so what changes at once is told at once. */
	readonly #telling = new Set<string>();

	constructor(options: OrdersOptions) {
		this.#o = options;
	}

	/**
	 * take_order: records the order the user's current message gives, for one of this conversation's own plans,
	 * planners or Builds. Synchronous from the first check to the store write. Immediate: building a saved draft, and
	 * merging a finished Build at the commit it's at. Given ahead: building (and merging) what a running planner will
	 * save, building and merging a saved draft, and merging a Build when it's done. build_and_merge only before a Build.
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
		if (workInGroup(state, workOf(target))) return { ok: false, error: IN_GROUP };
		const candidates = this.#candidates(state, sessionId, build);
		const named = this.#named(state, message, target, candidates.length);
		if (named) return { ok: false, error: named };
		let head: string | undefined;
		if (target.build) {
			// Merging alone: at the commit it's at when it's finished; else when it's done (ahead).
			try {
				if (store.tracker(message.project, target.build.id).ready) head = lastRecorded(target.build);
			} catch (error) {
				return { ok: false, error: describe(error) };
			}
		}
		const plan = target.plan;
		let order: OrderRecord;
		try {
			order = store.takeOrder(message.project, {
				conversation: sessionId, build, merge, said: message.said,
				...(plan ? { plan: plan.id } : { planner: target.planner! }),
				...(target.build ? { buildId: target.build.id } : {}), ...(head !== undefined ? { head } : {}),
			});
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		this.#projects.add(message.project);
		sessions.markOrder(sessionId);
		this.#open.add(order.id);
		const taken = this.#taken.get(sessionId) ?? new Set();
		taken.add(order.id);
		this.#taken.set(sessionId, taken);
		// The user already spoke of it: no summary of the same thing, should the order end without it.
		const due = this.#due(state, order, this.#statuses(message.project));
		if (due) this.#covered(message.project, sessionId, due.key);
		sessions.postNotice(sessionId, takenNotice(order, plan?.title ?? "this plan"));
		const later = "Tell the user what you'll do and when: Lokkit messages you when it's time.";
		const text = !plan
			? `Lokkit recorded the order to build the plan when it's saved${merge ? ", then merge it when it's done" : ""}. ${later}`
			: build
				? `Lokkit recorded the order to build “${plan.title}”${merge ? " and merge it when it's done" : ""}. Call approve_build with plan ${plan.id}.`
				: head !== undefined
					? `Lokkit recorded the order to merge “${plan.title}” at ${head}. Call merge_build with plan ${plan.id} and checked ${head}.`
					: `Lokkit recorded the order to merge “${plan.title}” when it's done. ${later}`;
		return { ok: true, order, text };
	}

	/**
	 * order_several (ADR-0049): records the one order the user's current message gives for several pieces of work, new or
	 * this conversation's own. actions.ts read the project's branch first, in message `turn`: the message is checked again
	 * here, and from then on nothing waits until the store write, as in `take`.
	 */
	several(sessionId: string, input: SeveralInput, turn: number, baseBranch: string): { ok: true; group: GroupRecord; text: string } | { ok: false; error: string } {
		const { store, sessions } = this.#o;
		const message = sessions.orderMessage(sessionId);
		if (typeof message === "string") return { ok: false, error: message };
		if (message.userTurns !== turn) return { ok: false, error: "The user sent another message meanwhile, so Lokkit recorded nothing. Read it first." };
		if (!SEVERAL_WHATS.includes(input.what)) return { ok: false, error: `what must be "plan", "plan_and_build" or "plan_build_and_merge".` };
		const build = input.what !== "plan";
		const merge = input.what === "plan_build_and_merge";
		let group: GroupRecord;
		let state: ProjectState;
		try {
			state = store.snapshot(message.project);
			const found = this.#pieces(state, sessionId, message, input);
			if ("error" in found) return { ok: false, error: found.error };
			group = store.takeGroup(message.project, { conversation: sessionId, said: message.said, build, merge, baseBranch, pieces: found.pieces });
			state = store.snapshot(message.project);
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		this.#projects.add(message.project);
		sessions.markOrder(sessionId, true);
		// The user already spoke of them: no summary of the same thing, should the order end without it.
		const status = this.#statuses(message.project);
		for (const order of state.orders ?? []) {
			if (order.group !== group.id) continue;
			this.#open.add(order.id);
			const due = this.#due(state, order, status);
			if (due) this.#covered(message.project, sessionId, due.key);
		}
		sessions.postNotice(sessionId, groupNotice(group));
		const next = merge ? "plans them, builds them and merges them one at a time" : build ? "plans them and builds each one when its plan is saved" : "gives each one its own planner";
		return { ok: true, group, text: `Lokkit recorded the order for ${group.pieces.length} pieces. Lokkit ${next}, and messages you when a piece needs you. The user sees every piece above the message box. Say in a line what you ordered, then end your turn.` };
	}

	/** What each piece of a list names, as the store takes it, or why the list can't be ordered. */
	#pieces(state: ProjectState, conversation: string, message: OrderMessage, { what, pieces }: SeveralInput): { pieces: GroupInput["pieces"] } | { error: string } {
		const listed: Candidate[] = [];
		const found: GroupInput["pieces"][number][] = [];
		for (const { title, line, planner, plan } of pieces) {
			if (planner === undefined && plan === undefined) {
				found.push({ title, line });
				continue;
			}
			if (planner !== undefined && plan !== undefined) return { error: "Name at most one of plan and planner for a piece." };
			if (what === "plan") return { error: "An order for plans only is for new pieces, so leave out planner and plan." };
			const newest = planner === undefined ? plan : state.plans.findLast((p) => p.thread === planner)?.id;
			const built = state.builds.some((b) => b.plan === newest && b.status === "active");
			const target = built ? this.#target(state, conversation, newest, undefined, false) : this.#target(state, conversation, plan, planner, true);
			if ("error" in target) return target;
			if (built && planner !== undefined) return { error: `That planner's plan already has a Build. Name the plan, ${newest}, instead.` };
			if (built && what === "plan_and_build") return { error: `“${target.plan!.title}” already has a Build, so there's nothing left to plan or build.` };
			if (workInGroup(state, workOf(target))) return { error: IN_GROUP };
			if (listed.some((other) => idOf(other) === idOf(target))) return { error: "Two pieces name the same work. Name each once." };
			listed.push(target);
			found.push({ title, line, ...workOf(target) });
		}
		// All of the conversation's open work of a kind, or each piece of it named in the message, as for one order.
		const others = (build: boolean) => this.#candidates(state, conversation, build).filter((c) => !workInGroup(state, workOf(c)) && !listed.some((l) => idOf(l) === idOf(c))).length;
		for (const target of listed) {
			const named = this.#named(state, message, target, others(target.build === undefined) + 1);
			if (named) return { error: `This list leaves out other open work, or work the user didn't name. ${named}` };
		}
		return { pieces: found };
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
		const order = ownOrder(state, sessionId, input);
		if (!order) return { ok: false, error: "This conversation has no open order for that plan or planner." };
		const ended = input.why === "user" ? this.#end(project, order, "canceled") : this.#end(project, order, "stopped", input.reason);
		if (!ended.ok) return ended;
		return { ok: true, order: ended.order, text: input.why === "user" ? "The order is canceled. Tell the user." : "The order is stopped. Tell the user why." };
	}

	/**
	 * stop_order for an order for several pieces: undefined when it names none. The user can take back all of it, by its id,
	 * or one piece, by its number or by its plan or planner. A problem ends nothing there: it's a question for the user.
	 */
	endSeveral(project: string, sessionId: string, input: EndInput): { ok: true; text: string } | { ok: false; error: string } | undefined {
		let state: ProjectState;
		try {
			state = this.#o.store.snapshot(project);
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		let group: GroupRecord | undefined;
		let number = input.piece;
		if (input.group !== undefined) {
			group = state.groups?.find((g) => g.id === input.group && g.conversation === sessionId && g.state === "open");
			if (!group) return { ok: false, error: "This conversation has no open order with that id." };
		} else {
			const order = ownOrder(state, sessionId, input);
			const planner = input.planner ?? state.plans.find((p) => p.id === input.plan)?.thread;
			// A piece of an order for plans only has no order of its own.
			const piece = order ? pieceOf(state, order) : openPieces(state).find((p) => p.group.conversation === sessionId && !p.group.build && p.piece.planner !== undefined && p.piece.planner === planner);
			if (!piece) return undefined;
			({ group, number } = piece);
		}
		if (input.why === "problem") return { ok: false, error: ASK_INSTEAD };
		const ended = number === undefined ? this.#cancelGroup(project, state, group) : this.#leaveOut(project, group, number);
		return ended.ok ? { ok: true, text: number === undefined ? "The whole order is canceled. Tell the user." : "That piece is left out of the order. Tell the user." } : ended;
	}

	/** The window's Cancel order, for an order of the window's own project, or for all of one for several pieces. No tool reaches it. */
	cancel(project: string, id: string): Ended {
		let order: OrderRecord | undefined;
		try {
			const state = this.#o.store.snapshot(project);
			const group = state.groups?.find((g) => g.id === id);
			if (group) return this.#cancelGroup(project, state, group);
			order = state.orders?.find((o) => o.id === id);
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		if (!order) return { ok: false, error: "That order is no longer kept." };
		if (order.group !== undefined) return { ok: false, error: ONE_PIECE };
		const ended = this.#end(project, order, "canceled");
		return ended.ok ? { ok: true } : ended;
	}

	/** Every open order of the group, in one write. The store's change ends what runs for them: an update, or the tests. */
	#cancelGroup(project: string, state: ProjectState, group: GroupRecord): Ended {
		const ids = (state.orders ?? []).filter((o) => o.group === group.id && o.state === "open").map((o) => o.id);
		return this.#endsPieces(ids, () => {
			this.#o.store.cancelGroup(project, group.id);
			return [group.conversation, GROUP_CANCELED_NOTICE];
		});
	}

	#leaveOut(project: string, group: GroupRecord, number: number): Ended {
		const piece = group.pieces[number - 1];
		return this.#endsPieces(piece?.order !== undefined ? [piece.order] : [], () => {
			const now = this.#o.store.leaveOutPiece(project, group.id, number);
			return [group.conversation, leftOutNotice(piece!.title, now.state === "open")];
		});
	}

	/** One write that ends these orders, then its one notice: the write's own change must not post another. */
	#endsPieces(ids: readonly string[], write: () => [conversation: string, notice: string]): Ended {
		const seen = ids.filter((id) => this.#open.delete(id));
		try {
			this.#o.sessions.postNotice(...write());
			return { ok: true };
		} catch (error) {
			for (const id of seen) this.#open.add(id);
			return { ok: false, error: describe(error) };
		}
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
		this.#tests.delete(id);
		// Its merge is over, or it goes back to the line: only now does the line move on.
		for (const [project, holder] of [...this.#holders]) if (holder === id) this.look(project);
	}

	// ── The line (ADR-0048) ──

	/** Why merge_build can't merge on this order now: another holds the line, or Lokkit is bringing this Build up to date. */
	turn(project: string, id: string): string | undefined {
		const holder = this.#holders.get(project);
		return this.#moving.has(id) || (holder !== undefined && holder !== id) ? NOT_ITS_TURN : undefined;
	}

	/** An update has begun: from here on its phase is "update". */
	updating(project: string, id: string): void {
		const moving = this.#moving.get(id);
		if (!moving) return;
		moving.shown = true;
		this.#o.push?.(project);
	}

	/** The user resumed the Build, and its first message was the conflict or the correction: the line doesn't send it again. */
	fixing(project: string, buildId: string): void {
		const build = this.#o.store.snapshot(project).builds.find((b) => b.id === buildId);
		const key = build && fixKey(build);
		if (key) this.#started.add(key);
	}

	/**
	 * The branch moved after the conversation checked the Build: nothing stops, and the order goes back to the line, which
	 * brings the Build up to date and asks again. The turn that checked it decided, so its end doesn't stop the order.
	 */
	back(project: string, order: OrderRecord): void {
		const state = this.#o.store.snapshot(project);
		const build = state.builds.find((b) => b.id === order.buildId);
		if (!build || !state.orders?.some((o) => o.id === order.id && o.state === "open")) return;
		this.again(order, build);
		this.#o.sessions.postNotice(order.conversation, movedNotice(build.baseBranch, titleOf(state, build.plan)));
	}

	/** The conversation decided: its turn's end stops nothing, and it's asked again about this Build, even at the same commit. */
	again(order: OrderRecord, build: BuildRecord): void {
		this.#current.delete(order.id);
		this.#acted.delete(order.id);
		this.#taken.get(order.conversation)?.delete(order.id);
		this.#checking.get(order.conversation)?.delete(order.id);
		this.#woken.get(order.conversation)?.delete(`head:${lastRecorded(build)}`);
	}

	#line(project: string, state: ProjectState, status: ReadonlyMap<string, string>): Place[] {
		const holder = this.#holders.get(project);
		return line(state, { live: status, busy: { has: (id) => this.#moving.has(id) || this.#flying.has(id) }, started: this.#started, ...(holder !== undefined ? { holder } : {}) });
	}

	/**
	 * Moves the line on by one step, if there is one: only the holder's Build is worked on. Its own turn ends first, so its
	 * last answer isn't cut off. A Build whose conversation was asked at this commit needs nothing; one that wasn't is
	 * asked about again before the wake, since the branch may have moved while the conversation was busy.
	 */
	#move(project: string, state: ProjectState, status: ReadonlyMap<string, string>): void {
		const place = this.#line(project, state, status)[0];
		if (!place) {
			this.#holders.delete(project);
			return;
		}
		const { order, build } = place;
		const before = this.#holders.get(project);
		if (before !== undefined && before !== order.id) this.#current.delete(before);
		this.#holders.set(project, order.id);
		if (this.#moving.has(order.id) || this.#flying.has(order.id)) return;
		const key = fixKey(build);
		if (key !== undefined) {
			if (this.#started.has(key) || !status.has(order.conversation)) return;
			this.#started.add(key);
			this.#advance(project, order, "fix", key);
			return;
		}
		const head = lastRecorded(build);
		const known = this.#current.get(order.id);
		if (known?.head === head && (known.fresh || status.get(order.conversation) !== "idle" || this.#woken.get(order.conversation)?.has(`head:${head}`))) return;
		if ((status.get(build.thread) ?? "idle") !== "idle") return;
		if (this.#o.advance) this.#advance(project, order, "update");
		else this.#current.set(order.id, { head, fresh: true });
	}

	#advance(project: string, order: OrderRecord, step: LineStep, key?: string): void {
		const stop = new AbortController();
		this.#moving.set(order.id, { step, stop, shown: step === "fix" });
		if (step === "fix") this.#o.push?.(project);
		const done = (result: Advanced) => {
			const shown = this.#moving.get(order.id)?.shown;
			this.#moving.delete(order.id);
			if (result === "wait") return;
			if (result === "closed" && key !== undefined) this.#started.delete(key);
			if (typeof result === "object") this.#current.set(order.id, { head: result.head, fresh: true });
			this.look(project);
			if (shown) this.#o.push?.(project);
		};
		const failed = (error: unknown): Advanced => this.stop(project, order.id, describe(error).slice(0, 200) || UNDECIDED).ok ? "again" : "wait";
		// Never throws or rejects: actions.ts answers, and what it couldn't foresee stops the order.
		(this.#o.advance?.(project, order, step, stop.signal) ?? Promise.resolve<Advanced>("again")).catch(failed).then(done).catch((error: unknown) => console.error(`lokkit: the line couldn't move on: ${describe(error)}`));
	}

	/**
	 * Lokkit runs the project's tests on the order's Build at `head`: its phase is "tests" until `tested` or `landed`.
	 * The signal aborts once the order ends in any way, or the Build is no longer at that commit (`changed`).
	 */
	testing(project: string, id: string, buildId: string, head: string): AbortSignal {
		const stop = new AbortController();
		this.#tests.set(id, { buildId, head, stop });
		this.#o.push?.(project);
		return stop.signal;
	}

	/** The tests passed: the merge goes on. */
	tested(project: string, id: string): void {
		if (this.#tests.delete(id)) this.#o.push?.(project);
	}

	flying(id: string): boolean {
		return this.#flying.has(id);
	}

	/**
	 * A session's turn ended (Sessions' idle: also a resumed agent that is ready). For a conversation, D7: an open
	 * order it took in that turn or was woken for, that is due (its plan or Build is ready), whose approve or merge
	 * was never taken on and isn't in flight, stops: an order must not hang. A refused call leaves it undecided. Then, for any session
	 * (a planner's turn ending makes its plan ready), Lokkit looks for what's due.
	 */
	idle(project: string, sessionId: string, mode: string): void {
		this.#projects.add(project);
		if (mode === "home") this.#turnEnded(project, sessionId);
		this.look(project);
	}

	#turnEnded(project: string, sessionId: string): void {
		const taken = this.#taken.get(sessionId) ?? new Set<string>();
		const woken = this.#checking.get(sessionId) ?? new Set<string>();
		// Before any stop, whose store change looks again.
		this.#taken.delete(sessionId);
		this.#checking.delete(sessionId);
		if (!taken.size && !woken.size) return;
		let state: ProjectState;
		try {
			state = this.#o.store.snapshot(project);
		} catch (error) {
			console.error(`lokkit: couldn't read the orders: ${describe(error)}`);
			return;
		}
		const status = this.#statuses(project);
		for (const order of state.orders ?? []) {
			if (order.state !== "open" || this.#flying.has(order.id) || this.#acted.has(order.id)) continue;
			// D7 covers what's ready: an order given ahead, taken in this turn, waits for its plan or Build, and its Build
			// for the line: only a turn that was asked to check it can leave it undecided.
			if ((woken.has(order.id) || (taken.has(order.id) && !givenAhead(order))) && this.#due(state, order, status)) this.#end(project, order, "stopped", UNDECIDED);
		}
		for (const id of [...taken, ...woken]) this.#acted.delete(id);
	}

	/** A session ended: its wakes are forgotten, so opening the conversation again wakes it once more (D6). */
	exited(sessionId: string): void {
		this.#woken.delete(sessionId);
		this.#checking.delete(sessionId);
		this.#taken.delete(sessionId);
		for (const project of this.#projects) this.look(project);
	}

	/**
	 * What's due, and the wake: a due order whose conversation is live, idle and has nothing queued gets Lokkit's
	 * fixed message, once per plan id and per head for that running conversation; one whose conversation isn't live
	 * waits for the user (D10) and says so once. Called on a turn's end, a resume, an exit and any store change of
	 * the project: never on a timer. What else a conversation wasn't told of its work comes after, in one pass.
	 */
	look(project: string): void {
		this.#projects.add(project);
		let state: ProjectState;
		try {
			state = this.#o.store.snapshot(project);
		} catch {
			return;
		}
		const status = this.#statuses(project);
		this.#move(project, state, status);
		this.#startPieces(project, state, status);
		const woke = new Set<string>();
		for (const order of state.orders ?? []) {
			if (order.state !== "open") {
				this.#waiting.delete(order.id);
				continue;
			}
			const due = this.#due(state, order, status);
			const conversation = order.conversation;
			const waits = !status.has(conversation) && (due !== undefined || this.#cut(state, order, status));
			if (!waits) this.#waiting.delete(order.id);
			if (!waits && (!due || woke.has(conversation))) continue;
			if (waits) {
				if (!this.#waiting.has(order.id)) {
					this.#waiting.add(order.id);
					this.#o.notify?.(project, titleOf(state, order.plan ?? currentDraft(state, order.planner)?.id), "orderWaits");
				}
				continue;
			}
			const keys = this.#woken.get(conversation) ?? new Set<string>();
			if (!due || keys.has(due.key) || (givenAhead(order) && !this.#current.get(order.id)?.fresh)) continue;
			// Marked before the wake, so a store change it causes doesn't wake it twice.
			keys.add(due.key);
			this.#woken.set(conversation, keys);
			const sent = due.kind === "plan"
				? this.#o.sessions.orderWake(conversation, ORDER_PLAN_READY, ORDER_PLAN_NOTICE, due.key)
				// Lokkit runs the tests itself for an order given ahead, in a project with a test command.
				: this.#o.sessions.orderWake(conversation, state.testCommand !== undefined && order.head === undefined ? ORDER_BUILD_READY_TESTED : ORDER_BUILD_READY, ORDER_BUILD_NOTICE, due.key);
			if (!sent) {
				keys.delete(due.key);
				continue;
			}
			woke.add(conversation);
			this.#checking.set(conversation, (this.#checking.get(conversation) ?? new Set()).add(order.id));
			this.#covered(project, conversation, due.key);
		}
		for (const known of this.#current.values()) known.fresh = false;
		if (this.#telling.has(project) || !workEvents(state).some((e) => !e.told)) return;
		this.#telling.add(project);
		setImmediate(() => {
			this.#telling.delete(project);
			try {
				this.#tellWork(project);
			} catch (error) {
				console.error(`lokkit: couldn't tell a conversation of its work: ${describe(error)}`);
			}
		});
	}

	// ── Orders for several pieces (ADR-0049) ──

	/** Starts the planner of each piece that has a free place, once: it's marked before anything waits. */
	#startPieces(project: string, state: ProjectState, status: ReadonlyMap<string, string>): void {
		const start = this.#o.startPiece;
		if (!start || !state.groups?.some((g) => g.state === "open")) return;
		const recorded = (thread: string) => this.#o.store.hasConversation(project, thread);
		for (const { group, number } of nextPieces(state, { live: status, recorded, starting: this.#starting })) {
			const key = pieceKey(group.id, number);
			this.#starting.add(key);
			void start(project, group.id, number).catch(describe).then((failed) => {
				// With its conversation closed meanwhile it isn't held: it starts once that is open again. One that couldn't even be
				// held, because nothing can be saved, stays marked, so it isn't tried again and again.
				if (failed === undefined || !this.#o.sessions.live(group.conversation) || this.#hold(project, group.id, number, failed)) this.#starting.delete(key);
				this.look(project);
			}).catch((error: unknown) => console.error(`lokkit: couldn't start a planner: ${describe(error)}`));
		}
	}

	/** Lokkit stops one piece with its reason: it waits for the user, and the others go on. Nothing when it's no longer in the order. */
	#hold(project: string, group: string, number: number, reason: string): boolean {
		const why = reason.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200).toWellFormed().trim() || "Lokkit couldn't do that";
		try {
			const now = this.#o.store.holdPiece(project, group, number, { reason: why });
			this.#o.sessions.postNotice(now.conversation, holdNotice(now.pieces[number - 1]!.title, why));
			return true;
		} catch {
			return false;
		}
	}

	// ── What finished or got stuck, told once (ADR-0047) ──

	/** One message for each conversation with work it wasn't told of; one that is closed, busy or has something queued hears at its next look. */
	#tellWork(project: string): void {
		const events = this.#untold(project);
		for (const owner of new Set(events.map((e) => e.owner))) {
			this.#o.sessions.workWake(owner, events.filter((e) => e.owner === owner).map((e) => `work:${e.plan}:${e.key}`), () => {
				// Read again: what an earlier message changed isn't told as it was.
				const now = this.#untold(project).filter((e) => e.owner === owner);
				if (!this.#o.store.markTold(project, owner, now)) return undefined;
				return { changed: now.map(({ plan, key }) => ({ plan, key })), notice: workNotice(now) };
			});
		}
	}

	/** What each conversation wasn't told: a planner's draft only once its turn has ended, and nothing an order says itself. */
	#untold(project: string): WorkEvent[] {
		const state = this.#o.store.snapshot(project);
		const status = this.#statuses(project);
		return workEvents(state).filter((e) => {
			if (e.told) return false;
			if (e.kind === "draft") {
				const planner = state.plans.find((p) => p.id === e.plan)!.thread;
				if (currentDraft(state, planner)?.id !== e.plan || (status.get(planner) ?? "idle") !== "idle") return false;
			}
			const key = orderKey(e);
			if (key === undefined) return true;
			// Its order woke the conversation for it, though that couldn't be saved.
			if (this.#woken.get(e.owner)?.has(key)) return false;
			// A finished Build in the line is said by its order, once it's its turn.
			return !(state.orders ?? []).some((o) => o.state === "open" && o.conversation === e.owner && (e.kind === "ready" && givenAhead(o) ? o.buildId === e.build : this.#flying.has(o.id)
				? (e.kind === "ready" ? o.merge && o.buildId === e.build : o.build && o.plan === e.plan)
				: this.#due(state, o, status)?.key === key));
		});
	}

	/** An order said this, so no summary does. The order goes on whether or not that could be saved. */
	#covered(project: string, conversation: string, key: string): void {
		try {
			const said = workEvents(this.#o.store.snapshot(project)).filter((e) => e.owner === conversation && !e.told && orderKey(e) === key);
			if (said.length) this.#o.store.markTold(project, conversation, said);
		} catch (error) {
			console.error(`lokkit: couldn't record what an order said: ${describe(error)}`);
		}
	}

	/** A Build's process ended by itself, not by a close or a quit. If the Build now reads paused, its conversation is told. */
	buildStopped(project: string, buildId: string): void {
		try {
			const build = this.#o.store.snapshot(project).builds.find((b) => b.id === buildId);
			if (build && !this.#o.sessions.live(build.thread) && this.#o.store.recordStop(project, buildId)) this.look(project);
		} catch (error) {
			console.error(`lokkit: couldn't record a stopped Build: ${describe(error)}`);
		}
	}

	/** A Build runs again, so a stop its conversation wasn't told of is over. */
	buildStarted(project: string, buildId: string): void {
		try {
			this.#o.store.clearStop(project, buildId);
		} catch (error) {
			console.error(`lokkit: couldn't clear a Build's stop: ${describe(error)}`);
		}
	}

	/** The project's live sessions, by thread, with their status. */
	#statuses(project: string): Map<string, string> {
		return new Map(this.#o.sessions.liveSessions(project).map((s) => [s.thread, s.status]));
	}

	/**
	 * What an open order is due for, if anything. Plan ready: it may build, no Build has it yet, and its plan is a
	 * draft: named, at once; else its planner's current draft once the planner's turn has ended (not live, or idle,
	 * so no question waits). Build ready: it may merge and its Build is finished; given ahead, with its conversation open,
	 * once the line says it's up to date. Nothing in flight is due, and a paused Build that isn't finished keeps its order open.
	 */
	#due(state: ProjectState, order: OrderRecord, status: ReadonlyMap<string, string>): Due | undefined {
		if (order.state !== "open" || this.#flying.has(order.id) || this.#moving.has(order.id)) return undefined;
		if (order.buildId === undefined) {
			if (!order.build) return undefined;
			const plan = order.plan !== undefined ? state.plans.find((p) => p.id === order.plan) : currentDraft(state, order.planner);
			if (plan?.status !== "draft") return undefined;
			const planner = order.plan === undefined ? status.get(order.planner!) : undefined;
			return planner === undefined || planner === "idle" ? { kind: "plan", key: `plan:${plan.id}` } : undefined;
		}
		if (!order.merge) return undefined;
		const build = state.builds.find((b) => b.id === order.buildId);
		if (!build || !buildViews({ ...state, builds: [build] })[0]!.ready) return undefined;
		const head = lastRecorded(build);
		if (givenAhead(order) && status.has(order.conversation) && this.#current.get(order.id)?.head !== head) return undefined;
		return { kind: "build", key: `head:${head}` };
	}

	/** A Build in the line that isn't ready and that nobody works on: with its conversation closed, only opening that goes on with it. */
	#cut(state: ProjectState, order: OrderRecord, status: ReadonlyMap<string, string>): boolean {
		const build = finishedBuild(state, order);
		return build !== undefined && !this.#moving.has(order.id) && !this.#flying.has(order.id) && !status.has(build.thread);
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
		this.#announceChanges(project, state);
		for (const order of state.orders ?? []) {
			const run = this.#tests.get(order.id);
			if (order.state !== "open") this.#moving.get(order.id)?.stop.abort();
			if (run && (order.state !== "open" || lastRecorded(state.builds.find((b) => b.id === run.buildId)!) !== run.head)) run.stop.abort();
		}
		this.look(project);
	}

	#announceChanges(project: string, state: ProjectState): void {
		for (const order of state.orders ?? []) {
			if (order.state === "open") this.#open.add(order.id);
			else if (!this.#open.delete(order.id)) continue;
			else if (order.state === "stopped") this.#announce(project, order);
			// A Discard: its piece is out, and the others go on.
			else if (order.state === "canceled" && order.group !== undefined) {
				const group = state.groups?.find((g) => g.id === order.group);
				const piece = group?.pieces.find((p) => p.order === order.id);
				if (group && piece?.dropped) this.#o.sessions.postNotice(order.conversation, leftOutNotice(piece.title, group.state === "open"));
			}
			// Done while its merge_build was in flight and its tests over: the ordered merge, not the user's own Merge.
			else if (order.state === "done" && order.merge && this.#flying.has(order.id) && !this.#tests.has(order.id)) this.#o.notify?.(project, titleOf(state, order.plan), "orderMerged");
		}
	}

	/**
	 * The orders a window shows, with their phase (OrderLine.md): stopped ones until the user acts on that plan or
	 * Build; open ones "checks" while the conversation is on it (in the turn that took it while it's due, unless it was given ahead, in the turn
	 * Lokkit woke it for it, or with its approve or merge in flight), "tests" while Lokkit runs the test command, "waits" when it's due and the conversation
	 * isn't live (D10), "next" when it's due and the live conversation hasn't been woken for it yet (D11), else
	 * "open". A finished Build ordered ahead has its place in the line instead while its conversation is open (#place).
	 * Ended otherwise, an order isn't sent.
	 */
	views(project: string, state: ProjectState): OrderView[] {
		const taken = new Set([...this.#taken.values()].flatMap((ids) => [...ids]));
		const woken = new Set([...this.#checking.values()].flatMap((ids) => [...ids]));
		const status = this.#statuses(project);
		const places = this.#line(project, state, status);
		const views: OrderView[] = [];
		for (const order of state.orders ?? []) {
			if (order.state !== "open" && (order.state !== "stopped" || acted(state, order))) continue;
			const thread = state.threads.find((t) => t.id === order.conversation);
			const due = this.#due(state, order, status) !== undefined;
			const place: Partial<OrderView> = order.state === "open" ? this.#place(state, order, places, status) : {};
			const phase: OrderPhase = order.state === "stopped" ? "stopped"
				: this.#tests.has(order.id) ? "tests"
				: this.#flying.has(order.id) || (due && (woken.has(order.id) || (taken.has(order.id) && !givenAhead(order)))) ? "checks"
				: place.phase ? place.phase
				: !due ? "open"
				: status.has(order.conversation) ? "next" : "waits";
			views.push({
				id: order.id, phase, build: order.build, merge: order.merge,
				...(order.planner !== undefined ? { planner: order.planner } : {}), ...(order.plan !== undefined ? { plan: order.plan } : {}),
				...(order.buildId !== undefined ? { buildId: order.buildId } : {}),
				conversation: thread ? conversationName(thread) : "a conversation", conversationId: order.conversation, said: order.said,
				...(order.reason !== undefined ? { reason: order.reason } : {}),
				...(order.state === "stopped" && order.build && order.buildId !== undefined ? { built: true as const } : {}),
				...(phase === place.phase ? place : {}),
			});
		}
		return views;
	}

	/** Where a finished Build ordered ahead is in the line, for its window; nothing for any other order, or once it's due. */
	#place(state: ProjectState, order: OrderRecord, places: readonly Place[], status: ReadonlyMap<string, string>): Partial<OrderView> {
		const build = finishedBuild(state, order);
		if (!build || this.#flying.has(order.id)) return {};
		if (!status.has(order.conversation)) return { phase: "waits" };
		const at = places.findIndex((p) => p.order.id === order.id);
		const branch = build.baseBranch;
		// A paused fix lets the others go ahead: the Build's own words say it's paused.
		if (at < 0) return { phase: "open" };
		if (at > 0) return { phase: at === 1 ? "line" : "behind", branch, after: titleOf(state, places[at - 1]!.build.plan) };
		if (fixKey(build) !== undefined) {
			const update = build.pendingUpdate;
			return { phase: "conflict", branch, ...(update ? { files: [...update.files], with: titlesOf(state, update.with) } : {}) };
		}
		// Asking whether it's up to date takes a moment, and so may the end of the Build's own turn: it's next.
		return this.#moving.get(order.id)?.shown ? { phase: "update", branch } : { phase: "next" };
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

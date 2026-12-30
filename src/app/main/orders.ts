// Orders (ADR-0042): the user tells a conversation to build a plan, merge its Build, or both, and Lokkit records
// that as an order bound to that one user message (invariants 1, 4, 7 and 10). This module accepts, names and ends
// orders; actions.ts carries them out. No Electron: the store and the session reads are injected, as offers.ts has
// them. `take` runs with no await from its first check to the store write, so one message gives at most one order.
// What is in flight and what each turn took live in memory only.
// Orders to merge a Build given ahead stand in a line (line.ts, ADR-0048): one Build in each project at a time is brought
// up to date, checked, tested and merged. This module keeps who holds it and has the work done (`advance`, actions.ts).
// It also tells each conversation, once, that its work finished or got stuck (ADR-0047): after the orders, which say it
// themselves for what they are due for.
import { conversationName, featureTitle } from "../renderer/labels.ts";
import type { FolderTrouble, MadeFeature } from "./builds.ts";
import { currentDraft, goesOn, groupViews, isWhole, nextPieces, pieceKey } from "./groups.ts";
import { finishedBuild, fixKey, givenAhead, line, type Place } from "./line.ts";
import { CHAT_LIMITS, FEATURE_NOTICE, FEATURE_READY, FEATURE_READY_TESTED, FEATURE_STUCK, GROUP_ID, ORDER_BUILD_NOTICE, ORDER_BUILD_READY, ORDER_BUILD_READY_TESTED, ORDER_PLAN_NOTICE, ORDER_PLAN_READY, buildCap, PIECE_PLAN_READY, PIECE_READY, PIECE_READY_TESTED, PIECE_STUCK, PIECE_STUCK_NOTICE, seen, type GroupView, type OrderPhase, type OrderView, type WholeView } from "./policy.ts";
import type { OrderMessage, SplitProposal, WorkKey } from "./sessions.ts";
import { buildViews, conversationOf, homeBranch, IN_GROUP, intoBranch, isHeld, lastRecorded, openPieces, pieceOf, StoreError, titlesOf, workEvents, workInGroup, type BuildRecord, type FeatureGroup, type GroupInput, type GroupRecord, type HoldInput, type OrderRecord, type PlanRecord, type ProjectState, type Store, type WorkEvent } from "./store.ts";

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
	/** Shows a large feature's split for the user's click. False when it can't be shown as it is. */
	postSplit(id: string, split: SplitProposal): boolean;
	liveSessions(project: string): { thread: string; status: string }[];
	orderWake(id: string, message: string, notice: string, key: string): boolean;
	workWake(id: string, keys: readonly string[], record: () => { changed: readonly WorkKey[]; notice: string } | undefined): boolean;
}

export interface OrdersOptions {
	store: Pick<Store, "snapshot" | "takeOrder" | "endOrder" | "takeGroup" | "leaveOutPiece" | "cancelGroup" | "holdPiece" | "answerPiece" | "clearHold" | "holdFeature" | "answerFeature" | "clearFeatureHold" | "goOnFeature" | "hasConversation" | "tracker" | "markTold" | "recordStop" | "clearStop">;
	sessions: OrderSessions;
	now?: () => Date;
	/** A notification: an order merged its Build, or stopped, or a piece of one waits for the user. Lokkit's words only, never the reason. */
	notify?(project: string, title: string, kind: "orderMerged" | "orderStopped" | "orderWaits" | "orderFolder" | "needsUser"): void;
	/** An order's phase changed with nothing saved: the project's windows are sent the state again. */
	push?(project: string): void;
	/**
	 * The next step for the order that holds the line (ADR-0048): `update` brings its finished Build up to date, `fix` gives
	 * the Build's agent the conflict or the correction that waits. Without it (tests), a finished Build counts as up to date.
	 */
	advance?(project: string, order: OrderRecord, step: LineStep, signal: AbortSignal): Promise<Advanced>;
	/** The next step for a large feature whose pieces are all in, while it holds the line (ADR-0050): actions.ts. */
	whole?(project: string, group: FeatureGroup, signal: AbortSignal): Promise<Advanced>;
	/** Starts the planner of a piece that has a free place (ADR-0049): actions.ts. Answers why it couldn't, if it couldn't. */
	startPiece?(project: string, group: string, piece: number): Promise<string | undefined>;
	/** Gives a piece's planner what the conversation sent back after the user's answer: actions.ts. Answers why it couldn't, if it couldn't. */
	revise?(project: string, group: string, piece: number): Promise<string | undefined>;
	/** Whether every place for a Build is taken, starts under way too (builds.ts). Without it (tests), only by the recorded ones. */
	full?(project: string): boolean;
	/** Why the project folder isn't ready for a merge into `branch`, if it isn't (builds.ts): one `git status`. */
	folder?(project: string, branch: string): Promise<FolderTrouble | undefined>;
}

export type LineStep = "update" | "fix";
/**
 * `head`: the Build is up to date at that commit, so its conversation can check it. `again`: look at the line again.
 * `closed`: the conversation closed before the Build's agent could start. `wait`: Lokkit quits, or couldn't even save why
 * it stops, so nothing is tried again until something else changes. `folder`: the project folder isn't ready for this group;
 * for a whole feature, the folder with `branch` checked out.
 */
export type Advanced = { head: string } | { folder: FolderTrouble; branch?: string } | "again" | "closed" | "wait";

export type OrderWhat = "build" | "merge" | "build_and_merge";
export const ORDER_WHATS: readonly OrderWhat[] = ["build", "merge", "build_and_merge"];
/** order_several (ADR-0049): what the user's message asked for, for every piece. */
export type SeveralWhat = "plan" | "plan_and_build" | "plan_build_and_merge";
export const SEVERAL_WHATS: readonly SeveralWhat[] = ["plan", "plan_and_build", "plan_build_and_merge"];
export interface SeveralInput {
	what: SeveralWhat;
	/** The pieces are parts of one large feature (ADR-0050): its title as one writes it after "the", and its branch's name. All of them are new, and nothing starts until the user approves the split. */
	feature?: { title: string; name: string };
	/** A piece with neither planner nor plan is new. `after`: the pieces of the same feature it needs, by number. */
	pieces: readonly { title: string; line: string; planner?: string; plan?: string; after?: readonly number[] }[];
}
/** order_several with only `group` (ADR-0050): a large feature that isn't in main goes on, with the pieces it has. */
export interface GoOnInput {
	what: SeveralWhat;
	group: string;
}
/** ask_about_piece (ADR-0049): why the piece with this plan, or a whole large feature (`group`), can't go on, and what the user can choose. */
export type AskInput = ({ plan: string } | { group: string }) & {
	reason: string;
	question: string;
	options?: readonly { label: string; note?: string }[];
};
export type EndInput = { plan?: string; planner?: string; group?: string; piece?: number; why: "user" | "problem"; reason: string };
export type OrderAnswer = { ok: true; order: OrderRecord; text: string } | { ok: false; error: string };

export const AMBIGUOUS = "More than one plan or Build could be meant. Ask the user to name it with @ in their next message.";
export const NOT_OWN = "That isn't this conversation's own plan, planner or Build, so Lokkit takes no order for it.";
export const UNDECIDED = "The conversation ended its turn without deciding";
export const CANCELED_NOTICE = "Order canceled.";
export const GROUP_CANCELED_NOTICE = "Order canceled. Nothing more is merged. Builds that are running keep going.";
const ANOTHER_MESSAGE = "The user sent another message meanwhile, so Lokkit recorded nothing. Read it first.";
const ONE_PIECE = "That order is one piece of a larger one. Cancel the whole order instead.";
const ASK_INSTEAD = "That is part of an order for several pieces, which goes on for the others. Call ask_about_piece with what is wrong and what the user can choose.";
export const SPLIT_IS_NEW = "Every piece of a large feature is new work, so leave out planner and plan. Work that exists started from the project's own branch.";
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
/** The same for a large feature whose split the user approved (Chat.md, "One large feature"). */
export const featureNotice = ({ build, merge, pieces, said }: Pick<GroupRecord, "build" | "merge" | "pieces" | "said">): string =>
	`Order: ${merge ? "plan, build and merge" : build ? "plan and build" : "plan"} these ${pieces.length} pieces. From your message: “${said}”`;
/** A feature that was canceled, or not merged, goes on. */
export const goOnNotice = (title: string, said: string): string => `Order: go on with “${featureTitle(title)}”. From your message: “${said}”`;
/** `others`: another piece is still at work. */
export const leftOutNotice = (title: string, others: boolean) => `“${title}” is left out of the order.${others ? " The others go on." : ""}`;

/** `reason` as the card shows it, in Lokkit's words or the agent's. */
export const holdNotice = (title: string, reason: string) => `“${title}” can't go on: ${sentence(reason)}`;

/** A reason as the store keeps it: one line of at most 200 characters. */
const oneReason = (reason: string): string => reason.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200).toWellFormed().trim() || "Lokkit couldn't do that";

/** What stands in the line, as the one behind it names it. */
const placeName = (state: ProjectState, { build, group }: Place): string => group ? featureTitle(group.feature.title) : titleOf(state, build.plan);

/** The user's answer about a piece, on one line. The conversation gets it only through get_work. */
export const answerNotice = (title: string, answer: string) => `You answered “${title}”: ${answer.replace(/\s+/g, " ").trim()}`;
/** Ends the reason a piece is held for when its conversation decided nothing, twice: that one isn't asked why. */
const DIDNT_DECIDE = "didn't decide about this piece.";
const WHOLE_UNDECIDED = "didn't decide about the whole feature.";

/** Instead, when its test command failed: the row with the end of the output is right above. */
export const testsFailedNotice = (title: string) => `The tests failed, so “${title}” wasn't merged.`;

/** Files in a feature's folder that Lokkit didn't write (ADR-0050). */
export const asideNotice = (title: string, files: readonly string[]) =>
	`Files changed in the folder of “${featureTitle(title)}”, which only Lokkit changes: ${files[0]}${files.length > 1 ? ` and ${files.length - 1} more` : ""}. Lokkit put them aside with git stash.`;

/** The branch the feature goes into changed what it did: the merged piece that has to fix it is open again. */
export const clashNotice = (base: string, title: string, piece: string) => `${base} and “${featureTitle(title)}” changed the same files, so “${piece}” is fixing that.`;
export const wholeStuckNotice = (title: string, base: string, reason: string) => `“${featureTitle(title)}” can't go into ${base}: ${sentence(reason)}`;
export const wholeTestsFailedNotice = (title: string) => `The tests failed, so “${featureTitle(title)}” wasn't merged.`;
export const wholeMergedNotice = (title: string, base: string, sha: string) => `Merged “${featureTitle(title)}” into ${base} as ${sha.slice(0, 7)} on your order.`;
/** `left`: what is still there, each with git's reason. */
export const wholeLeftNotice = (title: string, left: readonly string[]) => `“${featureTitle(title)}” is merged, but Lokkit couldn't remove ${left.join(" or ")}.`;

export const startedNotice = (title: string) => `Build of “${title}” started on your order.`;
export const pieceMergedNotice = (title: string, branch: string, sha: string) => `Merged “${title}” into ${branch} as ${sha.slice(0, 7)}.`;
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

/** What a conversation is asked about a finished Build at `head`. */
const buildKey = (head: string): string => `head:${head}`;
/** The same for a whole feature: its last commit can be the very commit its last piece was asked about at. */
const wholeKey = (head: string): string => `whole:${head}`;
/** The due key of the order that would say this itself; only a saved plan and a finished Build have one. */
const orderKey = (event: WorkEvent): string | undefined => event.kind === "draft" ? `plan:${event.plan}` : event.kind === "ready" ? buildKey(event.key) : undefined;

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

const sameTrouble = (a: FolderTrouble | undefined, b: FolderTrouble | undefined): boolean => a?.reason === b?.reason && a?.branch === b?.branch;

/** What the user knows an order's work by: its piece's title on the card, else its plan's. */
export const nameOf = (state: ProjectState, order: OrderRecord): string =>
	state.groups?.find((g) => g.id === order.group)?.pieces.find((p) => p.order === order.id)?.title ?? titleOf(state, order.plan ?? currentDraft(state, order.planner)?.id);

/** A saved plan or a finished Build that is this piece's: its order says it, also while it waits for a place or the user. */
const ofPiece = (state: ProjectState, order: OrderRecord, { kind, plan, build }: WorkEvent): boolean =>
	kind === "ready" ? order.buildId === build : kind === "draft" && (order.plan ?? currentDraft(state, order.planner)?.id) === plan;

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
	/** Conflicts and corrections whose agent was started since Lokkit opened (fixKey), and pieces whose planner got its note (noteKey). */
	readonly #started = new Set<string>();
	/** What each running conversation left undecided once (its due keys): it is asked about a piece once more, then the piece is held. */
	readonly #undecided = new Map<string, Set<string>>();
	/** Groups, and single orders (ADR-0052), the project folder isn't ready for, with why: `#away` says what that holds back. A changed mark is a new one. */
	readonly #folders = new Map<string, { readonly project: string; readonly conversation: string; readonly branch: string; readonly why: FolderTrouble }>();
	/** Projects whose folder is being looked at. `again`: something changed since that began, so what it says isn't used. */
	readonly #looks = new Map<string, { again: boolean }>();
	/** Projects with a single order that is due and wasn't asked about, because their folder was being looked at: asked once that is over. */
	readonly #putOff = new Set<string>();
	/** Single orders whose turn decided nothing, with what they were due for: the next look at the folder says whether they stop. */
	readonly #left = new Map<string, { conversation: string; key: string }>();
	/** Single orders whose "waiting for the project folder" notification was sent, while they wait: once for each wait. */
	readonly #kept = new Set<string>();
	/** Orders that went back to wait while an approve or merge was in flight, by project: looked at once that has landed. */
	readonly #later = new Map<string, string>();
	/** Lokkit is quitting: nothing is looked for any more. */
	#quitting = false;
	/** Orders (or groups) whose "waiting for you" notification was sent, while they wait: once each time one starts waiting. */
	readonly #waiting = new Set<string>();
	/** Pieces (pieceKey) whose planner is being started. */
	readonly #starting = new Set<string>();
	/** Projects seen, so a session's exit (which names no project) looks in each. */
	readonly #projects = new Set<string>();
	/** Projects whose untold work is looked at on the next pass of the event loop, so what changes at once is told at once. */
	readonly #telling = new Set<string>();
	/** Projects whose windows get the state again on the next pass, because a session's status changed under an open group. */
	readonly #showing = new Set<string>();

	constructor(options: OrdersOptions) {
		this.#o = options;
	}

	/**
	 * take_order: records the order the user's current message gives, for one of this conversation's own plans,
	 * planners or Builds. Synchronous from the first check to the store write. Immediate: building a saved draft, and
	 * merging a finished Build at the commit it's at. Given ahead: building (and merging) what a running planner will
	 * save, building and merging a saved draft, and merging a Build when it's done. build_and_merge only before a Build.
	 * `given`: actions.ts read the project's branch first, in message `turn` (ADR-0052), so the message is checked again here.
	 */
	take(sessionId: string, input: { what: OrderWhat; plan?: string; planner?: string }, given?: { turn: number; branch?: string }): OrderAnswer {
		const { store, sessions } = this.#o;
		const message = sessions.orderMessage(sessionId);
		if (typeof message === "string") return { ok: false, error: message };
		if (given && message.userTurns !== given.turn) return { ok: false, error: ANOTHER_MESSAGE };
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
				...(target.build ? { buildId: target.build.id } : {}), ...(head !== undefined ? { head } : {}), ...(build && given?.branch !== undefined ? { branch: given.branch } : {}),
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
		const due = this.#due(message.project, state, order, this.#statuses(message.project));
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
		const asked = this.#asked(sessionId, input, turn);
		if ("error" in asked) return { ok: false, error: asked.error };
		const { message, build, merge } = asked;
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
		this.#recorded(message.project, sessionId, state, group);
		sessions.postNotice(sessionId, groupNotice(group));
		const next = merge ? "plans them, builds them and merges them one at a time" : build ? "plans them and builds each one when its plan is saved" : "gives each one its own planner";
		return { ok: true, group, text: `Lokkit recorded the order for ${group.pieces.length} pieces. Lokkit ${next}, and messages you when a piece needs you. The user sees every piece above the message box. Say in a line what you ordered, then end your turn.` };
	}

	/** The user's message gave this order for several pieces: it's used up. */
	#recorded(project: string, sessionId: string, state: ProjectState, group: GroupRecord): void {
		this.#projects.add(project);
		this.#o.sessions.markOrder(sessionId, true);
		// The user already spoke of them: no summary of the same thing, should the order end without it.
		const status = this.#statuses(project);
		for (const order of state.orders ?? []) {
			if (order.group !== group.id || order.state !== "open") continue;
			this.#open.add(order.id);
			const due = this.#due(project, state, order, status);
			if (due) this.#covered(project, sessionId, due.key);
		}
	}

	/**
	 * order_several with only `group` (ADR-0050): the user's current message orders that a feature of this conversation,
	 * canceled or ordered without merging, goes on from its branch with the same pieces. The user approved that split once,
	 * so there is no card; the store's change starts what is next.
	 */
	goOn(sessionId: string, input: GoOnInput, turn: number): { ok: true; group: GroupRecord; text: string } | { ok: false; error: string } {
		const { store, sessions } = this.#o;
		const asked = this.#asked(sessionId, input, turn);
		if ("error" in asked) return { ok: false, error: asked.error };
		const { message: { project, said }, build, merge } = asked;
		let group: GroupRecord;
		let state: ProjectState;
		try {
			const before = store.snapshot(project).groups?.find((g) => g.id === input.group && g.conversation === sessionId);
			if (!before?.feature) return { ok: false, error: "This conversation has no large feature with that group. get_work lists the ones that aren't merged." };
			// What the canceled order had begun ends first: it must not go on under the new one.
			if (this.atWork(before)) return { ok: false, error: "Lokkit is still ending what it did for that feature. Try again in a moment." };
			group = store.goOnFeature(project, before.id, { said, build, merge });
			state = store.snapshot(project);
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		// What the conversation was asked under the old order, it's asked again under this one.
		for (const order of state.orders ?? []) if (order.group === group.id && order.state === "open") this.#forget(state, order);
		this.#askAgain(sessionId, group.id, wholeKey(group.feature!.head));
		this.#recorded(project, sessionId, state, group);
		const title = group.feature!.title;
		sessions.postNotice(sessionId, goOnNotice(title, said));
		const next = merge ? `plans, builds and merges what is left, then merges the whole into ${group.baseBranch}` : build ? "plans and builds what is left" : "plans what is left";
		return { ok: true, group, text: `Lokkit recorded the order to go on with “${featureTitle(title)}”, with the same pieces. Lokkit ${next}, and messages you when a piece needs you. The user sees every piece above the message box. Say in a line what you ordered, then end your turn.` };
	}

	/** The user's current message, still the one in `turn`, and what it ordered for every piece. */
	#asked(sessionId: string, { what }: Pick<SeveralInput, "what">, turn: number): { message: OrderMessage; build: boolean; merge: boolean } | { error: string } {
		const message = this.#o.sessions.orderMessage(sessionId);
		if (typeof message === "string") return { error: message };
		if (message.userTurns !== turn) return { error: ANOTHER_MESSAGE };
		if (!SEVERAL_WHATS.includes(what)) return { error: `what must be "plan", "plan_and_build" or "plan_build_and_merge".` };
		return { message, build: what !== "plan", merge: what === "plan_build_and_merge" };
	}

	/**
	 * order_several with `feature` (ADR-0050): shows the split of one large feature on a card, with what the user's message
	 * ordered and the branch the feature goes into. It records and starts nothing, but the message has given its order. As
	 * in `several`, actions.ts read the repository first, and from here on nothing waits.
	 */
	split(sessionId: string, input: SeveralInput, turn: number, base: string): { ok: true; text: string } | { ok: false; error: string } {
		const { sessions } = this.#o;
		const asked = this.#asked(sessionId, input, turn);
		if ("error" in asked) return { ok: false, error: asked.error };
		const { feature, pieces } = input;
		if (!feature || pieces.some((p) => p.planner !== undefined || p.plan !== undefined)) return { ok: false, error: SPLIT_IS_NEW };
		const shown = sessions.postSplit(sessionId, {
			title: feature.title, branch: feature.name, base, build: asked.build, merge: asked.merge, said: asked.message.said, pieces: pieces.map(({ title, line, after }) => ({ title, line, after: [...after ?? []] })),
		});
		if (!shown) return { ok: false, error: "Lokkit can't show this split as it is. Use plain one-line text, and let each piece wait only for earlier ones." };
		sessions.markOrder(sessionId, true);
		return { ok: true, text: "Shown. Nothing starts until the user approves it. End your turn." };
	}

	/** The user approved that split, and its branch and folder are made: records the feature and says so. The store's change starts its first planners. */
	startFeature(project: string, conversation: string, { title, build, merge, said, pieces }: SplitProposal, { id, baseBranch, feature }: MadeFeature, recorded: () => void): { ok: true } | { ok: false; error: string } {
		let group: GroupRecord;
		try {
			group = this.#o.store.takeGroup(project, { id, conversation, said, build, merge, baseBranch, feature: { ...feature, title }, pieces });
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		this.#projects.add(project);
		recorded();
		this.#o.sessions.postNotice(conversation, featureNotice(group));
		return { ok: true };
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

	/**
	 * ask_about_piece: holds one piece of the conversation's own open order with a question for the user, on the card. The
	 * others go on. Joins a hold of Lokkit's that has no question yet. Not while Lokkit starts, updates, tests or merges it.
	 */
	ask(project: string, sessionId: string, input: AskInput): { ok: true; text: string } | { ok: false; error: string } {
		if ("group" in input) return this.#askAboutWhole(project, sessionId, input.group, input);
		const { plan, reason, question, options } = input;
		try {
			const state = this.#o.store.snapshot(project);
			const order = ownOrder(state, sessionId, { plan });
			const at = order && pieceOf(state, order);
			if (!at) return { ok: false, error: "That plan isn't a piece of an open order of this conversation. For any other order, call stop_order and tell the user why." };
			if (this.#flying.has(order.id) || this.#moving.has(order.id)) return { ok: false, error: "Lokkit is at work on that piece, so you can't ask about it now. End your turn: Lokkit messages you when it needs you." };
			if (at.piece.hold?.question !== undefined && isHeld(at.piece)) return { ok: false, error: "The user was already asked about that piece. Wait for the answer." };
			const known = isHeld(at.piece);
			const { conversation } = this.#o.store.holdPiece(project, at.group.id, at.number, { reason, question, ...(options ? { options } : {}) });
			if (!known) {
				this.#o.sessions.postNotice(conversation, holdNotice(at.piece.title, reason));
				this.#o.notify?.(project, at.piece.title, "needsUser");
			}
			return { ok: true, text: "Lokkit shows the user your question, and messages you once it is answered. The other pieces go on. End your turn." };
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
	}

	/** The same about a whole large feature, once every piece is in (ADR-0050). */
	#askAboutWhole(project: string, sessionId: string, id: string, { reason, question, options }: Omit<HoldInput, "question"> & { question: string }): { ok: true; text: string } | { ok: false; error: string } {
		try {
			const state = this.#o.store.snapshot(project);
			const group = state.groups?.find((g) => g.id === id && g.conversation === sessionId);
			const known = group !== undefined && isHeld(group);
			if (!group?.feature || group.state !== "open" || !(known || isWhole(state, group))) return { ok: false, error: "That isn't a large feature of this conversation with every piece merged. For one piece, name its plan." };
			if (this.atWork(group)) return { ok: false, error: "Lokkit is at work on that feature, so you can't ask about it now. End your turn: Lokkit messages you when it needs you." };
			if (known && group.hold!.question !== undefined) return { ok: false, error: "The user was already asked about that feature. Wait for the answer." };
			this.#o.store.holdFeature(project, id, { reason, question, ...(options ? { options } : {}) });
			if (!known) {
				this.#o.sessions.postNotice(sessionId, wholeStuckNotice(group.feature.title, group.baseBranch, reason));
				this.#o.notify?.(project, featureTitle(group.feature.title), "needsUser");
			}
			return { ok: true, text: "Lokkit shows the user your question, and messages you once it is answered. End your turn." };
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
	}

	/** The window's answer about a piece that waits for the user, for a group of the window's own project. No tool reaches it. "Finish without it" leaves the piece out in the same write, which is said after the answer. Without `piece`, it is about a whole large feature (ADR-0050). */
	answer(project: string, id: string, piece: number | undefined, answer: string): Ended {
		if (piece === undefined) return this.#endsPieces([], () => {
			const { conversation, feature } = this.#o.store.answerFeature(project, id, answer);
			return [conversation, answerNotice(featureTitle(feature!.title), answer)];
		});
		let order: string | undefined;
		try {
			order = this.#o.store.snapshot(project).groups?.find((g) => g.id === id)?.pieces[piece - 1]?.order;
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		return this.#endsPieces(order === undefined ? [] : [order], () => {
			const group = this.#o.store.answerPiece(project, id, piece, answer);
			const { title, dropped } = group.pieces[piece - 1]!;
			return [group.conversation, answerNotice(title, answer), ...(dropped ? [leftOutNotice(title, group.state === "open")] : [])];
		});
	}

	/** The window's Try again: a held piece with no question goes on; without `piece`, so does a held large feature, else the project folder is looked at once more. No tool reaches it. */
	retry(project: string, id: string, piece?: number): Ended {
		try {
			const group = this.#o.store.snapshot(project).groups?.find((g) => g.id === id);
			if (group?.state !== "open") return { ok: false, error: "That order is no longer open." };
			if (piece === undefined) {
				if (group.hold?.question !== undefined && isHeld(group)) return { ok: false, error: "The feature waits for your answer." };
				if (isHeld(group)) this.#o.store.clearFeatureHold(project, id);
				else this.recheck(project);
				return { ok: true };
			}
			const held = group.pieces[piece - 1];
			if (!held || !isHeld(held)) return { ok: false, error: "That piece doesn't wait for you any more." };
			if (held.hold!.question !== undefined) return { ok: false, error: "That piece waits for your answer." };
			this.#o.store.clearHold(project, id, piece);
			return { ok: true };
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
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

	/** One write that ends these orders, then its own notices: the write's own change must not post another. */
	#endsPieces(ids: readonly string[], write: () => [conversation: string, ...notices: string[]]): Ended {
		const seen = ids.filter((id) => this.#open.delete(id));
		try {
			const [conversation, ...notices] = write();
			for (const notice of notices) this.#o.sessions.postNotice(conversation, notice);
			return { ok: true };
		} catch (error) {
			for (const id of seen) this.#open.add(id);
			return { ok: false, error: describe(error) };
		}
	}

	/**
	 * Ends an open order from an ordered path or a refusal the user must settle, with its notice. A stopped order
	 * needs its reason. An order that already ended is refused, and nothing is posted. A piece of an order for several is
	 * held instead: its order stays open, and the others go on. `tests`: its test command failed, whose output is shown.
	 */
	stop(project: string, id: string, reason: string, tests = false): OrderAnswer {
		let state: ProjectState;
		try {
			state = this.#o.store.snapshot(project);
		} catch (error) {
			return { ok: false, error: describe(error) };
		}
		const order = state.orders?.find((o) => o.id === id);
		if (!order) return { ok: false, error: "That order is no longer kept." };
		const at = pieceOf(state, order);
		if (!at) return this.#end(project, order, "stopped", reason);
		// It waits for the user already, by its hold or by what its Build says.
		if (!goesOn(state, order) || this.#hold(project, at.group.id, at.number, reason, tests)) return { ok: true, order, text: "" };
		return { ok: false, error: "Lokkit couldn't save that." };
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
		const later = this.#later.get(id);
		this.#later.delete(id);
		// Its merge is over, or it goes back to the line: only now does the line move on.
		for (const [project, holder] of [...this.#holders]) if (holder === id || project === later) this.look(project);
		if (later !== undefined && !this.#holders.has(later)) this.look(later);
	}

	/**
	 * ADR-0049: nothing is wrong with this piece, but it can't start or merge now: every place for a Build is taken, or the
	 * project folder isn't ready (`why`), as a single order's may not be (ADR-0052). Nothing is held or stopped: the
	 * conversation is asked again once that has passed.
	 */
	later(project: string, order: OrderRecord, why?: FolderTrouble): void {
		try {
			this.#forget(this.#o.store.snapshot(project), order);
		} catch (error) {
			console.error(`lokkit: couldn't read the orders: ${describe(error)}`);
		}
		this.#later.set(order.id, project);
		if (why) this.#unready(project, order.group ?? order.id, why, order);
	}

	/** The same for a whole feature: the folder with `branch` checked out isn't ready for it. */
	wholeLater(project: string, group: FeatureGroup, why: FolderTrouble, branch: string): void {
		this.#askAgain(group.conversation, group.id, wholeKey(group.feature.head));
		this.#later.set(group.id, project);
		this.#unready(project, group.id, why, branch);
	}

	/** `id`: a group, or a single order. `at`: the order that waits, or for a whole feature the branch whose folder isn't ready. */
	#unready(project: string, id: string, why: FolderTrouble, at: OrderRecord | string): void {
		const state = this.#o.store.snapshot(project);
		const group = state.groups?.find((g) => g.id === id);
		const waits = group ?? state.orders?.find((o) => o.id === id);
		if (waits?.state !== "open" || !this.#o.sessions.live(waits.conversation)) return;
		const branch = typeof at === "string" ? at : group ? intoBranch(state, group, at) : homeBranch(state, at);
		if (branch === undefined) return;
		this.#folders.set(id, { project, conversation: waits.conversation, branch, why });
		this.#o.push?.(project);
	}

	/**
	 * Why the project folder holds this order back now, if it does: before its Build only another branch, since a Build may
	 * start beside uncommitted files; with one, either. Never while its Build's agent has something to fix, in its own folder.
	 */
	#away(state: ProjectState, order: OrderRecord): FolderTrouble | undefined {
		const why = this.#folders.get(order.group ?? order.id)?.why;
		if (!why) return undefined;
		const build = state.builds.find((b) => b.id === order.buildId);
		return (build ? fixKey(build) === undefined : why.branch) ? why : undefined;
	}

	/** The conversation is on this order: asked about it, in the turn that took it, or its approve or merge is in flight. */
	#onIt({ id, conversation }: OrderRecord): boolean {
		return this.#flying.has(id) || this.#checking.get(conversation)?.has(id) === true || this.#taken.get(conversation)?.has(id) === true;
	}

	/** A single order with its plan saved or its Build finished, and only the project folder in its way. */
	#waitsForFolder(state: ProjectState, order: OrderRecord, status: ReadonlyMap<string, string>): FolderTrouble | undefined {
		const why = order.group === undefined && order.state === "open" && !this.#moving.has(order.id) ? this.#away(state, order) : undefined;
		if (!why) return undefined;
		return (order.buildId === undefined ? this.#saved(state, order, status) : order.merge && buildViews({ ...state, builds: state.builds.filter((b) => b.id === order.buildId) })[0]?.ready) ? why : undefined;
	}

	/**
	 * Something changed in the project, a turn ended, Lokkit made a commit, or the user pressed Try again or came back to its window:
	 * the folder is looked at once more, for each group that waits for it and each open single order with a branch of its own
	 * whose conversation is open (ADR-0052). One look at a time, with one read for each branch; without any of these, none.
	 */
	recheck(project: string): void {
		if (this.#quitting) return;
		const under = this.#looks.get(project);
		if (under) {
			under.again = true;
			return;
		}
		let state: ProjectState;
		try {
			state = this.#o.store.snapshot(project);
		} catch {
			return;
		}
		const branches = new Map<string, string[]>();
		const wanted = (branch: string, id: string) => void branches.set(branch, [...branches.get(branch) ?? [], id]);
		for (const [id, mark] of this.#folders) if (mark.project === project && state.groups?.some((g) => g.id === id)) wanted(mark.branch, id);
		for (const order of state.orders ?? []) {
			const branch = this.#o.folder && order.state === "open" && this.#o.sessions.live(order.conversation) ? homeBranch(state, order) : undefined;
			if (branch !== undefined) wanted(branch, order.id);
		}
		if (!branches.size) return;
		const look = { again: false };
		this.#looks.set(project, look);
		const [before, left] = [new Map(this.#folders), new Map(this.#left)];
		// What can't be read stays as it was said, and is read again at the next look.
		void Promise.all([...branches].map(async ([branch, ids]) => {
			try {
				return { branch, ids, why: await this.#o.folder?.(project, branch) };
			} catch {
				return undefined;
			}
		})).then((read) => {
			this.#looks.delete(project);
			if (look.again) return this.recheck(project);
			this.#looked(project, read.filter((r) => r !== undefined), before, left);
		}).catch((error: unknown) => console.error(`lokkit: couldn't look at the project folder: ${describe(error)}`));
	}

	/** What a look at the folder says. `before`, `left`: the marks and the undecided orders as it began: a mark made since is newer than the look. */
	#looked(project: string, read: readonly { branch: string; ids: readonly string[]; why: FolderTrouble | undefined }[], before: ReadonlyMap<string, unknown>, left: ReadonlyMap<string, unknown>): void {
		if (this.#quitting) return;
		const state = this.#o.store.snapshot(project);
		const undecided: OrderRecord[] = [];
		let [changed, newer] = [false, false];
		for (const { branch, ids, why } of read) for (const id of ids) {
			const mark = this.#folders.get(id);
			if (mark !== before.get(id)) {
				newer ||= mark !== undefined;
				continue;
			}
			const order = state.orders?.find((o) => o.id === id);
			const conversation = mark?.conversation ?? order?.conversation;
			if (conversation === undefined || !this.#o.sessions.live(conversation)) continue;
			if (!sameTrouble(mark?.why, why)) {
				const held = order && this.#away(state, order);
				if (why) this.#folders.set(id, { project, conversation, branch, why });
				else this.#folders.delete(id);
				changed = true;
				// The folder is ready for it again: it's asked about once more, unless the conversation is on it.
				if (held && !this.#away(state, order!) && !this.#onIt(order!)) this.#forget(state, order!);
			}
			if (order && left.has(id) && this.#left.get(id) === left.get(id)) undecided.push(order);
		}
		const status = this.#statuses(project);
		for (const order of undecided) {
			const key = this.#left.get(order.id)?.key;
			this.#left.delete(order.id);
			if (this.#due(project, state, order, status)?.key === key && !this.#acted.has(order.id) && !this.#onIt(order)) this.#end(project, order, "stopped", UNDECIDED);
		}
		if (this.#putOff.delete(project) || changed) this.look(project);
		if (changed) this.#o.push?.(project);
		if (newer) this.recheck(project);
	}

	/** Nothing that was said to its conversation about this order counts any more: once it's due again, it is asked again. */
	#forget(state: ProjectState, order: OrderRecord): void {
		const build = state.builds.find((b) => b.id === order.buildId);
		const plan = order.plan ?? currentDraft(state, order.planner)?.id;
		for (const key of [...(build ? [buildKey(lastRecorded(build))] : []), ...(plan !== undefined ? [`plan:${plan}`] : [])]) {
			this.#woken.get(order.conversation)?.delete(key);
			this.#undecided.get(order.conversation)?.delete(key);
		}
		this.#current.delete(order.id);
		this.#left.delete(order.id);
		this.#acted.delete(order.id);
		this.#taken.get(order.conversation)?.delete(order.id);
		this.#checking.get(order.conversation)?.delete(order.id);
	}

	// ── The line (ADR-0048) ──

	/** Why merge_build can't merge on this order now: another holds the line, or Lokkit is bringing this Build up to date. */
	turn(project: string, id: string): string | undefined {
		// Nobody holds the line while all of it waits for the project folder: the first one in it would, and what isn't in it may merge.
		const holder = this.#holders.get(project) ?? this.#standing(project, id);
		return this.#moving.has(id) || (holder !== undefined && holder !== id) ? NOT_ITS_TURN : undefined;
	}

	/** The first one in the line, if `id` stands in it too. */
	#standing(project: string, id: string): string | undefined {
		const places = this.#line(project, this.#o.store.snapshot(project), this.#statuses(project));
		return places.some((p) => p.id === id) ? places[0]!.id : undefined;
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

	/** The same for a whole feature: it is brought up to date, set up and checked again. */
	wholeBack(project: string, { id, conversation, baseBranch, feature: { title, head } }: FeatureGroup): void {
		if (!this.#o.store.snapshot(project).groups?.some((g) => g.id === id && g.state === "open")) return;
		this.#askAgain(conversation, id, wholeKey(head));
		this.#o.sessions.postNotice(conversation, movedNotice(baseBranch, featureTitle(title)));
	}

	/** The conversation decided: its turn's end stops nothing, and it's asked again about this Build, even at the same commit. */
	again(order: OrderRecord, build: BuildRecord): void {
		this.#askAgain(order.conversation, order.id, buildKey(lastRecorded(build)));
	}

	/** `id`: an order, or a whole feature by its group. */
	#askAgain(conversation: string, id: string, key: string): void {
		this.#current.delete(id);
		this.#acted.delete(id);
		this.#taken.get(conversation)?.delete(id);
		this.#checking.get(conversation)?.delete(id);
		this.#woken.get(conversation)?.delete(key);
		this.#undecided.get(conversation)?.delete(key);
	}

	/** Lokkit is at work on this whole feature: a step of the line, its tests or merge, or opening one of its pieces again. */
	atWork(group: GroupRecord): boolean {
		return this.busy(group.id) || group.pieces.some((p) => p.order !== undefined && this.#flying.has(p.order));
	}

	#line(project: string, state: ProjectState, status: ReadonlyMap<string, string>): Place[] {
		const holder = this.#holders.get(project);
		return line(state, { live: status, busy: { has: (id) => this.#moving.has(id) || this.#flying.has(id) }, started: this.#started, away: (place) => this.#waitsInLine(state, place), ...(holder !== undefined ? { holder } : {}) });
	}

	/** Whether the project folder holds this one in the line back. One that is being checked keeps its place until that turn ends, so its merge is never refused for another's turn. */
	#waitsInLine(state: ProjectState, { id, order, group }: Place): boolean {
		if (this.busy(id) || this.#checking.get((order ?? group).conversation)?.has(id)) return false;
		return order ? this.#away(state, order) !== undefined : this.#folders.has(id);
	}

	/**
	 * Moves the line on by one step, if there is one: only the holder's Build is worked on. Its own turn ends first, so its
	 * last answer isn't cut off. A Build whose conversation was asked at this commit needs nothing; one that wasn't is
	 * asked about again before the wake, since the branch may have moved while the conversation was busy.
	 */
	#move(project: string, state: ProjectState, status: ReadonlyMap<string, string>): void {
		const place = this.#line(project, state, status)[0];
		// What waits for the project folder comes last: with nothing before it, nobody holds the line.
		if (!place || this.#waitsInLine(state, place)) {
			this.#holders.delete(project);
			return;
		}
		const { id, order, build, group } = place;
		const before = this.#holders.get(project);
		if (before !== undefined && before !== id) this.#current.delete(before);
		this.#holders.set(project, id);
		if (this.#moving.has(id) || this.#flying.has(id)) return;
		if (group) {
			const { whole } = this.#o;
			if (this.atWork(group) || this.#wasAsked(id, group.conversation, group.feature.head, wholeKey(group.feature.head), status)) return;
			if (whole) this.#advance(project, id, "update", (signal) => whole(project, group, signal), (reason) => this.holdWhole(project, id, reason));
			else this.#current.set(id, { head: group.feature.head, fresh: true });
			return;
		}
		const key = fixKey(build);
		if (key !== undefined) {
			if (this.#started.has(key) || !status.has(order.conversation)) return;
			this.#started.add(key);
			this.#step(project, order, "fix", key);
			return;
		}
		const head = lastRecorded(build);
		if (this.#wasAsked(order.id, order.conversation, head, buildKey(head), status)) return;
		if ((status.get(build.thread) ?? "idle") !== "idle") return;
		if (this.#o.advance) this.#step(project, order, "update");
		else this.#current.set(order.id, { head, fresh: true });
	}

	/** What holds the line is up to date at `head`, and its conversation was asked about it, is about to be, or is busy. */
	#wasAsked(id: string, conversation: string, head: string, key: string, status: ReadonlyMap<string, string>): boolean {
		const known = this.#current.get(id);
		return known?.head === head && (known.fresh || status.get(conversation) !== "idle" || this.#woken.get(conversation)?.has(key) === true);
	}

	#step(project: string, order: OrderRecord, step: LineStep, key?: string): void {
		this.#advance(project, order.id, step, (signal) => this.#o.advance?.(project, order, step, signal) ?? Promise.resolve<Advanced>("again"), (reason) => this.stop(project, order.id, reason).ok, order, key);
	}

	/** Has one step done for what holds the line, `id`: an order's Build, or the whole feature of a group. `hold` stops it with a reason, and says whether that was saved. */
	#advance(project: string, id: string, step: LineStep, work: (signal: AbortSignal) => Promise<Advanced>, hold: (reason: string) => boolean, order?: OrderRecord, key?: string): void {
		const stop = new AbortController();
		// A whole feature's step is said from its start: its setup command can take minutes, with nothing to bring in.
		const said = step === "fix" || !order;
		this.#moving.set(id, { step, stop, shown: said });
		if (said) this.#o.push?.(project);
		const done = (result: Advanced) => {
			const shown = this.#moving.get(id)?.shown;
			this.#moving.delete(id);
			if (result === "wait") return;
			if (result === "closed" && key !== undefined) this.#started.delete(key);
			if (typeof result === "object") {
				if ("folder" in result) this.#unready(project, order ? order.group ?? id : id, result.folder, order ?? result.branch!);
				else this.#current.set(id, { head: result.head, fresh: true });
			}
			this.look(project);
			if (shown) this.#o.push?.(project);
		};
		const failed = (error: unknown): Advanced => hold(describe(error).slice(0, 200) || UNDECIDED) ? "again" : "wait";
		// Never throws or rejects: actions.ts answers, and what it couldn't foresee stops the order.
		work(stop.signal).catch(failed).then(done).catch((error: unknown) => console.error(`lokkit: the line couldn't move on: ${describe(error)}`));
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

	/** A step of the line runs for this order or whole feature, or its approve or merge. */
	busy(id: string): boolean {
		return this.#moving.has(id) || this.#flying.has(id);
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
		if (mode === "home") this.#turnEnded(project, sessionId);
		// Begun first, so nothing single is asked about before the folder is known.
		this.recheck(project);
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
			// What the project folder holds back was no one's to decide: a single order is asked about again once that is over.
			const asked = woken.has(order.id) || (taken.has(order.id) && !givenAhead(order));
			const due = asked && (order.group !== undefined || !this.#away(state, order)) ? this.#ready(project, state, order, status) : undefined;
			if (!due) continue;
			if (order.group === undefined) {
				// ADR-0052: it may have left the order because the folder isn't ready, so that is looked at before the order stops.
				if (this.#o.folder && homeBranch(state, order) !== undefined) this.#left.set(order.id, { conversation: sessionId, key: due.key });
				else this.#end(project, order, "stopped", UNDECIDED);
				continue;
			}
			// ADR-0049: a piece is asked about once more, then the user decides.
			if (this.#leftTwice(sessionId, due.key)) this.stop(project, order.id, `${conversationName(state.threads.find((t) => t.id === sessionId)!)} ${DIDNT_DECIDE}`);
		}
		for (const group of state.groups ?? []) {
			if (!woken.has(group.id) || this.#acted.has(group.id)) continue;
			const due = this.#wholeDue(state, group, status);
			if (due !== undefined && this.#leftTwice(sessionId, due)) this.holdWhole(project, group.id, `${conversationName(state.threads.find((t) => t.id === sessionId)!)} ${WHOLE_UNDECIDED}`);
		}
		for (const id of [...taken, ...woken]) this.#acted.delete(id);
	}

	/** A turn ended without deciding about this: it is asked about once more. True when that was the second time. */
	#leftTwice(sessionId: string, key: string): boolean {
		const left = this.#undecided.get(sessionId) ?? new Set<string>();
		this.#undecided.set(sessionId, left);
		if (left.has(key)) return true;
		left.add(key);
		this.#woken.get(sessionId)?.delete(key);
		return false;
	}

	/** A session ended or was closed: its wakes are forgotten, so opening the conversation again wakes it once more (D6). */
	exited(sessionId: string): void {
		this.#woken.delete(sessionId);
		this.#undecided.delete(sessionId);
		// Nothing looks at the folder for it until it's open again.
		for (const [id, mark] of this.#folders) if (mark.conversation === sessionId) this.#folders.delete(id);
		for (const [id, { conversation }] of this.#left) if (conversation === sessionId) this.#left.delete(id);
		this.#checking.delete(sessionId);
		this.#taken.delete(sessionId);
		for (const project of this.#projects) this.look(project);
		this.moved();
	}

	/** Lokkit is quitting: what closes from here on asks no other conversation and starts nothing. */
	quit(): void {
		this.#quitting = true;
	}

	/**
	 * What's due, and the wake: a due order whose conversation is live, idle and has nothing queued gets Lokkit's
	 * fixed message, once per plan id and per head for that running conversation; one whose conversation isn't live
	 * waits for the user (D10) and says so once. Called on a turn's end, a resume, an exit and any store change of
	 * the project: never on a timer. What else a conversation wasn't told of its work comes after, in one pass.
	 */
	look(project: string): void {
		if (this.#quitting) return;
		if (!this.#projects.has(project)) {
			this.#projects.add(project);
			// The first look since Lokkit started: the status of the session that was opened came before anyone knew its project.
			this.moved();
		}
		let state: ProjectState;
		try {
			state = this.#o.store.snapshot(project);
		} catch {
			return;
		}
		const status = this.#statuses(project);
		this.#move(project, state, status);
		this.#startPieces(project, state, status);
		this.#revisePieces(project, state, status);
		const woke = new Set<string>();
		// What waits for the user to open its conversation: an order, or all of a group at once.
		const waiting = new Set<string>();
		const wait = (key: string, title: string) => {
			waiting.add(key);
			if (this.#waiting.has(key)) return;
			this.#waiting.add(key);
			this.#o.notify?.(project, title, "orderWaits");
		};
		for (const order of state.orders ?? []) {
			if (order.state !== "open") continue;
			// A piece the user has to look at first: whatever was said about it before is asked again after that.
			if (!goesOn(state, order)) {
				this.#forget(state, order);
				if (!woke.has(order.conversation) && this.#askWhy(state, order)) woke.add(order.conversation);
				continue;
			}
			const due = this.#due(project, state, order, status);
			const conversation = order.conversation;
			const waits = !status.has(conversation) && (due !== undefined || this.#cut(state, order, status));
			if (waits) {
				wait(order.group ?? order.id, nameOf(state, order));
				continue;
			}
			if (!this.#waitsForFolder(state, order, status) || this.#onIt(order)) this.#kept.delete(order.id);
			else if (!this.#kept.has(order.id)) {
				this.#kept.add(order.id);
				this.#o.notify?.(project, nameOf(state, order), "orderFolder");
			}
			if (!due || woke.has(conversation) || (givenAhead(order) && !this.#current.get(order.id)?.fresh)) continue;
			// Nobody is asked in vain: the look under way says whether its branch is there, and whether one that a turn left
			// undecided stops. The line looks at the folder itself before a Build given ahead is due.
			if (this.#left.has(order.id) || (this.#looks.has(project) && !givenAhead(order) && homeBranch(state, order) !== undefined)) {
				this.#putOff.add(project);
				continue;
			}
			const piece = order.group !== undefined;
			// Lokkit runs the tests itself for an order given ahead, in a project with a test command.
			const tested = state.testCommand !== undefined && order.head === undefined;
			const sent = due.kind === "plan"
				? this.#wake(conversation, order.id, due.key, piece ? PIECE_PLAN_READY : ORDER_PLAN_READY, ORDER_PLAN_NOTICE)
				: this.#wake(conversation, order.id, due.key, piece ? (tested ? PIECE_READY_TESTED : PIECE_READY) : tested ? ORDER_BUILD_READY_TESTED : ORDER_BUILD_READY, ORDER_BUILD_NOTICE);
			if (!sent) continue;
			woke.add(conversation);
			this.#covered(project, conversation, due.key);
		}
		// A whole large feature is asked about as a finished piece is (ADR-0050).
		for (const group of state.groups ?? []) {
			const { id, conversation, feature } = group;
			if (!feature || group.state !== "open") continue;
			if (isHeld(group)) {
				this.#askAgain(conversation, id, wholeKey(feature.head));
				if (!woke.has(conversation) && this.#askWhyWhole(group)) woke.add(conversation);
				continue;
			}
			const due = this.#wholeDue(state, group, status);
			if (due === undefined) continue;
			if (!status.has(conversation)) wait(id, featureTitle(feature.title));
			else if (!woke.has(conversation) && this.#current.get(id)?.fresh && this.#wake(conversation, id, due, state.testCommand !== undefined ? FEATURE_READY_TESTED : FEATURE_READY, FEATURE_NOTICE)) woke.add(conversation);
		}
		for (const { id, group } of state.orders ?? []) if (!waiting.has(group ?? id)) this.#waiting.delete(group ?? id);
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

	/** Lokkit's fixed message about an order, or a whole feature by its group's id, once for what is due (`key`) while its conversation runs. True when it was sent. */
	#wake(conversation: string, id: string, key: string, text: string, notice: string): boolean {
		const keys = this.#woken.get(conversation) ?? new Set<string>();
		if (keys.has(key)) return false;
		// Marked before the wake, so a store change it causes doesn't wake it twice.
		keys.add(key);
		this.#woken.set(conversation, keys);
		if (!this.#o.sessions.orderWake(conversation, text, notice, key)) {
			keys.delete(key);
			return false;
		}
		this.#checking.set(conversation, (this.#checking.get(conversation) ?? new Set()).add(id));
		return true;
	}

	/** What a whole feature is due for, as `#due` says it of a finished Build: its check, at its last commit, once the line says that is up to date. */
	#wholeDue(state: ProjectState, group: GroupRecord, status: ReadonlyMap<string, string>): string | undefined {
		if (!isWhole(state, group) || this.atWork(group)) return undefined;
		const { head } = group.feature;
		return status.has(group.conversation) && this.#current.get(group.id)?.head !== head ? undefined : wholeKey(head);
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

	/**
	 * What the user's answer changes in a plan goes to its planner, once: again only after a restart, as a Build's fix. One
	 * whose conversation is closed waits for that.
	 */
	#revisePieces(project: string, state: ProjectState, status: ReadonlyMap<string, string>): void {
		const revise = this.#o.revise;
		if (!revise) return;
		for (const { group, piece, number } of openPieces(state)) {
			const key = `note ${pieceKey(group.id, number)}`;
			if (piece.note === undefined) {
				this.#started.delete(key);
				continue;
			}
			if (this.#started.has(key) || !status.has(group.conversation) || isHeld(piece)) continue;
			this.#started.add(key);
			void revise(project, group.id, number).catch(describe).then((failed) => {
				if (failed === undefined) return;
				// With its conversation closed meanwhile, it goes on once that is open again. Held, it can be tried again.
				if (!this.#o.sessions.live(group.conversation) || this.#hold(project, group.id, number, failed)) this.#started.delete(key);
			}).catch((error: unknown) => console.error(`lokkit: couldn't reach a planner: ${describe(error)}`));
		}
	}

	/**
	 * After Lokkit held a piece, its conversation finds out why and asks the user, once for each hold while it's open. Not
	 * when that conversation is why, and not for a piece without a plan: there is nothing to look at. True when it was sent.
	 */
	#askWhy(state: ProjectState, order: OrderRecord): boolean {
		const at = pieceOf(state, order);
		const hold = at && isHeld(at.piece) ? at.piece.hold! : undefined;
		if (!hold || hold.question !== undefined || hold.reason.endsWith(DIDNT_DECIDE) || this.#flying.has(order.id) || this.#moving.has(order.id)) return false;
		if (order.buildId === undefined && !state.plans.some((p) => p.id === (order.plan ?? currentDraft(state, order.planner)?.id) && p.status === "draft")) return false;
		const keys = this.#woken.get(order.conversation) ?? new Set<string>();
		const key = `held:${order.id}:${hold.at}`;
		if (keys.has(key)) return false;
		keys.add(key);
		this.#woken.set(order.conversation, keys);
		if (this.#o.sessions.orderWake(order.conversation, PIECE_STUCK, PIECE_STUCK_NOTICE, key)) return true;
		keys.delete(key);
		return false;
	}

	/** The same for a whole large feature that Lokkit held. */
	#askWhyWhole(group: GroupRecord): boolean {
		const { id, conversation, hold } = group;
		if (!hold || hold.question !== undefined || hold.reason.endsWith(WHOLE_UNDECIDED) || this.atWork(group)) return false;
		const key = `held:${id}:${hold.at}`;
		const keys = this.#woken.get(conversation) ?? new Set<string>();
		if (keys.has(key)) return false;
		keys.add(key);
		this.#woken.set(conversation, keys);
		if (this.#o.sessions.orderWake(conversation, FEATURE_STUCK, PIECE_STUCK_NOTICE, key)) return true;
		keys.delete(key);
		return false;
	}

	/** Lokkit stops one piece with its reason: it waits for the user, and the others go on. Nothing when it's no longer in the order. */
	#hold(project: string, group: string, number: number, reason: string, tests = false): boolean {
		const why = oneReason(reason);
		try {
			const now = this.#o.store.holdPiece(project, group, number, { reason: why });
			const { title } = now.pieces[number - 1]!;
			this.#o.sessions.postNotice(now.conversation, tests ? testsFailedNotice(title) : holdNotice(title, why));
			this.#o.notify?.(project, title, "needsUser");
			return true;
		} catch {
			return false;
		}
	}

	/** The same for a whole large feature: it goes nowhere until the user's answer. */
	holdWhole(project: string, id: string, reason: string, tests = false): boolean {
		const why = oneReason(reason);
		try {
			const { conversation, feature, baseBranch } = this.#o.store.holdFeature(project, id, { reason: why });
			this.#o.sessions.postNotice(conversation, tests ? wholeTestsFailedNotice(feature!.title) : wholeStuckNotice(feature!.title, baseBranch, why));
			this.#o.notify?.(project, featureTitle(feature!.title), "needsUser");
			return true;
		} catch {
			return false;
		}
	}

	/** A whole feature is in its base branch, and that is recorded: said once, in its conversation and as the one notification of its merge. */
	wholeMerged(project: string, { conversation, baseBranch, feature: { title } }: FeatureGroup, commit: string): void {
		this.#o.sessions.postNotice(conversation, wholeMergedNotice(title, baseBranch, commit));
		this.#o.notify?.(project, featureTitle(title), "orderMerged");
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
			// A finished Build in the line is said by its order, once it's its turn; a piece's plan and Build always are.
			return !(state.orders ?? []).some((o) => o.state === "open" && o.conversation === e.owner && (o.group !== undefined ? ofPiece(state, o, e) : e.kind === "ready" && givenAhead(o) ? o.buildId === e.build : this.#flying.has(o.id)
				? (e.kind === "ready" ? o.merge && o.buildId === e.build : o.build && o.plan === e.plan)
				: this.#ready(project, state, o, status)?.key === key));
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
	 * What the project folder holds back isn't due (ADR-0052): `#ready` says it all the same.
	 */
	#due(project: string, state: ProjectState, order: OrderRecord, status: ReadonlyMap<string, string>): Due | undefined {
		return this.#away(state, order) ? undefined : this.#ready(project, state, order, status);
	}

	#ready(project: string, state: ProjectState, order: OrderRecord, status: ReadonlyMap<string, string>): Due | undefined {
		if (!goesOn(state, order) || this.#flying.has(order.id) || this.#moving.has(order.id)) return undefined;
		if (order.buildId === undefined) {
			// A piece's Build waits for a place.
			if (order.group !== undefined && this.#full(project, state)) return undefined;
			const plan = this.#saved(state, order, status);
			return plan && { kind: "plan", key: `plan:${plan.id}` };
		}
		if (!order.merge) return undefined;
		const build = state.builds.find((b) => b.id === order.buildId);
		if (!build || !buildViews({ ...state, builds: [build] })[0]!.ready) return undefined;
		const head = lastRecorded(build);
		if (givenAhead(order) && status.has(order.conversation) && this.#current.get(order.id)?.head !== head) return undefined;
		return { kind: "build", key: buildKey(head) };
	}

	/** The saved plan an order would build now. Not while its planner is in its turn, or has yet to save what the user's answer changed. */
	#saved(state: ProjectState, order: OrderRecord, status: ReadonlyMap<string, string>): PlanRecord | undefined {
		if (!order.build || pieceOf(state, order)?.piece.note !== undefined) return undefined;
		const plan = order.plan !== undefined ? state.plans.find((p) => p.id === order.plan) : currentDraft(state, order.planner);
		const planner = order.plan === undefined ? status.get(order.planner!) : undefined;
		return plan?.status === "draft" && (planner === undefined || planner === "idle") ? plan : undefined;
	}

	#full(project: string, state: ProjectState): boolean {
		return this.#o.full?.(project) ?? buildCap(state.builds) !== undefined;
	}

	/** A Build in the line that isn't ready and that nobody works on: with its conversation closed, only opening that goes on with it. */
	#cut(state: ProjectState, order: OrderRecord, status: ReadonlyMap<string, string>): boolean {
		const build = finishedBuild(state, order);
		return build !== undefined && goesOn(state, order) && !this.#moving.has(order.id) && !this.#flying.has(order.id) && !status.has(build.thread);
	}

	/** The user pressed Cancel on a merge's wait for the checkout: an open order to merge that Build is canceled; a piece is held. */
	waitCanceled(project: string, buildId: string): void {
		let orders: OrderRecord[];
		try {
			orders = this.#o.store.snapshot(project).orders ?? [];
		} catch {
			return;
		}
		// A whole feature waits under its group's id.
		if (GROUP_ID.test(buildId)) return void this.holdWhole(project, buildId, "You canceled the wait to merge it");
		for (const order of orders) {
			if (order.state !== "open" || !order.merge || order.buildId !== buildId) continue;
			if (order.group !== undefined) this.stop(project, order.id, "You canceled the wait to merge it");
			else this.#end(project, order, "canceled");
		}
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
			const over = !goesOn(state, order);
			if (over) this.#moving.get(order.id)?.stop.abort();
			if (run && (over || lastRecorded(state.builds.find((b) => b.id === run.buildId)!) !== run.head)) run.stop.abort();
		}
		for (const group of state.groups ?? []) {
			const whole = isWhole(state, group);
			if (group.state !== "open" || isHeld(group)) this.#moving.get(group.id)?.stop.abort();
			const run = this.#tests.get(group.id);
			if (run && (!whole || group.feature.head !== run.head)) run.stop.abort();
		}
		for (const [id, mark] of this.#folders) if (mark.project === project && !state.groups?.some((g) => g.id === id && g.state === "open") && !state.orders?.some((o) => o.id === id && o.state === "open" && homeBranch(state, o) !== undefined)) this.#folders.delete(id);
		this.recheck(project);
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
			// Done while its merge_build was in flight and its tests over: the ordered merge, not the user's own Merge. A piece of
			// a large feature is only on the feature's branch: the user hears of the whole.
			else if (order.state === "done" && order.merge && this.#flying.has(order.id) && !this.#tests.has(order.id) && !state.groups?.some((g) => g.id === order.group && g.feature)) this.#o.notify?.(project, nameOf(state, order), "orderMerged");
		}
	}

	/**
	 * The orders a window shows, with their phase (OrderLine.md): stopped ones until the user acts on that plan or
	 * Build; open ones "checks" while the conversation is on it (in the turn that took it while it's due, unless it was given ahead, in the turn
	 * Lokkit woke it for it, or with its approve or merge in flight), "tests" while Lokkit runs the test command, "waits" when it's due and the conversation
	 * isn't live (D10), "next" when it's due and the live conversation hasn't been woken for it yet (D11), else
	 * "open". A finished Build ordered ahead has its place in the line instead while its conversation is open (#place). A
	 * piece (ADR-0049) is "held" while it waits for the user, and "place" while its saved plan waits for a free place. A single
	 * order whose plan or Build is ready is "away" or "dirty" while the project folder isn't ready for it (ADR-0052).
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
			const due = this.#due(project, state, order, status) !== undefined;
			const ready = this.#ready(project, state, order, status) !== undefined;
			const place: Partial<OrderView> = order.state === "open" ? this.#place(state, order, places, status) : {};
			const at = pieceOf(state, order);
			const hold = at && isHeld(at.piece) ? at.piece.hold : undefined;
			// A piece's saved plan that isn't due waits for a place, or else for the project folder: it's checked next.
			const folder = this.#waitsForFolder(state, order, status);
			const saved = at && !due && order.buildId === undefined && this.#saved(state, order, status) !== undefined;
			const phase: OrderPhase = order.state === "stopped" ? "stopped"
				: this.#tests.has(order.id) ? "tests"
				: this.#flying.has(order.id) || (ready && (woken.has(order.id) || (taken.has(order.id) && !givenAhead(order)))) ? "checks"
				: hold ? "held"
				: folder && status.has(order.conversation) ? (folder.branch ? "away" : "dirty")
				: place.phase ? place.phase
				: saved && this.#full(project, state) ? "place"
				: !due && !saved ? "open"
				: status.has(order.conversation) ? "next" : "waits";
			views.push({
				id: order.id, phase, build: order.build, merge: order.merge,
				...(order.planner !== undefined ? { planner: order.planner } : {}), ...(order.plan !== undefined ? { plan: order.plan } : {}),
				...(order.buildId !== undefined ? { buildId: order.buildId } : {}),
				conversation: thread ? conversationName(thread) : "a conversation", conversationId: order.conversation, said: order.said,
				...(order.reason !== undefined ? { reason: order.reason } : {}),
				...(order.state === "stopped" && order.build && order.buildId !== undefined ? { built: true as const } : {}),
				...(phase === place.phase ? place : {}),
				...(phase === "away" || phase === "dirty" || (phase === "open" && order.buildId !== undefined && order.group === undefined && this.#away(state, order)?.branch) ? { branch: this.#folders.get(order.id)!.branch } : {}),
				...(at ? { group: at.group.id, branch: at.group.feature?.branch ?? at.group.baseBranch } : {}), ...(phase === "held" ? { reason: hold!.question ?? hold!.reason } : {}),
			});
		}
		return views;
	}

	/** The open orders for several pieces, each with where its pieces stand (groups.ts). `orders`: what `views` answered. */
	groups(project: string, state: ProjectState, orders: readonly OrderView[]): GroupView[] {
		if (!state.groups?.some((g) => g.state === "open")) return [];
		return groupViews(state, { status: this.#statuses(project), orders, starting: this.#starting, recorded: (thread) => this.#o.store.hasConversation(project, thread), folder: (id) => this.#folders.get(id)?.why.reason, whole: (group) => this.#wholeState(group) });
	}

	/** Where a whole feature is, as `views` says it of an order. Its approved merge takes on what's left after the tests, also once the turn that approved it ended. */
	#wholeState({ id, conversation }: FeatureGroup): WholeView["state"] {
		if (this.#tests.has(id)) return "tests";
		if (this.#flying.has(id)) return this.#acted.has(id) || !this.#checking.get(conversation)?.has(id) ? "merge" : "check";
		if (this.#moving.has(id)) return "update";
		return this.#checking.get(conversation)?.has(id) ? "check" : "next";
	}

	/**
	 * A session's status changed, which saves nothing: a card may show it (a planner asks, a conversation begins its check).
	 * The windows of its project hear of it, once for all that changes at once. A project without an open group sends nothing.
	 * Without `sessionId`, one has just ended, and with it what names its project.
	 */
	moved(sessionId?: string): void {
		for (const project of this.#projects) {
			if (this.#showing.has(project) || !this.#o.push) continue;
			try {
				const groups = this.#o.store.snapshot(project).groups;
				if (!groups?.some((g) => g.state === "open") || (sessionId !== undefined && !this.#statuses(project).has(sessionId))) continue;
			} catch {
				continue;
			}
			this.#showing.add(project);
			setImmediate(() => {
				this.#showing.delete(project);
				if (!this.#quitting) this.#o.push?.(project);
			});
		}
	}

	/** Where a finished Build ordered ahead is in the line, for its window; nothing for any other order, or once it's due. */
	#place(state: ProjectState, order: OrderRecord, places: readonly Place[], status: ReadonlyMap<string, string>): Partial<OrderView> {
		const build = finishedBuild(state, order);
		if (!build || this.#flying.has(order.id)) return {};
		if (!status.has(order.conversation)) return { phase: "waits" };
		const at = places.findIndex((p) => p.id === order.id);
		const branch = build.baseBranch;
		// A paused fix lets the others go ahead: the Build's own words say it's paused.
		if (at < 0) return { phase: "open" };
		if (at > 0) return { phase: at === 1 ? "line" : "behind", branch, after: placeName(state, places[at - 1]!) };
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

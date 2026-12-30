// The user's actions on the project folder's git, from the Git pane: the switch to another branch (ADR-0053) and the
// commit of the files the user ticked (ADR-0054). Every way to do one goes through its one sequence of checks, and one
// runs at a time for each project. Runs no git itself: git.ts does.
//
// Invariant 5: it acts only while it holds the checkout, and looks at everything again once it does, since the
// folder can change while it waits. Invariant 4: it commits only on the user's press, only the files that the
// page showed, and only while they hold what it showed. Invariant 10: the page names a branch and what it has
// seen; the files, the work and the commits are found here. No tool reaches it (invariant 1).
import { buildState, planThreadName, type BuildState } from "../renderer/labels.ts";
import { GitError, gitSays, isAgentSettings, MAX_UNCOMMITTED, type BranchTarget, type Busy, type Git, type RepoSummary, type WayChange } from "./git.ts";
import { currentDraft } from "./groups.ts";
import type { Offers } from "./offers.ts";
import type { CheckoutView, CheckoutWait } from "./policy.ts";
import type { Sessions } from "./sessions.ts";
import { buildViews, featureFor, featureOn, homeBranch, notInMain, offerMessage, StoreError, type OrderRecord, type PieceRecord, type ProjectState, type Store } from "./store.ts";

export interface SwitchRequest extends BranchTarget {
	/** The branch the page showed; null for none. The folder must still be on it. */
	from: string | null;
	/** The user saw the open work and said Switch. */
	yes?: true;
	/** Commit and switch: the message, and the print of the files the user saw. */
	commit?: { message: string; print: string };
}

/** Open work that goes into the branch being left, or that reads the project folder. The page puts it in words. */
export type OpenWork =
	| { kind: "build"; title: string; state: BuildState; done: number; total: number; /** Ordered to be merged when it's done. */ ordered?: true }
	/** Ordered, with no Build yet. `more`: the other such pieces of the same order. `planning`: its planner is at work. */
	| { kind: "ordered"; title: string; more?: number; planning?: true }
	| { kind: "feature"; title: string; merged: number; total: number }
	| { kind: "planner"; title: string };

/** Files that Lokkit can't commit: the first one, and how many there are. */
export interface KeptFiles {
	path: string;
	count: number;
}

/** Why the switch hasn't happened, for the user to decide on. `committed`: the files it committed on the branch being left before it asked. */
export type SwitchAsk = BranchTarget & { committed?: number } & (
	| {
		/** At most MAX_WAY_FILES, the ones Lokkit can't commit first, of `total`. */
		files: WayChange[]; total: number;
		/** Uncommitted files that would come along. */
		others: number;
		ignored?: KeptFiles; settings?: KeptFiles;
		/** What the files hold, for `commit`. Absent when Lokkit can't commit them: one is kept, or no branch is checked out. */
		print?: string;
	}
	| { work: OpenWork[]; along: number }
);

/** `switched` is absent when the folder was there already. `waited`: the answer came after a wait, so the page opens no dialog for it. */
export type SwitchResult =
	| { ok: true; switched?: { along: number; committed?: number } }
	| { ok: false; ask: SwitchAsk; error?: string; waited?: true }
	| { ok: false; error: string; canceled?: true; waited?: true };

/** A switch that waits for the checkout or holds it, for the pane. */
export interface Switching {
	to: string;
	isNew: boolean;
	commits: boolean;
	waits: boolean;
}

/** The files the user ticked, each with the print of what the panel showed, and the branch and commit it showed them on. */
export interface CommitRequest {
	branch: string;
	head: string;
	files: { path: string; print: string }[];
	message: string;
}

/** Why nothing happened, in words that say so. `moved`: the branch or the files are others than the page showed. `waited`: as in SwitchResult. */
export interface Stopped {
	ok: false;
	error: string;
	canceled?: true;
	moved?: true;
	waited?: true;
}

/** `committed`: how many files. */
export type CommitResult = { ok: true; committed: number; waited?: true } | Stopped;

/** A commit that waits for the checkout or holds it, for the pane. `count`: its files. */
export interface Working {
	doing: "commit";
	count: number;
	waits: boolean;
}

export interface GitActionsOptions {
	store: Pick<Store, "snapshot">;
	git: Pick<Git, "summary" | "branches" | "branchTip" | "switchTip" | "cantSwitch" | "inTheWay" | "changesOf" | "printOf" | "fingerprint" | "commitOffer" | "switchTo">;
	offers: Pick<Offers, "whose">;
	sessions: Pick<Sessions, "liveSessions" | "onBranch"> & {
		waitForCheckout(project: string, what: CheckoutWait, owner: number): Promise<(() => void) | undefined>;
		cancelWait(project: string, what: CheckoutWait): boolean;
		checkout(project: string): Pick<CheckoutView, "holder">;
	};
}

export const MAX_WAY_FILES = 50;
const WAIT = { switch: { switch: true }, commit: { commit: true } } as const;
const WAY_CHANGED = "Nothing was committed: files changed since you opened this. Check them, then press Commit and switch again.";
const FILES_CHANGED = "Nothing was committed: files changed since you opened this. Check them, then press Commit again.";
const DOING = { switch: "switching", commit: "committing" } as const;
const UNSURE = "Lokkit couldn't tell whether the commit was made. Check the project folder with git log.";
const unread = (did: string) => `Nothing was ${did}: Lokkit couldn't read the project folder with git.`;
const BUSY: Record<Busy, string> = { merge: "a merge", rebase: "a rebase", "cherry-pick": "a cherry-pick", revert: "a revert" };

const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
const refuse = (error: string) => ({ ok: false as const, error });
/** Nothing stands between the folder and the branch; this many uncommitted files come along. */
type Clear = { along: number };
/** What is in the way, with a print of what those files hold when Lokkit can commit them. */
type Way = Awaited<ReturnType<Git["inTheWay"]>> & { print?: string };

type Kind = keyof typeof WAIT;
/** What runs or waits, from its first check to its end. `asked`: it has asked for the checkout. `waits`: and doesn't have it yet. */
type Running = { asked?: true; waits?: boolean } & ({ kind: "switch"; request: SwitchRequest } | { kind: "commit"; count: number });

export class GitActions {
	readonly #o: GitActionsOptions;
	/** One for each project. */
	readonly #running = new Map<string, Running>();

	constructor(options: GitActionsOptions) {
		this.#o = options;
	}

	/** What waits or runs, once its first checks are done. */
	view(project: string): Switching | Working | undefined {
		const now = this.#running.get(project);
		if (!now?.asked) return undefined;
		const waits = this.#waits(project, now);
		return now.kind === "switch" ? { to: now.request.to, isNew: now.request.how === "new", commits: now.request.commit !== undefined, waits } : { doing: now.kind, count: now.count, waits };
	}

	/** It is told that it has the checkout a moment after the page is. */
	#waits(project: string, { kind, waits }: Running): boolean {
		const holder = this.#o.sessions.checkout(project).holder;
		return waits === true && !(holder !== undefined && "lokkit" in holder && holder.lokkit === kind);
	}

	/** One at a time: why another can't begin now. */
	#taken(project: string): Stopped | undefined {
		const now = this.#running.get(project);
		return now && refuse(this.#waits(project, now) ? `Lokkit is waiting to ${now.kind}. Cancel that first.` : `Lokkit is ${DOING[now.kind]} already.`);
	}

	/** Waits for the checkout and answers how to let go of it, or undefined when that was canceled. */
	async #hold(owner: number, project: string, mine: Running): Promise<(() => void) | undefined> {
		mine.waits = this.#o.sessions.checkout(project).holder !== undefined;
		mine.asked = true;
		const release = await this.#o.sessions.waitForCheckout(project, WAIT[mine.kind], owner);
		mine.waits = false;
		return release;
	}

	/** Commits the files the user ticked, while they hold what the panel showed on that very commit. */
	async commit(owner: number, project: string, request: CommitRequest): Promise<CommitResult> {
		const taken = this.#taken(project);
		if (taken) return taken;
		const mine: Running = { kind: "commit", count: request.files.length };
		this.#running.set(project, mine);
		let release: (() => void) | undefined;
		let waited = {};
		try {
			offerMessage(request.message);
			const first = await this.#cantCommit(project, request);
			if (first) return first;
			const hold = this.#hold(owner, project, mine);
			if (mine.waits) waited = { waited: true };
			release = await hold;
			if (!release) return { ok: false, error: "Canceled.", canceled: true };
			const stop = await this.#cantCommit(project, request);
			if (stop) return { ...stop, ...waited };
			const done = await this.#commitNow(project, request.files.map((file) => file.path), request.message);
			if (done === null) return { ...refuse(FILES_CHANGED), moved: true, ...waited };
			// git can fail, or be ended for taking too long, after it made the commit.
			if ("refused" in done) return { ...refuse((await this.#o.git.summary(project))?.head === request.head ? `Nothing was committed. ${done.refused}` : UNSURE), ...waited };
			return { ok: true, committed: done.files.length, ...waited };
		} catch (error) {
			if (error instanceof StoreError) return refuse(error.message);
			console.error(`lokkit: couldn't commit in the project folder: ${describe(error)}`);
			return { ...refuse(unread("committed")), ...waited };
		} finally {
			// Before the release, which tells the page: by then the commit is over.
			this.#running.delete(project);
			release?.();
		}
	}

	/** Why these files can't be committed as the panel showed them. */
	async #cantCommit(project: string, { branch, head, files }: CommitRequest): Promise<Stopped | undefined> {
		const { git, offers } = this.#o;
		const now = await git.summary(project);
		const stop = stopped(now, branch, "committed");
		if (stop) return stop;
		if (now!.head !== head) return { ...refuse(`Nothing was committed: ${branch} has moved since you opened this. Check the files, then press Commit again.`), moved: true };
		const paths = files.map((file) => file.path);
		const [held, { editing }] = await Promise.all([git.fingerprint(project, paths), offers.whose(project, paths)]);
		const prints = await Promise.all(files.map(async ({ path, print }) => held.has(path) && !isAgentSettings(path) && !editing?.files.has(path) && await git.printOf(project, [path]) === print));
		return prints.every(Boolean) ? undefined : { ...refuse(FILES_CHANGED), moved: true };
	}

	/** Makes the user's commit of exactly these files, which the caller has checked. `null`: none is uncommitted any more. */
	async #commitNow(project: string, paths: readonly string[], message: string): Promise<{ refused: string } | { files: string[]; sha: string } | null> {
		try {
			// No conversation made this commit, so it names none.
			// ponytail: git gets the paths as arguments, so many thousands at once are refused by the system. Upgrade path: --pathspec-from-file.
			return await this.#o.git.commitOffer(project, paths, `${offerMessage(message)}\n`);
		} catch (error) {
			console.error(`lokkit: couldn't commit in the project folder: ${describe(error)}`);
			return { refused: `Lokkit couldn't commit.${error instanceof GitError ? ` git says: ${gitSays(error)}` : ""}` };
		}
	}

	/** Switches the project folder, or says what stands in the way. A pick takes the place of one that waits. */
	async switch(owner: number, project: string, request: SwitchRequest): Promise<SwitchResult> {
		// Only a switch that waits can be ended: one in its first checks, or under way, goes on, and so does anything else.
		if (!(this.#running.get(project)?.kind === "switch" && this.#o.sessions.cancelWait(project, WAIT.switch))) {
			const taken = this.#taken(project);
			if (taken) return taken;
		}
		const mine: Running = { kind: "switch", request };
		this.#running.set(project, mine);
		let release: (() => void) | undefined;
		let waited = false;
		try {
			if (request.commit) offerMessage(request.commit.message);
			// The files of a commit are looked at under the hold alone: the user has just seen them.
			const first = request.commit ? await this.#refusal(project, request) : await this.#check(project, request);
			if (first && "ok" in first) return first;
			const hold = this.#hold(owner, project, mine);
			waited = mine.waits === true;
			release = await hold;
			if (!release) return { ok: false, error: "Canceled.", canceled: true };
			const done = await this.#held(project, request);
			return waited && !done.ok ? { ...done, waited } : done;
		} catch (error) {
			if (error instanceof StoreError) return refuse(error.message);
			console.error(`lokkit: couldn't switch the project folder: ${describe(error)}`);
			return { ...refuse(unread("switched")), ...(waited ? { waited } : {}) };
		} finally {
			// Before the release, which tells the page: by then the switch is over.
			if (this.#running.get(project) === mine) this.#running.delete(project);
			release?.();
		}
	}

	/** Under Lokkit's hold: the commit, if one was asked for, then every check again, then the switch. */
	async #held(project: string, request: SwitchRequest): Promise<SwitchResult> {
		const committed = request.commit ? await this.#commit(project, request, request.commit) : 0;
		if (typeof committed === "object") return committed;
		const { from } = request;
		const before = committed ? `Committed ${counted(committed, "file")} on ${from}. ` : "";
		let look: SwitchResult | Clear;
		try {
			look = await this.#check(project, request, committed);
		} catch (error) {
			if (!committed) throw error;
			console.error(`lokkit: couldn't switch the project folder: ${describe(error)}`);
			look = refuse(unread("switched"));
		}
		if ("ok" in look) return look.ok || "ask" in look ? look : refuse(before + look.error);
		try {
			const done = await this.#o.git.switchTo(project, { to: request.to, how: request.how });
			if (!done.ok) return refuse(before + done.error);
		} catch (error) {
			console.error(`lokkit: couldn't switch the project folder: ${describe(error)}`);
			return refuse(`${before}Lokkit couldn't tell whether git switched to ${request.to}. Check the project folder with git status.`);
		}
		// Before the hold is let go: a conversation that claims the checkout next is told.
		this.#o.sessions.onBranch(project, request.to);
		return { ok: true, switched: { along: look.along, ...(committed ? { committed } : {}) } };
	}

	/** Commits the files in the way, if they are what the user saw. Answers how many, or why it didn't. */
	async #commit(project: string, request: SwitchRequest, { message, print }: NonNullable<SwitchRequest["commit"]>): Promise<number | SwitchResult> {
		const stop = await this.#refusal(project, request);
		if (stop) return stop;
		const way = await this.#way(project, request);
		// Someone committed or removed them meanwhile, so nothing is left to commit.
		if (!way.files.length) return 0;
		if (way.print === undefined || way.print !== print) return { ok: false, ask: await this.#filesAsk(project, request, way), error: WAY_CHANGED };
		const done = await this.#commitNow(project, way.files.map((file) => file.path), message);
		if (done === null) return 0;
		if (!("refused" in done)) return done.files.length;
		const now = await this.#way(project, request);
		return now.files.length ? { ok: false, ask: await this.#filesAsk(project, request, now), error: done.refused } : refuse(`${done.refused} Nothing was switched.`);
	}

	/** What refuses a switch whatever the files and the work are, or says that the folder is there already. */
	async #refusal(project: string, { to, how, from }: SwitchRequest): Promise<SwitchResult | undefined> {
		const { git } = this.#o;
		const now = await git.summary(project);
		if (now && now.branch === to && how !== "new") return { ok: true };
		const stop = stopped(now, from, "switched");
		if (stop) return stop;
		if (how === "new") {
			const create = (await git.branches(project, to))?.create;
			if (create && "refused" in create) return refuse(create.refused);
			if (create && create.name !== to) return refuse("That isn't a name git accepts.");
		} else if (to.startsWith("lokkit/")) return refuse("Lokkit keeps names that start with lokkit/ for itself.");
		if (how !== "here" && await git.branchTip(project, to) !== null) return refuse(`There is already a branch named ${to}.`);
		const cant = await git.cantSwitch(project, { to, how });
		return cant === undefined ? undefined : refuse(cant);
	}

	/** Every check, in the order of the handoff's 5.1: there already, files in the way, open work. */
	async #check(project: string, request: SwitchRequest, committed = 0): Promise<SwitchResult | Clear> {
		const stop = await this.#refusal(project, request);
		if (stop) return stop;
		const way = await this.#way(project, request);
		if (way.files.length) return { ok: false, ask: await this.#filesAsk(project, request, way, committed) };
		const work = request.yes ? [] : openWork(this.#o.store.snapshot(project), this.#o.sessions.liveSessions(project), request.from);
		return work.length ? { ok: false, ask: { ...target(request), ...(committed ? { committed } : {}), work, along: way.others } } : { along: way.others };
	}

	/** A new branch starts at the current commit, so no file is in its way. */
	async #way(project: string, { to, how, from }: SwitchRequest): Promise<Way> {
		const { git } = this.#o;
		if (how === "new") return { files: [], others: (await git.summary(project))?.files ?? 0 };
		const tip = await git.switchTip(project, { to, how });
		if (tip === null) throw new Error("the branch is gone");
		const way = await git.inTheWay(project, tip);
		const can = from !== null && way.files.length > 0 && !way.files.some((file) => file.kept);
		return can ? { ...way, print: await git.printOf(project, way.files.map((file) => file.path)) } : way;
	}

	/** `way` was read before the changes are: what changes in between refuses the commit, and is never committed unseen. */
	async #filesAsk(project: string, request: SwitchRequest, { files, others, print }: Way, committed = 0): Promise<SwitchAsk> {
		const shown = [...files].sort((a, b) => Number(b.kept !== undefined) - Number(a.kept !== undefined)).slice(0, MAX_WAY_FILES);
		const kept = (why: "ignored" | "settings") => {
			const all = files.filter((file) => file.kept === why);
			return all[0] ? { [why]: { path: all[0].path, count: all.length } } : {};
		};
		return { ...target(request), ...(committed ? { committed } : {}), files: await this.#o.git.changesOf(project, shown), total: files.length, others, ...kept("ignored"), ...kept("settings"), ...(print !== undefined ? { print } : {}) };
	}
}

/** The line in the chat of the conversation in view: "You switched to map-tiles. Your 3 uncommitted changes came along." */
export function switchNotice({ to, how, from }: Pick<SwitchRequest, "to" | "how" | "from">, { along, committed }: NonNullable<Extract<SwitchResult, { ok: true }>["switched"]>): string {
	const did = committed ? `You committed ${counted(committed, "file")} on ${from} and switched to ${to}.` : how === "new" ? `You created ${to} and switched to it.` : `You switched to ${to}.`;
	return along === 0 ? did : `${did} Your ${along === 1 ? "uncommitted change" : `${along > MAX_UNCOMMITTED ? `${MAX_UNCOMMITTED}+` : along} uncommitted changes`} came along.`;
}

/** What stands in the way of anything Lokkit could do here, whatever it is: `did` says what it hasn't done. */
function stopped(now: RepoSummary | undefined, from: string | null, did: "switched" | "committed"): Stopped | undefined {
	if (!now) return refuse(unread(did));
	const nothing = `Nothing was ${did}: `;
	if (now.busy) return refuse(`${nothing}${BUSY[now.busy]} is in progress in the project folder. Finish or abort it with git first.`);
	if (now.head === null) return refuse(`${nothing}this project has no commit yet. Make its first commit with git, then ${did === "switched" ? "switch" : "try again"}.`);
	if (now.branch === from) return undefined;
	if (now.branch === null && did !== "switched") return { ...refuse(`${nothing}no branch is checked out in the project folder. Create one here, or switch to one, first.`), moved: true };
	return { ...refuse(`${nothing}the project folder is ${from === null ? `on ${now.branch} now` : `no longer on ${from}`}.`), ...(did === "switched" ? {} : { moved: true as const }) };
}

const target = ({ to, how }: BranchTarget): BranchTarget => ({ to, how });
const describe = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** Not a planner that is done, or whose agent failed. */
const AT_WORK: ReadonlySet<string> = new Set(["starting", "working", "waiting"]);

type Live = Pick<ReturnType<Sessions["liveSessions"]>[number], "thread" | "mode" | "status">;

/**
 * The open work that a switch away from `from` leaves waiting: one row for each piece of work, and none for work of a large
 * feature, which merges in a folder of its own. A planner at work reads the project folder, whatever its branch, so it is
 * listed too, on the row of its order if it has one.
 */
export function openWork(state: ProjectState, sessions: readonly Live[], from: string | null): OpenWork[] {
	const here = from !== null && !featureOn(state, from);
	const orders = (state.orders ?? []).filter((order) => order.state === "open");
	const groups = (state.groups ?? []).filter((group) => group.state === "open" && group.build);
	const planners = new Set(sessions.filter((s) => s.mode === "plan" && AT_WORK.has(s.status) && !featureFor(state, s.thread)).map((s) => s.thread));
	const rows: OpenWork[] = [];
	const planOf = (id: string | undefined) => state.plans.find((plan) => plan.id === id);
	/** What a planner writes, else its own name. */
	const planned = (planner: string | undefined): string => currentDraft(state, planner)?.title ?? planThreadName(state.threads.find((t) => t.id === planner));
	/** Whether one of these planners is at work. Its row says so, and it gets none of its own. */
	const planning = (ids: readonly (string | undefined)[]) => {
		const at = ids.filter((id): id is string => id !== undefined && planners.has(id));
		for (const id of at) planners.delete(id);
		return at.length ? { planning: true as const } : {};
	};
	if (here) {
		for (const build of buildViews(state)) {
			if (build.status !== "active" || build.baseBranch !== from) continue;
			const ordered = orders.some((order) => order.buildId === build.id && order.merge);
			rows.push({ kind: "build", title: planOf(build.plan)?.title ?? "Untitled plan", state: buildState(build, sessions.some((s) => s.thread === build.thread)), done: build.done, total: build.total, ...(ordered ? { ordered: true as const } : {}) });
		}
		const plannerOf = (order: OrderRecord) => order.planner ?? planOf(order.plan)?.thread;
		for (const order of orders) {
			if (order.group !== undefined || !order.build || order.buildId !== undefined || homeBranch(state, order) !== from) continue;
			rows.push({ kind: "ordered", title: planOf(order.plan)?.title ?? planned(order.planner), ...planning([plannerOf(order)]) });
		}
		const orderOf = (piece: PieceRecord) => state.orders?.find((order) => order.id === piece.order);
		for (const group of groups) {
			if (group.baseBranch !== from) continue;
			const pieces = group.pieces.filter((piece) => !piece.dropped);
			if (notInMain(group)) {
				const merged = pieces.filter((piece) => state.builds.some((b) => b.id === orderOf(piece)?.buildId && b.mergeCommit !== undefined)).length;
				rows.push({ kind: "feature", title: group.feature.title, merged, total: pieces.length });
				continue;
			}
			const open = pieces.filter((piece) => {
				const order = orderOf(piece);
				return order === undefined || (order.state === "open" && order.buildId === undefined);
			});
			if (!open[0]) continue;
			const ids = open.map((piece) => {
				const order = orderOf(piece);
				return order ? plannerOf(order) : piece.planner ?? planOf(piece.plan)?.thread;
			});
			rows.push({ kind: "ordered", title: open[0].title, ...(open.length > 1 ? { more: open.length - 1 } : {}), ...planning(ids) });
		}
	}
	return [...rows, ...[...planners].map((planner): OpenWork => ({ kind: "planner", title: planned(planner) }))];
}

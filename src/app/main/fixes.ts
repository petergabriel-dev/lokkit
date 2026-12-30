// A clashing pull that a conversation merges (ADR-0055): one for each project, in a folder of its own under Lokkit's
// worktrees, on Lokkit's own branch. The record is saved before the folder is made, and again at each step, so that a
// restart finds everything. The user's branch moves only at the click on the card, through GitActions. git.ts runs git.
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { conversationName } from "../renderer/labels.ts";
import type { FixSides, Git } from "./git.ts";
import { checkWorktree, type GitFixResult } from "./policy.ts";
import type { Sessions } from "./sessions.ts";
import { MAX_FIX_FILES, projectKey, StoreError, type FixRecord, type Store } from "./store.ts";

export interface FixesOptions {
	store: Pick<Store, "snapshot" | "addFix" | "changeFix" | "forgetFix" | "appendConversation">;
	git: Pick<Git, "startFix" | "lookAtFix" | "commitFix" | "filesOfFix" | "dropFix" | "contains">;
	sessions: Pick<Sessions, "liveSessions" | "live" | "postFix">;
	/** Lokkit's worktrees; `temps` is for tests. */
	root: string;
	temps?: readonly string[];
}

type Answer = { ok: true; text: string } | { ok: false; error: string };
type Ready = FixRecord & { start: string; gitDir: string; commit: string };

export const FIX_CUT_OFF = "Lokkit closed before the two versions were merged. Nothing was changed on main. Ask again to start over.";
export const NO_FIX = "There is no merge to finish. Nothing was changed.";
const refuse = (error: string) => ({ ok: false as const, error });
const isOpen = (fix: FixRecord): boolean => fix.state === "merging" || fix.state === "ready";
const listed = (files: readonly string[], most = 10): string => files.length > most ? `${files.slice(0, most).join(", ")} and ${files.length - most} more` : files.join(", ");

export class Fixes {
	readonly #o: FixesOptions;
	/** What a crash or a quit left of each project's fixes is settled once, before anything else of them. */
	readonly #opened = new Map<string, Promise<void>>();
	/** Fixes that a call works on, by id: a click and the agent never do at once. */
	readonly #busy = new Set<string>();
	#quitting = false;

	constructor(options: FixesOptions) {
		this.#o = options;
	}

	/** The one that isn't over. */
	current(project: string): FixRecord | undefined {
		return this.#o.store.snapshot(project).fixes?.find(isOpen);
	}

	/**
	 * The project was opened: a finished fix keeps its card, one whose commit is in the branch already was committed, and an unfinished
	 * one is over, because the turn that worked on it is. Then what is left of those that ended goes.
	 */
	opened(project: string): Promise<void> {
		let done = this.#opened.get(project);
		if (!done) this.#opened.set(project, done = this.#settle(project).catch((error) => console.error(`lokkit: couldn't look at a merge that was under way: ${describe(error)}`)));
		return done;
	}

	async #settle(project: string): Promise<void> {
		const { store, git } = this.#o;
		const fix = this.current(project);
		if (fix?.state === "merging") {
			store.changeFix(project, fix.id, { state: "thrownAway" });
			store.appendConversation(project, fix.conversation, { type: "notice", id: `fix-${fix.id}`, level: "info", text: FIX_CUT_OFF.replace("main", () => fix.branch) });
		} else if (fix && await git.contains(project, `refs/heads/${fix.branch}`, fix.commit!)) store.changeFix(project, fix.id, { state: "committed" });
		for (const { id, state, worktree } of store.snapshot(project).fixes ?? []) if (worktree !== undefined && !isOpen({ state } as FixRecord)) await this.#clear(project, id);
	}

	/** Starts one for a conversation whose message asked for it. Another one that nobody works on any more goes first. */
	async start(conversation: string, project: string, { branch, remote, ...sides }: FixSides & { branch: string; remote: string }): Promise<Answer & { id?: string }> {
		await this.opened(project);
		const { store, git, sessions } = this.#o;
		const before = this.current(project);
		if (before) {
			const own = before.conversation === conversation;
			const name = own ? "this conversation" : this.#nameOf(project, before.conversation);
			if (before.state === "ready") return refuse(`Nothing was changed: the merge that ${name} made waits for the user's click on its card. They commit it or throw it away first.`);
			if (this.#busy.has(before.id) || (!own && this.#inTurn(project, before.conversation))) return refuse(`Nothing was changed: ${name} is merging the two versions already.`);
			await this.end(project, before.id, "thrownAway");
		}
		// No await from here until it is saved: another call finds it.
		if (this.current(project)) return refuse("Nothing was changed: another conversation is merging the two versions already.");
		const id = `pull-${randomBytes(6).toString("hex")}`;
		const worktree = join(realpathOf(this.#o.root), projectKey(project), id);
		store.addFix(project, { id, conversation, branch, remote, ...sides, worktree });
		this.#busy.add(id);
		let answer: Answer;
		try {
			await mkdir(dirname(worktree), { recursive: true, mode: 0o700 });
			const made = await git.startFix(project, worktree, sides);
			if (made.ok && made.files.length > MAX_FIX_FILES) answer = refuse(`Nothing was changed: more than ${MAX_FIX_FILES} files clash, too many to merge here. To merge the two versions yourself, run git pull in Terminal.`);
			else if (made.ok) {
				this.#checked(project, { id, worktree });
				store.changeFix(project, id, { gitDir: made.tree.gitDir, start: made.start, files: made.files });
				answer = { ok: true, text: startedText(branch, remote, worktree, made.files) };
			} else answer = refuse(`Nothing was changed. ${made.error}`);
		} catch (error) {
			console.error(`lokkit: couldn't start merging the two versions: ${describe(error)}`);
			answer = refuse("Nothing was changed: Lokkit couldn't start merging the two versions.");
		} finally {
			this.#busy.delete(id);
		}
		// Closed meanwhile: `closed` left it to this.
		if (answer.ok && !sessions.live(conversation)) answer = refuse("Nothing was changed: the conversation closed.");
		if (!answer.ok) await this.end(project, id, "thrownAway");
		return answer.ok ? { ...answer, id } : answer;
	}

	/** The conversation says that its merge is done. What passes becomes one commit, and a card for exactly that one: an earlier card is over. */
	async finish(conversation: string, project: string, kept: readonly string[]): Promise<Answer> {
		await this.opened(project);
		const { store, git, sessions } = this.#o;
		const fix = this.current(project);
		if (!fix || fix.conversation !== conversation) return refuse(NO_FIX);
		if (this.#busy.has(fix.id)) return refuse(fix.state === "ready" ? "The user has just answered the card, so nothing was changed. End your turn." : "Lokkit is still at work on this merge. Try again.");
		const { branch, remote, files, start, gitDir, worktree } = fix;
		if (!files || !start || !gitDir || !worktree) return refuse(NO_FIX);
		const strange = kept.filter((path) => !files.includes(path));
		if (strange.length) return refuse(`Not finished: ${listed(strange)} ${strange.length > 1 ? "aren't among the files" : "isn't one of the files"} that clash.`);
		this.#busy.add(fix.id);
		try {
			this.#checked(project, { id: fix.id, worktree });
			const tree = { worktree, gitDir, branch: `lokkit/${fix.id}` };
			const work = { ours: fix.ours, theirs: fix.theirs, start, files };
			const look = await git.lookAtFix(tree, work, kept);
			const left = [
				...(look.markers.length ? [`${listed(look.markers)} still ${look.markers.length > 1 ? "have" : "has"} conflict markers.`] : []),
				...(look.undecided.length ? [`Nobody has decided about ${listed(look.undecided)}: git left ${look.undecided.length > 1 ? "them" : "it"} with no marker. Edit or delete each one, or name it in files if it should stay as it is.`] : []),
			];
			if (left.length) return refuse(`Not finished, and nothing was changed on ${branch}. ${left.join(" ")}`);
			const commit = await git.commitFix(tree, work, look, `Merge ${branch} from ${remote}\n\nLokkit-Conversation: ${conversation}\n`);
			// The card first: a merge whose card nobody has isn't finished.
			const card = sessions.postFix(conversation, fix.id);
			if (card === undefined) return refuse("Not finished: the conversation closed.");
			store.changeFix(project, fix.id, { state: "ready", commit, card });
			return { ok: true, text: `The user sees a card with the merged files, and commits them to ${branch} or throws them away. Nothing is on ${branch} before that. End your turn.` };
		} catch (error) {
			console.error(`lokkit: couldn't finish merging the two versions: ${describe(error)}`);
			return refuse(`Not finished: Lokkit couldn't read ${worktree} or commit there. Nothing was changed on ${branch}.`);
		} finally {
			this.#busy.delete(fix.id);
		}
	}

	/** The user's one click on the newest card of a finished fix, for the caller to carry out; undefined for any other card. A second click gets nothing until `release`. */
	async take(project: string, card: string): Promise<Ready | undefined> {
		await this.opened(project);
		const fix = this.current(project);
		if (fix?.state !== "ready" || fix.card !== card || this.#busy.has(fix.id)) return undefined;
		this.#busy.add(fix.id);
		return fix as Ready;
	}

	/** Nothing was changed: its card takes a click again. */
	release(id: string): void {
		this.#busy.delete(id);
	}

	/** It is over: saved first, so that a crash can't bring it back, then its folder and its branch go. */
	async end(project: string, id: string, state: "committed" | "thrownAway"): Promise<void> {
		try {
			this.#o.store.changeFix(project, id, { state });
		} finally {
			// Not saved: its card takes a click again.
			this.#busy.delete(id);
		}
		await this.#clear(project, id);
	}

	/** The files on the card, with what was changed by hand. Only for the newest card while it waits. */
	async files(project: string, card: string): Promise<GitFixResult> {
		await this.opened(project);
		const fix = this.current(project);
		if (fix?.state !== "ready" || fix.card !== card) return refuse("This merge is no longer kept.");
		const { ours, theirs, start, files, commit } = fix as Ready & { files: string[] };
		return { ok: true, ...await this.#o.git.filesOfFix(project, { ours, theirs, start, files }, commit) };
	}

	/** The conversation closed: what it hadn't finished goes. A finished one waits for its click. */
	closed(conversation: string): void {
		if (this.#quitting) return;
		for (const project of this.#opened.keys()) {
			try {
				const fix = this.current(project);
				if (fix?.state !== "merging" || fix.conversation !== conversation || this.#busy.has(fix.id)) continue;
				void this.end(project, fix.id, "thrownAway").catch((error) => console.error(`lokkit: couldn't throw a merge away: ${describe(error)}`));
			} catch (error) {
				console.error(`lokkit: couldn't look at a merge that was under way: ${describe(error)}`);
			}
		}
	}

	/** Lokkit quits and closes every conversation: the next start settles what is under way, and says so in the chat. */
	quit(): void {
		this.#quitting = true;
	}

	/** Removes what an ended fix left on the disk and in git, then forgets where that was. What can't go now is tried again when the project opens. */
	async #clear(project: string, id: string): Promise<void> {
		const { store, git } = this.#o;
		const fix = store.snapshot(project).fixes?.find((one) => one.id === id);
		if (fix?.worktree === undefined) return;
		try {
			// Nothing at its place: only git's own record of it is left.
			if (stands(fix.worktree)) this.#checked(project, { id, worktree: fix.worktree });
			else if (fix.worktree !== join(realpathOf(this.#o.root), projectKey(project), id)) throw new Error(`${fix.worktree} isn't where Lokkit keeps this project's worktrees`);
			await git.dropFix(project, fix.worktree);
			store.forgetFix(project, id);
		} catch (error) {
			console.error(`lokkit: couldn't remove the folder of a merge: ${describe(error)}`);
		}
	}

	/** The folder is this fix's own, where Lokkit makes it, as a Build's is checked. Throws otherwise. */
	#checked(project: string, { id, worktree }: { id: string; worktree: string }): void {
		const checked = checkWorktree(worktree, this.#o.root, this.#o.temps);
		if (!checked.ok) throw new Error(checked.message);
		if (checked.path !== worktree || basename(worktree) !== id || basename(dirname(worktree)) !== projectKey(project)) throw new Error(`Lokkit won't work in ${worktree}: it isn't the folder of this merge.`);
	}

	#nameOf(project: string, thread: string): string {
		const found = this.#o.store.snapshot(project).threads.find((one) => one.id === thread);
		return found ? conversationName(found) : "another conversation";
	}

	#inTurn(project: string, thread: string): boolean {
		return this.#o.sessions.liveSessions(project).some((session) => session.thread === thread && (session.status === "working" || session.status === "waiting"));
	}
}

const describe = (error: unknown): string => error instanceof StoreError || error instanceof Error ? error.message : String(error);
const stands = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
/** Lokkit's folder of worktrees may not be there yet. */
const realpathOf = (root: string): string => existsSync(root) ? realpathSync.native(root) : root;

/** What the conversation works by. Paths are data. */
function startedText(branch: string, remote: string, folder: string, files: readonly string[]): string {
	return [
		`Nothing is changed on ${branch} yet. Lokkit started merging the two versions in a folder of their own: ${folder}`,
		`Both sides changed these files: ${listed(files, 200)}`,
		`Edit only these files, only in that folder, never in the project folder, and run no git command that changes anything. "HEAD" is ${branch} here, the other side is ${remote}'s.`,
		"Keep what both versions are for, and leave no conflict marker. A file without markers, such as a binary one or one that a side deleted, is as git left it: change or delete it, or name it in files when it should stay.",
		"Then call git with action fixed. Lokkit checks the files and shows the user a card; nothing is committed before their click.",
	].join("\n");
}

// Builds: starting one for an approved plan, committing each task its agent signals done, and
// discarding one (M4a; ADR-0004, ADR-0016). No Electron, so tests run it under plain Node.
//
// Only the main process calls start and discard, after the user confirms in a native dialog
// (invariant 1): no MCP tool reaches them. A Build's worktree is made only at
// <worktrees root>/<project key>/<build id>, and discard removes only that recorded folder, checked
// again, through `git worktree remove`: never by deleting files itself (invariant 3).
//
// Merge is the only path to the base branch (invariant 4). Only the main process calls it, after the
// user confirms, with the head the user reviewed: a Build that changed since, isn't ready, has
// uncommitted work, or would conflict is refused, and a refusal changes nothing.
//
// The done signals are what an agent's tools reach. The agent never commits (invariant 4): it says a
// task is done, and Lokkit commits the worktree on the Build's own branch and ticks the task. One
// signal at a time per Build, the tracker's next task only, and only while the branch is where
// Lokkit left it.
//
// Before a merge ordered ahead, Lokkit brings the Build up to date with its base branch (ADR-0048):
// update merges that branch into the Build's own, in its worktree and only while its session is closed
// (invariant 5). What it is about to do is saved before git runs. Without a conflict Lokkit commits the
// merge; with one, the Build's agent fixes the files and changes_done commits them, still a merge.
//
// The pieces of a large feature start from that feature's own branch and merge into it, in a folder of the feature's own
// beside the Builds' (ADR-0050). #target says which: the project folder isn't touched then. Everything Lokkit does in a
// feature's folder is in one queue, and #ready comes first: files Lokkit didn't write are put aside, never deleted.
// bringIn takes the branch the feature goes into into the feature's own. A conflict is never fixed in that folder: the merged
// piece that wrote the code is open again in its own (#reopen), and its fix comes in as any piece does.
//
// A Build's agent can propose a change to its plan (M4b; ADR-0018); while one waits, the done signals
// are refused. A planner saves the revision. Only the main process switches the Build to it, after
// the user confirms what the preflight shows (invariant 1).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, mkdir, realpath } from "node:fs/promises";
import { constants } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { check as checkDocs, DocsWriteError, rebuildIndex, update as updateDocs, type Finding } from "../../docs/docs.ts";
import { DECISIONS_DIR, DECISIONS_INDEX, DOCS_DIR } from "../../docs/format.ts";
import { GitError, type BuildTree, type Git, type Where } from "./git.ts";
import { BUILD_ID, buildCap, checkWorktree, childEnv, FEATURE_BRANCH, pickBin, type Cli, type ModelOption, type StoreResult } from "./policy.ts";
import { isWhole } from "./groups.ts";
import type { NotifyKind } from "./notify.ts";
import type { PlanTask } from "./plans.ts";
import { featureFor, featureOf, featureOn, lastRecorded, startOf, MAX_ORDER_REASON, MAX_SUMMARY, MAX_UPDATE_FILES, PLAN_CHANGE_WAITING, projectKey, type BuildRecord, type Feature, type FeatureGroup, type Store, type ThreadRecord, type Tracker } from "./store.ts";

export const SETUP_TIMEOUT_MS = 10 * 60_000;
/** How long a project's test command may run before a merge ordered ahead: the stop reason names it. */
export const TEST_TIMEOUT_MS = 10 * 60_000;
/** How much of the setup or test command's output is kept: its last 4 KiB. */
export const SETUP_TAIL_BYTES = 4096;

export interface BuildsOptions {
	store: Store;
	git: Git;
	/** The app's environment: PATH and the LOKKIT_<CLI>_BIN overrides find the CLIs. */
	env: Readonly<Record<string, string | undefined>>;
	/** Where worktrees go: worktreesRoot(home). */
	root: string;
	/** For tests only: the temp folders checkWorktree refuses. */
	temps?: readonly string[];
	/** For tests only. */
	setupTimeoutMs?: number;
	/** For tests only. */
	testTimeoutMs?: number;
	/** For tests only: REVIEW_DIFF_CAP. */
	reviewDiffCap?: number;
	/**
	 * A Build's own state changed in a way the user may want to know about (notify.ts): it needs them,
	 * it's ready to review, or it proposes a plan change. Called after the store write; a throw is
	 * caught here and never reaches the Build.
	 */
	onBuildEvent?(project: string, build: string, kind: NotifyKind): void;
	/** Why the login shell's PATH couldn't be read at start, for a CLI that isn't found (M6). */
	pathNote?: () => string | undefined;
}

/** What the Approve confirmation shows. Reading it changes nothing. */
export interface StartPreflight {
	plan: { id: string; title: string; taskCount: number };
	cli: Cli;
	/** The id the Build will have. */
	build: string;
	baseBranch: string;
	baseSha: string;
	worktree: string;
	/** Runs in the new worktree, outside any sandbox, before the agent starts. */
	setupCommand?: string;
	/** Tracked files with uncommitted changes in the project. They won't be in the Build. */
	uncommitted: string[];
	/** The model chosen beside Approve Build, from the agent's saved list (M8b); none: the agent's default. */
	model?: { id: string; label: string };
	effort?: string;
}

/** A Build's model and effort as the window asked for them. */
export interface BuildChoice {
	/** M9b: the agent the user chose beside Approve Build; none: the planner's request, else the planner's own agent. */
	cli?: Cli;
	model?: string;
	effort?: string;
	/** ADR-0049: the branch a piece's Build must start from. With it, a refusal that only has to wait says so (StartWait). */
	branch?: string;
}

export type SetupResult = NonNullable<BuildRecord["setup"]>;

/**
 * How a run of the project's test command ended. `failed`: anything but exit code 0, with the order's stop reason and
 * the end of the output. `stopped`: the order ended, or the Build was merged, discarded or sent back. `quit`: Lokkit quits.
 */
export type TestRun = { how: "passed" | "stopped" | "quit" } | { how: "failed"; reason: string; tail: string };

/**
 * How bringing a Build up to date ended (ADR-0048). `current`: it holds the branch's last commit, at `head`, and the setup
 * command isn't due. `conflict`: recorded, for the Build's agent to fix. `failed` with the order's stop reason. `stopped`:
 * the order ended, or the Build was merged, discarded or sent back. `quit`: Lokkit quits.
 */
export type UpdateResult = { how: "current"; head: string } | { how: "conflict" | "stopped" | "quit" } | { how: "failed"; reason: string };

/**
 * What bringIn came to. `current`: the feature's branch at `head` holds its base branch's last commit. `apart`: they don't
 * merge by themselves, and nothing changed. `conflict`: the merged piece with this Build is open again to fix it. The rest
 * as an update's, or the feature's folder isn't ready. `putAside`: as a merge's.
 */
export type BroughtIn = ({ how: "current"; head: string } | { how: "apart" | "stopped" | "quit" } | { how: "conflict"; build: string } | { how: "failed"; reason: string } | { how: "folder"; folder: FolderTrouble }) & { putAside?: string[] };

/** What a whole large feature's own steps came to when they can't go on now (ADR-0050): `folder` isn't ready, and it is the one with `branch` checked out. */
export interface WholeWait {
	folder: FolderTrouble;
	branch: string;
}
/** A command in the feature's folder, as a TestRun, or that folder isn't ready. */
export type WholeRun = (TestRun | ({ how: "folder" } & WholeWait)) & { putAside?: string[] };
/** `moved`: the branch it goes into has moved, so what was checked isn't what would be merged. */
export type WholeRefused = { ok: false; error: string; moved?: true; wait?: WholeWait };

export const ALL_DONE = "Every task is committed. Tell the user the Build is ready for review in Lokkit.";
const CARRIES_ON = "Lokkit carries on from here, and the conversation that ordered the merge checks it: end your turn.";
export const SUBJECT_CHARS = 72;

/** What a task_done signal gives back. */
export interface TaskDone {
	/** The commit Lokkit made for the task, or made earlier when the signal is a repeat. */
	commit: string;
	/** The task was already committed; nothing new was. */
	repeated: boolean;
	next?: { id: string; title: string };
	/** Every task is committed and no change request is waiting. */
	ready: boolean;
	/** Agent settings files that changed in the worktree and were left out of the commit. */
	left: string[];
	message: string;
}

/** The most diff text one review carries, over all its commits. Past it, a commit's diff is left out and marked. */
export const REVIEW_DIFF_CAP = 2 * 1024 * 1024;

export interface ReviewCommit {
	sha: string;
	/** The commit's subject: the task's title, or the summary of the changes. */
	title: string;
	/** `update`: Lokkit brought the Build up to date, and `diff` is only what was changed by hand (ADR-0048). */
	kind: "task" | "changes" | "update";
	/** An update that had a conflict. */
	conflict?: true;
	/** git couldn't show what was changed by hand, so an empty `diff` says nothing. */
	unread?: true;
	files: { status: string; path: string }[];
	diff: string;
	/** The diff was cut, or left out, at a size cap. */
	truncated: boolean;
}

/** Whether the Build can be merged now and how, or why not. */
/** The decisions folder, and its index: the one file a merge may resolve by rebuilding it (ADR-0009). */
const DECISIONS = `${DOCS_DIR}/${DECISIONS_DIR}`;
export const GENERATED_INDEX = `${DECISIONS}/${DECISIONS_INDEX}`;

/**
 * How a Build would merge, or why it can't. `regenerate`: it conflicts only in the decisions index,
 * which Lokkit rebuilds. `duplicateAdrs`: decision numbers two record files would share afterwards,
 * a warning, never a refusal.
 */
/** M10c: `uncommitted`: refused for changes in the checkout, so the review lists the open commit offers. */
/** M10c: the merge refused for uncommitted changes in the checkout; the review lists the open commit offers under it. */
export const UNCOMMITTED_REFUSAL = "Merge refused. Nothing was changed. The checkout has changes that aren't committed. Commit them here or in each conversation, or with git, then merge again.";

export type MergeState = { kind: "ff" | "merge"; regenerate: boolean; duplicateAdrs: string[] } | { refused: string; files?: string[]; uncommitted?: true; moved?: true; folder?: FolderTrouble };

/**
 * ADR-0049: the project folder isn't ready, which says nothing about a piece's code: its order waits instead of stopping.
 * In the group card's words. `branch`: it's on another branch, so no Build starts from it either.
 */
export interface FolderTrouble {
	reason: string;
	branch?: true;
}
/** Why an ordered Build can't start yet: every place for a Build is taken, or the project folder isn't ready. */
export interface StartWait {
	full?: true;
	folder?: FolderTrouble;
}

/** A large feature's branch and folder as Lokkit made them, for the store to record under `id`, or to take back (ADR-0050). */
export interface MadeFeature {
	id: string;
	/** The branch the project folder is on, which the feature goes into in the end. */
	baseBranch: string;
	feature: Omit<Feature, "title" | "head" | "pending" | "mergeCommit">;
}

/** Where a Build's base branch is checked out: its feature's own folder, else the project folder. */
interface Target {
	/** For git. While the feature's folder is missing, the project's repository: then only branches are read. */
	at: Where;
	folder: string;
	group?: FeatureGroup;
}

/** What a merge answers. `putAside`: files in the feature's folder that Lokkit didn't write, which are in git's stash now. */
export type Merged = StoreResult<{ build: BuildRecord; kind: "ff" | "merge"; commit: string; warnings: string[] }>
	& { files?: string[]; uncommitted?: true; moved?: true; folder?: FolderTrouble; putAside?: string[] };
class NotYet extends Error {
	readonly wait: StartWait;
	constructor(message: string, wait: StartWait) {
		super(message);
		this.wait = wait;
	}
}

/** What the user reviews before merging: the Build's branch as it is now. */
export interface BuildReview {
	/** The branch head this review shows. A merge is of this commit or it's refused. */
	head: string;
	title: string;
	baseBranch: string;
	branch: string;
	/** The base branch has commits the Build doesn't: Lokkit would make a merge commit. */
	baseMoved: boolean;
	commits: ReviewCommit[];
	/** Changes in the worktree that aren't committed. They block the merge. None are listed while an update waits: they're the merge's. */
	uncommitted: string[];
	/** An update waits (ADR-0048): the files that conflict, or none while Lokkit is at it. */
	updating?: { files: string[] };
	/** Agent settings files changed in the worktree. Lokkit never commits them, and they don't block the merge. */
	leftOut: string[];
	docs: { errors: Finding[]; warnings: Finding[] };
	setup?: SetupResult;
	merge: MergeState;
}

/** What the Merge confirmation shows. */
export interface MergePreflight {
	title: string;
	baseBranch: string;
	commits: number;
	kind: "ff" | "merge";
	head: string;
	/** Lokkit rebuilds the decisions index, the merge's only conflict. */
	regenerate: boolean;
	/** Decision numbers that would exist twice after the merge. */
	duplicateAdrs: string[];
}

/** What a changes_done signal gives back: the follow-up commit, or none when nothing had changed. */
/** The most task titles a revision's preflight names in each list; the counts are always whole. */
export const MAX_PREFLIGHT_NAMES = 20;

export interface TaskNames {
	count: number;
	/** At most MAX_PREFLIGHT_NAMES, in plan order. */
	titles: string[];
}

/** What the user approves when a revision replaces a Build's plan: both plans, and the tasks kept, added and removed. */
export interface RevisionPreflight {
	buildId: string;
	from: { id: string; title: string };
	to: { id: string; title: string };
	/** Finished tasks: they carry over with their commits. */
	done: number;
	kept: TaskNames;
	added: TaskNames;
	removed: TaskNames;
}

export interface ChangesDone {
	committed: boolean;
	commit?: string;
	left: string[];
	message: string;
}

export class Builds {
	readonly #o: BuildsOptions;
	/** The last signal queued for each Build, so the next one waits for it (invariant 5). */
	readonly #chains = new Map<string, Promise<unknown>>();
	/** Runs of the project's test or setup command in finished Builds, as #chains is keyed: what ends one, and when its processes are gone. */
	readonly #tests = new Map<string, { stop: AbortController; done: Promise<unknown> }>();
	#closing = false;
	/** Starts past their last cap check and not yet recorded or failed, by project: they count as open. */
	readonly #starting = new Map<string, number>();

	constructor(options: BuildsOptions) {
		this.#o = options;
	}

	/** Whether `planId` can be built now, and what the user is about to approve. */
	async preflight(project: string, planId: string, choice: BuildChoice = {}): Promise<StoreResult<{ preflight: StartPreflight }> & StartWait> {
		try {
			return { ok: true, preflight: await this.#preflight(project, planId, undefined, choice) };
		} catch (error) {
			return { ...refusal(error), ...(error instanceof NotYet ? error.wait : {}) };
		}
	}

	/**
	 * Starts a Build of `planId`: a worktree on the new branch `lokkit/<id>` at the project's HEAD,
	 * the setup command if the project has one, then the Build's record. `buildId` is the id the
	 * confirmation showed. A failure before the record is written removes the worktree and branch.
	 */
	async start(project: string, planId: string, buildId?: string, choice: BuildChoice = {}): Promise<StoreResult<{ build: BuildRecord; thread: ThreadRecord }> & StartWait> {
		const { store, git } = this.#o;
		let made: { path: string; branch: string } | undefined;
		let reserved = false;
		try {
			const pre = await this.#preflight(project, planId, buildId, choice);
			await mkdir(join(pre.worktree, ".."), { recursive: true, mode: 0o700 });
			// Something already at the Build's path isn't this call's to use, or to remove afterwards.
			if (await exists(pre.worktree)) throw new Error(`Lokkit can't start this Build: ${pre.worktree} already exists.`);
			// The cap again, since the confirmation was shown: checked and held with no await between, so
			// two starts can't both take the last place. Held until this call records its Build or fails.
			this.#capCheck(project, choice.branch !== undefined);
			this.#starting.set(project, (this.#starting.get(project) ?? 0) + 1);
			reserved = true;
			// Set before git runs: a failed `worktree add` can leave part of what it was making.
			made = { path: pre.worktree, branch: `lokkit/${pre.build}` };
			// The git directory is read here, once, before the setup command or any agent runs there.
			const tree = await git.addWorktree(project, made.path, made.branch, pre.baseSha);
			const checked = checkWorktree(tree.worktree, this.#o.root, this.#o.temps);
			if (!checked.ok) throw new Error(checked.message);
			if (checked.path !== await this.#expected(project, pre.build)) throw new Error(`Lokkit can't use ${checked.path} as a Build worktree: it isn't where Lokkit keeps this project's.`);
			const setup = pre.setupCommand === undefined ? undefined : await runSetup(pre.setupCommand, project, checked.path, this.#o.env, this.#o.setupTimeoutMs ?? SETUP_TIMEOUT_MS);
			const created = store.createBuild(project, {
				id: pre.build, plan: pre.plan.id, cli: pre.cli, baseBranch: pre.baseBranch, baseSha: pre.baseSha, worktree: checked.path, gitDir: tree.gitDir, ...(setup ? { setup } : {}),
				...(pre.model ? { model: pre.model.id } : {}), ...(pre.effort !== undefined ? { effort: pre.effort } : {}),
			});
			return { ok: true, ...created };
		} catch (error) {
			if (made) await this.#removeMade(project, made.path, made.branch);
			return { ...refusal(error), ...(error instanceof NotYet ? error.wait : {}) };
		} finally {
			if (reserved) this.#starting.set(project, this.#starting.get(project)! - 1);
		}
	}

	/** Refuses while MAX_OPEN_BUILDS of the project's Builds are open, counting starts under way. One pass over the store, no git. */
	#capCheck(project: string, waits: boolean): void {
		const cap = this.#cap(project);
		if (cap) throw waits ? new NotYet(cap, { full: true }) : new Error(cap);
	}

	#cap(project: string): string | undefined {
		return buildCap(this.#o.store.snapshot(project).builds, this.#starting.get(project) ?? 0);
	}

	/** Whether a Build of this project can't start now for want of a place. */
	full(project: string): boolean {
		return this.#cap(project) !== undefined;
	}

	// ── Large features (ADR-0050) ──

	/** Whether a large feature can start here on the new branch `name`: the branch it goes into, or why not. Changes nothing. */
	async featurePreflight(project: string, name: string): Promise<StoreResult<{ baseBranch: string }>> {
		try {
			return { ok: true, baseBranch: (await this.#newFeature(project, name)).branch };
		} catch (error) {
			return refusal(error);
		}
	}

	async #newFeature(project: string, name: string): Promise<{ branch: string; head: string }> {
		const { git } = this.#o;
		if (typeof name !== "string" || !FEATURE_BRANCH.test(name)) throw new Error("A feature's branch has a name of 1 to 40 letters a to z, digits and -, which starts with a letter.");
		const repo = await git.repoState(project);
		if (!repo.ok) throw new Error("The project folder isn't the top of a git repository, so Lokkit can't give the feature a branch.");
		if (repo.branch === null) throw new Error("The project isn't on a branch, so the feature has none to go into. Check out a branch.");
		if (repo.head === null) throw new Error("This repository has no commit yet. Make a first commit.");
		if (!repo.identity) throw new Error("git has no user.name and user.email for this project, so Lokkit can't commit. Set them with `git config`.");
		if (await git.nameTaken(project, name)) throw new Error(`git already has something called ${name}, or a branch below it. The feature's branch needs another name.`);
		return { branch: repo.branch, head: repo.head };
	}

	/** Makes a new feature's branch and folder at the project's HEAD. A failure removes only what this call made. The caller records them, or takes them back. */
	async makeFeature(project: string, name: string): Promise<StoreResult<{ made: MadeFeature }>> {
		const { store, git } = this.#o;
		let made: { path: string; name: string } | undefined;
		try {
			const base = await this.#newFeature(project, name);
			let id: string;
			do id = `g-${randomBytes(6).toString("hex")}`; while (store.snapshot(project).groups?.some((g) => g.id === id));
			const path = await this.#expected(project, id);
			await mkdir(join(path, ".."), { recursive: true, mode: 0o700 });
			if (await exists(path)) throw new Error(`Lokkit can't start this feature: ${path} already exists.`);
			made = { path, name };
			const tree = await git.addWorktree(project, path, name, base.head).catch((error: unknown) => {
				// git makes the branch first: one that came after the check above isn't this call's to remove.
				if (error instanceof GitError && /already exists/.test(error.stderr)) made = undefined;
				throw new Error(`git can't make the branch ${name}: ${error instanceof Error ? error.message : String(error)}`);
			});
			const checked = checkWorktree(tree.worktree, this.#o.root, this.#o.temps);
			if (!checked.ok) throw new Error(checked.message);
			if (checked.path !== path) throw new Error(`Lokkit can't use ${checked.path}: it isn't where Lokkit keeps this project's worktrees.`);
			return { ok: true, made: { id, baseBranch: base.branch, feature: { branch: name, baseSha: base.head, worktree: path, gitDir: tree.gitDir } } };
		} catch (error) {
			if (made) await this.#removeMade(project, made.path, made.name);
			return refusal(error);
		}
	}

	/** Takes back what makeFeature made, when it couldn't be recorded. */
	async unmakeFeature(project: string, { id, feature }: MadeFeature): Promise<void> {
		if (feature.worktree === await this.#expected(project, id) && featureOn(this.#o.store.snapshot(project), feature.branch)?.id !== id) await this.#removeMade(project, feature.worktree, feature.branch);
	}

	/** Only what a call has just made, and only through git, which removes a folder only if it's a worktree of this project. A failed cleanup doesn't hide the first error. */
	async #removeMade(project: string, path: string, branch: string): Promise<void> {
		await this.#o.git.removeWorktree(project, path).catch(() => {});
		await this.#o.git.deleteBranch(project, branch, true).catch(() => {});
	}

	/**
	 * Where a Build with this base branch merges into: the one place that decides it. A feature's folder is checked as a
	 * Build's is: its own folder under Lokkit's worktrees, or nothing runs there. Its recorded git directory is what git gets.
	 */
	async #target(project: string, branch: string): Promise<Target> {
		const group = featureOn(this.#o.store.snapshot(project), branch);
		if (!group) return { at: project, folder: project };
		const { worktree, gitDir } = group.feature;
		const outside = `Lokkit won't work in ${worktree}: it isn't this feature's folder under Lokkit's worktrees.`;
		if (worktree !== await this.#expected(project, group.id)) throw new Error(outside);
		if (!await exists(worktree)) return { at: project, folder: worktree, group };
		const checked = checkWorktree(worktree, this.#o.root, this.#o.temps);
		if (!checked.ok) throw new Error(checked.message);
		if (checked.path !== worktree) throw new Error(outside);
		return { at: { worktree, gitDir }, folder: worktree, group };
	}

	/**
	 * Why nothing goes into a feature's branch now, or starts from it: it isn't where Lokkit left it. Reads only. Right after a
	 * merge that a quit cut off from its record, it is at the last commit of the piece that was being merged, or at
	 * Lokkit's own merge of it: that piece's next merge records it.
	 */
	async #moved(project: string, { at, group }: Target): Promise<string | undefined> {
		const { git, store } = this.#o;
		const { feature: { branch, head } } = group!;
		if (typeof at !== "string") {
			const on = await git.branch(at);
			if (on !== branch) return `The folder of ${branch} is on ${on ?? "no branch"}. Lokkit goes on once ${branch} is checked out there again.`;
		}
		const tip = await git.branchTip(project, branch);
		if (tip === head) return undefined;
		if (tip === null) return `The branch ${branch} is gone. Lokkit goes on once it is back at ${head.slice(0, 7)}.`;
		// The base branch's commits are in, and that is about to be recorded, here or after a quit.
		if (group!.feature.pending !== undefined && typeof at !== "string" && (await this.#broughtIn(project, at, group!)) !== undefined) return undefined;
		const merging = store.snapshot(project).builds.filter((b) => b.status === "active" && b.baseBranch === branch && store.tracker(project, b.id).next === undefined);
		if (merging.some((b) => lastRecorded(b) === tip)) return undefined;
		if (merging.length && typeof at !== "string" && await git.contains(project, tip, head)) {
			const made = await git.commits(at, head);
			for (const build of merging) if (made.every((c) => c.trailers["Lokkit-Build"] === build.id) && await git.contains(project, tip, lastRecorded(build))) return undefined;
		}
		// A merge of Lokkit's was recorded between the two reads: this check doesn't wait in the feature's queue.
		const now = featureOn(store.snapshot(project), branch);
		if (now && now.feature.head !== head) return this.#moved(project, { at, folder: now.feature.worktree, group: now });
		return `${branch} has commits that Lokkit didn't make. Lokkit goes on once it is back at ${head.slice(0, 7)}.`;
	}

	/**
	 * Before Lokkit changes a feature's folder, inside its queue: a missing folder is made again, its branch is where Lokkit
	 * left it, and what Lokkit didn't write there is put aside. Answers why it can't go on, or those files.
	 */
	async #ready(project: string, branch: string): Promise<{ target: Target; putAside: string[] } | { trouble: FolderTrouble }> {
		const { git } = this.#o;
		let target = await this.#target(project, branch);
		if (!target.group) return { target, putAside: [] };
		const { worktree, gitDir } = target.group.feature;
		if (typeof target.at === "string") {
			await git.remakeWorktree(project, { worktree, gitDir, branch });
			target = await this.#target(project, branch);
		}
		if (await this.#settle(project, target)) target = await this.#target(project, branch);
		const moved = await this.#moved(project, target);
		if (moved !== undefined) return { trouble: { reason: moved, branch: true } };
		return { target, putAside: await git.putAside({ worktree, gitDir }, `Lokkit: changed in the folder of ${branch}`) };
	}

	/** Lokkit's one commit that brought `pending` into the feature, when its branch is there but the record isn't yet. */
	async #broughtIn(project: string, tree: BuildTree, { id, feature: { branch, head, pending } }: FeatureGroup): Promise<string | undefined> {
		const { git } = this.#o;
		const tip = await git.branchTip(project, branch);
		if (tip === null || tip === head || !await git.contains(project, tip, head)) return undefined;
		const [made, ...more] = await git.commits(tree, head);
		return !more.length && made?.sha === tip && made.trailers["Lokkit-Group"] === id && made.trailers["Lokkit-Update"] === pending ? tip : undefined;
	}

	/**
	 * After a quit while the base branch was coming in: the commit is recorded if it was made; else the merge is undone, and
	 * the next bringIn begins it again. Whatever isn't that merge's is left for #ready to put aside. True when it wrote.
	 */
	async #settle(project: string, { at, group }: Target): Promise<boolean> {
		const { git, store } = this.#o;
		if (group?.feature.pending === undefined || typeof at === "string" || await git.branch(at) !== group.feature.branch) return false;
		const commit = await this.#broughtIn(project, at, group);
		if (commit === undefined) {
			if (await git.branchTip(project, group.feature.branch) !== group.feature.head) return false;
			if (await git.mergeHead(at) === group.feature.pending) await git.undoUpdate(at);
		}
		store.endBringIn(project, group.id, commit);
		return true;
	}

	/**
	 * Brings the branch a large feature goes into, main, into the feature's own (ADR-0050): a merge commit in the feature's
	 * folder, in its queue. Main itself is only read. Before a piece's turn (`last` is false) only if that takes no fixing:
	 * else nothing changes, and the piece goes on. Once every piece is in, a conflict opens the merged piece again that last
	 * changed those files.
	 */
	async bringIn(project: string, id: string, last: boolean, signal: AbortSignal): Promise<BroughtIn> {
		const putAside: string[] = [];
		const ended = (): { how: "stopped" | "quit" } | undefined => this.#closing ? { how: "quit" } : signal.aborted ? { how: "stopped" } : undefined;
		const failed = (error: unknown) => ({ how: "failed" as const, reason: line(refusal(error).error, MAX_ORDER_REASON) });
		const found = await this.#serial(project, id, () => this.#bringIn(project, id, last, ended, putAside)).catch(failed);
		// Out of the feature's queue: a Build's own comes first, as in a merge.
		const result = "from" in found ? await this.#reopen(project, found.build, { from: found.from }, signal).catch(failed) : found;
		return putAside.length ? { ...result, putAside } : result;
	}

	async #bringIn(project: string, id: string, last: boolean, ended: () => { how: "stopped" | "quit" } | undefined, putAside: string[]): Promise<BroughtIn | { build: string; from: string }> {
		const { store, git } = this.#o;
		const over = ended();
		if (over) return over;
		const branch = store.snapshot(project).groups?.find((g) => g.id === id && g.state === "open")?.feature?.branch;
		if (branch === undefined) return { how: "stopped" };
		const ready = await this.#ready(project, branch);
		if ("trouble" in ready) return { how: "folder", folder: ready.trouble };
		putAside.push(...ready.putAside);
		const group = ready.target.group!;
		const { feature: { worktree, gitDir, head }, baseBranch } = group;
		const from = await git.branchTip(project, baseBranch);
		if (!from) throw new Error(`There's no branch ${baseBranch} any more`);
		if (await git.contains(project, head, from)) return { how: "current", head };
		const tree = { worktree, gitDir, branch };
		if (!last) {
			const clashes = async (base: string, other: string) => (await git.duplicateDecisions(tree, base, other, DECISIONS)).join();
			if ((await git.mergeCheck(tree, head, from)).kind === "conflict" || await clashes(head, from) !== await clashes(from, from)) return { how: "apart" };
		}
		store.startBringIn(project, id, from);
		try {
			const started = await git.startUpdate(tree, from);
			if (started.kind === "refused") throw new Error(`git couldn't bring ${baseBranch} into the feature: ${started.reason}`);
			const conflicted = started.kind === "conflict" ? started.files : [];
			const { files } = await this.#byHand(tree, from, conflicted);
			const now = ended();
			if (now || files.length) {
				await git.undoUpdate(tree);
				store.endBringIn(project, id);
				if (now) return now;
				if (!last) return { how: "apart" };
				if (files.length > MAX_UPDATE_FILES) throw new Error(`${files.length} files conflict with ${baseBranch}, more than Lokkit hands to a Build`);
				return { build: await this.#lastToTouch(project, group, tree, from, files), from };
			}
			if (conflicted.length) await rebuildOnly(worktree);
			await this.#docs(tree);
			const { commit } = await git.commitAll(tree, message(`Bring up to date with ${baseBranch}`, "Bring up to date", undefined, [["Lokkit-Group", id], ["Lokkit-Update", from]]));
			store.endBringIn(project, id, commit);
			return { how: "current", head: commit };
		} catch (error) {
			// Once it's committed, #settle records it. Whatever can't be undone now is, the next time.
			const now = store.snapshot(project).groups?.find((g) => g.id === id)?.feature;
			if (now?.pending === from && await git.head(tree).catch(() => null) === head) {
				await git.undoUpdate(tree).then(() => store.endBringIn(project, id)).catch(() => {});
			}
			throw error;
		}
	}

	/** The merged piece whose commits, of those only the feature has, last touched these files; else the one merged last. */
	async #lastToTouch(project: string, group: FeatureGroup, tree: BuildTree, from: string, files: readonly string[]): Promise<string> {
		const { orders, builds } = this.#o.store.snapshot(project);
		const ids = group.pieces.filter((p) => !p.dropped).map((p) => orders?.find((o) => o.id === p.order)?.buildId);
		const merged = builds.filter((b) => b.status === "merged" && ids.includes(b.id)).sort((a, b) => a.mergedAt! < b.mergedAt! ? 1 : -1).map((b) => b.id);
		const touched = await this.#o.git.otherBuilds(tree, group.feature.head, files, from);
		const build = touched.find((id) => merged.includes(id)) ?? merged[0];
		if (build === undefined) throw new Error(`${files[0]} conflicts with ${group.baseBranch}, and no piece is left to fix it`);
		return build;
	}

	/**
	 * Opens a merged piece's Build again to correct what the conversation says in `note`, after the user's answer about the
	 * whole feature. ponytail: a Cancel order doesn't end its setup command early; the store then refuses it and nothing is
	 * left. Pass a signal if that wait ever matters.
	 */
	async reopen(project: string, buildId: string, note: string): Promise<{ how: "open" | "stopped" | "quit" } | { how: "failed"; reason: string }> {
		try {
			const { how } = await this.#reopen(project, buildId, { note }, new AbortController().signal);
			return { how: how === "stopped" || how === "quit" ? how : "open" };
		} catch (error) {
			return { how: "failed", reason: line(refusal(error).error, MAX_ORDER_REASON) };
		}
	}

	/**
	 * Opens a merged piece's Build again to fix what conflicts with `from`, the base branch's commit (ADR-0050), or what a
	 * `note` says: its folder and its branch again at the feature's head, the setup command, the merge that conflicts, and only
	 * then the record. So a quit before that leaves the Build merged, and what it left at the Build's own path is removed
	 * here. Its agent starts later, as for any conflict or correction.
	 */
	#reopen(project: string, buildId: string, what: { from: string } | { note: string }, signal: AbortSignal): Promise<BroughtIn> {
		return this.#serial(project, buildId, async (): Promise<BroughtIn> => {
			const { store, git, env } = this.#o;
			const { build } = store.tracker(project, buildId);
			const group = featureOn(store.snapshot(project), build.baseBranch);
			if (build.status !== "merged" || group?.state !== "open") return { how: "stopped" };
			if (build.worktree !== await this.#expected(project, buildId)) throw new Error(`Lokkit won't work in ${build.worktree}: it isn't this Build's folder under Lokkit's worktrees.`);
			const { head } = group.feature;
			const stop = new AbortController();
			let kept = false;
			await this.#removeLeft(project, build);
			try {
				const tree = { ...await git.addWorktree(project, build.worktree, build.branch, head), branch: build.branch };
				await this.#tree(project, { ...build, gitDir: tree.gitDir });
				const command = store.snapshot(project).setupCommand;
				let setup: SetupResult | undefined;
				if (command !== undefined && !this.#closing) {
					const run = runSetup(command, project, tree.worktree, env, this.#o.setupTimeoutMs ?? SETUP_TIMEOUT_MS, { signal: AbortSignal.any([signal, stop.signal]) });
					this.#register(project, buildId, stop, run);
					setup = await run;
				}
				if (this.#closing) return { how: "quit" };
				if (signal.aborted || stop.signal.aborted) return { how: "stopped" };
				const changed = await this.#uncommitted(tree);
				if (changed.length) throw new Error(`The setup command changed files in the Build: ${changed.join(", ")}`);
				const again = { head, gitDir: tree.gitDir, ...(setup ? { setup } : {}) };
				if ("note" in what) {
					store.reopenBuild(project, buildId, { ...again, note: what.note });
					kept = true;
					return { how: "conflict", build: buildId };
				}
				const { from } = what;
				const started = await git.startUpdate(tree, from);
				if (started.kind === "refused") throw new Error(`git couldn't bring ${group.baseBranch} into the Build: ${started.reason}`);
				const { files, numbers, theirs } = await this.#byHand(tree, from, started.kind === "conflict" ? started.files : []);
				const others = (await git.otherBuilds(tree, from, theirs)).filter((id) => BUILD_ID.test(id) && id !== buildId);
				store.reopenBuild(project, buildId, { ...again, update: { from, files, numbers, with: others, branch: group.baseBranch } });
				kept = true;
				return { how: "conflict", build: buildId };
			} finally {
				if (!kept) await this.#removeMade(project, build.worktree, build.branch);
			}
		});
	}

	/** The open feature whose pieces are all in, or undefined once its order ended, waits for the user, or a piece is open again. */
	#whole(project: string, id: string): FeatureGroup | undefined {
		const state = this.#o.store.snapshot(project);
		const group = state.groups?.find((g) => g.id === id);
		return group && isWhole(state, group) ? group : undefined;
	}

	/**
	 * Runs the setup or the test command on a whole feature at `head`, in its folder and its queue (ADR-0050). The folder was
	 * clean right before, so what the command leaves in tracked or new files is undone; what git ignores, such as installed
	 * packages, stays. `signal` ends it, as closeTests does, and it answers once its process group is gone.
	 */
	runWhole(project: string, id: string, head: string, command: string, what: "setup command" | "test command", signal: AbortSignal): Promise<WholeRun> {
		return this.#serial(project, id, async (): Promise<WholeRun> => {
			const { git, env } = this.#o;
			const putAside: string[] = [];
			const result = async (): Promise<WholeRun> => {
				const group = this.#whole(project, id);
				if (!group) return { how: "stopped" };
				const { branch } = group.feature;
				const ready = await this.#ready(project, branch);
				if ("trouble" in ready) return { how: "folder", folder: ready.trouble, branch };
				putAside.push(...ready.putAside);
				const { head: now, worktree, gitDir } = ready.target.group!.feature;
				if (now !== head) throw new Error("The feature changed after it was checked");
				if (this.#closing) return { how: "quit" };
				const stop = new AbortController();
				const limit = what === "setup command" ? this.#o.setupTimeoutMs ?? SETUP_TIMEOUT_MS : this.#o.testTimeoutMs ?? TEST_TIMEOUT_MS;
				const run = runSetup(command, project, worktree, env, limit, { what, signal: AbortSignal.any([signal, stop.signal]) });
				this.#register(project, id, stop, run);
				const ran = await run;
				await git.undoUpdate({ worktree, gitDir });
				if (this.#closing) return { how: "quit" };
				if (signal.aborted) return { how: "stopped" };
				return ran.exit === 0 ? { how: "passed" } : { how: "failed", reason: commandFailed(what, ran), tail: ran.tail };
			};
			const ran = await result().catch((error: unknown): WholeRun => ({ how: "failed", reason: line(refusal(error).error, MAX_ORDER_REASON), tail: "" }));
			return putAside.length ? { ...ran, putAside } : ran;
		});
	}

	/** Records a whole feature that its base branch already contains, and answers the commit that brought it in: a quit came before the record, or the user merged it with git. Undefined when it isn't in. */
	landWhole(project: string, id: string): Promise<string | undefined> {
		return this.#serial(project, id, async () => {
			const group = this.#whole(project, id);
			// A base branch that is gone is for bringIn to say.
			const commit = group && await this.#o.git.branchTip(project, group.baseBranch) !== null ? await this.#o.git.broughtBy(project, group.baseBranch, group.feature.head) : undefined;
			if (commit !== undefined) this.#o.store.finishFeature(project, id, commit);
			return commit;
		});
	}

	/** Whether the whole feature, checked at `head`, can go into its base branch now. Changes nothing. */
	async wholePreflight(project: string, id: string, head: string): Promise<{ ok: true } | WholeRefused> {
		try {
			const checked = await this.#wholeAt(project, id, head);
			return "into" in checked ? { ok: true } : checked;
		} catch (error) {
			return refusal(error);
		}
	}

	async #wholeAt(project: string, id: string, head: string): Promise<{ group: FeatureGroup; into: string } | WholeRefused> {
		const { git } = this.#o;
		const group = this.#whole(project, id);
		if (!group) return { ok: false, error: "The feature's order ended or waits, so nothing was merged." };
		if (group.feature.head !== head) return { ok: false, error: "The feature changed after it was checked." };
		for (const branch of [group.feature.branch, group.baseBranch]) {
			const unready = await this.#folder(project, branch);
			if (unready) return { ok: false, error: unready.refused, wait: { folder: unready.folder, branch } };
		}
		const into = await git.branchTip(project, group.baseBranch);
		if (!into || !await git.contains(project, head, into)) return { ok: false, error: movedText(group.baseBranch), moved: true };
		return { group, into };
	}

	/**
	 * Merges a whole feature, checked and tested at `head`, into its base branch as one commit (ADR-0050), in its queue. The
	 * commit is made first, and the branch then moves to it only as a fast-forward, in the project folder: one that moved
	 * meanwhile gets nothing. The caller holds the checkout, and removes the folder after it ended its planners.
	 */
	mergeWhole(project: string, id: string, head: string): Promise<({ ok: true; commit: string } | WholeRefused) & { putAside?: string[] }> {
		return this.#serial(project, id, async () => {
			const putAside: string[] = [];
			const result = async (): Promise<{ ok: true; commit: string } | WholeRefused> => {
				const { store, git } = this.#o;
				const before = this.#whole(project, id);
				if (before) {
					const ready = await this.#ready(project, before.feature.branch);
					if ("trouble" in ready) return { ok: false, error: ready.trouble.reason, wait: { folder: ready.trouble, branch: before.feature.branch } };
					putAside.push(...ready.putAside);
				}
				const checked = await this.#wholeAt(project, id, head);
				if (!("into" in checked)) return checked;
				const { group: { baseBranch, feature }, into } = checked;
				const made = await git.wholeCommit(project, into, head, `Merge feature: ${feature.title}\n\nLokkit-Group: ${id}\n`);
				// The open-order gate, read right before the merge.
				if (this.#whole(project, id)?.feature.head !== head) return { ok: false, error: "The feature's order ended or waits, so nothing was merged." };
				const commit = await git.fastForward(project, baseBranch, made);
				if (commit === false) return { ok: false, error: movedText(baseBranch), moved: true };
				try {
					store.finishFeature(project, id, commit);
				} catch (error) {
					throw new Error(`The feature was merged into ${baseBranch} as ${commit.slice(0, 10)}, but Lokkit couldn't record that: ${error instanceof Error ? error.message : String(error)}`);
				}
				return { ok: true, commit };
			};
			const merged = await result().catch((error: unknown): WholeRefused => refusal(error));
			return putAside.length ? { ...merged, putAside } : merged;
		});
	}

	/** After its merge: the feature's folder, then its branch, which git deletes only when the branch checked out contains it. Answers what couldn't be removed. */
	removeWhole(project: string, id: string): Promise<string[]> {
		return this.#serial(project, id, async () => {
			const { store, git } = this.#o;
			const feature = store.snapshot(project).groups?.find((g) => g.id === id)?.feature;
			const left: string[] = [];
			if (feature?.mergeCommit === undefined) return left;
			const { worktree, branch } = feature;
			try {
				if (worktree !== await this.#expected(project, id)) throw new Error(`${worktree} isn't this feature's folder under Lokkit's worktrees`);
				if (await exists(worktree)) {
					const checked = checkWorktree(worktree, this.#o.root, this.#o.temps);
					if (!checked.ok) throw new Error(checked.message);
					if (checked.path !== worktree) throw new Error(`${worktree} isn't this feature's folder under Lokkit's worktrees`);
				}
				await git.removeWorktree(project, worktree);
			} catch (error) {
				left.push(`its folder (${line(refusal(error).error, 200)})`);
			}
			await git.deleteBranch(project, branch).catch((error: unknown) => void left.push(`its branch ${branch} (${line(refusal(error).error, 200)})`));
			return left;
		});
	}

	/** What a merged Build left at its own path, or a quit left there: nothing in it is unmerged work. */
	async #removeLeft(project: string, build: BuildRecord): Promise<void> {
		if (await exists(build.worktree)) await this.#tree(project, build);
		await this.#removeMade(project, build.worktree, build.branch);
	}

	/** What a merge of `from`, begun in `tree`, leaves to fix by hand. The decisions index is Lokkit's to rebuild, never an agent's to resolve (ADR-0009). `theirs`: what the other side changed there. */
	async #byHand(tree: BuildTree, from: string, conflicted: readonly string[]): Promise<{ files: string[]; numbers: string[]; theirs: string[] }> {
		const clashes = await this.#o.git.decisionClashes(tree, from, DECISIONS);
		const byHand = conflicted.filter((file) => file !== GENERATED_INDEX);
		return { files: [...new Set([...byHand, ...clashes.files])], numbers: clashes.numbers, theirs: [...byHand, ...clashes.theirs] };
	}

	/** The feature's folder one of its planners runs in, or undefined for any other planner. A folder that is gone is made again: the first merge there may still be far off. */
	async plannerFolder(project: string, planner: string): Promise<{ id: string; worktree: string } | undefined> {
		const group = featureFor(this.#o.store.snapshot(project), planner);
		return group && this.featureFolder(project, group.id);
	}

	/** The same, of a feature that isn't in the branch it goes into yet. Throws why it can't be used. */
	async featureFolder(project: string, id: string): Promise<{ id: string; worktree: string }> {
		const feature = this.#o.store.snapshot(project).groups?.find((g) => g.id === id)?.feature;
		if (!feature || feature.mergeCommit !== undefined) throw new Error("That feature has no folder any more.");
		const { worktree, gitDir, branch } = feature;
		if (typeof (await this.#target(project, branch)).at === "string") {
			await this.#serial(project, id, async () => {
				if (typeof (await this.#target(project, branch)).at === "string") await this.#o.git.remakeWorktree(project, { worktree, gitDir, branch });
			});
		}
		return { id, worktree };
	}

	/** Why the folder a Build merges into isn't ready for it, if it isn't: the project folder, by one `git status`, or its feature's, by its branch. Nothing changes. */
	async folder(project: string, branch: string): Promise<FolderTrouble | undefined> {
		return (await this.#folder(project, branch))?.folder;
	}

	async #folder(project: string, branch: string): Promise<{ refused: string; files?: string[]; uncommitted?: true; folder: FolderTrouble } | undefined> {
		const target = await this.#target(project, branch);
		if (target.group) {
			const refused = await this.#moved(project, target);
			return refused === undefined ? undefined : { refused, folder: { reason: refused, branch: true } };
		}
		const repo = await this.#o.git.repoState(project);
		if (!repo.ok) {
			const refused = "The project folder is no longer a git repository's top folder.";
			return { refused, folder: { reason: refused, branch: true } };
		}
		if (repo.branch !== branch) return { refused: `${onBranch(repo.branch, branch)} Check out ${branch}, then merge.`, folder: { reason: `${onBranch(repo.branch, branch)} Check out ${branch}, then try again.`, branch: true } };
		// M8b: a Code conversation edits the checkout and never commits, so its changes stop a merge here.
		if (repo.changes.length) return { refused: UNCOMMITTED_REFUSAL, files: repo.changes, uncommitted: true, folder: { reason: "The project folder has changes that aren't committed. Commit them, then try again." } };
		return undefined;
	}

	/**
	 * Discards an active Build: its worktree, with anything uncommitted in it, and its branch go, and
	 * its plan is a draft again. The recorded path is checked again first; one that isn't this
	 * Build's own folder under Lokkit's worktrees is never removed.
	 */
	discard(project: string, buildId: string): Promise<StoreResult<{ build: BuildRecord }>> {
		// After any commit in progress for this Build, never during one.
		return this.#serial(project, buildId, () => this.#discard(project, buildId));
	}

	async #discard(project: string, buildId: string): Promise<StoreResult<{ build: BuildRecord }>> {
		const { store, git } = this.#o;
		await this.#endTests(project, buildId);
		try {
			const build = store.snapshot(project).builds.find((b) => b.id === buildId);
			if (!build || !BUILD_ID.test(build.id)) throw new Error(`There's no Build ${JSON.stringify(buildId)} in this project.`);
			if (build.status !== "active") throw new Error(`Build ${build.id} is ${build.status}, so there's nothing to discard.`);
			const outside = `Lokkit won't remove ${build.worktree}: it isn't this Build's folder under Lokkit's worktrees.`;
			if (build.worktree !== await this.#expected(project, build.id)) throw new Error(outside);
			// A folder the user already deleted has nothing to check; git then only forgets its record.
			if (await exists(build.worktree)) {
				const checked = checkWorktree(build.worktree, this.#o.root, this.#o.temps);
				if (!checked.ok) throw new Error(checked.message);
				if (checked.path !== build.worktree) throw new Error(outside);
			}
			await git.removeWorktree(project, build.worktree);
			await git.deleteBranch(project, build.branch, true).catch((error: unknown) => {
				// A branch that's already gone is what discard wants.
				if (!(error instanceof GitError && /not found/.test(error.stderr))) throw error;
			});
			return { ok: true, build: store.discardBuild(project, build.id) };
		} catch (error) {
			return refusal(error);
		}
	}

	// ── Review and merge: the user's, never an agent's ──

	/** The Build's branch for the user to read: its commits with their diffs, what's uncommitted, and whether it can merge. */
	review(project: string, buildId: string): Promise<StoreResult<{ review: BuildReview }>> {
		return this.#serial(project, buildId, async () => {
			const { store, git } = this.#o;
			try {
				let tracker = store.tracker(project, buildId);
				const { build } = tracker;
				if (build.status !== "active") throw new Error(`Build ${build.id} is ${build.status}, so there's nothing to review.`);
				const tree = await this.#tree(project, build);
				// A commit Lokkit made and didn't record is recorded first; a branch moved outside Lokkit is shown as it is.
				tracker = await this.#repair(project, tracker, tree).catch(() => tracker);
				const head = await git.head(tree);
				let room = this.#o.reviewDiffCap ?? REVIEW_DIFF_CAP;
				const updates = new Map(tracker.build.followUps.flatMap(({ commit, update }) => update ? [[commit, update.files.length > 0] as const] : []));
				const commits = (await git.commits(tree, startOf(build), new Set([...updates.keys()].filter((sha) => updates.get(sha))))).map((commit): ReviewCommit => {
					const fits = Buffer.byteLength(commit.diff) <= room;
					if (fits) room -= Buffer.byteLength(commit.diff);
					return {
						sha: commit.sha, title: commit.subject, kind: updates.has(commit.sha) ? "update" : commit.trailers["Lokkit-Task"] !== undefined ? "task" : "changes", files: commit.files,
						diff: fits ? commit.diff : "", truncated: commit.truncated || !fits, ...(updates.get(commit.sha) ? { conflict: true as const } : {}), ...(commit.unread ? { unread: true as const } : {}),
					};
				});
				const status = await git.status(tree);
				const updating = tracker.build.pendingUpdate;
				const docs = await access(join(tree.worktree, DOCS_DIR)).then(() => checkDocs(tree.worktree), () => ({ errors: [], warnings: [] }));
				const review: BuildReview = {
					head, title: tracker.plan.title, baseBranch: build.baseBranch, branch: build.branch,
					baseMoved: (await git.mergeCheck((await this.#target(project, build.baseBranch)).at, build.baseBranch, build.branch)).kind !== "ff", commits,
					uncommitted: updating ? [] : status.filter((entry) => !entry.agentSettings).map((entry) => entry.path), ...(updating ? { updating: { files: updating.files } } : {}), leftOut: status.filter((entry) => entry.agentSettings).map((entry) => entry.path),
					docs: { errors: docs.errors, warnings: docs.warnings }, ...(build.setup ? { setup: build.setup } : {}),
					merge: await this.#mergeState(project, tracker, tree),
				};
				return { ok: true, review };
			} catch (error) {
				return refusal(error);
			}
		});
	}

	/** The user asks for changes at review. The Build isn't ready again until its agent signals them done. */
	requestChanges(project: string, buildId: string, note: string): Promise<StoreResult<{ build: BuildRecord }>> {
		return this.#serial(project, buildId, async () => {
			await this.#endTests(project, buildId);
			try {
				const tracker = this.#o.store.tracker(project, buildId);
				if (!tracker.ready) throw new Error(notReady(tracker));
				return { ok: true, build: this.#o.store.setPendingChange(project, buildId, note) };
			} catch (error) {
				return refusal(error);
			}
		});
	}

	/**
	 * Whether the Build the user reviewed can be merged now, and what the Merge confirmation shows. Changes nothing.
	 * `forward`: only as a fast-forward, for an order given ahead (ADR-0048); `moved` says that the base branch has moved.
	 * `folder`: the folder it merges into isn't ready, which is all that is in the way.
	 */
	mergePreflight(project: string, buildId: string, reviewedHead: string, forward = false): Promise<StoreResult<{ preflight: MergePreflight }> & { files?: string[]; uncommitted?: true; moved?: true; folder?: FolderTrouble }> {
		return this.#serial(project, buildId, async () => {
			try {
				const { tracker, tree, state } = await this.#mergeable(project, buildId, reviewedHead, forward);
				if ("refused" in state) return { ok: false, error: state.refused, ...(state.files ? { files: state.files } : {}), ...(state.uncommitted ? { uncommitted: true as const } : {}), ...(state.moved ? { moved: true as const } : {}), ...(state.folder ? { folder: state.folder } : {}) };
				const commits = (await this.#o.git.commits(tree, startOf(tracker.build))).length;
				return {
					ok: true,
					preflight: { title: tracker.plan.title, baseBranch: tracker.build.baseBranch, commits, kind: state.kind, head: reviewedHead, regenerate: state.regenerate, duplicateAdrs: state.duplicateAdrs },
				};
			} catch (error) {
				return refusal(error);
			}
		});
	}

	/**
	 * Merges the Build the user reviewed into its base branch: a fast-forward when the base hasn't
	 * moved, else a merge commit. Then the Build is recorded as merged and its plan as completed, the
	 * generated docs are rebuilt on the main checkout (and committed alone if they changed), and the
	 * worktree and branch are removed. `warnings` lists any of those last steps that didn't finish;
	 * the merge stands. `forward`: as in mergePreflight, and git checks it once more as it merges.
	 *
	 * A piece of a large feature merges into the feature's branch, in its folder and its queue (ADR-0050). The project folder
	 * isn't touched, and the branch goes only once git confirmed that the feature's branch contains it.
	 */
	merge(project: string, buildId: string, reviewedHead: string, forward = false): Promise<Merged> {
		return this.#serial(project, buildId, async () => {
			await this.#endTests(project, buildId);
			let group: string | undefined;
			try {
				group = featureOn(this.#o.store.snapshot(project), this.#o.store.tracker(project, buildId).build.baseBranch)?.id;
			} catch (error) {
				return refusal(error);
			}
			const putAside: string[] = [];
			const work = () => this.#merge(project, buildId, reviewedHead, forward, putAside);
			const merged = await (group === undefined ? work() : this.#serial(project, group, work));
			return putAside.length ? { ...merged, putAside } : merged;
		});
	}

	/** `putAside`: gets the files put aside, also when the merge then fails. */
	async #merge(project: string, buildId: string, reviewedHead: string, forward: boolean, putAside: string[]): Promise<Merged> {
		const { store, git } = this.#o;
		try {
			const { tracker, tree, state } = await this.#mergeable(project, buildId, reviewedHead, forward);
			if ("refused" in state) return { ok: false, error: state.refused, ...(state.files ? { files: state.files } : {}), ...(state.uncommitted ? { uncommitted: true as const } : {}), ...(state.moved ? { moved: true as const } : {}), ...(state.folder ? { folder: state.folder } : {}) };
			const { build, plan } = tracker;
			const title = line(plan.title, 200) || plan.id;
			const ready = await this.#ready(project, build.baseBranch);
			if ("trouble" in ready) return { ok: false, error: ready.trouble.reason, folder: ready.trouble };
			const { at, folder, group } = ready.target;
			putAside.push(...ready.putAside);
			const stray = state.regenerate && group ? await git.untracked(at, DECISIONS) : [];
			if (stray.length) return { ok: false, error: STRAY_DECISIONS, files: stray };
			// Only the decisions index is ever rebuilt; any other conflict refuses (ADR-0009).
			const regenerate = state.regenerate ? { file: GENERATED_INDEX, rebuild: () => rebuildOnly(folder) } : undefined;
			const on = forward ? await git.fastForward(at, build.baseBranch, build.branch) : undefined;
			if (on === false) return { ok: false, error: movedText(build.baseBranch), moved: true };
			const merged = on !== undefined ? { kind: "ff" as const, commit: on } : await git.merge(at, build.baseBranch, build.branch, `Merge Build: ${title}\n\nLokkit-Build: ${build.id}\n`, regenerate);
			if (merged.kind === "conflict") return { ok: false, error: conflictText(build.baseBranch), files: merged.files };
			const warnings: string[] = [];
			const attempt = async (what: string, step: () => Promise<unknown>) => {
				try {
					await step();
				} catch (error) {
					warnings.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
				}
			};
			const docs = () => attempt("Lokkit couldn't update the generated docs", async () => {
				const { written } = await updateDocs(folder);
				await git.commitPaths(at, written, `Update generated docs after merging ${title}\n\nLokkit-Build: ${build.id}\n`);
			});
			let commit = merged.commit;
			if (group) {
				// The feature's branch is recorded where Lokkit leaves it, so its docs commit comes first.
				await docs();
				commit = await git.head(at);
			}
			// The base branch has moved, so that's recorded before anything else can fail.
			let recorded: BuildRecord;
			try {
				recorded = store.finishMerge(project, build.id, commit);
			} catch (error) {
				return refusal(new Error(`The Build was merged into ${build.baseBranch} as ${commit.slice(0, 10)}, but Lokkit couldn't record that: ${error instanceof Error ? error.message : String(error)}`));
			}
			if (!group) await docs();
			await attempt("Lokkit couldn't remove the Build's worktree", () => git.removeWorktree(at, tree.worktree));
			// Without force, git deletes it only if the branch checked out there contains it.
			await attempt("Lokkit couldn't delete the Build's branch", () => git.deleteBranch(at, build.branch));
			return { ok: true, build: recorded, kind: merged.kind, commit, warnings };
		} catch (error) {
			return refusal(error);
		}
	}

	/**
	 * Runs the project's test command in a finished Build's worktree, before a merge the user ordered ahead (actions.ts).
	 * Only at `head`, its last commit. `signal` ends it, as merge, discard, requestChanges and closeTests do, and it
	 * answers once its process group is gone. Its start is in the Build's queue and the run is not, so Review still
	 * opens while the tests run. The caller has ended the Build's session.
	 */
	async runTests(project: string, buildId: string, head: string, command: string, signal: AbortSignal): Promise<TestRun> {
		const { store, git, env } = this.#o;
		const limit = this.#o.testTimeoutMs ?? TEST_TIMEOUT_MS;
		const stop = new AbortController();
		const begun = await this.#serial(project, buildId, async (): Promise<{ run: Promise<SetupResult> } | { failed: string }> => {
			try {
				const tracker = store.tracker(project, buildId);
				if (!tracker.ready) throw new Error(notReady(tracker));
				const tree = await this.#tree(project, tracker.build);
				if (lastRecorded(tracker.build) !== head || await git.head(tree) !== head) throw new Error("The Build changed after it was checked.");
				await this.#endTests(project, buildId);
				if (this.#closing) stop.abort();
				const run = runSetup(command, project, tree.worktree, env, limit, { what: "test command", signal: AbortSignal.any([signal, stop.signal]) });
				this.#register(project, buildId, stop, run);
				return { run };
			} catch (error) {
				return { failed: error instanceof Error ? error.message : String(error) };
			}
		});
		if ("failed" in begun) return { how: "failed", reason: begun.failed, tail: "" };
		const { exit, timedOut, tail } = await begun.run;
		if (this.#closing) return { how: "quit" };
		if (signal.aborted || stop.signal.aborted) {
			// The merge, discard or change request that ended it finishes first, so the caller reads what it left.
			await this.#serial(project, buildId, async () => {});
			return { how: "stopped" };
		}
		if (exit === 0) return { how: "passed" };
		return { how: "failed", reason: commandFailed("test command", { exit, timedOut }), tail };
	}

	/** Whether a finished Build already holds its base branch's last commit, and no setup command is due after an update. One git call. */
	async upToDate(project: string, buildId: string): Promise<boolean> {
		try {
			const { build, ready } = this.#o.store.tracker(project, buildId);
			return ready && !build.followUps.some(({ update }) => update?.setupDue) && await this.#o.git.contains(project, build.branch, build.baseBranch);
		} catch {
			// What's wrong is update's to say.
			return false;
		}
	}

	/**
	 * Brings a finished Build up to date with its base branch, whatever the project's folder has checked out, before the
	 * conversation checks it (ADR-0048). git's part is in the Build's queue; the project's setup command, due when the
	 * update changed files, runs after it, as the tests do: `signal`, merge, discard, requestChanges and closeTests end it.
	 * It stays due until it has finished, so a quit repeats it. The caller has ended the Build's session (invariant 5).
	 */
	async update(project: string, buildId: string, signal: AbortSignal): Promise<UpdateResult> {
		const { store, git, env } = this.#o;
		const stop = new AbortController();
		const ended = (): { how: "stopped" | "quit" } | undefined => this.#closing ? { how: "quit" } : signal.aborted || stop.signal.aborted ? { how: "stopped" } : undefined;
		const failed = (error: unknown): UpdateResult => ({ how: "failed", reason: line(refusal(error).error, MAX_ORDER_REASON) });
		const begun = await this.#serial(project, buildId, async (): Promise<{ result: UpdateResult } | { head: string; setup: Promise<SetupResult> }> => {
			try {
				await this.#endTests(project, buildId);
				const result = ended() ?? await this.#update(project, buildId, ended);
				if (result.how !== "current" || !store.tracker(project, buildId).build.followUps.some(({ update }) => update?.setupDue)) return { result };
				const command = store.snapshot(project).setupCommand;
				if (command === undefined) {
					store.setSetup(project, buildId, undefined);
					return { result };
				}
				const over = ended();
				if (over) return { result: over };
				const setup = runSetup(command, project, store.tracker(project, buildId).build.worktree, env, this.#o.setupTimeoutMs ?? SETUP_TIMEOUT_MS, { signal: AbortSignal.any([signal, stop.signal]) });
				this.#register(project, buildId, stop, setup);
				return { head: result.head, setup };
			} catch (error) {
				return { result: failed(error) };
			}
		});
		if ("result" in begun) return begun.result;
		const setup = await begun.setup;
		return this.#serial(project, buildId, async () => {
			const over = ended();
			if (over) return over;
			try {
				// As at a Build's start, a setup command that fails is shown in Review and stops nothing.
				const { build } = store.tracker(project, buildId);
				store.setSetup(project, buildId, setup);
				const changed = await this.#uncommitted(await this.#tree(project, build));
				if (changed.length) throw new Error(`The setup command changed files in the Build: ${changed.join(", ")}`);
				return { how: "current", head: begun.head };
			} catch (error) {
				return failed(error);
			}
		});
	}

	/** git's part of an update, up to its commit or its recorded conflict. A failure before the commit takes it all back. */
	async #update(project: string, buildId: string, ended: () => { how: "stopped" | "quit" } | undefined): Promise<UpdateResult> {
		const { store, git } = this.#o;
		let tracker = store.tracker(project, buildId);
		if (tracker.build.status !== "active") throw new Error(notReady(tracker));
		const tree = await this.#tree(project, tracker.build);
		tracker = await this.#repair(project, tracker, tree);
		// The agent's work is in it, or it hasn't started: either way the conflict is still the Build's to fix.
		if (tracker.build.pendingUpdate?.files.length) return { how: "conflict" };
		// Lokkit quit while it was at it, before any agent saw it.
		if (tracker.build.pendingUpdate) {
			await this.#takeBack(project, buildId, tree);
			tracker = store.tracker(project, buildId);
		}
		if (!tracker.ready) throw new Error(notReady(tracker));
		if (await git.mergeHead(tree)) throw new Error("A merge that Lokkit didn't start is in progress in the Build's worktree");
		const uncommitted = await this.#uncommitted(tree);
		if (uncommitted.length) throw new Error(`The Build has changes that aren't committed: ${uncommitted.join(", ")}`);
		const { build } = tracker;
		const head = lastRecorded(build);
		const base = await this.#target(project, build.baseBranch);
		const strange = base.group && await this.#moved(project, base);
		if (strange !== undefined) throw new Error(strange);
		const from = await git.branchTip(project, build.baseBranch);
		if (!from) throw new Error(`There's no branch ${build.baseBranch} any more`);
		if (await git.contains(project, build.branch, from)) return { how: "current", head };
		store.startUpdate(project, buildId, from);
		try {
			const started = await git.startUpdate(tree, from);
			if (started.kind === "refused") throw new Error(`git couldn't bring the Build up to date: ${started.reason}`);
			const conflicted = started.kind === "conflict" ? started.files : [];
			const { files, numbers, theirs } = await this.#byHand(tree, from, conflicted);
			const over = ended();
			if (over) {
				await this.#takeBack(project, buildId, tree);
				return over;
			}
			if (files.length > MAX_UPDATE_FILES) throw new Error(`${files.length} files conflict with ${build.baseBranch}, more than Lokkit hands to a Build`);
			if (files.length) {
				const others = (await git.otherBuilds(tree, from, theirs)).filter((id) => BUILD_ID.test(id) && id !== buildId);
				store.setUpdateConflict(project, buildId, { files, numbers, with: others });
				return { how: "conflict" };
			}
			if (conflicted.length) await rebuildOnly(tree.worktree);
			await this.#docs(tree);
			return { how: "current", head: (await this.#commitUpdate(project, build, tree)).commit };
		} catch (error) {
			// Once it's committed, the next step here records it (#repair). Whatever can't be taken back is, the next time.
			if (await git.head(tree).catch(() => null) === head) await this.#takeBack(project, buildId, tree).catch(() => {});
			throw error;
		}
	}

	/** Before the user resumes the Build: an update that a quit cut short, and that no agent has seen, is undone. Any other stays. */
	takeBackUpdate(project: string, buildId: string): Promise<StoreResult<object>> {
		return this.#serial(project, buildId, async () => {
			try {
				const { build } = this.#o.store.tracker(project, buildId);
				const tree = await this.#tree(project, build);
				// Committed just before the quit: then it's recorded, and there's nothing to undo.
				const now = (await this.#repair(project, this.#o.store.tracker(project, buildId), tree)).build.pendingUpdate;
				if (now && !now.files.length) await this.#takeBack(project, buildId, tree);
				return { ok: true };
			} catch (error) {
				return refusal(error);
			}
		});
	}

	/** Undoes an update no agent has worked on: the worktree is as it was, then the record goes. */
	async #takeBack(project: string, buildId: string, tree: BuildTree): Promise<void> {
		await this.#o.git.undoUpdate(tree);
		this.#o.store.clearUpdate(project, buildId);
	}

	/** Commits the merge in progress with both parents, and records it. */
	async #commitUpdate(project: string, build: BuildRecord, tree: BuildTree & { branch: string }, summary?: string): Promise<{ commit: string; left: string[] }> {
		const { store, git } = this.#o;
		const subject = `Bring up to date with ${build.pendingUpdate?.branch ?? build.baseBranch}`;
		const unverified = isUnverified(summary);
		const setupDue = store.snapshot(project).setupCommand !== undefined && (await this.#uncommitted(tree)).length > 0;
		const made = await git.commitAll(tree, message(subject, "Bring up to date", summary, [["Lokkit-Build", build.id], ...unverifiedTrailer(unverified), ["Lokkit-Update", String(build.followUps.length + 1)]]));
		store.finishUpdate(project, build.id, made.commit, line(summary, MAX_SUMMARY) || line(subject, MAX_SUMMARY), { setupDue, unverified });
		return made;
	}

	/** Changes in the worktree that Lokkit would commit. */
	async #uncommitted(tree: BuildTree): Promise<string[]> {
		return (await this.#o.git.status(tree)).filter((entry) => !entry.agentSettings).map((entry) => entry.path);
	}

	/** Quit: ends every test or setup run in a finished Build, waits until their processes are gone, and starts no more. */
	async closeTests(): Promise<void> {
		this.#closing = true;
		await Promise.all([...this.#tests.values()].map(({ stop, done }) => {
			stop.abort();
			return done;
		}));
	}

	async #mergeable(project: string, buildId: string, reviewedHead: string, forward: boolean): Promise<{ tracker: Tracker; tree: BuildTree & { branch: string }; state: MergeState }> {
		let tracker = this.#o.store.tracker(project, buildId);
		if (tracker.build.status !== "active") throw new Error(`Build ${tracker.build.id} is ${tracker.build.status}, so there's nothing to merge.`);
		if (typeof reviewedHead !== "string" || !/^[0-9a-f]{40}$/.test(reviewedHead)) throw new Error("Review the Build before merging it.");
		const tree = await this.#tree(project, tracker.build);
		tracker = await this.#repair(project, tracker, tree).catch(() => tracker);
		return { tracker, tree, state: await this.#mergeState(project, tracker, tree, reviewedHead, forward) };
	}

	/** Every reason a merge is refused, checked in one place, reading only. */
	async #mergeState(project: string, tracker: Tracker, tree: BuildTree & { branch: string }, reviewedHead?: string, forward = false): Promise<MergeState> {
		const { git } = this.#o;
		const { build } = tracker;
		if (!tracker.ready) return { refused: notReady(tracker) };
		const head = await git.head(tree);
		if (head !== lastRecorded(build)) return { refused: `Build ${build.id}'s branch was changed outside Lokkit, so Lokkit won't merge it. You can discard the Build.` };
		if (reviewedHead !== undefined && reviewedHead !== head) return { refused: "The Build changed after you reviewed it. Review it again, then merge." };
		const uncommitted = await this.#uncommitted(tree);
		if (uncommitted.length) return { refused: "The Build's worktree has changes that aren't committed. Ask the agent to finish them (Request changes), or discard the Build.", files: uncommitted };
		const unready = await this.#folder(project, build.baseBranch);
		if (unready) return unready;
		const { at, group } = await this.#target(project, build.baseBranch);
		const check = await git.mergeCheck(at, build.baseBranch, build.branch);
		// A piece already in its feature's branch only waits to be recorded: a quit came between the two.
		const landed = group !== undefined && await git.contains(at, build.baseBranch, build.branch);
		if (forward && check.kind !== "ff" && !landed) return { refused: movedText(build.baseBranch), moved: true };
		const indexOnly = check.kind === "conflict" && check.files.length === 1 && check.files[0] === GENERATED_INDEX;
		if (check.kind === "conflict" && !indexOnly) return { refused: conflictText(build.baseBranch), files: check.files };
		if (indexOnly && !group) {
			// The rebuild reads the decision files in the project's folder: only the merged, tracked ones may count. A feature's are looked at as it merges, once Lokkit put aside what isn't its own.
			const stray = await git.untracked(project, DECISIONS);
			if (stray.length) return { refused: STRAY_DECISIONS, files: stray };
		}
		const duplicateAdrs = await git.duplicateDecisions(at, build.baseBranch, build.branch, DECISIONS);
		return { kind: check.kind === "ff" ? "ff" : "merge", regenerate: indexOnly, duplicateAdrs };
	}

	// ── Done signals: what a Build's own agent can ask for ──

	/**
	 * The agent says the tracker's next task is done. Lokkit rebuilds the generated docs, commits
	 * everything in the worktree on the Build's branch, and ticks the task. Any other task id is
	 * refused, naming the current task, and nothing is committed. A repeat for a task already
	 * committed gives the same commit back.
	 */
	taskDone(project: string, buildId: string, taskId: string, summary?: string): Promise<StoreResult<TaskDone>> {
		return this.#serial(project, buildId, async () => {
			const { store, git } = this.#o;
			try {
				let tracker = store.tracker(project, buildId);
				const result = (task: { commit?: string }, repeated: boolean, left: string[] = []): StoreResult<TaskDone> => {
					const { next, ready } = store.tracker(project, buildId);
					return {
						ok: true, commit: task.commit!, repeated, ready, left, ...(next ? { next: { id: next.id, title: next.title } } : {}),
						message: next ? `Committed. The next task is ${next.id}: ${next.title}` : ready ? ALL_DONE : "Every task is committed. The user's change request is still open: call get_build.",
					};
				};
				const already = () => tracker.tasks.find((task) => task.id === taskId && task.done);
				if (already()) return result(already()!, true);
				const { build } = tracker;
				if (build.status !== "active") throw new Error(`Build ${build.id} is ${build.status}; there's nothing left to do in it.`);
				if (build.planChange) throw new Error(PLAN_CHANGE_WAITING);
				const tree = await this.#tree(project, build);
				// A commit Lokkit made but didn't get to record is recorded first, so it's never made twice.
				tracker = await this.#repair(project, tracker, tree);
				if (already()) return result(already()!, true);
				const { next } = tracker;
				if (!next) throw new Error(`Every task in this Build is already committed, so ${JSON.stringify(taskId)} can't be signalled. Call get_build.`);
				if (taskId !== next.id) {
					const known = tracker.tasks.some((task) => task.id === taskId) ? "isn't the next task" : "isn't a task in this plan";
					throw new Error(`${JSON.stringify(taskId)} ${known}, so nothing was committed. The current task is ${next.id}: ${next.title}`);
				}
				await this.#docs(tree);
				const unverified = isUnverified(summary);
				const { commit, left } = await git.commitAll(tree, message(next.title, `Task ${next.id}`, summary, [["Lokkit-Build", build.id], ...unverifiedTrailer(unverified), ["Lokkit-Task", next.id]]));
				store.tick(project, build.id, next.id, commit, unverified);
				store.clearNeedsUser(project, build.id);
				if (store.tracker(project, build.id).ready) this.#event(project, build.id, "ready");
				return result({ commit }, false, left);
			} catch (error) {
				return refusal(error);
			}
		});
	}

	/**
	 * The agent says the changes the user asked for are made. Refused until every task is committed.
	 * Lokkit commits a follow-up when the worktree changed, and clears the change request either way.
	 * While an update waits, it's the conflict that is fixed instead: #conflictFixed.
	 */
	changesDone(project: string, buildId: string, summary?: string): Promise<StoreResult<ChangesDone>> {
		return this.#serial(project, buildId, async () => {
			const { store, git } = this.#o;
			try {
				let tracker = store.tracker(project, buildId);
				const { build } = tracker;
				if (build.status !== "active") throw new Error(`Build ${build.id} is ${build.status}; there's nothing left to do in it.`);
				if (build.planChange) throw new Error(PLAN_CHANGE_WAITING);
				const tree = await this.#tree(project, build);
				tracker = await this.#repair(project, tracker, tree);
				if (tracker.next) throw new Error(`This Build isn't finished, so there are no review changes to signal. The current task is ${tracker.next.id}: ${tracker.next.title}. Signal it with task_done.`);
				if (tracker.build.pendingUpdate) return await this.#conflictFixed(project, tracker, tree, summary);
				const forConversation = tracker.build.pendingChange?.by === "conversation";
				await this.#docs(tree);
				const status = await git.status(tree);
				const left = status.filter((entry) => entry.agentSettings).map((entry) => entry.path);
				let commit: string | undefined;
				if (status.length > left.length) {
					const unverified = isUnverified(summary);
					const made = await git.commitAll(tree, message(summary ?? "", "Changes after review", undefined, [["Lokkit-Build", build.id], ...unverifiedTrailer(unverified), ["Lokkit-Change", String(tracker.build.followUps.length + 1)]]));
					commit = made.commit;
					store.addFollowUp(project, build.id, commit, line(summary, MAX_SUMMARY), unverified);
				}
				store.clearPendingChange(project, build.id);
				store.clearNeedsUser(project, build.id);
				if (store.tracker(project, build.id).ready) this.#event(project, build.id, "ready");
				return {
					ok: true, committed: commit !== undefined, ...(commit ? { commit } : {}), left,
					message: forConversation ? `${commit ? "Committed the correction." : "Nothing had changed, so there's no new commit."} ${CARRIES_ON}` : commit ? "Committed your changes. Tell the user the Build is ready for review in Lokkit." : "Nothing had changed, so there's no new commit. Tell the user the Build is ready for review in Lokkit.",
				};
			} catch (error) {
				return refusal(error);
			}
		});
	}

	/**
	 * The agent says it fixed the update's conflict. Committed only as the merge Lokkit started, with both parents: if that
	 * merge is gone, a commit would drop the other side unseen, so it's started again and the agent looks again.
	 */
	async #conflictFixed(project: string, { build }: Tracker, tree: BuildTree & { branch: string }, summary?: string): Promise<StoreResult<ChangesDone>> {
		const { store, git } = this.#o;
		const { from, files } = build.pendingUpdate!;
		if (!files.length) throw new Error("Lokkit is still bringing this Build up to date, so there's nothing to signal. End your turn.");
		const merging = await git.mergeHead(tree);
		if (merging !== null && merging !== from) throw new Error("Another merge is in progress in this worktree, not the one Lokkit started, so nothing was committed. Call needs_user and say so.");
		if (merging === null) {
			const again = await git.startUpdate(tree, from);
			throw new Error(again.kind === "refused"
				? `The merge Lokkit started is gone, and git can't start it again, so nothing was committed: ${again.reason}. Put those files back as they were at the last commit, then call changes_done again.`
				: "The merge Lokkit started was gone, so Lokkit started it again and committed nothing. Call get_build, fix the files it lists, and never abort or commit the merge. Then call changes_done again.");
		}
		await this.#docs(tree);
		const marked = await git.leftoverMarkers(tree, from);
		if (marked.length) throw new Error(`Conflict markers are left in ${marked.join(", ")}, so nothing was committed. Fix each one, then call changes_done again.`);
		const clashes = await git.decisionClashes(tree, from, DECISIONS);
		if (clashes.numbers.length) throw new Error(`${clashes.numbers.join(", ")} would be used twice, so nothing was committed. Give this Build's own record a free number (${clashes.files.join(", ")}), then call changes_done again.`);
		const { commit, left } = await this.#commitUpdate(project, build, tree, summary);
		store.clearNeedsUser(project, build.id);
		if (store.tracker(project, build.id).ready) this.#event(project, build.id, "ready");
		return { ok: true, committed: true, commit, left, message: `Committed. This Build is up to date with ${build.pendingUpdate!.branch ?? build.baseBranch}. ${CARRIES_ON}` };
	}

	/** The agent stopped and waits for the user, with its reason in one line. */
	needsUser(project: string, buildId: string, reason: string): StoreResult<{ build: BuildRecord }> {
		try {
			const build = this.#o.store.setNeedsUser(project, buildId, reason);
			this.#event(project, build.id, "needsUser");
			return { ok: true, build };
		} catch (error) {
			return refusal(error);
		}
	}

	/** The user answered in the Build's session, so it no longer waits. */
	userReplied(project: string, buildId: string): StoreResult<{ build: BuildRecord }> {
		try {
			return { ok: true, build: this.#o.store.clearNeedsUser(project, buildId) };
		} catch (error) {
			return refusal(error);
		}
	}

	// ── Plan changes: the Build's agent proposes, a planner revises, the user decides (ADR-0018) ──

	/**
	 * The Build's agent says its plan is wrong, with a reason and what should change. Taken only from
	 * an active Build with no change waiting. In the Build's queue, so it never lands between a
	 * commit and its tick. Nothing in the Build changes until the user approves a revision.
	 */
	proposePlanChange(project: string, buildId: string, reason: string, proposal: string): Promise<StoreResult<{ build: BuildRecord }>> {
		return this.#serial(project, buildId, async () => {
			try {
				const build = this.#o.store.setPlanChange(project, buildId, reason, proposal);
				this.#event(project, build.id, "planChange");
				return { ok: true, build };
			} catch (error) {
				return refusal(error);
			}
		});
	}

	/** The planner was reopened with the proposal; `error` records why it couldn't be. */
	planChangeDelivered(project: string, buildId: string, error?: string): StoreResult<{ build: BuildRecord }> {
		try {
			return { ok: true, build: this.#o.store.markPlanChangeDelivered(project, buildId, error) };
		} catch (failure) {
			return refusal(failure);
		}
	}

	/** The user dismissed the proposal: the Build carries on with its plan. */
	dismissPlanChange(project: string, buildId: string): Promise<StoreResult<{ build: BuildRecord }>> {
		return this.#serial(project, buildId, async () => {
			try {
				if (!this.#o.store.snapshot(project).builds.find((b) => b.id === buildId)?.planChange) throw new Error(`Build ${buildId} has no plan change waiting.`);
				return { ok: true, build: this.#o.store.clearPlanChange(project, buildId) };
			} catch (error) {
				return refusal(error);
			}
		});
	}

	/** What switching the Build to the revision would do, for the user's confirmation, or why it's refused. Changes nothing. */
	revisionPreflight(project: string, buildId: string, revisionId: string): StoreResult<{ preflight: RevisionPreflight }> {
		try {
			const { from, to, tracker } = this.#o.store.revisionFor(project, buildId, revisionId);
			const ids = (tasks: readonly PlanTask[]) => new Set(tasks.map((task) => task.id));
			const before = ids(from.tasks);
			const after = ids(to.tasks);
			return {
				ok: true,
				preflight: {
					buildId: tracker.build.id, from: { id: from.plan.id, title: from.plan.title }, to: { id: to.plan.id, title: to.plan.title },
					done: tracker.tasks.filter((task) => task.done).length,
					kept: names(to.tasks.filter((task) => before.has(task.id))), added: names(to.tasks.filter((task) => !before.has(task.id))),
					removed: names(from.tasks.filter((task) => !after.has(task.id))),
				},
			};
		} catch (error) {
			return refusal(error);
		}
	}

	/**
	 * Switches the Build to the revision the user approved, in the Build's own queue. The preflight
	 * runs again first: a refusal, or one that differs from `approved` (what the user saw), changes
	 * nothing. Only the main process calls this, after the user's confirmation (invariant 1).
	 */
	switchPlan(project: string, buildId: string, revisionId: string, approved?: RevisionPreflight): Promise<StoreResult<{ build: BuildRecord; preflight: RevisionPreflight }>> {
		return this.#serial(project, buildId, async () => {
			const checked = this.revisionPreflight(project, buildId, revisionId);
			if (!checked.ok) return checked;
			if (approved !== undefined && JSON.stringify(approved) !== JSON.stringify(checked.preflight)) {
				return { ok: false, error: "The revision or the Build changed after you looked at it, so nothing was switched. Look at the revision again." };
			}
			try {
				return { ok: true, build: this.#o.store.switchBuildPlan(project, buildId, revisionId), preflight: checked.preflight };
			} catch (error) {
				return refusal(error);
			}
		});
	}

	/** One piece of work at a time per Build, in the order asked. */
	/** After the store write, so a failure here never changes the Build. */
	#event(project: string, build: string, kind: NotifyKind): void {
		try {
			this.#o.onBuildEvent?.(project, build, kind);
		} catch (error) {
			console.error(`lokkit: a Build event failed: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	/** A run of the test or setup command that `#endTests` can end, until it's over. */
	#register(project: string, buildId: string, stop: AbortController, done: Promise<unknown>): void {
		const key = `${project}\0${buildId}`;
		this.#tests.set(key, { stop, done });
		void done.then(() => {
			if (this.#tests.get(key)?.done === done) this.#tests.delete(key);
		});
	}

	/** Ends the Build's test or setup run, if there is one, and waits until its processes are gone. Inside `#serial`, so none starts after it. */
	async #endTests(project: string, buildId: string): Promise<void> {
		const run = this.#tests.get(`${project}\0${buildId}`);
		run?.stop.abort();
		await run?.done;
	}

	#serial<T>(project: string, buildId: string, work: () => Promise<T>): Promise<T> {
		const key = `${project}\0${buildId}`;
		const run = (this.#chains.get(key) ?? Promise.resolve()).then(work, work);
		const settled = run.then(() => {}, () => {});
		this.#chains.set(key, settled);
		void settled.then(() => {
			if (this.#chains.get(key) === settled) this.#chains.delete(key);
		});
		return run;
	}

	/** The Build's worktree for Lokkit's git, checked again: its own folder under Lokkit's worktrees, or nothing runs there. */
	async #tree(project: string, build: BuildRecord): Promise<BuildTree & { branch: string }> {
		const checked = checkWorktree(build.worktree, this.#o.root, this.#o.temps);
		if (!checked.ok) throw new Error(checked.message);
		if (checked.path !== build.worktree || build.worktree !== await this.#expected(project, build.id)) {
			throw new Error(`Lokkit won't work in ${build.worktree}: it isn't this Build's folder under Lokkit's worktrees.`);
		}
		return { worktree: build.worktree, gitDir: build.gitDir, branch: build.branch };
	}

	/**
	 * Refuses a branch that isn't at the last commit Lokkit recorded for the Build. The one exception
	 * is a single commit of Lokkit's own on top of it, for the next task, follow-up or waiting update: the
	 * app stopped between making that commit and recording it, so it's recorded now.
	 */
	async #repair(project: string, tracker: Tracker, tree: BuildTree): Promise<Tracker> {
		const { store, git } = this.#o;
		const { build, next } = tracker;
		const expected = lastRecorded(build);
		const head = await git.head(tree);
		if (head === expected) return tracker;
		const moved = new Error(`Build ${build.id}'s branch was changed outside Lokkit: it's at ${head.slice(0, 10)}, and Lokkit left it at ${expected.slice(0, 10)}. Lokkit commits nothing on top of that. Tell the user; they can discard the Build in Lokkit.`);
		// "ff" means the recorded commit is an ancestor of the branch; with one commit between, it's that commit's parent.
		if ((await git.mergeCheck(project, expected, build.branch)).kind !== "ff") throw moved;
		const extra = await git.commits(tree, expected);
		const [found] = extra;
		if (extra.length !== 1 || !found || found.sha !== head || found.trailers["Lokkit-Build"] !== build.id) throw moved;
		const task = found.trailers["Lokkit-Task"];
		const unverified = found.trailers["Lokkit-Unverified"] === "yes";
		if (task !== undefined && next && task === next.id) store.tick(project, build.id, task, head, unverified);
		else if (task === undefined && !next && found.trailers["Lokkit-Change"] === String(build.followUps.length + 1)) store.addFollowUp(project, build.id, head, line(found.subject, MAX_SUMMARY), unverified);
		else if (build.pendingUpdate && found.trailers["Lokkit-Update"] === String(build.followUps.length + 1) && await git.contains(project, build.branch, build.pendingUpdate.from)) {
			// ponytail: whether it changed files isn't asked again, so the setup command may run once for nothing.
			store.finishUpdate(project, build.id, head, line(found.subject, MAX_SUMMARY), { setupDue: store.snapshot(project).setupCommand !== undefined, unverified });
		}
		else throw moved;
		return store.tracker(project, build.id);
	}

	/** Rebuilds the generated docs in the worktree, so they're in the commit. A repository without Lokkit's docs is left alone. */
	async #docs(tree: BuildTree): Promise<void> {
		try {
			await updateDocs(tree.worktree);
		} catch (error) {
			if (!(error instanceof DocsWriteError)) throw error;
			throw new Error(`Lokkit couldn't update the generated docs in the worktree: ${error.message}. Fix that path, then signal again. Nothing was committed.`);
		}
	}

	async #preflight(project: string, planId: string, buildId?: string, choice: BuildChoice = {}): Promise<StartPreflight> {
		const { store, git, env } = this.#o;
		const state = store.snapshot(project);
		const plan = state.plans.find((p) => p.id === planId);
		if (!plan) throw new Error(`There's no plan ${JSON.stringify(planId)} in this project.`);
		if (plan.status !== "draft") throw new Error(`Plan ${plan.id} is ${plan.status}; only a draft can be built.`);
		if (plan.taskCount < 1) throw new Error(`Plan ${plan.id} has no tasks, so there's nothing to build.`);
		const cli = choice.cli ?? plan.buildRequest?.cli ?? state.threads.find((t) => t.id === plan.thread)?.cli;
		if (!cli) throw new Error(`Lokkit doesn't know which agent should build plan ${plan.id}. Ask the planner to request the Build.`);
		this.#capCheck(project, choice.branch !== undefined);
		const model = chosenModel(store.models()[cli]?.list, cli, choice);

		const repo = await git.repoState(project);
		if (!repo.ok) {
			throw new Error(repo.reason === "not-a-repo"
				? "This project isn't a git repository. A Build needs one: run `git init` and make a first commit."
				: "This project folder is inside a git repository, not at its top. Open the repository's top folder to build.");
		}
		// A piece of a large feature starts from the feature's branch, whatever the project folder has checked out.
		const into = featureOf(state, plan.id);
		if (into) {
			const strange = await this.#moved(project, await this.#target(project, into.feature.branch));
			if (strange !== undefined) throw choice.branch !== undefined ? new NotYet(strange, { folder: { reason: strange, branch: true } }) : new Error(strange);
			Object.assign(repo, { branch: into.feature.branch, head: await git.branchTip(project, into.feature.branch), changes: [] });
		} else if (choice.branch !== undefined && repo.branch !== choice.branch) {
			const reason = `${onBranch(repo.branch, choice.branch)} Check out ${choice.branch}, then try again.`;
			throw new NotYet(reason, { folder: { reason, branch: true } });
		}
		if (repo.head === null) throw new Error("This repository has no commit yet. Make a first commit, then approve the Build.");
		if (repo.branch === null) throw new Error("The project isn't on a branch (detached HEAD). Check out the branch the Build should merge into.");
		if (!repo.identity) throw new Error("git has no user.name and user.email for this project, so Lokkit can't commit. Set them with `git config`.");
		// Throws the message that names the missing binary and how to point Lokkit at it.
		await pickBin(cli, env.PATH ?? "", env[`LOKKIT_${cli.toUpperCase()}_BIN`] || undefined, this.#o.pathNote?.());

		let build = buildId;
		if (build === undefined) {
			do build = `b-${randomBytes(6).toString("hex")}`; while (state.builds.some((b) => b.id === build));
		} else if (typeof build !== "string" || !BUILD_ID.test(build) || state.builds.some((b) => b.id === build)) {
			throw new Error("That Build id can't be used. Approve the plan again.");
		}
		return {
			plan: { id: plan.id, title: plan.title, taskCount: plan.taskCount }, cli, build, baseBranch: repo.branch, baseSha: repo.head,
			worktree: await this.#expected(project, build), ...(state.setupCommand !== undefined ? { setupCommand: state.setupCommand } : {}), uncommitted: repo.changes,
			...(model ? { model: { id: model.id, label: model.label } } : {}), ...(choice.effort !== undefined ? { effort: choice.effort } : {}),
		};
	}

	/** The one folder a Build of this project may use: under the real worktrees root, by project key and Build id. */
	async #expected(project: string, buildId: string): Promise<string> {
		const root = await realpath(this.#o.root).catch(() => this.#o.root);
		return join(root, projectKey(project), buildId);
	}
}

/**
 * Runs one of the project's commands in a Build's worktree: `/bin/sh -c <command>`, stdin closed, in its
 * own process group, ended with that group after `timeoutMs` or once `signal` aborts. It answers when nothing of the
 * group is left, and it never throws: a command that fails, can't start (`exit` null) or runs too long gives a result.
 * The setup command runs in a new worktree and the Build goes on whatever it gives; `what` names it in its own words.
 */
export function runSetup(command: string, project: string, worktree: string, env: Readonly<Record<string, string | undefined>>, timeoutMs: number, { what = "setup command", signal }: { what?: string; signal?: AbortSignal } = {}): Promise<SetupResult> {
	if (signal?.aborted) return Promise.resolve({ exit: null, timedOut: false, tail: "" });
	const note = (error: unknown) => `Lokkit couldn't run the ${what}: ${error instanceof Error ? error.message : String(error)}`;
	return new Promise<SetupResult>((resolve) => {
		let tail: Buffer = Buffer.alloc(0);
		let exit: number | null = null;
		let exited = false;
		let settled = false;
		const child = spawn("/bin/sh", ["-c", command], {
			cwd: worktree, env: { ...childEnv(env), LOKKIT_PROJECT: project, LOKKIT_WORKTREE: worktree }, stdio: ["ignore", "pipe", "pipe"], detached: true,
		});
		const endGroup = () => {
			if (child.pid === undefined || child.pid <= 1) return;
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {
				// the group is gone
			}
		};
		const finish = (timedOut: boolean, end = "") => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal?.removeEventListener("abort", stop);
			// After the shell has ended its group was already ended, and its id may belong to another by now.
			if (!exited) endGroup();
			child.stdout?.destroy();
			child.stderr?.destroy();
			const result = { exit, timedOut, tail: (tail.toString("utf8") + end).slice(-SETUP_TAIL_BYTES) };
			void groupGone(child.pid).then(() => resolve(result));
		};
		const stop = () => finish(false);
		signal?.addEventListener("abort", stop);
		const timer = setTimeout(() => finish(!exited), timeoutMs);
		const keep = (chunk: Buffer) => void (tail = Buffer.concat([tail, chunk]).subarray(-SETUP_TAIL_BYTES));
		child.stdout?.on("data", keep);
		child.stderr?.on("data", keep);
		child.on("error", (error) => finish(false, note(error)));
		// When the shell ends, anything it left running in its group ends too, which closes the output.
		child.on("exit", (code, killed) => {
			// Ended by a signal: the number a shell gives it, so null always means it never started.
			exit = code ?? (killed ? 128 + constants.signals[killed] : null);
			exited = true;
			endGroup();
		});
		child.on("close", () => finish(false));
		// Some failures to start throw at once: an environment too large, or a line with a NUL.
	}).catch((error: unknown) => ({ exit: null, timedOut: false, tail: note(error) }));
}

/** Resolves once no process of the ended group is left, so its folder can be removed or merged; after 2 seconds at most. */
async function groupGone(pid: number | undefined): Promise<void> {
	if (pid === undefined || pid <= 1) return;
	for (let i = 0; i < 200; i++) {
		try {
			process.kill(-pid, 0);
		} catch {
			return;
		}
		await sleep(10);
	}
}

function notReady(tracker: Tracker): string {
	if (tracker.build.status !== "active") return `Build ${tracker.build.id} is ${tracker.build.status}.`;
	if (tracker.build.planChange) return PLAN_CHANGE_WAITING;
	if (tracker.build.pendingUpdate) return `The Build is being brought up to date with ${tracker.build.baseBranch}, and that isn't finished.`;
	if (tracker.next) return `The Build isn't finished: its next task is "${tracker.next.title}".`;
	return "The Build has a change request its agent hasn't finished.";
}

/** Rebuilds the decisions index in the project's checkout or a Build's worktree, mid-merge; a refusal fails the merge, which is then aborted. */
async function rebuildOnly(project: string): Promise<void> {
	const { errors } = await rebuildIndex(project);
	if (errors.length) throw new Error(`Lokkit couldn't rebuild the decisions index: ${errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`);
}

function names(tasks: readonly PlanTask[]): TaskNames {
	return { count: tasks.length, titles: tasks.slice(0, MAX_PREFLIGHT_NAMES).map((task) => task.title) };
}

const commandFailed = (what: string, { exit, timedOut }: Pick<SetupResult, "exit" | "timedOut">): string =>
	timedOut ? `The ${what} took longer than 10 minutes` : exit === null ? `Lokkit couldn't run the ${what}` : `The ${what} failed (exit ${exit})`;

const STRAY_DECISIONS = "Lokkit would rebuild the decisions index, but the project's decisions folder has files git doesn't track. Commit or remove them, then merge.";
const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);

/** Why the checkout isn't the one needed. */
export const onBranch = (now: string | null, needed: string) => `The project is on ${now ?? "no branch"}, not ${needed}.`;
const movedText = (base: string) => `${base} has moved since this Build was brought up to date with it.`;

function conflictText(base: string): string {
	return `The Build conflicts with ${base}, so Lokkit won't merge it. Nothing was changed. Resolve it outside Lokkit, or discard the Build and build the plan again from the new ${base}.`;
}

/** Text as one line of at most `max` characters, with control characters gone. */
function line(text: unknown, max: number): string {
	return typeof text === "string" ? text.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim() : "";
}

/** build.md: a summary that starts "unverified:" (any case) says the agent couldn't check something (ADR-0042). */
const isUnverified = (summary: unknown): boolean => typeof summary === "string" && /^unverified:/i.test(summary.trim());
/** The trailer that keeps that mark for git readers; the store keeps it on the tick or follow-up. */
const unverifiedTrailer = (unverified: boolean): (readonly [string, string])[] => unverified ? [["Lokkit-Unverified", "yes"]] : [];

/** A commit message: the subject, the agent's one-line summary when it adds something, then Lokkit's trailers. */
function message(subject: string, fallback: string, summary: string | undefined, trailers: readonly (readonly [string, string])[]): string {
	const first = line(subject, SUBJECT_CHARS) || fallback;
	const second = line(summary, MAX_SUMMARY);
	return `${first}\n\n${second && second !== first ? `${second}\n\n` : ""}${trailers.map(([name, value]) => `${name}: ${value}`).join("\n")}\n`;
}

function refusal(error: unknown): { ok: false; error: string } {
	return { ok: false, error: error instanceof Error ? error.message : String(error) };
}

/**
 * The model a Build was approved with: one in the agent's saved list (M8b), and an effort that model
 * offers. None chosen is the agent's default. Never free text from the window.
 */
function chosenModel(list: readonly ModelOption[] | undefined, cli: Cli, { model, effort }: BuildChoice): ModelOption | undefined {
	if (model === undefined) {
		if (effort !== undefined) throw new Error("Choose a model to choose its effort.");
		return undefined;
	}
	const agent = cli === "claude" ? "Claude Code" : "Codex";
	if (!list) throw new Error(`Start a ${agent} session once to list its models.`);
	const found = list.find((m) => m.id === model);
	if (!found) throw new Error(`That model isn't in ${agent}'s list. Choose another.`);
	if (effort !== undefined && !found.efforts.includes(effort)) throw new Error(`${found.label} doesn't offer that effort. Choose another.`);
	return found;
}

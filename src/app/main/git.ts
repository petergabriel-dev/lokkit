// Lokkit's only way to run git (M4a; ADR-0004, ADR-0016). No Electron, so tests run it under plain Node.
//
// A Build worktree holds files an agent wrote, and Lokkit's git runs outside every sandbox, so no call
// here trusts the worktree (invariants 3 and 4):
// - a Build call names its git directory and work tree itself, from the Build record. The worktree's
//   own `.git` file is never read, so rewriting it changes nothing;
// - hooks and fsmonitor are off for every call, whatever the repository's config or a tracked hook
//   folder says, and no diff runs an external driver or a textconv program;
// - every call is one execFile with an argument list: no shell, GIT_* removed from the environment,
//   no terminal prompt, a time limit and an output cap. The one other start is `#talk`, for a fetch and a push: they
//   run programs the project's own config names, so they go under the agents' sandbox rule, in a process group of their own;
// - a commit goes only to the branch the caller names, and a merge that would conflict changes nothing.
import { execFile, spawn, type ExecFileException } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { access, copyFile, lstat, readdir, readFile, readlink, rm, rmdir, stat, unlink } from "node:fs/promises";
import { basename, delimiter, dirname, isAbsolute, join, resolve as absolute, sep } from "node:path";
import type { Readable } from "node:stream";
import { endGroup } from "./codex.ts";
import { childEnv, FIX_ID } from "./policy.ts";

/** A Build's worktree with the git directory Lokkit recorded when it made it, before any agent ran. */
export interface BuildTree {
	worktree: string;
	gitDir: string;
}

/** The project's main checkout (a folder path), or a Build's worktree. */
export type Where = string | BuildTree;

export interface StatusEntry {
	/** Git's two status letters, such as " M" or "??". */
	xy: string;
	path: string;
	/** An agent settings file, which Lokkit never commits. */
	agentSettings: boolean;
}

export interface FileChange {
	/** A (added), M (modified), D (deleted) or T (type changed). */
	status: string;
	path: string;
}

export interface CommitInfo {
	sha: string;
	subject: string;
	/** Trailers by name, such as "Lokkit-Task". The last value wins. */
	trailers: Record<string, string>;
	files: FileChange[];
	diff: string;
	/** The diff was cut at the output cap. */
	truncated: boolean;
	/** ADR-0048: git gave no diff for a merge that had one, so what was changed by hand isn't known. */
	unread?: true;
}

/**
 * How the start of an update ended (ADR-0048): merged, and not committed yet; these files conflict; or git refused, with
 * its own first line, and changed nothing.
 */
export type UpdateStart = { kind: "merged" } | { kind: "conflict"; files: string[] } | { kind: "refused"; reason: string };

export type RepoState =
	| { ok: false; reason: "not-a-repo" }
	/** Inside a repository; `root` is its top folder. */
	| { ok: false; reason: "not-the-root"; root: string }
	| {
		ok: true;
		gitDir: string;
		/** null when HEAD is detached. */
		branch: string | null;
		/** null before the first commit. */
		head: string | null;
		/** Tracked files with uncommitted changes. */
		changes: string[];
		/** user.name and user.email are both set, so git can commit. */
		identity: boolean;
	};

/** Why a project can't take a Build, the first that applies; no `need` and not `ready`: HEAD is detached. */
export interface BuildNeeds {
	ready: boolean;
	need?: "tools" | "repository" | "top" | "commit" | "identity";
	/** With `top`: the repository's top folder. */
	root?: string;
}

/** What someone started and hasn't finished in the project folder, in Lokkit or outside it. */
export type Busy = "merge" | "rebase" | "cherry-pick" | "revert";

/** The project folder as the Git pane shows it (docs/design/components/GitPane.md). */
export interface RepoSummary {
	/** null when HEAD is detached. During a rebase, the branch being rebased. */
	branch: string | null;
	/** null before the first commit. */
	head: string | null;
	/** Every uncommitted file: new ones too, ignored ones and agent settings files left out. */
	files: number;
	busy?: Busy;
	/** The one the branch follows, else `origin`, else the only one. `word` is what the page calls it. */
	remote?: { name: string; word: string };
	/** Commits to push and to pull. Absent when the branch isn't on that remote. */
	ahead?: number;
	behind?: number;
}

export interface BranchRow {
	name: string;
	/** Its last commit's time. */
	at: string;
	current?: true;
	/** How many commits it has that the default branch doesn't. Absent without a default branch. */
	ahead?: number;
	/** The folder of another worktree that has it checked out. */
	worktree?: string;
}

/** At most MAX_BRANCH_ROWS rows, and how many there are. */
export interface BranchGroup {
	rows: BranchRow[];
	total: number;
}

export interface BranchList {
	/** The default branch's name. */
	base?: string;
	/** The current branch, the default one, then the rest by last commit. */
	recent: BranchGroup;
	/** The remote's branches with no local one of that name. */
	remote: BranchGroup;
	/** Local branches that the default one already holds. */
	merged: BranchGroup;
	/** Whether the searched text can be a new branch's name, spaces as dashes, or why not. Absent for no text and for a branch's exact name. */
	create?: { name: string } | { refused: string };
}

/** A file that a switch would write, change or remove, and that isn't in a commit here. */
export interface InTheWay {
	path: string;
	/** Why Lokkit can't commit it: git ignores it, or it is an agent settings file. */
	kept?: "ignored" | "settings";
}

/** An InTheWay with its changes since the last commit: its diff from the first hunk on, or a word in place of one. A kept file has neither, nor has one of which only the mode changed. */
export interface WayChange extends InTheWay {
	diff?: string;
	word?: "binary" | "empty" | "long";
}

/** What there is to commit in the project folder: the first MAX_LISTED files by path, of `total`. */
export interface Uncommitted {
	branch: string | null;
	head: string | null;
	/** Each with its changes, and a print of what it holds, taken before the changes were read. */
	files: (WayChange & { print: string })[];
	total: number;
	/** Uncommitted agent settings files, which Lokkit never commits: the first one, and how many. */
	settings?: { path: string; count: number };
}

/** A branch to switch the project folder to: one that is here, one that only the remote has, or a new one at the current commit. */
export interface BranchTarget {
	to: string;
	how: "here" | "remote" | "new";
}

/**
 * What a pull would bring in, from what the last check of the remote found. `commit` is where the branch goes: the
 * remote's own commit, or with commits on both sides a merge commit that is made and that nothing points to yet.
 */
export type Pull =
	| { kind: "none" }
	| { kind: "forward"; from: string; commit: string; behind: number; ahead: number }
	| { kind: "conflict"; files: string[]; from: string; theirs: string; /** What git makes of the two, with markers. */ tree: string }
	/** In words, without what was or wasn't changed. */
	| { kind: "refused"; error: string };

/** The two commits of a pull that clashed: the branch's own, and the remote's. */
export interface FixSides {
	ours: string;
	theirs: string;
}

/** A clashing merge under way in a folder of its own (ADR-0055): the files that clash, and the tree of the folder as git left it, markers and all. */
export interface FixStart {
	files: string[];
	start: string;
}

/** What a fix's folder holds: the tree that would be committed, the files that still have a marker, and those without one that are as git left them, so that nobody chose a side. */
export interface FixLook {
	tree: string;
	markers: string[];
	undecided: string[];
}

/** One file of a finished fix. Taken whole from one side, or deleted, it has no diff; otherwise what was changed by hand, as a WayChange. `also`: it didn't clash. */
export interface FixFile extends WayChange {
	side?: "yours" | "theirs" | "deleted";
	also?: true;
}

/** What git and the server said when a check or a push failed, cleaned for the page: no name or secret of an address, and no path on this Mac. */
export interface Said {
	/** At most SAID_LINES lines and SAID_CHARS characters; "" when nothing was said. */
	text: string;
	/** It looks as if signing in to the remote failed. */
	signIn?: true;
}

/** How a push that git started has ended. `behind`: the remote has commits this side lacks. `unknown`: git never said, so the remote may have it. */
export type Pushed = { kind: "sent" } | { kind: "behind" } | { kind: "refused" | "unknown"; said: Said };

/** Whether Lokkit can push a branch to the one place it shows: not with Git LFS, and not where git itself would send it elsewhere or to more places. */
export interface Pushable {
	cannot?: "lfs" | "elsewhere";
	/** The project has a pre-push hook of its own that can run. Lokkit runs none. */
	hook?: true;
}

/** The newest MAX_COMMITS commits that a push would send or a pull bring in, and how many there are. `tip` is the commit they lead to. */
export interface CommitList {
	tip: string;
	commits: { id: string; title: string }[];
	total: number;
}

export type MergeCheck = { kind: "ff" } | { kind: "merge" } | { kind: "conflict"; files: string[] };
export type MergeResult = { kind: "ff" | "merge"; commit: string; regenerated?: true } | { kind: "conflict"; files: string[] };

/**
 * A merge's one generated file and how to rebuild it. When the merge conflicts in exactly this file,
 * Lokkit rebuilds it and commits the merge (ADR-0009). Only the decisions index is ever passed:
 * never AGENTS.md or CLAUDE.md, whose pointer blocks sit among the user's own text.
 */
export interface Regenerate {
	file: string;
	rebuild(): Promise<void>;
}

export class GitError extends Error {
	readonly code: number | null;
	readonly stderr: string;
	/** Set only when a check of the remote ran and failed. */
	readonly said?: Said;
	constructor(message: string, code: number | null, stderr: string, said?: Said) {
		super(message);
		this.name = "GitError";
		this.code = code;
		this.stderr = stderr;
		if (said) this.said = said;
	}
}

export const GIT_TIMEOUT_MS = 120_000;
/** A fetch or a push may move a lot over a slow line. */
export const FETCH_TIMEOUT_MS = 10 * 60_000;
/** A switch may wait for a filter that downloads the files. */
export const SWITCH_TIMEOUT_MS = 10 * 60_000;
/** Apple's git without its developer tools only opens an install window, and `xcode-select -p` says whether they're there. */
const APPLE = { git: "/usr/bin/git", select: "/usr/bin/xcode-select" };
const SELECT_TIMEOUT_MS = 5000;
export const GIT_OUTPUT_CAP = 4 * 1024 * 1024;
/** The checks of a switch read their lists whole, or fail: a list that was cut could hide a file. */
const WHOLE_LIST_CAP = 64 * 1024 * 1024;
/** The most diff text kept for one commit; a longer diff is cut and marked truncated. */
export const DIFF_CAP = 256 * 1024;
/** M11a: the most paths `files` answers; a longer list is cut (ATTACHMENT_LIMITS.files in policy.ts). */
export const MAX_FILES = 20_000;
/** M10c: the most uncommitted files fingerprint reads; more is refused, never cut. */
export const MAX_FINGERPRINT = 5000;

/** The most branches of one group in a list. */
export const MAX_BRANCH_ROWS = 50;
/** Above this many uncommitted files a summary's number may be too low, but never this low. */
export const MAX_UNCOMMITTED = 5000;
/** The most files the files panel lists, and the most diff text for all of them. */
export const MAX_LISTED = 200;
export const LISTED_DIFF_CAP = 1024 * 1024;
/** The most commits a push's or a pull's list names. */
export const MAX_COMMITS = 20;
/** The most that is read of what a fetch or a push prints, and the most of it that reaches the page. */
const TALK_CAP = 64 * 1024;
const SAID_LINES = 4;
const SAID_CHARS = 500;
const COUNTS_AT_ONCE = 16;
const FILES_AT_ONCE = 16;

// Passed before the subcommand on every call. `-c` values also reach any git process git starts itself.
const SAFE: readonly string[] = [
	"--no-pager",
	"-c", "core.hooksPath=/dev/null",
	"-c", "core.fsmonitor=false",
	// No background git left running after a call returns.
	"-c", "gc.auto=0",
	"-c", "maintenance.auto=false",
	"-c", "advice.addEmbeddedRepo=false",
	// A worktree's `.git` file names its git directory by absolute path, whatever the user's own config says.
	"-c", "worktree.useRelativePaths=false",
];
const NO_DRIVERS: readonly string[] = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-renames"];
/** Conflict markers as `git merge` writes them by default, whatever the user's config, and no recorded resolutions. */
const PLAIN_MERGE: readonly string[] = ["-c", "merge.conflictStyle=merge", "-c", "rerere.enabled=false"];
const NO_IDENTITY = "Git has no user.name and user.email here, so Lokkit can't merge the two. Set them, then pull again.";
const SHA = /^[0-9a-f]{40,64}$/;

// Files that set an agent's own limits or hooks. A Build never changes them in the project: the
// sandbox denies a Claude Code Build the writes, and Lokkit leaves them out of every Build commit
// (user decision, 2026-12-10; live-session checklist 10.1, BF2). Any letter case, since macOS volumes
// ignore it, and `.claude` itself when it isn't a folder, since a link there would stand in for the files.
const AGENT_SETTINGS = /(^|\/)(\.claude(\/settings(\.local)?\.json)?|\.codex(\/.*)?)$/i;

/** True for a path, relative to the repository root, that Lokkit never commits for a Build. */
export function isAgentSettings(path: string): boolean {
	return AGENT_SETTINGS.test(path);
}

/** Not a repository inside the project, nor a new file that was staged and is gone again: git has nothing to commit for either. */
const committable = ({ xy, path }: { xy: string; path: string }): boolean => xy !== "AD" && !path.endsWith("/");

interface RunOptions {
	stdin?: string;
	/** Exit codes that aren't errors. Default [0]. */
	ok?: readonly number[];
	/** Cut the output at this many bytes and report `truncated`, instead of failing at the cap. */
	truncateAt?: number;
	/** Fail at this many bytes in place of GIT_OUTPUT_CAP. */
	cap?: number;
	/** `-c name=value` pairs of this call's own, after SAFE. */
	config?: readonly string[];
	/** In place of the usual time limit. */
	timeoutMs?: number;
	/** Another index file than the folder's own. */
	index?: string;
}

interface Run {
	stdout: string;
	stderr: string;
	code: number;
	truncated: boolean;
}

/** Starts a program under the agents' sandbox rule (`wrapCommand` with `sandboxProfile([dataDir])`), given its absolute path. */
export type Wrap = (bin: string, args: readonly string[]) => { command: string; args: string[] };

export class Git {
	readonly #parent: Readonly<Record<string, string | undefined>>;
	readonly #timeoutMs: number;
	readonly #apple: typeof APPLE;
	readonly #wrap: Wrap | undefined;
	readonly #fetchTimeoutMs: number;
	readonly #switchTimeoutMs: number;

	/** `env` is the app's environment: PATH finds git, HOME finds the user's own git config. Read on each call: its PATH may change. Without `wrap` it never fetches or pushes. `apple` is for tests. */
	constructor(env: Readonly<Record<string, string | undefined>>, options: { timeoutMs?: number; fetchTimeoutMs?: number; switchTimeoutMs?: number; wrap?: Wrap; apple?: typeof APPLE } = {}) {
		this.#parent = env;
		this.#timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
		this.#apple = options.apple ?? APPLE;
		this.#wrap = options.wrap;
		this.#fetchTimeoutMs = options.fetchTimeoutMs ?? FETCH_TIMEOUT_MS;
		this.#switchTimeoutMs = options.switchTimeoutMs ?? SWITCH_TIMEOUT_MS;
	}

	// --- reading ---------------------------------------------------------------------------------

	/** What Lokkit needs to know about the project's main checkout before it starts or merges a Build. */
	async repoState(project: string): Promise<RepoState> {
		const found = await this.#run(project, ["rev-parse", "--show-toplevel", "--absolute-git-dir"], { ok: [0, 128] });
		if (found.code !== 0) return { ok: false, reason: "not-a-repo" };
		const [root, gitDir] = found.stdout.split("\n");
		if (root !== project || !gitDir) return { ok: false, reason: "not-the-root", root };
		const changes = (await this.#statusEntries(project, ["--untracked-files=no"])).map((entry) => entry.path);
		const name = await this.#run(project, ["config", "--get", "user.name"], { ok: [0, 1] });
		const email = await this.#run(project, ["config", "--get", "user.email"], { ok: [0, 1] });
		return {
			ok: true, gitDir, changes,
			branch: await this.branch(project),
			head: await this.#revParse(project, "HEAD"),
			identity: name.stdout.trim() !== "" && email.stdout.trim() !== "",
		};
	}

	/** Whether the project can take a Build, and if not, the first thing it needs. Approving a Build checks again. */
	async buildNeeds(project: string): Promise<BuildNeeds> {
		if (await this.#tool() === undefined) return { ready: false, need: "tools" };
		let repo: RepoState;
		try {
			repo = await this.repoState(project);
		} catch (error) {
			if (toolsGone(error)) return { ready: false, need: "tools" };
			throw error;
		}
		if (!repo.ok) return repo.reason === "not-a-repo" ? { ready: false, need: "repository" } : { ready: false, need: "top", root: repo.root };
		if (repo.head === null) return { ready: false, need: "commit" };
		if (!repo.identity) return { ready: false, need: "identity" };
		return { ready: repo.branch !== null };
	}

	/** The project folder's branch and what there is to commit, push and pull; undefined without git's tools, outside a repository and below its top folder. */
	async summary(project: string): Promise<RepoSummary | undefined> {
		const gitDir = await this.#top(project);
		if (gitDir === undefined) return undefined;
		const status = await this.#run(project, ["status", "--porcelain=v2", "--branch", "--no-ahead-behind", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=all"], { truncateAt: GIT_OUTPUT_CAP });
		const fields = status.stdout.split("\0");
		// What follows the last separator: nothing, or half an entry where the output was cut.
		fields.pop();
		const header = (name: string) => fields.find((field) => field.startsWith(`# ${name} `))?.slice(name.length + 3);
		// The path comes after 8 fields, 10 for a conflicted file, or only the mark of a new one.
		const entries = fields.filter((field) => !field.startsWith("#")).map((field) => ({ xy: field[0] === "?" ? "??" : field.slice(2, 4), path: field.split(" ").slice(field[0] === "?" ? 1 : field[0] === "u" ? 10 : 8).join(" ") }));
		const files = new Set(entries.filter(committable).map(({ path }) => path).filter((path) => !isAgentSettings(path))).size;
		const { busy, rebasing } = await underWay(gitDir);
		const [oid, on] = [header("branch.oid"), header("branch.head")];
		// "(detached)" can also be a branch's name.
		const branch = rebasing ?? (on === undefined || on === "(detached)" ? await this.branch(project) : on);
		const head = oid === undefined || oid === "(initial)" ? null : oid;
		const { remote, ref } = await this.#remoteOf(project, branch);
		const summary: RepoSummary = { branch, head, files: status.truncated ? Math.max(files, MAX_UNCOMMITTED + 1) : files, ...(busy ? { busy } : {}), ...(remote ? { remote } : {}) };
		if (branch === null || head === null || ref === undefined || await this.#revParse(project, ref) === null) return summary;
		const [ahead, behind] = (await this.#run(project, ["rev-list", "--left-right", "--count", `refs/heads/${branch}...${ref}`])).stdout.trim().split("\t").map(Number);
		return { ...summary, ahead: ahead!, behind: behind! };
	}

	/**
	 * The branches whose name holds `query`, in three groups, without Lokkit's own; undefined where `summary` is. The page's
	 * text only filters here: it never reaches git.
	 */
	async branches(project: string, query = ""): Promise<BranchList | undefined> {
		if (await this.#top(project) === undefined) return undefined;
		const current = await this.branch(project);
		const { remote } = await this.#remoteOf(project, current);
		// A folder's name can hold a line break, so each ref is five fields that each end in a NUL. The newest first.
		// ponytail: about 25,000 refs fit in the output cap, and more is an error. Upgrade path: read them in pages.
		const out = await this.#run(project, ["for-each-ref", "--sort=refname", "--sort=-committerdate", `--format=${["refname", "objectname", "committerdate:unix", "worktreepath", "symref"].map((field) => `%(${field})%00`).join("")}`, "refs/heads", "refs/remotes"]);
		const fields = out.stdout.split("\0");
		const local = new Map<string, Ref>(), away = new Map<string, Ref>();
		const under = remote && `refs/remotes/${remote.name}/`;
		let main: string | undefined;
		for (let i = 0; i + 5 < fields.length; i += 5) {
			const [ref = "", sha = "", seconds, worktree = "", symref = ""] = fields.slice(i, i + 5);
			const full = ref.replace(/^\n/, "");
			if (under && full === `${under}HEAD`) main = symref.startsWith(under) ? symref.slice(under.length) : undefined;
			// Another name for a branch, not a branch.
			if (symref) continue;
			const found = { sha, at: new Date(Number(seconds) * 1000).toISOString(), ...(worktree && worktree !== project ? { worktree } : {}) };
			if (full.startsWith("refs/heads/")) local.set(full.slice("refs/heads/".length), found);
			else if (under && full.startsWith(under)) away.set(full.slice(under.length), found);
		}
		const base = main !== undefined && (local.has(main) || away.has(main)) ? main : ["main", "master"].find((name) => local.has(name));
		const baseSha = base === undefined ? undefined : (local.get(base) ?? away.get(base))!.sha;
		const held = new Set(baseSha === undefined ? [] : (await this.#run(project, ["for-each-ref", `--merged=${baseSha}`, "--format=%(refname)", "refs/heads"])).stdout.split("\n").map((ref) => ref.slice("refs/heads/".length)));
		const typed = query.trim(), wanted = typed.toLowerCase();
		const shown = (name: string) => !name.startsWith("lokkit/") && name.toLowerCase().includes(wanted);
		const first = [...new Set([current, base])].filter((name): name is string => typeof name === "string" && local.has(name));
		const rest = [...local.keys()].filter((name) => !first.includes(name));
		const group = async (names: readonly string[], refs: ReadonlyMap<string, Ref>): Promise<BranchGroup> => {
			const all = names.filter(shown);
			// The branch of exactly that name comes first.
			if (all.includes(typed)) all.unshift(...all.splice(all.indexOf(typed), 1));
			const rows = await atMost(COUNTS_AT_ONCE, all.slice(0, MAX_BRANCH_ROWS), async (name): Promise<BranchRow> => {
				const { sha, at, worktree } = refs.get(name)!;
				const isCurrent = refs === local && name === current;
				const ahead = baseSha === undefined ? undefined : sha === baseSha || (refs === local && held.has(name)) ? 0 : Number((await this.#run(project, ["rev-list", "--count", `${baseSha}..${sha}`])).stdout);
				return { name, at, ...(isCurrent ? { current: true as const } : {}), ...(ahead === undefined ? {} : { ahead }), ...(worktree !== undefined && !isCurrent ? { worktree } : {}) };
			});
			return { rows, total: all.length };
		};
		return {
			...(base === undefined ? {} : { base }),
			recent: await group([...first, ...rest.filter((name) => !held.has(name))], local),
			remote: await group([...away.keys()].filter((name) => !local.has(name)), away),
			merged: await group(rest.filter((name) => held.has(name)), local),
			...creatable(typed, [...local.keys(), ...away.keys()]),
		};
	}

	/** Every branch's name: those here, and those of each remote. For a name that no list of rows is needed for. */
	async branchNames(project: string): Promise<{ here: string[]; away: { remote: string; name: string }[] }> {
		// "%(refname:lstrip=…)" can't split a remote whose name holds a slash, so the longest that fits is its remote.
		const [refs, remotes] = await Promise.all([this.#run(project, ["for-each-ref", "--format=%(refname)%00%(symref)%00", "refs/heads", "refs/remotes"]), this.#run(project, ["remote"])]);
		const known = remotes.stdout.split("\n").filter(Boolean).sort((a, b) => b.length - a.length);
		const fields = refs.stdout.split("\0");
		const here: string[] = [], away: { remote: string; name: string }[] = [];
		for (let i = 0; i + 1 < fields.length; i += 2) {
			const ref = fields[i]!.replace(/^\n/, "");
			// Another name for a branch, not a branch.
			if (fields[i + 1]) continue;
			if (ref.startsWith("refs/heads/")) here.push(ref.slice("refs/heads/".length));
			const remote = known.find((name) => ref.startsWith(`refs/remotes/${name}/`));
			if (remote !== undefined) away.push({ remote, name: ref.slice(`refs/remotes/${remote}/`.length) });
		}
		return { here, away };
	}

	/** The git directory of a project that is a repository's top folder; undefined for any other folder and without git's tools. */
	async #top(project: string): Promise<string | undefined> {
		if (await this.#tool() === undefined) return undefined;
		try {
			const found = await this.#run(project, ["rev-parse", "--show-toplevel", "--absolute-git-dir"], { ok: [0, 128] });
			const [root, gitDir] = found.stdout.split("\n");
			return found.code === 0 && root === project ? gitDir : undefined;
		} catch (error) {
			if (toolsGone(error)) return undefined;
			throw error;
		}
	}

	/**
	 * The remote a branch goes with, and the ref that holds the branch as it was there at the last check. Never its address,
	 * which can hold a token: only whether it is on github.com is read from it.
	 */
	async #remoteOf(project: string, branch: string | null): Promise<{ remote?: { name: string; word: string }; ref?: string }> {
		const names = (await this.#run(project, ["remote"])).stdout.split("\n").filter(Boolean);
		const [upstream = "", follows = ""] = branch === null ? [] : (await this.#run(project, ["for-each-ref", "--format=%(upstream)%00%(upstream:remotename)", `refs/heads/${branch}`])).stdout.replace(/\n$/, "").split("\0");
		// A branch can also follow a local one ("."), or name an address in place of a remote.
		const own = names.includes(follows);
		const name = own ? follows : names.includes("origin") ? "origin" : names.length === 1 ? names[0] : undefined;
		if (name === undefined) return {};
		const address = await this.#run(project, ["remote", "get-url", "--", name], { ok: [0, 2, 128] });
		const under = `refs/remotes/${name}/`;
		return {
			remote: { name, word: address.code === 0 && hostOf(address.stdout.split("\n")[0]!) === "github.com" ? "GitHub" : name },
			...(branch === null ? {} : { ref: own && upstream.startsWith(under) ? upstream : `${under}${branch}` }),
		};
	}

	/** PATH's git, or undefined when it can't run. Apple's own is never run without its tools: that would open their install window. */
	async #tool(): Promise<string | undefined> {
		let found: string | undefined;
		for (const dir of (this.#parent.PATH ?? "").split(delimiter).filter(isAbsolute)) {
			const path = join(dir, "git");
			if (await access(path, constants.X_OK).then(() => true, () => false)) {
				found = path;
				break;
			}
		}
		if (found !== this.#apple.git) return found;
		return new Promise((resolve, reject) => {
			const child = execFile(this.#apple.select, ["-p"], { env: this.#env(), timeout: SELECT_TIMEOUT_MS }, (error) => {
				if (error?.killed) reject(new GitError(`xcode-select took longer than ${SELECT_TIMEOUT_MS / 1000} seconds`, null, ""));
				else resolve(error ? undefined : found);
			});
			child.stdin?.end();
		});
	}

	/** The commit HEAD is at. Throws when there is none. */
	async head(where: Where): Promise<string> {
		const sha = await this.#revParse(where, "HEAD");
		if (!sha) throw new GitError("git: HEAD has no commit", null, "");
		return sha;
	}

	/** The branch HEAD is on, or null when it's detached. */
	async branch(where: Where): Promise<string | null> {
		const ref = await this.#run(where, ["symbolic-ref", "--quiet", "--short", "HEAD"], { ok: [0, 1] });
		// Only the line's end: a name can end in a space git allows, such as a no-break one.
		return ref.code === 0 ? ref.stdout.replace(/\n$/, "") : null;
	}

	/** Uncommitted changes in a Build's worktree, untracked files included. */
	status(tree: BuildTree): Promise<StatusEntry[]> {
		return this.#statusEntries(tree, ["--untracked-files=all"]);
	}

	/**
	 * M10c (ADR-0032): each uncommitted file of the main checkout, untracked ones included and ignored
	 * ones left out, with its status letters and what it holds now: a file's SHA-1, a link's target, or
	 * "-" when nothing is there. Two fingerprints of one path differ when either changed. Hashed in Node,
	 * not with `git hash-object`, so a broken link, a nested repository or a deleted file can't fail the batch.
	 * `paths` limits it to those.
	 */
	async fingerprint(project: string, paths?: readonly string[]): Promise<Map<string, string>> {
		if (paths?.length === 0) return new Map();
		const entries = await this.#statusEntries(project, ["--untracked-files=all", ...(paths ? ["--", ...paths.map(literal)] : [])]);
		if (entries.length > MAX_FINGERPRINT) throw new GitError(`The checkout has more than ${MAX_FINGERPRINT} uncommitted files, so Lokkit can't tell which ones a conversation changes.`, null, "");
		const prints = new Map<string, string>();
		let next = 0;
		const worker = async () => {
			while (next < entries.length) {
				const { xy, path } = entries[next++];
				prints.set(path, `${xy}:${await contentOf(join(project, path))}`);
			}
		};
		await Promise.all(Array.from({ length: Math.min(16, entries.length) }, worker));
		return prints;
	}

	/**
	 * The files in the way of switching the project folder to commit `to`: uncommitted or ignored here, and written, changed
	 * or removed by the switch. `others` counts the uncommitted files that would come along. Stricter than git, which brings
	 * a deleted file back without a word, and wider: a plain switch overwrites an ignored file. A repository inside the
	 * project is left out, since git refuses to touch what it holds. Changes nothing.
	 */
	async inTheWay(project: string, to: string): Promise<{ files: InTheWay[]; others: number }> {
		checkSha(to);
		const from = await this.head(project);
		const whole = { cap: WHOLE_LIST_CAP };
		const [differ, entries] = await Promise.all([this.#between(project, from, to), this.#statusEntries(project, ["--untracked-files=all"], whole)]);
		const uncommitted = new Set(entries.map((entry) => entry.path));
		const found = new Set([...uncommitted].filter((path) => differ.has(path)));
		// What stands here where the switch writes: only a path the last commit has unchanged needs no look.
		const look = [...differ].filter(([path, letter]) => letter === "A" || (letter !== "D" && uncommitted.has(path))).map(([path]) => path);
		const unknown: string[] = [], ignored = new Set<string>();
		for (const path of await standing(project, look)) if (uncommitted.has(path)) found.add(path); else unknown.push(path);
		if (unknown.length) {
			// Neither uncommitted nor committed: git ignores it. The disk can spell git's own name in another case.
			const names = new Set([...uncommitted, ...(await this.#run(project, ["ls-files", "-z", "--cached"], whole)).stdout.split("\0").filter(Boolean)]);
			const strange = unknown.filter((path) => !names.has(path));
			const folded = new Map(strange.length ? [...names].map((name) => [fold(name), name]) : []);
			for (const path of strange) {
				const name = folded.get(fold(path));
				if (name !== undefined && await sameFile(join(project, path), join(project, name))) {
					if (uncommitted.has(name)) found.add(name);
				} else {
					ignored.add(path);
					found.add(path);
				}
			}
		}
		const files = [...found].sort().map((path): InTheWay => ({ path, ...(ignored.has(path) ? { kept: "ignored" as const } : isAgentSettings(path) ? { kept: "settings" as const } : {}) }));
		return { files, others: entries.filter((entry) => !entry.agentSettings && !found.has(entry.path)).length };
	}

	/** Every path that two commits don't have alike, with git's letter for it: "A" only `to` has, "D" only `from` has. Submodules are left out. */
	async #between(project: string, from: string, to: string): Promise<Map<string, string>> {
		const raw = await this.#run(project, ["diff", "--raw", "-z", "--ignore-submodules=all", ...NO_DRIVERS, from, to, "--"], { cap: WHOLE_LIST_CAP });
		const fields = raw.stdout.split("\0");
		const paths = new Map<string, string>();
		// ":<mode> <mode> <id> <id> <letter>", then the path.
		for (let i = 0; i + 1 < fields.length; i += 2) paths.set(fields[i + 1]!, fields[i]!.at(-1)!);
		return paths;
	}

	async #inHead(project: string, path: string): Promise<boolean> {
		return (await this.#run(project, ["cat-file", "-e", `HEAD:${path}`], { ok: [0, 1, 128] })).code === 0;
	}

	/** The commit the project folder would be at after a switch; null when that branch isn't there. */
	async switchTip(project: string, { to, how }: BranchTarget): Promise<string | null> {
		if (how === "new") return this.head(project);
		return this.#revParse(project, how === "here" ? `refs/heads/${plain(to)}` : await this.#remoteRef(project, to) ?? "");
	}

	/** The ref of the remote's branch of that name, on the remote that the list of branches shows. */
	async #remoteRef(project: string, name: string): Promise<string | undefined> {
		const { remote } = await this.#remoteOf(project, await this.branch(project));
		return remote && `refs/remotes/${remote.name}/${plain(name)}`;
	}

	/** With no branch checked out: the current commit, when no branch and no tag has it. A switch would leave it behind. */
	async stranded(project: string): Promise<string | undefined> {
		if (await this.branch(project) !== null) return undefined;
		const head = await this.head(project);
		return (await this.#run(project, ["rev-list", "--max-count=1", head, "--not", "--branches", "--tags", "--remotes"])).stdout.trim() === "" ? undefined : head;
	}

	/** One print of what these files hold now: each path, its content and whether it can be run. Staging one isn't a change. Runs no git. */
	async printOf(project: string, paths: readonly string[]): Promise<string> {
		const held = await atMost(FILES_AT_ONCE, [...paths].sort(), async (path) => {
			const place = join(project, path);
			return `${path}\0${await contentOf(place)}\0${await lstat(place).then((stat) => stat.isFile() && (stat.mode & 0o100) !== 0, () => false)}\0`;
		});
		return createHash("sha256").update(held.join("")).digest("hex");
	}

	/**
	 * What there is to commit, for the files panel; undefined where `summary` is, and no file before the first commit. The
	 * print comes before the changes: what is written in between refuses the commit, and is never committed unseen.
	 */
	async uncommitted(project: string): Promise<Uncommitted | undefined> {
		if (await this.#top(project) === undefined) return undefined;
		const [branch, head] = [await this.branch(project), await this.#revParse(project, "HEAD")];
		if (head === null) return { branch, head, files: [], total: 0 };
		const { paths, settings } = await this.uncommittedPaths(project);
		const listed = paths.slice(0, MAX_LISTED).map((path) => ({ path }));
		const prints = await atMost(FILES_AT_ONCE, listed, ({ path }) => this.printOf(project, [path]));
		const files = (await this.changesOf(project, listed, LISTED_DIFF_CAP)).map((file, i) => ({ ...file, print: prints[i]! }));
		return { branch, head, files, total: paths.length, ...(settings[0] !== undefined ? { settings: { path: settings[0], count: settings.length } } : {}) };
	}

	/** The path of every uncommitted file, sorted, and of every agent settings file apart. */
	async uncommittedPaths(project: string): Promise<{ paths: string[]; settings: string[] }> {
		const entries = (await this.#statusEntries(project, ["--untracked-files=all"], { cap: WHOLE_LIST_CAP })).filter(committable);
		const [paths, settings] = [false, true].map((agents) => [...new Set(entries.filter((entry) => entry.agentSettings === agents).map((entry) => entry.path))].sort());
		return { paths: paths!, settings: settings! };
	}

	/** What each of these files changed since the last commit, for the page. Reads nothing of a kept one, and at most `most` of diffs in all. */
	async changesOf(project: string, files: readonly InTheWay[], most = DIFF_CAP): Promise<WayChange[]> {
		const entries = await this.#statusEntries(project, ["--untracked-files=all"], { cap: WHOLE_LIST_CAP });
		const [fresh, known] = [true, false].map((isNew) => new Set(entries.filter((entry) => (entry.xy === "??") === isNew).map((entry) => entry.path)));
		const read = await atMost(FILES_AT_ONCE, files, async (file) => {
			if (file.kept) return undefined;
			const cut = { ok: [0, 1], truncateAt: DIFF_CAP };
			if (known!.has(file.path)) {
				// Out of the index and still on the disk: git's diff with HEAD would call it deleted.
				if (fresh!.has(file.path) && await this.#inHead(project, file.path)) return this.#run(project, ["diff", ...NO_DRIVERS, `HEAD:${file.path}`, "--", literal(file.path)], cut);
				return this.#run(project, ["diff", ...NO_DRIVERS, "HEAD", "--", literal(file.path)], cut);
			}
			// git follows a new link to a folder and finds nothing there.
			const target = await readlink(join(project, file.path)).catch(() => undefined);
			if (target !== undefined && !target.includes("\n")) return { stdout: `diff --git a/link b/link\n@@ -0,0 +1 @@\n+${target}\n\\ No newline at end of file\n`, truncated: false };
			// "./" keeps a file named "-" from being read as the standard input.
			return this.#run(project, ["diff", "--no-index", ...NO_DRIVERS, "--", "/dev/null", `./${file.path}`], cut);
		});
		return shown(files, read, most);
	}

	/**
	 * The Build's commits after `baseSha`, oldest first, each with its files and its diff. An update's merge commit is one of
	 * them and the commits it brought in are not. Its diff is what was changed by hand: `--remerge-diff` merges its parents
	 * again and compares, so a side that was dropped shows, which `--cc` hides. git needs a folder of its own in the
	 * repository for that; where it can't make one it prints nothing and exits 0, so `unread` marks a merge it complained
	 * about, and one in `conflicted` with an empty diff.
	 */
	async commits(tree: BuildTree, baseSha: string, conflicted: ReadonlySet<string> = new Set()): Promise<CommitInfo[]> {
		checkSha(baseSha);
		// The subject comes last, so a stray separator in it can't shift the other fields.
		const log = await this.#run(tree, ["log", "-z", "--reverse", "--first-parent", "--format=%H%x1f%(trailers:only,unfold,separator=%x1e)%x1f%s", `${baseSha}..HEAD`]);
		const commits: CommitInfo[] = [];
		for (const record of log.stdout.split("\0").filter(Boolean)) {
			const [sha = "", trailerText = "", ...subject] = record.split("\x1f");
			checkSha(sha);
			const trailers: Record<string, string> = {};
			for (const line of trailerText.split("\x1e")) {
				const colon = line.indexOf(": ");
				if (colon > 0) trailers[line.slice(0, colon)] = line.slice(colon + 2).trim();
			}
			const names = await this.#run(tree, ["diff-tree", "-r", "--root", "--no-commit-id", "--remerge-diff", "--name-status", "-z", ...NO_DRIVERS, sha], { config: PLAIN_MERGE });
			const tokens = names.stdout.split("\0").filter(Boolean);
			const files: FileChange[] = [];
			for (let i = 0; i + 1 < tokens.length; i += 2) files.push({ status: tokens[i]!, path: tokens[i + 1]! });
			const diff = await this.#run(tree, ["diff-tree", "-p", "-r", "--root", "--no-commit-id", "--remerge-diff", ...NO_DRIVERS, sha], { truncateAt: DIFF_CAP, config: PLAIN_MERGE });
			const unread = diff.stdout === "" && (conflicted.has(sha) || /^(error|fatal):/m.test(diff.stderr));
			commits.push({ sha, subject: subject.join("\x1f"), trailers, files, diff: diff.stdout, truncated: diff.truncated, ...(unread ? { unread: true as const } : {}) });
		}
		return commits;
	}

	/** Every worktree git knows for the project, main checkout first. */
	async worktreePaths(project: string): Promise<string[]> {
		const out = await this.#run(project, ["worktree", "list", "--porcelain", "-z"]);
		return out.stdout.split("\0").filter((field) => field.startsWith("worktree ")).map((field) => field.slice("worktree ".length));
	}

	/** The commit a branch of the project is at, whatever is checked out; null when there's no such branch. */
	async branchTip(project: string, branch: string): Promise<string | null> {
		return this.#revParse(project, `refs/heads/${plain(branch)}`);
	}

	/** Whether `branch` already holds `commit`, both named as branches or commits. One git call. */
	async contains(where: Where, branch: string, commit: string): Promise<boolean> {
		return (await this.#run(where, ["merge-base", "--is-ancestor", plain(commit), plain(branch)], { ok: [0, 1] })).code === 0;
	}

	/** The commit that brought `commit` into `base`, by `base`'s own first parents: a merge of it, or itself after a fast-forward. Undefined while it isn't in. */
	async broughtBy(project: string, base: string, commit: string): Promise<string | undefined> {
		checkSha(commit);
		if (!await this.contains(project, base, commit)) return undefined;
		const range = `${commit}..${plain(base)}`;
		// Not --first-parent and --ancestry-path at once: git then misses a merge that brought `commit` in further back than its own parent.
		const [chain, after] = await Promise.all([["log", "--format=%H %P", "--first-parent", range], ["rev-list", "--ancestry-path", range]].map(async (args) => (await this.#run(project, args)).stdout.trim().split("\n")));
		const newer = new Set(after);
		const [first, onto] = chain!.map((line) => line.split(" ")).findLast(([sha]) => sha && newer.has(sha)) ?? [];
		return first !== undefined && onto !== commit ? first : commit;
	}

	/** How `branch` would merge into `base`, without touching HEAD, the index or any file. */
	async mergeCheck(where: Where, base: string, branch: string): Promise<MergeCheck> {
		const [into, from] = [plain(base), plain(branch)];
		if (await this.contains(where, from, into)) return { kind: "ff" };
		const merged = await this.#mergeTree(where, into, from);
		return "files" in merged ? { kind: "conflict", files: merged.files } : { kind: "merge" };
	}

	/** The tree that merging `from` into `into` gives, and the files that conflict, if any: then the tree has them with their markers. Touches no HEAD, index or file. */
	async #mergeTree(where: Where, into: string, from: string): Promise<{ tree: string } | { tree: string; files: string[] }> {
		// Exit 1 means conflicts. With -z: the tree's id, then each conflicted file, then an empty field.
		const out = await this.#run(where, ["merge-tree", "--write-tree", "--name-only", "-z", "--no-messages", into, from], { ok: [0, 1], config: PLAIN_MERGE });
		const [first = "", ...fields] = out.stdout.split("\0");
		const tree = first.trim();
		if (out.code === 0) return { tree };
		const end = fields.indexOf("");
		return { tree, files: [...new Set(end === -1 ? fields : fields.slice(0, end))] };
	}

	/**
	 * Works out a pull of `branch`, the one checked out, and changes nothing the user can see: with commits on both sides it
	 * makes the merge commit first, so the branch only has to move forward to it. A real `git merge` overwrites an ignored
	 * file whatever its options say, and refuses while anything is staged (ADR-0054).
	 */
	async pull(project: string, branch: string): Promise<Pull> {
		const { remote, ref } = await this.#remoteOf(project, branch);
		const [from, theirs] = [await this.branchTip(project, branch), ref === undefined ? null : await this.#revParse(project, ref)];
		if (!remote || from === null || theirs === null) return { kind: "none" };
		const [ahead, behind] = (await this.#run(project, ["rev-list", "--left-right", "--count", `${from}...${theirs}`])).stdout.trim().split("\t").map(Number) as [number, number];
		if (behind === 0) return { kind: "none" };
		if (ahead === 0) return { kind: "forward", from, commit: theirs, behind, ahead };
		const merged = await this.#tryMerge(project, from, theirs);
		if ("error" in merged) return { kind: "refused", error: merged.error };
		if ("files" in merged) return { kind: "conflict", files: merged.files, from, theirs, tree: merged.tree };
		if (!await this.#canCommit(project)) return { kind: "refused", error: NO_IDENTITY };
		return { kind: "forward", from, commit: await this.#commitTree(project, merged.tree, [from, theirs], `Merge ${branch} from ${remote.word}\n`), behind, ahead };
	}

	/** `#mergeTree`, or in words why git won't merge the two, such as histories with nothing in common. */
	async #tryMerge(project: string, into: string, from: string): Promise<{ tree: string } | { tree: string; files: string[] } | { error: string }> {
		try {
			return await this.#mergeTree(project, into, from);
		} catch (error) {
			if (error instanceof GitError && error.code !== null) return { error: `git says: ${gitSays(error)}` };
			throw error;
		}
	}

	async #canCommit(project: string): Promise<boolean> {
		const repo = await this.repoState(project);
		return repo.ok && repo.identity;
	}

	/** A commit that nothing points to yet: no branch, index or file changes. */
	async #commitTree(where: Where, tree: string, parents: readonly string[], message: string): Promise<string> {
		return (await this.#run(where, ["commit-tree", "--no-gpg-sign", tree, ...parents.flatMap((parent) => ["-p", parent]), "-F", "-"], { stdin: message })).stdout.trim();
	}

	/**
	 * M11a: the files of `where` for the @ list, relative to it: tracked and untracked, ignored ones
	 * left out, each once, cut at `MAX_FILES`. Throws when `where` isn't in a repository.
	 */
	async files(where: Where): Promise<string[]> {
		const out = await this.#run(where, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { truncateAt: GIT_OUTPUT_CAP });
		const names = out.stdout.split("\0").filter(Boolean);
		// Cut output ends part-way through a name.
		if (out.truncated) names.pop();
		return [...new Set(names)].slice(0, MAX_FILES);
	}

	/** Files under `dir` in a checkout that git doesn't track, ignored ones included. */
	async untracked(where: Where, dir: string): Promise<string[]> {
		const entries = await this.#statusEntries(where, ["--untracked-files=all", "--ignored=matching", "--", literal(dir)]);
		return entries.filter((entry) => entry.xy === "??" || entry.xy === "!!").map((entry) => entry.path);
	}

	/**
	 * Decision numbers (`ADR-0001`) that two different record files in `dir` would share once `branch`
	 * is merged into `base`: read from the merged tree, so a record renamed on one side isn't counted.
	 */
	async duplicateDecisions(where: Where, base: string, branch: string, dir: string): Promise<string[]> {
		const [into, from] = [plain(base), plain(branch)];
		const ff = await this.contains(where, from, into);
		const tree = ff ? from : (await this.#run(where, ["merge-tree", "--write-tree", "-z", "--no-messages", into, from], { ok: [0, 1] })).stdout.split("\0")[0]!.trim();
		if (!SHA.test(tree) && !ff) throw new GitError("git merge-tree gave no tree", null, "");
		// ls-tree takes plain path patterns, not pathspec magic; `dir` is Lokkit's own constant.
		const out = await this.#run(where, ["ls-tree", "-r", "--name-only", "-z", tree, "--", dir]);
		return usedTwice(byDecision(out.stdout.split("\0").filter(Boolean)));
	}

	// --- an update of a Build (ADR-0048) ---

	/** The commit being merged into the Build's worktree, or null when no merge is in progress there. */
	mergeHead(tree: BuildTree): Promise<string | null> {
		return this.#revParse(tree, "MERGE_HEAD");
	}

	/**
	 * Decision numbers in `dir` that two record files share in what is staged and that `from` doesn't already share, with the
	 * files `from` doesn't have for them, the Build's own, which are the ones to renumber, and the ones it has.
	 */
	async decisionClashes(tree: BuildTree, from: string, dir: string): Promise<{ numbers: string[]; files: string[]; theirs: string[] }> {
		checkSha(from);
		const staged = byDecision(new Set((await this.#run(tree, ["ls-files", "-z", "--cached", "--", literal(dir)])).stdout.split("\0").filter(Boolean)));
		const theirs = byDecision((await this.#run(tree, ["ls-tree", "-r", "--name-only", "-z", from, "--", dir])).stdout.split("\0").filter(Boolean));
		const known = usedTwice(theirs);
		const numbers = usedTwice(staged).filter((number) => !known.includes(number));
		return {
			numbers, files: numbers.flatMap((number) => staged.get(number)!.filter((path) => !theirs.get(number)?.includes(path))),
			theirs: numbers.flatMap((number) => theirs.get(number) ?? []),
		};
	}

	/** The `Lokkit-Build` trailers of the commits `from` brings that touched these files, the newest first, each once. Without `onto`, what it brings into the worktree. */
	async otherBuilds(tree: BuildTree, from: string, files: readonly string[], onto = "HEAD"): Promise<string[]> {
		checkSha(from);
		if (onto !== "HEAD") checkSha(onto);
		// The paths go over stdin, one a line, since hundreds could pass the system's limit on arguments.
		const paths = files.filter((path) => !path.includes("\n"));
		if (!paths.length) return [];
		const out = await this.#run(tree, ["log", "-z", "--format=%(trailers:key=Lokkit-Build,valueonly,separator=%x1e)", "--stdin", `${onto}..${from}`], { stdin: `--\n${paths.map(literal).join("\n")}\n` });
		return [...new Set(out.stdout.split(/[\0\x1e]/).map((id) => id.trim()).filter(Boolean))];
	}

	// --- talking to a remote ---------------------------------------------------------------------

	/**
	 * Asks `remote` for its branches as they are now. Only refs under refs/remotes/ change: a remote whose settings write
	 * anywhere else is refused before git starts, since with `--prune` those delete local branches. An error's message holds
	 * nothing git printed, which can name an address with a token in it; `said` has the words, cleaned.
	 */
	async fetch(project: string, remote: string, signal?: AbortSignal): Promise<void> {
		const writes = (await this.#settings(project, `remote.${remote}.fetch`)).filter((spec) => !spec.startsWith("^"));
		const { code, err, ended } = await this.#talk(project, remote, ["fetch", "--quiet", "--prune", "--no-prune-tags", "--no-tags", "--no-auto-maintenance", "--no-write-fetch-head", "--recurse-submodules=no", "--", remote], signal, () => {
			if (!writes.length || !writes.every((spec) => /^[^:]*:refs\/remotes\//.test(spec))) throw new GitError("git fetch: this remote's settings write outside refs/remotes", null, "");
		});
		if (ended !== undefined) throw new GitError(ended, null, "");
		if (code !== 0) throw new GitError(`git fetch failed: exit ${code}`, code, "", this.#said(project, err));
	}

	/**
	 * Sends `commit` to the branch of the same name on `remote`: never forced, and no tag or other branch with it. The
	 * project's hooks stay off. Throws only when git never started, so nothing was sent; after that it says how it ended.
	 */
	async push(project: string, remote: string, branch: string, commit: string, signal?: AbortSignal): Promise<Pushed> {
		checkSha(commit);
		const to = `refs/heads/${plain(branch)}`;
		const { out, err } = await this.#talk(project, remote, ["push", "--porcelain", "--no-follow-tags", "--no-signed", "--recurse-submodules=check", "--", remote, `${commit}:${to}`], signal);
		// "<flag>\t<from>:<to>\t<summary> (<reason>)", even when git was ended after the server answered.
		const [flag, , summary = ""] = out.split("\n").map((line) => line.split("\t")).find((fields) => fields.length > 2 && fields[1]!.endsWith(`:${to}`)) ?? [];
		if (flag === undefined || summary.startsWith("[remote failure]")) return { kind: "unknown", said: this.#said(project, err) };
		if (flag === "!") {
			if (/^\[rejected\] \((fetch first|non-fast-forward)\)/.test(summary)) return { kind: "behind" };
			return { kind: "refused", said: this.#said(project, err, summary.match(/\((.*)\)$/)?.[1]) };
		}
		// A new branch follows its own from now on. The commit is there whether or not this works.
		const follow = async () => {
			if (!(await this.#settings(project, `branch.${branch}.merge`)).length) await this.#run(project, ["branch", `--set-upstream-to=refs/remotes/${remote}/${branch}`, "--", branch]);
		};
		await follow().catch(() => {});
		return { kind: "sent" };
	}

	/**
	 * Runs git with one of the project's remotes. git runs programs that the project's config names, which an agent can edit,
	 * so it starts under the agents' sandbox rule or not at all (invariant 2). Nothing here can ask the user anything. It
	 * throws before git starts, and never after: `ended` says why Lokkit stopped it. However it ends, everything it started
	 * has ended before a word is read.
	 */
	async #talk(project: string, remote: string, args: readonly string[], signal?: AbortSignal, check = () => {}): Promise<{ code: number | null; out: string; err: string; ended?: string }> {
		const what = `git ${args[0]}`;
		const wrap = this.#wrap;
		if (!wrap) throw new GitError(`${what} needs Lokkit's sandbox rule`, null, "");
		const bin = await this.#tool();
		if (bin === undefined) throw new GitError(`${what}: there is no git to run`, null, "");
		if (!(await this.#run(project, ["remote"])).stdout.split("\n").filter(Boolean).includes(remote)) throw new GitError(`${what}: there is no such remote`, null, "");
		// With a group of that name, git takes every remote in it instead, each with settings of its own.
		if ((await this.#settings(project, `remotes.${remote}`)).length) throw new GitError(`${what}: this remote's name is also a group's`, null, "");
		check();
		const ssh = (await this.#settings(project, "core.sshCommand")).at(-1) || "ssh";
		const { command, args: full } = wrap(bin, [...SAFE, "-c", "credential.interactive=false", "-c", `core.sshCommand=${ssh} -o BatchMode=yes`, ...args]);
		if (signal?.aborted) throw new GitError(`${what} was canceled`, null, "");
		const child = spawn(command, full, { cwd: project, env: { ...childEnv(this.#env()), GIT_ASKPASS: "" }, stdio: ["ignore", "pipe", "pipe"], detached: true });
		const [out, err] = [child.stdout, child.stderr].map(firstOf) as [ReturnType<typeof firstOf>, ReturnType<typeof firstOf>];
		let stop = () => {};
		let timer: NodeJS.Timeout | undefined;
		let end: { code: number | null; ended?: string };
		try {
			end = await new Promise((resolve, reject) => {
				stop = () => resolve({ code: null, ended: `${what} was canceled` });
				timer = setTimeout(() => resolve({ code: null, ended: `${what} took longer than ${this.#fetchTimeoutMs / 1000} seconds` }), this.#fetchTimeoutMs);
				signal?.addEventListener("abort", stop, { once: true });
				child.once("error", () => reject(new GitError(`${what} couldn't run`, null, "")));
				child.once("exit", (code) => resolve({ code }));
			});
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener("abort", stop);
			await endGroup(child);
		}
		return { ...end, out: await out(), err: await err() };
	}

	/** The words for the page: a line about signing in, then the server's own and `reason`, else git's own line. */
	#said(project: string, printed: string, reason?: string): Said {
		let text = printed.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
		// Whole first: a folder's name can hold a space, where the look for a path below ends.
		for (const place of [project, this.#parent.HOME]) if (place && place !== "/") text = text.replaceAll(place, "/…");
		const lines = text.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => /[\p{L}\p{N}]/u.test(line));
		const signIn = lines.find((line) => SIGN_IN.test(line));
		const server = lines.filter((line) => line.startsWith("remote:") && line !== signIn).map((line) => line.slice("remote:".length).trim()).filter((line) => line !== "" && !/^(Enumerating|Counting|Compressing|Resolving|Total) /.test(line));
		const found = [...(signIn === undefined ? [] : [signIn.replace(/^(remote|fatal|error): */, "")]), ...server];
		const own = lines.findIndex((line) => /^(fatal|error):/.test(line));
		// SSH says what is wrong in the line before git's.
		const last = lines[own > 0 && /^fatal: Could not read from remote repository/.test(lines[own]!) ? own - 1 : own] ?? lines.at(-1);
		const shown = reason !== undefined ? [...found.slice(0, SAID_LINES - 1), reason] : found.length ? found.slice(0, SAID_LINES) : last === undefined ? [] : [last.replace(/^(fatal|error): /, "")];
		const clean = shown.map(withoutPlaces).join("\n");
		return { text: clean.length > SAID_CHARS ? `${clean.slice(0, SAID_CHARS - 1)}…` : clean, ...(signIn === undefined ? {} : { signIn: true as const }) };
	}

	/** Whether Lokkit can push `commit` as `branch` to `remote`, from the settings git itself would follow. */
	async pushable(project: string, remote: string, branch: string, commit: string): Promise<Pushable> {
		checkSha(commit);
		const last = async (key: string) => (await this.#settings(project, key)).at(-1);
		const [mirror, addresses, pushRemote, pushDefault, follows, merge, lfs, hook] = await Promise.all([
			this.#run(project, ["config", "--type=bool", "--get", `remote.${remote}.mirror`], { ok: [0, 1] }),
			this.#run(project, ["remote", "get-url", "--push", "--all", "--", remote]),
			last(`branch.${plain(branch)}.pushRemote`), last("remote.pushDefault"), last(`branch.${branch}.remote`), last(`branch.${branch}.merge`),
			this.#run(project, ["grep", "--quiet", "--no-recurse-submodules", "-E", "^[[:space:]]*[^#[:space:]].*[[:space:]]filter=lfs([[:space:]]|$)", commit, "--", ":(top,glob)**/.gitattributes"], { ok: [0, 1] }),
			this.#ownHook(project),
		]);
		const elsewhere = mirror.stdout.trim() === "true" || addresses.stdout.trim().split("\n").length > 1
			|| (pushRemote ?? pushDefault ?? remote) !== remote || (follows !== undefined && follows !== remote) || (merge !== undefined && merge !== `refs/heads/${branch}`);
		return { ...(lfs.code === 0 ? { cannot: "lfs" as const } : elsewhere ? { cannot: "elsewhere" as const } : {}), ...(hook ? { hook: true as const } : {}) };
	}

	/** Right after a check of the remote: whether its `branch` holds `commit`. Undefined where a check can't tell: it doesn't bring that branch, or a push goes to an address of its own. */
	async arrived(project: string, remote: string, branch: string, commit: string): Promise<boolean | undefined> {
		checkSha(commit);
		const tip = await this.#revParse(project, `refs/remotes/${remote}/${plain(branch)}`);
		if (tip !== null && await this.contains(project, tip, commit)) return true;
		const [specs, own] = await Promise.all([this.#settings(project, `remote.${remote}.fetch`), this.#settings(project, `remote.${remote}.pushurl`)]);
		const brings = [`refs/heads/*:refs/remotes/${remote}/*`, `refs/heads/${branch}:refs/remotes/${remote}/${branch}`];
		return !own.length && !specs.some((spec) => spec.startsWith("^")) && specs.some((spec) => brings.includes(spec.replace(/^\+/, ""))) ? false : undefined;
	}

	/** Whether git would run a pre-push hook of the project's own, were hooks on. */
	async #ownHook(project: string): Promise<boolean> {
		// The last value is SAFE's.
		const set = (await this.#run(project, ["config", "-z", "--type=path", "--get-all", "core.hooksPath"])).stdout.split("\0").slice(0, -2).at(-1);
		const folder = absolute(project, set ?? join((await this.#run(project, ["rev-parse", "--git-common-dir"])).stdout.replace(/\n$/, ""), "hooks"));
		// Husky has a file there for every hook, which runs the project's own beside it, if there is one.
		const husky = folder.endsWith(`${sep}.husky${sep}_`);
		const hook = join(husky ? dirname(folder) : folder, "pre-push");
		return (await stat(hook).catch(() => undefined))?.isFile() === true && (husky || await access(hook, constants.X_OK).then(() => true, () => false));
	}

	/** The commits `branch` would send or bring in, from what the last check found; undefined when there is nothing to compare: no remote, or for a pull, no such branch on it. */
	async commitList(project: string, branch: string, way: "push" | "pull"): Promise<CommitList | undefined> {
		const { remote, ref } = await this.#remoteOf(project, branch);
		const [mine, theirs] = [await this.branchTip(project, branch), ref === undefined ? null : await this.#revParse(project, ref)];
		const tip = way === "push" ? mine : theirs;
		if (!remote || mine === null || tip === null) return undefined;
		const range = theirs === null ? [mine, "--not", `--remotes=${remote.name}`] : way === "push" ? [mine, `^${theirs}`] : [theirs, `^${mine}`];
		const [log, count] = await Promise.all([
			this.#run(project, ["log", "-z", "--no-show-signature", `--max-count=${MAX_COMMITS}`, "--format=%h %s", ...range, "--"]),
			this.#run(project, ["rev-list", "--count", ...range, "--"]),
		]);
		const commits = log.stdout.split("\0").filter(Boolean).map((line) => ({ id: line.slice(0, line.indexOf(" ")), title: line.slice(line.indexOf(" ") + 1) }));
		return { tip, commits, total: Number(count.stdout) };
	}

	/** Every value a setting has, from the user's own config and the project's, the one that counts last. */
	async #settings(project: string, key: string): Promise<string[]> {
		return (await this.#run(project, ["config", "-z", "--get-all", key], { ok: [0, 1] })).stdout.split("\0").slice(0, -1);
	}

	// --- writing ---------------------------------------------------------------------------------

	/**
	 * Makes a worktree at `path` on the new branch `branch`, starting at commit `baseSha`, and returns
	 * its git directory. Call it before any agent can write there: this is the one moment Lokkit asks
	 * git where the worktree's git directory is, and every later call passes the answer back.
	 */
	async addWorktree(project: string, path: string, branch: string, baseSha: string): Promise<BuildTree> {
		checkSha(baseSha);
		if (!isAbsolute(path)) throw new GitError("git: a worktree path must be absolute", null, "");
		await this.#run(project, ["worktree", "add", "-b", plain(branch), "--", path, baseSha]);
		return { worktree: path, gitDir: await this.gitDirOf(project, path) };
	}

	/** Whether git already finds something of this name, a branch, a tag or anything else, or a branch below it: then no new branch can have it (ADR-0050). */
	async nameTaken(project: string, name: string): Promise<boolean> {
		const found = await this.#run(project, ["rev-parse", "--verify", "--quiet", plain(name)], { ok: [0, 1] });
		return found.code === 0 || (await this.#run(project, ["for-each-ref", "--count=1", "--format=%(refname)", `refs/heads/${plain(name)}`])).stdout !== "";
	}

	/** Makes a feature's deleted folder again at its place, on its own branch (ADR-0050). git gives it the git directory it had: any other isn't the recorded one, so nothing is kept. */
	async remakeWorktree(project: string, tree: BuildTree & { branch: string }): Promise<void> {
		await this.#run(project, ["worktree", "prune"]);
		await this.#run(project, ["worktree", "add", "--", tree.worktree, plain(tree.branch)]);
		if (await this.gitDirOf(project, tree.worktree) === tree.gitDir) return;
		await this.removeWorktree(project, tree.worktree);
		throw new GitError(`git: ${tree.worktree} can't be made again as it was`, null, "");
	}

	/**
	 * Puts every uncommitted change in a feature's folder aside in git's stash, new files too, and names them (ADR-0050):
	 * only Lokkit changes that folder, and it deletes nothing it didn't write. Agent settings files stay as they are. A
	 * merge nobody committed is forgotten and its files are in the stash as they were.
	 */
	async putAside(tree: BuildTree, message: string): Promise<string[]> {
		const own = async () => (await this.status(tree)).filter((entry) => !entry.agentSettings).map((entry) => entry.path);
		const files = await own();
		const listed = files.map(literal).join("\0");
		const merging = await this.mergeHead(tree) !== null;
		if (files.length) {
			// git stashes no file that still counts as conflicted: staging it says it doesn't, and changes no file.
			if ((await this.#unmerged(tree)).length) await this.#run(tree, ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], { stdin: listed });
			if (merging) await this.#run(tree, ["merge", "--quit"]);
			await this.#run(tree, ["stash", "push", "--quiet", "--include-untracked", "-m", message, "--pathspec-from-file=-", "--pathspec-file-nul"], { stdin: listed });
			const left = await own();
			if (left.length) throw new GitError(`git: ${left.join(", ")} couldn't be put aside`, null, "");
		} else if (merging) await this.#run(tree, ["merge", "--quit"]);
		return files;
	}

	/** A new worktree's git directory, which must sit in the project's own `worktrees` folder. */
	async gitDirOf(project: string, worktree: string): Promise<string> {
		const common = (await this.#run(project, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).stdout.trim();
		const gitDir = (await this.#run(worktree, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
		if (!gitDir.startsWith(`${common}${sep}worktrees${sep}`)) throw new GitError(`git: ${worktree} isn't a worktree of ${project}`, null, "");
		return gitDir;
	}

	/**
	 * Starts merging `from` into the Build's branch, in its worktree, and commits nothing (ADR-0048). The caller has checked
	 * that the worktree is clean and that no merge is in progress. HEAD and the project's checkout stay as they are. git's
	 * exit code doesn't tell a refusal from a conflict, so only MERGE_HEAD says whether the merge started.
	 */
	async startUpdate(tree: BuildTree & { branch: string }, from: string): Promise<UpdateStart> {
		checkSha(from);
		await this.#onBranch(tree);
		const run = await this.#run(tree, ["merge", "--no-verify", "--no-stat", "--no-ff", "--no-commit", "--no-autostash", from], { ok: [0, 1, 2, 128], config: PLAIN_MERGE });
		if (await this.mergeHead(tree) !== from) return { kind: "refused", reason: gitLine(run.stderr) ?? gitLine(run.stdout) ?? `git merge gave no reason (exit ${run.code})` };
		const files = await this.#unmerged(tree);
		return files.length ? { kind: "conflict", files } : { kind: "merged" };
	}

	/**
	 * Takes back an update that isn't committed: HEAD, the index and the files are as before it. Only for one no agent has
	 * worked on: what differs in the worktree is git's own or Lokkit's. That is staged first, since git won't touch a file
	 * with unstaged changes (a rebuilt index); agent settings files are left as they are. Also when git was cut off before
	 * it recorded the merge.
	 */
	async undoUpdate(tree: BuildTree): Promise<void> {
		const own = (await this.status(tree)).filter((entry) => !entry.agentSettings).map((entry) => literal(entry.path));
		if (own.length) await this.#run(tree, ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], { stdin: own.join("\0") });
		await this.#run(tree, ["reset", "--quiet", "--merge", "HEAD"]);
	}

	/**
	 * Stages everything, which is what marks a conflict as solved, then names the files that still hold conflict markers.
	 * Only lines that are new against both parents count, so markers that came with either side don't.
	 * ponytail: git skips files marked binary or `-diff` in .gitattributes. Read those files here if one ever slips through.
	 */
	async leftoverMarkers(tree: BuildTree, from: string): Promise<string[]> {
		checkSha(from);
		await this.#run(tree, ["add", "-A"]);
		return this.#markers(tree, ["--cached"], ["HEAD", from], []);
	}

	/** The files with conflict markers that are new against both sides, in the index or in a tree. */
	async #markers(tree: BuildTree, how: readonly string[], sides: readonly [string, string], held: readonly string[]): Promise<string[]> {
		const found = async (against: string) => {
			// Only the markers are wanted: with these off, spaces at line ends print nothing.
			const out = await this.#run(tree, ["diff", ...how, "--check", ...NO_DRIVERS, against, ...held], { ok: [0, 2], config: ["-c", "core.whitespace=-blank-at-eol,-blank-at-eof,-space-before-tab"] });
			return new Set(out.stdout.split("\n").filter((line) => /:\d+: leftover conflict marker$/.test(line)));
		};
		const [mine, theirs] = await Promise.all([found(sides[0]), found(sides[1])]);
		return [...new Set([...mine].filter((line) => theirs.has(line)).map((line) => line.replace(/:\d+: leftover conflict marker$/, "")))];
	}

	/** The branch is in the recorded git directory, which the agent can't write; checked all the same. */
	async #onBranch(tree: BuildTree & { branch: string }): Promise<void> {
		const on = await this.branch(tree);
		if (on !== tree.branch) throw new GitError(`git: the Build's worktree is on ${on ?? "no branch"}, not ${tree.branch}`, null, "");
	}

	async #unmerged(where: Where): Promise<string[]> {
		return (await this.#run(where, ["diff", "--name-only", "--diff-filter=U", "-z", ...NO_DRIVERS])).stdout.split("\0").filter(Boolean);
	}

	/**
	 * Commits everything in a Build's worktree, except agent settings files, on the Build's branch.
	 * An unchanged worktree still gets a commit, so every task has one. `left` lists what was left out.
	 * With a merge in progress those files take the version of the commit being merged in: HEAD's would undo the other
	 * side's change to them, and the merge into the base branch would then remove it there (ADR-0048).
	 */
	async commitAll(tree: BuildTree & { branch: string }, message: string): Promise<{ commit: string; left: string[] }> {
		await this.#onBranch(tree);
		const theirs = await this.mergeHead(tree) ?? "HEAD";
		await this.#run(tree, ["add", "-A"]);
		const staged = (await this.#run(tree, ["diff", "--cached", "--name-only", "-z", ...NO_DRIVERS, theirs])).stdout.split("\0").filter(Boolean);
		const left = staged.filter(isAgentSettings);
		// Back to what that commit has for them: a new file leaves the index, a changed one is unstaged.
		if (left.length) await this.#run(tree, ["reset", "--quiet", theirs, "--", ...left.map(literal)]);
		await this.#run(tree, ["commit", "--no-verify", "--no-gpg-sign", "--allow-empty", "--cleanup=whitespace", "-F", "-"], { stdin: message });
		return { commit: await this.head(tree), left };
	}

	/** Commits only `paths` in a checkout Lokkit merges into, or returns null when none of them changed. */
	async commitPaths(where: Where, paths: readonly string[], message: string): Promise<string | null> {
		if (!paths.length) return null;
		// Only the paths that changed: `git add` fails on one that is ignored or was never there.
		const changed = await this.#statusEntries(where, ["--untracked-files=all", "--", ...paths.map(literal)]);
		if (!changed.length) return null;
		const specs = changed.map((entry) => literal(entry.path));
		await this.#run(where, ["add", "--", ...specs]);
		await this.#run(where, ["commit", "--no-verify", "--no-gpg-sign", "--cleanup=whitespace", "--only", "-F", "-", "--", ...specs], { stdin: message });
		return this.head(where);
	}

	/**
	 * M10c (ADR-0032): the user's Commit on a conversation's offer. Commits only `paths` that are still
	 * uncommitted (never an agent settings file, never another staged file) on the branch checked out,
	 * or returns null when none is. Refuses, writing nothing, when the folder isn't the repository's top,
	 * HEAD is detached or git has no identity to commit with.
	 */
	async commitOffer(project: string, paths: readonly string[], message: string): Promise<{ refused: string } | { sha: string; branch: string; files: string[] } | null> {
		const repo = await this.repoState(project);
		if (!repo.ok) return { refused: "The project folder is no longer a git repository's top folder, so Lokkit won't commit." };
		if (repo.branch === null) return { refused: "The project isn't on a branch, so Lokkit won't commit. Check out a branch, then Commit again." };
		if (!repo.identity) return { refused: "Git has no user.name and user.email here, so Lokkit can't commit. Set them, then Commit again." };
		if (!paths.length) return null;
		const changed = (await this.#statusEntries(project, ["--untracked-files=all", "--", ...paths.map(literal)])).filter((entry) => !entry.agentSettings).map((entry) => entry.path);
		// A file that became a folder matches everything in it: the commit would take files the offer never listed (invariant 4).
		if (changed.some((path) => !paths.includes(path))) return { refused: "One of these files is a folder now, so Lokkit won't commit it. Commit it with git." };
		if (!changed.length) return null;
		const sha = await this.commitPaths(project, changed, message);
		return sha === null ? null : { sha, branch: repo.branch, files: changed };
	}

	// --- a clashing pull, merged in a folder of its own (ADR-0055) -----------------------------------

	/**
	 * Starts the merge of the two sides in a new worktree at `path`, whose last part is the fix's id, on the branch `lokkit/<id>`, and leaves it
	 * half-finished as git does. The project folder isn't touched. A refusal is in words, as `pull`'s, and leaves nothing behind. The start
	 * must be what `merge-tree` works out: what was changed by hand is told by it later.
	 */
	async startFix(project: string, path: string, { ours, theirs }: FixSides): Promise<{ ok: true; tree: BuildTree & { branch: string } } & FixStart | { ok: false; error: string }> {
		checkSha(ours);
		checkSha(theirs);
		const branch = fixBranch(path);
		const refuse = (error: string) => ({ ok: false as const, error });
		const clash = await this.#tryMerge(project, ours, theirs);
		if ("error" in clash) return refuse(clash.error);
		if (!("files" in clash)) return refuse("The two versions don't clash any more. Pull again.");
		const settings = clash.files.find(isAgentSettings);
		if (settings !== undefined) return refuse(`Both versions changed ${settings}, and Lokkit never merges agent settings files. To merge the two versions yourself, run git pull in Terminal.`);
		if (!await this.#canCommit(project)) return refuse(NO_IDENTITY);
		// What stands there isn't this fix's, so it isn't this one's to delete.
		if (await lstat(path).then(() => true, () => false) || await this.branchTip(project, branch) !== null) throw new GitError(`git: ${path} is there already`, null, "");
		let made = false;
		try {
			const tree = { ...await this.addWorktree(project, path, branch, ours), branch };
			const begun = await this.startUpdate(tree, theirs);
			if (begun.kind === "refused") return refuse(`git says: ${begun.reason}`);
			const [found, start] = [await this.#mergeTree(tree, "HEAD", theirs), await this.#treeOf(tree)];
			if (begun.kind !== "conflict" || !("files" in found) || found.tree !== start) return refuse("git started the merge in another way than Lokkit worked out.");
			made = true;
			return { ok: true, tree, files: found.files, start };
		} finally {
			if (!made) await this.dropFix(project, path);
		}
	}

	/** The tree of everything in a worktree as it is now. Its index, which knows which files clash, stays as it is. */
	async #treeOf(tree: BuildTree): Promise<string> {
		const index = join(tree.gitDir, "lokkit-index");
		await copyFile(join(tree.gitDir, "index"), index);
		try {
			await this.#run(tree, ["add", "-A"], { index });
			return (await this.#run(tree, ["write-tree"], { index })).stdout.trim();
		} finally {
			await rm(index, { force: true });
		}
	}

	/**
	 * What the fix's folder holds now, as one tree: what is checked is then what is committed, whatever is written meanwhile. Agent settings
	 * files are as git merged them. `kept`: files that stay as git left them because somebody chose that.
	 */
	async lookAtFix(tree: BuildTree, { ours, theirs, start, files }: FixSides & FixStart, kept: readonly string[] = []): Promise<FixLook> {
		for (const sha of [ours, theirs, start]) checkSha(sha);
		await this.#run(tree, ["add", "-A"]);
		const names = async (args: readonly string[]) => (await this.#run(tree, ["diff", "--name-only", "-z", ...NO_DRIVERS, ...args], { cap: WHOLE_LIST_CAP })).stdout.split("\0").filter(Boolean);
		const settings = (await names(["--cached", start])).filter(isAgentSettings);
		if (settings.length) await this.#run(tree, ["reset", "--quiet", start, "--", ...settings.map(literal)]);
		const now = (await this.#run(tree, ["write-tree"])).stdout.trim();
		const [marked, own, changed, there] = await Promise.all([
			this.#markers(tree, [], [ours, theirs], [now]),
			// git's check skips a file that .gitattributes marks as having no diff. The line it ends a clash with names the other commit, so no text of the user's is like it.
			this.#run(tree, ["grep", "--name-only", "-z", "--text", "--fixed-strings", "-e", `>>>>>>> ${theirs}`, now, "--", ...files.map(literal)], { ok: [0, 1] }),
			names([start, now]),
			this.#run(tree, ["ls-tree", "-r", "-z", "--name-only", start], { cap: WHOLE_LIST_CAP }),
		]);
		const markers = [...new Set([...marked, ...own.stdout.split("\0").filter(Boolean).map((name) => name.slice(now.length + 1))])].sort();
		// The old name of a file that each side renamed is in no tree: its new names are what to decide.
		const [settled, inStart] = [new Set([...markers, ...changed, ...kept]), new Set(there.stdout.split("\0"))];
		return { tree: now, markers, undecided: files.filter((path) => inStart.has(path) && !settled.has(path)) };
	}

	/** Makes the one commit that merges the two sides, with the tree that was looked at, and puts the fix's own branch on it. The user's branch doesn't move. Again after a correction: a new commit with the same parents. */
	async commitFix(tree: BuildTree & { branch: string }, { ours, theirs }: FixSides, look: Pick<FixLook, "tree">, message: string): Promise<string> {
		for (const sha of [ours, theirs, look.tree]) checkSha(sha);
		await this.#onBranch(tree);
		const commit = await this.#commitTree(tree, look.tree, [ours, theirs], message);
		await this.#run(tree, ["update-ref", `refs/heads/${plain(tree.branch)}`, commit, await this.head(tree)]);
		await this.#run(tree, ["merge", "--quit"]);
		return commit;
	}

	/** The files of a finished fix, at most MAX_LISTED of `total`: those that clashed, then what else was changed. Reads at most LISTED_DIFF_CAP of diffs. */
	async filesOfFix(project: string, { ours, theirs, start, files }: FixSides & FixStart, commit: string): Promise<{ files: FixFile[]; total: number }> {
		for (const sha of [ours, theirs, start, commit]) checkSha(sha);
		const [byHand, fromOurs, fromTheirs] = await Promise.all([start, ours, theirs].map((side) => this.#between(project, side, commit)));
		const clashed = new Set(files);
		const sideOf = (path: string): FixFile["side"] => {
			const letters = [byHand, fromOurs, fromTheirs].map((side) => side!.get(path));
			// Gone, or the old name of a file that each side renamed, which none of them has.
			if (letters.includes("D") || letters.every((letter) => letter === undefined)) return "deleted";
			return letters[1] === undefined ? "yours" : letters[2] === undefined ? "theirs" : undefined;
		};
		const all: FixFile[] = [...files.map((path) => ({ path, side: sideOf(path) })), ...[...byHand!.keys()].filter((path) => !clashed.has(path)).sort().map((path) => ({ path, also: true as const, ...(byHand!.get(path) === "D" ? { side: "deleted" as const } : {}) }))]
			.map(({ side, ...file }) => ({ ...file, ...(side ? { side } : {}) }));
		const listed = all.slice(0, MAX_LISTED);
		const read = await atMost(FILES_AT_ONCE, listed, async ({ path, side }) => side ? undefined : this.#run(project, ["diff", ...NO_DRIVERS, start, commit, "--", literal(path)], { truncateAt: DIFF_CAP }));
		return { files: shown(listed, read, LISTED_DIFF_CAP), total: all.length };
	}

	/** Leaves nothing of a fix: its folder with all it holds, and its branch. Also of one whose start was cut off anywhere. */
	async dropFix(project: string, path: string): Promise<void> {
		const branch = fixBranch(path);
		// A start that was cut off leaves git's lock on it, which keeps "prune" away.
		await this.#run(project, ["worktree", "unlock", "--", path], { ok: [0, 128] });
		// Not git's own remove: it refuses a folder it doesn't know and one whose `.git` file was changed. Follows no link.
		await rm(path, { recursive: true, force: true, maxRetries: 3 });
		await this.#run(project, ["worktree", "prune"]);
		if (await this.branchTip(project, branch) !== null) await this.deleteBranch(project, branch, true);
	}

	/** Makes the one commit that merges a whole feature (ADR-0050): its files are exactly `from`'s, which already contains `into`. No branch, index or file changes. */
	async wholeCommit(project: string, into: string, from: string, message: string): Promise<string> {
		checkSha(into);
		checkSha(from);
		return this.#commitTree(project, `${from}^{tree}`, [into, from], message);
	}

	/** Moves `base` on to `branch` in the checkout `where`, only as a fast-forward: false, and nothing changed, when `base` has commits `branch` lacks. */
	async fastForward(where: Where, base: string, branch: string): Promise<string | false> {
		const on = await this.branch(where);
		if (on !== base) throw new GitError(`git: the ${typeof where === "string" ? "project" : "feature's folder"} is on ${on ?? "no branch"}, not ${base}`, null, "");
		try {
			// git itself decides, so a commit made just before can't turn this into a merge.
			await this.#run(where, ["merge", "--no-verify", "--no-stat", "--ff-only", plain(branch)]);
		} catch (error) {
			if (!await this.contains(where, branch, base)) return false;
			throw error;
		}
		return this.head(where);
	}

	/**
	 * Merges `branch` into `base` in the checkout `where`, the project's main one or a feature's folder: a fast-forward when `base` hasn't
	 * moved, else a merge commit with `message`. A merge that would conflict changes nothing. The
	 * caller has already checked that the checkout is clean.
	 */
	async merge(where: Where, base: string, branch: string, message: string, regenerate?: Regenerate): Promise<MergeResult> {
		const on = await this.branch(where);
		if (on !== base) throw new GitError(`git: the ${typeof where === "string" ? "project" : "feature's folder"} is on ${on ?? "no branch"}, not ${base}`, null, "");
		const check = await this.mergeCheck(where, base, branch);
		if (check.kind === "conflict") {
			if (!regenerate || check.files.length !== 1 || check.files[0] !== regenerate.file) return check;
			return this.#mergeRegenerating(where, branch, message, regenerate);
		}
		const how = check.kind === "ff" ? ["--ff-only"] : ["--no-ff", "--no-edit", "--no-gpg-sign", "--cleanup=whitespace", "-m", message];
		try {
			await this.#run(where, ["merge", "--no-verify", "--no-stat", ...how, plain(branch)]);
		} catch (error) {
			// Only a merge that started can be aborted; a refused one left nothing behind.
			await this.#run(where, ["merge", "--abort"], { ok: [0, 128] });
			throw error;
		}
		return { kind: check.kind, commit: await this.head(where) };
	}

	/**
	 * A merge whose only conflict is the generated file: started without committing, the conflict
	 * checked to be exactly that file, the file rebuilt and staged, then the merge committed. Any
	 * failure aborts the merge, leaving HEAD, the index and the files as they were: the caller has
	 * checked that the checkout is clean, and the rebuild writes only the conflicted file.
	 */
	async #mergeRegenerating(where: Where, branch: string, message: string, { file, rebuild }: Regenerate): Promise<MergeResult> {
		try {
			// Exit 1: git stopped at the conflict, as expected.
			await this.#run(where, ["merge", "--no-verify", "--no-stat", "--no-ff", "--no-commit", plain(branch)], { ok: [0, 1] });
			const conflicted = await this.#unmerged(where);
			if (conflicted.length !== 1 || conflicted[0] !== file) {
				throw new GitError(`git: the merge conflicted in ${conflicted.join(", ") || "no file"}, not only ${file}`, null, "");
			}
			await rebuild();
			await this.#run(where, ["add", "--", literal(file)]);
			const left = await this.#unmerged(where);
			if (left.length) throw new GitError(`git: ${left.join(", ")} still conflicted`, null, "");
			await this.#run(where, ["commit", "--no-verify", "--no-gpg-sign", "--cleanup=whitespace", "-F", "-"], { stdin: message });
		} catch (error) {
			await this.#run(where, ["merge", "--abort"], { ok: [0, 128] });
			throw error;
		}
		return { kind: "merge", commit: await this.head(where), regenerated: true };
	}

	/** Why the project folder can't be switched there, whatever its files hold, or undefined. Changes nothing. */
	async cantSwitch(project: string, target: BranchTarget): Promise<string | undefined> {
		const { to, how } = target;
		if (await this.switchTip(project, target) === null) return `There is no branch named ${to} any more.`;
		if (how === "new") return undefined;
		const left = await this.stranded(project);
		if (left !== undefined) return strandedRefusal(left);
		const elsewhere = (await this.#run(project, ["for-each-ref", "--format=%(worktreepath)", `refs/heads/${plain(to)}`])).stdout.replace(/\n$/, "");
		// git's own refusal would name the folder.
		return how === "here" && elsewhere && elsewhere !== project ? `${to} is open in another folder, and git can't have one branch in two.` : undefined;
	}

	/**
	 * Switches the project folder to a branch, or makes it at the current commit. The caller holds the checkout. Uncommitted
	 * files come along, and nothing starts while one is in the way: so what differs between the two commits is committed
	 * here, and can be put back when git stops part-way, as it does when a filter fails. A refusal comes in words, and says
	 * that nothing changed only where that is so.
	 */
	async switchTo(project: string, target: BranchTarget): Promise<{ ok: true } | { ok: false; error: string }> {
		const { to, how } = target;
		const refuse = (error: string) => ({ ok: false as const, error });
		const name = plain(to);
		const cant = await this.cantSwitch(project, target);
		if (cant !== undefined) return refuse(cant);
		const [from, tip, was] = [await this.head(project), (await this.switchTip(project, target))!, await this.branchTip(project, name)];
		if (how !== "new") {
			const [first] = (await this.inTheWay(project, tip)).files;
			if (first) return refuse(`Nothing was switched: ${first.path} is in the way.`);
		}
		const start = how === "here" ? ["--no-guess", name] : how === "remote" ? ["--track", "-c", name, (await this.#remoteRef(project, name))!] : ["--no-track", "-c", name];
		return this.#moveFolder(project, from, tip, ["switch", "--quiet", "--no-recurse-submodules", "--no-overwrite-ignore", ...start], {
			// The folder is on it all the same: what failed came after.
			done: async () => await this.branch(project) === name,
			undo: async () => {
				if (was === null && await this.branchTip(project, name) !== null) await this.deleteBranch(project, name, true);
			},
			nothing: "Nothing was switched.",
		});
	}

	/**
	 * Moves the branch checked out forward to `commit`, as `pull` worked it out: only from where it was then, and only with
	 * nothing in the way. The caller holds the checkout. Uncommitted files come along, and a refusal is as `switchTo`'s.
	 */
	async pullTo(project: string, branch: string, { from, commit }: { from: string; commit: string }): Promise<{ ok: true } | { ok: false; error: string }> {
		checkSha(commit);
		const refuse = (error: string) => ({ ok: false as const, error });
		if (await this.branch(project) !== branch || await this.head(project) !== from) return refuse(`Nothing was changed: ${branch} has moved meanwhile.`);
		const [first] = (await this.inTheWay(project, commit)).files;
		if (first) return refuse(`Nothing was changed: ${first.path} is in the way.`);
		const moved = await this.#moveFolder(project, from, commit, ["merge", "--ff-only", "--no-verify", "--no-stat", "--no-squash", "--no-autostash", "--no-overwrite-ignore", commit], {
			done: async () => await this.head(project) !== from,
			nothing: "Nothing was changed.",
			// With "-s ours" there, git forgets --ff-only and makes a merge that drops what the remote has.
			config: ["-c", `branch.${plain(branch)}.mergeOptions=`],
		});
		if (!moved.ok || await this.head(project) === commit) return moved;
		return refuse(`git moved ${branch} to another commit than the one Lokkit asked for. Check it with git log.`);
	}

	/**
	 * Runs the one git command that takes the project folder's files from commit `from` to commit `to`, and puts everything
	 * back when git stops part-way. The caller has checked that nothing is in the way, so what differs between the two is
	 * committed here. `done`: whether the folder moved although git failed. `undo`: what else git may have made.
	 */
	async #moveFolder(project: string, from: string, to: string, args: readonly string[], { done, undo, nothing, config = [] }: { done(): Promise<boolean>; undo?(): Promise<void>; nothing: string; config?: readonly string[] }): Promise<{ ok: true } | { ok: false; error: string }> {
		const refuse = (error: string) => ({ ok: false as const, error });
		const status = async () => (await this.#statusEntries(project, ["--untracked-files=all"], { cap: WHOLE_LIST_CAP })).map((entry) => `${entry.xy} ${entry.path}`);
		const [before, differ] = [await status(), await this.#between(project, from, to)];
		const stands = (path: string) => lstat(join(project, path)).then(() => true, () => false);
		/** Those of the paths where nothing stands. */
		const free = async (paths: readonly string[]) => (await atMost(FILES_AT_ONCE, paths, async (path) => await stands(path) ? [] : [path])).flat();
		// What only this move can put there: not a committed file whose name differs in case, nor an empty folder of the user's.
		const theirs = await free([...differ].filter(([, letter]) => letter === "A").map(([path]) => path));
		const folders = await free([...new Set(theirs.flatMap((path) => path.split("/").slice(0, -1).map((_, i, names) => names.slice(0, i + 1).join("/"))))]);
		let stopped: GitError;
		try {
			await this.#run(project, args, { timeoutMs: this.#switchTimeoutMs, config });
			return { ok: true };
		} catch (error) {
			if (!(error instanceof GitError)) throw error;
			stopped = error;
		}
		if (await done()) return { ok: true };
		await undo?.();
		const why = `${nothing} git says: ${gitSays(stopped)}`;
		// git looks at every file before it writes one, and says this when it wrote none.
		if (/^Aborting$/m.test(stopped.stderr)) return refuse(why);
		const wrong = async () => {
			const [now, old] = [new Set(await status()), new Set(before)];
			const gone = new Set(await free(theirs));
			const left = theirs.filter((path) => !gone.has(path));
			return [...new Set([...[...now].filter((entry) => !old.has(entry)), ...before.filter((entry) => !now.has(entry))].map((entry) => entry.slice(3)).concat(left))].sort();
		};
		if ((await wrong()).length === 0) return refuse(why);
		try {
			await atMost(FILES_AT_ONCE, theirs, (path) => unlink(join(project, path)).catch(() => {}));
			// The deepest first; one that isn't empty stays.
			for (const folder of folders.sort((a, b) => b.length - a.length)) await rmdir(join(project, folder)).catch(() => {});
			const ours = [...differ].filter(([, letter]) => letter !== "A").map(([path]) => literal(path));
			if (ours.length) await this.#run(project, ["restore", `--source=${from}`, "--staged", "--worktree", "--no-recurse-submodules", "--pathspec-from-file=-", "--pathspec-file-nul"], { stdin: ours.join("\0"), timeoutMs: this.#switchTimeoutMs });
		} catch {
			// What it left is what the look finds.
		}
		const files = await wrong();
		return refuse(files.length ? `git stopped part-way, and Lokkit couldn't put everything back. Check these files with git status: ${someOf(files, 10)}` : why);
	}

	/** Removes a Build's worktree, changes and all. The caller has checked that `path` is Lokkit's own. */
	async removeWorktree(where: Where, path: string): Promise<void> {
		if (!isAbsolute(path)) throw new GitError("git: a worktree path must be absolute", null, "");
		const gone = await access(path).then(() => false, () => true);
		// A folder already deleted by hand: forget git's record of it.
		if (gone) return void await this.#run(where, ["worktree", "prune"]);
		try {
			await this.#run(where, ["worktree", "remove", "--force", "--", path]);
		} catch (error) {
			// git checks the worktree's `.git` file before it deletes anything, so a rewritten one stops here.
			// ponytail: no repair. `git worktree repair` writes through a `.git` that is a link, to a file
			// outside the worktree, so Lokkit never runs it. Upgrade path: replace `.git` without following
			// links (unlink, then an exclusive create), then remove again.
			if (error instanceof GitError && error.stderr.includes("validation failed")) {
				throw new GitError(`Lokkit can't remove ${path}: its .git file was changed. Delete that folder yourself, then try again.`, error.code, error.stderr);
			}
			throw error;
		}
	}

	/** Deletes a branch. Without `force`, git refuses one that isn't merged into the branch checked out in `where`, or its upstream. */
	async deleteBranch(where: Where, branch: string, force = false): Promise<void> {
		await this.#run(where, ["branch", force ? "-D" : "-d", "--", plain(branch)]);
	}

	// --- one way in --------------------------------------------------------------------------------

	async #revParse(where: Where, rev: string): Promise<string | null> {
		const out = await this.#run(where, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], { ok: [0, 1] });
		return out.code === 0 ? out.stdout.trim() : null;
	}

	async #statusEntries(where: Where, more: readonly string[], options: RunOptions = {}): Promise<StatusEntry[]> {
		const out = await this.#run(where, ["status", "--porcelain=v1", "-z", "--no-renames", "--ignore-submodules=all", ...more], options);
		return out.stdout.split("\0").filter(Boolean).map((entry) => {
			const path = entry.slice(3);
			return { xy: entry.slice(0, 2), path, agentSettings: isAgentSettings(path) };
		});
	}

	#env(index?: string): Record<string, string> {
		const clean: Record<string, string> = {};
		for (const [name, value] of Object.entries(this.#parent)) {
			// GIT_DIR, GIT_WORK_TREE, GIT_CONFIG_*, GIT_EXTERNAL_DIFF, GIT_SSH_COMMAND and the rest.
			if (value !== undefined && !name.startsWith("GIT_")) clean[name] = value;
		}
		return { ...clean, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C", ...(index === undefined ? {} : { GIT_INDEX_FILE: index }) };
	}

	#run(where: Where, args: readonly string[], options: RunOptions = {}): Promise<Run> {
		// A Build: the recorded git directory and the work tree, never discovery from the folder.
		const [cwd, place] = typeof where === "string" ? [where, []] : [where.worktree, ["--git-dir", where.gitDir, "--work-tree", where.worktree]];
		const ok = options.ok ?? [0];
		const cap = options.truncateAt ?? options.cap ?? GIT_OUTPUT_CAP;
		const timeout = options.timeoutMs ?? this.#timeoutMs;
		const what = `git ${args[0]}`;
		return new Promise((resolve, reject) => {
			const child = execFile("git", [...SAFE, ...options.config ?? [], ...place, ...args], { cwd, env: this.#env(options.index), timeout, maxBuffer: cap, encoding: "utf8", windowsHide: true },
				(error: ExecFileException | null, stdout: string, stderr: string) => {
					if (!error) return resolve({ stdout, stderr, code: 0, truncated: false });
					if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
						if (options.truncateAt !== undefined) return resolve({ stdout, stderr, code: 0, truncated: true });
						return reject(new GitError(`${what} printed more than Lokkit reads (${cap} bytes)`, null, stderr));
					}
					if (error.killed) return reject(new GitError(`${what} took longer than ${timeout / 1000} seconds`, null, stderr));
					if (typeof error.code === "number" && ok.includes(error.code)) return resolve({ stdout, stderr, code: error.code, truncated: false });
					const line = gitLine(stderr);
					reject(new GitError(typeof error.code === "number" ? `${what} failed: ${line ?? `exit ${error.code}`}` : `${what} couldn't run: ${error.message}`, typeof error.code === "number" ? error.code : null, stderr));
				});
			// A closed pipe is reported through the callback above.
			child.stdin?.on("error", () => {});
			child.stdin?.end(options.stdin ?? "");
		});
	}
}

/** Apple's tools were moved or removed since they were chosen. */
const toolsGone = (error: unknown): boolean => error instanceof GitError && /^xcrun: error/m.test(error.stderr);

interface Ref {
	sha: string;
	at: string;
	worktree?: string;
}

/** Each file with its changes from the first hunk on, out of what `git diff` printed for it, or a word in place of them. At most `most` bytes in all. */
function shown<T extends { path: string }>(files: readonly T[], read: readonly (Pick<Run, "stdout" | "truncated"> | undefined)[], most: number): (T & Pick<WayChange, "diff" | "word">)[] {
	let left = most;
	return files.map((file, i) => {
		const out = read[i];
		if (!out) return { ...file };
		const parts = out.stdout.split(/^(?=diff --git )/m);
		const diff = parts.map((part) => part.slice(part.search(/^@@ /m)).replace(/\n$/, "")).filter((part) => part.startsWith("@@ ")).join("\n");
		if (out.truncated || Buffer.byteLength(diff) > left) return { ...file, word: "long" as const };
		if (diff === "") return { ...file, ...(/^Binary files .* differ$/m.test(out.stdout) ? { word: "binary" as const } : /^old mode /m.test(out.stdout) ? {} : { word: "empty" as const }) };
		left -= Buffer.byteLength(diff);
		return { ...file, diff };
	});
}

/** Runs `work` on every item, `most` at a time, and keeps their order. */
async function atMost<T, R>(most: number, items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = [];
	let next = 0;
	await Promise.all(Array.from({ length: Math.min(most, items.length) }, async () => {
		while (next < items.length) {
			const i = next++;
			results[i] = await work(items[i]!);
		}
	}));
	return results;
}

/** A name as a disk that ignores case, and how an accent is written, takes it. */
const fold = (name: string): string => name.normalize("NFC").toLowerCase();

async function sameFile(one: string, other: string): Promise<boolean> {
	const [a, b] = await Promise.all([one, other].map((path) => lstat(path).catch(() => undefined)));
	return a !== undefined && b !== undefined && a.ino === b.ino && a.dev === b.dev;
}

/**
 * The files that stand in the project where another branch would write `paths`, by their own names: one at the path itself,
 * whatever its case, a file where the path has a folder, or every file in a folder where the path is a file. Links count as
 * files. Each folder is read once. A repository inside the project isn't looked into.
 */
async function standing(project: string, paths: readonly string[]): Promise<Set<string>> {
	type Kind = "file" | "folder";
	interface Folder {
		entries: ReadonlyMap<string, Kind>;
		/** The entries' own names by their folded ones. */
		folded: ReadonlyMap<string, string>;
	}
	const folders = new Map<string, Promise<Folder>>();
	/** `folder` is "" for the project itself, else it ends in "/". */
	const read = (folder: string): Promise<Folder> => {
		let known = folders.get(folder);
		if (!known) folders.set(folder, known = (async () => {
			const entries = new Map<string, Kind>((await readdir(join(project, folder), { withFileTypes: true })).map((entry) => [entry.name, entry.isDirectory() ? "folder" as const : "file" as const]));
			// The project's own `.git`, or another repository.
			if (entries.delete(".git") && folder !== "") entries.clear();
			return { entries, folded: new Map([...entries.keys()].map((name) => [fold(name), name])) };
		})());
		return known;
	};
	const found = new Set<string>();
	const walk = async (folder: string): Promise<void> => {
		const { entries } = await read(folder);
		for (const [name, kind] of entries) if (kind === "file") found.add(`${folder}${name}`); else await walk(`${folder}${name}/`);
	};
	await atMost(FILES_AT_ONCE, paths, async (path) => {
		const names = path.split("/");
		let folder = "";
		for (const [i, name] of names.entries()) {
			const { entries, folded } = await read(folder);
			let own: string | undefined = name;
			if (!entries.has(name)) {
				own = folded.get(fold(name));
				// Another name on this disk, unless the disk takes the two for one.
				if (own === undefined || !await lstat(join(project, folder, name)).then(() => true, () => false)) return;
			}
			if (entries.get(own) === "file") return void found.add(`${folder}${own}`);
			folder += `${own}/`;
			if (i === names.length - 1) await walk(folder);
		}
	});
	return found;
}

/**
 * What is under way, as `git status` finds it: a rebase first, since it leaves the others' marks too, then the first
 * line of what is left of several picks. `rebasing` is the branch a rebase will move.
 * ponytail: `git am` isn't one of the four, and refs kept as a reftable hide a single pick. Upgrade path: ask `git status`.
 */
async function underWay(gitDir: string): Promise<{ busy?: Busy; rebasing?: string | null }> {
	const text = (...path: string[]) => readFile(join(gitDir, ...path), "utf8").catch(() => undefined);
	const [merging, applying, am, merge, pick, revert, todo] = await Promise.all([
		text("rebase-merge", "head-name"), text("rebase-apply", "head-name"), text("rebase-apply", "applying"),
		text("MERGE_HEAD"), text("CHERRY_PICK_HEAD"), text("REVERT_HEAD"), text("sequencer", "todo"),
	]);
	const name = merging ?? (am === undefined ? applying : undefined);
	if (name !== undefined) return { busy: "rebase", rebasing: name.startsWith("refs/heads/") ? name.slice("refs/heads/".length).replace(/\n$/, "") : null };
	if (merge !== undefined) return { busy: "merge" };
	if (pick !== undefined || todo?.startsWith("pick ")) return { busy: "cherry-pick" };
	return revert !== undefined || todo?.startsWith("revert ") ? { busy: "revert" } : {};
}

/** The host of a remote's address: a URL, or `user@host:path`. Whatever stands before the last "@" is a name or a secret, never the host. */
function hostOf(address: string): string | undefined {
	const place = address.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i)?.[1] ?? address.match(/^([^/:]+(?=:)|\[[^\]]*\](?=:))/)?.[1];
	return place?.slice(place.lastIndexOf("@") + 1).replace(/:\d*$/, "").toLowerCase();
}

/** Collects the first TALK_CAP bytes of what a program prints, and lets the rest go by. The answer waits a second at most for the end: a program that left the group can hold it open. */
function firstOf(stream: Readable): () => Promise<string> {
	const parts: Buffer[] = [];
	let size = 0;
	stream.on("data", (part: Buffer) => {
		if (size < TALK_CAP) parts.push(part.subarray(0, TALK_CAP - size));
		size += part.length;
	});
	const closed = new Promise<void>((resolve) => stream.once("close", resolve));
	return async () => {
		const timer = setTimeout(() => stream.destroy(), 1000);
		await closed;
		clearTimeout(timer);
		return Buffer.concat(parts).toString("utf8");
	};
}

const SIGN_IN = /Permission denied \(|unable to get password from user|Authentication failed|could not read (Username|Password)|terminal prompts disabled|Host key verification failed|Invalid username or|HTTP Basic: Access denied|returned error: 40[13]|password authentication (was|is not)/i;

/** A line without what an address or this Mac's folders give away: names, passwords and tokens in an address, what follows its "?" or "#", and every path that starts at "/". */
const withoutPlaces = (line: string): string => line
	.replace(/([a-z][a-z0-9+.-]*):\/\/([^\s'"]*)|(["'])\/.*?\3|(?<=^|[\s(=:])\/\S+/gi, (_, scheme?: string, rest?: string) =>
		scheme === undefined || scheme.toLowerCase() === "file" ? "…" : `${scheme}://${rest!.replace(/^[^/]*@/, "").replace(/[?#].*$/, "")}`)
	.replace(/(?<![/\w])[^\s'"/]+@(?=[\w.[-]+:)/g, "");

/** git's own reason, which can follow progress lines such as "Preparing worktree". */
function gitLine(output: string): string | undefined {
	const lines = output.trim().split("\n").filter(Boolean);
	return lines.find((text) => /^(fatal|error):/.test(text)) ?? lines.at(-1);
}

/** The refusal to leave a commit that no branch has. */
export const strandedRefusal = (commit: string): string => `Commit ${commit.slice(0, 7)} is on no branch yet. Create a branch here first, then switch.`;

/** "a, b and 3 more". */
const someOf = (names: readonly string[], most: number): string => `${names.slice(0, most).join(", ")}${names.length > most ? ` and ${names.length - most} more` : ""}`;

/** Why git refused, on one line for the page: its own line, with up to three of the files it names under it, and no path outside the project. */
export function gitSays(error: GitError): string {
	const line = gitLine(error.stderr);
	if (line === undefined || error.code === null) return error.message;
	const lines = error.stderr.split("\n");
	const from = lines.indexOf(line) + 1;
	const end = lines.findIndex((text, i) => i >= from && !text.startsWith("\t"));
	const files = lines.slice(from, end === -1 ? undefined : end).map((text) => text.trim()).filter(Boolean);
	return `${line.replace(/^(error|fatal): /, "")}${files.length ? ` ${someOf(files, 3)}` : ""}`.replace(/(["'])\/.*?\1|(?<=^|[\s(=:])\/\S+/g, "…");
}

/** Decision record files by their number (`ADR-0001`). */
function byDecision(paths: Iterable<string>): Map<string, string[]> {
	const found = new Map<string, string[]>();
	for (const path of paths) {
		const number = path.slice(path.lastIndexOf("/") + 1).match(/^(ADR-\d+)-.*\.md$/)?.[1];
		if (number) found.set(number, [...(found.get(number) ?? []), path]);
	}
	return found;
}
/** The branch of the fix whose folder this is. Any other folder is refused: it is made, and deleted with all it holds. */
function fixBranch(path: string): string {
	const id = basename(path);
	if (!isAbsolute(path) || !FIX_ID.test(id)) throw new GitError("git: that isn't the folder of a merge Lokkit started", null, "");
	return `lokkit/${id}`;
}

const usedTwice = (found: ReadonlyMap<string, string[]>): string[] => [...found].filter(([, paths]) => paths.length > 1).map(([number]) => number).sort();

function checkSha(sha: string): void {
	if (typeof sha !== "string" || !SHA.test(sha)) throw new GitError("git: expected a full commit id", null, "");
}

// What git's own rules (`git check-ref-format`) refuse in a branch name, and a leading "-", which only an option has.
const NOT_A_BRANCH = /^$|^@$|^-|\.\.|@\{|[\x00-\x20\x7f~^:?*[\\]|^\/|\/\/|[/.]$|(^|\/)\.|\.lock(\/|$)/;

/** A branch name passed as an argument: any that git accepts, never one it could read as an option or a revision expression. */
function plain(name: string): string {
	if (typeof name !== "string" || NOT_A_BRANCH.test(name)) throw new GitError(`git: unsupported branch name ${JSON.stringify(name)}`, null, "");
	return name;
}

/** What a list of branches says about creating the typed text as one, given every branch here and on the remote. */
function creatable(typed: string, names: readonly string[]): Pick<BranchList, "create"> {
	const name = typed.replace(/\s+/g, "-"), mine = fold(name);
	const refused = (why: string) => ({ create: { refused: why } });
	if (name === "") return {};
	// Also "lokkit" itself: git could then make no Build's branch.
	if (`${mine}/`.startsWith("lokkit/")) return refused("Lokkit keeps names that start with lokkit/ for itself.");
	if (names.includes(typed)) return {};
	if (NOT_A_BRANCH.test(name) || name === "HEAD") return refused("That isn't a name git accepts.");
	// A Mac's files can't tell upper and lower case apart, and git keeps branches in files.
	const same = names.find((other) => fold(other) === mine);
	if (same !== undefined) return refused(`There is already a branch named ${same}.`);
	const around = names.find((other) => fold(other).startsWith(`${mine}/`) || mine.startsWith(`${fold(other)}/`));
	return around === undefined ? { create: { name } } : refused(`There is already a branch named ${around}, so git can't have ${name} too.`);
}

/** What a path in the checkout holds now: "f" and a file's SHA-1, "l" and a link's target, "d" for a folder (a nested repository), or "-". */
async function contentOf(path: string): Promise<string> {
	try {
		const stat = await lstat(path);
		if (stat.isSymbolicLink()) return `l:${await readlink(path)}`;
		if (!stat.isFile()) return stat.isDirectory() ? "d" : "-";
		const hash = createHash("sha1");
		for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
		return `f:${hash.digest("hex")}`;
	} catch {
		return "-";
	}
}

/** What a file held, from its fingerprint: without git's status letters, so staging it isn't a change (L25). */
export const contentOfPrint = (print: string): string => print.slice(3);

/** A path as a pathspec that matches that exact path: no glob, no pathspec magic. */
function literal(path: string): string {
	return `:(literal,top)${path}`;
}

// Lokkit's only way to run git (M4a; ADR-0004, ADR-0016). No Electron, so tests run it under plain Node.
//
// A Build worktree holds files an agent wrote, and Lokkit's git runs outside every sandbox, so no call
// here trusts the worktree (invariants 3 and 4):
// - a Build call names its git directory and work tree itself, from the Build record. The worktree's
//   own `.git` file is never read, so rewriting it changes nothing;
// - hooks and fsmonitor are off for every call, whatever the repository's config or a tracked hook
//   folder says, and no diff runs an external driver or a textconv program;
// - every call is one execFile with an argument list: no shell, GIT_* removed from the environment,
//   no terminal prompt, a time limit and an output cap;
// - a commit goes only to the branch the caller names, and a merge that would conflict changes nothing.
import { execFile, type ExecFileException } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { access, lstat, readlink } from "node:fs/promises";
import { delimiter, isAbsolute, join, sep } from "node:path";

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
}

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
	constructor(message: string, code: number | null, stderr: string) {
		super(message);
		this.name = "GitError";
		this.code = code;
		this.stderr = stderr;
	}
}

export const GIT_TIMEOUT_MS = 120_000;
/** Apple's git without its developer tools only opens an install window, and `xcode-select -p` says whether they're there. */
const APPLE = { git: "/usr/bin/git", select: "/usr/bin/xcode-select" };
const SELECT_TIMEOUT_MS = 5000;
export const GIT_OUTPUT_CAP = 4 * 1024 * 1024;
/** The most diff text kept for one commit; a longer diff is cut and marked truncated. */
export const DIFF_CAP = 256 * 1024;
/** M11a: the most paths `files` answers; a longer list is cut (ATTACHMENT_LIMITS.files in policy.ts). */
export const MAX_FILES = 20_000;
/** M10c: the most uncommitted files fingerprint reads; more is refused, never cut. */
export const MAX_FINGERPRINT = 5000;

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

interface RunOptions {
	stdin?: string;
	/** Exit codes that aren't errors. Default [0]. */
	ok?: readonly number[];
	/** Cut the output at this many bytes and report `truncated`, instead of failing at the cap. */
	truncateAt?: number;
}

interface Run {
	stdout: string;
	code: number;
	truncated: boolean;
}

export class Git {
	readonly #parent: Readonly<Record<string, string | undefined>>;
	readonly #timeoutMs: number;
	readonly #apple: typeof APPLE;

	/** `env` is the app's environment: PATH finds git, HOME finds the user's own git config. Read on each call: its PATH may change. `apple` is for tests. */
	constructor(env: Readonly<Record<string, string | undefined>>, options: { timeoutMs?: number; apple?: typeof APPLE } = {}) {
		this.#parent = env;
		this.#timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
		this.#apple = options.apple ?? APPLE;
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
		if (!await this.#hasTools()) return { ready: false, need: "tools" };
		let repo: RepoState;
		try {
			repo = await this.repoState(project);
		} catch (error) {
			// The tools were moved or removed since they were chosen.
			if (error instanceof GitError && /^xcrun: error/m.test(error.stderr)) return { ready: false, need: "tools" };
			throw error;
		}
		if (!repo.ok) return repo.reason === "not-a-repo" ? { ready: false, need: "repository" } : { ready: false, need: "top", root: repo.root };
		if (repo.head === null) return { ready: false, need: "commit" };
		if (!repo.identity) return { ready: false, need: "identity" };
		return { ready: repo.branch !== null };
	}

	/** Whether PATH's git can run. Apple's own is never run without its tools: that would open their install window. */
	async #hasTools(): Promise<boolean> {
		let found: string | undefined;
		for (const dir of (this.#parent.PATH ?? "").split(delimiter).filter(isAbsolute)) {
			const path = join(dir, "git");
			if (await access(path, constants.X_OK).then(() => true, () => false)) {
				found = path;
				break;
			}
		}
		if (found !== this.#apple.git) return found !== undefined;
		return new Promise((resolve, reject) => {
			const child = execFile(this.#apple.select, ["-p"], { env: this.#env(), timeout: SELECT_TIMEOUT_MS }, (error) => {
				if (error?.killed) reject(new GitError(`xcode-select took longer than ${SELECT_TIMEOUT_MS / 1000} seconds`, null, ""));
				else resolve(!error);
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
		return ref.code === 0 ? ref.stdout.trim() : null;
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

	/** The Build's commits after `baseSha`, oldest first, each with its files and its diff. */
	async commits(tree: BuildTree, baseSha: string): Promise<CommitInfo[]> {
		checkSha(baseSha);
		// The subject comes last, so a stray separator in it can't shift the other fields.
		const log = await this.#run(tree, ["log", "-z", "--reverse", "--format=%H%x1f%(trailers:only,unfold,separator=%x1e)%x1f%s", `${baseSha}..HEAD`]);
		const commits: CommitInfo[] = [];
		for (const record of log.stdout.split("\0").filter(Boolean)) {
			const [sha = "", trailerText = "", ...subject] = record.split("\x1f");
			checkSha(sha);
			const trailers: Record<string, string> = {};
			for (const line of trailerText.split("\x1e")) {
				const colon = line.indexOf(": ");
				if (colon > 0) trailers[line.slice(0, colon)] = line.slice(colon + 2).trim();
			}
			const names = await this.#run(tree, ["diff-tree", "-r", "--root", "--no-commit-id", "--name-status", "-z", ...NO_DRIVERS, sha]);
			const tokens = names.stdout.split("\0").filter(Boolean);
			const files: FileChange[] = [];
			for (let i = 0; i + 1 < tokens.length; i += 2) files.push({ status: tokens[i]!, path: tokens[i + 1]! });
			const diff = await this.#run(tree, ["diff-tree", "-p", "-r", "--root", "--no-commit-id", ...NO_DRIVERS, sha], { truncateAt: DIFF_CAP });
			commits.push({ sha, subject: subject.join("\x1f"), trailers, files, diff: diff.stdout, truncated: diff.truncated });
		}
		return commits;
	}

	/** Every worktree git knows for the project, main checkout first. */
	async worktreePaths(project: string): Promise<string[]> {
		const out = await this.#run(project, ["worktree", "list", "--porcelain", "-z"]);
		return out.stdout.split("\0").filter((field) => field.startsWith("worktree ")).map((field) => field.slice("worktree ".length));
	}

	/** How `branch` would merge into `base`, without touching HEAD, the index or any file. */
	async mergeCheck(project: string, base: string, branch: string): Promise<MergeCheck> {
		const [into, from] = [plain(base), plain(branch)];
		const ancestor = await this.#run(project, ["merge-base", "--is-ancestor", into, from], { ok: [0, 1] });
		if (ancestor.code === 0) return { kind: "ff" };
		// Exit 1 means conflicts. With -z: the tree's id, then each conflicted file, then an empty field.
		const tree = await this.#run(project, ["merge-tree", "--write-tree", "--name-only", "-z", "--no-messages", into, from], { ok: [0, 1] });
		if (tree.code === 0) return { kind: "merge" };
		const fields = tree.stdout.split("\0").slice(1);
		const end = fields.indexOf("");
		return { kind: "conflict", files: [...new Set(end === -1 ? fields : fields.slice(0, end))] };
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

	/** Files under `dir` in the main checkout that git doesn't track, ignored ones included. */
	async untracked(project: string, dir: string): Promise<string[]> {
		const entries = await this.#statusEntries(project, ["--untracked-files=all", "--ignored=matching", "--", literal(dir)]);
		return entries.filter((entry) => entry.xy === "??" || entry.xy === "!!").map((entry) => entry.path);
	}

	/**
	 * Decision numbers (`ADR-0001`) that two different record files in `dir` would share once `branch`
	 * is merged into `base`: read from the merged tree, so a record renamed on one side isn't counted.
	 */
	async duplicateDecisions(project: string, base: string, branch: string, dir: string): Promise<string[]> {
		const [into, from] = [plain(base), plain(branch)];
		const ff = (await this.#run(project, ["merge-base", "--is-ancestor", into, from], { ok: [0, 1] })).code === 0;
		const tree = ff ? from : (await this.#run(project, ["merge-tree", "--write-tree", "-z", "--no-messages", into, from], { ok: [0, 1] })).stdout.split("\0")[0]!.trim();
		if (!SHA.test(tree) && !ff) throw new GitError("git merge-tree gave no tree", null, "");
		// ls-tree takes plain path patterns, not pathspec magic; `dir` is Lokkit's own constant.
		const out = await this.#run(project, ["ls-tree", "-r", "--name-only", "-z", tree, "--", dir]);
		const byNumber = new Map<string, number>();
		for (const path of out.stdout.split("\0").filter(Boolean)) {
			const number = path.slice(path.lastIndexOf("/") + 1).match(/^(ADR-\d+)-.*\.md$/)?.[1];
			if (number) byNumber.set(number, (byNumber.get(number) ?? 0) + 1);
		}
		return [...byNumber].filter(([, n]) => n > 1).map(([number]) => number).sort();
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

	/** A new worktree's git directory, which must sit in the project's own `worktrees` folder. */
	async gitDirOf(project: string, worktree: string): Promise<string> {
		const common = (await this.#run(project, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).stdout.trim();
		const gitDir = (await this.#run(worktree, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
		if (!gitDir.startsWith(`${common}${sep}worktrees${sep}`)) throw new GitError(`git: ${worktree} isn't a worktree of ${project}`, null, "");
		return gitDir;
	}

	/**
	 * Commits everything in a Build's worktree, except agent settings files, on the Build's branch.
	 * An unchanged worktree still gets a commit, so every task has one. `left` lists what was left out.
	 */
	async commitAll(tree: BuildTree & { branch: string }, message: string): Promise<{ commit: string; left: string[] }> {
		// The branch is in the recorded git directory, which the agent can't write; checked all the same.
		const on = await this.branch(tree);
		if (on !== tree.branch) throw new GitError(`git: the Build's worktree is on ${on ?? "no branch"}, not ${tree.branch}`, null, "");
		await this.#run(tree, ["add", "-A"]);
		const staged = (await this.#run(tree, ["diff", "--cached", "--name-only", "-z", ...NO_DRIVERS])).stdout.split("\0").filter(Boolean);
		const left = staged.filter(isAgentSettings);
		// Back to what HEAD has for them: a new file leaves the index, a changed one is unstaged.
		if (left.length) await this.#run(tree, ["reset", "--quiet", "HEAD", "--", ...left.map(literal)]);
		await this.#run(tree, ["commit", "--no-verify", "--no-gpg-sign", "--allow-empty", "--cleanup=whitespace", "-F", "-"], { stdin: message });
		return { commit: await this.head(tree), left };
	}

	/** Commits only `paths` in the project's main checkout, or returns null when none of them changed. */
	async commitPaths(project: string, paths: readonly string[], message: string): Promise<string | null> {
		if (!paths.length) return null;
		// Only the paths that changed: `git add` fails on one that is ignored or was never there.
		const changed = await this.#statusEntries(project, ["--untracked-files=all", "--", ...paths.map(literal)]);
		if (!changed.length) return null;
		const specs = changed.map((entry) => literal(entry.path));
		await this.#run(project, ["add", "--", ...specs]);
		await this.#run(project, ["commit", "--no-verify", "--no-gpg-sign", "--cleanup=whitespace", "--only", "-F", "-", "--", ...specs], { stdin: message });
		return this.head(project);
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

	/**
	 * Merges `branch` into `base` in the project's main checkout: a fast-forward when `base` hasn't
	 * moved, else a merge commit with `message`. A merge that would conflict changes nothing. The
	 * caller has already checked that the checkout is clean.
	 */
	async merge(project: string, base: string, branch: string, message: string, regenerate?: Regenerate): Promise<MergeResult> {
		const on = await this.branch(project);
		if (on !== base) throw new GitError(`git: the project is on ${on ?? "no branch"}, not ${base}`, null, "");
		const check = await this.mergeCheck(project, base, branch);
		if (check.kind === "conflict") {
			if (!regenerate || check.files.length !== 1 || check.files[0] !== regenerate.file) return check;
			return this.#mergeRegenerating(project, branch, message, regenerate);
		}
		const how = check.kind === "ff" ? ["--ff-only"] : ["--no-ff", "--no-edit", "--no-gpg-sign", "--cleanup=whitespace", "-m", message];
		try {
			await this.#run(project, ["merge", "--no-verify", "--no-stat", ...how, plain(branch)]);
		} catch (error) {
			// Only a merge that started can be aborted; a refused one left nothing behind.
			await this.#run(project, ["merge", "--abort"], { ok: [0, 128] });
			throw error;
		}
		return { kind: check.kind, commit: await this.head(project) };
	}

	/**
	 * A merge whose only conflict is the generated file: started without committing, the conflict
	 * checked to be exactly that file, the file rebuilt and staged, then the merge committed. Any
	 * failure aborts the merge, leaving HEAD, the index and the files as they were: the caller has
	 * checked that the checkout is clean, and the rebuild writes only the conflicted file.
	 */
	async #mergeRegenerating(project: string, branch: string, message: string, { file, rebuild }: Regenerate): Promise<MergeResult> {
		const unmerged = async () => (await this.#run(project, ["diff", "--name-only", "--diff-filter=U", "-z", ...NO_DRIVERS])).stdout.split("\0").filter(Boolean);
		try {
			// Exit 1: git stopped at the conflict, as expected.
			await this.#run(project, ["merge", "--no-verify", "--no-stat", "--no-ff", "--no-commit", plain(branch)], { ok: [0, 1] });
			const conflicted = await unmerged();
			if (conflicted.length !== 1 || conflicted[0] !== file) {
				throw new GitError(`git: the merge conflicted in ${conflicted.join(", ") || "no file"}, not only ${file}`, null, "");
			}
			await rebuild();
			await this.#run(project, ["add", "--", literal(file)]);
			const left = await unmerged();
			if (left.length) throw new GitError(`git: ${left.join(", ")} still conflicted`, null, "");
			await this.#run(project, ["commit", "--no-verify", "--no-gpg-sign", "--cleanup=whitespace", "-F", "-"], { stdin: message });
		} catch (error) {
			await this.#run(project, ["merge", "--abort"], { ok: [0, 128] });
			throw error;
		}
		return { kind: "merge", commit: await this.head(project), regenerated: true };
	}

	/** Removes a Build's worktree, changes and all. The caller has checked that `path` is Lokkit's own. */
	async removeWorktree(project: string, path: string): Promise<void> {
		if (!isAbsolute(path)) throw new GitError("git: a worktree path must be absolute", null, "");
		const gone = await access(path).then(() => false, () => true);
		// A folder already deleted by hand: forget git's record of it.
		if (gone) return void await this.#run(project, ["worktree", "prune"]);
		try {
			await this.#run(project, ["worktree", "remove", "--force", "--", path]);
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

	/** Deletes a branch. Without `force`, git refuses one that isn't merged. */
	async deleteBranch(project: string, branch: string, force = false): Promise<void> {
		await this.#run(project, ["branch", force ? "-D" : "-d", "--", plain(branch)]);
	}

	// --- one way in --------------------------------------------------------------------------------

	async #revParse(where: Where, rev: string): Promise<string | null> {
		const out = await this.#run(where, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], { ok: [0, 1] });
		return out.code === 0 ? out.stdout.trim() : null;
	}

	async #statusEntries(where: Where, more: readonly string[]): Promise<StatusEntry[]> {
		const out = await this.#run(where, ["status", "--porcelain=v1", "-z", "--no-renames", "--ignore-submodules=all", ...more]);
		return out.stdout.split("\0").filter(Boolean).map((entry) => {
			const path = entry.slice(3);
			return { xy: entry.slice(0, 2), path, agentSettings: isAgentSettings(path) };
		});
	}

	#env(): Record<string, string> {
		const clean: Record<string, string> = {};
		for (const [name, value] of Object.entries(this.#parent)) {
			// GIT_DIR, GIT_WORK_TREE, GIT_CONFIG_*, GIT_EXTERNAL_DIFF, GIT_SSH_COMMAND and the rest.
			if (value !== undefined && !name.startsWith("GIT_")) clean[name] = value;
		}
		return { ...clean, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" };
	}

	#run(where: Where, args: readonly string[], options: RunOptions = {}): Promise<Run> {
		// A Build: the recorded git directory and the work tree, never discovery from the folder.
		const [cwd, place] = typeof where === "string" ? [where, []] : [where.worktree, ["--git-dir", where.gitDir, "--work-tree", where.worktree]];
		const ok = options.ok ?? [0];
		const cap = options.truncateAt ?? GIT_OUTPUT_CAP;
		const what = `git ${args[0]}`;
		return new Promise((resolve, reject) => {
			const child = execFile("git", [...SAFE, ...place, ...args], { cwd, env: this.#env(), timeout: this.#timeoutMs, maxBuffer: cap, encoding: "utf8", windowsHide: true },
				(error: ExecFileException | null, stdout: string, stderr: string) => {
					if (!error) return resolve({ stdout, code: 0, truncated: false });
					if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
						if (options.truncateAt !== undefined) return resolve({ stdout, code: 0, truncated: true });
						return reject(new GitError(`${what} printed more than Lokkit reads (${cap} bytes)`, null, stderr));
					}
					if (error.killed) return reject(new GitError(`${what} took longer than ${this.#timeoutMs / 1000} seconds`, null, stderr));
					if (typeof error.code === "number" && ok.includes(error.code)) return resolve({ stdout, code: error.code, truncated: false });
					// git's own reason, which can follow progress lines such as "Preparing worktree".
					const lines = stderr.trim().split("\n").filter(Boolean);
					const line = lines.find((text) => /^(fatal|error):/.test(text)) ?? lines.at(-1);
					reject(new GitError(typeof error.code === "number" ? `${what} failed: ${line ?? `exit ${error.code}`}` : `${what} couldn't run: ${error.message}`, typeof error.code === "number" ? error.code : null, stderr));
				});
			// A closed pipe is reported through the callback above.
			child.stdin?.on("error", () => {});
			child.stdin?.end(options.stdin ?? "");
		});
	}
}

function checkSha(sha: string): void {
	if (typeof sha !== "string" || !SHA.test(sha)) throw new GitError("git: expected a full commit id", null, "");
}

/** A branch name passed as an argument: never one git could read as an option or a revision expression. */
function plain(name: string): string {
	if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name) || name.includes("..")) throw new GitError(`git: unsupported branch name ${JSON.stringify(name)}`, null, "");
	return name;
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

// Scratch worktrees for Discuss and Plan sessions (M4b; ADR-0017, invariant 2). No Electron, so tests
// run it under plain Node.
//
// A scratch worktree is a throwaway copy of the project at HEAD, with no branch, where a Discuss or Plan
// agent can run commands that write. Its final path is writable by the session from launch, so Lokkit
// never runs anything there and never writes into it:
// - it's made in a staging folder no agent can write, the setup command runs there, and only then is it
//   moved to the final path (Git.moveWorktree, which writes nothing inside it);
// - a folder at the final path that git doesn't know is refused and left alone for the user to delete;
// - removal goes only through `git worktree remove`, never a recursive delete, and never touches a
//   Build's worktree.
// State is per thread and lives only in this process's memory; leftovers are found from git's list.
import { lstat, mkdir, rmdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runSetup, SETUP_TIMEOUT_MS, type SetupResult } from "./builds.ts";
import type { Git } from "./git.ts";
import { scratchPaths } from "./policy.ts";
import { projectKey } from "./store.ts";

export interface ScratchesOptions {
	git: Git;
	/** The app's environment, for the setup command. */
	env: Readonly<Record<string, string | undefined>>;
	/** Where worktrees go: worktreesRoot(home), as a real path, the same one the session's launch uses. */
	root: string;
	/** The project's setup command, if it has one. */
	setupCommand: (project: string) => string | undefined;
	/** For tests only. */
	setupTimeoutMs?: number;
}

/** What the `scratch` tool tells the agent. */
export type ScratchAnswer =
	| { status: "preparing" }
	| { status: "ready"; path: string; head: string; setup?: SetupResult }
	| { status: "failed"; error: string };

type Entry =
	| { state: "preparing"; job: Promise<void>; removed: boolean }
	| { state: "ready"; path: string; head: string; setup?: SetupResult }
	| { state: "failed"; error: string };

const THREAD_FOLDER = /^s-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class Scratches {
	readonly #o: ScratchesOptions;
	readonly #entries = new Map<string, Entry>();

	constructor(options: ScratchesOptions) {
		this.#o = options;
	}

	/** The final and staging paths of a thread's scratch worktree. The final one goes in the launch. */
	paths(project: string, thread: string): { path: string; staging: string } {
		return scratchPaths(this.#o.root, projectKey(project), thread);
	}

	/**
	 * The scratch worktree of `thread`, as the tool answers. The first call starts one preparation in the
	 * background and answers `preparing`; a call while it runs answers the same. `fresh` on a ready one
	 * throws it away and prepares a new one from the current HEAD. A failure is answered once; the call
	 * after it tries again.
	 */
	request(project: string, thread: string, fresh = false): ScratchAnswer {
		const id = entryId(project, thread);
		const entry = this.#entries.get(id);
		if (entry?.state === "preparing") return { status: "preparing" };
		if (entry?.state === "failed" && !fresh) {
			this.#entries.delete(id);
			return { status: "failed", error: entry.error };
		}
		if (entry?.state === "ready" && !fresh) return { status: "ready", path: entry.path, head: entry.head, ...(entry.setup ? { setup: entry.setup } : {}) };
		const old = entry?.state === "ready" ? entry.path : undefined;
		const preparing: Entry & { state: "preparing" } = { state: "preparing", job: Promise.resolve(), removed: false };
		preparing.job = this.#prepare(project, thread, preparing, old).then(
			(ready) => void (preparing.removed ? this.#entries.delete(id) : this.#entries.set(id, ready)),
			(error: unknown) => void (preparing.removed ? this.#entries.delete(id) : this.#entries.set(id, { state: "failed", error: message(error) })),
		).then(() => this.#tidyStaging(project));
		this.#entries.set(id, preparing);
		return { status: "preparing" };
	}

	/** Resolves when no preparation is running for `thread`. */
	async settled(project: string, thread: string): Promise<void> {
		const entry = this.#entries.get(entryId(project, thread));
		if (entry?.state === "preparing") await entry.job;
	}

	/**
	 * Removes the thread's scratch worktree. During a preparation it waits for that to end, and the
	 * preparation removes what it made. Throws when git can't remove it.
	 */
	async remove(project: string, thread: string): Promise<void> {
		const id = entryId(project, thread);
		const entry = this.#entries.get(id);
		if (entry?.state === "preparing") {
			entry.removed = true;
			await entry.job;
			return;
		}
		this.#entries.delete(id);
		if (entry?.state === "ready") await this.#o.git.removeWorktree(project, entry.path);
	}

	/**
	 * Removes this project's scratch and staging worktrees left by a crash, except those of `keep` and
	 * of threads preparing now. Only worktrees git lists under this project's folder named `s-<thread>`;
	 * a Build's `b-…` worktree never matches. Returns what it couldn't remove.
	 */
	async sweep(project: string, keep: Iterable<string>): Promise<{ removed: string[]; failed: { path: string; error: string }[] }> {
		const kept = new Set([...keep].map((thread) => thread.toLowerCase()));
		for (const [id, entry] of this.#entries) {
			const [p, thread] = id.split("\0");
			if (p === project && entry.state === "preparing") kept.add(thread!);
		}
		const folder = join(this.#o.root, projectKey(project));
		const removed: string[] = [];
		const failed: { path: string; error: string }[] = [];
		for (const path of await this.#o.git.worktreePaths(project)) {
			const parent = dirname(path);
			const name = path.slice(parent.length + 1);
			if ((parent !== folder && parent !== join(folder, "staging")) || !THREAD_FOLDER.test(name) || kept.has(name.slice(2))) continue;
			try {
				await this.#o.git.removeWorktree(project, path);
				removed.push(path);
				const id = entryId(project, name.slice(2));
				if (this.#entries.get(id)?.state !== "preparing") this.#entries.delete(id);
			} catch (error) {
				failed.push({ path, error: message(error) });
			}
		}
		await this.#tidyStaging(project);
		return { removed, failed };
	}

	/**
	 * Removes the project's staging folder once no preparation for the project runs (row 68). A plain
	 * rmdir, never a recursive delete: a folder that holds anything, or is gone, is left as it is. Its
	 * errors are dropped, since a leftover empty folder harms nothing and must not fail a preparation.
	 */
	async #tidyStaging(project: string): Promise<void> {
		for (const [id, entry] of this.#entries) if (id.startsWith(`${project}\0`) && entry.state === "preparing") return;
		await rmdir(join(this.#o.root, projectKey(project), "staging")).catch(() => {});
	}

	async #prepare(project: string, thread: string, me: { removed: boolean }, old: string | undefined): Promise<Entry> {
		const { git } = this.#o;
		const { path, staging } = this.paths(project, thread);
		if (old !== undefined) await git.removeWorktree(project, old);

		const repo = await git.repoState(project).catch(() => ({ ok: false as const, reason: "not-a-repo" as const }));
		if (!repo.ok || repo.head === null) throw new Error(`Lokkit can't make a scratch worktree: ${project} isn't a git repository with a commit.`);
		const listed = await git.worktreePaths(project);
		for (const [where, what] of [[path, "the scratch worktree's place"], [staging, "Lokkit's staging folder"]] as const) {
			if (!(await exists(where))) continue;
			// Left by a crash: Lokkit's own, so git removes it. Anything else isn't Lokkit's to touch.
			if (!listed.includes(where)) throw new Error(`Lokkit can't make a scratch worktree: ${where}, ${what}, holds something Lokkit didn't make. Ask the user to delete it.`);
			await git.removeWorktree(project, where);
		}

		await mkdir(dirname(staging), { recursive: true, mode: 0o700 });
		if (me.removed) return REMOVED;
		// Where this preparation's worktree is now. A refused move leaves it in staging; a move that
		// failed after its rename removed it already, and removing a path that's gone only prunes.
		let at = staging;
		try {
			await git.addDetached(project, staging, repo.head);
			if (me.removed) throw new Removed();
			const command = this.#o.setupCommand(project);
			const setup = command === undefined ? undefined : await runSetup(command, project, staging, this.#o.env, this.#o.setupTimeoutMs ?? SETUP_TIMEOUT_MS);
			if (me.removed) throw new Removed();
			await git.moveWorktree(project, staging, path);
			at = path;
			if (me.removed) throw new Removed();
			return { state: "ready", path, head: repo.head, ...(setup ? { setup } : {}) };
		} catch (error) {
			// Only what this preparation made, and only through git.
			await git.removeWorktree(project, at).catch(() => {});
			if (error instanceof Removed) return REMOVED;
			throw error;
		}
	}
}

/** Thrown inside a preparation that `remove` asked to stop; its entry is deleted, so this is never seen. */
class Removed extends Error {}
const REMOVED: Entry = { state: "failed", error: "The scratch worktree was removed." };

function entryId(project: string, thread: string): string {
	return `${project}\0${thread.toLowerCase()}`;
}

function exists(path: string): Promise<boolean> {
	return lstat(path).then(() => true, () => false);
}

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

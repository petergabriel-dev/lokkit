// Builds: starting one for an approved plan, and discarding one (M4a; ADR-0004, ADR-0016). No
// Electron, so tests run it under plain Node.
//
// Only the main process calls start and discard, after the user confirms in a native dialog
// (invariant 1): no MCP tool reaches them. A Build's worktree is made only at
// <worktrees root>/<project key>/<build id>, and discard removes only that recorded folder, checked
// again, through `git worktree remove`: never by deleting files itself (invariant 3).
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { GitError, type Git } from "./git.ts";
import { BUILD_ID, checkWorktree, childEnv, pickBin, type Cli, type StoreResult } from "./policy.ts";
import { projectKey, type BuildRecord, type Store, type ThreadRecord } from "./store.ts";

export const SETUP_TIMEOUT_MS = 10 * 60_000;
/** How much of the setup command's output is kept: its last 4 KiB. */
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
}

export type SetupResult = NonNullable<BuildRecord["setup"]>;

export class Builds {
	readonly #o: BuildsOptions;

	constructor(options: BuildsOptions) {
		this.#o = options;
	}

	/** Whether `planId` can be built now, and what the user is about to approve. */
	async preflight(project: string, planId: string): Promise<StoreResult<{ preflight: StartPreflight }>> {
		try {
			return { ok: true, preflight: await this.#preflight(project, planId) };
		} catch (error) {
			return refusal(error);
		}
	}

	/**
	 * Starts a Build of `planId`: a worktree on the new branch `lokkit/<id>` at the project's HEAD,
	 * the setup command if the project has one, then the Build's record. `buildId` is the id the
	 * confirmation showed. A failure before the record is written removes the worktree and branch.
	 */
	async start(project: string, planId: string, buildId?: string): Promise<StoreResult<{ build: BuildRecord; thread: ThreadRecord }>> {
		const { store, git } = this.#o;
		let made: { path: string; branch: string } | undefined;
		try {
			const pre = await this.#preflight(project, planId, buildId);
			await mkdir(join(pre.worktree, ".."), { recursive: true, mode: 0o700 });
			// git refuses a folder or a branch that already exists, so from here on both are this call's own.
			// The git directory is read here, once, before the setup command or any agent runs there.
			const tree = await git.addWorktree(project, pre.worktree, `lokkit/${pre.build}`, pre.baseSha);
			made = { path: pre.worktree, branch: `lokkit/${pre.build}` };
			const checked = checkWorktree(tree.worktree, this.#o.root, this.#o.temps);
			if (!checked.ok) throw new Error(checked.message);
			if (checked.path !== await this.#expected(project, pre.build)) throw new Error(`Lokkit can't use ${checked.path} as a Build worktree: it isn't where Lokkit keeps this project's.`);
			const setup = pre.setupCommand === undefined ? undefined : await runSetup(pre.setupCommand, project, checked.path, this.#o.env, this.#o.setupTimeoutMs ?? SETUP_TIMEOUT_MS);
			const created = store.createBuild(project, {
				id: pre.build, plan: pre.plan.id, cli: pre.cli, baseBranch: pre.baseBranch, baseSha: pre.baseSha, worktree: checked.path, gitDir: tree.gitDir, ...(setup ? { setup } : {}),
			});
			return { ok: true, ...created };
		} catch (error) {
			if (made) {
				// Only what this call made, and only through git. A failed cleanup doesn't hide the first error.
				await git.removeWorktree(project, made.path).catch(() => {});
				await git.deleteBranch(project, made.branch, true).catch(() => {});
			}
			return refusal(error);
		}
	}

	/**
	 * Discards an active Build: its worktree, with anything uncommitted in it, and its branch go, and
	 * its plan is a draft again. The recorded path is checked again first; one that isn't this
	 * Build's own folder under Lokkit's worktrees is never removed.
	 */
	async discard(project: string, buildId: string): Promise<StoreResult<{ build: BuildRecord }>> {
		const { store, git } = this.#o;
		try {
			const build = store.snapshot(project).builds.find((b) => b.id === buildId);
			if (!build || !BUILD_ID.test(build.id)) throw new Error(`There's no Build ${JSON.stringify(buildId)} in this project.`);
			if (build.status !== "active") throw new Error(`Build ${build.id} is ${build.status}, so there's nothing to discard.`);
			const outside = `Lokkit won't remove ${build.worktree}: it isn't this Build's folder under Lokkit's worktrees.`;
			if (build.worktree !== await this.#expected(project, build.id)) throw new Error(outside);
			// A folder the user already deleted has nothing to check; git then only forgets its record.
			if (await access(build.worktree).then(() => true, () => false)) {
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

	async #preflight(project: string, planId: string, buildId?: string): Promise<StartPreflight> {
		const { store, git, env } = this.#o;
		const state = store.snapshot(project);
		const plan = state.plans.find((p) => p.id === planId);
		if (!plan) throw new Error(`There's no plan ${JSON.stringify(planId)} in this project.`);
		if (plan.status !== "draft") throw new Error(`Plan ${plan.id} is ${plan.status}; only a draft can be built.`);
		if (plan.taskCount < 1) throw new Error(`Plan ${plan.id} has no tasks, so there's nothing to build.`);
		const cli = plan.buildRequest?.cli ?? state.threads.find((t) => t.id === plan.thread)?.cli;
		if (!cli) throw new Error(`Lokkit doesn't know which agent should build plan ${plan.id}. Ask the planner to request the Build.`);

		const repo = await git.repoState(project);
		if (!repo.ok) {
			throw new Error(repo.reason === "not-a-repo"
				? "This project isn't a git repository. A Build needs one: run `git init` and make a first commit."
				: "This project folder is inside a git repository, not at its top. Open the repository's top folder to build.");
		}
		if (repo.head === null) throw new Error("This repository has no commit yet. Make a first commit, then approve the Build.");
		if (repo.branch === null) throw new Error("The project isn't on a branch (detached HEAD). Check out the branch the Build should merge into.");
		if (!repo.identity) throw new Error("git has no user.name and user.email for this project, so Lokkit can't commit. Set them with `git config`.");
		// Throws the message that names the missing binary and how to point Lokkit at it.
		await pickBin(cli, env.PATH ?? "", env[`LOKKIT_${cli.toUpperCase()}_BIN`] || undefined);

		let build = buildId;
		if (build === undefined) {
			do build = `b-${randomBytes(6).toString("hex")}`; while (state.builds.some((b) => b.id === build));
		} else if (typeof build !== "string" || !BUILD_ID.test(build) || state.builds.some((b) => b.id === build)) {
			throw new Error("That Build id can't be used. Approve the plan again.");
		}
		return {
			plan: { id: plan.id, title: plan.title, taskCount: plan.taskCount }, cli, build, baseBranch: repo.branch, baseSha: repo.head,
			worktree: await this.#expected(project, build), ...(state.setupCommand !== undefined ? { setupCommand: state.setupCommand } : {}), uncommitted: repo.changes,
		};
	}

	/** The one folder a Build of this project may use: under the real worktrees root, by project key and Build id. */
	async #expected(project: string, buildId: string): Promise<string> {
		const root = await realpath(this.#o.root).catch(() => this.#o.root);
		return join(root, projectKey(project), buildId);
	}
}

/**
 * Runs the project's setup command in a new worktree: `/bin/sh -c <command>`, stdin closed, in its
 * own process group, ended with that group after `timeoutMs`. It never throws: a command that
 * fails, can't start or runs too long gives a result the Build records, and the Build goes on.
 */
export function runSetup(command: string, project: string, worktree: string, env: Readonly<Record<string, string | undefined>>, timeoutMs: number): Promise<SetupResult> {
	return new Promise((resolve) => {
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
		const finish = (timedOut: boolean, note = "") => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			// After the shell has ended its group was already ended, and its id may belong to another by now.
			if (!exited) endGroup();
			child.stdout?.destroy();
			child.stderr?.destroy();
			resolve({ exit, timedOut, tail: (tail.toString("utf8") + note).slice(-SETUP_TAIL_BYTES) });
		};
		const timer = setTimeout(() => finish(!exited), timeoutMs);
		const keep = (chunk: Buffer) => void (tail = Buffer.concat([tail, chunk]).subarray(-SETUP_TAIL_BYTES));
		child.stdout?.on("data", keep);
		child.stderr?.on("data", keep);
		child.on("error", (error) => finish(false, `Lokkit couldn't run the setup command: ${error.message}`));
		// When the shell ends, anything it left running in its group ends too, which closes the output.
		child.on("exit", (code) => {
			exit = code;
			exited = true;
			endGroup();
		});
		child.on("close", () => finish(false));
	});
}

function refusal(error: unknown): { ok: false; error: string } {
	return { ok: false, error: error instanceof Error ? error.message : String(error) };
}

// What the Git pane shows of each project's folder, and the checks of its remote (ADR-0051). The branch can change
// outside Lokkit, so an answer is never trusted for long: a page asks again and again, and so does the server when a
// claim or its own hold of the folder ends. One read at a time for each project, and nothing is sent when nothing
// changed. All of it is in memory. Runs no git itself: git.ts does.
import { GitError, type Git, type RepoSummary, type Said } from "./git.ts";
import type { Switching, Working } from "./gitActions.ts";

/** A check nobody asked for waits this long after the last one ended. */
export const CHECK_FLOOR_MS = 60_000;

/** The project folder for its page. No address and no remote's name but the word for it. */
export interface GitState extends Omit<RepoSummary, "remote"> {
	/** What the page calls the remote: "GitHub", or its name. */
	remote?: string;
	/** With a remote: when a check last worked, whether the last one failed or was canceled, and whether one runs now. */
	check?: { at?: string; failed?: true; running?: true };
	/** The switch that waits for the folder or is at it (ADR-0053), or the commit, pull or push (ADR-0054). api.ts adds them. */
	switching?: Switching;
	working?: Working;
}

/** How a check of the remote ended. `said`: git's words, cleaned for the page, for the user's own pull or push only. */
export type Checked = { ok: true } | { ok: false; said?: Said; canceled?: true };

export interface ReposOptions {
	git: Pick<Git, "summary" | "fetch">;
	/** Lokkit itself is changing the folder now. When it lets go, it asks for a read. */
	held(project: string): boolean;
	/** The project's answer isn't the one the page has. */
	changed(project: string): void;
	orders: { recheck(project: string): void };
	offers: { reconcile(project: string): Promise<void> };
	now?: () => number;
}

interface Repo {
	/** The last read that worked. `summary` is undefined where there is no pane. */
	last?: { summary: RepoSummary | undefined };
	unread: boolean;
	reading?: Promise<void>;
	/** Lokkit has changed the folder since that read began, so what it finds isn't used. */
	stale?: boolean;
	/** One more read, for everyone who asked while one ran. */
	next?: Promise<void>;
	/** How the last check ended, and of which remote. `at` is when one last worked. */
	check?: { remote: string; at?: number; failed: boolean; ended: number };
	checking?: { done: Promise<Checked>; cancel: AbortController };
	/** The answer the page has. */
	sent?: string;
}

/** What Lokkit's orders and offers go by. */
const place = (summary: RepoSummary | undefined) => JSON.stringify(summary && [summary.branch, summary.head, summary.files]);

export class Repos {
	readonly #o: ReposOptions;
	readonly #now: () => number;
	readonly #repos = new Map<string, Repo>();
	#closed = false;

	constructor(options: ReposOptions) {
		this.#o = options;
		this.#now = options.now ?? Date.now;
	}

	/** Whether a page has asked about this project. */
	knows(project: string): boolean {
		return this.#repos.has(project);
	}

	/** What the page draws: undefined before the first read and where there is no pane. */
	view(project: string): GitState | { unread: true } | undefined {
		const repo = this.#repos.get(project);
		if (repo?.unread) return { unread: true };
		const summary = repo?.last?.summary;
		if (!repo || !summary) return undefined;
		const { remote, ...rest } = summary;
		if (!remote) return rest;
		const { at, failed } = repo.check?.remote === remote.name ? repo.check : {};
		return { ...rest, remote: remote.word, check: { ...(at === undefined ? {} : { at: new Date(at).toISOString() }), ...(failed ? { failed: true as const } : {}), ...(repo.checking ? { running: true as const } : {}) } };
	}

	/** Reads the folder, or once more after the read that runs now. Resolves when that read is done. */
	read(project: string): Promise<void> {
		const repo = this.#repo(project);
		// The server asks as Lokkit's hold begins, too.
		if (repo.reading && this.#o.held(project)) repo.stale = true;
		if (!repo.reading) return repo.reading = this.#read(project, repo).finally(() => { repo.reading = undefined; });
		return repo.next ??= repo.reading.then(() => {
			repo.next = undefined;
			return this.read(project);
		});
	}

	/**
	 * Checks the project's remote. Two at once are one. One that nobody asked for is skipped after a failure, which can be
	 * a sign-in the user would be asked for again, and within a minute of the last one: then, and without a remote, the
	 * answer is undefined. `fresh`: one that began before now doesn't do.
	 */
	async check(project: string, asked: boolean, fresh = false): Promise<Checked | undefined> {
		const repo = this.#repo(project);
		// The read that runs is enough to know the remote.
		if (!repo.last) await (repo.reading ?? this.read(project));
		while (repo.checking) {
			const { done } = repo.checking;
			if (!fresh) return done;
			await done;
			fresh = false;
		}
		const remote = repo.last?.summary?.remote?.name;
		if (this.#closed || remote === undefined) return undefined;
		const before = repo.check?.remote === remote ? repo.check : undefined;
		if (!asked && before && (before.failed || this.#now() - before.ended < CHECK_FLOOR_MS)) return undefined;
		const cancel = new AbortController();
		const done = this.#o.git.fetch(project, remote, cancel.signal).then((): Checked => ({ ok: true }), (error): Checked => ({
			ok: false, ...(cancel.signal.aborted ? { canceled: true as const } : error instanceof GitError && error.said ? { said: error.said } : {}),
		})).then(async (result) => {
			const ended = this.#now(), at = result.ok ? ended : before?.at;
			repo.check = { remote, failed: !result.ok, ended, ...(at === undefined ? {} : { at }) };
			repo.checking = undefined;
			this.#send(project, repo);
			await this.read(project);
			return result;
		});
		repo.checking = { done, cancel };
		this.#send(project, repo);
		return done;
	}

	/** Ends the check that runs: it then reads as failed. */
	cancel(project: string): void {
		this.#repos.get(project)?.checking?.cancel.abort();
	}

	/** Lokkit quits: every check ends with all it started, and nothing is read or sent any more. */
	async close(): Promise<void> {
		this.#closed = true;
		const checks = [...this.#repos.values()].flatMap((repo) => repo.checking ?? []);
		for (const { cancel } of checks) cancel.abort();
		await Promise.all(checks.map(({ done }) => done));
	}

	#repo(project: string): Repo {
		let repo = this.#repos.get(project);
		if (!repo) this.#repos.set(project, repo = { unread: false });
		return repo;
	}

	async #read(project: string, repo: Repo): Promise<void> {
		if (this.#closed || this.#o.held(project)) return;
		repo.stale = false;
		let last: Repo["last"];
		try {
			last = { summary: await this.#o.git.summary(project) };
		} catch {
			// Not even the reason: git's words can hold what no page or log may.
		}
		// Read while Lokkit was changing the folder, so it may be of neither side.
		if (this.#closed || repo.stale || this.#o.held(project)) return;
		repo.unread = last === undefined;
		const before = repo.last;
		if (last) repo.last = last;
		this.#send(project, repo);
		if (!last || !before || place(before.summary) === place(last.summary)) return;
		this.#o.orders.recheck(project);
		void this.#o.offers.reconcile(project);
	}

	#send(project: string, repo: Repo): void {
		const now = JSON.stringify(this.view(project));
		if (this.#closed || now === repo.sent) return;
		repo.sent = now;
		this.#o.changed(project);
	}
}

// Browser sign-ins to web servers (settings README §9, rule 6): each agent's own CLI does it and keeps the result.
// This holds one per server while it runs, and only the user's click starts, cancels or undoes one: no tool reaches it.
// The page's address stays in this process until main opens it. It is in no answer, log or event, and no failure is
// logged, since a CLI's words can hold it.
import { CLI_NAMES, refusedApp, signInAddress, signInReason, type Cli, type SignInInput, type SignInResult, type SignInState } from "./policy.ts";

/** One agent's process for one server. Every call may throw with the CLI's own words. */
export interface AgentSignIn {
	state(): Promise<"none" | "needed" | "signedIn">;
	/** `address` is the page to open, unless the CLI opens it or needs none. `done` settles when the CLI has the sign-in, or hasn't. */
	start(): Promise<{ address?: string; done: Promise<void> }>;
	out(): Promise<void>;
	/** Ends the process and all it started. */
	end(): Promise<void>;
}

/** This agent has no call for it. */
export class CantSignIn extends Error {}

export interface SignInsOptions {
	/** What this agent's process runs with, or null for a server that takes no browser sign-in. Throws with Lokkit's own words. */
	input(name: string, cli: Cli): Promise<SignInInput | null>;
	/** Whether this agent's CLI is on this Mac. */
	installed(cli: Cli): Promise<boolean>;
	/** On in a project or in all of them. No agent reaches one that is off (rule 2). */
	on(name: string): boolean;
	agents: Readonly<Record<Cli, (input: SignInInput) => AgentSignIn>>;
	/** Opens a sign-in page in the user's browser: false if it couldn't. */
	open(address: string): Promise<boolean>;
	/** A sign-in ("signedIn") or a sign-out ("needed") finished: sessions and pages catch up. */
	changed(name: string, cli: Cli, state: "needed" | "signedIn"): void;
	limits?: Partial<typeof SIGN_IN_LIMITS>;
}

export const SIGN_IN_LIMITS = { waitMs: 5 * 60_000, checkMs: 30_000 };

const STOPPED: SignInResult = { ok: false, error: "Lokkit is quitting." };
const CLIS = ["claude", "codex"] as const satisfies readonly Cli[];
const keyOf = (name: string, cli: Cli) => `${cli} ${name}`;

interface Running {
	owner: number;
	cli: Cli;
	stop: AbortController;
	address?: string;
	result: Promise<SignInResult>;
}

export class SignIns {
	readonly #o: SignInsOptions;
	readonly #limits: typeof SIGN_IN_LIMITS;
	/** By server: one at a time, whichever agent. */
	readonly #running = new Map<string, Running>();
	/** What an agent last said, until something changes it. A check that failed is never kept. */
	readonly #known = new Map<string, "none" | "needed" | "signedIn">();
	/** How often a sign-in or sign-out finished here: a session launched before the last one is out of date (Sessions.#serversOn). */
	readonly #times = new Map<string, number>();
	/** Each agent's checks and sign-outs, one process after another. */
	readonly #line = new Map<Cli, Promise<unknown>>();
	readonly #checks = new Map<string, Promise<SignInResult>>();
	readonly #quit = new AbortController();

	constructor(options: SignInsOptions) {
		this.#o = options;
		this.#limits = { ...SIGN_IN_LIMITS, ...options.limits };
	}

	times(name: string, cli: Cli): number {
		return this.#times.get(keyOf(name, cli)) ?? 0;
	}

	/** A session's word on a server it has just reached, or couldn't without a sign-in. One it reached may need none at all. */
	heard(name: string, cli: Cli, needed: boolean): void {
		const key = keyOf(name, cli);
		if (needed) this.#known.set(key, "needed");
		else if (this.#known.get(key) === "needed") this.#known.delete(key);
	}

	/** Whether this agent is known to need a sign-in to it. Starts nothing. */
	needed(name: string, cli: Cli): boolean {
		return this.#known.get(keyOf(name, cli)) === "needed";
	}

	/** The server was edited, removed or turned off: what was known of it may not hold, nor what a check still running finds. */
	forget(name: string): void {
		for (const cli of CLIS) {
			this.#known.delete(keyOf(name, cli));
			this.#checks.delete(keyOf(name, cli));
		}
	}

	/** Whether this agent needs a sign-in to this server: what is known, or a short process that asks. */
	status(name: string, cli: Cli): Promise<SignInResult> {
		const key = keyOf(name, cli);
		if (this.#running.get(name)?.cli === cli) return Promise.resolve({ ok: true, state: "waiting" });
		const known = this.#known.get(key);
		if (known) return Promise.resolve({ ok: true, state: known });
		const running = this.#checks.get(key);
		if (running) return running;
		const mine = () => this.#checks.get(key) === check;
		const check: Promise<SignInResult> = this.#short(name, cli, async (agent) => {
			const state = await agent.state();
			if (mine()) this.#known.set(key, state);
			return { ok: true, state };
		}).finally(() => mine() && this.#checks.delete(key));
		this.#checks.set(key, check);
		return check;
	}

	/** Starts a sign-in and answers once it has ended, one way or another, and its process with it. */
	start(owner: number, name: string, cli: Cli): Promise<SignInResult> {
		if (this.#quit.signal.aborted) return Promise.resolve(STOPPED);
		const running = this.#running.get(name);
		if (running) return Promise.resolve({ ok: false, error: `A sign-in to ${name} is already waiting. Finish it or cancel it first.` });
		const entry: Running = { owner, cli, stop: new AbortController(), result: undefined! };
		this.#running.set(name, entry);
		return entry.result = this.#signIn(name, entry).finally(() => this.#running.delete(name));
	}

	/** Opens the page of the sign-in that waits once more. */
	async openAgain(owner: number, name: string, cli: Cli): Promise<SignInResult> {
		const running = this.#own(owner, name, cli);
		if (running?.address === undefined || !await this.#o.open(running.address)) return { ok: false, error: "Lokkit couldn't open the page. Cancel, then sign in again." };
		return { ok: true, state: "waiting" };
	}

	/** Ends the sign-in that waits, and answers once its process is gone. */
	async cancel(owner: number, name: string, cli: Cli): Promise<SignInResult> {
		const running = this.#own(owner, name, cli);
		if (!running) return this.status(name, cli);
		running.stop.abort();
		return running.result;
	}

	/** A window closed or reloaded: nobody waits for its sign-ins now. */
	async closeOwner(owner: number): Promise<void> {
		const mine = [...this.#running.values()].filter((r) => r.owner === owner);
		for (const { stop } of mine) stop.abort();
		await Promise.all(mine.map((r) => r.result));
	}

	/** Signs this agent out of a server added in Lokkit. One from the user's own settings is theirs to sign out of. */
	async out(name: string, cli: Cli): Promise<SignInResult> {
		if (this.#running.has(name)) return { ok: false, error: `A sign-in to ${name} is waiting. Finish it or cancel it first.` };
		return this.#short(name, cli, async (agent, input) => {
			if (input.url === undefined) return { ok: false, error: `${name} is in ${CLI_NAMES[cli]}'s own settings, so sign out of it there.` };
			await agent.out();
			this.#finished(name, cli, "needed");
			return { ok: true, state: "needed" };
		}, `Lokkit couldn't sign ${CLI_NAMES[cli]} out of ${name}.`, true);
	}

	/**
	 * The user is removing a server added in Lokkit: a sign-in to it that waits ends, and every agent on this Mac signs
	 * out of it. Answers the agents that couldn't, and may still be signed in.
	 */
	async leave(name: string): Promise<Cli[]> {
		const running = this.#running.get(name);
		running?.stop.abort();
		await running?.result;
		const left = await Promise.all(CLIS.map(async (cli) => {
			if (!await this.#o.installed(cli)) return [];
			const result = await this.out(name, cli);
			return result.ok && result.state !== "cant" ? [] : [cli];
		}));
		return left.flat();
	}

	/** Quit: every process ends, and no new one starts. */
	async closeAll(): Promise<void> {
		this.#quit.abort();
		for (const { stop } of this.#running.values()) stop.abort();
		await Promise.all([...[...this.#running.values()].map((r) => r.result), ...this.#line.values()]);
	}

	#own(owner: number, name: string, cli: Cli): Running | undefined {
		const running = this.#running.get(name);
		return running?.owner === owner && running.cli === cli ? running : undefined;
	}

	#finished(name: string, cli: Cli, state: "needed" | "signedIn"): void {
		this.#known.set(keyOf(name, cli), state);
		this.#times.set(keyOf(name, cli), this.times(name, cli) + 1);
		this.#o.changed(name, cli, state);
	}

	async #signIn(name: string, entry: Running): Promise<SignInResult> {
		const { cli, stop } = entry;
		let agent: AgentSignIn | undefined;
		let late = false;
		const cut = Promise.withResolvers<never>();
		cut.promise.catch(() => {});
		const end = () => cut.reject(new Error("stopped"));
		stop.signal.addEventListener("abort", end, { once: true });
		const timer = setTimeout(() => {
			late = true;
			end();
		}, this.#limits.waitMs);
		const ended = (state: SignInState, reason?: string): SignInResult => ({ ok: true, state, ...(reason ? { reason } : {}) });
		try {
			if (!this.#o.on(name)) return { ok: false, error: `Turn ${name} on first.` };
			let input: SignInInput | null;
			try {
				input = await Promise.race([this.#o.input(name, cli), cut.promise]);
			} catch (error) {
				if (stop.signal.aborted || late) throw error;
				return { ok: false, error: signInReason(words(error)) };
			}
			if (!input) return ended("none");
			agent = this.#o.agents[cli](input);
			const { address, done } = await Promise.race([agent.start(), cut.promise]);
			done.catch(() => {});
			if (address !== undefined) {
				const checked = signInAddress(address);
				if (checked === undefined) return ended("unfinished", "The server's sign-in page isn't at an https address, so Lokkit didn't open it.");
				entry.address = checked;
				if (!await Promise.race([this.#o.open(checked), cut.promise])) return ended("unfinished", "Your Mac couldn't open the sign-in page.");
			}
			await Promise.race([done, cut.promise]);
			this.#finished(name, cli, "signedIn");
			return ended("signedIn");
		} catch (error) {
			if (stop.signal.aborted) return ended("needed");
			if (late) return ended("unfinished", "It took longer than 5 minutes.");
			if (error instanceof CantSignIn) return ended("cant");
			const text = words(error);
			return refusedApp(text) ? ended("refused") : ended("unfinished", signInReason(text));
		} finally {
			clearTimeout(timer);
			stop.signal.removeEventListener("abort", end);
			await agent?.end();
		}
	}

	/** Runs one short process of this agent's after its last: its answer, or `failed`. It never rejects. `off`: also for a server that is off. */
	#short(name: string, cli: Cli, work: (agent: AgentSignIn, input: SignInInput) => Promise<SignInResult>, failed = `Lokkit couldn't check ${name} in ${CLI_NAMES[cli]}.`, off = false): Promise<SignInResult> {
		const run = async (): Promise<SignInResult> => {
			const { signal } = this.#quit;
			if (signal.aborted) return STOPPED;
			let agent: AgentSignIn | undefined;
			const cut = Promise.withResolvers<never>();
			cut.promise.catch(() => {});
			const end = () => cut.reject(new Error("stopped"));
			signal.addEventListener("abort", end, { once: true });
			const timer = setTimeout(end, this.#limits.checkMs);
			try {
				if (!off && !this.#o.on(name)) return { ok: false, error: `Turn ${name} on first.` };
				const input = await Promise.race([this.#o.input(name, cli), cut.promise]);
				if (!input) return { ok: true, state: "none" };
				agent = this.#o.agents[cli](input);
				return await Promise.race([work(agent, input), cut.promise]);
			} catch (error) {
				return error instanceof CantSignIn ? { ok: true, state: "cant" } : { ok: false, error: failed };
			} finally {
				clearTimeout(timer);
				signal.removeEventListener("abort", end);
				await agent?.end();
			}
		};
		const result = (this.#line.get(cli) ?? Promise.resolve()).then(run);
		this.#line.set(cli, result);
		return result;
	}
}

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// Agent sessions: one PTY per session, owned by one window. No electron here, so tests drive it with
// fake CLIs. Every launch goes through buildLaunch (invariants 2 and 6), every child process call is
// async (the main process never blocks), and anything Lokkit can't check fails closed.
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { lstat, open, readdir, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import pty from "node-pty";
import type { IPty } from "node-pty";
import { newToken } from "./channel.ts";
import {
	BUILD_ID, buildLaunch, canSwitchToPlan, checkEscapes, checkProject, checkWorktree, childEnv, claudeAllowed, codexAllowed, codexHome, EXPECTED_VERSIONS, FIRST_MESSAGES, launchPrompt, MODES, parseCodexServers,
	isInside, LOGIN_PATH_SCRIPT, LOGIN_PATH_TIMEOUT_MS, parseCodexEntries, parseLoginPath, parseVersion, pickBin, readClaudeServers, UUID,
	type ClaudeServer, type Cli, type CodexServer, type Form, type Kick, type Mode, type PlannerKick, type Prompts, type SessionInfo, type SessionResult, type Skills, type StartMode, type SystemPaths,
} from "./policy.ts";
import { projectKey } from "./store.ts";

const run = promisify(execFile);

/** A session as a saved thread: what `main.ts` keeps in the store, and what `resume` takes back. */
export interface ThreadInfo {
	/** The Lokkit session id, kept across resumes. */
	id: string;
	cli: Cli;
	mode: Mode;
	/** A Build thread's Build. */
	build?: string;
	createdAt: string;
	lastActiveAt: string;
	claudeSessionId?: string;
	codexThreadId?: string;
}

/**
 * A Build to run a session for. `main.ts` fills it from the store's own records, after the user's
 * approval: nothing here comes from a window or an agent (invariant 1).
 */
export interface BuildTarget {
	/** The Build's id. */
	id: string;
	/** The Build's thread, which is its session's id. */
	thread: string;
	cli: Cli;
	/** The Build's worktree, as recorded when it was made. */
	worktree: string;
	/** The project's other Builds' worktrees, which a Claude Build is denied like the main checkout. */
	otherWorktrees: readonly string[];
	/** When the Build's thread was made. */
	createdAt: string;
	/** The thread's saved conversation, if it has one: resumeBuild continues it. */
	claudeSessionId?: string;
	codexThreadId?: string;
}

export interface SessionEvents {
	data(owner: number, id: string, data: string): void;
	exit(owner: number, id: string, exitCode: number, signal: number | undefined): void;
	/** Save this thread: at its first message, after Switch to Plan, when Codex names its thread, and at exit. */
	thread(owner: number, project: string, thread: ThreadInfo): void;
	/** A Build session's process started (start, resume or a restart), and live() is already true for it (row 64). */
	buildStarted?(owner: number, project: string, build: string): void;
	/** A Build session's process ended and isn't being relaunched, so the Build is paused. Sent for a closed session too. */
	buildEnded?(owner: number, project: string, build: string): void;
	/**
	 * A Build session's process exited on its own while its session was still current: not by close,
	 * Stop, a switch, a window closing or quit. Sent after buildEnded; main decides whether to notify.
	 */
	buildStopped?(owner: number, project: string, build: string): void;
	/** The user sent a line to a Build session: an answer, if the Build was waiting for one. */
	buildInput?(owner: number, project: string, build: string): void;
	/** Removing a thread's scratch worktree failed. It isn't tried again until the project is next opened. */
	scratchFailed?(owner: number, project: string, thread: string, error: string): void;
}

/** Scratch worktrees (ADR-0017): the final path a Discuss or Plan launch carries, and removal when its session ends. */
export interface ScratchLifetime {
	paths(project: string, thread: string): { path: string };
	remove(project: string, thread: string): Promise<void>;
}

/** How long quitting waits for scratch worktrees to be removed. */
export const QUIT_SCRATCH_WAIT_MS = 5000;

/** The most input held while a session restarts (row 47): 64 KiB. Past it, keys are refused. */
export const MAX_HELD_INPUT = 64 * 1024;
const HELD_DROPPED = "The keys you typed while it restarted were dropped.";

export interface SessionOptions {
	/** Mode prompts, passed inline at every launch (launchPrompt picks one). */
	prompts: Readonly<Prompts>;
	/** The main process environment: PATH, LOKKIT_*_BIN, and the base of each child's environment. */
	env: Readonly<Record<string, string | undefined>>;
	events: SessionEvents;
	/** How long a session gets to exit after SIGHUP before SIGKILL. */
	killGraceMs?: number;
	/** Claude's managed settings and Codex's system folder; tests replace them. */
	system?: SystemPaths;
	/** Lokkit's MCP relay: the command and arguments that start it, and the app's socket. */
	mcp: { command: string; args: readonly string[]; socket: string };
	/** Lokkit's plugin folder, passed to every Claude launch as --plugin-dir (ADR-0007). */
	pluginDir: string;
	/** Lokkit's skills, read once at app start (readSkills), or its error, which refuses every launch. */
	skills: Skills;
	/** Where Lokkit keeps Build worktrees (worktreesRoot). Without it no Build session starts. `temps` is for tests only. */
	worktrees?: { root: string; temps?: readonly string[] };
	/** Scratch worktrees for Discuss and Plan. Without it their launches carry no scratch path. */
	scratch?: ScratchLifetime;
	/** The project's MCP allowlist (row 43), read from the store at each launch. Without it, none. */
	mcpAllowlist?: (project: string) => readonly string[];
	/** Why the login shell's PATH couldn't be read at start, for a CLI that isn't found (M6). */
	pathNote?: () => string | undefined;
}

/** What the channel needs to act for a session: its thread id and its checked project. */
export interface TokenSession {
	id: string;
	project: string;
	cli: Cli;
	mode: Mode;
	/** The folder the session runs in: the project, or a Build's worktree. */
	cwd: string;
	/** A Build session's Build. */
	build?: string;
}

interface Session {
	id: string;
	owner: number;
	cli: Cli;
	mode: Mode;
	project: string;
	bin: string;
	version: string | null;
	claudeSessionId: string | undefined;
	/** Codex's id for this session's thread, once known: from its tool calls, else its session files. */
	codexThreadId: string | undefined;
	createdAt: string;
	pty: IPty | undefined;
	exited: Promise<void>;
	switching: boolean;
	/**
	 * Input typed while the session restarts (Switch to Plan, Request changes, a planner hand-off),
	 * held until the new process's first output, then written to it once. Undefined when not holding.
	 */
	held: string[] | undefined;
	/**
	 * The session has a conversation to resume. Discuss and Plan: input with Enter has reached the CLI
	 * (checklist §4.7, P5). Build: the CLI has called one of Lokkit's tools, so it took the first
	 * message its launch carried.
	 */
	messaged: boolean;
	/** A Build session's Build. The session runs in its worktree, never in the project. */
	build: { id: string; worktree: string; others: readonly string[] } | undefined;
}

export class Sessions {
	readonly #options: SessionOptions;
	readonly #sessions = new Map<string, Session>();
	// Sessions closed but not yet exited, by id: a resume of the thread waits for its old process (review).
	readonly #closing = new Map<string, Promise<void>>();
	// One token per running CLI process, given to its relay; dropped when the process exits.
	readonly #tokens = new Map<string, Session>();
	readonly #closedOwners = new Set<number>();
	// Every Codex launch time per project: a session file belongs to the last launch before it began.
	readonly #codexLaunches = new Map<string, number[]>();
	// Bumped when a window closes or reloads, so a start begun before that never spawns (review F4).
	readonly #generations = new Map<number, number>();
	// Scratch removals under way, by thread: a resume of the thread waits for its old scratch to go.
	readonly #removals = new Map<string, Promise<void>>();
	#quitting = false;

	constructor(options: SessionOptions) {
		this.#options = options;
	}

	/** Starts a session for a user action. `project` must be the owner window's checked project. */
	async start(owner: number, project: string, { cli, mode, cols, rows }: { cli: Cli; mode: StartMode; cols: number; rows: number }): Promise<SessionResult> {
		const generation = this.#generation(owner);
		try {
			// A Build starts through startBuild only, with a worktree and the user's approval behind it (invariant 1).
			if (!MODES.includes(mode)) throw new Error(ONLY_DISCUSS_AND_PLAN);
			const { env } = this.#options;
			const bin = await pickBin(cli, env.PATH ?? "", env[`LOKKIT_${cli.toUpperCase()}_BIN`] || undefined, this.#options.pathNote?.());
			const version = await readVersion(bin, env);
			const session: Session = {
				id: randomUUID(),
				owner, cli, mode, project, bin, version,
				claudeSessionId: cli === "claude" ? randomUUID() : undefined,
				codexThreadId: undefined,
				createdAt: new Date().toISOString(),
				pty: undefined,
				exited: Promise.resolve(),
				switching: false,
			held: undefined,
				messaged: false,
				build: undefined,
			};
			await this.#spawn(session, mode, "start", cols, rows, generation);
			this.#sessions.set(session.id, session);
			return { ok: true, session: info(session) };
		} catch (error) {
			return { ok: false, error: message(error) };
		}
	}

	/**
	 * Continues a saved thread in its saved mode, keeping its id. `project` must be the owner window's
	 * checked project, and `thread` one saved for it. A thread that's already running is refused.
	 */
	async resume(owner: number, project: string, thread: ThreadInfo, cols: number, rows: number): Promise<SessionResult> {
		const { id, cli, mode } = thread;
		if (typeof id !== "string" || !UUID.test(id) || (cli !== "claude" && cli !== "codex")) return { ok: false, error: "Lokkit can't resume that thread." };
		// A Build's thread opens through resumeBuild only, in its worktree.
		if (!MODES.includes(mode as StartMode)) return { ok: false, error: ONLY_DISCUSS_AND_PLAN };
		// Just closed: two processes never share a conversation, so its old process exits first, and
		// its scratch worktree is gone before the new process could ask for one at the same path.
		await this.#closing.get(id);
		await this.#removals.get(id);
		// No await from here until the session is held, so two resumes can't both pass this check.
		if (this.#sessions.has(id)) return { ok: false, error: "That thread is already open." };
		const saved = cli === "claude" ? thread.claudeSessionId : thread.codexThreadId;
		if (typeof saved !== "string" || !UUID.test(saved)) {
			return { ok: false, error: cli === "claude" ? "Lokkit didn't save this thread's Claude Code conversation, so it can't resume." : "Lokkit didn't learn this thread's Codex id, so it can't resume." };
		}
		const generation = this.#generation(owner);
		const session: Session = {
			id, owner, cli, mode, project, bin: "", version: null,
			claudeSessionId: cli === "claude" ? saved : undefined,
			codexThreadId: cli === "codex" ? saved : undefined,
			createdAt: thread.createdAt,
			pty: undefined,
			exited: Promise.resolve(),
			switching: false,
			held: undefined,
			// A saved thread has a conversation, so it's saved again at exit.
			messaged: true,
			build: undefined,
		};
		// Held from now on, so a second resume of this thread is refused while this one starts.
		this.#sessions.set(id, session);
		try {
			const { env } = this.#options;
			session.bin = await pickBin(cli, env.PATH ?? "", env[`LOKKIT_${cli.toUpperCase()}_BIN`] || undefined, this.#options.pathNote?.());
			session.version = await readVersion(session.bin, env);
			await this.#spawn(session, mode, "resume", cols, rows, generation);
			return { ok: true, session: info(session) };
		} catch (error) {
			if (this.#sessions.get(id) === session && !session.pty) this.#sessions.delete(id);
			return { ok: false, error: message(error) };
		}
	}

	/**
	 * Starts an approved Build's session in its worktree, in a new conversation. `project` must be the
	 * owner window's checked project and `build` one of its Builds, from the store. The kick picks the
	 * first message, which the launch carries, so the Build starts without typing.
	 */
	startBuild(owner: number, project: string, build: BuildTarget, kick: Kick, cols: number, rows: number): Promise<SessionResult> {
		return this.#openBuild(owner, project, { ...build, claudeSessionId: undefined, codexThreadId: undefined }, kick, cols, rows);
	}

	/**
	 * Opens a paused Build's session again, in the same worktree. It continues the thread's saved
	 * conversation, or starts a new one when there is none to continue: a Codex thread whose id Lokkit
	 * never learned, or a launch that ended before the agent took its first message. The agent reads
	 * where the Build stands from get_build either way.
	 */
	resumeBuild(owner: number, project: string, build: BuildTarget, kick: Kick, cols: number, rows: number): Promise<SessionResult> {
		return this.#openBuild(owner, project, build, kick, cols, rows);
	}

	async #openBuild(owner: number, project: string, build: BuildTarget, kick: Kick, cols: number, rows: number): Promise<SessionResult> {
		const { id: buildId, thread: id, cli } = build;
		if (typeof buildId !== "string" || !BUILD_ID.test(buildId) || typeof id !== "string" || !UUID.test(id) || (cli !== "claude" && cli !== "codex")
			|| typeof build.worktree !== "string" || !Array.isArray(build.otherWorktrees) || !Object.hasOwn(FIRST_MESSAGES, kick)) {
			return { ok: false, error: "Lokkit can't open that Build." };
		}
		// Just closed: its old process exits first, so the worktree never has two writers (invariant 5).
		await this.#closing.get(id);
		// No await from here until the session is held, so two opens can't both pass this check.
		if (this.#sessions.has(id) || [...this.#sessions.values()].some((s) => s.build?.id === buildId && s.project === project)) {
			return { ok: false, error: "That Build's session is already open." };
		}
		const saved = cli === "claude" ? build.claudeSessionId : build.codexThreadId;
		const resume = typeof saved === "string" && UUID.test(saved);
		const generation = this.#generation(owner);
		const session: Session = {
			id, owner, cli, mode: "build", project, bin: "", version: null,
			claudeSessionId: cli === "claude" ? (resume ? saved : randomUUID()) : undefined,
			codexThreadId: cli === "codex" && resume ? saved : undefined,
			createdAt: build.createdAt,
			pty: undefined,
			exited: Promise.resolve(),
			switching: false,
			held: undefined,
			messaged: resume,
			build: { id: buildId, worktree: build.worktree, others: [...build.otherWorktrees] },
		};
		this.#sessions.set(id, session);
		try {
			const { env } = this.#options;
			session.bin = await pickBin(cli, env.PATH ?? "", env[`LOKKIT_${cli.toUpperCase()}_BIN`] || undefined, this.#options.pathNote?.());
			session.version = await readVersion(session.bin, env);
			await this.#spawn(session, "build", resume ? "resume" : "start", cols, rows, generation, kick);
			return { ok: true, session: info(session) };
		} catch (error) {
			if (this.#sessions.get(id) === session && !session.pty) this.#sessions.delete(id);
			return { ok: false, error: message(error) };
		}
	}

	/**
	 * The user asked for changes at review. A running session of the Build ends first, as in Switch to
	 * Plan, so two processes never share its conversation or its worktree; then the Build's session
	 * starts again with the fixed "changes" message. The note itself reaches the agent through get_build.
	 */
	async requestChanges(owner: number, project: string, build: BuildTarget, cols: number, rows: number): Promise<SessionResult> {
		const session = typeof build.thread === "string" ? this.#sessions.get(build.thread) : undefined;
		if (!session) return this.resumeBuild(owner, project, build, "changes", cols, rows);
		return this.#holding(session, () => this.#restartBuild(owner, project, session, build, cols, rows));
	}

	async #restartBuild(owner: number, project: string, session: Session, build: BuildTarget, cols: number, rows: number): Promise<SessionResult> {
		// Refused before the running process is touched, so it carries on.
		const refuse = (error: string): SessionResult => ({ ok: false, error, running: session.pty !== undefined });
		if (session.build?.id !== build.id || session.project !== project) return refuse("That session isn't this Build's.");
		if (session.owner !== owner) return refuse("That Build's session is open in another window. Close it there first.");
		if (session.switching) return refuse("This Build's session is already restarting.");
		const generation = this.#generation(owner);
		session.switching = true;
		session.held = [];
		try {
			try {
				await this.#preflight(session);
			} catch (error) {
				return refuse(message(error));
			}
			await this.#terminate(session);
			if (this.#sessions.get(session.id) !== session) return { ok: false, error: "The session was closed." };
			const resume = session.cli === "claude" ? session.messaged : session.codexThreadId !== undefined;
			// A conversation Claude never saved can't be continued: a new one, in the same worktree.
			if (session.cli === "claude" && !resume) session.claudeSessionId = randomUUID();
			await this.#spawn(session, "build", resume ? "resume" : "start", cols, rows, generation, "changes");
			if (session.messaged) this.#saveThread(session);
			return { ok: true, session: info(session) };
		} catch (error) {
			// Its process has ended and nothing replaced it: the Build is paused, and Resume can open it.
			if (this.#sessions.get(session.id) === session && !session.pty) {
				this.#sessions.delete(session.id);
				this.#buildEnded(session);
			}
			return { ok: false, error: message(error) };
		} finally {
			session.switching = false;
		}
	}

	/**
	 * Opens the planner thread a Build's plan change is for, with the fixed planChange message, which
	 * the launch carries, so the planner starts on it with no click (ADR-0018; ADR-0002's amendment).
	 * The proposal itself reaches the planner through get_plan. A thread open in this window ends
	 * first, as in Switch to Plan, so two processes never share its conversation; a closed one
	 * resumes; a thread with no conversation to continue starts a new one under the same thread id.
	 * Claude planners open in Plan; Codex planners in their saved mode, or Plan for a new conversation.
	 */
	async openPlanner(owner: number, project: string, thread: ThreadInfo, cols: number, rows: number): Promise<SessionResult> {
		const { id, cli } = thread;
		if (typeof id !== "string" || !UUID.test(id) || (cli !== "claude" && cli !== "codex")) return { ok: false, error: "Lokkit can't open that planner." };
		if (thread.build !== undefined || !MODES.includes(thread.mode as StartMode)) return { ok: false, error: "A Build's thread isn't a planner. Lokkit opens the thread that wrote the plan." };
		const live = this.#sessions.get(id);
		if (live) return this.#holding(live, () => this.#reopenPlanner(owner, project, live, cols, rows));
		// Just closed: its old process exits first, and its scratch worktree is gone.
		await this.#closing.get(id);
		await this.#removals.get(id);
		// No await from here until the session is held, so two opens can't both pass this check.
		if (this.#sessions.has(id)) return { ok: false, error: "That thread is already open." };
		const saved = cli === "claude" ? thread.claudeSessionId : thread.codexThreadId;
		const resume = typeof saved === "string" && UUID.test(saved);
		const mode: StartMode = cli === "codex" && resume ? thread.mode as StartMode : "plan";
		const generation = this.#generation(owner);
		const session: Session = {
			id, owner, cli, mode, project, bin: "", version: null,
			claudeSessionId: cli === "claude" ? (resume ? saved : randomUUID()) : undefined,
			codexThreadId: cli === "codex" && resume ? saved : undefined,
			createdAt: thread.createdAt,
			pty: undefined,
			exited: Promise.resolve(),
			switching: false,
			held: undefined,
			messaged: resume,
			build: undefined,
		};
		this.#sessions.set(id, session);
		try {
			const { env } = this.#options;
			session.bin = await pickBin(cli, env.PATH ?? "", env[`LOKKIT_${cli.toUpperCase()}_BIN`] || undefined, this.#options.pathNote?.());
			session.version = await readVersion(session.bin, env);
			await this.#spawn(session, mode, resume ? "resume" : "start", cols, rows, generation, "planChange");
			if (session.messaged) this.#saveThread(session);
			return { ok: true, session: info(session) };
		} catch (error) {
			if (this.#sessions.get(id) === session && !session.pty) this.#sessions.delete(id);
			return { ok: false, error: message(error) };
		}
	}

	async #reopenPlanner(owner: number, project: string, session: Session, cols: number, rows: number): Promise<SessionResult> {
		const refuse = (error: string): SessionResult => ({ ok: false, error, running: session.pty !== undefined });
		if (session.build || session.project !== project) return refuse("That thread isn't a planner in this project.");
		if (session.owner !== owner) return refuse("The planner is open in another window. Close it there first.");
		if (session.switching) return refuse("The planner's session is already restarting.");
		const generation = this.#generation(owner);
		session.switching = true;
		session.held = [];
		try {
			try {
				await this.#preflight(session);
			} catch (error) {
				return refuse(message(error));
			}
			await this.#terminate(session);
			if (this.#sessions.get(session.id) !== session) return { ok: false, error: "The session was closed." };
			const resume = session.cli === "claude" ? session.messaged : session.codexThreadId !== undefined;
			// A conversation Claude never saved can't be continued: a new one, under the same thread.
			if (session.cli === "claude" && !resume) session.claudeSessionId = randomUUID();
			const mode: StartMode = session.cli === "codex" && resume ? session.mode as StartMode : "plan";
			await this.#spawn(session, mode, resume ? "resume" : "start", cols, rows, generation, "planChange");
			session.mode = mode;
			if (session.messaged) this.#saveThread(session);
			return { ok: true, session: info(session) };
		} catch (error) {
			// Its process ended and nothing replaced it: the thread is closed, and its scratch goes.
			if (this.#sessions.get(session.id) === session && !session.pty) {
				this.#sessions.delete(session.id);
				this.#removeScratch(session);
			}
			return { ok: false, error: message(error) };
		} finally {
			session.switching = false;
		}
	}

	/**
	 * Ends a Build's session, in whichever window it is open, and waits for its processes to exit:
	 * before Lokkit merges or discards the Build. `thread` is the Build's thread id.
	 */
	async endBuild(thread: string): Promise<void> {
		const session = this.#sessions.get(thread);
		if (session?.build) await this.close(session.owner, thread);
		await this.#closing.get(thread);
	}

	/**
	 * Codex named the thread a session is in, through one of Lokkit's tools. The first name is kept:
	 * a sub-agent, or a thread opened from Codex's Command Center, can call a tool under its own id,
	 * and Resume must still continue the thread Lokkit launched (code review). A resumed thread keeps
	 * its saved id.
	 */
	codexThread(id: string, threadId: string): void {
		const session = this.#sessions.get(id);
		if (!session || session.cli !== "codex" || session.codexThreadId || typeof threadId !== "string" || !UUID.test(threadId)) return;
		const value = threadId.toLowerCase();
		session.codexThreadId = value;
		if (session.messaged) this.#saveThread(session);
	}

	/**
	 * The user-level MCP servers each CLI defines, for the per-project allowlist (row 43): Claude's
	 * top-level mcpServers, and Codex's list run from Lokkit's run folder, outside every project. Full
	 * definitions, for the main process only; the renderer gets mcpServerViews. No Codex on PATH means
	 * no Codex servers.
	 */
	async userMcpServers(): Promise<{ claude: Record<string, ClaudeServer>; codex: CodexServer[] }> {
		const { env, mcp } = this.#options;
		const claude = await readClaudeServers(env);
		let bin: string | undefined;
		try {
			bin = await pickBin("codex", env.PATH ?? "", env.LOKKIT_CODEX_BIN || undefined, this.#options.pathNote?.());
		} catch {
			// No Codex installed: none of its servers to list.
		}
		const codex = bin === undefined ? [] : (await listCodexServers(bin, dirname(mcp.socket), env)).entries;
		return { claude, codex };
	}

	/**
	 * Relaunches a Discuss session as Plan in the same conversation: the Discuss process exits first,
	 * so two processes never share one conversation. Claude only: Codex ignores a new prompt on resume (row B).
	 */
	async switchToPlan(owner: number, id: string, cols: number, rows: number): Promise<SessionResult> {
		return this.#holding(this.#own(owner, id), () => this.#switchToPlan(owner, id, cols, rows));
	}

	async #switchToPlan(owner: number, id: string, cols: number, rows: number): Promise<SessionResult> {
		const session = this.#own(owner, id);
		if (!session) return { ok: false, error: "That session isn't open in this window." };
		// Refused before the Discuss process is touched, so it carries on (SessionPanel spec: refused switch).
		const refuse = (error: string): SessionResult => ({ ok: false, error, running: session.pty !== undefined });
		if (session.mode !== "discuss") return refuse("Only a Discuss session can switch to Plan.");
		if (!canSwitchToPlan(session.cli, session.mode)) return refuse("Codex can't switch to Plan. Ask the agent to plan, or start a Codex · Plan session.");
		if (session.switching) return refuse("This session is already switching to Plan.");
		// Claude saves a conversation only once it has a message; resuming one without fails (§4.7, P5).
		// ponytail: any Enter counts, even one that answers a prompt rather than sends a message; the
		// resume then fails in the terminal as before. Upgrade: look for Claude's saved conversation.
		if (!session.messaged) {
			return refuse(session.pty
				? "Send your first message, then switch to Plan."
				: "This Discuss session ended before its first message, so Plan has no conversation to continue. Start a new session.");
		}
		const generation = this.#generation(owner);
		session.switching = true;
		session.held = [];
		try {
			try {
				await this.#preflight(session);
			} catch (error) {
				return refuse(message(error));
			}
			await this.#terminate(session);
			if (this.#sessions.get(id) !== session) return { ok: false, error: "The session was closed." };
			// The fixed Switch to Plan message (row 62), so the resumed agent knows its Discuss turns were right then.
			await this.#spawn(session, "plan", "resume", cols, rows, generation, "switched");
			session.mode = "plan";
			this.#saveThread(session);
			return { ok: true, session: info(session) };
		} catch (error) {
			return { ok: false, error: message(error) };
		} finally {
			session.switching = false;
		}
	}

	/**
	 * A restart's result. Keys typed meanwhile stay held for the new process when it started; when it
	 * didn't, they're dropped, and the refusal says so (row 47).
	 */
	async #holding(session: Session | undefined, restart: () => Promise<SessionResult>): Promise<SessionResult> {
		// A restart refused because another is under way leaves that one's held keys alone.
		const ours = session !== undefined && session.held === undefined;
		const result = await restart();
		if (result.ok || !session || !ours) return result;
		const dropped = (session.held?.length ?? 0) > 0;
		session.held = undefined;
		return dropped ? { ...result, error: `${result.error} ${HELD_DROPPED}` } : result;
	}

	write(owner: number, id: string, data: string): boolean {
		const session = this.#own(owner, id);
		if (!session) return false;
		// Restarting: held, in order, for the new process. Past the limit, refused.
		if (session.held) {
			if (typeof data !== "string" || session.held.reduce((n, d) => n + d.length, 0) + data.length > MAX_HELD_INPUT) return false;
			session.held.push(data);
			return true;
		}
		const child = session.pty;
		if (!child) return false;
		this.#deliver(session, child, data);
		return true;
	}

	/** Input reaches the process; an Enter may mark the conversation as begun, or answer a waiting Build. */
	#deliver(session: Session, child: IPty, data: string): void {
		child.write(data);
		if (!data.includes("\r")) return;
		if (session.build) {
			// Enter in a Build can answer a prompt before the agent has begun (Claude Code's trust question),
			// so it doesn't show a conversation. It may be the answer the Build was waiting for.
			try {
				this.#options.events.buildInput?.(session.owner, session.project, session.build.id);
			} catch {
				// Clearing the marker is main's job; a failure there never drops the user's input.
			}
		} else if (!session.messaged) {
			session.messaged = true;
			this.#saveThread(session);
		}
	}

	resize(owner: number, id: string, cols: number, rows: number): boolean {
		const child = this.#own(owner, id)?.pty;
		if (!child) return false;
		try {
			child.resize(cols, rows);
		} catch {
			return false; // exited between the check and the call
		}
		return true;
	}

	async close(owner: number, id: string): Promise<boolean> {
		const session = this.#own(owner, id);
		if (!session) return false;
		this.#sessions.delete(id);
		const done = this.#terminate(session);
		this.#closing.set(id, done);
		try {
			await done;
		} finally {
			if (this.#closing.get(id) === done) this.#closing.delete(id);
		}
		return true;
	}

	/** A window closed or reloaded: end its sessions. A closed window's starts in flight are refused. */
	async closeOwner(owner: number, { final }: { final: boolean }): Promise<void> {
		if (final) this.#closedOwners.add(owner);
		this.#generations.set(owner, this.#generation(owner) + 1);
		await Promise.all([...this.#sessions.values()].filter((s) => s.owner === owner).map((s) => this.close(owner, s.id)));
	}

	/** Quit: end every session and refuse new ones, then wait at most 5 s for scratch worktrees to go. */
	async closeAll(): Promise<void> {
		this.#quitting = true;
		await Promise.all([...this.#sessions.values()].map((s) => this.close(s.owner, s.id)));
		let timer: NodeJS.Timeout | undefined;
		await Promise.race([
			Promise.all(this.#removals.values()),
			new Promise<void>((resolve) => (timer = setTimeout(resolve, QUIT_SCRATCH_WAIT_MS))),
		]);
		clearTimeout(timer);
	}

	/** The threads of this project's open sessions: the scratch worktrees a sweep keeps. */
	threads(project: string): string[] {
		return [...this.#sessions.values()].filter((s) => s.project === project && !s.build).map((s) => s.id);
	}

	get size(): number {
		return this.#sessions.size;
	}

	/** Whether the session with this id has a running process. */
	live(id: string): boolean {
		return this.#sessions.get(id)?.pty !== undefined;
	}

	/**
	 * The session whose running process was given `token`, or undefined. The channel asks only when
	 * that process calls one of Lokkit's tools.
	 */
	byToken(token: string): TokenSession | undefined {
		const session = typeof token === "string" ? this.#tokens.get(token) : undefined;
		if (!session || this.#sessions.get(session.id) !== session) return undefined;
		// An agent calls a tool only after taking a message: the first message a Build's or a planner's
		// launch carried, or the user's. Its conversation now exists and Resume can continue it.
		// ponytail: a Build whose agent never called a tool starts a new conversation on Resume.
		if (!session.messaged) {
			session.messaged = true;
			this.#saveThread(session);
		}
		return {
			id: session.id, project: session.project, cli: session.cli, mode: session.mode, cwd: folder(session),
			...(session.build ? { build: session.build.id } : {}),
		};
	}

	#generation(owner: number): number {
		return this.#generations.get(owner) ?? 0;
	}

	#own(owner: number, id: string): Session | undefined {
		const session = this.#sessions.get(id);
		return session && session.owner === owner ? session : undefined;
	}

	// Checks that can refuse a launch. Every launch runs them, a resume included: the folder or the
	// user's settings may have changed since the last one.
	async #preflight(session: Session): Promise<void> {
		// The folder may have moved or become a link since it was opened.
		const checked = checkProject(session.project);
		if (!checked.ok) throw new Error(checked.message);
		if (checked.path !== session.project) throw new Error("The project folder moved or changed since it was opened. Open it again.");
		const { env, system, worktrees } = this.#options;
		if (!session.build) return checkEscapes(session.cli, session.project, env, system, "discuss", plutilJson);
		// A Build runs where its agent can write, so its folder and the settings in it are checked again
		// before every launch: either may have changed since the last one (invariants 2 and 3).
		if (!worktrees) throw new Error("Lokkit has no worktrees folder to check a Build against, so it won't start one.");
		const tree = checkWorktree(session.build.worktree, worktrees.root, worktrees.temps);
		if (!tree.ok) throw new Error(tree.message);
		if (tree.path !== session.build.worktree || basename(tree.path) !== session.build.id || basename(dirname(tree.path)) !== projectKey(session.project)) {
			throw new Error(`Lokkit can't run this Build in ${session.build.worktree}: that isn't the worktree Lokkit made for it.`);
		}
		await checkEscapes(session.cli, tree.path, env, system, "build", plutilJson);
	}

	async #spawn(session: Session, mode: Mode, form: Form, cols: number, rows: number, generation: number, kick?: Kick | PlannerKick): Promise<void> {
		const { env, prompts, events, mcp } = this.#options;
		// Build mode and a Build go together: only startBuild, resumeBuild and requestChanges make a
		// session with a Build, each for a Build the user approved (invariant 1). A Build launch
		// carries a Build kick; a Discuss or Plan launch carries none, or the planner's.
		if ((mode === "build") !== (session.build !== undefined) || (mode === "build" ? !Object.hasOwn(FIRST_MESSAGES, kick ?? "") : !plannerKickAllowed(session.cli, mode, kick))) {
			throw new Error(ONLY_DISCUSS_AND_PLAN);
		}
		await this.#preflight(session);
		const cwd = folder(session);
		// Row 43: the allowlisted servers each CLI defines at user level. Nothing more runs while the list is empty.
		const allowlist = this.#options.mcpAllowlist?.(session.project) ?? [];
		let codexServers: string[] | undefined;
		let codexNames: string[] = [];
		if (session.cli === "codex") {
			const listed = await listCodexServers(session.bin, cwd, env);
			codexServers = listed.names;
			// From Lokkit's run folder, outside every project: the user's own definitions.
			if (allowlist.length) codexNames = codexAllowed(allowlist, listed.entries, (await listCodexServers(session.bin, dirname(mcp.socket), env)).entries);
		}
		const claudeServers = session.cli === "claude" && allowlist.length ? claudeAllowed(allowlist, await readClaudeServers(env)) : {};
		if (this.#quitting || this.#closedOwners.has(session.owner)) throw new Error("The window was closed.");
		if (this.#generation(session.owner) !== generation) throw new Error("The window was reloaded.");
		// A session held before its launch (a resume, a Build, a planner) may have been closed meanwhile.
		if ((form === "resume" || session.build || kick !== undefined) && this.#sessions.get(session.id) !== session) throw new Error("The session was closed.");
		// A new token for every process: Switch to Plan's relaunch gets its own, and the old one ends with its process.
		const token = newToken();
		// Claude's allowlisted definitions go in a 0600 file in Lokkit's 0700 run folder, which no
		// session can write, so their env and headers never reach argv. It goes when the process ends.
		// ponytail: a crash leaves the file there; it holds what the user's own config does.
		const serversFile = Object.keys(claudeServers).length ? join(dirname(mcp.socket), `mcp-${randomUUID()}.json`) : undefined;
		const dropServersFile = () => void (serversFile && unlink(serversFile).catch(() => {}));
		let child: IPty;
		const launchedAt = Date.now();
		try {
			if (serversFile) writeFileSync(serversFile, JSON.stringify({ mcpServers: claudeServers }), { mode: 0o600, flag: "wx" });
			const launch = buildLaunch({
				cli: session.cli, mode, form,
				project: session.project,
				bin: session.bin,
				prompt: launchPrompt(prompts, session.cli, mode, this.#options.pluginDir, this.#options.skills),
				env,
				claudeSessionId: session.claudeSessionId,
				codexThreadId: session.codexThreadId,
				codexServers,
				mcp: { command: mcp.command, args: mcp.args, env: relayEnv(mcp.socket, token) },
				...(session.cli === "claude" ? { pluginDir: this.#options.pluginDir } : {}),
				...(session.build ? { worktree: session.build.worktree, otherWorktrees: session.build.others } : {}),
				...(kick !== undefined ? { kick } : {}),
				// A Discuss or Plan session's own scratch path, writable from launch; the worktree is made there on first use.
				...(!session.build && this.#options.scratch ? { scratch: this.#options.scratch.paths(session.project, session.id).path } : {}),
				...(serversFile ? { allowedServers: { names: Object.keys(claudeServers), file: serversFile } } : {}),
				...(codexNames.length ? { allowedServers: { names: codexNames } } : {}),
			});
			// The tag lets close find the session's processes after they lose their parent (live check RF7).
			const tagged = { ...launch.env, [SESSION_TAG]: session.id };
			child = pty.spawn(launch.bin, launch.args, { name: "xterm-256color", cols, rows, cwd: launch.cwd, env: tagged });
		} catch (error) {
			dropServersFile();
			throw error;
		}
		if (session.cli === "codex") this.#codexLaunches.set(cwd, [...this.#codexLaunches.get(cwd) ?? [], launchedAt]);
		let exited!: () => void;
		session.exited = new Promise((resolve) => (exited = resolve));
		session.pty = child;
		this.#tokens.set(token, session);
		// Every Build launch comes through here, so the window learns it's running at once, not at its first save (row 64).
		if (session.build) {
			try {
				events.buildStarted?.(session.owner, session.project, session.build.id);
			} catch {
				// Telling the windows is main's job; a failure there never ends the session.
			}
		}
		// A closed session's last output and exit aren't forwarded: a resume may already own its id.
		const current = () => this.#sessions.get(session.id) === session;
		// A process started during a restart takes the keys held for it, once, after its first output.
		// The old process, still ending, never does.
		let takesHeld = session.held !== undefined;
		child.onData((data) => {
			if (current()) events.data(session.owner, session.id, data);
			if (!takesHeld) return;
			takesHeld = false;
			const held = session.held;
			session.held = undefined;
			if (held?.length && current() && session.pty === child) this.#deliver(session, child, held.join(""));
		});
		child.onExit(({ exitCode, signal }) => {
			this.#tokens.delete(token);
			dropServersFile();
			if (session.pty === child) session.pty = undefined;
			// A switch ends the process on purpose; the session carries on as Plan, or as the same Build.
			if (session.switching) return exited();
			// The thread is saved before `exited` resolves, so quitting waits for it.
			void this.#threadAtExit(session, launchedAt).finally(() => {
				exited();
				if (current()) events.exit(session.owner, session.id, exitCode, signal);
				this.#buildEnded(session);
				if (current()) this.#buildStopped(session);
				this.#removeScratch(session);
			});
		});
	}

	/** Saves a thread with a conversation as its process ends. A Codex thread with no id yet looks in Codex's session files. */
	async #threadAtExit(session: Session, launchedAt: number): Promise<void> {
		if (!session.messaged) return;
		if (session.cli === "codex" && !session.codexThreadId) {
			// Codex records the folder it ran in: the project, or a Build's worktree.
			const cwd = folder(session);
			const later = (this.#codexLaunches.get(cwd) ?? []).filter((t) => t > launchedAt);
			const until = later.length ? Math.min(...later) : Date.now();
			try {
				session.codexThreadId = await findCodexThread(codexHome(this.#options.env), cwd, launchedAt, until);
			} catch {
				// No id: the thread is saved, and can't resume.
			}
		}
		this.#saveThread(session);
	}

	#saveThread(session: Session): void {
		const thread: ThreadInfo = {
			id: session.id, cli: session.cli, mode: session.mode, createdAt: session.createdAt, lastActiveAt: new Date().toISOString(),
			...(session.build ? { build: session.build.id } : {}),
			...(session.claudeSessionId ? { claudeSessionId: session.claudeSessionId } : {}),
			...(session.codexThreadId ? { codexThreadId: session.codexThreadId } : {}),
		};
		try {
			this.#options.events.thread(session.owner, session.project, thread);
		} catch {
			// Saving is main's job; a failure there never ends the session.
		}
	}

	/** A Discuss or Plan session's process ended for good: its scratch worktree goes. A failure is reported once. */
	#removeScratch(session: Session): void {
		const { scratch, events } = this.#options;
		if (session.build || !scratch) return;
		const previous = this.#removals.get(session.id) ?? Promise.resolve();
		const removal: Promise<void> = previous.then(() => scratch.remove(session.project, session.id)).catch((error: unknown) => {
			try {
				events.scratchFailed?.(session.owner, session.project, session.id, message(error));
			} catch {
				// Reporting is main's job.
			}
		}).finally(() => {
			if (this.#removals.get(session.id) === removal) this.#removals.delete(session.id);
		});
		this.#removals.set(session.id, removal);
	}

	#buildStopped(session: Session): void {
		if (!session.build) return;
		try {
			this.#options.events.buildStopped?.(session.owner, session.project, session.build.id);
		} catch {
			// Notifying is main's job; a failure there changes nothing here.
		}
	}

	#buildEnded(session: Session): void {
		if (!session.build) return;
		try {
			this.#options.events.buildEnded?.(session.owner, session.project, session.build.id);
		} catch {
			// Telling the windows is main's job; a failure there changes nothing here.
		}
	}

	// SIGHUP to the session's process group, as a terminal does when its window closes; SIGKILL if it
	// is still running after the grace period. The session's other processes, found by descent or by
	// their tag, get the same signals, and SIGKILL once the CLI has exited (review F5, live check RF7).
	// That includes daemons the session started, such as a build or file-watching daemon (ADR-0003).
	// macOS hides the environment of Apple's own programs (/usr/bin/perl, /bin/sh), so one that both
	// detached and lost its parent carries no tag Lokkit can read. Row 37: such a process is still
	// ended when its cwd is inside the session's own Build or scratch worktree (cwdOrphans).
	// ponytail: one that changed its cwd out of that folder, or a Discuss or Plan session's that never
	// used its scratch worktree, still escapes, inside the CLI's sandbox (traps). The groups and pids
	// are recorded before SIGHUP, so one reused within the grace period would get the SIGKILL:
	// improbable, since pids would have to wrap around first.
	async #terminate(session: Session): Promise<void> {
		const child = session.pty;
		if (!child) return;
		const pid = child.pid;
		const own = session.build?.worktree ?? this.#options.scratch?.paths(session.project, session.id).path;
		const procs = await sessionProcesses(pid, `${SESSION_TAG}=${session.id}`, own === undefined ? undefined : { folder: own, project: session.project });
		const groups = new Set(procs.filter((p) => !p.alone).map((p) => p.pgid).filter((g) => g !== pid));
		const lone = procs.filter((p) => p.alone).map((p) => p.pid);
		signalGroup(pid, "SIGHUP");
		for (const group of groups) killGroup(group, "SIGHUP");
		for (const one of lone) killPid(one, "SIGHUP");
		const timer = setTimeout(() => signalGroup(pid, "SIGKILL"), this.#options.killGraceMs ?? 3000);
		await session.exited;
		clearTimeout(timer);
		for (const group of [pid, ...groups]) killGroup(group, "SIGKILL");
		for (const one of lone) killPid(one, "SIGKILL");
	}
}

/** A Discuss or Plan launch carries no kick, the planner's, or, for Claude Plan only, Switch to Plan's (row 62). */
function plannerKickAllowed(cli: Cli, mode: Mode, kick: Kick | PlannerKick | undefined): boolean {
	return kick === undefined || kick === "planChange" || (kick === "switched" && cli === "claude" && mode === "plan");
}

/**
 * The relay's environment. It runs on Electron's own Node. The token appears only in the CLI's
 * launch arguments and the relay's environment, never in the CLI's own environment.
 */
function relayEnv(socket: string, token: string): Record<string, string> {
	return { ELECTRON_RUN_AS_NODE: "1", LOKKIT_SOCKET: socket, LOKKIT_TOKEN: token };
}

const DAY = 86_400_000;
const MAX_FIRST_RECORD = 64 * 1024;
const SESSION_FILE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

/**
 * Codex's id for the thread a launch began, from its session files (`<codexHome>/sessions/Y/M/D/*.jsonl`):
 * the one file whose first record names this folder and a start in [from - 1 s, until), from the
 * launch to the next Codex launch in the same folder. Sub-agents' files (whose `source` isn't a
 * string) don't count. No match, or two, gives undefined. Only the first record is read, at most
 * 64 KiB, and only the id is returned; nothing is stored or logged (Section 1 privacy).
 * Codex writes the file at the first message, but its first record has the process's start time.
 */
export async function findCodexThread(home: string, project: string, from: number, until: number): Promise<string | undefined> {
	const found = new Set<string>();
	for (const dir of dayDirs(join(home, "sessions"), from)) {
		let names: string[];
		try {
			names = await readdir(dir);
		} catch {
			continue;
		}
		for (const name of names) {
			const id = SESSION_FILE.exec(name)?.[1]?.toLowerCase();
			if (!id) continue;
			const payload = (await firstRecord(join(dir, name), from))?.payload as Record<string, unknown> | undefined;
			const started = typeof payload?.timestamp === "string" ? Date.parse(payload.timestamp) : NaN;
			if (typeof payload?.id === "string" && payload.id.toLowerCase() === id && payload.cwd === project && typeof payload.source === "string"
				&& started >= from - 1000 && started < until) found.add(id);
		}
	}
	return found.size === 1 ? [...found][0] : undefined;
}

/** Codex's dated folders from the day before `from` to tomorrow, by local and UTC date, at most 9 days. */
function dayDirs(root: string, from: number): string[] {
	const dirs = new Set<string>();
	const pad = (n: number) => String(n).padStart(2, "0");
	for (let t = from - DAY; t <= Math.min(Date.now(), from + 7 * DAY) + DAY; t += DAY) {
		const d = new Date(t);
		dirs.add(join(root, String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate())));
		dirs.add(join(root, String(d.getUTCFullYear()), pad(d.getUTCMonth() + 1), pad(d.getUTCDate())));
	}
	return [...dirs];
}

/** A regular file's first JSON line, if it changed since `since` and the line is at most 64 KiB. */
async function firstRecord(file: string, since: number): Promise<{ payload?: unknown } | undefined> {
	try {
		const stat = await lstat(file);
		if (!stat.isFile() || stat.mtimeMs < since) return undefined;
		const handle = await open(file, "r");
		try {
			const buffer = Buffer.alloc(MAX_FIRST_RECORD + 1);
			const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
			const end = buffer.subarray(0, bytesRead).indexOf(0x0a);
			if (end === -1) return undefined;
			const record = JSON.parse(buffer.subarray(0, end).toString("utf8")) as unknown;
			return typeof record === "object" && record !== null ? record as { payload?: unknown } : undefined;
		} finally {
			await handle.close();
		}
	} catch {
		return undefined;
	}
}

const ONLY_DISCUSS_AND_PLAN = "Lokkit starts sessions in Discuss and Plan only. A Build starts when you approve its plan.";

/** Where a session runs: its project, or its Build's worktree. */
function folder(session: Session): string {
	return session.build?.worktree ?? session.project;
}

function info(session: Session): SessionInfo {
	return { id: session.id, cli: session.cli, mode: session.mode, version: session.version, expectedVersion: EXPECTED_VERSIONS[session.cli] };
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
	try {
		process.kill(-pid, signal); // the PTY child leads its own session and process group
	} catch {
		try {
			process.kill(pid, signal);
		} catch {
			// already gone
		}
	}
}

/** Set in each CLI's environment; its child processes inherit it. */
const SESSION_TAG = "LOKKIT_SESSION";
/** The most tagged processes outside the CLI's tree that close checks, two `ps` runs each. */
const MAX_TAGGED = 64;

/** `alone`: signal this process only, not its group, which it doesn't lead (row 37). */
type Proc = { pid: number; pgid: number; alone?: boolean };
/** One `ps` line: numbers only. `elapsed` is seconds since the process started. */
export type TreeProc = { pid: number; ppid: number; pgid: number; elapsed: number };

/**
 * A session's processes: every process below `pid`, up to MAX_TAGGED others whose environment
 * carries `tag`, orphans included, and, with `own`, up to MAX_TAGGED orphans whose cwd is in the
 * session's own folder (cwdOrphans). The tree and the tag scan fail independently, so one failing
 * still leaves the other. Environments and cwds are matched in memory, never stored or logged.
 * ponytail: past MAX_TAGGED, tagged orphans escape, still inside the CLI's sandbox.
 */
async function sessionProcesses(pid: number, tag: string, own?: { folder: string; project: string }): Promise<Proc[]> {
	const [tree, candidates] = await Promise.all([processTree(), tagCandidates(tag)]);
	const children = new Map<number, Proc[]>();
	for (const p of tree) children.set(p.ppid, [...(children.get(p.ppid) ?? []), { pid: p.pid, pgid: p.pgid }]);
	const found = new Map<number, Proc>();
	for (const queue = [pid]; queue.length;) {
		for (const c of children.get(queue.shift()!) ?? []) {
			found.set(c.pid, c);
			queue.push(c.pid);
		}
	}
	for (const candidate of candidates.filter((p) => p !== pid && !found.has(p)).slice(0, MAX_TAGGED)) {
		const pgid = await taggedGroup(candidate, tag);
		if (pgid !== undefined) found.set(candidate, { pid: candidate, pgid });
	}
	if (own) for (const orphan of await cwdOrphans(tree, pid, new Set(found.keys()), own.folder, own.project, lsofCwd)) found.set(orphan.pid, orphan);
	return [...found.values()];
}

/**
 * Row 37: the detached orphans of the session whose CLI is `cli`, found by their cwd. A process is
 * one only if all of these hold (ADR-0003, ADR-0016: Lokkit ends only its own sessions' processes):
 * its parent is launchd (pid 1); it started no earlier than the CLI (to the second); its cwd is
 * `folder`, the session's own Build or scratch worktree, or inside it, and never in `project`; and
 * it isn't in `known`, the tree and the tag. At most MAX_TAGGED candidates, one `cwdOf` each. Its
 * group is signalled only when it leads it; else it alone is.
 */
export async function cwdOrphans(tree: readonly TreeProc[], cli: number, known: ReadonlySet<number>, folder: string, project: string, cwdOf: (pid: number) => Promise<string>): Promise<Proc[]> {
	if (isInside(folder, project) || isInside(project, folder)) return [];
	const started = tree.find((p) => p.pid === cli)?.elapsed;
	if (started === undefined) return [];
	const candidates = tree.filter((p) => p.ppid === 1 && p.pid !== cli && !known.has(p.pid) && p.elapsed <= started).slice(0, MAX_TAGGED);
	const found: Proc[] = [];
	for (const p of candidates) {
		const cwd = parseCwd(await cwdOf(p.pid).catch(() => ""), p.pid);
		if (cwd !== undefined && isInside(cwd, folder) && !isInside(cwd, project)) found.push({ pid: p.pid, pgid: p.pgid, ...(p.pgid === p.pid ? {} : { alone: true }) });
	}
	return found;
}

/**
 * The cwd in `lsof -a -d cwd -p <pid> -Fn` output, only when it's exactly that pid's three lines:
 * `p<pid>`, `fcwd`, `n<path>`. A path holding a newline gives more lines, so it can't fake another
 * process's; such output is skipped.
 */
export function parseCwd(output: string, pid: number): string | undefined {
	const lines = output.replace(/\n$/, "").split("\n");
	if (lines.length !== 3 || lines[0] !== `p${pid}` || lines[1] !== "fcwd" || !lines[2]!.startsWith("n/")) return undefined;
	return lines[2]!.slice(1);
}

/** A process's cwd as lsof reports it, or "" if lsof fails or takes over 5 s: the candidate is skipped. */
async function lsofCwd(pid: number): Promise<string> {
	try {
		return (await run("/usr/sbin/lsof", ["-a", "-d", "cwd", "-p", String(pid), "-Fn"], { timeout: 5_000, maxBuffer: 1 << 20 })).stdout;
	} catch {
		return "";
	}
}

/** Every process's pid, parent, group and elapsed time: numbers only, so no process's own text can fake a line. */
async function processTree(): Promise<TreeProc[]> {
	return parseTree(await ps(["-A", "-o", "pid=,ppid=,pgid=,etime="], 8 << 20));
}

/** `ps -o pid=,ppid=,pgid=,etime=` lines; `etime` is `[[dd-]hh:]mm:ss`. Any other line is dropped. */
export function parseTree(output: string): TreeProc[] {
	return output.split("\n").flatMap((line) => {
		const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*$/.exec(line);
		if (!match) return [];
		const [days, hours, minutes, seconds] = [match[4], match[5], match[6], match[7]].map((n) => Number(n ?? 0));
		return [{ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), elapsed: ((days! * 24 + hours!) * 60 + minutes!) * 60 + seconds! }];
	});
}

/**
 * Pids whose `ps -E` line mentions `tag`. A process's arguments or environment may hold a newline
 * that fakes another process's line here, so `taggedGroup` checks each pid again on its own.
 */
async function tagCandidates(tag: string): Promise<number[]> {
	return (await ps(["-A", "-E", "-ww", "-o", "pid=,command="], 64 << 20)).split("\n").flatMap((line) => {
		const match = /^\s*(\d+)\s(.*)$/.exec(line);
		return match && ` ${match[2]} `.includes(` ${tag} `) ? [Number(match[1])] : [];
	});
}

/**
 * The process group of `pid` if its environment, not just its arguments, carries `tag`. `ps -E`
 * prints the arguments, then the environment, so the environment is what follows the plain line.
 */
async function taggedGroup(pid: number, tag: string): Promise<number | undefined> {
	const fields = ["-ww", "-o", "pgid=,command=", "-p", String(pid)];
	const [plain, withEnv] = (await Promise.all([ps(fields, 1 << 20), ps(["-E", ...fields], 1 << 20)])).map((out) => out.replace(/\n$/, ""));
	const group = /^\s*(\d+)\s/.exec(withEnv);
	if (!plain || !group || !withEnv.startsWith(plain)) return undefined;
	return ` ${withEnv.slice(plain.length)} `.includes(` ${tag} `) ? Number(group[1]) : undefined;
}

/**
 * Row 38: a property list as JSON text, through `/usr/bin/plutil`, with a 5 s limit. The file is
 * only read: never executed or written. It throws when plutil can't convert it (data or date
 * values, a damaged file), and checkEscapes then refuses the launch.
 */
export async function plutilJson(file: string): Promise<string> {
	return (await run("/usr/bin/plutil", ["-convert", "json", "-o", "-", "--", file], { timeout: 5_000, maxBuffer: 4 << 20 })).stdout;
}

/**
 * The packaged app's PATH, read once at start (M6): `<shell> -lic` prints a marked line with $PATH,
 * with stdin closed and only HOME, USER and SHELL in its environment. Past `timeoutMs` its process
 * group is ended. It never throws: a failure gives the reason, and the app keeps the PATH it has.
 */
export function readLoginPath(shell: string, env: Readonly<Record<string, string | undefined>>, timeoutMs = LOGIN_PATH_TIMEOUT_MS): Promise<{ path: string } | { error: string }> {
	return new Promise((resolve) => {
		let out = "";
		let settled = false;
		const done = (result: { path: string } | { error: string }) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};
		const minimal = Object.fromEntries((["HOME", "USER", "SHELL"] as const).flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]!]])));
		let child: ReturnType<typeof spawn>;
		try {
			child = spawn(shell, ["-lic", LOGIN_PATH_SCRIPT], { env: minimal, stdio: ["ignore", "pipe", "ignore"], detached: true });
		} catch (error) {
			return resolve({ error: `couldn't start ${shell}: ${message(error)}` });
		}
		const timer = setTimeout(() => {
			if (child.pid !== undefined) killGroup(child.pid, "SIGKILL");
			done({ error: `${shell} took over ${timeoutMs / 1000} s` });
		}, timeoutMs);
		child.stdout!.setEncoding("utf8");
		child.stdout!.on("data", (data: string) => {
			if (out.length < 1 << 20) out += data;
		});
		child.on("error", (error) => done({ error: `couldn't start ${shell}: ${message(error)}` }));
		child.on("close", (code) => {
			const parsed = parseLoginPath(out);
			done("path" in parsed || code === 0 ? parsed : { error: `${shell} exited with code ${code}` });
		});
	});
}

/** `ps`'s output, or "" if it fails: the group signals still apply. */
async function ps(args: string[], maxBuffer: number): Promise<string> {
	try {
		return (await run("/bin/ps", args, { timeout: 5_000, maxBuffer })).stdout;
	} catch {
		return "";
	}
}

/** Row 37: one process that doesn't lead its group. Never pid 0 or 1. */
function killPid(pid: number, signal: NodeJS.Signals): void {
	if (!Number.isInteger(pid) || pid <= 1) return;
	try {
		process.kill(pid, signal);
	} catch {
		// it's gone
	}
}

/**
 * Signals a whole process group, never a lone PID that may have been reused. Never group 0 or 1:
 * kill(-1) would signal every process the user owns.
 */
export function killGroup(group: number, signal: NodeJS.Signals): void {
	if (!Number.isInteger(group) || group <= 1) return;
	try {
		process.kill(-group, signal);
	} catch {
		// the group is gone
	}
}

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** The CLI's version, or null. A mismatch or an unreadable version warns; it never blocks. */
async function readVersion(bin: string, env: Readonly<Record<string, string | undefined>>): Promise<string | null> {
	try {
		const { stdout, stderr } = await run(bin, ["--version"], { env: childEnv(env), timeout: 30_000, maxBuffer: 1 << 20 });
		return parseVersion(stdout) ?? parseVersion(stderr);
	} catch {
		return null;
	}
}

// Run from the project folder, so a project-level `.codex/config.toml` there is included.
/**
 * `codex mcp list --json` run in `cwd`: every name, for the disable list (a bad one refuses the
 * launch), and the full entries, for the allowlist (row 43). From a project folder it includes that
 * project's Codex config; from Lokkit's run folder, only the user's own.
 */
async function listCodexServers(bin: string, cwd: string, env: Readonly<Record<string, string | undefined>>): Promise<{ names: string[]; entries: CodexServer[] }> {
	let stdout: string;
	try {
		({ stdout } = await run(bin, ["--disable", "plugins", "--disable", "apps", "mcp", "list", "--json"], {
			cwd, env: childEnv(env), timeout: 60_000, maxBuffer: 4 << 20,
		}));
	} catch {
		throw new Error("`codex mcp list --json` failed, so Lokkit can't turn off your Codex MCP servers. Not launching.");
	}
	return { names: parseCodexServers(stdout), entries: parseCodexEntries(stdout) };
}

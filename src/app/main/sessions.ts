// Agent sessions: one PTY per session, owned by one window. No electron here, so tests drive it with
// fake CLIs. Every launch goes through buildLaunch (invariants 2 and 6), every child process call is
// async (the main process never blocks), and anything Lokkit can't check fails closed.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import pty from "node-pty";
import type { IPty } from "node-pty";
import {
	buildLaunch, canSwitchToPlan, checkEscapes, checkProject, childEnv, EXPECTED_VERSIONS, launchPrompt, parseCodexServers, parseVersion, pickBin,
	type Cli, type Form, type Mode, type Prompts, type SessionInfo, type SessionResult, type SystemPaths,
} from "./policy.ts";

const run = promisify(execFile);

export interface SessionEvents {
	data(owner: number, id: string, data: string): void;
	exit(owner: number, id: string, exitCode: number, signal: number | undefined): void;
}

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
	pty: IPty | undefined;
	exited: Promise<void>;
	switching: boolean;
}

export class Sessions {
	readonly #options: SessionOptions;
	readonly #sessions = new Map<string, Session>();
	readonly #closedOwners = new Set<number>();
	#quitting = false;

	constructor(options: SessionOptions) {
		this.#options = options;
	}

	/** Starts a session for a user action. `project` must be the owner window's checked project. */
	async start(owner: number, project: string, { cli, mode, cols, rows }: { cli: Cli; mode: Mode; cols: number; rows: number }): Promise<SessionResult> {
		try {
			const { env } = this.#options;
			const bin = await pickBin(cli, env.PATH ?? "", env[`LOKKIT_${cli.toUpperCase()}_BIN`] || undefined);
			const version = await readVersion(bin, env);
			const session: Session = {
				id: randomUUID(),
				owner, cli, mode, project, bin, version,
				claudeSessionId: cli === "claude" ? randomUUID() : undefined,
				pty: undefined,
				exited: Promise.resolve(),
				switching: false,
			};
			await this.#spawn(session, mode, "start", cols, rows);
			this.#sessions.set(session.id, session);
			return { ok: true, session: info(session) };
		} catch (error) {
			return { ok: false, error: message(error) };
		}
	}

	/**
	 * Relaunches a Discuss session as Plan in the same conversation: the Discuss process exits first,
	 * so two processes never share one conversation. Claude only: Codex ignores a new prompt on resume (row B).
	 */
	async switchToPlan(owner: number, id: string, cols: number, rows: number): Promise<SessionResult> {
		const session = this.#own(owner, id);
		if (!session) return { ok: false, error: "That session isn't open in this window." };
		if (session.mode !== "discuss") return { ok: false, error: "Only a Discuss session can switch to Plan." };
		if (!canSwitchToPlan(session.cli, session.mode)) return { ok: false, error: "Codex can't switch to Plan. Ask the agent to plan, or start a Codex · Plan session." };
		if (session.switching) return { ok: false, error: "This session is already switching to Plan." };
		session.switching = true;
		try {
			await this.#terminate(session);
			if (this.#sessions.get(id) !== session) return { ok: false, error: "The session was closed." };
			await this.#spawn(session, "plan", "resume", cols, rows);
			session.mode = "plan";
			return { ok: true, session: info(session) };
		} catch (error) {
			return { ok: false, error: message(error) };
		} finally {
			session.switching = false;
		}
	}

	write(owner: number, id: string, data: string): boolean {
		const child = this.#own(owner, id)?.pty;
		if (!child) return false;
		child.write(data);
		return true;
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
		await this.#terminate(session);
		return true;
	}

	/** A window closed or reloaded: end its sessions. A closed window's starts in flight are refused. */
	async closeOwner(owner: number, { final }: { final: boolean }): Promise<void> {
		if (final) this.#closedOwners.add(owner);
		await Promise.all([...this.#sessions.values()].filter((s) => s.owner === owner).map((s) => this.close(owner, s.id)));
	}

	/** Quit: end every session and refuse new ones. */
	async closeAll(): Promise<void> {
		this.#quitting = true;
		await Promise.all([...this.#sessions.values()].map((s) => this.close(s.owner, s.id)));
	}

	get size(): number {
		return this.#sessions.size;
	}

	#own(owner: number, id: string): Session | undefined {
		const session = this.#sessions.get(id);
		return session && session.owner === owner ? session : undefined;
	}

	async #spawn(session: Session, mode: Mode, form: Form, cols: number, rows: number): Promise<void> {
		const { env, prompts, events } = this.#options;
		// The folder may have moved or become a link since it was opened.
		const checked = checkProject(session.project);
		if (!checked.ok) throw new Error(checked.message);
		if (checked.path !== session.project) throw new Error("The project folder moved or changed since it was opened. Open it again.");
		// Every launch, a resume included: the user's settings may have changed since the last one.
		await checkEscapes(session.cli, session.project, env, this.#options.system);
		const codexServers = session.cli === "codex" ? await listCodexServers(session.bin, session.project, env) : undefined;
		if (this.#quitting || this.#closedOwners.has(session.owner)) throw new Error("The window was closed.");
		if (form === "resume" && this.#sessions.get(session.id) !== session) throw new Error("The session was closed.");
		const launch = buildLaunch({
			cli: session.cli, mode, form,
			project: session.project,
			bin: session.bin,
			prompt: launchPrompt(prompts, session.cli, mode),
			env,
			claudeSessionId: session.claudeSessionId,
			codexServers,
		});
		const child = pty.spawn(launch.bin, launch.args, { name: "xterm-256color", cols, rows, cwd: launch.cwd, env: launch.env });
		let exited!: () => void;
		session.exited = new Promise((resolve) => (exited = resolve));
		session.pty = child;
		child.onData((data) => events.data(session.owner, session.id, data));
		child.onExit(({ exitCode, signal }) => {
			if (session.pty === child) session.pty = undefined;
			exited();
			// A switch ends the Discuss process on purpose; the session carries on as Plan.
			if (!session.switching) events.exit(session.owner, session.id, exitCode, signal);
		});
	}

	// SIGHUP to the session's process group, as a terminal does when its window closes; SIGKILL if it
	// is still running after the grace period.
	async #terminate(session: Session): Promise<void> {
		const child = session.pty;
		if (!child) return;
		const pid = child.pid;
		signalGroup(pid, "SIGHUP");
		const timer = setTimeout(() => signalGroup(pid, "SIGKILL"), this.#options.killGraceMs ?? 3000);
		await session.exited;
		clearTimeout(timer);
	}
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
async function listCodexServers(bin: string, project: string, env: Readonly<Record<string, string | undefined>>): Promise<string[]> {
	let stdout: string;
	try {
		({ stdout } = await run(bin, ["--disable", "plugins", "--disable", "apps", "mcp", "list", "--json"], {
			cwd: project, env: childEnv(env), timeout: 60_000, maxBuffer: 4 << 20,
		}));
	} catch {
		throw new Error("`codex mcp list --json` failed, so Lokkit can't turn off your Codex MCP servers. Not launching.");
	}
	return parseCodexServers(stdout);
}

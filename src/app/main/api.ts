// The server process's side of the protocol (M8a): it owns Lokkit's state, the agent sessions, Builds,
// git and the relays' socket, and answers the Electron process's requests over a Port (rpc.ts). The
// Electron process has already checked each window request's sender and names its owner window and
// project; here every payload is checked with the same policy.ts parser as before, and a refusal returns
// the same value (refused). No Electron import: this runs under plain Node, as do its tests.
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Builds } from "./builds.ts";
import { Channel } from "./channel.ts";
import { Git } from "./git.ts";
import {
	buildCap, EMPTY_PROJECT_STATE, parseAnswer, parseAuthLogin, parseSend, parseSessionId, parseStartRequest, refused, worktreesRoot,
	type Prompts, type ProjectStateView, type Skills, type WindowMethod,
} from "./policy.ts";
import { Peer, type Port } from "./rpc.ts";
import { Sessions, type StartDriver, type TokenSession } from "./sessions.ts";
import { buildViews, Store } from "./store.ts";
import { callTool } from "./tools.ts";

export interface ServeOptions {
	port: Port;
	/** Mode prompts, passed at every launch. */
	prompts: Readonly<Prompts>;
	/** The server's environment: PATH, LOKKIT_*_BIN, and the base of each child's environment. */
	env: Readonly<Record<string, string | undefined>>;
	/** The app's own binary, which starts the relay as Node (ELECTRON_RUN_AS_NODE=1). */
	execPath: string;
	/** The built relay, out/main/mcp.js. */
	relay: string;
	pluginDir: string;
	skills: Skills;
	/** Tests only: fake drivers. */
	drivers?: Readonly<Record<"claude" | "codex", StartDriver>>;
	/** Tests only: where Build worktrees go, and the temp folders allowed there. */
	worktrees?: { root: string; temps?: readonly string[] };
}

/** A window request's params: its owner window and that window's project, both named by the Electron process. */
interface WindowParams {
	owner: number;
	project: string | undefined;
	payload: unknown;
}

function windowParams(value: unknown): WindowParams | null {
	if (typeof value !== "object" || value === null) return null;
	const { owner, project, payload } = value as Record<string, unknown>;
	if (!Number.isSafeInteger(owner) || (owner as number) < 0) return null;
	if (project !== undefined && typeof project !== "string") return null;
	return { owner: owner as number, project, payload };
}

/** What `init` opens. Nothing exists before it, and every window method is refused. */
interface Ready {
	store: Store;
	sessions: Sessions;
	builds: Builds;
	channel: Channel<TokenSession>;
}

export type InitResult = { ok: true } | { ok: false; error: string };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Serves the protocol on `port`. `shutdown` ends every session and closes the socket, once. */
export function serve(options: ServeOptions): { peer: Peer; shutdown(): Promise<void> } {
	const peer = new Peer(options.port);
	const { env } = options;
	let ready: Ready | undefined;
	let starting = false;
	let pathNote: string | undefined;
	let stopping: Promise<void> | undefined;

	/** A project's saved state for its windows, or the reason it can't be read. */
	function projectState(project: string | undefined): ProjectStateView {
		if (project === undefined || !ready) return EMPTY_PROJECT_STATE;
		try {
			const state = ready.store.snapshot(project);
			const { threads, plans, notes, setupCommand } = state;
			// Whether a Build's session is running is the one thing here that isn't saved state.
			const builds = buildViews(state).map((build) => ({ ...build, live: ready!.sessions.live(build.thread) }));
			// Read each time the state is sent: docs setup, or the user, may add the manifest at any time.
			const docsMissing = !existsSync(join(project, "docs", "engineering", "manifest.json"));
			// The cap (M6): counted here, so the window never counts on its own. Builds.start checks it again.
			const cap = buildCap(state.builds);
			return {
				threads, plans, notes, builds, ...(setupCommand !== undefined ? { setupCommand } : {}), ...(docsMissing ? { docsMissing } : {}),
				...(cap ? { buildCap: cap } : {}),
			};
		} catch (error) {
			return { ...EMPTY_PROJECT_STATE, error: errorText(error) };
		}
	}

	/** Every change is sent to the Electron process, which passes it to the windows showing that project. */
	function pushState(project: string): void {
		peer.emit("state:changed", { project, state: projectState(project) });
	}

	async function init(value: unknown): Promise<InitResult> {
		const params = value as { userData?: unknown; pathNote?: unknown } | null;
		if (ready || starting || typeof params?.userData !== "string" || (params.pathNote !== undefined && typeof params.pathNote !== "string")) {
			return { ok: false, error: "Lokkit refused that request." };
		}
		starting = true;
		const { userData } = params;
		pathNote = params.pathNote as string | undefined;
		const note = () => pathNote;
		try {
			// The one folder no agent can write (invariant 2, ADR-0022). Seatbelt matches real paths, so it's resolved.
			mkdirSync(userData, { recursive: true, mode: 0o700 });
			const dataDir = realpathSync(userData);
			// Lokkit's only listener: a Unix socket in a 0700 folder (invariant 7).
			const SOCKET = join(userData, "run", "mcp.sock");
			// Build worktrees live outside app data and outside every project (ADR-0004).
			const worktrees = options.worktrees ?? { root: worktreesRoot(homedir()) };
			// Saved plans, threads and notes. Only this process writes them; agents reach them only through the
			// MCP tools, each acting for the session its token was issued to (invariant 1).
			const store = new Store(join(userData, "projects"), { onChange: pushState });
			// Lokkit's only way to run git.
			const git = new Git(env);
			const builds = new Builds({ store, git, env, root: worktrees.root, ...(worktrees.temps ? { temps: worktrees.temps } : {}), pathNote: note });
			const sessions = new Sessions({
				prompts: options.prompts,
				env,
				events: {
					event: (owner, id, event) => peer.emit("session:event", { owner, id, event }),
					exit: (owner, id, exitCode) => peer.emit("session:exit", { owner, id, exitCode }),
					thread: (_owner, project, thread) => {
						try {
							store.upsertThread(project, thread);
						} catch (error) {
							console.error(`lokkit: couldn't save a thread: ${errorText(error)}`);
						}
					},
					// A paused Build shows as paused in its project's window: nothing saved changed, so the state is pushed.
					buildEnded: (_owner, project) => pushState(project),
					// Likewise when its process starts, so it reads "Building", not "Paused", straight away (row 64).
					buildStarted: (_owner, project) => pushState(project),
					// The user answered a Build that was waiting for them. The store writes only if a marker was set.
					buildInput: (_owner, project, build) => void builds.userReplied(project, build),
				},
				mcp: { command: options.execPath, args: [options.relay], socket: SOCKET },
				dataDir,
				pluginDir: options.pluginDir,
				skills: options.skills,
				worktrees,
				// Row 43: set only through actions.setMcpAllowlist, after the user confirms.
				mcpAllowlist: (project) => store.snapshot(project).mcpAllowlist ?? [],
				pathNote: note,
				...(options.drivers ? { drivers: options.drivers } : {}),
			});
			const channel = new Channel<TokenSession>({
				session: (token) => sessions.byToken(token),
				call: (session, tool, args) => callTool(store, session, tool, args, builds),
			});
			// Before any window: a session started without the channel would have tools that can't save.
			await channel.listen(SOCKET);
			ready = { store, sessions, builds, channel };
			return { ok: true };
		} catch (error) {
			starting = false;
			return { ok: false, error: errorText(error) };
		}
	}

	function shutdown(): Promise<void> {
		stopping ??= (async () => {
			if (!ready) return;
			const { sessions, channel } = ready;
			// No orphan agents: end every session, then close the socket.
			await sessions.closeAll().finally(() => channel.close());
		})();
		return stopping;
	}

	// Errors come back as user-facing messages; nothing throws across the channel.
	const guard = async <T>(fallback: (error: string) => T, work: () => Promise<T> | T): Promise<T> => {
		try {
			return await work();
		} catch (error) {
			console.error(error);
			return fallback(`Something went wrong: ${errorText(error)}`);
		}
	};

	/** Serves a window method: refused until `init` has run, and for params the Electron process didn't shape. */
	function window(method: WindowMethod, work: (ready: Ready, params: WindowParams) => unknown): void {
		peer.handle(method, (value) => {
			const params = windowParams(value);
			if (!ready || !params || stopping) return refused(method);
			return work(ready, params);
		});
	}

	peer.handle("init", init);
	peer.handle("shutdown", () => shutdown());
	peer.handle("owner:closed", async (value) => {
		const { owner, final } = (value ?? {}) as { owner?: unknown; final?: unknown };
		if (!ready || !Number.isSafeInteger(owner) || typeof final !== "boolean") return false;
		await ready.sessions.closeOwner(owner as number, { final });
		return true;
	});

	window("session:start", ({ sessions }, { owner, project, payload }) => guard((error) => ({ ok: false, error }), () => {
		const request = parseStartRequest(payload);
		if (!request) return refused("session:start");
		if (project === undefined) return { ok: false, error: "Open a project first." };
		return sessions.start(owner, project, request);
	}));

	window("session:switch-to-plan", ({ sessions }, { owner, payload }) => guard((error) => ({ ok: false, error }), () => {
		const id = parseSessionId(payload);
		return id ? sessions.switchToPlan(owner, id) : refused("session:switch-to-plan");
	}));

	window("session:close", ({ sessions }, { owner, payload }) => guard(() => false, () => {
		const id = parseSessionId(payload);
		return id ? sessions.close(owner, id) : false;
	}));

	// The chat view (ADR-0021): a session belongs to its window, and every payload has exact keys.
	window("session:send", ({ sessions }, { owner, payload }) => guard(() => false, () => {
		const request = parseSend(payload);
		return request ? sessions.send(owner, request.id, request.text) : false;
	}));

	window("session:stop", ({ sessions }, { owner, payload }) => {
		const id = parseSessionId(payload);
		if (id) sessions.stop(owner, id);
	});

	window("session:answer", ({ sessions }, { owner, payload }) => guard(() => false, () => {
		const request = parseAnswer(payload);
		return request ? sessions.answer(owner, request.id, request.questionId, request.answers) : false;
	}));

	window("session:history", ({ sessions }, { owner, payload }) => guard(() => null, () => {
		const id = parseSessionId(payload);
		return id ? sessions.history(owner, id) : null;
	}));

	// Sign-in (ADR-0021): the CLI's own status and login. A window gets only yes or no and cleaned
	// text lines, never a token, an email or an organisation (invariant 6).
	window("auth:status", ({ sessions }, { payload }) => guard(() => ({ signedIn: false }), () => {
		const cli = parseAuthLogin(payload);
		return cli ? sessions.authStatus(cli) : { signedIn: false };
	}));

	window("auth:login", ({ sessions }, { owner, payload }) => guard((error) => ({ signedIn: false, error }), () => {
		const cli = parseAuthLogin(payload);
		if (!cli) return refused("auth:login");
		return sessions.login(cli, (text) => peer.emit("auth:line", { owner, cli, text }));
	}));

	window("state:get", (_ready, { project }) => guard((error) => ({ ...EMPTY_PROJECT_STATE, error }), () => projectState(project)));

	peer.onClose(() => void shutdown());
	return { peer, shutdown };
}

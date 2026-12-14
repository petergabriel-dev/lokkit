/// <reference types="vite/client" />
// Electron main process. Loads the built renderer from disk: no dev server and no debugging port,
// so Lokkit opens no TCP or UDP listener (invariant 7). Every window's renderer is sandboxed, can't
// navigate or open windows, and gets no permissions. Every IPC message is checked: it must come from
// the app's own page, carry a valid payload, and touch only its own window's sessions (invariant 10).
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, session, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import inspector from "node:inspector";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import buildPrompt from "../prompts/build.md?raw";
import discussPrompt from "../prompts/discuss.md?raw";
import planTemplate from "../prompts/plan-template.md?raw";
import planBase from "../prompts/plan.md?raw";
import {
	buildCap, checkProject, combinedPrompt, loginShell, CONFIRM_BUTTON, confirmOptions, EMPTY_PROJECT_STATE, isAllowedNavigation, parseBuildApprove, parseBuildChanges, parseBuildId, parseBuildMerge, parseRevisionApprove,
	parseAnswer, parseAuthLogin, parseBuildResume, parsePlanId, parseRename, parseSend, parseSessionId, parseMcpAllowlist, parseSetupCommand, parseStartRequest, mcpServerViews, planPrompt, readSkills, windowOptions, worktreesRoot,
	type Skills,
	type ApproveResult, type ChangesResult, type Cli, type Confirmation, type DeliverResult, type DocsInitResult, type DiffResult, type DiscardResult, type DismissResult, type MenuCommand, type MergeResult, type OpenProjectResult,
	type PlanChangeResult, type PlanResult, type ProjectInfo, type ProjectStateView, type ReviewResult, type RevisionResult, type SessionResult, type SetupCommandResult, type McpAllowlistResult, type McpServersResult, type StartMode as Mode,
	type AuthStatus, type ChatEvent, type LoginResult, type StoreResult, type ThreadResult,
} from "./policy.ts";
import { BuildActions } from "./actions.ts";
import { Builds } from "./builds.ts";
import { Channel } from "./channel.ts";
import { Git } from "./git.ts";
import { diffPlans } from "./plans.ts";
import { notificationBody, Notifier, type NotifyKind } from "./notify.ts";
import { Scratches } from "./scratch.ts";
import { readLoginPath, Sessions, type TokenSession } from "./sessions.ts";
import { buildViews, Store, StoreError, type Orphan } from "./store.ts";
import { callTool } from "./tools.ts";
import { buildState } from "../renderer/labels.ts";

const PRELOAD = join(import.meta.dirname, "../preload/preload.cjs");
const INDEX = join(import.meta.dirname, "../renderer/index.html");
const INDEX_URL = pathToFileURL(INDEX).href;
// The MCP relay each session's CLI starts, on this same binary as Node (ELECTRON_RUN_AS_NODE=1).
const RELAY = join(import.meta.dirname, "mcp.js");
// Lokkit's Claude plugin: its skills (ADR-0007). From out/main/ it's ../../src/app/plugin, in a dev
// run and in the packaged app alike: scripts/package.ts ships it at the same relative place, as real
// files (asar is off, ADR-0020), so the path is unchanged.
const PLUGIN_DIR = join(import.meta.dirname, "../../src/app/plugin");
// Read once at start. A failure is kept, and refuses every launch with a message naming the file.
const SKILLS: Skills = (() => {
	try {
		return readSkills(PLUGIN_DIR);
	} catch (error) {
		return error instanceof Error ? error : new Error(String(error));
	}
})();
const USER_DATA = app.getPath("userData");
// The one folder no agent can write (invariant 2, ADR-0022). Seatbelt matches real paths, so it's resolved.
mkdirSync(USER_DATA, { recursive: true, mode: 0o700 });
const DATA_DIR = realpathSync(USER_DATA);
// Lokkit's only listener: a Unix socket in a 0700 folder (invariant 7).
const SOCKET = join(USER_DATA, "run", "mcp.sock");
// Build worktrees live outside app data and outside every project (ADR-0004).
const WORKTREES = worktreesRoot(homedir());

const NEW_SESSION_ITEMS: readonly { label: string; cli: Cli; mode: Mode; accelerator?: string }[] = [
	{ label: "Claude Code · Discuss", cli: "claude", mode: "discuss", accelerator: "CmdOrCtrl+T" },
	{ label: "Claude Code · Plan", cli: "claude", mode: "plan" },
	{ label: "Codex · Discuss", cli: "codex", mode: "discuss", accelerator: "Shift+CmdOrCtrl+T" },
	{ label: "Codex · Plan", cli: "codex", mode: "plan" },
];

interface WindowState {
	id: number;
	win: BrowserWindow;
	/** One project per window, chosen in main's folder dialog. The renderer never sends paths. */
	project: ProjectInfo | null;
}

const windows = new Map<number, WindowState>();

function send(owner: number, channel: string, payload: unknown): void {
	const state = windows.get(owner);
	if (state && !state.win.isDestroyed()) state.win.webContents.send(channel, payload);
}

// Why the login shell's PATH couldn't be read at start, if it couldn't (packaged app only). Sessions
// and Builds add it to a "not found" message, so the user knows which PATH was searched.
let loginPathNote: string | undefined;
const pathNote = () => loginPathNote;

const PLAN_PROMPT = planPrompt(planBase, planTemplate);
// Lokkit's only way to run git, shared by Builds and scratch worktrees.
const git = new Git(process.env);
// Scratch worktrees for Discuss and Plan sessions (ADR-0017): made when an agent first asks, through
// its `scratch` tool, and removed when its session ends. State lives only in this process.
const scratches = new Scratches({ git, env: process.env, root: WORKTREES, setupCommand: (project) => store.snapshot(project).setupCommand });
const sessions = new Sessions({
	prompts: { discuss: discussPrompt, plan: PLAN_PROMPT, combined: combinedPrompt(discussPrompt, PLAN_PROMPT), build: buildPrompt },
	env: process.env,
	events: {
		event: (owner, id, event) => send(owner, "session:event", { id, event }),
		exit: (owner, id, exitCode) => send(owner, "session:exit", { id, exitCode }),
		thread: (_owner, project, thread) => {
			try {
				store.upsertThread(project, thread);
			} catch (error) {
				// ponytail: logged only; the threads list (task 10) will show state errors.
				console.error(`lokkit: couldn't save a thread: ${error instanceof Error ? error.message : String(error)}`);
			}
		},
		// A paused Build shows as paused in its project's window: nothing saved changed, so main pushes the state.
		buildEnded: (_owner, project) => pushState(project),
		// Likewise when its process starts, so it reads "Building", not "Paused", straight away (row 64).
		buildStarted: (_owner, project) => pushState(project),
		// The process exited on its own, not by close or quit: "stopped", if the Build now reads paused.
		buildStopped: (_owner, project, build) => notifyBuild(project, build, "stopped"),
		// The user answered a Build that was waiting for them. The store writes only if a marker was set.
		buildInput: (_owner, project, build) => void builds.userReplied(project, build),
		// ponytail: logged only, like a failed thread save; the next open of the project sweeps it.
		scratchFailed: (_owner, _project, _thread, error) => console.error(`lokkit: couldn't remove a scratch worktree: ${error}`),
	},
	mcp: { command: process.execPath, args: [RELAY], socket: SOCKET },
	dataDir: DATA_DIR,
	pluginDir: PLUGIN_DIR,
	skills: SKILLS,
	worktrees: { root: WORKTREES },
	scratch: scratches,
	// Row 43: set only through actions.setMcpAllowlist, after the user confirms.
	mcpAllowlist: (project) => store.snapshot(project).mcpAllowlist ?? [],
	pathNote,
});

// Saved plans, threads and notes. Only this process writes them; agents reach them only through the
// MCP tools, each acting for the session its token was issued to (invariant 1). Every change is
// pushed to the windows showing that project: one message, no polling.
const store = new Store(join(USER_DATA, "projects"), { onChange: pushState, onBuildEvent: (project, build, kind) => notifyBuild(project, build, kind) });

function pushState(project: string): void {
	for (const state of windows.values()) if (state.project?.path === project) send(state.id, "state:changed", projectState(project));
}

// Builds: worktrees, commits at the agents' done signals, review and merge. Agents reach only the
// done signals, through their tools. Starting, merging and discarding go through `actions`, each
// behind a native confirmation in this process (invariants 1 and 10).
const builds = new Builds({ store, git, env: process.env, root: WORKTREES, onBuildEvent: (project, build, kind) => notifyBuild(project, build, kind), pathNote });

// Notifications from Lokkit's own Build state (ADR-0019): a banner while no Lokkit window is focused,
// an informational bounce, and a badge (best effort: macOS shows it only with notification permission).
// Shown notifications are held until clicked or closed, so their click handler isn't collected.
const shown = new Set<Notification>();
const notifier = new Notifier({
	focused: () => BrowserWindow.getFocusedWindow() !== null,
	show: (title, body, onClick) => {
		if (!Notification.isSupported()) return;
		const note = new Notification({ title, body });
		note.on("click", () => {
			shown.delete(note);
			onClick();
		});
		note.on("close", () => shown.delete(note));
		shown.add(note);
		note.show();
	},
	bounce: () => void app.dock?.bounce("informational"),
	badge: (count) => void app.setBadgeCount(count),
});

/**
 * One Build event, posted after the write or exit that caused it. Only for a project open in a window,
 * and "stopped" only when the Build now reads paused. It never throws back into its caller.
 */
function notifyBuild(project: string, buildId: string, kind: NotifyKind): void {
	setImmediate(() => {
		try {
			if (![...windows.values()].some((w) => w.project?.path === project)) return;
			const state = store.snapshot(project);
			const build = buildViews(state).find((b) => b.id === buildId);
			if (!build || (kind === "stopped" && buildState(build, false) !== "paused")) return;
			const title = state.plans.find((p) => p.id === build.plan)?.title ?? "Untitled plan";
			notifier.post(notificationBody(basename(project), title, kind), () => showProject(project));
		} catch (error) {
			console.error(`lokkit: couldn't notify: ${errorText(error)}`);
		}
	});
}

/** A notification's click: only shows and focuses the project's window, or the first window. */
function showProject(project: string): void {
	const win = [...windows.values()].find((w) => w.project?.path === project)?.win ?? BrowserWindow.getAllWindows()[0];
	if (!win || win.isDestroyed()) return;
	if (win.isMinimized()) win.restore();
	win.show();
	win.focus();
}
const actions = new BuildActions({ store, builds, sessions, git, confirm });

/** A native dialog on the owner's window. True only when the user picks the confirm button. */
async function confirm(owner: number, confirmation: Confirmation): Promise<boolean> {
	const state = windows.get(owner);
	if (!state || state.win.isDestroyed()) return false;
	const { response } = await dialog.showMessageBox(state.win, confirmOptions(confirmation));
	return response === CONFIRM_BUTTON && !state.win.isDestroyed();
}

/** A project's saved state for its window, or the reason it can't be read. */
function projectState(project: string | undefined): ProjectStateView {
	if (project === undefined) return EMPTY_PROJECT_STATE;
	try {
		const state = store.snapshot(project);
		const { threads, plans, notes, setupCommand } = state;
		// Whether a Build's session is running is the one thing here that isn't saved state.
		const builds = buildViews(state).map((build) => ({ ...build, live: sessions.live(build.thread) }));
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

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
const channel = new Channel<TokenSession>({
	session: (token) => sessions.byToken(token),
	call: (session, tool, args) => callTool(store, session, tool, args, builds, scratches),
});

function bindProject(state: WindowState, project: ProjectInfo): void {
	state.project = project;
	// Scratch worktrees a crash left behind, except those of this project's open sessions. Never a Build's.
	void scratches.sweep(project.path, sessions.threads(project.path)).then(
		({ failed }) => failed.forEach(({ path, error }) => console.error(`lokkit: couldn't remove the scratch worktree ${path}: ${error}`)),
		(error: unknown) => console.error(`lokkit: couldn't look for leftover scratch worktrees: ${errorText(error)}`),
	);
	state.win.setTitle(`${project.name} — Lokkit`);
}

function createWindow(project: ProjectInfo | null = null): void {
	const win = new BrowserWindow(windowOptions(PRELOAD));
	const state: WindowState = { id: win.id, win, project: null };
	windows.set(state.id, state);
	if (project) bindProject(state, project);
	// Keep the title main sets, not the page's <title>.
	win.on("page-title-updated", (event) => event.preventDefault());
	win.once("ready-to-show", () => win.show());
	// A reload or a crashed renderer loses its chats, so their sessions end. The project stays.
	win.webContents.on("did-start-navigation", (event) => {
		if (event.isMainFrame && !event.isSameDocument) void sessions.closeOwner(state.id, { final: false });
	});
	win.webContents.on("render-process-gone", () => void sessions.closeOwner(state.id, { final: false }));
	win.on("closed", () => {
		windows.delete(state.id);
		void sessions.closeOwner(state.id, { final: true });
	});
	void win.loadFile(INDEX);
}

/** The sender's window, if the message came from the app's own page in its main frame; else nothing. */
function senderWindow(event: IpcMainEvent | IpcMainInvokeEvent): WindowState | undefined {
	const frame = event.senderFrame;
	if (!frame || frame !== event.sender.mainFrame || !isAllowedNavigation(frame.url, INDEX_URL)) return undefined;
	const win = BrowserWindow.fromWebContents(event.sender);
	return win ? windows.get(win.id) : undefined;
}

const REFUSED = "Lokkit refused that request.";

async function openProject(state: WindowState): Promise<OpenProjectResult> {
	const choice = await dialog.showOpenDialog(state.win, { title: "Open Project", properties: ["openDirectory"] });
	if (choice.canceled || choice.filePaths.length !== 1 || state.win.isDestroyed()) return { status: "canceled" };
	const checked = checkProject(choice.filePaths[0]!);
	if (!checked.ok) return { status: "error", error: checked.message };
	const project: ProjectInfo = { path: checked.path, name: basename(checked.path) };
	// One window per project: focus the window that already has it.
	const existing = [...windows.values()].find((w) => w.project?.path === project.path);
	if (existing === state) return { status: "opened", project };
	if (existing) {
		existing.win.focus();
		return { status: "elsewhere" };
	}
	if (state.project) {
		createWindow(project);
		return { status: "elsewhere" };
	}
	bindProject(state, project);
	return { status: "opened", project };
}

// Every action has a menu path with an accelerator, so the keyboard can always leave a focused
// field. Commands go to the focused window, whose renderer acts on its own sessions.
function setAppMenu(): void {
	const toFocused = (command: MenuCommand) => () => {
		const win = BrowserWindow.getFocusedWindow();
		if (win) send(win.id, "menu:command", command);
		else if (command.type === "open-project") createWindow();
	};
	Menu.setApplicationMenu(Menu.buildFromTemplate([
		{ role: "appMenu" },
		{
			label: "File",
			submenu: [
				{ label: "Open Project…", accelerator: "CmdOrCtrl+O", click: toFocused({ type: "open-project" }) },
				{
					label: "New Session",
					submenu: NEW_SESSION_ITEMS.map(({ label, cli, mode, accelerator }) => ({
						label, accelerator, click: toFocused({ type: "new-session", cli, mode }),
					})),
				},
				{ type: "separator" },
				{ label: "Build Setup Command…", click: toFocused({ type: "setup-command" }) },
				{ label: "MCP Servers…", click: toFocused({ type: "mcp-servers" }) },
				{ label: "Set Up Engineering Docs…", click: toFocused({ type: "docs-init" }) },
				{ label: "Re-link Moved Project…", click: () => {
					const win = BrowserWindow.getFocusedWindow();
					const state = win ? windows.get(win.id) : undefined;
					if (state) void relinkProject(state);
				} },
				{ type: "separator" },
				{ role: "close", label: "Close Window", accelerator: "Shift+CmdOrCtrl+W" },
			],
		},
		{ role: "editMenu" },
		{
			label: "Session",
			submenu: [
				{ label: "Switch to Plan", accelerator: "Shift+CmdOrCtrl+P", click: toFocused({ type: "switch-to-plan" }) },
				// Stops the agent's current turn; the session carries on (Composer spec).
				{ label: "Stop", accelerator: "CmdOrCtrl+.", click: toFocused({ type: "stop" }) },
				// ⌘W closes the active session, as tabs do in Terminal; Ctrl-F2 doesn't reach the menu bar in Lokkit (live check AP7).
				{ label: "Close Session", accelerator: "CmdOrCtrl+W", click: toFocused({ type: "close-session" }) },
				{ type: "separator" },
				{ label: "Next Session", accelerator: "Shift+CmdOrCtrl+]", click: toFocused({ type: "next-session" }) },
				{ label: "Previous Session", accelerator: "Shift+CmdOrCtrl+[", click: toFocused({ type: "previous-session" }) },
			],
		},
		{
			label: "View",
			submenu: [
				{ label: "Toggle Threads", accelerator: "Alt+CmdOrCtrl+1", click: toFocused({ type: "toggle-threads" }) },
				{ label: "Toggle Plans & Notes", accelerator: "Alt+CmdOrCtrl+2", click: toFocused({ type: "toggle-plans" }) },
				{ type: "separator" },
				{ label: "Focus Threads", accelerator: "F6", click: toFocused({ type: "focus-threads" }) },
				{ label: "Focus Plans", accelerator: "Shift+F6", click: toFocused({ type: "focus-plans" }) },
				{ type: "separator" },
				{ role: "toggleDevTools", accelerator: "Alt+CmdOrCtrl+I" },
			],
		},
		{ role: "windowMenu" },
	]));
}

/**
 * File → Re-link Moved Project…: saved state whose folder no longer exists, offered in a native menu,
 * confirmed in a native dialog, then moved into this window's project. All in main (invariant 10).
 */
async function relinkProject(state: WindowState): Promise<void> {
	const { win } = state;
	if (!state.project) {
		await dialog.showMessageBox(win, { type: "info", message: "Open the project first.", detail: "Then choose File → Re-link Moved Project… to bring its saved plans, threads and notes from its old folder." });
		return;
	}
	let orphans: Orphan[];
	try {
		orphans = store.orphans();
	} catch (error) {
		await dialog.showMessageBox(win, { type: "error", message: "Lokkit can't list moved projects.", detail: errorText(error) });
		return;
	}
	if (orphans.length === 0) {
		await dialog.showMessageBox(win, { type: "info", message: "No moved projects.", detail: "Lokkit has no saved state for a project folder that no longer exists." });
		return;
	}
	const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
	Menu.buildFromTemplate(orphans.map((orphan) => ({
		label: `${orphan.path} — ${count(orphan.plans, "plan")}, ${count(orphan.threads, "thread")}`,
		click: () => void confirmRelink(state, orphan),
	}))).popup({ window: win });
}

async function confirmRelink(state: WindowState, orphan: Orphan): Promise<void> {
	const project = state.project;
	if (!project || state.win.isDestroyed()) return;
	const { response } = await dialog.showMessageBox(state.win, {
		type: "question",
		buttons: ["Re-link", "Cancel"],
		defaultId: 1,
		cancelId: 1,
		message: `Move the saved state of ${orphan.path} into ${project.name}?`,
		detail: `Its plans, threads and notes join this project's, and Lokkit forgets the old folder. Claude Code threads started in the old folder may not resume here.`,
	});
	if (response !== 0 || state.win.isDestroyed() || state.project?.path !== project.path) return;
	try {
		store.relink(orphan.key, project.path);
	} catch (error) {
		await dialog.showMessageBox(state.win, { type: "error", message: "Lokkit couldn't re-link that project.", detail: errorText(error) });
	}
}

function registerIpc(): void {
	// Errors come back as user-facing messages; nothing throws across IPC.
	const guard = async <T>(fallback: (error: string) => T, work: () => Promise<T> | T): Promise<T> => {
		try {
			return await work();
		} catch (error) {
			console.error(error);
			return fallback(`Something went wrong: ${error instanceof Error ? error.message : String(error)}`);
		}
	};

	ipcMain.handle("project:open", (event) => guard<OpenProjectResult>((error) => ({ status: "error", error }), () => {
		const state = senderWindow(event);
		return state ? openProject(state) : { status: "error", error: REFUSED };
	}));

	ipcMain.handle("project:get", (event) => guard<ProjectInfo | null>(() => null, () => senderWindow(event)?.project ?? null));

	ipcMain.handle("session:start", (event, payload: unknown) => guard<SessionResult>((error) => ({ ok: false, error }), () => {
		const state = senderWindow(event);
		const request = parseStartRequest(payload);
		if (!state || !request) return { ok: false, error: REFUSED };
		if (!state.project) return { ok: false, error: "Open a project first." };
		return sessions.start(state.id, state.project.path, request);
	}));

	ipcMain.handle("session:switch-to-plan", (event, payload: unknown) => guard<SessionResult>((error) => ({ ok: false, error }), () => {
		const state = senderWindow(event);
		const id = parseSessionId(payload);
		if (!state || !id) return { ok: false, error: REFUSED };
		return sessions.switchToPlan(state.id, id);
	}));

	ipcMain.handle("session:close", (event, payload: unknown) => guard<boolean>(() => false, () => {
		const state = senderWindow(event);
		const id = parseSessionId(payload);
		return state && id ? sessions.close(state.id, id) : false;
	}));

	// The chat view (ADR-0021): a session belongs to its window, and every payload has exact keys.
	ipcMain.handle("session:send", (event, payload: unknown) => guard<boolean>(() => false, () => {
		const state = senderWindow(event);
		const request = parseSend(payload);
		return state && request ? sessions.send(state.id, request.id, request.text) : false;
	}));

	ipcMain.on("session:stop", (event, payload: unknown) => {
		const state = senderWindow(event);
		const id = parseSessionId(payload);
		if (state && id) sessions.stop(state.id, id);
	});

	ipcMain.handle("session:answer", (event, payload: unknown) => guard<boolean>(() => false, () => {
		const state = senderWindow(event);
		const request = parseAnswer(payload);
		return state && request ? sessions.answer(state.id, request.id, request.questionId, request.answers) : false;
	}));

	// Sign-in (ADR-0021): the CLI's own status and login. A window gets only yes or no and cleaned
	// text lines, never a token, an email or an organisation (invariant 6).
	ipcMain.handle("auth:status", (event, payload: unknown) => guard<AuthStatus>(() => ({ signedIn: false }), () => {
		const state = senderWindow(event);
		const cli = parseAuthLogin(payload);
		return state && cli ? sessions.authStatus(cli) : { signedIn: false };
	}));

	ipcMain.handle("auth:login", (event, payload: unknown) => guard<LoginResult>((error) => ({ signedIn: false, error }), () => {
		const state = senderWindow(event);
		const cli = parseAuthLogin(payload);
		if (!state || !cli) return { signedIn: false, error: REFUSED };
		return sessions.login(cli, (text) => send(state.id, "auth:line", { cli, text }));
	}));

	ipcMain.handle("session:history", (event, payload: unknown) => guard<ChatEvent[] | null>(() => null, () => {
		const state = senderWindow(event);
		const id = parseSessionId(payload);
		return state && id ? sessions.history(state.id, id) : null;
	}));

	ipcMain.on("menu:new-session", (event) => {
		const state = senderWindow(event);
		if (!state) return;
		Menu.buildFromTemplate(NEW_SESSION_ITEMS.map(({ label, cli, mode }) => ({
			label,
			click: () => send(state.id, "menu:command", { type: "new-session", cli, mode } satisfies MenuCommand),
		}))).popup({ window: state.win });
	});

	// Saved state: always the sender window's own project. A refusal from the store is its message.
	const stored = async <T extends object>(event: IpcMainInvokeEvent, valid: boolean, work: (project: string) => StoreResult<T> | Promise<StoreResult<T>>): Promise<StoreResult<T>> => {
		const project = senderWindow(event)?.project?.path;
		if (!valid || project === undefined) return { ok: false, error: REFUSED };
		try {
			return await work(project);
		} catch (error) {
			if (!(error instanceof StoreError)) console.error(error);
			return { ok: false, error: error instanceof StoreError ? error.message : `Something went wrong: ${errorText(error)}` };
		}
	};

	ipcMain.handle("state:get", (event) => guard<ProjectStateView>((error) => ({ ...EMPTY_PROJECT_STATE, error }), () => {
		const state = senderWindow(event);
		return state ? projectState(state.project?.path) : { ...EMPTY_PROJECT_STATE, error: REFUSED };
	}));

	ipcMain.handle("plan:get", (event, payload: unknown) => {
		const id = parsePlanId(payload);
		return stored(event, id !== null, (project): PlanResult => {
			const read = store.getPlan(project, id!);
			// The one place the proposal leaves the main process for the window: the revision it led to, read by the user.
			const { builds: all } = store.snapshot(project);
			const build = all.find((b) => b.status === "active" && b.planChange?.revision === id);
			const change = build?.planChange;
			return { ok: true, ...read, ...(build && change ? { proposal: { build: build.id, reason: change.reason, text: change.proposal } } : {}) };
		});
	});

	ipcMain.handle("plan:diff", (event, payload: unknown) => {
		const id = parsePlanId(payload);
		return stored(event, id !== null, (project): DiffResult => {
			const plan = store.getPlan(project, id!);
			if (plan.plan.basedOn === undefined) return { ok: false, error: "This plan doesn't revise another plan." };
			const base = store.getPlan(project, plan.plan.basedOn);
			return { ok: true, base: base.plan, plan: plan.plan, sections: diffPlans(base.text, plan.text) };
		});
	});

	ipcMain.handle("plan:clear", (event, payload: unknown) => {
		const id = parsePlanId(payload);
		return stored(event, id !== null, (project): PlanChangeResult => ({ ok: true, plan: store.clearPlan(project, id!, "user") }));
	});

	ipcMain.handle("plan:restore", (event, payload: unknown) => {
		const id = parsePlanId(payload);
		return stored(event, id !== null, (project): PlanChangeResult => ({ ok: true, plan: store.restorePlan(project, id!, "user") }));
	});

	ipcMain.handle("thread:rename", (event, payload: unknown) => {
		const request = parseRename(payload);
		return stored(event, request !== null, (project): ThreadResult => ({ ok: true, thread: store.renameThread(project, request!.id, request!.title) }));
	});

	ipcMain.handle("thread:resume", (event, payload: unknown) => guard<SessionResult>((error) => ({ ok: false, error }), () => {
		const state = senderWindow(event);
		const id = parseSessionId(payload);
		const request = id === null ? null : { id };
		if (!state || !request) return { ok: false, error: REFUSED };
		if (!state.project) return { ok: false, error: "Open a project first." };
		let thread;
		try {
			thread = store.snapshot(state.project.path).threads.find((t) => t.id === request.id);
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
		if (!thread) return { ok: false, error: "That thread isn't saved in this project." };
		// A Build's thread opens through its Build, in its worktree, never as a Discuss or Plan session.
		if (thread.mode === "build") {
			if (thread.build === undefined) return { ok: false, error: "That thread has no Build." };
			return actions.resume(state.id, state.project.path, { buildId: thread.build });
		}
		return sessions.resume(state.id, state.project.path, thread);
	}));

	// Builds: always the sender window's own project, and only its Builds. `actions` asks the user in
	// a native dialog before it starts, merges or discards one, or saves the setup command.
	const build = async <R extends { ok: boolean }>(event: IpcMainInvokeEvent, valid: boolean, work: (state: WindowState, project: string) => Promise<R>): Promise<R | { ok: false; error: string }> => {
		const state = senderWindow(event);
		if (!state || !valid) return { ok: false, error: REFUSED };
		if (!state.project) return { ok: false, error: "Open a project first." };
		try {
			return await work(state, state.project.path);
		} catch (error) {
			console.error(error);
			return { ok: false, error: `Something went wrong: ${errorText(error)}` };
		}
	};

	ipcMain.handle("build:approve", (event, payload: unknown): Promise<ApproveResult> => {
		const request = parseBuildApprove(payload);
		return build(event, request !== null, (state, project) => actions.approve(state.id, project, request!));
	});

	ipcMain.handle("build:resume", (event, payload: unknown): Promise<SessionResult> => {
		const request = parseBuildResume(payload);
		return build(event, request !== null, (state, project) => actions.resume(state.id, project, request!));
	});

	ipcMain.handle("build:review", (event, payload: unknown): Promise<ReviewResult> => {
		const id = parseBuildId(payload);
		return build(event, id !== null, (_state, project) => actions.review(project, id!));
	});

	ipcMain.handle("build:request-changes", (event, payload: unknown): Promise<ChangesResult> => {
		const request = parseBuildChanges(payload);
		return build(event, request !== null, (state, project) => actions.requestChanges(state.id, project, request!));
	});

	ipcMain.handle("build:merge", (event, payload: unknown): Promise<MergeResult> => {
		const request = parseBuildMerge(payload);
		return build(event, request !== null, (state, project) => actions.merge(state.id, project, request!));
	});

	ipcMain.handle("build:discard", (event, payload: unknown): Promise<DiscardResult> => {
		const id = parseBuildId(payload);
		return build(event, id !== null, (state, project) => actions.discard(state.id, project, id!));
	});

	// A plan change (ADR-0018). Delivery and dismissal need no confirmation; the switch takes the native one in actions.ts.
	ipcMain.handle("build:deliver-plan-change", (event, payload: unknown): Promise<DeliverResult> => {
		const request = parseBuildResume(payload);
		return build(event, request !== null, (state, project) => actions.deliverPlanChange(state.id, project, request!));
	});

	ipcMain.handle("build:approve-revision", (event, payload: unknown): Promise<RevisionResult> => {
		const request = parseRevisionApprove(payload);
		return build(event, request !== null, (state, project) => actions.approveRevision(state.id, project, request!));
	});

	ipcMain.handle("build:dismiss-plan-change", (event, payload: unknown): Promise<DismissResult> => {
		const request = parseBuildResume(payload);
		return build(event, request !== null, (state, project) => actions.dismissPlanChange(state.id, project, request!));
	});

	// Docs setup: the window names nothing, not even a path; the action reads the project itself.
	ipcMain.handle("docs:init", async (event, payload: unknown): Promise<DocsInitResult> => {
		const result = await build(event, payload === undefined, (state, project) => actions.initDocs(state.id, project));
		const project = senderWindow(event)?.project?.path;
		if (project !== undefined) pushState(project);
		return result;
	});

	ipcMain.handle("setup-command:set", (event, payload: unknown): Promise<SetupCommandResult> => {
		const command = parseSetupCommand(payload);
		return build(event, command !== null, (state, project) => actions.setSetupCommand(state.id, project, command!));
	});

	// Row 43: the user's own MCP servers as names, CLIs and commands only (mcpServerViews), never env, args or headers.
	ipcMain.handle("mcp-servers:get", (event, payload: unknown): Promise<McpServersResult> => build(event, payload === undefined, async (_state, project) => {
		const { claude, codex } = await sessions.userMcpServers();
		return { ok: true, servers: mcpServerViews(claude, codex), allowed: store.snapshot(project).mcpAllowlist ?? [] };
	}));

	ipcMain.handle("mcp-servers:set", (event, payload: unknown): Promise<McpAllowlistResult> => {
		const names = parseMcpAllowlist(payload);
		return build(event, names !== null, (state, project) => actions.setMcpAllowlist(state.id, project, names!));
	});
}

function start(): void {
	// One instance, so the store and the socket have one writer. A second start focuses the first.
	if (!app.requestSingleInstanceLock()) {
		app.exit(0);
		return;
	}
	app.on("second-instance", () => {
		const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
		if (win) {
			if (win.isMinimized()) win.restore();
			win.focus();
		} else if (app.isReady()) {
			createWindow();
		}
	});

	app.on("web-contents-created", (_event, contents) => {
		contents.on("will-navigate", (event) => {
			if (!isAllowedNavigation(event.url, INDEX_URL)) event.preventDefault();
		});
		contents.on("will-attach-webview", (event) => event.preventDefault());
		contents.setWindowOpenHandler(() => ({ action: "deny" }));
	});

	registerIpc();

	// A packaged app started from the Dock or Finder gets launchd's short PATH, without the user's
	// own folders, where claude and codex usually are. So it reads the login shell's PATH once, before
	// the first window; Sessions, Builds and the setup command share process.env. `npm start` doesn't.
	const loginPath = app.isPackaged ? readLoginPath(loginShell(process.env), process.env) : undefined;

	void app.whenReady().then(async () => {
		const read = await loginPath;
		if (read && "path" in read) process.env.PATH = read.path;
		else if (read) loginPathNote = read.error;
		session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
		session.defaultSession.setPermissionCheckHandler(() => false);
		// Before any window: a session started without the channel would have tools that can't save.
		try {
			await channel.listen(SOCKET);
		} catch (error) {
			dialog.showErrorBox("Lokkit can't start", `Lokkit couldn't open its local channel for agents' tools: ${error instanceof Error ? error.message : String(error)}`);
			app.exit(1);
			return;
		}
		setAppMenu();
		createWindow();
		app.on("activate", () => {
			if (BrowserWindow.getAllWindows().length === 0) createWindow();
		});
	});

	// Focusing any Lokkit window clears the badge.
	app.on("browser-window-focus", () => notifier.focus());

	app.on("window-all-closed", () => {
		if (process.platform !== "darwin") app.quit();
	});

	// No orphan agents: end every session, then exit. Electron turns SIGINT and SIGTERM into a quit
	// too. app.exit, not a second app.quit: after a cancelled signal quit, app.quit stalls.
	let quitting = false;
	app.on("before-quit", (event) => {
		event.preventDefault();
		if (quitting) return;
		quitting = true;
		void sessions.closeAll().finally(() => channel.close()).finally(() => app.exit(0));
	});
}

// A debugging port is a network listener. SIGUSR1 opens Node's inspector on 127.0.0.1:9229 unless a
// listener takes the signal (review F7; checked with the built app, dev-workflow). M6's fuse ends it
// at build time.
process.on("SIGUSR1", () => {});
// Refuse to run if one was opened from the command line (--inspect*, --remote-debugging-port)
// rather than serve it.
if (inspector.url() !== undefined || app.commandLine.hasSwitch("remote-debugging-port")) {
	console.error("Lokkit won't run with a debugging port open: it opens no network listener.");
	app.exit(1);
} else {
	start();
}

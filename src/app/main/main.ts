/// <reference types="vite/client" />
// Electron main process. Loads the built renderer from disk: no dev server and no debugging port,
// so Lokkit opens no TCP or UDP listener (invariant 7). Every window's renderer is sandboxed, can't
// navigate or open windows, and gets no permissions. Every IPC message is checked: it must come from
// the app's own page, carry a valid payload, and touch only its own window's sessions (invariant 10).
import { app, BrowserWindow, dialog, ipcMain, Menu, session, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import inspector from "node:inspector";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import discussPrompt from "../prompts/discuss.md?raw";
import planTemplate from "../prompts/plan-template.md?raw";
import planBase from "../prompts/plan.md?raw";
import {
	checkProject, combinedPrompt, isAllowedNavigation, parseInput, parseResize, parseSessionId, parseStartRequest, planPrompt, windowOptions,
	type Cli, type MenuCommand, type Mode, type OpenProjectResult, type ProjectInfo, type SessionResult,
} from "./policy.ts";
import { Channel } from "./channel.ts";
import { Sessions, type TokenSession } from "./sessions.ts";
import { Store } from "./store.ts";
import { callTool } from "./tools.ts";

const PRELOAD = join(import.meta.dirname, "../preload/preload.cjs");
const INDEX = join(import.meta.dirname, "../renderer/index.html");
const INDEX_URL = pathToFileURL(INDEX).href;
// The MCP relay each session's CLI starts, on this same binary as Node (ELECTRON_RUN_AS_NODE=1).
const RELAY = join(import.meta.dirname, "mcp.js");
const USER_DATA = app.getPath("userData");
// Lokkit's only listener: a Unix socket in a 0700 folder (invariant 7).
const SOCKET = join(USER_DATA, "run", "mcp.sock");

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

const PLAN_PROMPT = planPrompt(planBase, planTemplate);
const sessions = new Sessions({
	prompts: { discuss: discussPrompt, plan: PLAN_PROMPT, combined: combinedPrompt(discussPrompt, PLAN_PROMPT) },
	env: process.env,
	events: {
		data: (owner, id, data) => send(owner, "session:data", { id, data }),
		exit: (owner, id, exitCode, signal) => send(owner, "session:exit", { id, exitCode, signal }),
		thread: (_owner, project, thread) => {
			try {
				store.upsertThread(project, thread);
			} catch (error) {
				// ponytail: logged only; the threads list (task 10) will show state errors.
				console.error(`lokkit: couldn't save a thread: ${error instanceof Error ? error.message : String(error)}`);
			}
		},
	},
	mcp: { command: process.execPath, args: [RELAY], socket: SOCKET },
});

// Saved plans, threads and notes. Only this process writes them; agents reach them only through the
// MCP tools, each acting for the session its token was issued to (invariant 1).
const store = new Store(join(USER_DATA, "projects"));
const channel = new Channel<TokenSession>({
	session: (token) => sessions.byToken(token),
	call: (session, tool, args) => callTool(store, session, tool, args),
	thread: (session, id) => sessions.codexThread(session.id, id),
});

function bindProject(state: WindowState, project: ProjectInfo): void {
	state.project = project;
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
	// A reload or a crashed renderer loses its terminals, so their sessions end. The project stays.
	win.webContents.on("did-start-navigation", (event) => {
		if (event.isMainFrame && !event.isSameDocument) void sessions.closeOwner(state.id, { final: false });
	});
	win.webContents.on("render-process-gone", () => void sessions.closeOwner(state.id, { final: false }));
	win.webContents.on("did-finish-load", () => send(state.id, "app:accessibility", app.accessibilitySupportEnabled));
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
// terminal. Commands go to the focused window, whose renderer acts on its own sessions.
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
				{ role: "close", label: "Close Window", accelerator: "Shift+CmdOrCtrl+W" },
			],
		},
		{ role: "editMenu" },
		{
			label: "Session",
			submenu: [
				{ label: "Switch to Plan", accelerator: "Shift+CmdOrCtrl+P", click: toFocused({ type: "switch-to-plan" }) },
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
				{ label: "Focus Session Tabs", accelerator: "F6", click: toFocused({ type: "focus-tabs" }) },
				{ type: "separator" },
				{ role: "toggleDevTools", accelerator: "Alt+CmdOrCtrl+I" },
			],
		},
		{ role: "windowMenu" },
	]));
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
		const request = parseResize(payload);
		if (!state || !request) return { ok: false, error: REFUSED };
		return sessions.switchToPlan(state.id, request.id, request.cols, request.rows);
	}));

	ipcMain.handle("session:close", (event, payload: unknown) => guard<boolean>(() => false, () => {
		const state = senderWindow(event);
		const id = parseSessionId(payload);
		return state && id ? sessions.close(state.id, id) : false;
	}));

	ipcMain.on("session:write", (event, payload: unknown) => {
		const state = senderWindow(event);
		const input = parseInput(payload);
		if (state && input) sessions.write(state.id, input.id, input.data);
	});

	ipcMain.on("session:resize", (event, payload: unknown) => {
		const state = senderWindow(event);
		const size = parseResize(payload);
		if (state && size) sessions.resize(state.id, size.id, size.cols, size.rows);
	});

	ipcMain.on("menu:new-session", (event) => {
		const state = senderWindow(event);
		if (!state) return;
		Menu.buildFromTemplate(NEW_SESSION_ITEMS.map(({ label, cli, mode }) => ({
			label,
			click: () => send(state.id, "menu:command", { type: "new-session", cli, mode } satisfies MenuCommand),
		}))).popup({ window: state.win });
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

	void app.whenReady().then(async () => {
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

	app.on("accessibility-support-changed", (_event, enabled) => {
		for (const id of windows.keys()) send(id, "app:accessibility", enabled);
	});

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

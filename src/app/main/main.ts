/// <reference types="vite/client" />
// Electron main process. Loads the built renderer from disk: no dev server and no debugging port,
// so Lokkit opens no TCP or UDP listener (invariant 7). Every window's renderer is sandboxed, can't
// navigate or open windows, and gets no permissions. Every IPC message is checked: it must come from
// the app's own page, carry a valid payload, and touch only its own window's sessions (invariant 10).
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, Notification, session, shell, webContents, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { spawn } from "node:child_process";
import { lstat, open, realpath, stat } from "node:fs/promises";
import inspector from "node:inspector";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
	ATTACHMENT_LIMITS, imageInfo, isAttachmentPath, loginShell, CONFIRM_BUTTON, confirmOptions, isAllowedNavigation, parseSwitchMenu, parseThumb, refused, REFUSED, switchMenuItems, WINDOW_METHODS, windowOptions, withoutTelemetry,
	type AttachmentKind, type Cli, type Confirmation, type MenuCommand, type OpenProjectResult, type ProjectInfo, type WindowMethod,
} from "./policy.ts";
import { parseCopy } from "./copy.ts";
import { Notifier } from "./notify.ts";
import { Opening, type RecentProjects } from "./opening.ts";
import { Peer, processPort } from "./rpc.ts";
import type { Orphan } from "./store.ts";
// ponytail: readLoginPath lives in sessions.ts, so its chunk (and the Agent SDK it imports) still loads
// in this process, as before M8a. Moving readLoginPath out of sessions.ts would drop it.
import { readLoginPath } from "./sessions.ts";

const PRELOAD = join(import.meta.dirname, "../preload/preload.cjs");
const INDEX = join(import.meta.dirname, "../renderer/index.html");
const INDEX_URL = pathToFileURL(INDEX).href;
// The server process (M8a): the store, sessions, Builds, git and the relays' socket. Started on this
// same binary as Node, with a private IPC channel and no listener (invariant 7).
const SERVER = join(import.meta.dirname, "server.js");
const USER_DATA = app.getPath("userData");


interface WindowState {
	id: number;
	win: BrowserWindow;
	/** One project per window, opened by opening.ts. The page never names a path: a saved project goes by its key, a drop through the preload. */
	project: ProjectInfo | null;
}

const windows = new Map<number, WindowState>();

function send(owner: number, channel: string, payload: unknown): void {
	const state = windows.get(owner);
	if (state && !state.win.isDestroyed()) state.win.webContents.send(channel, payload);
}

// Why the login shell's PATH couldn't be read at start, if it couldn't (packaged app only). The server
// adds it to a "not found" message, so the user knows which PATH was searched.
let loginPathNote: string | undefined;

// The server process and its end of the channel, once started. Every window request goes through it.
let server: Peer | undefined;
// Set when the app quits, so the server's exit then is expected.
let quitting = false;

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

/** A notification's click: only shows and focuses the project's window, or the first window. */
function showProject(project: string): void {
	const win = [...windows.values()].find((w) => w.project?.path === project)?.win ?? BrowserWindow.getAllWindows()[0];
	if (!win || win.isDestroyed()) return;
	if (win.isMinimized()) win.restore();
	win.show();
	win.focus();
}

/** A native dialog on the owner's window. True only when the user picks the confirm button. */
async function confirm(owner: number, confirmation: Confirmation): Promise<boolean> {
	const state = windows.get(owner);
	if (!state || state.win.isDestroyed()) return false;
	const { response } = await dialog.showMessageBox(state.win, confirmOptions(confirmation));
	return response === CONFIRM_BUTTON && !state.win.isDestroyed();
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Starts the server and opens Lokkit's state there. Resolves with the reason it couldn't, or undefined.
 * Called after the single-instance lock, so one app instance has one server: the store's one writer.
 */
async function startServer(): Promise<string | undefined> {
	// Its environment is this process's, PATH included, without NODE_OPTIONS, which could open an inspector,
	// and with OpenUI's telemetry off (M8c): the server parses proposal cards with @openuidev/lang-core.
	const env: Record<string, string | undefined> = withoutTelemetry({ ...process.env, ELECTRON_RUN_AS_NODE: "1" });
	delete env.NODE_OPTIONS;
	// No execArgv: nothing like --inspect reaches it. Messages go over the IPC channel (fd 3), never stdout.
	const child = spawn(process.execPath, [SERVER], { env, stdio: ["ignore", "inherit", "inherit", "ipc"], serialization: "advanced" });
	const peer = new Peer(processPort(child));
	server = peer;
	// Events for a window: only the window that owns the session, or that shows the project.
	peer.on("session:event", (payload) => {
		const { owner, id, event } = payload as { owner: number; id: string; event: unknown };
		send(owner, "session:event", { id, event });
	});
	peer.on("session:exit", (payload) => {
		const { owner, id, exitCode } = payload as { owner: number; id: string; exitCode: number | null };
		send(owner, "session:exit", { id, exitCode });
	});
	// M9a: a planner Home handed off to, for the window that owns Home.
	peer.on("session:opened", (payload) => {
		const { owner, session } = payload as { owner: number; session: unknown };
		send(owner, "session:opened", session);
	});
	peer.on("auth:line", (payload) => {
		const { owner, cli, text } = payload as { owner: number; cli: Cli; text: string };
		send(owner, "auth:line", { cli, text });
	});
	peer.on("state:changed", (payload) => {
		const { project, state } = payload as { project: string; state: unknown };
		for (const w of windows.values()) if (w.project?.path === project) send(w.id, "state:changed", state);
	});
	// A Build or (M9b) planner event, as Lokkit's own text: only for a project open in a window.
	peer.on("notify", (payload) => {
		const { project, body } = payload as { project: string; body: string };
		if (![...windows.values()].some((w) => w.project?.path === project)) return;
		notifier.post(body, () => showProject(project), project);
	});
	// The server asks; the user answers here, in a native dialog (invariants 1 and 10).
	peer.handle("confirm", (params) => {
		const { owner, confirmation } = params as { owner: number; confirmation: Confirmation };
		return confirm(owner, confirmation);
	});
	// The server gone, or never started: the app can't work without it.
	const lost = (why: string) => {
		if (quitting) return;
		quitting = true;
		dialog.showErrorBox("Lokkit has to quit", `Lokkit's server process ${why}. Your saved plans, threads and Builds are kept.`);
		app.exit(1);
	};
	child.on("error", (error) => lost(`couldn't run: ${errorText(error)}`));
	child.on("exit", (code, signal) => lost(`ended unexpectedly (${signal ?? `exit code ${code}`})`));
	try {
		const result = await peer.request("init", { userData: USER_DATA, packaged: app.isPackaged, ...(loginPathNote !== undefined ? { pathNote: loginPathNote } : {}) }) as { ok: boolean; error?: string };
		return result.ok ? undefined : result.error ?? "the server refused to start";
	} catch (error) {
		return errorText(error);
	}
}

/** Passes a window's request to the server, with the owner and project from this window's state, never from the payload. */
function forward(method: WindowMethod, event: IpcMainEvent | IpcMainInvokeEvent, payload: unknown): Promise<unknown> {
	const state = senderWindow(event);
	if (!state || !server || server.closed) return Promise.resolve(refused(method));
	return server.request(method, { owner: state.id, project: state.project?.path, payload }).catch((error) => {
		console.error(error);
		return refused(method);
	});
}

/** A window closed or reloaded: the server ends its sessions. */
function ownerClosed(owner: number, final: boolean): void {
	void server?.request("owner:closed", { owner, final }).catch(() => {});
}

function bindProject(state: WindowState, project: ProjectInfo): void {
	state.project = project;
	state.win.setTitle(`${project.name} — Lokkit`);
	void opening.remember(project);
}

function createWindow(project?: ProjectInfo): void {
	const win = new BrowserWindow(windowOptions(PRELOAD));
	const state: WindowState = { id: win.id, win, project: null };
	windows.set(state.id, state);
	if (project) bindProject(state, project);
	// Keep the title main sets, not the page's <title>.
	win.on("page-title-updated", (event) => event.preventDefault());
	win.once("ready-to-show", () => win.show());
	// A reload or a crashed renderer loses its chats, so their sessions end. The project stays.
	win.webContents.on("did-start-navigation", (event) => {
		if (event.isMainFrame && !event.isSameDocument) ownerClosed(state.id, false);
	});
	win.webContents.on("render-process-gone", () => ownerClosed(state.id, false));
	win.on("closed", () => {
		windows.delete(state.id);
		// M9c: a closed project window's return is forgotten, unless another window still has the project.
		const path = state.project?.path;
		if (path !== undefined && ![...windows.values()].some((w) => w.project?.path === path)) notifier.forget(path);
		ownerClosed(state.id, true);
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

// How a window gets its project: opening.ts holds the rules, and these are its windows, dialogs and requests.
const opening = new Opening<WindowState>({
	tabs: () => windows.values(),
	gone: (state) => state.win.isDestroyed(),
	focus: (state) => state.win.focus(),
	bind: bindProject,
	create: createWindow,
	// ponytail: until the window holds tabs (plan task 5), the empty window whose project opened elsewhere closes.
	remove: (state) => state.win.close(),
	pickFolder: async (state, title) => {
		const choice = await dialog.showOpenDialog(state.win, { title, properties: ["openDirectory"] });
		return choice.canceled || choice.filePaths.length !== 1 ? undefined : choice.filePaths[0];
	},
	confirm: (state, confirmation) => confirm(state.id, confirmation),
	request: (method, params) => server!.request(method, params),
});

// Every action has a menu path with an accelerator, so the keyboard can always leave a focused
// field. Commands go to the focused window, whose renderer acts on its own sessions.
function setAppMenu(): void {
	const toFocused = (command: MenuCommand) => () => {
		const win = BrowserWindow.getFocusedWindow();
		if (win) send(win.id, "menu:command", command);
		else if (command.type === "open-project") createWindow();
	};
	// The page undoes in its focused field; outside a window's page (the developer tools), the browser does.
	const editStep = (way: "undo" | "redo") => () => {
		const focused = webContents.getFocusedWebContents();
		if (!focused || [...windows.values()].some((w) => w.win.webContents === focused)) toFocused({ type: way })();
		else focused[way]();
	};
	Menu.setApplicationMenu(Menu.buildFromTemplate([
		{ role: "appMenu" },
		{
			label: "File",
			submenu: [
				{ label: "Open Project…", accelerator: "CmdOrCtrl+O", click: toFocused({ type: "open-project" }) },
				{ label: "New Session", accelerator: "CmdOrCtrl+T", click: toFocused({ type: "new-conversation" }) },
				// M11a: the active Composer opens the native dialog (attachment:pick), so a drop has a keyboard path.
				{ label: "Attach Files…", accelerator: "Shift+CmdOrCtrl+A", click: toFocused({ type: "attach" }) },
				// M11c: the user's snippets; Save as Snippet… opens the editor with the active Composer's text.
				{ label: "Snippets…", click: toFocused({ type: "snippets" }) },
				{ label: "Save as Snippet…", accelerator: "Alt+CmdOrCtrl+S", click: toFocused({ type: "save-snippet" }) },
				{ type: "separator" },
				{ label: "Build Setup Command…", click: toFocused({ type: "setup-command" }) },
				{ label: "MCP Servers…", click: toFocused({ type: "mcp-servers" }) },
				{ label: "Defaults…", click: toFocused({ type: "defaults" }) },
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
		{
			// Electron's own Edit menu, but for Undo and Redo: its roles undo the browser's history, and the Composer keeps its own (L16).
			label: "Edit",
			submenu: [
				{ label: "Undo", accelerator: "CmdOrCtrl+Z", click: editStep("undo") },
				{ label: "Redo", accelerator: "Shift+CmdOrCtrl+Z", click: editStep("redo") },
				{ type: "separator" },
				{ role: "cut" },
				{ role: "copy" },
				{ role: "paste" },
				{ role: "pasteAndMatchStyle" },
				{ role: "delete" },
				{ role: "selectAll" },
				{ type: "separator" },
				{ label: "Speech", submenu: [{ role: "startSpeaking" }, { role: "stopSpeaking" }] },
			],
		},
		{
			label: "Session",
			submenu: [
				{ label: "Switch to Claude Code", click: toFocused({ type: "switch", cli: "claude" }) },
				{ label: "Switch to Codex", click: toFocused({ type: "switch", cli: "codex" }) },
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
				{ label: "Show or Hide Plans and Notes", accelerator: "Alt+CmdOrCtrl+2", click: toFocused({ type: "toggle-plans" }) },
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
	const listed = await opening.orphans();
	if (!listed.ok) {
		await dialog.showMessageBox(win, { type: "error", message: "Lokkit can't list moved projects.", detail: listed.error });
		return;
	}
	const { orphans } = listed;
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
	if (!state.project || state.win.isDestroyed()) return;
	const moved = await opening.relink(state, orphan, state.project);
	if (moved === "canceled" || moved.ok || state.win.isDestroyed()) return;
	await dialog.showMessageBox(state.win, { type: "error", message: "Lokkit couldn't re-link that project.", detail: moved.error });
}

/** M11a: a file's first bytes, enough for imageInfo to say whether it's an image. */
async function headerOf(path: string): Promise<Buffer> {
	const file = await open(path, "r");
	try {
		const header = Buffer.alloc(64);
		return header.subarray(0, (await file.read(header, 0, header.length, 0)).bytesRead);
	} finally {
		await file.close();
	}
}

/** M11a: a picked path's kind, for its pill: a folder, an image by its own bytes, else a file. */
async function kindOf(path: string): Promise<AttachmentKind> {
	try {
		if ((await stat(path)).isDirectory()) return "folder";
		return imageInfo(await headerOf(path)) ? "image" : "file";
	} catch {
		return "file";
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
		return state ? opening.pick(state) : { status: "error", error: REFUSED };
	}));

	// The open screen: the saved projects, opening one by its key or a dropped folder, and locating a moved one. Answered here, not
	// through WINDOW_METHODS: the window has no project yet. opening.ts checks each payload.
	ipcMain.handle("project:recent", (event, payload: unknown) => guard<RecentProjects>((error) => ({ projects: [], error }), () => {
		const state = senderWindow(event);
		return state ? opening.recent(state, payload) : { projects: [], error: REFUSED };
	}));

	ipcMain.handle("project:open-recent", (event, payload: unknown) => guard<OpenProjectResult>((error) => ({ status: "error", error }), () => {
		const state = senderWindow(event);
		return state ? opening.openRecent(state, payload) : { status: "error", error: REFUSED };
	}));

	ipcMain.handle("project:open-dropped", (event, payload: unknown) => guard<OpenProjectResult>((error) => ({ status: "error", error }), () => {
		const state = senderWindow(event);
		return state ? opening.openDropped(state, payload) : { status: "error", error: REFUSED };
	}));

	ipcMain.handle("project:locate", (event, payload: unknown) => guard<OpenProjectResult>((error) => ({ status: "error", error }), () => {
		const state = senderWindow(event);
		return state ? opening.locate(state, payload) : { status: "error", error: REFUSED };
	}));

	// From the git note: opens the top folder of this window's project's repository, in its own window.
	ipcMain.handle("project:open-top", (event, payload: unknown) => guard<OpenProjectResult>((error) => ({ status: "error", error }), () => {
		const state = senderWindow(event);
		return state ? opening.openTop(state, payload) : { status: "error", error: REFUSED };
	}));

	ipcMain.handle("project:get", (event) => guard<ProjectInfo | null>(() => null, () => senderWindow(event)?.project ?? null));

	// M11a (ADR-0033): files and folders to attach, picked in a native dialog. The paths go back to the
	// window, which sends them with its message; the server reads them then. Answered here, never forwarded.
	ipcMain.handle("attachment:pick", (event) => guard<{ path: string; kind: AttachmentKind }[]>(() => [], async () => {
		const state = senderWindow(event);
		if (!state) return [];
		const choice = await dialog.showOpenDialog(state.win, { title: "Attach Files", buttonLabel: "Attach", properties: ["openFile", "openDirectory", "multiSelections"] });
		if (choice.canceled || state.win.isDestroyed()) return [];
		const paths = choice.filePaths.filter(isAttachmentPath).slice(0, ATTACHMENT_LIMITS.count);
		// Each one's kind, for its pill's words only: the server reads them again at send.
		return Promise.all(paths.map(async (path) => ({ path, kind: await kindOf(path) })));
	}));

	// M11a: an attached image's thumbnail, as a data: URL the CSP already allows, or null. Only for a
	// file whose own bytes are an image: never a file's icon or preview, and never the full image.
	ipcMain.handle("attachment:thumb", (event, payload: unknown) => guard<string | null>(() => null, async () => {
		const request = parseThumb(payload);
		if (!senderWindow(event) || !request) return null;
		const header = await headerOf(request.path);
		if (!imageInfo(header)) return null;
		const side = request.size === "pill" ? 56 : 640;
		const thumb = await nativeImage.createThumbnailFromPath(request.path, { width: side, height: side });
		// toPNG, not toDataURL: macOS answers an image labelled with the square asked for, and toDataURL
		// squashes it into that; toPNG keeps the thumbnail's own shape (L18).
		return thumb.isEmpty() ? null : `data:image/png;base64,${thumb.toPNG().toString("base64")}`;
	}));

	// M11c: Show in Finder for the snippets folder, answered here: no payload, the one folder Lokkit
	// keeps snippets in, only a real folder (never a link), opened in Finder, never run.
	ipcMain.handle("snippets:reveal", (event, payload: unknown) => guard<{ ok: true } | { ok: false; error: string }>((error) => ({ ok: false, error }), async () => {
		if (!senderWindow(event) || payload !== undefined) return { ok: false, error: REFUSED };
		const folder = join(await realpath(USER_DATA), "snippets");
		const info = await lstat(folder).catch(() => undefined);
		if (!info?.isDirectory()) return { ok: false, error: "The snippets folder isn't there yet. Save a snippet first." };
		const failed = await shell.openPath(folder);
		return failed ? { ok: false, error: "Finder couldn't open the snippets folder." } : { ok: true };
	}));

	// A command Lokkit shows, copied by its name: web permissions stay refused, and the page never sends the text.
	ipcMain.handle("copy:command", (event, payload: unknown) => guard<boolean>(() => false, async () => {
		const text = parseCopy(payload);
		if (!senderWindow(event) || text === null) return false;
		await clipboard.writeText(text);
		return true;
	}));

	// Every other window request goes to the server, which checks its payload with policy.ts's parser
	// and acts for this window's id and project only. The sender is checked here first (invariant 10).
	for (const method of WINDOW_METHODS) {
		// Stop has no answer.
		if (method === "session:stop") ipcMain.on(method, (event, payload: unknown) => void forward(method, event, payload));
		else ipcMain.handle(method, (event, payload: unknown) => forward(method, event, payload));
	}

	// M8b: the Switch… button's native menu. The payload picks the labels only; a choice is a menu command,
	// which the window sends as session:switch, and the server decides whether it may.
	ipcMain.on("menu:switch", (event, payload: unknown) => {
		const state = senderWindow(event);
		const session = parseSwitchMenu(payload);
		if (!state || !session) return;
		const items = switchMenuItems(session.cli, session.mode);
		if (!items.length) return;
		Menu.buildFromTemplate(items.map(({ label, command }) => ({ label, click: () => send(state.id, "menu:command", command) }))).popup({ window: state.win });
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
	// own folders, where claude and codex usually are. So it reads the login shell's PATH before the first
	// window; the server inherits it, for Sessions, Builds and the setup command, and reads it again itself on
	// Check again (api.ts). `npm start` doesn't.
	const loginPath = app.isPackaged ? readLoginPath(loginShell(process.env), process.env) : undefined;

	void app.whenReady().then(async () => {
		const read = await loginPath;
		if (read && "path" in read) process.env.PATH = read.path;
		else if (read) loginPathNote = read.error;
		session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
		session.defaultSession.setPermissionCheckHandler(() => false);
		// Before any window: the server opens the store and the channel for agents' tools. Only after the
		// single-instance lock above, so the store has one writer.
		const failed = await startServer();
		if (failed !== undefined) {
			// Already told, if the server ended.
			if (quitting) return;
			quitting = true;
			dialog.showErrorBox("Lokkit can't start", `Lokkit couldn't open its local channel for agents' tools: ${failed}`);
			app.exit(1);
			return;
		}
		setAppMenu();
		// Only this first window reopens the last project; its agents start only when the user sends (invariant 1).
		createWindow(await opening.last());
		app.on("activate", () => {
			if (BrowserWindow.getAllWindows().length === 0) createWindow();
		});
	});

	// Focusing any Lokkit window clears the badge.
	app.on("browser-window-focus", (_event, win) => {
		const state = windows.get(win.id);
		// The project to reopen is the one last looked at. Not while quitting: windows closing pass the focus on.
		if (state?.project && !quitting) void opening.remember(state.project);
		// M9c: a return to this project after it changed while Lokkit was in the background.
		const awayMs = notifier.focus(state?.project?.path);
		if (state && awayMs !== undefined) send(state.id, "menu:command", { type: "returned", awayMs } satisfies MenuCommand);
	});
	app.on("browser-window-blur", () => {
		notifier.blur();
	});

	app.on("window-all-closed", () => {
		if (process.platform !== "darwin") app.quit();
	});

	// No orphan agents: the server ends every session and closes its socket, then the app exits.
	// Electron turns SIGINT and SIGTERM into a quit too. app.exit, not a second app.quit: after a
	// cancelled signal quit, app.quit stalls.
	app.on("before-quit", (event) => {
		event.preventDefault();
		if (quitting) return;
		quitting = true;
		void (server && !server.closed ? server.request("shutdown") : Promise.resolve()).catch(() => {}).finally(() => app.exit(0));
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

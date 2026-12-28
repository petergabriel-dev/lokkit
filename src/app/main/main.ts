/// <reference types="vite/client" />
// Electron main process. Loads the built renderer from disk: no dev server and no debugging port,
// so Lokkit opens no TCP or UDP listener (invariant 7). One window: its own page is the strip, and each
// project is its own view under it (tabs.ts). Every page is sandboxed, can load only its own URL, can't
// open windows, and gets no permissions. Every IPC message is checked: a project request must come from a
// tab's own page, carry a valid payload, and touch only that tab's sessions; a strip request only from the
// strip (invariant 10).
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerSaveBlocker, safeStorage, session, shell, WebContentsView, webContents, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { spawn } from "node:child_process";
import { lstat, open, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import inspector from "node:inspector";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
	ATTACHMENT_LIMITS, imageInfo, isAttachmentPath, loginShell, CONFIRM_BUTTON, confirmOptions, decryptSecret, encryptSecret, isAllowedNavigation, OUTSIDE_LINKS, parseNoteAction, parseOutsideLink, parseSwitchMenu, parseTabId, parseTabReport, parseThumb, refused, REFUSED, signInAddress, STRIP_HEIGHT, switchMenuItems,
	START_SETTINGS, viewOptions, WINDOW_METHODS, windowOptions, withoutTelemetry,
	type AppSettings, type AttachmentKind, type Cli, type Confirmation, type MenuCommand, type OpenProjectResult, type ProjectInfo, type WindowMethod,
} from "./policy.ts";
import { parseCopy } from "./copy.ts";
import type { InitResult } from "./api.ts";
import { Notifier, SWITCH_OF, type NotifyEvent } from "./notify.ts";
import { Opening, type RecentProjects } from "./opening.ts";
import { Peer, processPort } from "./rpc.ts";
import type { Orphan, RecentProject } from "./store.ts";
import { fromRecent, KeepAwake, QUIET, tabLabel, Tabs, type NoteKind, type Recent, type Tab } from "./tabs.ts";
import type { OverlayView, TabsView } from "../preload/strip.ts";
// ponytail: readLoginPath lives in sessions.ts, so its chunk (and the Agent SDK it imports) still loads
// in this process, as before M8a. Moving readLoginPath out of sessions.ts would drop it.
import { readLoginPath } from "./sessions.ts";

const PRELOAD = join(import.meta.dirname, "../preload/preload.cjs");
const INDEX = join(import.meta.dirname, "../renderer/index.html");
const INDEX_URL = pathToFileURL(INDEX).href;
// The window's own page: the strip, with its own preload and no project channel.
const STRIP_PRELOAD = join(import.meta.dirname, "../preload/strip.cjs");
const STRIP = join(import.meta.dirname, "../renderer/strip.html");
const STRIP_URL = pathToFileURL(STRIP).href;
// The server process (M8a): the store, sessions, Builds, git and the relays' socket. Started on this
// same binary as Node, with a private IPC channel and no listener (invariant 7).
const SERVER = join(import.meta.dirname, "server.js");
const USER_DATA = app.getPath("userData");


/** A project's tab: its view, and its project, opened by opening.ts. The page never names a path: a saved project goes by its key, a drop through the preload. */
type ProjectTab = Tab<WebContentsView>;

// The one window, while it exists.
let win: BrowserWindow | undefined;
// Each tab's id is its owner for the server, and comes from a counter that is never reused. Closing a tab hides it;
// only Stop, a reload, a crash or Quit end its sessions.
const tabs = new Tabs<WebContentsView>({
	createView,
	contentsId: (view) => view.webContents.id,
	ownerClosed,
	forget: (path) => notifier.forget(path),
	closeSettings: (id) => send(id, "menu:command", { type: "close-settings" } satisfies MenuCommand),
	closeView: (view) => {
		live()?.contentView.removeChildView(view);
		if (!view.webContents.isDestroyed()) view.webContents.close();
	},
});

const live = (): BrowserWindow | undefined => (win && !win.isDestroyed() ? win : undefined);

// The list of projects or the note after a close: a see-through view over the project, on the strip page with the strip's
// preload (strip.html#overlay). It exists only while one is open. `note`: the closed tab the note is about. `recents`: the
// server's, read once when the list opens.
let overlay: { view: WebContentsView; note?: number; model: OverlayView; recents: Recent[] } | undefined;
/** A window under this tall shows one Recent row. */
const SHORT_WINDOW = 700;

function send(owner: number, channel: string, payload: unknown): void {
	const tab = tabs.get(owner);
	if (tab && !tab.view.webContents.isDestroyed()) tab.view.webContents.send(channel, payload);
}

// Why the login shell's PATH couldn't be read at start, if it couldn't (packaged app only). The server
// adds it to a "not found" message, so the user knows which PATH was searched.
let loginPathNote: string | undefined;

// The server process and its end of the channel, once started. Every window request goes through it.
let server: Peer | undefined;
// Set when the app quits, so the server's exit then is expected.
let quitting = false;

// The whole app's settings, as the server last said: from its start, before the first window, and after each change.
let settings: Readonly<AppSettings> = START_SETTINGS;
// The screen can still turn off, and closing the lid sleeps the Mac as usual.
const awake = new KeepAwake({ start: () => powerSaveBlocker.start("prevent-app-suspension"), stop: (id) => void powerSaveBlocker.stop(id) });
const updateAwake = () => awake.update(settings.keepAwake && tabs.working() && !quitting);

/** Every page follows the theme at once: tokens.css reads prefers-color-scheme. */
function applySettings(next: AppSettings): void {
	settings = next;
	nativeTheme.themeSource = next.appearance;
	updateAwake();
}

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

/** A notification's click: selects the project's tab and shows the window. */
function showProject(project: string): void {
	const shown = live();
	if (!shown) return;
	const tab = tabs.byProject(project);
	if (tab) selectTab(tab);
	if (shown.isMinimized()) shown.restore();
	shown.show();
	shown.focus();
}

/** A native dialog on the window, for the owner's tab, which is selected first. True only when the user picks the confirm button. */
async function confirm(owner: number, confirmation: Confirmation): Promise<boolean> {
	const tab = tabs.get(owner);
	const shown = live();
	if (!tab || !shown) return false;
	// A hidden project's question: its tab is selected and the window shown, so the user sees what they confirm.
	selectTab(tab);
	if (!shown.isVisible()) shown.show();
	const { response } = await dialog.showMessageBox(shown, confirmOptions(confirmation));
	return response === CONFIRM_BUTTON && !shown.isDestroyed() && tabs.get(owner) === tab;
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
	// Events for a tab: only the tab that owns the session, or that has the project, open or closed.
	peer.on("session:event", (payload) => {
		const { owner, id, event } = payload as { owner: number; id: string; event: unknown };
		send(owner, "session:event", { id, event });
	});
	peer.on("session:exit", (payload) => {
		const { owner, id, exitCode } = payload as { owner: number; id: string; exitCode: number | null };
		send(owner, "session:exit", { id, exitCode });
	});
	// M9a: a planner Home handed off to, for the tab that owns Home.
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
		for (const tab of tabs.all()) if (tab.project?.path === project) send(tab.id, "state:changed", state);
	});
	// The whole app's settings changed: every tab shows them, whatever its project.
	peer.on("settings:changed", (settings) => {
		applySettings(settings as AppSettings);
		for (const tab of tabs.all()) send(tab.id, "settings:changed", settings);
	});
	// A Build or (M9b) planner event, as Lokkit's own text: only for a project in a tab, open or closed.
	peer.on("notify", (payload) => {
		const { project, kind, body } = payload as NotifyEvent;
		if (!tabs.byProject(project)) return;
		notifier.post(body, () => showProject(project), project, settings.quiet.includes(SWITCH_OF[kind]));
	});
	// The server asks; the user answers here, in a native dialog on the one window, its tab selected (invariants 1 and 10).
	peer.handle("confirm", (params) => {
		const { owner, confirmation } = params as { owner: number; confirmation: Confirmation };
		return confirm(owner, confirmation);
	});
	// A key the user typed for a server they added: encrypted for the server to keep, or read back for a launch. Only the
	// server can ask: no page's request reaches this channel by name (rule 6).
	peer.handle("secret:encrypt", (text) => encryptSecret(safeStorage, text));
	peer.handle("secret:decrypt", (encrypted) => decryptSecret(safeStorage, encrypted));
	// A server's sign-in page, from the agent's CLI by way of the server process: never from a page, and never logged.
	peer.handle("signin:open", async (value) => {
		const address = signInAddress(value);
		if (address === undefined) return false;
		return shell.openExternal(address).then(() => true, () => false);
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
		const result = await peer.request("init", { userData: USER_DATA, packaged: app.isPackaged, ...(loginPathNote !== undefined ? { pathNote: loginPathNote } : {}) }) as InitResult;
		if (!result.ok) return result.error;
		applySettings(result.settings);
		return undefined;
	} catch (error) {
		return errorText(error);
	}
}

/** Passes a tab's request to the server, with the owner and project from this tab's state, never from the payload. */
function forward(method: WindowMethod, event: IpcMainEvent | IpcMainInvokeEvent, payload: unknown): Promise<unknown> {
	const tab = senderTab(event);
	if (!tab || !server || server.closed) return Promise.resolve(refused(method));
	return server.request(method, { owner: tab.id, project: tab.project?.path, payload }).catch((error) => {
		console.error(error);
		return refused(method);
	});
}

/** A tab closed or reloaded: the server ends its sessions. */
function ownerClosed(owner: number, final: boolean): void {
	void server?.request("owner:closed", { owner, final }).catch(() => {});
}

/** What the strip draws: the open tabs in order, each with its state (tabs.ts decides), and the closed ones' counts. */
function tabsView(announce?: string): TabsView {
	const selected = tabs.selected();
	const closed = tabs.all().filter((tab) => !tab.open).map((tab) => tabs.state(tab));
	return {
		tabs: tabs.strip().map((tab) => {
			const state = tabs.state(tab);
			return {
				id: tab.id, name: tabLabel(tab), project: tab.project !== null, selected: tab === selected, mark: tab.report.working ? "ring" : "folder",
				state: state === "working" ? "" : state, back: tabs.takeBack(tab),
			};
		}),
		closed: { needs: closed.filter((state) => state === "needs").length, working: closed.filter((state) => state === "working").length },
		fullScreen: live()?.isFullScreen() ?? false,
		welcome: selected?.report.welcome ?? false,
		settings: selected?.report.settings ?? false,
		listOpen: !!overlay && overlay.note === undefined,
		...(announce ? { announce } : {}),
	};
}

/** Sends the strip its tabs, never moving the focus: a tab that comes back doesn't take it (D1). */
function sendStrip(announce?: string): void {
	// Every change to a tab's state comes here.
	updateAwake();
	const shown = live();
	if (shown && !shown.webContents.isDestroyed()) shown.webContents.send("tabs:view", tabsView(announce));
	// An open list follows the tabs: a Stop, a close or a return shows there at once.
	if (overlay && overlay.note === undefined) showOverlay({ list: tabs.list(overlay.recents, Date.now()), short: isShort() });
}

const isShort = (): boolean => (live()?.getContentSize()[1] ?? 0) < SHORT_WINDOW;

/** The area under the strip, which the selected view and the overlay fill. */
function underStrip(): Electron.Rectangle {
	const [width = 0, height = 0] = live()?.getContentSize() ?? [];
	return { x: 0, y: STRIP_HEIGHT, width, height: Math.max(0, height - STRIP_HEIGHT) };
}

/** Opens the overlay with the list or the note, or sends it the new one. Hidden until its page loads, so its field never flashes. */
function showOverlay(model: OverlayView, recents: Recent[] = overlay?.recents ?? [], note?: number): void {
	const shown = live();
	if (!shown) return;
	if (overlay) {
		Object.assign(overlay, { model, recents, note });
		if (!overlay.view.webContents.isLoading()) overlay.view.webContents.send("tabs:view", model);
		return;
	}
	const view = new WebContentsView(viewOptions(STRIP_PRELOAD));
	view.setBackgroundColor("#00000000");
	view.setVisible(false);
	overlay = { view, model, recents, note };
	const contents = view.webContents;
	contents.on("did-finish-load", () => {
		if (overlay?.view !== view) return;
		contents.send("tabs:view", overlay.model);
		view.setBounds(underStrip());
		view.setVisible(true);
		contents.focus();
	});
	contents.on("render-process-gone", () => {
		if (overlay?.view === view) closeOverlay();
	});
	// Added last, so it is on top of every project view.
	shown.contentView.addChildView(view);
	view.setBounds(underStrip());
	void contents.loadFile(STRIP, { hash: "overlay" });
	sendStrip();
}

/** Closes the overlay. The focus goes back to the Projects button after the list (the strip page keeps its own focus), or to the project after the note. */
function closeOverlay(): void {
	if (!overlay) return;
	const { view, note } = overlay;
	overlay = undefined;
	live()?.contentView.removeChildView(view);
	if (!view.webContents.isDestroyed()) view.webContents.close();
	if (note === undefined) live()?.webContents.focus();
	else focusSelected();
	sendStrip();
}

/** The list of projects, with the server's recents read now; the strip's button opens or closes it. */
async function toggleList(): Promise<void> {
	if (overlay && overlay.note === undefined) return closeOverlay();
	const recents = fromRecent(await opening.saved().catch(() => []), homedir());
	if (!live()) return;
	showOverlay({ list: tabs.list(recents, Date.now()), short: isShort() }, recents);
}

/** The note after closing a tab that is still working or needs the user. */
function showNote(tab: ProjectTab, kind: NoteKind): void {
	showOverlay({ note: { kind, name: tabLabel(tab), id: tab.id }, short: isShort() }, [], tab.id);
}

/** The selected view fills the window under the strip; the others are hidden, their pages kept. Views keep their old size on resize, so this runs then too. */
function layout(): void {
	const shown = live();
	if (!shown) return;
	const [width = 0, height = 0] = shown.getContentSize();
	const selected = tabs.selected();
	for (const tab of tabs.all()) {
		tab.view.setVisible(tab === selected);
		if (tab === selected) tab.view.setBounds({ x: 0, y: STRIP_HEIGHT, width, height: Math.max(0, height - STRIP_HEIGHT) });
	}
	overlay?.view.setBounds(underStrip());
}

/** The selected view takes the keyboard: hiding a focused view, or loading another, leaves nothing focused. */
function focusSelected(): void {
	const view = tabs.selected()?.view;
	if (live()?.isFocused() && view && !view.webContents.isDestroyed()) view.webContents.focus();
}

function selectTab(tab: ProjectTab, announce?: string): void {
	if (!tabs.select(tab.id)) return;
	layout();
	live()?.setTitle(tab.project ? `${tab.project.name} — Lokkit` : "Lokkit");
	sendStrip(announce);
	focusSelected();
	if (!tab.project || quitting) return;
	remember(tab.project);
	// M9c: a return to this project, once the user looks at it in a focused window; the window's own focus covers the rest.
	if (!live()?.isFocused()) return;
	const awayMs = notifier.focus(tab.project.path);
	if (awayMs !== undefined) send(tab.id, "menu:command", { type: "returned", awayMs } satisfies MenuCommand);
}

/** Saves the project as the last one looked at; File → Open Recent follows the server's list, which that changes. */
function remember(project: ProjectInfo): void {
	void opening.remember(project).then(refreshMenu);
}

function refreshMenu(): void {
	void opening.saved().then((projects) => setAppMenu(projects.filter((p) => !p.missing)), (error) => console.error(error));
}

/** The window shown, with no list or note over it: for a menu that acts on what the user sees. */
function shownWindow(): BrowserWindow | undefined {
	const shown = live();
	if (shown && !shown.isVisible()) shown.show();
	closeOverlay();
	return shown;
}

// ⌘O's "Open a project" tab, made just now: its page is told once it reports its state, when its menu is listening.
const awaitingOpen = new Set<number>();

/** ⌘O: the "Open a project" tab, selected or made, opens the folder picker, as the open screen's button does. */
function openFromEmpty(): void {
	if (!shownWindow()) return createWindow();
	const tab = addTab(null);
	selectTab(tab);
	if (tab.report === QUIET) awaitingOpen.add(tab.id);
	else send(tab.id, "menu:command", { type: "open-project" } satisfies MenuCommand);
}

/** File → Open Recent: a saved project by its key, in its tab or a new one (opening.ts). */
function openRecent(key: string): void {
	const from = shownWindow() && tabs.selected();
	if (!from) return;
	void opening.openSaved(from, { key }).then((result) => {
		if (result.status === "error") console.error(`Lokkit couldn't open that project: ${result.error}`);
	}, (error) => console.error(error));
}

/** ⌃Tab and ⌃⇧Tab: the next or previous tab in strip order, round; ⌘1–⌘9: the nth, or the last for ⌘9 (D4), tabs that don't fit included. */
function stepTab(step: 1 | -1): void {
	const strip = tabs.strip();
	const at = strip.findIndex((tab) => tab === tabs.selected());
	const tab = strip[(at + step + strip.length) % strip.length];
	if (tab && shownWindow()) selectTab(tab);
}

function pickTab(n: number): void {
	const strip = tabs.strip();
	const tab = n === 9 ? strip.at(-1) : strip[n - 1];
	if (tab && shownWindow()) pickedTab(tab);
}

/** The user picked this tab: Settings closes even when it is the selected one, so the project shows. */
function pickedTab(tab: ProjectTab): void {
	if (tab === tabs.selected()) tabs.closeSettings(tab);
	selectTab(tab);
}

/** Lokkit → Settings… (⌘,) and the strip's gear: the selected tab's page opens Settings, or closes an open one. Not on Welcome and agents. */
function toggleSettings(): void {
	const tab = shownWindow() && tabs.selected();
	if (!tab || tab.report.welcome) return;
	send(tab.id, "menu:command", { type: "settings" } satisfies MenuCommand);
	focusSelected();
}

function bindProject(tab: ProjectTab, project: ProjectInfo): void {
	tab.project = project;
	if (tab === tabs.selected()) live()?.setTitle(`${project.name} — Lokkit`);
	remember(project);
	sendStrip();
}

/** A tab's view: today's page and preload, see-through over the strip's field. Hidden until selected. */
function createView(id: number): WebContentsView {
	const view = new WebContentsView(viewOptions(PRELOAD));
	view.setBackgroundColor("#00000000");
	view.setVisible(false);
	const contents = view.webContents;
	// A reload or a crashed page loses its chats, so their sessions end. The project stays.
	contents.on("did-start-navigation", (event) => {
		if (event.isMainFrame && !event.isSameDocument) ownerClosed(id, false);
	});
	contents.on("render-process-gone", () => {
		ownerClosed(id, false);
		tabs.crashed(id);
		sendStrip();
	});
	contents.on("did-finish-load", focusSelected);
	live()?.contentView.addChildView(view);
	void contents.loadFile(INDEX);
	return view;
}

/** A new tab at the end of the strip. */
function addTab(project: ProjectInfo | null): ProjectTab {
	const tab = tabs.add(project);
	if (project) remember(project);
	sendStrip();
	return tab;
}

/** After tabs close or stop: a newly selected tab is shown and focused; else the strip is sent again. */
function afterClosing(was: ProjectTab | undefined, announce?: string): void {
	const selected = tabs.selected();
	if (selected && selected !== was) selectTab(selected, announce);
	else sendStrip(announce);
}

/** Close Tab: the project is hidden and keeps working; no owner:closed. */
function closeTab(tab: ProjectTab): void {
	const was = tabs.selected();
	const { note, announce } = tabs.close(tab.id, Date.now());
	afterClosing(was, announce);
	if (note) showNote(tab, note);
	// The note was about another tab: it closes.
	else if (overlay?.note !== undefined) closeOverlay();
}

/** Stop Agents and Close, or Stop (D11): the server ends the tab's sessions for good, then its page closes and it is dropped. */
function dropTab(tab: ProjectTab): void {
	const was = tabs.selected();
	if (tabs.stop(tab.id)) afterClosing(was);
}

/** Close Other Tabs: each other tab is hidden as by Close Tab, with no note. */
function closeOthers(tab: ProjectTab): void {
	const was = tabs.selected();
	tabs.closeOthers(tab.id, Date.now());
	afterClosing(was);
}

/** The selected tab of the shown window, which the File menu's tab lines act on. */
const shownTab = (): ProjectTab | undefined => (live()?.isVisible() ? tabs.selected() : undefined);

function createWindow(project?: ProjectInfo): void {
	const shown = new BrowserWindow(windowOptions(STRIP_PRELOAD));
	win = shown;
	// Keep the title main sets, not the page's <title>.
	shown.on("page-title-updated", (event) => event.preventDefault());
	shown.once("ready-to-show", () => shown.show());
	const fit = () => {
		layout();
		sendStrip();
	};
	shown.on("resize", fit);
	shown.on("enter-full-screen", fit);
	shown.on("leave-full-screen", fit);
	// Closing the window hides it, its tabs and agents kept; Quit ends them. In full screen it leaves full screen
	// first, or macOS can leave an empty black screen.
	shown.on("close", (event) => {
		if (quitting) return;
		event.preventDefault();
		if (!shown.isFullScreen()) return shown.hide();
		shown.once("leave-full-screen", () => shown.hide());
		shown.setFullScreen(false);
	});
	// Only a shown window has a tab in view; showing it is looking at that tab.
	shown.on("show", () => {
		tabs.setShown(true);
		sendStrip();
		focusSelected();
	});
	shown.on("hide", () => {
		tabs.setShown(false);
		// The list and the note go with the window.
		closeOverlay();
		sendStrip();
	});
	// The strip's page: the tabs again once it loads, and a reload if it crashes.
	shown.webContents.on("did-finish-load", () => sendStrip());
	shown.webContents.on("render-process-gone", () => {
		if (!shown.isDestroyed()) shown.webContents.reload();
	});
	shown.on("closed", () => {
		if (win === shown) win = undefined;
		closeOverlay();
		// Every tab's agents stop. The views' pages outlive the window, so each is closed.
		tabs.clear();
		updateAwake();
	});
	void shown.loadFile(STRIP);
	selectTab(addTab(project ?? null));
}

/** The sender's tab, if the message came from a tab's own page, in its main frame, at index.html. Looked up by the sender's id: every view shares the window, so the window can't tell them apart. */
function senderTab(event: IpcMainEvent | IpcMainInvokeEvent): ProjectTab | undefined {
	const frame = event.senderFrame;
	if (!frame || frame !== event.sender.mainFrame || !isAllowedNavigation(frame.url, INDEX_URL)) return undefined;
	return tabs.bySender(event.sender.id);
}

/** Whether the message came from the strip's own page, in its main frame, at strip.html. No project page passes. */
function fromStrip(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
	const frame = event.senderFrame;
	const shown = live();
	return !!shown && event.sender === shown.webContents && !!frame && frame === event.sender.mainFrame && isAllowedNavigation(frame.url, STRIP_URL);
}

/** Whether the message came from the overlay's own page, in its main frame, at strip.html. No project page and not the strip. */
function fromOverlay(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
	const frame = event.senderFrame;
	return !!overlay && event.sender === overlay.view.webContents && !!frame && frame === event.sender.mainFrame && isAllowedNavigation(frame.url, STRIP_URL);
}

/** The one URL a webContents may load: a tab's page index.html, the strip and the overlay strip.html; anything else none. */
function urlOf(contents: Electron.WebContents): string {
	if (contents === live()?.webContents || contents === overlay?.view.webContents) return STRIP_URL;
	return tabs.bySender(contents.id) ? INDEX_URL : "";
}

// How a tab gets its project: opening.ts holds the rules, and these are its tabs, dialogs and requests.
const opening = new Opening<ProjectTab>({
	tabs: () => tabs.all(),
	gone: (state) => tabs.get(state.id) !== state || !live(),
	focus: selectTab,
	bind: bindProject,
	create: (project) => selectTab(addTab(project)),
	remove: dropTab,
	pickFolder: async (_state, title) => {
		const shown = live();
		if (!shown) return undefined;
		const choice = await dialog.showOpenDialog(shown, { title, properties: ["openDirectory"] });
		return choice.canceled || choice.filePaths.length !== 1 ? undefined : choice.filePaths[0];
	},
	confirm: (state, confirmation) => confirm(state.id, confirmation),
	request: (method, params) => server!.request(method, params),
});

// Every action has a menu path with an accelerator, so the keyboard can always leave a focused
// field. Commands go to the selected tab of the one window, whose page acts on its own sessions.
function setAppMenu(recent: readonly RecentProject[] = []): void {
	const toFocused = (command: MenuCommand) => () => {
		const shown = live();
		const tab = shown ? tabs.selected() : undefined;
		if (!tab) return;
		// A hidden window shows first: the command acts on a page the user can see.
		if (!shown!.isVisible()) shown!.show();
		send(tab.id, "menu:command", command);
	};
	// The project's page undoes in its focused field; anywhere else (the strip, the developer tools), the browser does.
	const editStep = (way: "undo" | "redo") => () => {
		const focused = webContents.getFocusedWebContents();
		if (!focused || tabs.bySender(focused.id)) toFocused({ type: way })();
		else focused[way]();
	};
	Menu.setApplicationMenu(Menu.buildFromTemplate([
		{
			// Electron's own app menu has no Settings…, so it is written out.
			label: app.name,
			submenu: [
				{ role: "about" },
				{ type: "separator" },
				{ label: "Settings…", accelerator: "CmdOrCtrl+,", click: toggleSettings },
				{ type: "separator" },
				{ role: "services" },
				{ type: "separator" },
				{ role: "hide" },
				{ role: "hideOthers" },
				{ role: "unhide" },
				{ type: "separator" },
				{ role: "quit" },
			],
		},
		{
			label: "File",
			submenu: [
				// ⌘O goes to the "Open a project" tab, made if there is none, and opens the folder picker there.
				{ label: "Open Project…", accelerator: "CmdOrCtrl+O", click: openFromEmpty },
				// The server's recent projects, by key; names are plain text in a native menu.
				{ label: "Open Recent", submenu: recent.length
					? recent.map((project) => ({ label: project.name, click: () => openRecent(project.key) }))
					: [{ label: "No Recent Projects", enabled: false }] },
				{ label: "New Session", accelerator: "CmdOrCtrl+T", click: toFocused({ type: "new-conversation" }) },
				// M11a: the active Composer opens the native dialog (attachment:pick), so a drop has a keyboard path.
				{ label: "Attach Files…", accelerator: "Shift+CmdOrCtrl+A", click: toFocused({ type: "attach" }) },
				// M11c: opens a new snippet in Settings with the active Composer's text.
				{ label: "Save as Snippet…", accelerator: "Alt+CmdOrCtrl+S", click: toFocused({ type: "save-snippet" }) },
				{ type: "separator" },
				{ label: "Set Up Engineering Docs…", click: toFocused({ type: "docs-init" }) },
				{ label: "Re-link Moved Project…", click: () => {
					const tab = live() ? tabs.selected() : undefined;
					if (tab) void relinkProject(tab);
				} },
				{ type: "separator" },
				// D4, D5: ⇧⌘W closes the tab, hiding it; ⌥⇧⌘W stops its agents too; Close Window, which hides, loses its shortcut.
				{ label: "Close Tab", accelerator: "Shift+CmdOrCtrl+W", click: () => {
					const tab = shownTab();
					if (tab) closeTab(tab);
				} },
				{ label: "Stop Agents and Close", accelerator: "Alt+Shift+CmdOrCtrl+W", click: () => {
					const tab = shownTab();
					if (tab) dropTab(tab);
				} },
				{ role: "close", label: "Close Window" },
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
		{
			// macOS's Window menu, with the tab shortcuts. ⌘1–⌘9 are hidden items that still work (D4).
			label: "Window",
			role: "window",
			submenu: [
				{ role: "minimize" },
				{ role: "zoom" },
				{ type: "separator" },
				{ label: "Show Next Tab", accelerator: "Ctrl+Tab", click: () => stepTab(1) },
				{ label: "Show Previous Tab", accelerator: "Ctrl+Shift+Tab", click: () => stepTab(-1) },
				...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ label: n === 9 ? "Show Last Tab" : `Show Tab ${n}`, accelerator: `CmdOrCtrl+${n}`, visible: false, acceleratorWorksWhenHidden: true, click: () => pickTab(n) })),
				{ type: "separator" },
				{ role: "front" },
			],
		},
	]));
}

/**
 * File → Re-link Moved Project…: saved state whose folder no longer exists, offered in a native menu,
 * confirmed in a native dialog, then moved into the selected tab's project. All in main (invariant 10).
 */
async function relinkProject(state: ProjectTab): Promise<void> {
	const win = live();
	if (!win) return;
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

async function confirmRelink(state: ProjectTab, orphan: Orphan): Promise<void> {
	if (!state.project || !live()) return;
	const moved = await opening.relink(state, orphan, state.project);
	const win = live();
	if (moved === "canceled" || moved.ok || !win) return;
	await dialog.showMessageBox(win, { type: "error", message: "Lokkit couldn't re-link that project.", detail: moved.error });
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
		const state = senderTab(event);
		return state ? opening.pick(state) : { status: "error", error: REFUSED };
	}));

	// The open screen: the saved projects, opening one by its key or a dropped folder, and locating a moved one. Answered here, not
	// through WINDOW_METHODS: the window has no project yet. opening.ts checks each payload.
	ipcMain.handle("project:recent", (event, payload: unknown) => guard<RecentProjects>((error) => ({ projects: [], error }), () => {
		const state = senderTab(event);
		return state ? opening.recent(state, payload) : { projects: [], error: REFUSED };
	}));

	ipcMain.handle("project:open-recent", (event, payload: unknown) => guard<OpenProjectResult>((error) => ({ status: "error", error }), () => {
		const state = senderTab(event);
		return state ? opening.openRecent(state, payload) : { status: "error", error: REFUSED };
	}));

	ipcMain.handle("project:open-dropped", (event, payload: unknown) => guard<OpenProjectResult>((error) => ({ status: "error", error }), () => {
		const state = senderTab(event);
		return state ? opening.openDropped(state, payload) : { status: "error", error: REFUSED };
	}));

	ipcMain.handle("project:locate", (event, payload: unknown) => guard<OpenProjectResult>((error) => ({ status: "error", error }), () => {
		const state = senderTab(event);
		return state ? opening.locate(state, payload) : { status: "error", error: REFUSED };
	}));

	// From the git note: opens the top folder of this tab's project's repository, in its own tab.
	ipcMain.handle("project:open-top", (event, payload: unknown) => guard<OpenProjectResult>((error) => ({ status: "error", error }), () => {
		const state = senderTab(event);
		return state ? opening.openTop(state, payload) : { status: "error", error: REFUSED };
	}));

	ipcMain.handle("project:get", (event) => guard<ProjectInfo | null>(() => null, () => senderTab(event)?.project ?? null));

	// M11a (ADR-0033): files and folders to attach, picked in a native dialog. The paths go back to the
	// window, which sends them with its message; the server reads them then. Answered here, never forwarded.
	ipcMain.handle("attachment:pick", (event) => guard<{ path: string; kind: AttachmentKind }[]>(() => [], async () => {
		const state = senderTab(event);
		const win = live();
		if (!state || !win) return [];
		const choice = await dialog.showOpenDialog(win, { title: "Attach Files", buttonLabel: "Attach", properties: ["openFile", "openDirectory", "multiSelections"] });
		if (choice.canceled || tabs.get(state.id) !== state) return [];
		const paths = choice.filePaths.filter(isAttachmentPath).slice(0, ATTACHMENT_LIMITS.count);
		// Each one's kind, for its pill's words only: the server reads them again at send.
		return Promise.all(paths.map(async (path) => ({ path, kind: await kindOf(path) })));
	}));

	// M11a: an attached image's thumbnail, as a data: URL the CSP already allows, or null. Only for a
	// file whose own bytes are an image: never a file's icon or preview, and never the full image.
	ipcMain.handle("attachment:thumb", (event, payload: unknown) => guard<string | null>(() => null, async () => {
		const request = parseThumb(payload);
		if (!senderTab(event) || !request) return null;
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
		if (!senderTab(event) || payload !== undefined) return { ok: false, error: REFUSED };
		const folder = join(await realpath(USER_DATA), "snippets");
		const info = await lstat(folder).catch(() => undefined);
		if (!info?.isDirectory()) return { ok: false, error: "The snippets folder isn't there yet. Save a snippet first." };
		const failed = await shell.openPath(folder);
		return failed ? { ok: false, error: "Finder couldn't open the snippets folder." } : { ok: true };
	}));

	// Settings' two links out of Lokkit, by name: only these fixed addresses are opened, never one from a page.
	ipcMain.handle("settings:link", (event, payload: unknown) => guard<{ ok: true } | { ok: false; error: string }>(() => ({ ok: false, error: "Your Mac couldn't open that." }), async () => {
		const name = parseOutsideLink(payload);
		if (!senderTab(event) || name === null) return { ok: false, error: REFUSED };
		await shell.openExternal(OUTSIDE_LINKS[name]);
		return { ok: true };
	}));

	// A command Lokkit shows, copied by its name: web permissions stay refused, and the page never sends the text.
	ipcMain.handle("copy:command", (event, payload: unknown) => guard<boolean>(() => false, async () => {
		const text = parseCopy(payload);
		if (!senderTab(event) || text === null) return false;
		await clipboard.writeText(text);
		return true;
	}));

	// Every other project page request goes to the server, which checks its payload with policy.ts's parser
	// and acts for this tab's id and project only. The sender is checked here first (invariant 10).
	for (const method of WINDOW_METHODS) {
		// Stop has no answer.
		if (method === "session:stop") ipcMain.on(method, (event, payload: unknown) => void forward(method, event, payload));
		else ipcMain.handle(method, (event, payload: unknown) => forward(method, event, payload));
	}

	// M8b: the Switch… button's native menu. The payload picks the labels only; a choice is a menu command,
	// which the window sends as session:switch, and the server decides whether it may.
	ipcMain.on("menu:switch", (event, payload: unknown) => {
		const state = senderTab(event);
		const session = parseSwitchMenu(payload);
		const win = live();
		if (!state || !session || !win) return;
		const items = switchMenuItems(session.cli, session.mode);
		if (!items.length) return;
		Menu.buildFromTemplate(items.map(({ label, command }) => ({ label, click: () => send(state.id, "menu:command", command) }))).popup({ window: win });
	});

	// A tab's state from its own page (task 7): only from that tab's view, exact keys, Lokkit's own counts. It changes
	// what the strip shows and may bring a closed tab back, never selected or focused (D1); it approves and starts nothing.
	ipcMain.on("tab:state", (event, payload: unknown) => {
		const tab = senderTab(event);
		const report = parseTabReport(payload);
		if (!tab || !report) {
			console.error("Lokkit ignored a tab state it couldn't check.");
			return;
		}
		const announce = tabs.apply(tab.id, report, Date.now());
		// ⌘O made this tab: its page's menu listens now, its first report sent from an effect after that subscription.
		if (awaitingOpen.delete(tab.id)) send(tab.id, "menu:command", { type: "open-project" } satisfies MenuCommand);
		// The note closes when its tab comes back.
		if (overlay?.note === tab.id && tab.open) closeOverlay();
		sendStrip(announce);
	});

	// The strip's requests: only from the strip's own page, never from a project's; a tab by its id, in main's own tabs.
	// Nothing throws across IPC: a failure is logged and ignored.
	const stripOnly = (channel: string, handle: (payload: unknown) => void) => ipcMain.on(channel, (event, payload: unknown) => {
		if (!fromStrip(event)) return;
		try {
			handle(payload);
		} catch (error) {
			console.error(error);
		}
	});
	const tabOf = (payload: unknown) => {
		const id = parseTabId(payload);
		return id === null ? undefined : tabs.get(id);
	};
	stripOnly("tabs:select", (payload) => {
		const tab = tabOf(payload);
		if (!tab) return;
		closeOverlay();
		pickedTab(tab);
	});
	stripOnly("tabs:close", (payload) => {
		const tab = tabOf(payload);
		if (tab) closeTab(tab);
	});
	stripOnly("tabs:stop", (payload) => {
		const tab = tabOf(payload);
		if (tab) dropTab(tab);
	});
	// The tab's native menu. Its clicks come later, so each checks the tab is still there.
	stripOnly("tabs:menu", (payload) => {
		const tab = tabOf(payload);
		const shown = live();
		if (!tab?.open || !shown) return;
		const still = (act: (tab: ProjectTab) => void) => () => {
			if (tabs.get(tab.id) === tab) act(tab);
		};
		Menu.buildFromTemplate([
			{ label: "Close Tab", click: still(closeTab) },
			{ label: "Stop Agents and Close", click: still(dropTab) },
			{ type: "separator" },
			{ label: "Close Other Tabs", enabled: tabs.strip().length > 1, click: still(closeOthers) },
		]).popup({ window: shown });
	});
	stripOnly("tabs:add", (payload) => {
		if (payload === undefined) selectTab(addTab(null));
	});
	stripOnly("tabs:settings", (payload) => {
		if (payload === undefined) toggleSettings();
	});
	stripOnly("tabs:list", (payload) => {
		if (payload === undefined) void toggleList().catch((error) => console.error(error));
	});

	// The overlay's requests: only from the overlay's own page, never from a project's or the strip's (invariant 10).
	const overlayOnly = (channel: string, handle: (payload: unknown) => void) => ipcMain.on(channel, (event, payload: unknown) => {
		if (!fromOverlay(event)) return;
		try {
			handle(payload);
		} catch (error) {
			console.error(error);
		}
	});
	// A row's tab, open or closed (an idle one under Recent too): the list closes and the tab is selected.
	overlayOnly("overlay:select", (payload) => {
		const tab = tabOf(payload);
		if (!tab) return;
		closeOverlay();
		pickedTab(tab);
	});
	// Stop on a closed row: task 9's Stop; the list stays, without the row.
	overlayOnly("overlay:stop", (payload) => {
		const tab = tabOf(payload);
		if (tab && !tab.open) dropTab(tab);
	});
	// A saved project in no tab, by its key: the server knows its path, and #openChecked keeps one tab per project.
	overlayOnly("overlay:open-recent", (payload) => {
		const from = tabs.selected();
		if (!from) return;
		closeOverlay();
		void opening.openSaved(from, payload).then((result) => {
			if (result.status === "error") console.error(`Lokkit couldn't open that project: ${result.error}`);
		}, (error) => console.error(error));
	});
	overlayOnly("overlay:open-another", (payload) => {
		if (payload !== undefined) return;
		closeOverlay();
		selectTab(addTab(null));
	});
	overlayOnly("overlay:dismiss", (payload) => {
		if (payload === undefined) closeOverlay();
	});
	// The note's buttons: Stop agents ends its tab's sessions; Keep closes the note.
	overlayOnly("overlay:note", (payload) => {
		const action = parseNoteAction(payload);
		const tab = overlay?.note === undefined ? undefined : tabs.get(overlay.note);
		if (!action || !tab) return;
		closeOverlay();
		if (action === "stop") dropTab(tab);
	});
}

function start(): void {
	// One instance, so the store and the socket have one writer. A second start focuses the first.
	if (!app.requestSingleInstanceLock()) {
		app.exit(0);
		return;
	}
	app.on("second-instance", () => {
		const shown = live();
		if (shown) {
			if (shown.isMinimized()) shown.restore();
			shown.show();
			shown.focus();
		} else if (app.isReady()) {
			createWindow();
		}
	});

	// Each page may load only its own URL, never "either page".
	app.on("web-contents-created", (_event, contents) => {
		contents.on("will-navigate", (event) => {
			if (!isAllowedNavigation(event.url, urlOf(contents))) event.preventDefault();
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
		refreshMenu();
		// Only this first window reopens the last project; its agents start only when the user sends (invariant 1).
		createWindow(await opening.last());
		// The Dock icon shows the hidden window; the window exists until Quit.
		app.on("activate", () => {
			const shown = live();
			if (shown) shown.show();
			else createWindow();
		});
	});

	// Focusing the Lokkit window clears the badge.
	app.on("browser-window-focus", (_event, focused) => {
		const state = focused === live() ? tabs.selected() : undefined;
		// The project to reopen is the one last looked at. Not while quitting: windows closing pass the focus on.
		if (state?.project && !quitting) remember(state.project);
		// M9c: a return to the selected project after it changed while Lokkit was in the background.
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
		updateAwake();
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

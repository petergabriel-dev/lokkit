// The strip page's only bridge to Electron, for the strip and for the overlay (`strip.html#overlay`). It has no
// project channel, and project pages don't get these: main checks the sender both ways (invariant 10). Built as
// CommonJS (strip.cjs), like preload.cjs, and imports only types.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { Cli } from "../main/policy.ts";

/** One tab as the strip draws it. Names are plain text. */
export interface TabView {
	id: number;
	name: string;
	/** False for the "Open a project" tab. */
	project: boolean;
	selected: boolean;
	mark: "folder" | "ring";
	/** Shown only out of view; main decides which (ProjectTabs.md). */
	state: "" | "needs" | "finished";
	/** Came back from closed: plays its return once. */
	back: boolean;
}

export interface TabsView {
	tabs: TabView[];
	/** Closed tabs that need the user, and those still working. */
	closed: { needs: number; working: number };
	fullScreen: boolean;
	/** Welcome and agents is showing: the strip shows only the window-button space. */
	welcome: boolean;
	/** Settings is open in the selected tab: the gear reads pressed, and no tab is drawn selected. */
	settings: boolean;
	/** The list of projects is open: the ProjectsButton reads expanded. */
	listOpen?: boolean;
	/** Said once by the polite live region. */
	announce?: string;
}

/** "Closed, not finished": `agents` and `workingMs` for its line, or `needs`. */
export interface ClosedRow {
	id: number;
	name: string;
	mark: "folder" | "ring";
	agents: Cli[];
	workingMs?: number;
	needs: boolean;
}

export interface OpenRow {
	id: number;
	name: string;
	mark: "folder" | "ring";
	state: "" | "needs" | "working" | "finished";
	current: boolean;
}

/** An idle closed tab (`id`) or a saved project in no tab (`key`); the page never names a path. */
export interface RecentRow {
	id?: number;
	key?: string;
	name: string;
	lastActiveAt?: string;
}

export interface OverlayView {
	list?: { closed: ClosedRow[]; open: OpenRow[]; recent: RecentRow[] };
	note?: { kind: "working" | "needs"; name: string; id: number };
	/** The window is under 700 px tall: one Recent row. */
	short: boolean;
}

// Main sends the view once the page loads, which can be before the page subscribes: the last one is kept for it.
let last: unknown;
ipcRenderer.on("tabs:view", (_event: IpcRendererEvent, view: unknown) => {
	last = view;
});

const api = {
	/** What main sends this page: the tabs to the strip, the list or the note to the overlay. The last one comes at once. */
	onTabs: <T extends TabsView | OverlayView>(callback: (view: T) => void): (() => void) => {
		const listener = (_event: IpcRendererEvent, view: T) => callback(view);
		ipcRenderer.on("tabs:view", listener);
		if (last !== undefined) callback(last as T);
		return () => {
			ipcRenderer.removeListener("tabs:view", listener);
		};
	},
	select: (id: number): void => ipcRenderer.send("tabs:select", { id }),
	/** Close Tab: hides the project; its agents keep working. */
	close: (id: number): void => ipcRenderer.send("tabs:close", { id }),
	/** Stop Agents and Close, or Stop in the list. */
	stop: (id: number): void => ipcRenderer.send("tabs:stop", { id }),
	/** +: the "Open a project" tab, made if there is none. */
	add: (): void => ipcRenderer.send("tabs:add"),
	/** The native tab menu. */
	showTabMenu: (id: number): void => ipcRenderer.send("tabs:menu", { id }),
	/** The gear: opens Settings in the selected tab, or closes it. */
	settings: (): void => ipcRenderer.send("tabs:settings"),
	/** Opens or closes the list of projects. */
	toggleList: (): void => ipcRenderer.send("tabs:list"),
	/** The overlay: a row's tab, open or closed. Its own channel: the tabs:* channels are the strip's only. */
	overlaySelect: (id: number): void => ipcRenderer.send("overlay:select", { id }),
	/** The overlay: Stop on a closed row. */
	overlayStop: (id: number): void => ipcRenderer.send("overlay:stop", { id }),
	/** The overlay: a saved project in no tab, by its key. */
	openRecent: (key: string): void => ipcRenderer.send("overlay:open-recent", { key }),
	/** The overlay's "Open another project". */
	openAnother: (): void => ipcRenderer.send("overlay:open-another"),
	/** A click outside the pane, or Escape. */
	dismiss: (): void => ipcRenderer.send("overlay:dismiss"),
	/** The note's buttons. */
	noteAction: (action: "stop" | "keep"): void => ipcRenderer.send("overlay:note", { action }),
};

export type StripApi = typeof api;

contextBridge.exposeInMainWorld("strip", api);

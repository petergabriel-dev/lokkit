// The only bridge between the sandboxed renderer and Electron: typed calls, never the raw ipcRenderer.
// Main checks every payload, so nothing here is trusted. Built as CommonJS (.cjs) because a sandboxed
// preload can't be an ES module, and it imports only types from policy.ts (node: modules aren't
// available here).
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { Cli, MenuCommand, Mode, OpenProjectResult, ProjectInfo, SessionResult } from "../main/policy.ts";

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
	const listener = (_event: IpcRendererEvent, payload: T) => callback(payload);
	ipcRenderer.on(channel, listener);
	return () => {
		ipcRenderer.removeListener(channel, listener);
	};
}

// Main sends the macOS accessibility state when the page loads; keep it for late subscribers.
let accessibility = false;
ipcRenderer.on("app:accessibility", (_event, enabled: unknown) => {
	accessibility = enabled === true;
});

const api = {
	/** Shows the folder dialog in main. Resolves "elsewhere" when the project opened in another window. */
	openProject: (): Promise<OpenProjectResult> => ipcRenderer.invoke("project:open"),
	/** This window's project, or null. */
	getProject: (): Promise<ProjectInfo | null> => ipcRenderer.invoke("project:get"),
	startSession: (cli: Cli, mode: Mode, cols = 80, rows = 24): Promise<SessionResult> =>
		ipcRenderer.invoke("session:start", { cli, mode, cols, rows }),
	switchToPlan: (id: string, cols = 80, rows = 24): Promise<SessionResult> =>
		ipcRenderer.invoke("session:switch-to-plan", { id, cols, rows }),
	/** At most 64 KiB per call; main drops anything larger. */
	write: (id: string, data: string): void => ipcRenderer.send("session:write", { id, data }),
	resize: (id: string, cols: number, rows: number): void => ipcRenderer.send("session:resize", { id, cols, rows }),
	close: (id: string): Promise<boolean> => ipcRenderer.invoke("session:close", { id }),
	/** Opens the native menu of the four session types; the choice arrives through onMenuCommand. */
	showNewSessionMenu: (): void => ipcRenderer.send("menu:new-session"),
	onData: (callback: (id: string, data: string) => void): (() => void) =>
		subscribe<{ id: string; data: string }>("session:data", ({ id, data }) => callback(id, data)),
	onExit: (callback: (id: string, exitCode: number, signal?: number) => void): (() => void) =>
		subscribe<{ id: string; exitCode: number; signal?: number }>("session:exit", ({ id, exitCode, signal }) => callback(id, exitCode, signal)),
	onMenuCommand: (callback: (command: MenuCommand) => void): (() => void) => subscribe("menu:command", callback),
	/** Calls back now with the current state, then on every change. */
	onAccessibility: (callback: (enabled: boolean) => void): (() => void) => {
		callback(accessibility);
		return subscribe<unknown>("app:accessibility", (enabled) => callback(enabled === true));
	},
};

export type LokkitApi = typeof api;

contextBridge.exposeInMainWorld("lokkit", api);

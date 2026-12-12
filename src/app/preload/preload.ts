// The only bridge between the sandboxed renderer and Electron: typed calls, never the raw ipcRenderer.
// Main checks every payload, so nothing here is trusted. Built as CommonJS (.cjs) because a sandboxed
// preload can't be an ES module, and it imports only types from policy.ts (node: modules aren't
// available here).
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type {
	ApproveResult, ChangesResult, Cli, DeliverResult, DocsInitResult, DiffResult, DiscardResult, DismissResult, MenuCommand, MergeResult, Mode, OpenProjectResult, PlanChangeResult, PlanResult, ProjectInfo,
	McpAllowlistResult, McpServersResult, ProjectStateView, ReviewResult, RevisionResult, SessionResult, SetupCommandResult, ThreadResult,
} from "../main/policy.ts";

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
	/** This window's project state: saved threads, plans and notes, or why they can't be read. */
	getState: (): Promise<ProjectStateView> => ipcRenderer.invoke("state:get"),
	/** Calls back with the whole state after every change to this window's project. */
	onState: (callback: (state: ProjectStateView) => void): (() => void) => subscribe("state:changed", callback),
	getPlan: (id: string): Promise<PlanResult> => ipcRenderer.invoke("plan:get", { id }),
	/** The plan against the plan it revises. */
	diffPlan: (id: string): Promise<DiffResult> => ipcRenderer.invoke("plan:diff", { id }),
	clearPlan: (id: string): Promise<PlanChangeResult> => ipcRenderer.invoke("plan:clear", { id }),
	restorePlan: (id: string): Promise<PlanChangeResult> => ipcRenderer.invoke("plan:restore", { id }),
	renameThread: (id: string, title: string): Promise<ThreadResult> => ipcRenderer.invoke("thread:rename", { id, title }),
	/** Resumes a saved thread of this project in a new terminal. A Build's thread resumes its Build. */
	resumeThread: (id: string, cols = 80, rows = 24): Promise<SessionResult> => ipcRenderer.invoke("thread:resume", { id, cols, rows }),
	/** Asks to build a saved plan. Main shows what will start in a native dialog; nothing starts unless the user confirms there. */
	approveBuild: (planId: string, cols = 80, rows = 24): Promise<ApproveResult> => ipcRenderer.invoke("build:approve", { planId, cols, rows }),
	/** Opens a paused Build's session again, in its worktree. */
	resumeBuild: (buildId: string, cols = 80, rows = 24): Promise<SessionResult> => ipcRenderer.invoke("build:resume", { buildId, cols, rows }),
	/** The Build's branch as it is now: commits, diffs, warnings, and whether it can merge. */
	reviewBuild: (buildId: string): Promise<ReviewResult> => ipcRenderer.invoke("build:review", { buildId }),
	/** Sends the Build back to its agent with a note. A running session of the Build ends and starts again. */
	requestBuildChanges: (buildId: string, note: string, cols = 80, rows = 24): Promise<ChangesResult> =>
		ipcRenderer.invoke("build:request-changes", { buildId, note, cols, rows }),
	/** Merges the commit the review showed (`head`), after main's native confirmation. */
	mergeBuild: (buildId: string, head: string): Promise<MergeResult> => ipcRenderer.invoke("build:merge", { buildId, head }),
	/** Deletes the Build's worktree and branch, after main's native confirmation. */
	discardBuild: (buildId: string): Promise<DiscardResult> => ipcRenderer.invoke("build:discard", { buildId }),
	/** Opens the planner with the Build's proposed plan change: once, or again after a failed delivery. No confirmation; nothing in the Build changes. */
	deliverPlanChange: (buildId: string, cols = 80, rows = 24): Promise<DeliverResult> => ipcRenderer.invoke("build:deliver-plan-change", { buildId, cols, rows }),
	/** Switches the Build to the planner's revision `planId`, after main's native confirmation, and resumes its session. */
	approveRevision: (buildId: string, planId: string, cols = 80, rows = 24): Promise<RevisionResult> =>
		ipcRenderer.invoke("build:approve-revision", { buildId, planId, cols, rows }),
	/** Drops the Build's proposed plan change; the Build carries on with its plan. */
	dismissPlanChange: (buildId: string, cols = 80, rows = 24): Promise<DismissResult> => ipcRenderer.invoke("build:dismiss-plan-change", { buildId, cols, rows }),
	/** Sets up the project's engineering docs, after main's native confirmation lists the files. Sends nothing: main reads the project. */
	initDocs: (): Promise<DocsInitResult> => ipcRenderer.invoke("docs:init"),
	/** Saves the command run in every new Build worktree, or removes it when empty, after main's native confirmation. */
	setSetupCommand: (command: string): Promise<SetupCommandResult> => ipcRenderer.invoke("setup-command:set", { command }),
	/** The user's MCP servers (names, CLIs and commands only) and this project's allowlist. Sends nothing: main reads the project. */
	getMcpServers: (): Promise<McpServersResult> => ipcRenderer.invoke("mcp-servers:get"),
	/** Saves the servers this project's sessions may run, after main's native confirmation. */
	setMcpAllowlist: (names: string[]): Promise<McpAllowlistResult> => ipcRenderer.invoke("mcp-servers:set", { names }),
	/** Calls back now with the current state, then on every change. */
	onAccessibility: (callback: (enabled: boolean) => void): (() => void) => {
		callback(accessibility);
		return subscribe<unknown>("app:accessibility", (enabled) => callback(enabled === true));
	},
};

export type LokkitApi = typeof api;

contextBridge.exposeInMainWorld("lokkit", api);

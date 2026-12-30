// The only bridge between the sandboxed renderer and Electron: typed calls, never the raw ipcRenderer.
// Main checks every payload, so nothing here is trusted. Built as CommonJS (.cjs) because a sandboxed
// preload can't be an ES module, and it imports only types from policy.ts (node: modules aren't
// available here).
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import type {
	AppSetting, AppSettingsResult, AppSettingsView, ApproveResult, AttachmentKind, AuthStatus, ChangesResult, ChatEvent, Cli, LoginResult, DeliverResult, DocsInitResult, DiffResult, DiscardResult, DismissResult, MenuCommand, MergeResult, OpenProjectResult, PlanChangeResult, PlanResult, ProjectInfo,
	CommandListResult, CommandRunResult, SnippetListResult, SnippetRead, SnippetRemoved, SnippetSaved,
	FileSearchResult, CommitRequest, CommitResult, GitCommitsResult, GitFilesResult, GitWay, PullRequest, PullResult, PushRequest, PushResult, GitAnswerResult, GitBranchesResult, GitCheckResult, GitDoneResult, GitFixResult, GitSwitchRequest, GroupResult, ConnectionCardResult, SplitResult, ConnectionResult, ConnectorsResult, McpServersResult, ServerInput, ServerRemoveResult, ServerSaveResult, SignInResult, OfferResult, OrderCancelResult, OutsideLink, ConnectionScope, ProjectSettingsResult, SaveImageResult, ProjectStateView, ReviewResult, RevisionResult, SessionInfo, SessionResult, DefaultsResult, SetupCommandResult, TestCommandResult, SkillListResult, SnapshotResult, SwitchResult, ObjectKind, MessagePart, SendResult, TabReport, ThreadResult, UsageResult, WhatNowResult,
} from "../main/policy.ts";
import type { CommandName } from "../main/copy.ts";
import type { RecentProjects } from "../main/opening.ts";
import type { Defaults } from "../main/store.ts";

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
	const listener = (_event: IpcRendererEvent, payload: T) => callback(payload);
	ipcRenderer.on(channel, listener);
	return () => {
		ipcRenderer.removeListener(channel, listener);
	};
}

/** A dropped or pasted file's path on this Mac, or "" when it has none (a browser image, say). */
function pathFor(file: File): string {
	try {
		return webUtils.getPathForFile(file);
	} catch {
		return "";
	}
}

const api = {
	/** Shows the folder dialog in main. Resolves "elsewhere" when the project opened in another tab. */
	openProject: (): Promise<OpenProjectResult> => ipcRenderer.invoke("project:open"),
	/** The saved projects, newest first, and one's key: this tab's own project, else the last one. For the open screen and Settings. */
	recentProjects: (): Promise<RecentProjects> => ipcRenderer.invoke("project:recent"),
	/** Opens a saved project by its key: the page never names a path. */
	openRecent: (key: string): Promise<OpenProjectResult> => ipcRenderer.invoke("project:open-recent", { key }),
	/** Opens a dropped folder: its path is read here and goes straight to main. */
	openDropped: (file: File): Promise<OpenProjectResult> => ipcRenderer.invoke("project:open-dropped", { path: pathFor(file) }),
	/** A saved project whose folder is gone: main asks where it is now, confirms, moves its state there and opens it. */
	locateProject: (key: string): Promise<OpenProjectResult> => ipcRenderer.invoke("project:locate", { key }),
	/** Opens the top folder of the repository this tab's project is inside, in its own tab. A refusal says why. */
	openTopFolder: (): Promise<OpenProjectResult> => ipcRenderer.invoke("project:open-top"),
	/** This tab's project, or null. */
	getProject: (): Promise<ProjectInfo | null> => ipcRenderer.invoke("project:get"),
	/** This page's tab state, for the strip: sent when it changes. Main checks it with parseTabReport. */
	reportTab: (report: TabReport): void => ipcRenderer.send("tab:state", report),
	/** M10a: starts a conversation with its first message, on a model and effort if given. M11a: with the paths attached to it. */
	startSession: (cli: Cli, message: string, from?: { model?: string; effort?: string }, attachments?: readonly string[]): Promise<SessionResult> =>
		ipcRenderer.invoke("session:start", {
			cli, message, ...(from?.model !== undefined ? { model: from.model, ...(from.effort !== undefined ? { effort: from.effort } : {}) } : {}),
			...(attachments?.length ? { attachments: [...attachments] } : {}),
		}),
	switchSession: (id: string, target: { cli: "claude" | "codex"; model?: string; effort?: string }): Promise<SessionResult> =>
		ipcRenderer.invoke("session:switch", {
			id, cli: target.cli, ...(target.model !== undefined ? { model: target.model } : {}), ...(target.model !== undefined && target.effort !== undefined ? { effort: target.effort } : {}),
		}),
	/** Changes the session's model and effort from its next turn, to ones in the list its agent reported (M8b). */
	setModel: (id: string, model: string, effort?: string): Promise<SessionResult> =>
		ipcRenderer.invoke("session:set-model", effort === undefined ? { id, model } : { id, model, effort }),
	/**
	 * M11b: a message with skills or Lokkit objects, as ordered parts. The server finds each skill again,
	 * asks the user about project skills in a native dialog, and sends nothing on a no or a change.
	 */
	sendParts: (id: string, parts: MessagePart[], attachments?: readonly string[]): Promise<SendResult | false> =>
		ipcRenderer.invoke("session:send", attachments?.length ? { id, parts, attachments: [...attachments] } : { id, parts }),
	/** M11b: starts a conversation whose first message has skills or Lokkit objects. */
	startParts: (cli: Cli, parts: MessagePart[], from?: { model?: string; effort?: string }, attachments?: readonly string[]): Promise<SessionResult> =>
		ipcRenderer.invoke("session:start", { cli, parts, ...(from?.model !== undefined ? { model: from.model, ...(from.effort !== undefined ? { effort: from.effort } : {}) } : {}), ...(attachments?.length ? { attachments: [...attachments] } : {}) }),
	/** The user's message: at most 64 KiB, not only white space. False when main refused it or the session isn't running. */
	send: (id: string, text: string, attachments?: readonly string[]): Promise<boolean | SendResult> =>
		ipcRenderer.invoke("session:send", attachments?.length ? { id, text, attachments: [...attachments] } : { id, text }),
	/** M11a: a dropped or pasted file's path on this Mac, or "" when it has none (a browser image, say). */
	pathFor,
	/** M11a: files and folders picked in the native dialog, each with its kind for the pill; empty when canceled. */
	pickAttachments: (): Promise<{ path: string; kind: AttachmentKind }[]> => ipcRenderer.invoke("attachment:pick"),
	/** M11a: an attached image's thumbnail as a data: URL, 56 px for a pill or 640 px for its preview; null when it isn't an image or is gone. */
	thumb: (path: string, size: "pill" | "preview"): Promise<string | null> => ipcRenderer.invoke("attachment:thumb", { path, size }),
	/** Stops the agent's current turn. */
	stop: (id: string): void => ipcRenderer.send("session:stop", { id }),
	/** Answers the agent's question `questionId`, keyed by question text. False when it was refused. */
	answer: (id: string, questionId: string, answers: Record<string, string>): Promise<boolean> => ipcRenderer.invoke("session:answer", { id, questionId, answers }),
	/** Send or Don't send, for the email on the card `emailId`: only yes or no, never the email. False when none is waiting by that id. */
	/** A connection card's two buttons: the card's id alone. */
	approveConnections: (id: string): Promise<ConnectionCardResult> => ipcRenderer.invoke("connections:approve", { id }),
	approveSplit: (id: string): Promise<SplitResult> => ipcRenderer.invoke("split:approve", { id }),
	/** The two buttons of a card about git: the card's id, and yes or no. */
	answerGit: (id: string, yes: boolean): Promise<GitAnswerResult> => ipcRenderer.invoke("git:answer", { id, yes }),
	/** What a merged clash's card shows: the files, with what was changed by hand. */
	gitFix: (id: string): Promise<GitFixResult> => ipcRenderer.invoke("git:fix", { id }),
	declineConnections: (id: string): Promise<ConnectionCardResult> => ipcRenderer.invoke("connections:decline", { id }),
	answerEmail: (id: string, emailId: string, send: boolean): Promise<boolean> => ipcRenderer.invoke("email:answer", { id, emailId, send }),
	/** M9c: asks this tab's Home what's next, after the user came back. A skip is a refusal saying why. */
	whatNow: (id: string): Promise<WhatNowResult> => ipcRenderer.invoke("session:what-now", { id }),
	/** A running session's earlier messages, as chat events; null when it isn't running here. */
	history: (id: string): Promise<ChatEvent[] | null> => ipcRenderer.invoke("session:history", { id }),
	// M10b: a saved thread's log, read-only (an ended conversation or worker); null when it isn't this project's.
	threadLog: (id: string): Promise<ChatEvent[] | null> => ipcRenderer.invoke("thread:log", { id }),
	close: (id: string): Promise<boolean> => ipcRenderer.invoke("session:close", { id }),
	/** Whether the CLI is signed in, as its own status command says, and its version. `again`: Check again, which looks for a program installed since. */
	authStatus: (cli: Cli, again = false): Promise<AuthStatus> => ipcRenderer.invoke("auth:status", again ? { cli, again } : { cli }),
	/** Starts the CLI's own login; resolves when it exits. Its lines arrive through onAuthLine. */
	signIn: (cli: Cli): Promise<LoginResult> => ipcRenderer.invoke("auth:login", { cli }),
	/** Cancels the CLI's running login; signIn then answers. False when none is running. */
	cancelSignIn: (cli: Cli): Promise<boolean> => ipcRenderer.invoke("auth:cancel", { cli }),
	/** How much of the agent's plan limits is left, read now or in the last 30 seconds. */
	getUsage: (cli: Cli): Promise<UsageResult> => ipcRenderer.invoke("usage:get", { cli }),
	/** Copies a command Lokkit shows, by its name; false when it couldn't. */
	copyCommand: (command: CommandName): Promise<boolean> => ipcRenderer.invoke("copy:command", { command }),
	onAuthLine: (callback: (cli: Cli, text: string) => void): (() => void) =>
		subscribe<{ cli: Cli; text: string }>("auth:line", ({ cli, text }) => callback(cli, text)),
	/** Each chat event of this tab's sessions, checked and capped in main (invariant 10). */
	onEvent: (callback: (id: string, event: ChatEvent) => void): (() => void) =>
		subscribe<{ id: string; event: ChatEvent }>("session:event", ({ id, event }) => callback(id, event)),
	/** M9a: hands Home's discussion to a Plan conversation with the agent, model and effort picked on its card. */
	planHandoff: (id: string, cli: Cli, model?: string, effort?: string): Promise<SessionResult> =>
		ipcRenderer.invoke("session:plan-handoff", { id, cli, ...(model !== undefined ? { model } : {}), ...(model !== undefined && effort !== undefined ? { effort } : {}) }),
	/** M9a: a session Lokkit opened for this tab: a planner from Home's handoff. */
	onOpened: (callback: (session: SessionInfo) => void): (() => void) => subscribe<SessionInfo>("session:opened", callback),
	onExit: (callback: (id: string, exitCode: number | null) => void): (() => void) =>
		subscribe<{ id: string; exitCode: number | null }>("session:exit", ({ id, exitCode }) => callback(id, exitCode)),
	onMenuCommand: (callback: (command: MenuCommand) => void): (() => void) => subscribe("menu:command", callback),
	/** This tab's project state: saved threads, plans and notes, or why they can't be read. */
	getState: (): Promise<ProjectStateView> => ipcRenderer.invoke("state:get"),
	/** Calls back with the whole state after every change to this tab's project. */
	onState: (callback: (state: ProjectStateView) => void): (() => void) => subscribe("state:changed", callback),
	getPlan: (id: string): Promise<PlanResult> => ipcRenderer.invoke("plan:get", { id }),
	/** The plan against the plan it revises. */
	diffPlan: (id: string): Promise<DiffResult> => ipcRenderer.invoke("plan:diff", { id }),
	clearPlan: (id: string): Promise<PlanChangeResult> => ipcRenderer.invoke("plan:clear", { id }),
	restorePlan: (id: string): Promise<PlanChangeResult> => ipcRenderer.invoke("plan:restore", { id }),
	renameThread: (id: string, title: string): Promise<ThreadResult> => ipcRenderer.invoke("thread:rename", { id, title }),
	/** Resumes a saved thread of this project. A Build's thread resumes its Build. */
	// M10b: `message` is the user's Reply, sent as the resumed session's first message.
	resumeThread: (id: string, message?: string): Promise<SessionResult> => ipcRenderer.invoke("thread:resume", message === undefined ? { id } : { id, message }),
	/** Asks to build a saved plan. Main shows what will start in a native dialog; nothing starts unless the user confirms there. */
	/** Asks main to start a Build, on a model and effort from the agent's saved list (M8b) or the agent's default; since M9b by the agent chosen, else the planner's. */
	approveBuild: (planId: string, choice: { cli?: Cli; model?: string; effort?: string } = {}): Promise<ApproveResult> =>
		ipcRenderer.invoke("build:approve", { planId, ...(choice.cli !== undefined ? { cli: choice.cli } : {}), ...(choice.model !== undefined ? { model: choice.model } : {}), ...(choice.model !== undefined && choice.effort !== undefined ? { effort: choice.effort } : {}) }),
	/** Opens a paused Build's session again, in its worktree. */
	resumeBuild: (buildId: string, message?: string): Promise<SessionResult> => ipcRenderer.invoke("build:resume", message === undefined ? { buildId } : { buildId, message }),
	/** The Build's branch as it is now: commits, diffs, warnings, and whether it can merge. */
	reviewBuild: (buildId: string): Promise<ReviewResult> => ipcRenderer.invoke("build:review", { buildId }),
	/** Sends the Build back to its agent with a note: a running session gets the fixed changes message, a closed one opens with it. */
	requestBuildChanges: (buildId: string, note: string): Promise<ChangesResult> => ipcRenderer.invoke("build:request-changes", { buildId, note }),
	/** Merges the commit the review showed (`head`), after main's native confirmation. */
	mergeBuild: (buildId: string, head: string): Promise<MergeResult> => ipcRenderer.invoke("build:merge", { buildId, head }),
	/** Deletes the Build's worktree and branch, after main's native confirmation. */
	discardBuild: (buildId: string): Promise<DiscardResult> => ipcRenderer.invoke("build:discard", { buildId }),
	/** Opens the planner with the Build's proposed plan change: once, or again after a failed delivery. No confirmation; nothing in the Build changes. */
	deliverPlanChange: (buildId: string): Promise<DeliverResult> => ipcRenderer.invoke("build:deliver-plan-change", { buildId }),
	/** Switches the Build to the planner's revision `planId`, after main's native confirmation, and resumes its session. */
	approveRevision: (buildId: string, planId: string): Promise<RevisionResult> => ipcRenderer.invoke("build:approve-revision", { buildId, planId }),
	/** Drops the Build's proposed plan change; the Build carries on with its plan. */
	dismissPlanChange: (buildId: string): Promise<DismissResult> => ipcRenderer.invoke("build:dismiss-plan-change", { buildId }),
	/** Sets up the project's engineering docs, after main's native confirmation lists the files. Sends nothing: main reads the project. */
	initDocs: (): Promise<DocsInitResult> => ipcRenderer.invoke("docs:init"),
	/** The whole app's settings (settings.json); with `error`, the start values, because the file couldn't be read. */
	getSettings: (): Promise<AppSettingsResult> => ipcRenderer.invoke("settings:get"),
	/** Changes one of them; every tab hears of it through onSettings. */
	setSetting: ({ name, value }: AppSetting): Promise<AppSettingsResult> => ipcRenderer.invoke("settings:set", { name, value }),
	onSettings: (callback: (settings: AppSettingsView) => void): (() => void) => subscribe("settings:changed", callback),
	/** Opens one of Lokkit's fixed links outside it, by its name. Main answers it and has the address. */
	openLink: (name: OutsideLink): Promise<{ ok: true } | { ok: false; error: string }> => ipcRenderer.invoke("settings:link", { name }),
	// Settings (ADR-0043): each names one saved project by its key, never a path. It need not be this tab's.
	/** A project's defaults, away time, setup command, and each agent's saved models. */
	projectSettings: (key: string): Promise<ProjectSettingsResult> => ipcRenderer.invoke("settings:project", { key }),
	/** M9a: saves the project's conversation and planner defaults; a role left out is removed. The server checks each against the saved lists. */
	setDefaults: (key: string, defaults: Defaults): Promise<DefaultsResult> => ipcRenderer.invoke("settings:defaults", { key, defaults }),
	/** Saves the command run in every new Build worktree, or removes it when empty, after main's native confirmation. */
	setSetupCommand: (key: string, command: string): Promise<SetupCommandResult> => ipcRenderer.invoke("settings:setup-command", { key, command }),
	/** Saves the command run in a Build's worktree before a merge ordered ahead, or removes it when empty, after main's native confirmation. */
	setTestCommand: (key: string, command: string): Promise<TestCommandResult> => ipcRenderer.invoke("settings:test-command", { key, command }),
	/** The user's MCP servers (names, CLIs and commands only) and which are on in the project. */
	getConnections: (key: string): Promise<McpServersResult> => ipcRenderer.invoke("settings:connections", { key }),
	/** The user's claude.ai connectors, for every project: names and states. */
	getConnectors: (): Promise<ConnectorsResult> => ipcRenderer.invoke("settings:connectors"),
	/** Turns one server on in the project, or off, after main's native confirmation. */
	setConnection: (key: string, name: string, scope: ConnectionScope): Promise<ConnectionResult> => ipcRenderer.invoke("settings:connection", { key, name, scope }),
	// The form as typed, keys included: the one definition a page sends. Lokkit checks it, and never sends a value back.
	/** A web server's browser sign-in, by one agent's own CLI: each sends the server's name and the agent. `serverSignIn` answers once the sign-in has ended. */
	serverSignInStatus: (name: string, cli: Cli): Promise<SignInResult> => ipcRenderer.invoke("signin:status", { name, cli }),
	serverSignIn: (name: string, cli: Cli): Promise<SignInResult> => ipcRenderer.invoke("signin:start", { name, cli }),
	serverSignInOpen: (name: string, cli: Cli): Promise<SignInResult> => ipcRenderer.invoke("signin:open-again", { name, cli }),
	serverSignInCancel: (name: string, cli: Cli): Promise<SignInResult> => ipcRenderer.invoke("signin:cancel", { name, cli }),
	serverSignOut: (name: string, cli: Cli): Promise<SignInResult> => ipcRenderer.invoke("signin:out", { name, cli }),
	saveServer: (key: string, server: ServerInput): Promise<ServerSaveResult> => ipcRenderer.invoke("settings:server-save", { key, ...server }),
	removeServer: (key: string, name: string): Promise<ServerRemoveResult> => ipcRenderer.invoke("settings:server-remove", { key, name }),
	/** M10a: stops a confirmed merge, or the docs setup, from waiting for the checkout. Nothing has changed yet; true if a wait was canceled. */
	cancelMergeWait: (buildId: string): Promise<boolean> => ipcRenderer.invoke("checkout:cancel-wait", { build: buildId }),
	cancelDocsWait: (): Promise<boolean> => ipcRenderer.invoke("checkout:cancel-wait", { docs: true }),
	/** M10c: Cancel on a commit that waits for the checkout. Nothing has changed yet; true if a wait was canceled. */
	cancelOfferWait: (id: string): Promise<boolean> => ipcRenderer.invoke("checkout:cancel-wait", { offer: id }),
	/** M10c (ADR-0032): the user's Commit on a conversation's offer, with the message the card shows. Lokkit's only commit of an offer. */
	commitOffer: (id: string, message: string): Promise<OfferResult> => ipcRenderer.invoke("offer:commit", { id, message }),
	/** M10c: Not now on an offer. The offer stays, with a single Commit. */
	declineOffer: (id: string): Promise<OfferResult> => ipcRenderer.invoke("offer:decline", { id }),
	// ADR-0042: the order line's Cancel order, for an order of this window's project.
	answerPiece: (id: string, piece: number | undefined, answer: string): Promise<GroupResult> => ipcRenderer.invoke("group:answer", { id, ...(piece !== undefined ? { piece } : {}), answer }),
	retryGroup: (id: string, piece?: number): Promise<GroupResult> => ipcRenderer.invoke("group:retry", { id, ...(piece !== undefined ? { piece } : {}) }),
	cancelOrder: (id: string): Promise<OrderCancelResult> => ipcRenderer.invoke("order:cancel", { id }),
	/** M11a (ADR-0033): saves a pasted image, at most 10 MiB, in Lokkit's attachments cache; the server checks it is one. */
	saveImage: (bytes: Uint8Array): Promise<SaveImageResult> => ipcRenderer.invoke("attachment:save-image", { bytes }),
	/** M11a: the files and folders of the project, or of session `id`'s own folder, that match `query`: at most 50. */
	searchFiles: (query: string, id?: string): Promise<FileSearchResult> => ipcRenderer.invoke("files:search", id === undefined ? { query } : { query, id }),
	/** Whether this tab's project can take a Build, and the first thing it needs: folder names only, never a path. */
	gitCheck: (): Promise<GitCheckResult> => ipcRenderer.invoke("git:check"),
	/** ADR-0051: reads this tab's project folder now. What it found comes with the project's state. */
	gitView: (): Promise<GitDoneResult> => ipcRenderer.invoke("git:view"),
	/** The project's branches whose name holds `query`, in three groups. */
	gitBranches: (query: string): Promise<GitBranchesResult> => ipcRenderer.invoke("git:branches", { query }),
	/** Checks the project's remote for new commits. `asked`: the user pressed Check now. Resolves when the check ended. */
	gitFetch: (asked: boolean): Promise<GitDoneResult> => ipcRenderer.invoke("git:fetch", { asked }),
	/** Ends that check, a pull's own, or a push. */
	gitCancel: (): Promise<GitDoneResult> => ipcRenderer.invoke("git:cancel"),
	/** ADR-0053: switches the tab's project folder to another branch, or makes one. Resolves when that is done or refused, also after a wait. */
	gitSwitch: (request: GitSwitchRequest): Promise<SwitchResult> => ipcRenderer.invoke("git:switch", request),
	/** Cancel on a switch that waits for the checkout. Nothing has changed yet; true if a wait was canceled. */
	cancelSwitchWait: (): Promise<boolean> => ipcRenderer.invoke("checkout:cancel-wait", { switch: true }),
	/** ADR-0054: what there is to commit in the tab's project folder, with its changes and who changed it. */
	gitFiles: (): Promise<GitFilesResult> => ipcRenderer.invoke("git:files"),
	/** The commits that a push would send, or a pull bring in. */
	gitCommits: (way: GitWay): Promise<GitCommitsResult> => ipcRenderer.invoke("git:commits", { way }),
	/** Commits the ticked files as they were shown, and at most pushes that commit. Resolves when that is done or refused, also after a wait. */
	gitCommit: (request: CommitRequest): Promise<CommitResult> => ipcRenderer.invoke("git:commit", request),
	/** Brings the remote's new commits into the branch, and at most commits the files in the way first. */
	gitPull: (request: PullRequest): Promise<PullResult> => ipcRenderer.invoke("git:pull", request),
	/** Sends the branch's commits to its remote. */
	gitPush: (request: PushRequest): Promise<PushResult> => ipcRenderer.invoke("git:push", request),
	/** Cancel on a commit or a pull that waits for the checkout. Nothing has changed yet; true if a wait was canceled. */
	cancelGitWait: (what: "commit" | "pull"): Promise<boolean> => ipcRenderer.invoke("checkout:cancel-wait", { [what]: true }),
	/** M11b: the skills an agent can be asked to use: session `id`'s, or `cli`'s in the window's project. Labels and opaque ids only. */
	listSkills: (target: { cli: Cli } | { id: string }): Promise<SkillListResult> => ipcRenderer.invoke("skills:list", target),
	/** M11b: a plan, conversation or Build of the window's project as it is now, for a pill and its preview. */
	snapshot: (kind: ObjectKind, id: string): Promise<SnapshotResult> => ipcRenderer.invoke("object:snapshot", { kind, id }),
	/** M11c: the agent's own commands live session `id` can run, in Lokkit's words, and whether it is idle. */
	listCommands: (id: string): Promise<CommandListResult> => ipcRenderer.invoke("commands:list", { id }),
	/** M11c: runs one of them natively, once; the server checks the session, its state and the arguments again. */
	runCommand: (id: string, command: string, args: Record<string, string>): Promise<CommandRunResult> => ipcRenderer.invoke("commands:run", { id, command, args: { ...args } }),
	/** M11c: the user's snippets: names, revisions, sizes and how each starts, and the files not loaded. */
	listSnippets: (): Promise<SnippetListResult> => ipcRenderer.invoke("snippets:list"),
	/** M11c: one snippet's text, read fresh, with its revision. */
	readSnippet: (name: string): Promise<SnippetRead> => ipcRenderer.invoke("snippets:read", { name }),
	createSnippet: (name: string, text: string): Promise<SnippetSaved> => ipcRenderer.invoke("snippets:create", { name, text }),
	/** M11c: saves (and renames, with `newName`) only if the snippet is still at `revision`. */
	saveSnippet: (name: string, revision: string, text: string, newName?: string): Promise<SnippetSaved> =>
		ipcRenderer.invoke("snippets:save", newName === undefined ? { name, revision, text } : { name, revision, text, newName }),
	/** M11c: deletes after the native dialog, only if still at `revision`; the file goes to `.deleted`. */
	removeSnippet: (name: string, revision: string): Promise<SnippetRemoved> => ipcRenderer.invoke("snippets:remove", { name, revision }),
	/** M11c: shows the snippets folder in Finder. Main answers it; the window names no path. */
	revealSnippets: (): Promise<{ ok: true } | { ok: false; error: string }> => ipcRenderer.invoke("snippets:reveal"),
};

export type LokkitApi = typeof api;

contextBridge.exposeInMainWorld("lokkit", api);

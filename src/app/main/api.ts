// The server process's side of the protocol (M8a): it owns Lokkit's state, the agent sessions, Builds,
// git and the relays' socket, and answers the Electron process's requests over a Port (rpc.ts). The
// Electron process has already checked each window request's sender and names its owner window and
// project; here every payload is checked with the same policy.ts parser as before, and a refusal returns
// the same value (refused). No Electron import: this runs under plain Node, as do its tests.
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { buildState, conversationName } from "../renderer/labels.ts";
import { BuildActions } from "./actions.ts";
import { FILE_LIST_MS, LIST_FAILED, NOT_A_REPOSITORY, saveImage, searchFiles } from "./attachments.ts";
import { Fixes } from "./fixes.ts";
import { GitActions, switchNotice } from "./gitActions.ts";
import { Offers } from "./offers.ts";
import { mergeOrdered, Orders } from "./orders.ts";
import { Builds } from "./builds.ts";
import { Channel } from "./channel.ts";
import { Git, GitError, MAX_LISTED, type BranchGroup, type Where, type Wrap } from "./git.ts";
import { notificationBody, plannerBody, type NotifyEvent, type NotifyKind } from "./notify.ts";
import { diffPlans } from "./plans.ts";
import {
	attachmentsRoot, buildCap, EMPTY_PROJECT_STATE, parseFileSearch, parseGitAnswer, parseGitBranches, parseGitFetch, parseGitCommit, parseGitCommits, parseGitPull, parseGitPush, parseGitSwitch, parseObjectRef, parseSaveImage, parseSkillList, parseAnswer, parseCardId, parseEmailAnswer, parseAuthLogin, parseAuthStatus, loginShell, searchPath, parseBuildApprove, parseBuildChanges, parseBuildId, parseBuildMerge, parseBuildResume, parseBuildResumeReply, parseThreadResume,
	parseCommandList, parseCommandRun, parseSnippetCreate, parseSnippetName, parseSnippetRemove, parseSnippetSave, snippetDeleteConfirmation, type CommandListResult, type CommandRunResult, type SnippetListResult, type SnippetRead, type SnippetRemoved, type SnippetSaved,
	KEY_NOT_SAVED, KEY_UNREADABLE, showsEmail, parseCancelWait, parseOfferCommit, parseOfferDecline, parseGroupAnswer, parseGroupRetry, parseOrderCancel, parseAppSetting, parseConnection, parseServerRemove, parseServerSave, parseSignIn, parseProjectKey, parseSettingsDefaults, parsePlanId, parseRename, parseRevisionApprove, parseSend, parseSessionId, parsePlanHandoff, parseSetModel, parseSetupCommand, parseSwitch, parseStartRequest, refused, REFUSED, sandboxProfile, worktreesRoot, wrapCommand,
	type AppSettingsResult, type AppSettingsView, type ApproveResult, type AuthStatus, type ChangesResult, type Cli, type Confirmation, type DeliverResult, type DiffResult, type DiscardResult, type DismissResult, type DocsInitResult,
	type FileSearchResult, type BranchViews, type GitAnswerResult, type GitBranchesResult, type GitCheckResult, type CommitResult, type GitCommitsResult, type GitFilesResult, type PullResult, type PushResult, type GitDoneResult, type GitFixResult, type PullFixView, type ConnectionCardResult, type ConnectionResult, type ConnectorsResult, type McpServersResult, type ServerRemoveResult, type ServerSaveResult, type SplitResult, type SaveImageResult, type MergeResult, type PlanChangeResult, type PlanResult, type Prompts, type ProjectStateView, type ReviewResult,
	type DefaultsResult, type ProjectSettingsResult, type OfferResult, type OfferView, type GroupResult, type OrderCancelResult, type RevisionResult, type SessionResult, type SendResult, type SetupCommandResult, type SignInResult, type TestCommandResult, type SkillListResult, type SnapshotResult, type Skills, type StoreResult, type SwitchResult, type ThreadResult, type UsageResult, type WhatNowResult, type WindowMethod,
} from "./policy.ts";
import { Repos } from "./repos.ts";
import { Peer, type Port } from "./rpc.ts";
import { readLoginPath, Sessions, type ReadConnectors, type ReadUsage, type StartDriver, type TokenSession } from "./sessions.ts";
import { claudeSignIn } from "./claude.ts";
import { codexSignIn } from "./codex.ts";
import { SignIns, type SignInsOptions } from "./signins.ts";
import { findSkills, skillHit } from "./skills.ts";
import { Snippets } from "./snippets.ts";
import { buildViews, conversationOf, foreignRef, objectSnapshot, planView, projectKey, shownPath, Store, StoreError, type FixRecord, type ProjectState } from "./store.ts";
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
	/** Tests only: fake usage readers. */
	usage?: Readonly<Record<"claude" | "codex", ReadUsage>>;
	/** Tests only: a fake connector reader. */
	connectors?: ReadConnectors;
	/** Tests only: fake sign-in processes. */
	signIns?: SignInsOptions["agents"];
	/** Tests only: where Build worktrees go, and the temp folders allowed there. */
	worktrees?: { root: string; temps?: readonly string[] };
	/** Tests only: where pasted images are saved. Otherwise `attachmentsRoot` of the user's home. */
	attachments?: string;
	/** Tests only: how git's check of a remote is started. Otherwise under the agents' sandbox rule (invariant 2). */
	wrap?: Wrap;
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
	actions: BuildActions;
	/** M10c: commit offers; the window's Commit reaches `commit`, and no tool does (invariant 1). */
	offers: Offers;
	/** ADR-0042: orders, taken and ended through the conversation's tools and the window's Cancel order. */
	orders: Orders;
	channel: Channel<TokenSession>;
	/** M11a: lists a folder's files for the @ list. Reads only. */
	git: Git;
	/** ADR-0051: what the Git pane shows of each project folder, and the checks of its remote. The window's requests only (invariant 1). */
	repos: Repos;
	/** ADR-0053: the switch of a project folder to another branch. The window's request only (invariant 1). */
	gitActions: GitActions;
	/** ADR-0055: the clashing pulls that conversations merge. */
	fixes: Fixes;
	/** Lokkit's own worktrees: the page never gets a folder in it. */
	worktrees: string;
	/** M11b: Lokkit's app data folder, real path: no skill is read from it. */
	dataDir: string;
	/** Browser sign-ins to servers, one per server while it runs. The window's requests only: no tool reaches it (rule 1). */
	signIns: SignIns;
	/** M11c: the user's snippets, in `<dataDir>/snippets`: one library for every project and window. */
	snippets: Snippets;
}

export type InitResult = { ok: true; settings: AppSettingsView } | { ok: false; error: string };

/** The order tools' refusal for a session that has ended. */
const NOT_RUNNING = "This conversation isn't running.";
/** A project's key Lokkit has nothing saved under. */
const NOT_SAVED = "Lokkit no longer has that project saved.";
const OPEN_FIRST = "Open a project first.";
const BRANCHES_FAILED = "Couldn't list the branches.";
const FILES_FAILED = "Couldn't read the files.";
const COMMITS_FAILED = "Couldn't read the commits.";
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * M11a, M11b: where a session open in this window runs, read from its saved record only (no Builds
 * method runs): its Build's worktree, its feature's folder, or its project. Undefined for another window's session or one
 * that isn't running; `where` undefined when its Build's record is gone. `skills`: the project, for a feature's planner.
 */
function sessionWhere(sessions: Sessions, store: Store, owner: number, id: string): { cli: Cli; where: Where | undefined; skills?: string } | undefined {
	const folder = sessions.folder(owner, id);
	if (!folder) return undefined;
	if (folder.feature !== undefined) {
		const feature = store.snapshot(folder.project).groups?.find((g) => g.id === folder.feature)?.feature;
		return { cli: folder.cli, skills: folder.project, where: feature && { worktree: feature.worktree, gitDir: feature.gitDir } };
	}
	if (folder.build === undefined) return { cli: folder.cli, where: folder.project };
	// The saved record, read only: no Builds method runs here.
	const records = store.snapshot(folder.project).builds;
	const build = records.find((b) => b.id === folder.build);
	return { cli: folder.cli, where: build && { worktree: build.worktree, gitDir: build.gitDir } };
}

/**
 * The user's answer to a confirmation, asked in a native dialog by the Electron process. Only `true`
 * counts as yes: any other answer, a failed request or a closed channel is no (invariants 1 and 10).
 */
export function confirmOver(peer: Peer): (owner: number, confirmation: Confirmation) => Promise<boolean> {
	return async (owner, confirmation) => {
		try {
			return await peer.request("confirm", { owner, confirmation }) === true;
		} catch {
			return false;
		}
	};
}

/** How long a key's request may take. macOS can ask the user for the Mac's password first. */
const SECRET_TIMEOUT_MS = 2 * 60_000;

/** The server process's half: a key's encrypted text, which it keeps, or a key's text, which the caller uses once and never keeps. */
export interface Secrets {
	encrypt(text: string): Promise<{ ok: true; encrypted: string } | { ok: false; error: string }>;
	decrypt(encrypted: string): Promise<{ ok: true; text: string } | { ok: false; error: string }>;
}

/**
 * Encrypting and decrypting, done by the Electron process over the private channel, as `confirmOver` asks. A refusal, a
 * failure, a closed channel and no answer in time are all the same fixed words: no error's text is passed on or logged.
 */
export function secretsOver(peer: Peer, timeoutMs = SECRET_TIMEOUT_MS): Secrets {
	const ask = async (method: "secret:encrypt" | "secret:decrypt", value: string): Promise<string | undefined> => {
		let timer: NodeJS.Timeout | undefined;
		try {
			const answer = await Promise.race([peer.request(method, value), new Promise((resolve) => void (timer = setTimeout(resolve, timeoutMs)))]);
			return typeof answer === "string" && answer ? answer : undefined;
		} catch {
			return undefined;
		} finally {
			clearTimeout(timer);
		}
	};
	return {
		encrypt: async (text) => {
			const encrypted = await ask("secret:encrypt", text);
			return encrypted === undefined ? { ok: false, error: KEY_NOT_SAVED } : { ok: true, encrypted };
		},
		decrypt: async (encrypted) => {
			const text = await ask("secret:decrypt", encrypted);
			return text === undefined ? { ok: false, error: KEY_UNREADABLE } : { ok: true, text };
		},
	};
}

/** Serves the protocol on `port`. `shutdown` ends every session and closes the socket, once. */
export function serve(options: ServeOptions): { peer: Peer; shutdown(): Promise<void> } {
	const peer = new Peer(options.port);
	// One object for git, Builds, Sessions, skills and the setup command: an agent found by Check again is found by all of them.
	const home = options.env.HOME || homedir();
	const env: Record<string, string | undefined> = { ...options.env, PATH: searchPath(options.env.PATH, home) };
	let packaged = false;
	let reading: Promise<void> | undefined;
	let ready: Ready | undefined;
	let starting = false;
	let pathNote: string | undefined;
	let stopping: Promise<void> | undefined;
	const confirm = confirmOver(peer);
	const secrets = secretsOver(peer);

	/**
	 * Reads the login shell's PATH again, for a program installed since the last read. A failure keeps the PATH and
	 * becomes the "not found" note; a success clears it. Two at once share one shell. Running sessions keep theirs.
	 */
	function readPathAgain(): Promise<void> {
		return reading ??= readLoginPath(loginShell(env), env).then((read) => {
			if ("path" in read) env.PATH = searchPath(read.path, home);
			pathNote = "path" in read ? undefined : read.error;
		}).finally(() => {
			reading = undefined;
		});
	}

	/** A project's saved state for its windows, or the reason it can't be read. */
	function projectState(project: string | undefined): ProjectStateView {
		if (project === undefined || !ready) return EMPTY_PROJECT_STATE;
		try {
			const state = ready.store.snapshot(project);
			const { notes, defaults } = state;
			const plans = state.plans.map(plan => {
				const conversation = conversationOf(state, plan.id);
				return conversation ? { ...planView(plan), conversation } : planView(plan);
			});
			// A thread switched to another agent and closed before its first message resumes from its log (M8b).
			const threads = state.threads.map((t) => (t.claudeSessionId || t.codexThreadId || t.build || !ready!.store.hasConversation(project, t.id) ? t : { ...t, logged: true as const }));
			// Each agent's last reported list, for the selects beside Approve Build (M8b).
			const saved = ready.store.models();
			const models = Object.fromEntries((["claude", "codex"] as const).flatMap((cli) => (saved[cli] ? [[cli, saved[cli].list]] : [])));
			// Whether a Build's session is running is the one thing here that isn't saved state.
			const builds = buildViews(state).map((build) => ({ ...build, live: ready!.sessions.live(build.thread) }));
			// Read each time the state is sent: docs setup, or the user, may add the manifest at any time.
			const docsMissing = !existsSync(join(project, "docs", "engineering", "manifest.json"));
			// The cap (M6): counted here, so the window never counts on its own. Builds.start checks it again.
			const cap = buildCap(state.builds);
			const offers = offerViews(state);
			const orders = ready.orders.views(project, state);
			const groups = ready.orders.groups(project, state, orders);
			const folder = ready.repos.view(project);
			const work = ready.gitActions.view(project);
			return {
				checkout: ready.sessions.checkout(project), threads, plans, notes, builds, ...(Object.keys(models).length ? { models } : {}), ...(defaults !== undefined ? { defaults } : {}), ...(docsMissing ? { docsMissing } : {}),
				...(cap ? { buildCap: cap } : {}), ...(offers.length ? { offers } : {}), ...(orders.length ? { orders } : {}), ...(groups.length ? { groups } : {}), ...(state.fixes ? { fixes: state.fixes.map(fixView) } : {}), ...(folder ? { git: work && !("unread" in folder) ? { ...folder, ...("to" in work ? { switching: work } : { working: work }) } : folder } : {}),
			};
		} catch (error) {
			return { ...EMPTY_PROJECT_STATE, error: errorText(error) };
		}
	}

	/** Lokkit's own text for one event, and its kind: the Electron process decides whether it shows. */
	const notify = (project: string, kind: NotifyEvent["kind"], body: string) => peer.emit("notify", { project, kind, body } satisfies NotifyEvent);

	/**
	 * One Build event, posted after the write or exit that caused it, as Lokkit's own text (ADR-0019). The
	 * Electron process shows it only for a project open in a window. "stopped" only when the Build now
	 * reads paused. It never throws back into its caller.
	 */
	function notifyBuild(project: string, buildId: string, kind: NotifyKind): void {
		setImmediate(() => {
			try {
				if (!ready) return;
				const state = ready.store.snapshot(project);
				const build = buildViews(state).find((b) => b.id === buildId);
				if (!build || (kind === "stopped" && buildState(build, false) !== "paused")) return;
				// ADR-0047: its conversation is told too, whether or not a notification shows.
				if (kind === "stopped") ready.orders.buildStopped(project, buildId);
				// D8: a Build the user ordered merged isn't "ready" for them: the conversation checks it first.
				if (kind === "ready" && mergeOrdered(state, buildId)) return;
				const title = state.plans.find((p) => p.id === build.plan)?.title ?? "Untitled plan";
				notify(project, kind, notificationBody(basename(project), title, kind));
			} catch (error) {
				console.error(`lokkit: couldn't notify: ${errorText(error)}`);
			}
		});
	}

	/** Every change is sent to the Electron process, which passes it to the windows showing that project. */
	function pushState(project: string): void {
		peer.emit("state:changed", { project, state: projectState(project) });
	}

	async function init(value: unknown): Promise<InitResult> {
		const params = value as { userData?: unknown; pathNote?: unknown; packaged?: unknown } | null;
		if (ready || starting || typeof params?.userData !== "string" || (params.pathNote !== undefined && typeof params.pathNote !== "string") || (params.packaged !== undefined && typeof params.packaged !== "boolean")) {
			return { ok: false, error: "Lokkit refused that request." };
		}
		starting = true;
		const { userData } = params;
		pathNote = params.pathNote as string | undefined;
		packaged = params.packaged === true;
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
			// Orders (ADR-0042) is made once Sessions exists; a change reaches it through this binding.
			let orders: Orders | undefined;
			let signIns: SignIns | undefined;
			const store = new Store(join(userData, "projects"), {
				onChange: (project) => {
					orders?.changed(project);
					pushState(project);
				}, onBuildEvent: (project, build, kind) => notifyBuild(project, build, kind) });
			// Lokkit's only way to run git.
			const git = new Git(env, { wrap: options.wrap ?? ((bin, args) => wrapCommand(sandboxProfile([dataDir]), bin, args)) });
			const builds = new Builds({ store, git, env, root: worktrees.root, ...(worktrees.temps ? { temps: worktrees.temps } : {}), pathNote: note, onBuildEvent: (project, build, kind) => notifyBuild(project, build, kind) });
			// M10c (ADR-0032): made once Sessions exists; a claim's release reaches it through this binding.
			let offers: Offers | undefined;
			let repos: Repos | undefined;
			const sessions = new Sessions({
				prompts: options.prompts,
				env,
				events: {
					checkout: (project) => {
						pushState(project);
						// A claim or Lokkit's own hold may just have ended: what it did to the folder shows at once.
						if (repos?.knows(project)) void repos.read(project);
					},
					released: (project, id) => void offers?.released(project, id),
					// D7: a conversation's turn ended; an order it took or was woken for and never acted on stops. Then
					// Lokkit looks for what's due (a planner's turn ending makes its plan ready; a resume wakes once).
					idle: (_owner, project, id, mode) => orders?.idle(project, id, mode),
					free: (project) => orders?.look(project),
					event: (owner, id, event) => {
						// ADR-0042: get_work lists the orders that ended since the user's last message.
						if (event.type === "user") orders?.messaged(id);
						peer.emit("session:event", { owner, id, event });
						// ADR-0049: a card shows what a planner or its conversation is at.
						if (event.type === "status") orders?.moved(id);
					},
					exit: (owner, id, exitCode) => {
						// ADR-0042: its wakes are forgotten, and a due order whose conversation closed now waits for the user.
						orders?.exited(id);
						peer.emit("session:exit", { owner, id, exitCode });
					},
					halted: (id, what) => ready?.gitActions.halt(id, what),
					// The same for one the user closed, or whose window was closed or reloaded.
					closed: (id) => {
						orders?.exited(id);
						ready?.fixes.closed(id);
					},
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
					buildStarted: (_owner, project, build) => {
						orders?.buildStarted(project, build);
						pushState(project);
					},
					// The process exited on its own, not by close or quit: "stopped", if the Build now reads paused.
					buildStopped: (_owner, project, build) => notifyBuild(project, build, "stopped"),
					// The user answered a Build that was waiting for them. The store writes only if a marker was set.
					buildInput: (_owner, project, build) => void builds.userReplied(project, build),
					// M9a: a planner Home handed off to, for its window's list.
					opened: (owner, session) => peer.emit("session:opened", { owner, session }),
					// M9b: a planner asks or replied, as Lokkit's own words (ADR-0019). Electron shows it only for an open project.
					planner: (_owner, project, kind) => notify(project, kind, plannerBody(basename(project), kind)),
					// A card waits for the user's click: likewise.
					approval: (_owner, project) => notify(project, "approval", plannerBody(basename(project), "approval")),
				},
				// Each conversation's log (ADR-0024): written only here, by the store.
				log: store,
				// A new list is saved, and the session's window gets it beside Approve Build.
				savedModels: () => {
					const saved = store.models();
					return { ...(saved.claude ? { claude: saved.claude.list } : {}), ...(saved.codex ? { codex: saved.codex.list } : {}) };
				},
				saveModels: (cli, models, project) => {
					if (JSON.stringify(store.models()[cli]?.list) === JSON.stringify(models)) return;
					store.setModels(cli, models);
					pushState(project);
				},
				mcp: { command: options.execPath, args: [options.relay], socket: SOCKET },
				dataDir,
				pluginDir: options.pluginDir,
				skills: options.skills,
				feature: (project, planner) => builds.plannerFolder(project, planner),
				worktrees,
				// Row 43: set only through actions.ts, after the user confirms a wider choice.
				mcpAllowlist: (project) => store.serversOn(project),
				addedServers: () => store.connections().servers,
				signInTimes: (name, cli) => signIns?.times(name, cli) ?? 0,
				serverChanged: (name) => signIns?.forget(name),
				serverHeard: (name, cli, needed) => signIns?.heard(name, cli, needed),
				signInStatus: async (name, cli) => (await signIns?.status(name, cli)) ?? { ok: false, error: "" },
				decrypt: secrets.decrypt,
				connectorsOn: (project) => store.connectorsOn(project),
				// M9a: what Home's PlanHandoff card offers first; set through the window's requests only.
				plannerDefault: (project) => store.snapshot(project).defaults?.planner,
				pathNote: note,
				...(options.drivers ? { drivers: options.drivers } : {}),
				...(options.usage ? { usage: options.usage } : {}),
				...(options.connectors ? { connectors: options.connectors } : {}),
				// M11b T4: project skills are used only after the owner's yes in a native dialog.
				confirm,
			});
			// Browser sign-ins to servers: only the window's own requests below reach this, never a tool (rule 1).
			signIns = new SignIns({
				input: (name, cli) => sessions.signInInput(name, cli),
				installed: (cli) => sessions.installed(cli),
				on: (name) => store.serverOn(name),
				agents: options.signIns ?? { claude: claudeSignIn, codex: codexSignIn },
				open: async (address) => await peer.request("signin:open", address).catch(() => false) === true,
				changed: (name, cli, state) => {
					if (state === "signedIn") sessions.signedIn(name, cli);
					peer.emit("settings:changed", store.appSettings());
				},
			});
			const leaving = signIns;
			// Builds: starting, merging and discarding go through `actions`, each behind the user's
			// confirmation in a native dialog in the Electron process (invariants 1 and 10).
			orders = new Orders({ store, sessions, advance: (project, order, step, signal) => actions.advance(project, order, step, signal), whole: (project, group, signal) => actions.whole(project, group, signal), startPiece: (project, group, piece) => actions.startPiece(project, group, piece), revise: (project, group, piece) => actions.revisePiece(project, group, piece), full: (project) => builds.full(project), folder: (project, branch) => builds.folder(project, branch), notify: (project, title, kind) => notify(project, kind, notificationBody(basename(project), title, kind)), push: pushState });
			// ADR-0042: the ordered approve and merge mark what's in flight and stop orders through orders.ts.
			const actions = new BuildActions({ store, builds, sessions, git, confirm, orders, encrypt: secrets.encrypt, signOut: (name) => leaving.leave(name), signInNeeded: (name, cli) => leaving.needed(name, cli) });
			offers = new Offers({ store, git, sessions });
			repos = new Repos({ git, held: (project) => "lokkit" in (sessions.checkout(project).holder ?? {}), changed: (project) => {
				// Each agent hears of another branch with its next message; Orders, which may send one, looks at the read after this.
				const folder = repos!.view(project);
				if (folder && "branch" in folder) sessions.onBranch(project, folder.branch);
				pushState(project);
			}, orders, offers });
			const fixes = new Fixes({ store, git, sessions, root: worktrees.root, ...(worktrees.temps ? { temps: worktrees.temps } : {}) });
			const gitActions = new GitActions({ store, git, sessions, offers, repos, fixes, changed: pushState });
			const offered = offers;
			const ordering = orders;
			const channel = new Channel<TokenSession>({
				session: (token) => sessions.byToken(token),
				// propose's sink (M8c): a running session's context and one checked card. Nothing else of Sessions.
				call: (session, tool, args) => callTool(store, session, tool, args, builds, {
					context: (id) => sessions.proposalContext(id),
					post: (id, card) => sessions.postProposal(id, card),
					// M10c: a CommitOffer card saves its offer first; the window draws it from the state.
					offer: async (id, files, message) => {
						const result = await offered.offer(session.project, id, files, message);
						pushState(session.project);
						return result;
					},
				}, {
					// start_plan's sink (M9a): Home's one Plan handoff, for the calling session only.
					handoff: (id, choice) => sessions.planHandoff(undefined, id, choice),
				}, {
					// get_work's sink (M9c): which of the project's sessions are running. A read only.
					live: (project) => sessions.liveSessions(project),
				}, {
					// M10c: a fresh claim waits for the checkout's fingerprint, so the agent can't edit before it.
					claim: async (id) => {
						const result = sessions.claim(id);
						if (result.ok && result.fresh) await offered.claimed(result.fresh.project, id);
						return result.ok ? { ok: true, text: result.text } : result;
					},
				}, {
					// save_plan's sink: the notice that names the saved plan, in the calling session's chat only.
					planSaved: (id, plan) => sessions.postPlanSaved(id, plan),
				}, {
					// The order tools' sink (ADR-0042), for the calling session only: each path checks its own order,
					// and a Build it starts belongs to the conversation's own window.
					take: (id, input) => actions.takeOrder(id, input),
					several: (id, input) => actions.orderSeveral(id, input),
					approvePlan: async (id, plan) => {
						const owner = sessions.ownerOf(id);
						return owner === undefined ? { ok: false, error: NOT_RUNNING } : actions.approveOrdered(owner, session.project, id, plan);
					},
					mergeChecked: async (id, target, checked) => {
						const owner = sessions.ownerOf(id);
						return owner === undefined ? { ok: false, error: NOT_RUNNING } : "group" in target ? actions.mergeWhole(owner, session.project, id, target.group, checked) : actions.mergeOrdered(owner, session.project, id, target.plan, checked);
					},
					sendBack: (id, plan, note) => actions.sendBack(session.project, id, plan, note),
					ask: (id, input) => ordering.ask(session.project, id, input),
					end: (id, input) => ordering.endSeveral(session.project, id, input) ?? ordering.end(session.project, id, input),
					list: (id) => ordering.list(session.project, id),
				}, {
					// connections' sink (ADR-0046), for the calling session's own project: a read, and one card that saves nothing.
					read: () => actions.readConnections(session.project, session.cli),
					propose: (id, changes) => actions.proposeConnections(session.project, id, changes),
				}, {
					// git's sink (ADR-0055), for the calling session's own project: a read, and one action that the user's message must ask for.
					look: (id) => gitActions.look(id, session.project),
					act: (id, act, late) => gitActions.act(id, session.project, act, late),
				}),
			});
			// Before any window: a session started without the channel would have tools that can't save.
			await channel.listen(SOCKET);
			ready = { store, sessions, builds, actions, offers, orders, channel, git, repos, gitActions, fixes, worktrees: worktrees.root, dataDir, snippets: new Snippets(join(dataDir, "snippets")), signIns };
			// Main needs them before the first window: its theme.
			return { ok: true, settings: store.appSettings() };
		} catch (error) {
			starting = false;
			return { ok: false, error: errorText(error) };
		}
	}

	function shutdown(): Promise<void> {
		stopping ??= (async () => {
			if (!ready) return;
			const { sessions, builds, channel } = ready;
			// What closes now asks no other conversation and starts nothing.
			ready.orders.quit();
			ready.fixes.quit();
			const checks = Promise.all([ready.gitActions.close(), ready.repos.close()]);
			// No orphan agents or test commands: end every session and test run, then close the socket.
			await Promise.all([sessions.closeAll(), builds.closeTests(), ready.signIns.closeAll(), checks]).finally(() => channel.close());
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
		await Promise.all([ready.sessions.closeOwner(owner as number, { final }), ready.signIns.closeOwner(owner as number)]);
		return true;
	});

	window("session:start", ({ sessions, store }, { owner, project, payload }) => guard((error) => ({ ok: false, error }), () => {
		const request = parseStartRequest(payload);
		if (!request) return refused("session:start");
		if (project === undefined) return { ok: false, error: "Open a project first." };
		// M11b T4: each object must still be the project's; Sessions confirms and delivers the skills.
		if ("parts" in request) {
			const foreign = foreignRef(store.snapshot(project), request.parts);
			if (foreign) return { ok: false, error: foreign };
		}
		return sessions.start(owner, project, request);
	}));

	// M8b: a model and effort from the list the session's agent reported; Sessions checks them against it.
	window("session:set-model", ({ sessions }, { owner, payload }) => guard((error) => ({ ok: false, error }), () => {
		const request = parseSetModel(payload);
		return request ? sessions.setModel(owner, request.id, request.model, request.effort) : refused("session:set-model");
	}));

	// M8b: the other agent continues the conversation in a fresh session; Sessions decides whether it may.
	window("session:switch", ({ sessions }, { owner, payload }) => guard((error) => ({ ok: false, error }), () => {
		const request = parseSwitch(payload);
		return request ? sessions.switchSession(owner, request.id, request.target) : refused("session:switch");
	}));

	// M9a: the user clicked Plan on Home's card. On success the choice becomes the project's planner
	// default: only this request saves it, never the tool (invariant 1).
	window("session:plan-handoff", ({ sessions, store }, { owner, project, payload }) => guard((error) => ({ ok: false, error }), async () => {
		const request = parsePlanHandoff(payload);
		if (!request) return refused("session:plan-handoff");
		if (project === undefined) return { ok: false, error: "Open a project first." };
		const { id, ...choice } = request;
		const result = await sessions.planHandoff(owner, id, choice);
		if (result.ok) {
			try {
				store.setDefault(project, "planner", choice);
			} catch (error) {
				console.error(`lokkit: couldn't save the planner default: ${errorText(error)}`);
			}
		}
		return result;
	}));

	window("session:close", ({ sessions }, { owner, payload }) => guard(() => false, () => {
		const id = parseSessionId(payload);
		return id ? sessions.close(owner, id) : false;
	}));

	// The chat view (ADR-0021): a session belongs to its window, and every payload has exact keys.
	window("session:send", ({ sessions, store }, { owner, payload }) => guard<boolean | SendResult>(() => false, () => {
		const request = parseSend(payload);
		if (!request) return false;
		// M11b T4: skills and objects answer a SendResult; each object must still be its project's.
		if ("parts" in request) {
			const where = sessions.folder(owner, request.id);
			const foreign = where && foreignRef(store.snapshot(where.project), request.parts);
			if (foreign) return { ok: false, error: foreign };
			return sessions.sendParts(owner, request.id, request.parts, request.attachments);
		}
		// M11a: with attachments, Sessions reads them first and the answer waits for that.
		return sessions.send(owner, request.id, request.text, request.attachments);
	}));

	// M11a (ADR-0033): a pasted image, saved outside the data folder and outside every repository. The
	// bytes are sniffed there; the answer is the new file's path, which the window then attaches.
	window("attachment:save-image", (_ready, { project, payload }) => guard<SaveImageResult>((error) => ({ ok: false, error }), () => {
		const bytes = parseSaveImage(payload);
		if (!bytes) return refused("attachment:save-image") as SaveImageResult;
		if (project === undefined) return { ok: false, error: "Open a project first." };
		return saveImage(options.attachments ?? attachmentsRoot(homedir()), projectKey(project), bytes);
	}));

	// M11a: the @ list. The files of the window's project, or of one of its own sessions' folders (a
	// Build's worktree, by its recorded git directory). A read only: no path comes from the window.
	const fileLists = new Map<string, { at: number; files: Promise<string[]> }>();
	// The first-message screen's git note. The window gets the two folders' names, never a path.
	window("git:check", ({ git }, { project, payload }) => guard<GitCheckResult>((error) => ({ ok: false, error }), async () => {
		if (payload !== undefined) return refused("git:check") as GitCheckResult;
		if (project === undefined) return { ok: false, error: "Open a project first." };
		const { root, ...needs } = await git.buildNeeds(project);
		return { ok: true, ...needs, ...(root !== undefined ? { folder: basename(project), top: basename(root) } : {}) };
	}));

	// ADR-0051: the Git pane, for the tab's own project. What a read or a check found is in the pushed state.
	window("git:view", ({ repos }, { project, payload }) => guard<GitDoneResult>((error) => ({ ok: false, error }), async () => {
		if (payload !== undefined) return refused("git:view") as GitDoneResult;
		if (project === undefined) return { ok: false, error: OPEN_FIRST };
		await repos.read(project);
		return { ok: true };
	}));

	window("git:branches", ({ git, worktrees }, { project, payload }) => guard<GitBranchesResult>((error) => ({ ok: false, error }), async () => {
		const request = parseGitBranches(payload);
		if (!request) return refused("git:branches") as GitBranchesResult;
		if (project === undefined) return { ok: false, error: OPEN_FIRST };
		// Not even the reason, here or in the log: git's words can hold what neither may.
		const list = await git.branches(project, request.query).catch(() => undefined);
		if (!list) return { ok: false, error: BRANCHES_FAILED };
		// git writes real paths. Before the first Build there is no such folder, and none of the branches is in it.
		const own = `${existsSync(worktrees) ? realpathSync(worktrees) : worktrees}/`;
		const shown = ({ rows, total }: BranchGroup): BranchViews => ({
			total, rows: rows.map(({ worktree, ...row }) => worktree === undefined ? row : worktree.startsWith(own) ? { ...row, lokkit: true } : { ...row, worktree: shownPath(worktree, homedir()) }),
		});
		return { ok: true, ...(list.base === undefined ? {} : { base: list.base }), recent: shown(list.recent), remote: shown(list.remote), merged: shown(list.merged), ...(list.create ? { create: list.create } : {}) };
	}));

	window("git:fetch", ({ repos }, { project, payload }) => guard<GitDoneResult>((error) => ({ ok: false, error }), async () => {
		const request = parseGitFetch(payload);
		if (!request) return refused("git:fetch") as GitDoneResult;
		if (project === undefined) return { ok: false, error: OPEN_FIRST };
		await repos.check(project, request.asked);
		return { ok: true };
	}));

	window("git:cancel", ({ repos, gitActions }, { project, payload }) => guard<GitDoneResult>((error) => ({ ok: false, error }), () => {
		if (payload !== undefined) return refused("git:cancel") as GitDoneResult;
		if (project === undefined) return { ok: false, error: OPEN_FIRST };
		repos.cancel(project);
		gitActions.cancel(project);
		return { ok: true };
	}));

	// ADR-0054: what the two panels list, and the commit, the pull and the push. Only the tab's own project is ever read or changed.
	window("git:files", ({ git, offers, sessions, store }, { project, payload }) => guard<GitFilesResult>((error) => ({ ok: false, error }), async () => {
		if (payload !== undefined) return refused("git:files") as GitFilesResult;
		if (project === undefined) return { ok: false, error: OPEN_FIRST };
		const found = await git.uncommitted(project).catch(() => undefined);
		if (!found) return { ok: false, error: FILES_FAILED };
		const { changed, editing } = await offers.whose(project, found.files.map((file) => file.path));
		const { threads } = store.snapshot(project), { holder } = sessions.checkout(project);
		return {
			ok: true, ...found,
			files: found.files.map((file) => {
				const by = threads.filter((thread) => changed.get(file.path)?.includes(thread.id)).map(conversationName);
				return { ...file, ...(by.length ? { by } : {}), ...(editing?.files.has(file.path) && holder && "name" in holder ? { editing: holder.name } : {}) };
			}),
		};
	}));

	window("git:commits", ({ git }, { project, payload }) => guard<GitCommitsResult>((error) => ({ ok: false, error }), async () => {
		const request = parseGitCommits(payload);
		if (!request) return refused("git:commits") as GitCommitsResult;
		if (project === undefined) return { ok: false, error: OPEN_FIRST };
		try {
			const now = await git.summary(project);
			if (!now?.remote || now.branch === null || now.head === null) return { ok: false, error: COMMITS_FAILED };
			const { branch, head, remote, ahead } = now;
			const { commits, total } = await git.commitList(project, branch, request.way) ?? { commits: [], total: 0 };
			const more = request.way === "push" ? await git.pushable(project, remote.name, branch, head) : { ours: ahead ?? 0 };
			return { ok: true, branch, head, remote: remote.name, commits, total, ...(ahead === undefined ? { isNew: true as const } : {}), ...more };
		} catch {
			// Not even the reason: git's words can hold what neither the page nor the log may.
			return { ok: false, error: COMMITS_FAILED };
		}
	}));

	window("git:commit", ({ gitActions }, { owner, project, payload }) => guard<CommitResult>((error) => ({ ok: false, error }), () => {
		const request = parseGitCommit(payload);
		if (!request) return refused("git:commit") as CommitResult;
		return project === undefined ? { ok: false, error: OPEN_FIRST } : gitActions.commit(owner, project, request);
	}));

	window("git:pull", ({ gitActions }, { owner, project, payload }) => guard<PullResult>((error) => ({ ok: false, error }), () => {
		const request = parseGitPull(payload);
		if (!request) return refused("git:pull") as PullResult;
		return project === undefined ? { ok: false, error: OPEN_FIRST } : gitActions.pull(owner, project, request);
	}));

	window("git:push", ({ gitActions }, { project, payload }) => guard<PushResult>((error) => ({ ok: false, error }), () => {
		const request = parseGitPush(payload);
		if (!request) return refused("git:push") as PushResult;
		return project === undefined ? { ok: false, error: OPEN_FIRST } : gitActions.push(project, request);
	}));

	// ADR-0053: the user picked a branch, or typed a new one's name. What the folder and the orders do next follows from the read after it.
	window("git:switch", ({ gitActions, sessions }, { owner, project, payload }) => guard<SwitchResult>((error) => ({ ok: false, error }), async () => {
		const parsed = parseGitSwitch(payload);
		if (!parsed) return refused("git:switch") as SwitchResult;
		if (project === undefined) return { ok: false, error: OPEN_FIRST };
		const { conversation, ...request } = parsed;
		const result = await gitActions.switch(owner, project, request);
		// A wait's end is sent as it ends, when the switch is still there to show.
		if (!result.ok && "canceled" in result) pushState(project);
		// Only a live conversation of this tab's: the line goes in its log too.
		if (result.ok && result.switched && conversation !== undefined && sessions.ownerOf(conversation) === owner && sessions.liveSessions(project).some((s) => s.thread === conversation && s.mode === "home")) sessions.notice(conversation, switchNotice(request, result.switched));
		return result;
	}));

	// The one click on a card about git (rules 1 and 10): the card's id and yes or no, for exactly what this process holds.
	window("git:answer", ({ gitActions }, { owner, project, payload }) => guard<GitAnswerResult>((error) => ({ ok: false, error }), () => {
		const request = parseGitAnswer(payload);
		return request ? gitActions.answer(owner, project, request.id, request.yes) : refused("git:answer") as GitAnswerResult;
	}));
	// What a merged clash's card shows, by the card's id: a read.
	window("git:fix", ({ fixes }, { project, payload }) => guard<GitFixResult>((error) => ({ ok: false, error }), () => {
		const card = parseCardId(payload);
		if (card === null) return refused("git:fix") as GitFixResult;
		return project === undefined ? { ok: false, error: OPEN_FIRST } : fixes.files(project, card);
	}));

	window("files:search", ({ sessions, store, git }, { owner, project, payload }) => guard<FileSearchResult>((error) => ({ ok: false, error }), async () => {
		const request = parseFileSearch(payload);
		if (!request) return refused("files:search") as FileSearchResult;
		let where: Where | undefined = project;
		if (request.id !== undefined) {
			const own = sessionWhere(sessions, store, owner, request.id);
			// Another window's session, or one that isn't running, is refused: never answered from elsewhere.
			if (!own) return refused("files:search") as FileSearchResult;
			if (!own.where) return { ok: false, error: LIST_FAILED };
			where = own.where;
		}
		if (where === undefined) return { ok: false, error: "Open a project first." };
		const key = typeof where === "string" ? where : where.worktree;
		const now = Date.now();
		for (const [folder, list] of fileLists) if (now - list.at >= FILE_LIST_MS) fileLists.delete(folder);
		let list = fileLists.get(key);
		if (!list) fileLists.set(key, list = { at: now, files: git.files(where) });
		try {
			return { ok: true, ...searchFiles(await list.files, request.query) };
		} catch (error) {
			if (fileLists.get(key) === list) fileLists.delete(key);
			return { ok: false, error: error instanceof GitError && /not a git repository/i.test(error.stderr) ? NOT_A_REPOSITORY : LIST_FAILED };
		}
	}));

	// M11b T2: the / list's skills, for the window's project and an agent, or for one of its own
	// sessions (its agent, and its Build's worktree). Reads SKILL.md front matter only: starts nothing.
	window("skills:list", ({ sessions, store, dataDir }, { owner, project, payload }) => guard<SkillListResult>((error) => ({ ok: false, error }), async () => {
		const request = parseSkillList(payload);
		if (!request) return refused("skills:list") as SkillListResult;
		let cli = "cli" in request ? request.cli : undefined;
		let folder = project;
		if ("id" in request) {
			const own = sessionWhere(sessions, store, owner, request.id);
			if (!own) return refused("skills:list") as SkillListResult;
			if (!own.where) return { ok: false, error: "Lokkit couldn't find this Build's worktree." };
			cli = own.cli;
			folder = own.skills ?? (typeof own.where === "string" ? own.where : own.where.worktree);
		}
		if (folder === undefined || cli === undefined) return { ok: false, error: "Open a project first." };
		const bundled = options.skills instanceof Error ? [] : options.skills;
		const found = await findSkills({ cli, folder, env, dataDir, pluginDir: options.pluginDir, bundled });
		return { ok: true, skills: found.map(skillHit) };
	}));

	// M11b T3: a plan, conversation or Build of the window's project as it is now, for the @ list's
	// pill and its preview. A read of the saved state: the window keeps it and sends it back as data.
	window("object:snapshot", ({ sessions, store }, { project, payload }) => guard<SnapshotResult>((error) => ({ ok: false, error }), () => {
		const ref = parseObjectRef(payload);
		if (!ref) return refused("object:snapshot") as SnapshotResult;
		if (project === undefined) return { ok: false, error: "Open a project first." };
		const snapshot = objectSnapshot(store.snapshot(project), ref.kind, ref.id, new Date().toISOString(), (thread) => sessions.live(thread));
		return snapshot ? { ok: true, snapshot } : { ok: false, error: "That isn't in this project any more." };
	}));

	// M11c: a live session's own commands, for the / list, and one run: only the window's own session,
	// checked again by Sessions after any wait. A run is the agent's own command, never a message.
	window("commands:list", ({ sessions }, { owner, payload }) => guard<CommandListResult>((error) => ({ ok: false, error }), () => {
		const request = parseCommandList(payload);
		return request ? sessions.commands(owner, request.id) : refused("commands:list") as CommandListResult;
	}));

	window("commands:run", ({ sessions }, { owner, payload }) => guard<CommandRunResult>((error) => ({ ok: false, error }), () => {
		const request = parseCommandRun(payload);
		return request ? sessions.runCommand(owner, request.id, request.command, request.args) : refused("commands:run") as CommandRunResult;
	}));

	// M11c: the user's snippets, the same for every project: by name and the revision the window read,
	// never a path. A stale revision is a conflict that changes nothing (snippets.ts).
	window("snippets:list", ({ snippets }, { payload }) => guard<SnippetListResult>((error) => ({ ok: false, error }), async () => {
		if (payload !== undefined) return refused("snippets:list") as SnippetListResult;
		const listed = await snippets.list();
		return { ok: true, ...listed, folder: shownPath(listed.folder, homedir()) };
	}));

	window("snippets:read", ({ snippets }, { payload }) => guard<SnippetRead>((error) => ({ ok: false, error }), () => {
		const request = parseSnippetName(payload);
		return request ? snippets.read(request.name) : refused("snippets:read") as SnippetRead;
	}));

	window("snippets:create", ({ snippets }, { payload }) => guard<SnippetSaved>((error) => ({ ok: false, error }), () => {
		const request = parseSnippetCreate(payload);
		return request ? snippets.create(request.name, request.text) : refused("snippets:create") as SnippetSaved;
	}));

	window("snippets:save", ({ snippets }, { payload }) => guard<SnippetSaved>((error) => ({ ok: false, error }), () => {
		const request = parseSnippetSave(payload);
		return request ? snippets.save(request.name, request.revision, request.text, request.newName) : refused("snippets:save") as SnippetSaved;
	}));

	// Read, confirm in the window's native dialog, then delete only if it's still the revision shown:
	// a Cancel, or a change while the dialog was open, deletes nothing.
	window("snippets:remove", ({ snippets }, { owner, payload }) => guard<SnippetRemoved>((error) => ({ ok: false, error }), async () => {
		const request = parseSnippetRemove(payload);
		if (!request) return refused("snippets:remove") as SnippetRemoved;
		const current = await snippets.read(request.name);
		if (!current.ok) return current;
		if (current.revision !== request.revision) return { ok: false, error: `${current.name} changed outside Lokkit.`, conflict: true };
		if (!(await confirm(owner, snippetDeleteConfirmation(current.name)))) return { ok: false, error: "Canceled. Nothing was deleted.", canceled: true };
		return snippets.remove(current.name, request.revision);
	}));

	window("session:stop", ({ sessions }, { owner, payload }) => {
		const id = parseSessionId(payload);
		if (id) sessions.stop(owner, id);
	});

	window("session:answer", ({ sessions }, { owner, payload }) => guard(() => false, () => {
		const request = parseAnswer(payload);
		return request ? sessions.answer(owner, request.id, request.questionId, request.answers) : false;
	}));

	// The one click that sends an email (rules 1 and 10): the card's id and yes or no, for the exact call the driver holds.
	window("email:answer", ({ sessions }, { owner, payload }) => guard(() => false, () => {
		const request = parseEmailAnswer(payload);
		return request ? sessions.answerEmail(owner, request.id, request.emailId, request.send) : false;
	}));

	// The one click on a connection card (rules 1 and 10): the card's id, for the exact change this process stored.
	window("connections:approve", async (ready, { owner, payload }): Promise<ConnectionCardResult> => {
		const id = parseCardId(payload);
		return id === null ? refused("connections:approve") as ConnectionCardResult : told(ready, ready.actions.approveConnections(owner, id));
	});

	window("connections:decline", ({ actions }, { owner, payload }): ConnectionCardResult => {
		const id = parseCardId(payload);
		return id === null ? refused("connections:decline") as ConnectionCardResult : actions.declineConnections(owner, id);
	});

	// The one click on a split card (rules 1 and 10): the card's id, for the exact split this process holds.
	window("split:approve", ({ actions }, { owner, payload }): SplitResult | Promise<SplitResult> => {
		const id = parseCardId(payload);
		return id === null ? refused("split:approve") as SplitResult : actions.approveSplit(owner, id);
	});

	// M9c (ADR-0030): the window asks its Home what's next after the user came back. Skipped while a
	// Build of the project is ready to review, so Lokkit's own turn never holds up its Merge (invariant 4).
	window("session:what-now", ({ sessions, store }, { owner, project, payload }) => guard((error): WhatNowResult => ({ ok: false, error }), (): WhatNowResult | Promise<WhatNowResult> => {
		const id = parseSessionId(payload);
		if (!id || project === undefined) return { ok: false, error: REFUSED };
		if (buildViews(store.snapshot(project)).some((b) => b.status === "active" && b.ready)) return { ok: false, error: "Skipped: a Build is ready to review." };
		return sessions.whatNow(owner, id);
	}));

	window("session:history", ({ sessions }, { owner, payload }) => guard(() => null, () => {
		const id = parseSessionId(payload);
		return id ? sessions.history(owner, id) : null;
	}));

	// M10b: a saved thread's log, read-only, for an ended conversation or worker shown in the window. Only a thread
	// saved in the window's own project; anything else is null. A log that can't be read is empty.
	window("thread:log", ({ store }, { project, payload }) => guard(() => null, () => {
		const id = parseSessionId(payload);
		if (!id || project === undefined || !store.snapshot(project).threads.some((t) => t.id === id)) return null;
		try {
			return store.readConversation(project, id);
		} catch {
			return [];
		}
	}));

	// Sign-in (ADR-0021): the CLI's own status and login. A window gets only yes or no, the version and cleaned
	// text lines, never a token, an email or an organisation (invariant 6). Check again (`again`) on an agent that
	// isn't found reads the login shell's PATH again first, in the packaged app only: `npm start` keeps its own.
	window("auth:status", ({ sessions }, { payload }) => guard<AuthStatus>(() => ({ signedIn: false, unknown: true }), async () => {
		const request = parseAuthStatus(payload);
		if (!request) return refused("auth:status") as AuthStatus;
		const status = await sessions.authStatus(request.cli);
		if (!status.missing || !request.again || !packaged) return status;
		await readPathAgain();
		return sessions.authStatus(request.cli);
	}));

	window("usage:get", ({ sessions }, { payload }) => guard<UsageResult>((error) => ({ ok: false, error }), () => {
		const cli = parseAuthLogin(payload);
		return cli ? sessions.usage(cli) : refused("usage:get") as UsageResult;
	}));

	window("auth:login", ({ sessions }, { owner, payload }) => guard((error) => ({ signedIn: false, error }), () => {
		const cli = parseAuthLogin(payload);
		if (!cli) return refused("auth:login");
		return sessions.login(cli, (text) => peer.emit("auth:line", { owner, cli, text }));
	}));
	// Any window may cancel: a login is the CLI's, one at a time, and `auth:login` answers every window waiting on it.
	window("auth:cancel", ({ sessions }, { payload }) => guard(() => false, () => {
		const cli = parseAuthLogin(payload);
		return cli ? sessions.cancelLogin(cli) : false;
	}));

	// Read once when a window opens a project. L25: its commit offers are then checked against the checkout, behind the answer; a change is pushed.
	window("state:get", ({ offers, fixes }, { project }) => guard((error) => ({ ...EMPTY_PROJECT_STATE, error }), () => {
		if (project !== undefined) {
			void offers.reconcile(project);
			void fixes.opened(project);
		}
		return projectState(project);
	}));

	// Saved state: always the window's own project. A refusal from the store is its message.
	const stored = async <T extends object>(project: string | undefined, valid: boolean, work: (project: string) => StoreResult<T> | Promise<StoreResult<T>>): Promise<StoreResult<T>> => {
		if (!valid || project === undefined) return { ok: false, error: REFUSED };
		try {
			return await work(project);
		} catch (error) {
			if (!(error instanceof StoreError)) console.error(error);
			return { ok: false, error: error instanceof StoreError ? error.message : `Something went wrong: ${errorText(error)}` };
		}
	};

	window("plan:get", ({ store }, { project, payload }) => {
		const id = parsePlanId(payload);
		return stored(project, id !== null, (project): PlanResult => {
			const read = store.getPlan(project, id!);
			// The one place the proposal leaves the server for a window: the revision it led to, read by the user.
			const { builds: all } = store.snapshot(project);
			const build = all.find((b) => b.status === "active" && b.planChange?.revision === id);
			const change = build?.planChange;
			return { ok: true, ...read, plan: planView(read.plan), ...(build && change ? { proposal: { build: build.id, reason: change.reason, text: change.proposal } } : {}) };
		});
	});

	window("plan:diff", ({ store }, { project, payload }) => {
		const id = parsePlanId(payload);
		return stored(project, id !== null, (project): DiffResult => {
			const plan = store.getPlan(project, id!);
			if (plan.plan.basedOn === undefined) return { ok: false, error: "This plan doesn't revise another plan." };
			const base = store.getPlan(project, plan.plan.basedOn);
			return { ok: true, base: planView(base.plan), plan: planView(plan.plan), sections: diffPlans(base.text, plan.text) };
		});
	});

	window("plan:clear", ({ store }, { project, payload }) => {
		const id = parsePlanId(payload);
		return stored(project, id !== null, (project): PlanChangeResult => ({ ok: true, plan: planView(store.clearPlan(project, id!, "user")) }));
	});

	window("plan:restore", ({ store }, { project, payload }) => {
		const id = parsePlanId(payload);
		return stored(project, id !== null, (project): PlanChangeResult => ({ ok: true, plan: planView(store.restorePlan(project, id!, "user")) }));
	});

	window("thread:rename", ({ store, sessions }, { project, payload }) => {
		const request = parseRename(payload);
		return stored(project, request !== null, (project): ThreadResult => {
			const thread = store.renameThread(project, request!.id, request!.title);
			sessions.renamed(project, thread.id, thread.title!);
			return { ok: true, thread };
		});
	});

	window("thread:resume", ({ store, sessions, actions }, { owner, project, payload }) => guard<SessionResult>((error) => ({ ok: false, error }), () => {
		// M10b: an optional `message` is the user's Reply, sent as the resumed session's first message.
		const request = parseThreadResume(payload);
		if (!request) return { ok: false, error: REFUSED };
		if (project === undefined) return { ok: false, error: "Open a project first." };
		let thread;
		try {
			thread = store.snapshot(project).threads.find((t) => t.id === request.id);
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
		if (!thread) return { ok: false, error: "That thread isn't saved in this project." };
		// A Build's thread opens through its Build, in its worktree, never as a Discuss or Plan session.
		if (thread.mode === "build") {
			if (thread.build === undefined) return { ok: false, error: "That thread has no Build." };
			return actions.resume(owner, project, { buildId: thread.build, message: request.message });
		}
		return sessions.resume(owner, project, thread, request.message);
	}));

	// Builds: always the window's own project, and only its Builds. `actions` asks the user in a native
	// dialog, through the Electron process, before it starts, merges or discards one.
	const build = async <R extends { ok: boolean }>(owner: number, project: string | undefined, valid: boolean, work: (owner: number, project: string) => Promise<R>): Promise<R | { ok: false; error: string }> => {
		if (!valid) return { ok: false, error: REFUSED };
		if (project === undefined) return { ok: false, error: "Open a project first." };
		try {
			return await work(owner, project);
		} catch (error) {
			console.error(error);
			return { ok: false, error: `Something went wrong: ${errorText(error)}` };
		}
	};

	window("build:approve", ({ actions }, { owner, project, payload }): Promise<ApproveResult> => {
		const request = parseBuildApprove(payload);
		return build(owner, project, request !== null, (owner, project) => actions.approve(owner, project, request!));
	});

	window("build:resume", ({ actions }, { owner, project, payload }): Promise<SessionResult> => {
		const request = parseBuildResumeReply(payload);
		return build(owner, project, request !== null, (owner, project) => actions.resume(owner, project, request!));
	});

	window("build:review", ({ actions, offers }, { owner, project, payload }): Promise<ReviewResult> => {
		const id = parseBuildId(payload);
		return build(owner, project, id !== null, async (_owner, project) => {
			const result = await actions.review(project, id!);
			// L25: the refusal lists the open offers, so they're brought in line with the checkout first.
			if (result.ok && "refused" in result.review.merge && result.review.merge.uncommitted) await offers.reconcile(project);
			return result;
		});
	});

	window("build:request-changes", ({ actions }, { owner, project, payload }): Promise<ChangesResult> => {
		const request = parseBuildChanges(payload);
		return build(owner, project, request !== null, (owner, project) => actions.requestChanges(owner, project, request!));
	});

	window("build:merge", ({ actions, offers }, { owner, project, payload }): Promise<MergeResult> => {
		const request = parseBuildMerge(payload);
		return build(owner, project, request !== null, async (owner, project) => {
			const result = await actions.merge(owner, project, request!);
			if (!result.ok && result.uncommitted) await offers.reconcile(project);
			return result;
		});
	});

	window("build:discard", ({ actions }, { owner, project, payload }): Promise<DiscardResult> => {
		const id = parseBuildId(payload);
		return build(owner, project, id !== null, (owner, project) => actions.discard(owner, project, id!));
	});

	// A plan change (ADR-0018). Delivery and dismissal need no confirmation; the switch takes it in actions.ts.
	window("build:deliver-plan-change", ({ actions }, { owner, project, payload }): Promise<DeliverResult> => {
		const request = parseBuildResume(payload);
		return build(owner, project, request !== null, (owner, project) => actions.deliverPlanChange(owner, project, request!));
	});

	window("build:approve-revision", ({ actions }, { owner, project, payload }): Promise<RevisionResult> => {
		const request = parseRevisionApprove(payload);
		return build(owner, project, request !== null, (owner, project) => actions.approveRevision(owner, project, request!));
	});

	window("build:dismiss-plan-change", ({ actions }, { owner, project, payload }): Promise<DismissResult> => {
		const request = parseBuildResume(payload);
		return build(owner, project, request !== null, (owner, project) => actions.dismissPlanChange(owner, project, request!));
	});

	// Docs setup: the window names nothing, not even a path; the action reads the project itself.
	window("docs:init", async ({ actions }, { owner, project, payload }): Promise<DocsInitResult> => {
		const result = await build(owner, project, payload === undefined, (owner, project) => actions.initDocs(owner, project));
		if (project !== undefined) pushState(project);
		return result;
	});

	// M10a: Cancel merge or Cancel setup while it waits for the checkout. Only this window's own project;
	// a wait that already started acting is no longer waiting, so this changes nothing then.
	// M10c (ADR-0032): the user's Commit on an offer, with the message the card shows. Waits for the checkout like a merge.
	window("offer:commit", ({ offers, orders }, { owner, project, payload }): Promise<OfferResult> => {
		const request = parseOfferCommit(payload);
		return build(owner, project, request !== null, async (owner, project) => {
			const pending = offers.commit(owner, project, request!.id, request!.message);
			pushState(project);
			const result = await pending;
			pushState(project);
			// A group may wait for exactly this commit.
			orders.recheck(project);
			return result.ok ? { ok: true as const } : result;
		});
	});

	// M10c: Not now. The offer stays, with a single Commit.
	window("offer:decline", ({ store }, { project, payload }) => guard((error): OfferResult => ({ ok: false, error }), (): OfferResult => {
		const id = parseOfferDecline(payload);
		if (id === null) return { ok: false as const, error: REFUSED };
		if (project === undefined) return { ok: false as const, error: "Open a project first." };
		try {
			store.declineOffer(project, id);
		} catch (error) {
			if (error instanceof StoreError) return { ok: false as const, error: error.message };
			throw error;
		}
		pushState(project);
		return { ok: true as const };
	}));

	// ADR-0042: the order line's Cancel order, for an order of the window's own project. No tool reaches it.
	window("order:cancel", ({ orders }, { project, payload }) => guard((error): OrderCancelResult => ({ ok: false, error }), (): OrderCancelResult => {
		const id = parseOrderCancel(payload);
		if (id === null) return { ok: false, error: REFUSED };
		if (project === undefined) return { ok: false, error: "Open a project first." };
		const result = orders.cancel(project, id);
		pushState(project);
		return result;
	}));

	// ADR-0049: the user's answer about one piece, or a whole large feature, and Try again, for an order of the window's own project. No tool reaches them.
	window("group:answer", ({ orders }, { project, payload }) => guard((error): GroupResult => ({ ok: false, error }), (): GroupResult => {
		const request = parseGroupAnswer(payload);
		if (request === null) return { ok: false, error: REFUSED };
		if (project === undefined) return { ok: false, error: "Open a project first." };
		return orders.answer(project, request.id, request.piece, request.answer);
	}));

	window("group:retry", ({ orders }, { project, payload }) => guard((error): GroupResult => ({ ok: false, error }), (): GroupResult => {
		const request = parseGroupRetry(payload);
		if (request === null) return { ok: false, error: REFUSED };
		if (project === undefined) return { ok: false, error: "Open a project first." };
		return orders.retry(project, request.id, request.piece);
	}));

	window("checkout:cancel-wait", ({ sessions, orders }, { project, payload }) => guard(() => false, () => {
		const what = parseCancelWait(payload);
		if (what === null || project === undefined || !sessions.cancelWait(project, what)) return false;
		// ADR-0042: the user canceled a merge's wait, so an order to merge that Build is canceled with it.
		if ("build" in what) orders.waitCanceled(project, what.build);
		return true;
	}));

	// Settings (ADR-0043): one project's settings, which may not be the tab's own, so each request names the project's
	// key and never a path. Only a saved project's key answers, or the tab's own, which main names, before Lokkit has
	// saved anything for it. No tool reaches these (invariant 1).
	const settings = async <P extends { key: string }, R extends { ok: boolean }>({ store }: Ready, project: string | undefined, request: P | null, work: (path: string, request: P) => Promise<R> | R): Promise<R | { ok: false; error: string }> => {
		if (request === null) return { ok: false, error: REFUSED };
		try {
			const path = store.savedPath(request.key) ?? (project !== undefined && projectKey(project) === request.key ? project : undefined);
			return path === undefined ? { ok: false, error: NOT_SAVED } : await work(path, request);
		} catch (error) {
			if (error instanceof StoreError) return { ok: false, error: error.message };
			console.error(error);
			return { ok: false, error: `Something went wrong: ${errorText(error)}` };
		}
	};
	const keyOnly = (payload: unknown) => {
		const key = parseProjectKey(payload);
		return key === null ? null : { key };
	};

	window("settings:project", (ready, { project, payload }): Promise<ProjectSettingsResult> => settings(ready, project, keyOnly(payload), (path): ProjectSettingsResult => {
		const { defaults, setupCommand, testCommand } = ready.store.snapshot(path);
		const saved = ready.store.models();
		return {
			ok: true, name: basename(path), defaults: defaults ?? {}, ...(setupCommand !== undefined ? { setupCommand } : {}), ...(testCommand !== undefined ? { testCommand } : {}),
			models: { ...(saved.claude ? { claude: saved.claude.list } : {}), ...(saved.codex ? { codex: saved.codex.list } : {}) },
		};
	}));

	// M9a: the project's conversation and planner defaults, and the away time. No confirmation: a default grants nothing,
	// and every start checks it again. The store checks every choice against the saved lists; a refusal writes nothing.
	window("settings:defaults", (ready, { project, payload }): Promise<DefaultsResult> => settings(ready, project, parseSettingsDefaults(payload), (path, { defaults }): DefaultsResult =>
		({ ok: true, defaults: ready.store.setDefaults(path, defaults) })));

	window("settings:setup-command", (ready, { owner, project, payload }): Promise<SetupCommandResult> => settings(ready, project, parseSetupCommand(payload), (path, { command }) =>
		ready.actions.setSetupCommand(owner, path, command)));

	window("settings:test-command", (ready, { owner, project, payload }): Promise<TestCommandResult> => settings(ready, project, parseSetupCommand(payload), (path, { command }) =>
		ready.actions.setTestCommand(owner, path, command)));

	// The MCP servers, seen from one project: names, where they are on, commands, and variables' names. Never a value, env, args or headers.
	window("settings:connections", (ready, { project, payload }): Promise<McpServersResult> => settings(ready, project, keyOnly(payload), (path) =>
		ready.actions.connections(path)));

	// The account's connectors, for every project: names and states. Their addresses and ids stay in this process.
	window("settings:connectors", ({ sessions }, { payload }) => guard<ConnectorsResult>((error) => ({ ok: false, error }), async () => {
		if (payload !== undefined) return refused("settings:connectors") as ConnectorsResult;
		const read = await sessions.connectors();
		return read.ok ? { ...read, connectors: read.connectors.map(({ name, needsSignIn }) => ({ name, needsSignIn, ...(showsEmail(name) ? { showsEmail: true as const } : {}) })) } : read;
	}));

	// Every tab hears of a change, so one that shows the servers reads them again.
	const told = async <R extends { ok: boolean }>({ store }: Ready, work: Promise<R>): Promise<R> => {
		const result = await work;
		if (result.ok) peer.emit("settings:changed", store.appSettings());
		return result;
	};

	window("settings:connection", (ready, { owner, project, payload }): Promise<ConnectionResult> => settings(ready, project, parseConnection(payload), (path, request) =>
		told(ready, ready.actions.setConnection(owner, path, request))));

	window("settings:server-save", (ready, { owner, project, payload }): Promise<ServerSaveResult> => settings(ready, project, parseServerSave(payload), (path, { server }) =>
		told(ready, ready.actions.saveServer(owner, path, server))));

	window("settings:server-remove", (ready, { owner, project, payload }): Promise<ServerRemoveResult> => settings(ready, project, parseServerRemove(payload), (_path, { name }) =>
		told(ready, ready.actions.removeServer(owner, name))));

	// A server's browser sign-in, by one agent's own CLI (settings README §9). The answers hold a state and the CLI's reason, never an address.
	const signIn = (method: WindowMethod, work: (signIns: SignIns, request: { name: string; cli: Cli }, owner: number) => Promise<SignInResult>) =>
		window(method, async ({ signIns }, { owner, payload }) => {
			const request = parseSignIn(payload);
			return request ? work(signIns, request, owner) : refused(method);
		});
	signIn("signin:status", (all, { name, cli }) => all.status(name, cli));
	signIn("signin:start", (all, { name, cli }, owner) => all.start(owner, name, cli));
	signIn("signin:open-again", (all, { name, cli }, owner) => all.openAgain(owner, name, cli));
	signIn("signin:cancel", (all, { name, cli }, owner) => all.cancel(owner, name, cli));
	signIn("signin:out", (all, { name, cli }) => all.out(name, cli));

	// The whole app's settings. A change is saved first, then told to main, which tells every tab: a failed write tells no one.
	window("settings:get", ({ store }, { payload }): AppSettingsResult =>
		payload === undefined ? { ok: true, settings: store.appSettings() } : { ok: false, error: REFUSED });

	window("settings:set", ({ store }, { payload }): AppSettingsResult => {
		const setting = parseAppSetting(payload);
		if (setting === null) return { ok: false, error: REFUSED };
		try {
			const settings = store.setAppSetting(setting);
			peer.emit("settings:changed", settings);
			return { ok: true, settings };
		} catch (error) {
			console.error(error);
			return { ok: false, error: "Lokkit couldn't save that. Nothing changed." };
		}
	});

	// File → Re-link Moved Project…: the Electron process shows the list and the confirmation, then names
	// the saved state to move into its window's project.
	peer.handle("relink:list", () => {
		if (!ready) return { ok: false, error: REFUSED };
		try {
			return { ok: true, orphans: ready.store.orphans() };
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
	});

	peer.handle("relink:apply", (value) => {
		const { key, project } = (value ?? {}) as { key?: unknown; project?: unknown };
		if (!ready || typeof key !== "string" || typeof project !== "string") return { ok: false, error: REFUSED };
		try {
			ready.store.relink(key, project);
			return { ok: true };
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
	});

	// The project to reopen at launch: read once, before the first window, and saved as project windows open and gain focus.
	peer.handle("last:get", () => {
		if (!ready) return { ok: false, error: REFUSED };
		const path = ready.store.lastProject();
		return { ok: true, ...(path !== undefined ? { path } : {}) };
	});

	peer.handle("last:set", (value) => {
		const { path } = (value ?? {}) as { path?: unknown };
		if (!ready || typeof path !== "string") return { ok: false, error: REFUSED };
		try {
			ready.store.setLastProject(path);
			// The user is back in this project, perhaps from a terminal: what waits for its folder is looked at again (ADR-0052).
			ready.orders.recheck(path);
			return { ok: true };
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
	});

	// The open screen's list, and the path one of its keys stands for: the page only ever names the key.
	// With `project`, the asking tab's own, that one is listed and selected: the Project select in Settings.
	peer.handle("recent:list", (value) => {
		const { project } = (value ?? {}) as { project?: unknown };
		if (!ready || (project !== undefined && typeof project !== "string")) return { ok: false, error: REFUSED };
		try {
			return { ok: true, ...ready.store.recentProjects(homedir(), project) };
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
	});

	peer.handle("recent:path", (value) => {
		const { key } = (value ?? {}) as { key?: unknown };
		if (!ready || typeof key !== "string") return { ok: false, error: REFUSED };
		const path = ready.store.savedPath(key);
		return path === undefined ? { ok: false, error: NOT_SAVED } : { ok: true, path };
	});

	// The top folder of the repository a project is inside, for the Electron process alone to open.
	peer.handle("project:top", async (value) => {
		const { project } = (value ?? {}) as { project?: unknown };
		if (!ready || typeof project !== "string") return { ok: false, error: REFUSED };
		try {
			const repo = await ready.git.repoState(project);
			return !repo.ok && repo.reason === "not-the-root" ? { ok: true, path: repo.root } : { ok: false, error: "This project isn't inside a repository any more, or it is the top folder now." };
		} catch (error) {
			return { ok: false, error: errorText(error) };
		}
	});

	peer.onClose(() => void shutdown());
	return { peer, shutdown };
}

/** A clashing pull for the page, without its folder, its commits or its git directory. */
const fixView = ({ id, conversation, branch, remote, state, card, files = [], total = files.length }: FixRecord): PullFixView => ({ id, conversation, branch, remote, state, ...(card ? { card } : {}), files: files.slice(0, MAX_LISTED), total });

/** M10c: a project's commit offers as a window draws them, each named by its conversation. */
function offerViews(state: ProjectState): OfferView[] {
	const offers = state.offers ?? [];
	const name = (conversation: string) => {
		const thread = state.threads.find((t) => t.id === conversation);
		return thread ? conversationName(thread) : "another conversation";
	};
	return offers.map((o) => ({
		id: o.id, conversation: o.conversation, name: name(o.conversation), files: o.files, message: o.message, state: o.state,
		...(o.commit ? { commit: { sha: o.commit.sha, branch: o.commit.branch, files: o.commit.files } } : {}),
		taken: o.taken.map((t) => {
			const by = offers.find((other) => other.id === t.offer);
			return { path: t.path, conversation: by ? name(by.conversation) : "another conversation", sha: t.sha };
		}),
		...(o.changed?.length ? { changed: o.changed } : {}), ...(o.clean?.length ? { clean: o.clean } : {}),
	}));
}

// The user's Build actions: approve, resume, review, request changes, merge, discard, a plan change's
// delivery, approval and dismissal, saving the setup command and the MCP servers, and setting up the engineering docs. `main.ts` calls them from its IPC handlers, always for the sender window's own
// project. No Electron here, so tests drive every path with a fake confirmation.
//
// Invariants 1 and 10: starting, merging and discarding a Build, switching it to a revised plan, and
// saving the setup command, the test command or a wider choice of MCP servers each happen only after `confirm` resolves true, and so does docs setup,
// which is invariant 4's second exception: the one commit Lokkit makes on the user's branch outside a merge. `main.ts` answers it from a
// native dialog whose text is built in policy.ts from this process's own data. Nothing else in the app
// calls Builds.start, merge, discard or switchPlan, or Store.setSetupCommand, setTestCommand, setMcpAllowlist,
// setConnections or setConnectors (a test checks). Every
// answer is a result: nothing throws.
//
// ADR-0042: the one other way to start or merge a Build is the user's order. `approveOrdered` and `mergeOrdered` run
// only for an open order the user's own message gave (orders.ts), with no dialog: the order is the user's yes. Each
// checks the order is still open just before `builds.start` or `builds.merge`, which re-run every check of their own.
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { applyInit, planInit, type InitPlan } from "../../docs/docs.ts";
import { SPOKE_FILES } from "../../docs/format.ts";
import { conversationName } from "../renderer/labels.ts";
import { onBranch, type BuildChoice, type Builds, type FolderTrouble, type MadeFeature, type UpdateResult } from "./builds.ts";
import type { Git } from "./git.ts";
import { goesOn, isWhole, pieceBlock } from "./groups.ts";
import { asideNotice, clashNotice, conflictNotice, correctionNotice, mergedNotice, nameOf, pieceMergedNotice, startedNotice, wholeLeftNotice, type Advanced, type LineStep, type GoOnInput, type Orders, type OrderWhat, type SeveralInput } from "./orders.ts";
import {
	approveConfirmation, CLI_NAMES, connectionChange, connectorError, discardConfirmation, docsInitConfirmation, CONNECTIONS_STALE, isConnectorName, MAX_ADDED_SERVERS, MAX_CONNECTORS, MAX_MCP_ALLOWLIST, mergeConfirmation, missingValues, removeServerConfirmation, revisionConfirmation, serverAddress, serverConfirmation, serverInputError, seen as visible, serverViews, setupConfirmation, shownError, shownName, showsEmail, testConfirmation, unnamedChange,
	type AddedServer, type Cli, type ConnectionCardResult, type ConnectionChange, type ConnectionRequest, type ConnectionResult, type ConnectionScope, type Connector, type ConnectorRow, type ListedConnector, type McpServersResult, type McpServerView, type ServerField, type ServerInput, type ServerRemoveResult, type ServerSaveResult, type SplitResult,
	type ActionResult, type ApproveResult, type ChangesResult, type Confirmation, type DeliverResult, type DocsInitResult, type DiscardResult, type DismissResult, type MergeResult, type ReviewResult,
	type RevisionResult, type SessionResult, type SetupCommandResult, type TestCommandResult,
} from "./policy.ts";
import type { BuildTarget, Sessions } from "./sessions.ts";
import { commandError, featureOn, intoBranch, homeBranch, isBranch, isHeld, lastRecorded, MAX_SENT_BACK, openPieces, pieceOf, StoreError, titlesOf, workSince, type BuildRecord, type Connections, type FeatureGroup, type OrderRecord, type ProjectState, type Store } from "./store.ts";

export interface ActionsOptions {
	store: Store;
	builds: Pick<Builds, "preflight" | "start" | "review" | "requestChanges" | "mergePreflight" | "runTests" | "merge" | "discard" | "bringIn" | "update" | "upToDate" | "takeBackUpdate" | "reopen" | "landWhole" | "runWhole" | "wholePreflight" | "mergeWhole" | "removeWhole"
		| "folder" | "featureFolder" | "featurePreflight" | "makeFeature" | "unmakeFeature" | "revisionPreflight" | "switchPlan" | "dismissPlanChange" | "planChangeDelivered">;
	sessions: Pick<Sessions, "startBuild" | "resumeBuild" | "requestChanges" | "endBuild" | "endPlanners" | "ownerOf" | "openPlanner" | "userMcpServers" | "connectors" | "connector" | "connectionMessage" | "postConnections" | "postConnectionRefused" | "takeConnections" | "connectionsHeld" | "releaseConnections" | "endConnections" | "serverTrouble" | "serverChanged" | "waitForCheckout" | "postNotice" | "postAgentNote" | "postFailedTests" | "orderMessage" | "startPiece" | "takeSplit" | "splitHeld" | "releaseSplit" | "approvedSplit">;
	/** ADR-0042: what's in flight, and stopping an order with its notice. */
	orders: Pick<Orders, "take" | "several" | "goOn" | "split" | "startFeature" | "fly" | "landed" | "acted" | "stop" | "testing" | "tested" | "turn" | "back" | "again" | "updating" | "fixing" | "later" | "look" | "flying" | "busy" | "atWork" | "holdWhole" | "wholeLater" | "wholeBack" | "wholeMerged">;
	/** Docs setup's reads, and its one commit. */
	git: Pick<Git, "repoState" | "untracked" | "commitPaths">;
	/** Asks the user in a native dialog on the owner's window. True only for the confirm button. */
	confirm(owner: number, confirmation: Confirmation): Promise<boolean>;
	/** A typed key's encrypted text, from the Electron process. The key itself is never kept. */
	encrypt(text: string): Promise<{ ok: true; encrypted: string } | { ok: false; error: string }>;
	/** Signs every agent out of a server that is being removed. Answers those it couldn't sign out. */
	signOut(name: string): Promise<Cli[]>;
	/** Whether this agent is known to need the user's sign-in to it. Starts nothing. */
	signInNeeded(name: string, cli: Cli): boolean;
}

const CANCELED = { ok: false, error: "Canceled.", canceled: true } as const;
const CHANGED = "The project changed while the confirmation was open, so nothing was started. Approve the plan again.";
const DOCS_CHANGED = "The project's files changed while the confirmation was open, so Lokkit wrote nothing. Set up the docs again.";
const REVISION_CHANGED = "The revision or the Build changed while the confirmation was open, so nothing was switched. Read the revision again.";
/** A piece that is held, or whose Build waits for the user: nothing goes on with it until they acted. */
const PIECE_WAITS = "That piece waits for the user, so nothing was done. The others go on. End your turn.";
const WHOLE_WAITS = "The whole feature waits for the user, so nothing was done. End your turn.";
const PLANNER_AT_WORK = "Its planner is changing that plan, as you asked. Lokkit asks you about it once it's saved again. End your turn.";
const NO_ORDER = "There's no open order from the user for that. Ask the user, and take their order with take_order first.";
const IN_FLIGHT = "Lokkit is already acting on that order.";
const TESTING = "Lokkit is running the tests in this Build. Wait until they finish, or cancel the order, then resume it.";
const UPDATING = "Lokkit is bringing this Build up to date. Wait until it's done, or cancel the order, then resume it.";
const MCP_CHANGED = "Your MCP servers changed while the confirmation was open, so nothing was saved. Try again.";

/** What the user's own agents' settings hold now. */
type Found = Awaited<ReturnType<Sessions["userMcpServers"]>>;
/** Which servers are on where: each saved project's own list, and the one for all projects. */
interface Lists { lists: readonly { path: string; names: readonly string[] }[]; everywhere: string[] }
interface Now extends Connections, Lists { found: Found; views: McpServerView[] }
/** Every list a change can touch, saved together. */
interface Saved { servers: Connections & Lists; connectors: ConnectorLists }
interface Refusal { error: string; field?: ServerField; index?: number }
/** What a change would save, what the user must agree to first, the definition it was worked out from, and what to do once they agreed, before the save. */
type Change = Refusal | { next: Connections & Lists; confirm?: Confirmation; seen: unknown; first?: () => Promise<void> };
/** An agent signs in to it in the browser, if it asks: at a web address, with no token. */
const signsInTo = (server: AddedServer): boolean => "url" in server && server.token === undefined;

const listOf = ({ lists }: Lists, project: string): readonly string[] => lists.find((l) => l.path === project)?.names ?? [];
/** Where a server runs: everywhere, or in these projects. */
const places = ({ lists, everywhere }: Lists, name: string): "all" | string[] => everywhere.includes(name) ? "all" : lists.filter((l) => l.names.includes(name)).map((l) => l.path);
const shownPlaces = (where: "all" | string[]): "all" | string[] => where === "all" ? where : where.map((path) => basename(path));
/** Where it runs after a change and didn't before. */
const wider = (before: "all" | string[], after: "all" | string[]): "all" | string[] =>
	before === "all" ? [] : after === "all" ? "all" : after.filter((path) => !before.includes(path));

/** The lists with one server off, on in one project, or on in all of them. "All" leaves the project lists alone, so turning it off brings them back. */
function placed<T extends Lists>(now: T, project: string, name: string, scope: ConnectionScope): T {
	const everywhere = now.everywhere.filter((n) => n !== name);
	if (scope === "all") return { ...now, everywhere: [...everywhere, name] };
	const names = listOf(now, project).filter((n) => n !== name);
	return { ...now, everywhere, lists: [{ path: project, names: scope === "one" ? [...names, name].sort() : names }, ...now.lists.filter((l) => l.path !== project)] };
}

/** The lists with a server's name changed wherever it is on, or taken out of all of them. */
function renamedIn<T extends Lists>(now: T, name: string, to?: string): T {
	const swap = (names: readonly string[]) => names.includes(name) ? [...new Set([...names.filter((n) => n !== name), ...(to !== undefined ? [to] : [])])].sort() : [...names];
	return { ...now, everywhere: swap(now.everywhere), lists: now.lists.map(({ path, names }) => ({ path, names: swap(names) })) };
}

function tooMany({ lists, everywhere }: Lists): Refusal | undefined {
	const error = (where: string) => ({ error: `At most ${MAX_MCP_ALLOWLIST} servers can be on ${where}. Turn one off first.` });
	return everywhere.length > MAX_MCP_ALLOWLIST ? error("for all projects") : lists.some((l) => l.names.length > MAX_MCP_ALLOWLIST) ? error("in one project") : undefined;
}

/** A server's whole definition as Lokkit reads it, arguments and all: compared around the dialog, and never shown, logged or sent on. */
const definition = ({ servers, found }: Now, name: string): unknown =>
	servers.find((s) => s.name === name) ?? [Object.hasOwn(found.claude, name) ? found.claude[name] : null, found.codex.filter((s) => s.name === name)];

type ConnectorLists = ReturnType<Store["connectorLists"]>;
const connectorsOf = ({ lists }: ConnectorLists, project: string): readonly Connector[] => lists.find((l) => l.path === project)?.connectors ?? [];
/** The same lists as names, for places. */
const connectorNames = ({ everywhere, lists }: ConnectorLists): Lists => ({ everywhere: everywhere.map((c) => c.name), lists: lists.map((l) => ({ path: l.path, names: l.connectors.map((c) => c.name) })) });

/**
 * The connectors' lists with one off, on in one project, or on in all; or why not. Its address and id are the server's own,
 * from its last list of the account (`listed`); one already on here keeps those it has, so it can be narrowed when the
 * account no longer lists it.
 */
function placedConnector({ everywhere, lists }: ConnectorLists, project: string, name: string, scope: ConnectionScope, listed: ListedConnector | undefined): Refusal | ConnectorLists {
	const own = connectorsOf({ everywhere, lists }, project);
	const forAll = everywhere.find((c) => c.name === name);
	const here = scope === "all" ? forAll : forAll ?? own.find((c) => c.name === name);
	if (scope !== "off" && !here && listed?.needsSignIn !== false) {
		return { error: listed ? `Sign in to ${name} on claude.ai first.` : `Lokkit can't find ${name} in your claude.ai account now.` };
	}
	const connector = here ?? (listed && { name, url: listed.url, id: listed.id });
	const error = connector && scope !== "off" ? connectorError(connector) : undefined;
	if (error !== undefined) return { error };
	const without = (list: readonly Connector[]) => list.filter((c) => c.name !== name);
	const mine = scope === "one" ? [...without(own), connector!] : scope === "off" ? without(own) : [...own];
	const all = scope === "all" ? [...without(everywhere), connector!] : without(everywhere);
	const full = mine.length > MAX_CONNECTORS ? "in one project" : all.length > MAX_CONNECTORS ? "for all projects" : undefined;
	if (full) return { error: `At most ${MAX_CONNECTORS} connectors can be on ${full}. Turn one off first.` };
	return { everywhere: all, lists: [{ path: project, connectors: mine }, ...lists.filter((l) => l.path !== project)] };
}

/** What a proposed change would save, and its card's rows. */
interface Planned { rows: ConnectionChange[]; servers: Now; connectors: ConnectorLists; seen: string }

/**
 * A proposed list of changes worked out, one after the other, from what is saved now: all of it, or why one can't be done.
 * Pure. Each row says all that its change does: one that would do more, less or nothing is refused.
 */
function planned(project: string, changes: readonly ConnectionRequest[], now: Now, connectorsNow: ConnectorLists, listed: ReadonlyMap<string, ListedConnector | undefined>): Refusal | Planned {
	let servers = now;
	let connectors = connectorsNow;
	const rows: ConnectionChange[] = [];
	const seen: unknown[] = [];
	for (const change of changes) {
		const { action, name } = change;
		const shown = shownName(name);
		const isConnector = isConnectorName(name);
		const all = action === "remove" || change.where === "all_projects";
		const scope = all ? "all" : "one";
		const on = places(isConnector ? connectorNames(connectorsNow) : now, name);
		let view: McpServerView | undefined;
		if (action === "turn_on") {
			if (on === "all" || (!all && on.includes(project))) return { error: `${shown} is already on ${on === "all" ? "in all projects" : "in this project"}.` };
			if (isConnector) {
				const next = placedConnector(connectors, project, name, scope, listed.get(name));
				if ("error" in next) return next;
				connectors = next;
			} else {
				view = now.views.find((v) => v.name === name);
				if (!view) return { error: `Lokkit can't find a server named ${name} now. To add one, pass its command or address.` };
				const hidden = shownError(view.command, "A command");
				if (hidden) return { error: `Lokkit can't show what ${name} runs, so it stays off. ${hidden}` };
				const missing = missingValues(view);
				if (missing.length) return { error: `${name} needs a value for ${missing.join(", ")} first. Only the user can add it, in Settings.` };
				servers = placed(servers, project, name, scope);
			}
		} else if (action === "turn_off") {
			if (!all && on === "all") return { error: `${shown} is on in all projects, so it can't be turned off in this one alone. Ask the user whether to turn it off in all projects.` };
			if (all ? on.length === 0 : !on.includes(project)) return { error: `${shown} is already off ${all ? "in all projects" : "in this project"}.` };
			// In all projects means each project's own list too: the switch in Settings would leave those on.
			if (isConnector) {
				const without = (list: readonly Connector[]) => list.filter((c) => c.name !== name);
				connectors = all ? { everywhere: without(connectors.everywhere), lists: connectors.lists.map((l) => ({ ...l, connectors: without(l.connectors) })) } : placedConnector(connectors, project, name, "off", undefined) as ConnectorLists;
			} else servers = all ? renamedIn(servers, name) : placed(servers, project, name, "off");
		} else if (isConnector) {
			return { error: action === "add" ? `${shown} is a claude.ai connector: the user adds it on claude.ai, and Lokkit can then turn it on.` : `${shown} is a claude.ai connector, so Lokkit can't remove it. Turn it off instead.` };
		} else if (action === "add") {
			const input = { name, was: null, scope, ..."address" in change ? { url: change.address, token: "" } : { command: change.command, variables: change.variables.map((v) => ({ name: v, value: "" })) } } as const;
			const bad = serverInputError(input);
			if (bad) return { error: `Lokkit can't add ${name}. ${bad.error}` };
			if (now.views.some((v) => v.name === name)) return { error: `There's already a server named ${name}.` };
			if (servers.servers.length >= MAX_ADDED_SERVERS) return { error: `At most ${MAX_ADDED_SERVERS} servers can be added in Lokkit. Remove one first.` };
			const address = "url" in input ? serverAddress(input.url, false) : undefined;
			if (address && "error" in address) return { error: address.error };
			const server: AddedServer = address ? { name, url: address.url } : { name, command: (input as { command: string }).command.trim(), variables: [...(input as { variables: { name: string; value: string }[] }).variables] };
			view = serverViews({}, [], [server])[0]!;
			// Nowhere first: a list may still name a server that is gone, and the row says only where this one is turned on.
			servers = { ...renamedIn(servers, name), servers: [...servers.servers, server] };
			// One that needs a key is added and stays off: the user types its value in Settings (D4).
			if ("url" in server || !server.variables.length) servers = placed(servers, project, name, scope);
		} else {
			if (!now.servers.some((s) => s.name === name)) {
				return { error: now.views.some((v) => v.name === name) ? `${name} is in the user's own agent settings, not added in Lokkit, so only the user can remove it, there. Lokkit can turn it off.` : `There's no server named ${name} added in Lokkit now.` };
			}
			servers = renamedIn({ ...servers, servers: servers.servers.filter((s) => s.name !== name) }, name);
		}
		const full = tooMany(servers);
		if (full) return full;
		rows.push(connectionChange(change, all ? "All projects" : visible(basename(project)), action === "remove" ? now.views.find((v) => v.name === name) : view));
		const account = listed.get(name);
		seen.push([on, isConnector ? [account && [account.url, account.id], connectorsNow.everywhere.filter((c) => c.name === name), connectorsNow.lists.flatMap((l) => l.connectors.filter((c) => c.name === name))] : definition(now, name)]);
	}
	return { rows, servers, connectors, seen: createHash("sha256").update(JSON.stringify([rows, seen])).digest("hex") };
}

/** Settings' words for where something is on, and what is wrong with it, as the connections tool answers them. */
const ON = { off: "off", one: "this_project", all: "all_projects" } as const;
const SERVER_PROBLEM = { start: "It didn't start. Lokkit tries again with the user's next message.", key: "Lokkit can't read its key. The user can enter it again in Settings." } as const;
const SIGN_IN_PROBLEM = "It needs sign-in. Only the user can do that, in Settings.";
const CARD_CLOSED = "This card takes no answer any more, so nothing was changed.";
const ONE_CARD = "This message already gave a card. One message gives one: wait for the user's next message.";

export class BuildActions {
	readonly #o: ActionsOptions;
	/** Builds whose worktree Lokkit has, for the test command or an update, with why: no session opens there (invariant 5). */
	readonly #busy = new Map<string, string>();
	/** Whole features whose folder the setup command ran in since Lokkit opened: at which commit, and which command. Their folder keeps what it installed. */
	readonly #setUp = new Map<string, string>();

	constructor(options: ActionsOptions) {
		this.#o = options;
	}

	/**
	 * Approve: the confirmation shows what Lokkit read just before it, and the Build starts only if
	 * that still holds afterwards. An agent's request_build, or a branch switch in a terminal, while
	 * the dialog is open can't change what the user agreed to.
	 */
	approve(owner: number, project: string, { planId, cli, model, effort }: { planId: string; cli?: Cli; model?: string; effort?: string }): Promise<ApproveResult> {
		return answer<ApproveResult>(async () => {
			const { builds, sessions, confirm } = this.#o;
			// M9b: the user's agent, when chosen, is the one both reads and the start use, so a request_build
			// made while the dialog is open can't change it; without one, a changed request is refused below.
			const choice = { ...(cli !== undefined ? { cli } : {}), ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) };
			const shown = await builds.preflight(project, planId, choice);
			if (!shown.ok) return shown;
			if (!await confirm(owner, approveConfirmation(shown.preflight))) return CANCELED;
			const now = await builds.preflight(project, planId, choice);
			if (!now.ok) return now;
			const [a, b] = [shown.preflight, now.preflight];
			if (a.cli !== b.cli || a.baseBranch !== b.baseBranch || a.baseSha !== b.baseSha || a.setupCommand !== b.setupCommand || a.plan.title !== b.plan.title || a.plan.taskCount !== b.plan.taskCount
				// The model the dialog named, by id and label, with its effort (M8b): a new list can't swap it.
				|| a.model?.id !== b.model?.id || a.model?.label !== b.model?.label || a.effort !== b.effort) {
				return { ok: false, error: CHANGED };
			}
			// The id the confirmation's worktree path was made from.
			const started = await builds.start(project, planId, a.build, choice);
			if (!started.ok) {
				// The place it held is free again, and nothing saved says so.
				this.#o.orders.look(project);
				return started;
			}
			const session = await sessions.startBuild(owner, project, this.#target(project, started.build.id).target, "start");
			return { ok: true, build: started.build.id, session };
		});
	}

	/**
	 * Opens a paused Build's session again. No confirmation: the user approved this Build, and it gets nothing more.
	 * M10b: a `message` is the user's Reply, sent in place of the fixed first message. The kick says what waits: a
	 * conflict, a correction, the user's changes, or the next task.
	 */
	resume(owner: number, project: string, { buildId, message }: { buildId: string; message?: string }): Promise<SessionResult> {
		return answer<SessionResult>(async () => {
			let { build, target } = this.#target(project, buildId);
			const refused = () => this.#busy.has(buildId) ? { ok: false as const, error: this.#busy.get(buildId)! } : undefined;
			if (refused()) return refused()!;
			if (build.pendingUpdate && !build.pendingUpdate.files.length) {
				const undone = await this.#o.builds.takeBackUpdate(project, buildId);
				if (!undone.ok) return undone;
				if (refused()) return refused()!;
				({ build, target } = this.#target(project, buildId));
			}
			const kick = fixKick(build) ?? (build.pendingChange ? "changes" : "resume");
			const opened = message === undefined ? await this.#o.sessions.resumeBuild(owner, project, target, kick) : await this.#o.sessions.resumeBuild(owner, project, target, kick, message);
			if (opened.ok) this.#o.orders.fixing(project, buildId);
			return opened;
		});
	}

	review(project: string, buildId: string): Promise<ReviewResult> {
		return answer<ReviewResult>(() => this.#o.builds.review(project, buildId));
	}

	/** Stores the user's note, then ends the Build's running session and relaunches it to make the changes. */
	requestChanges(owner: number, project: string, { buildId, note }: { buildId: string; note: string }): Promise<ChangesResult> {
		return answer<ChangesResult>(async () => {
			const marked = await this.#o.builds.requestChanges(project, buildId, note);
			if (!marked.ok) return marked;
			return { ok: true, session: await this.#o.sessions.requestChanges(owner, project, this.#target(project, buildId).target) };
		});
	}

	/**
	 * Gives the Build's agent the conflict or the correction that waits, for the conversation whose order it is under, in
	 * that conversation's window (ADR-0048). It continues its own conversation, open or closed, with one fixed message.
	 */
	fix(owner: number, project: string, buildId: string, conversation: string): Promise<SessionResult> {
		return answer<SessionResult>(async () => {
			const { store, sessions } = this.#o;
			const { build, target } = this.#target(project, buildId);
			const kick = fixKick(build);
			if (!kick) return { ok: false, error: `Build ${build.id} has no conflict to fix.` };
			const opened = await sessions.requestChanges(owner, project, target, kick);
			if (opened.ok) {
				const state = store.snapshot(project);
				const thread = state.threads.find((t) => t.id === conversation);
				const who = thread ? conversationName(thread) : "The conversation";
				sessions.postNotice(build.thread, kick === "update" ? conflictNotice(who, titlesOf(state, build.pendingUpdate!.with)[0] ?? build.pendingUpdate!.branch ?? build.baseBranch) : correctionNotice(who));
			}
			return opened;
		});
	}

	/**
	 * One step of the line (orders.ts), for the order that holds it. A Build that is up to date is left alone, its session
	 * too. A conflict is recorded by then, so the next step gives it to the Build's agent.
	 */
	async advance(project: string, order: OrderRecord, step: LineStep, signal: AbortSignal): Promise<Advanced> {
		const { store, builds, sessions, orders } = this.#o;
		const buildId = order.buildId!;
		if (step === "fix") {
			const owner = sessions.ownerOf(order.conversation);
			if (owner === undefined) return "closed";
			const opened = await this.fix(owner, project, buildId, order.conversation);
			return opened.ok || orders.stop(project, order.id, reasonLine(opened.error)).ok ? "again" : "wait";
		}
		// ADR-0049 and 0052: an order waits for the project folder before anything is brought up to date or checked.
		const folder = order.group !== undefined || homeBranch(store.snapshot(project), order) !== undefined ? await builds.folder(project, this.#build(project, buildId).baseBranch) : undefined;
		if (folder) return { folder };
		// A large feature takes main in piece by piece, as long as that needs no fixing (ADR-0050): what can't come in now is
		// fixed once every piece is in.
		const feature = order.group !== undefined && store.snapshot(project).groups?.find((g) => g.id === order.group)?.feature;
		if (feature) {
			const brought = await builds.bringIn(project, order.group!, false, signal);
			this.#putAside(project, feature.branch, brought.putAside);
			if (brought.how === "folder") return { folder: brought.folder };
			if (brought.how === "quit") return "wait";
		}
		if (await builds.upToDate(project, buildId)) return { head: lastRecorded(store.tracker(project, buildId).build) };
		if (signal.aborted) return "again";
		orders.updating(project, order.id);
		const result = await this.update(project, buildId, signal);
		// The branch may have moved while the setup command ran: then once more, before anyone is asked to check it.
		if (result.how === "current") return await builds.upToDate(project, buildId) ? { head: result.head } : "again";
		if (result.how === "quit") return "wait";
		return result.how !== "failed" || orders.stop(project, order.id, reasonLine(result.reason)).ok ? "again" : "wait";
	}

	/**
	 * One step of the line for a large feature whose pieces are all in (ADR-0050): main comes in, a conflict goes to the piece
	 * that last changed those files, then the setup command runs in the feature's folder, once for each commit, and the
	 * conversation can check it. One that main already contains is only recorded.
	 */
	async whole(project: string, group: FeatureGroup, signal: AbortSignal): Promise<Advanced> {
		const { store, builds, sessions, orders } = this.#o;
		const landed = await builds.landWhole(project, group.id);
		if (landed !== undefined) {
			await this.#afterWhole(project, group, landed);
			return "again";
		}
		const brought = await builds.bringIn(project, group.id, true, signal);
		this.#putAside(project, group.feature.branch, brought.putAside);
		switch (brought.how) {
			case "current": break;
			case "folder": return { folder: brought.folder, branch: group.feature.branch };
			case "conflict": {
				const state = store.snapshot(project);
				const order = state.orders?.find((o) => o.group === group.id && o.buildId === brought.build && o.state === "open");
				sessions.postNotice(group.conversation, clashNotice(group.baseBranch, group.feature.title, order ? nameOf(state, order) : "a piece"));
				return "again";
			}
			case "failed": return orders.holdWhole(project, group.id, reasonLine(brought.reason)) ? "again" : "wait";
			case "quit": return "wait";
			default: return "again";
		}
		const { head } = brought;
		// Nothing is checked or tested while the project folder couldn't take the merge.
		const folder = await builds.folder(project, group.baseBranch);
		if (folder) return { folder, branch: group.baseBranch };
		const command = store.snapshot(project).setupCommand;
		if (command === undefined || this.#setUp.get(group.id) === `${head} ${command}`) return { head };
		const run = await builds.runWhole(project, group.id, head, command, "setup command", signal);
		this.#putAside(project, group.feature.branch, run.putAside);
		switch (run.how) {
			case "passed":
				this.#setUp.set(group.id, `${head} ${command}`);
				return { head };
			case "folder": return { folder: run.folder, branch: run.branch };
			case "failed":
				if (signal.aborted) return "again";
				if (run.tail) sessions.postFailedTests(group.conversation, command, run.tail);
				return orders.holdWhole(project, group.id, reasonLine(run.reason)) ? "again" : "wait";
			case "quit": return "wait";
			default: return "again";
		}
	}

	/**
	 * merge_build for a whole large feature (ADR-0050), on the user's open order for it, as mergeOrdered does it for a Build:
	 * at `checked`, with tests that passed, in its turn in the line. Answers once the preflight passes.
	 */
	mergeWhole(owner: number, project: string, sessionId: string, id: string, { checked, tests, note }: { checked: string; tests: "passed" | "none"; note: string }): Promise<OrderedResult> {
		return answer<OrderedResult>(async () => {
			const { store, builds, orders } = this.#o;
			const state = store.snapshot(project);
			const group = state.groups?.find((g) => g.id === id && g.conversation === sessionId && g.state === "open" && g.merge && g.feature);
			if (!group) return { ok: false, error: NO_ORDER };
			if (isHeld(group)) return { ok: false, error: WHOLE_WAITS };
			if (!isWhole(state, group)) return { ok: false, error: "Not every piece of the feature is merged yet, so there's nothing to merge. Lokkit asks you to check the whole when it's time. End your turn." };
			const turn = orders.turn(project, id);
			if (turn !== undefined) return { ok: false, error: turn };
			if (orders.atWork(group) || !orders.fly(id)) return { ok: false, error: IN_FLIGHT };
			const command = state.testCommand;
			let handed = false;
			const stopped = (reason: string): OrderedResult => {
				orders.holdWhole(project, id, reasonLine(reason));
				return { ok: false, error: `${/[.!?]$/.test(reason) ? reason : `${reason}.`} Lokkit stopped the feature, and the user sees why. End your turn.` };
			};
			try {
				if (command === undefined && tests !== "passed") return stopped("The tests didn't pass or couldn't run");
				if (checked !== group.feature.head) return { ok: false, error: "That isn't the feature's last commit. Read it again with get_work." };
				const shown = await builds.wholePreflight(project, id, checked);
				if (!shown.ok && shown.moved) {
					orders.wholeBack(project, group);
					return { ok: true, text: `${group.baseBranch} moved since you checked the feature. Lokkit brings it up to date again, then asks you to check it again. End your turn.` };
				}
				if (!shown.ok && shown.wait) {
					orders.wholeLater(project, group, shown.wait.folder, shown.wait.branch);
					return { ok: true, text: `Nothing was merged. ${shown.wait.folder.reason} The user sees that on the card, and Lokkit asks you to check the feature again once the folder is ready. End your turn.` };
				}
				if (!shown.ok) return stopped(shown.error);
				handed = true;
				orders.acted(id);
				void this.#mergeWhole(owner, project, group, checked, note, command).finally(() => orders.landed(id));
				return { ok: true, text: command === undefined ? "Lokkit is merging it." : "Lokkit is running the tests, then merging it." };
			} finally {
				if (!handed) orders.landed(id);
			}
		});
	}

	async #mergeWhole(owner: number, project: string, group: FeatureGroup, checked: string, note: string, command: string | undefined): Promise<void> {
		const { builds, sessions, orders } = this.#o;
		const { id, baseBranch, conversation, feature: { branch } } = group;
		let release: (() => void) | undefined;
		try {
			// Before the wait, so the checkout stays free while the tests run.
			if (command !== undefined && !await this.#wholePasses(project, group, checked, command)) return;
			release = await this.#checkoutFor(project, baseBranch, id, owner);
			// Nothing back: the user canceled the wait, or the window closed. The gate again, since the order may have ended meanwhile.
			if (!release || !this.#wholeOpen(project, id)) return;
			const merged = await builds.mergeWhole(project, id, checked);
			this.#putAside(project, branch, merged.putAside);
			if (merged.ok) {
				await this.#afterWhole(project, group, merged.commit);
				if (note.trim()) sessions.postAgentNote(conversation, note);
			} else if (!this.#wholeOpen(project, id)) return;
			// Nothing unchecked is merged: the tests ran on the code as it was before the branch moved.
			else if (merged.moved) orders.wholeBack(project, group);
			else if (merged.wait) orders.wholeLater(project, group, merged.wait.folder, merged.wait.branch);
			else orders.holdWhole(project, id, reasonLine(merged.error));
		} catch (error) {
			orders.holdWhole(project, id, reasonLine(error instanceof Error ? error.message : String(error)));
		} finally {
			release?.();
		}
	}

	/** Runs the test command on the whole feature at the commit the conversation checked, as #testsPass does on a Build. */
	async #wholePasses(project: string, group: FeatureGroup, checked: string, command: string): Promise<boolean> {
		const { builds, sessions, orders } = this.#o;
		const { id, conversation, feature: { branch } } = group;
		const run = await builds.runWhole(project, id, checked, command, "test command", orders.testing(project, id, id, checked));
		this.#putAside(project, branch, run.putAside);
		if (run.how === "quit" || !this.#wholeOpen(project, id)) return false;
		if (run.how === "folder") orders.wholeLater(project, group, run.folder, run.branch);
		else if (run.how === "stopped") orders.holdWhole(project, id, "The tests were stopped before they finished");
		else if (run.how === "failed") {
			if (run.tail) sessions.postFailedTests(conversation, command, run.tail);
			orders.holdWhole(project, id, reasonLine(run.reason), run.reason.startsWith("The test command"));
		} else {
			orders.tested(project, id);
			return true;
		}
		return false;
	}

	/** Whether the whole feature may still go on: its order is open, every piece is in, and it doesn't wait for the user. */
	#wholeOpen(project: string, id: string): boolean {
		const state = this.#o.store.snapshot(project);
		const group = state.groups?.find((g) => g.id === id);
		return group !== undefined && isWhole(state, group);
	}

	/** What follows a recorded merge of a whole feature: it is said, its planners end, and its folder and branch go. What can't go is said too, and the merge stands. */
	async #afterWhole(project: string, group: FeatureGroup, commit: string): Promise<void> {
		const { builds, sessions, orders } = this.#o;
		orders.wholeMerged(project, group, commit);
		this.#setUp.delete(group.id);
		let left: string[];
		try {
			await sessions.endPlanners(group.id);
			left = await builds.removeWhole(project, group.id);
		} catch (error) {
			left = [`its folder (${reasonLine(error instanceof Error ? error.message : String(error))})`];
		}
		if (left.length) sessions.postNotice(group.conversation, wholeLeftNotice(group.feature.title, left));
	}

	/** Brings a finished Build up to date (ADR-0048), with its agent gone first: one writer per worktree (invariant 5), so nothing opens there meanwhile. */
	async update(project: string, buildId: string, signal: AbortSignal): Promise<UpdateResult> {
		this.#busy.set(buildId, UPDATING);
		try {
			await this.#o.sessions.endBuild(this.#build(project, buildId).thread);
			return await this.#o.builds.update(project, buildId, signal);
		} catch (error) {
			return { how: "failed", reason: reasonLine(error instanceof Error ? error.message : String(error)) };
		} finally {
			this.#busy.delete(buildId);
		}
	}

	/** The checkout a merge into `branch` waits for. A large feature's own folder isn't one: no conversation works there, and its merges have a queue of their own (ADR-0050). */
	#checkoutFor(project: string, branch: string, build: string, owner: number): Promise<(() => void) | undefined> {
		return featureOn(this.#o.store.snapshot(project), branch) ? Promise.resolve(() => {}) : this.#o.sessions.waitForCheckout(project, { build }, owner);
	}

	/** Says in the feature's conversation which files in the feature's folder Lokkit put aside. */
	#putAside(project: string, branch: string, files: readonly string[] | undefined): void {
		const group = files?.length ? featureOn(this.#o.store.snapshot(project), branch) : undefined;
		if (group) this.#o.sessions.postNotice(group.conversation, asideNotice(group.feature.title, files!));
	}

	/** Merge: of the commit the review showed, after the confirmation, with the Build's session ended first. */
	merge(owner: number, project: string, { buildId, head }: { buildId: string; head: string }): Promise<MergeResult> {
		return answer<MergeResult>(async () => {
			const { builds, sessions, confirm } = this.#o;
			const shown = await builds.mergePreflight(project, buildId, head);
			if (!shown.ok) return refusedMerge(shown);
			if (!await confirm(owner, mergeConfirmation(shown.preflight))) return CANCELED;
			// M10a: wait for the claim. The hold comes back already taken, so no conversation claims in between;
			// nothing back means the user canceled the wait or closed the window.
			const { thread, baseBranch } = this.#build(project, buildId);
			const release = await this.#checkoutFor(project, baseBranch, buildId, owner);
			if (!release) return CANCELED;
			try {
				// One writer per worktree (invariant 5): the agent is gone before Lokkit merges and removes it.
				await sessions.endBuild(thread);
				// Checked again inside: the Build must still be the one reviewed, and still mergeable.
				const merged = await builds.merge(project, buildId, head);
				this.#putAside(project, baseBranch, merged.putAside);
				if (!merged.ok) return refusedMerge(merged);
				return { ok: true, kind: merged.kind, commit: merged.commit, warnings: merged.warnings };
			} finally {
				release();
			}
		});
	}

	// ── Orders (ADR-0042): the conversation's approve_build and merge_build ──

	/**
	 * take_order (ADR-0052): an order to build keeps the branch the project folder is on, so that is read first, in the
	 * user's current message. orders.ts then checks the message again and records it with nothing between. No branch, or
	 * one that can't be read, refuses nothing.
	 */
	takeOrder(sessionId: string, input: { what: OrderWhat; plan?: string; planner?: string }): Promise<OrderedResult> {
		return answer<OrderedResult>(async () => {
			const { sessions, git, orders } = this.#o;
			const message = sessions.orderMessage(sessionId);
			if (typeof message === "string") return { ok: false, error: message };
			const repo = input.what === "merge" ? undefined : await git.repoState(message.project).catch(() => undefined);
			const branch = repo?.ok && repo.branch !== null && isBranch(repo.branch) ? repo.branch : undefined;
			return orders.take(sessionId, input, { turn: message.userTurns, ...(branch !== undefined ? { branch } : {}) });
		});
	}

	/**
	 * order_several (ADR-0049): the branch every piece starts from is read first, so the message is asked for before the
	 * read and again after it. orders.ts then checks the list and records it with nothing between. A feature that goes on has
	 * its branch already.
	 */
	orderSeveral(sessionId: string, input: SeveralInput | GoOnInput): Promise<OrderedResult> {
		return answer<OrderedResult>(async () => {
			const { sessions, git, orders } = this.#o;
			const message = sessions.orderMessage(sessionId);
			if (typeof message === "string") return { ok: false, error: message };
			if ("group" in input) return orders.goOn(sessionId, input, message.userTurns);
			if (input.feature) {
				const { feature } = input;
				const free = await this.#o.builds.featurePreflight(message.project, feature.name);
				return free.ok ? orders.split(sessionId, input, message.userTurns, free.baseBranch) : { ok: false, error: `${free.error} Nothing was shown.` };
			}
			const repo = await git.repoState(message.project);
			if (!repo.ok) return { ok: false, error: "The project folder isn't the top of a git repository, so Lokkit can't run several pieces side by side. Nothing was recorded; tell the user." };
			if (repo.branch === null) return { ok: false, error: "The project isn't on a branch, so Lokkit has nothing to start the pieces from. Nothing was recorded; ask the user to check out a branch." };
			return orders.several(sessionId, input, message.userTurns, repo.branch);
		});
	}

	/**
	 * Approve split (ADR-0050): the user's one click on the card makes exactly the split it shows. The project's branch, git's
	 * name and email and the branch's name are checked again, then the branch and the folder are made, and the feature is
	 * recorded with nothing between the last check of the card and the write. A refusal stays on the card, which takes a
	 * click again, and leaves no branch and no folder.
	 */
	approveSplit(owner: number, card: string): Promise<SplitResult> {
		return answer<SplitResult>(async () => {
			const { sessions, builds, orders } = this.#o;
			const taken = sessions.takeSplit(owner, card);
			if (!taken) return { ok: false, error: CARD_CLOSED };
			const { session, project, ...split } = taken;
			let made: MadeFeature | undefined;
			let started = false;
			try {
				const free = await builds.featurePreflight(project, split.branch);
				if (!free.ok) return free;
				const moved = (now: string) => ({ ok: false as const, error: `${onBranch(now, split.base)} Check out ${split.base}, then approve the split again.` });
				if (free.baseBranch !== split.base) return moved(free.baseBranch);
				const result = await builds.makeFeature(project, split.branch);
				if (!result.ok) return result;
				({ made } = result);
				if (made.baseBranch !== split.base) return moved(made.baseBranch);
				if (!sessions.splitHeld(session, card)) return { ok: false, error: CARD_CLOSED };
				return orders.startFeature(project, session, split, made, () => {
					started = true;
					sessions.approvedSplit(session, card);
				});
			} finally {
				if (!started) {
					if (made) await builds.unmakeFeature(project, made);
					sessions.releaseSplit(session, card);
				}
			}
		});
	}

	/**
	 * Starts the planner of one piece of an open order for several (orders.ts chose it), with the project's planner default,
	 * else the conversation's own agent. Answers why it couldn't.
	 */
	async startPiece(project: string, groupId: string, number: number): Promise<string | undefined> {
		const { store, sessions } = this.#o;
		const { groups, defaults, orders } = store.snapshot(project);
		const group = groups?.find((g) => g.id === groupId);
		const piece = group?.pieces[number - 1];
		if (!group || !piece) return "That piece is no longer in the order.";
		const planner = orders?.find((o) => o.id === piece.order)?.planner ?? piece.planner;
		let feature: { id: string; worktree: string } | undefined;
		try {
			// A piece of a large feature is planned in the feature's folder, with the pieces it depends on in it (ADR-0050).
			if (group.feature) feature = await this.#o.builds.featureFolder(project, groupId);
		} catch (error) {
			return error instanceof Error ? error.message : String(error);
		}
		const started = await sessions.startPiece(group.conversation, { choice: { ...defaults?.planner }, block: pieceBlock(group, number), ...(planner !== undefined ? { planner } : {}), ...(feature ? { feature } : {}) },
			(thread) => void store.startPiece(project, groupId, number, thread));
		return started.ok ? undefined : started.error;
	}

	/**
	 * Gives a piece's planner what the conversation sent back after the user's answer (orders.ts sees to it once): its session
	 * opens or goes on with one fixed message, and get_plan gives it the note. Answers why it couldn't.
	 */
	async revisePiece(project: string, groupId: string, number: number): Promise<string | undefined> {
		const { store, sessions } = this.#o;
		const state = store.snapshot(project);
		const at = openPieces(state).find((p) => p.group.id === groupId && p.number === number);
		const owner = at && sessions.ownerOf(at.group.conversation);
		if (owner === undefined) return "The conversation isn't running.";
		const planner = state.plans.find((p) => p.id === at!.order?.plan)?.thread ?? at!.order?.planner;
		const thread = state.threads.find((t) => t.id === planner);
		if (!thread) return "Lokkit has no saved thread for the planner that wrote this plan.";
		const opened = await sessions.openPlanner(owner, project, thread, "answered");
		return opened.ok ? undefined : opened.error;
	}

	/**
	 * approve_build: starts the plan's Build on the user's order, with no dialog. Answers once the preflight
	 * passes; the Build starts behind the answer, with the conversation's own window as its owner. A preflight
	 * or start refusal stops the order with Lokkit's own reason, but on another branch than its own it waits (ADR-0052).
	 */
	approveOrdered(owner: number, project: string, sessionId: string, planId: string): Promise<OrderedResult> {
		return answer<OrderedResult>(async () => {
			const { store, builds, orders } = this.#o;
			const state = store.snapshot(project);
			const plan = state.plans.find((p) => p.id === planId);
			// The order for this plan, or for the planner whose current draft it is.
			const order = plan && (state.orders ?? []).find((o) => o.conversation === sessionId && o.state === "open" && o.build && o.buildId === undefined
				&& (o.plan === plan.id || (o.plan === undefined && o.planner === plan.thread && plan.status === "draft")));
			if (!plan || !order) return { ok: false, error: NO_ORDER };
			if (!goesOn(state, order)) return { ok: false, error: PIECE_WAITS };
			if (pieceOf(state, order)?.piece.note !== undefined) return { ok: false, error: PLANNER_AT_WORK };
			const group = state.groups?.find((g) => g.id === order.group);
			if (!orders.fly(order.id)) return { ok: false, error: IN_FLIGHT };
			let handed = false;
			try {
				// D4: the planner's request if it made one, else the planner's agent on its default model.
				const request = plan.buildRequest;
				const choice: BuildChoice = request ? { cli: request.cli, ...(request.model !== undefined ? { model: request.model } : {}), ...(request.effort !== undefined ? { effort: request.effort } : {}) } : {};
				// Each starts from the branch its order was given on, and a piece of a large feature from the feature's.
				const branch = group ? intoBranch(state, group, { plan: planId }) : homeBranch(state, order);
				if (branch !== undefined) choice.branch = branch;
				const shown = await builds.preflight(project, planId, choice);
				if (!shown.ok && !group && shown.folder) {
					orders.later(project, order, shown.folder);
					return { ok: true, text: waitsText("started", branch!, shown.folder) };
				}
				if (!shown.ok && group && (shown.full || shown.folder)) {
					orders.later(project, order, shown.folder);
					return { ok: true, text: shown.folder ? `Nothing was started. ${shown.folder.reason} The user sees that on the card, and Lokkit asks you about this piece again once the folder is ready.` : "Nothing was started: as many Builds as Lokkit allows are already open. Lokkit asks you about this piece again once there is a free place." };
				}
				if (!shown.ok) return this.#stopped(project, order, shown.error);
				handed = true;
				orders.acted(order.id);
				void this.#startOrdered(owner, project, order, planId, shown.preflight.build, choice).finally(() => orders.landed(order.id));
				return { ok: true, text: "Lokkit is starting it." };
			} finally {
				if (!handed) orders.landed(order.id);
			}
		});
	}

	async #startOrdered(owner: number, project: string, order: OrderRecord, planId: string, buildId: string, choice: BuildChoice): Promise<void> {
		const { store, builds, sessions, orders } = this.#o;
		try {
			// The open-order gate: a Cancel order or a newer order while the preflight ran starts nothing.
			if (!this.#stillOpen(project, order.id)) return;
			const started = await builds.start(project, planId, buildId, choice);
			if (!started.ok) {
				// Too many open Builds stop a single order, as ever; a piece waits for its place.
				if (started.folder || (started.full && order.group !== undefined)) orders.later(project, order, started.folder);
				else orders.stop(project, order.id, reasonLine(started.error));
				return;
			}
			sessions.postNotice(order.conversation, startedNotice(store.snapshot(project).plans.find((p) => p.id === planId)?.title ?? planId));
			// A session that can't launch leaves the Build paused, and a paused Build keeps its order (Resume tries again).
			await sessions.startBuild(owner, project, this.#target(project, started.build.id).target, "start", true);
			// createBuild already named the Build on the order in its own write; this writes only if it didn't.
			store.orderBuilt(project, order.id, planId, started.build.id);
		} catch (error) {
			orders.stop(project, order.id, reasonLine(error instanceof Error ? error.message : String(error)));
		}
	}

	/**
	 * merge_build: merges the plan's Build at `checked` on the user's order, with no dialog. An order that holds
	 * the Build's commit merges only that commit; one given ahead needs passed tests and no unverified task. With a
	 * test command, Lokkit runs those tests itself, behind the answer, and `tests` says nothing. It merges only as a
	 * fast-forward, in its turn in the line: when the branch moved after the check, it goes back there (ADR-0048).
	 * Answers once the preflight passes; the merge waits for the checkout behind the answer, as a Merge does.
	 */
	mergeOrdered(owner: number, project: string, sessionId: string, planId: string, { checked, tests, note }: { checked: string; tests: "passed" | "none"; note: string }): Promise<OrderedResult> {
		return answer<OrderedResult>(async () => {
			const { store, builds, orders } = this.#o;
			const state = store.snapshot(project);
			const build = state.builds.find((b) => b.plan === planId && b.status === "active");
			const order = build && (state.orders ?? []).find((o) => o.conversation === sessionId && o.state === "open" && o.merge && o.buildId === build.id);
			if (!build || !order) return { ok: false, error: NO_ORDER };
			if (!goesOn(state, order)) return { ok: false, error: PIECE_WAITS };
			const turn = order.head === undefined ? orders.turn(project, order.id) : undefined;
			if (turn !== undefined) return { ok: false, error: turn };
			if (!orders.fly(order.id)) return { ok: false, error: IN_FLIGHT };
			const command = order.head === undefined ? state.testCommand : undefined;
			let handed = false;
			try {
				if (order.head !== undefined && checked !== order.head) {
					return { ok: false, error: `The user's order is to merge the Build at ${order.head}, so Lokkit merges only that commit.` };
				}
				if (order.head === undefined) {
					// D2 and D3: an order given ahead merges only code whose tests passed and whose every task was checked.
					if (command === undefined && tests !== "passed") return this.#stopped(project, order, "The tests didn't pass or couldn't run");
					if (Object.values(workSince(build)).flat().some((c) => c.unverified)) return this.#stopped(project, order, order.group !== undefined ? "A task was committed unverified. Only you can merge it, in Review." : "A task was committed unverified");
				}
				// A wrong commit, or a Build not finished yet, only refuses the call: the order stays open.
				const tracker = store.tracker(project, build.id);
				if (!tracker.ready) return { ok: false, error: "The Build isn't finished yet, so there's nothing to merge." };
				if (checked !== lastRecorded(tracker.build)) return { ok: false, error: "That isn't the Build's last commit. Read it again with get_work." };
				// What the user must settle, as a conflict, stops the order. It waits for the project folder.
				const shown = await builds.mergePreflight(project, build.id, checked, order.head === undefined);
				if (!shown.ok && shown.moved) {
					orders.back(project, order);
					return { ok: true, text: `${build.baseBranch} moved since you checked this Build. Lokkit brings it up to date again, then asks you to check it again. End your turn.` };
				}
				if (!shown.ok && order.group !== undefined && shown.folder) {
					orders.later(project, order, shown.folder);
					return { ok: true, text: `Nothing was merged. ${shown.folder.reason} The user sees that on the card, and Lokkit asks you to check this piece again once the folder is ready. End your turn.` };
				}
				if (!shown.ok && shown.folder && homeBranch(state, order) !== undefined) {
					orders.later(project, order, shown.folder);
					return { ok: true, text: waitsText("merged", build.baseBranch, shown.folder) };
				}
				if (!shown.ok) return this.#stopped(project, order, shown.error);
				handed = true;
				orders.acted(order.id);
				void this.#mergeOrdered(owner, project, order, build, checked, note, command).finally(() => orders.landed(order.id));
				return { ok: true, text: command === undefined ? "Lokkit is merging it." : "Lokkit is running the tests, then merging it." };
			} finally {
				if (!handed) orders.landed(order.id);
			}
		});
	}

	/**
	 * send_back: the Build resolved a conflict wrongly, so the conversation returns it with what to correct (ADR-0048), under
	 * the user's order to merge it given ahead. The order stays open and keeps its place in the line, which starts the
	 * Build's agent. At most twice for one order: the third time nothing is sent, and the order stops. For a piece of an
	 * order for several (ADR-0049), also once after the user answered a question about it; before it has a Build, that
	 * goes to its planner.
	 */
	sendBack(project: string, sessionId: string, planId: string, note: string): Promise<OrderedResult> {
		return answer<OrderedResult>(async () => {
			const { store, builds, orders } = this.#o;
			const state = store.snapshot(project);
			const build = state.builds.find((b) => b.plan === planId && b.status === "active");
			if (!build) return this.#backToMerged(project, state, sessionId, planId, note) ?? this.#toPlanner(project, state, sessionId, planId, note);
			const order = (state.orders ?? []).find((o) => o.conversation === sessionId && o.state === "open" && o.merge && o.buildId === build.id);
			if (!order) return { ok: false, error: NO_ORDER };
			if (!goesOn(state, order)) return { ok: false, error: PIECE_WAITS };
			if (order.head !== undefined) return { ok: false, error: `The user's order is to merge the Build as it is at ${order.head}, so nothing goes back to it. If something is wrong, call stop_order and tell the user.` };
			if (!store.tracker(project, build.id).ready) return { ok: false, error: "The Build isn't finished yet, so there's nothing to send back. End your turn: Lokkit asks you when it's time to check it." };
			const turn = orders.turn(project, order.id);
			if (turn !== undefined) return { ok: false, error: turn };
			if (!orders.fly(order.id)) return { ok: false, error: IN_FLIGHT };
			try {
				const answered = pieceOf(state, order)?.piece.hold?.answer !== undefined;
				if (!answered && !workSince(build).followUps.some(({ update }) => update?.files.length)) return { ok: false, error: order.group !== undefined ? "This Build had no conflict to resolve, and there's no answer from the user about it, so nothing was sent back. If something is wrong, call ask_about_piece." : "This Build had no conflict to resolve, so nothing was sent back. If something is wrong, call stop_order and tell the user what you found." };
				if (!await builds.upToDate(project, build.id)) {
					orders.back(project, order);
					return { ok: false, error: `${build.baseBranch} moved since you checked this Build, so nothing was sent back. Lokkit brings it up to date again, then asks you to check it again. End your turn.` };
				}
				if ((order.sentBack ?? 0) >= MAX_SENT_BACK) return this.#stopped(project, order, "The conflict still isn't fixed after two corrections");
				store.sendBack(project, order.id, note);
				orders.again(order, build);
				return { ok: true, text: "Lokkit sent it back to the Build with your note. Once the Build has corrected it, Lokkit asks you to check it again. End your turn." };
			} finally {
				orders.landed(order.id);
			}
		});
	}

	/** send_back for a merged piece of a large feature, after the user answered about the whole (ADR-0050): it is opened again, behind the answer. Undefined when the plan isn't one. */
	#backToMerged(project: string, state: ProjectState, sessionId: string, planId: string, note: string): OrderedResult | undefined {
		const { builds, orders } = this.#o;
		const build = state.builds.findLast((b) => b.plan === planId && b.status === "merged");
		const group = build && state.groups?.find((g) => g.conversation === sessionId && g.state === "open" && g.merge && g.feature?.branch === build.baseBranch);
		const order = group && state.orders?.find((o) => o.group === group.id && o.buildId === build.id && o.state === "done");
		if (!group || !order || group.pieces.some((p) => p.order === order.id && p.dropped)) return undefined;
		if (isHeld(group)) return { ok: false, error: WHOLE_WAITS };
		if (group.hold?.answer === undefined) return { ok: false, error: "There's no answer from the user about the whole feature, so nothing was sent back. If something is wrong with it, call ask_about_piece with the group." };
		if (orders.busy(group.id) || !orders.fly(order.id)) return { ok: false, error: IN_FLIGHT };
		orders.acted(group.id);
		void builds.reopen(project, build.id, note).then((opened) => {
			if (opened.how === "failed") orders.holdWhole(project, group.id, reasonLine(opened.reason));
		}).finally(() => {
			orders.landed(order.id);
			orders.look(project);
		});
		return { ok: true, text: "Lokkit opens that piece again and gives its agent your note. Once it is corrected and merged into the feature, Lokkit asks you to check the whole again. Send back any other piece whose code is wrong, then end your turn." };
	}

	/** send_back before a Build: what the user's answer changes in the plan goes to its planner. The plan is due again once that saved it. */
	#toPlanner(project: string, state: ProjectState, sessionId: string, planId: string, note: string): OrderedResult {
		const { store, orders } = this.#o;
		const plan = state.plans.find((p) => p.id === planId && p.status === "draft");
		const at = plan && openPieces(state).find(({ group, order }) => group.conversation === sessionId && order?.state === "open" && order.build && order.buildId === undefined
			&& (order.plan === plan.id || (order.plan === undefined && order.planner === plan.thread)));
		if (!at?.order) return { ok: false, error: NO_ORDER };
		if (!goesOn(state, at.order)) return { ok: false, error: PIECE_WAITS };
		if (at.piece.note !== undefined) return { ok: false, error: PLANNER_AT_WORK };
		if (orders.flying(at.order.id)) return { ok: false, error: IN_FLIGHT };
		if (at.piece.hold?.answer === undefined) return { ok: false, error: "There's no answer from the user about this piece, so nothing was sent back. If something is wrong with its plan, call ask_about_piece." };
		store.setPieceNote(project, at.group.id, at.number, note);
		return { ok: true, text: "Lokkit sent it to the planner with your note. Once the plan is saved again, Lokkit asks you to check it. End your turn." };
	}

	async #mergeOrdered(owner: number, project: string, order: OrderRecord, build: BuildRecord, checked: string, note: string, command: string | undefined): Promise<void> {
		const { store, builds, sessions, orders } = this.#o;
		// Before the wait, so the checkout stays free while the tests run.
		if (command !== undefined && !await this.#testsPass(project, order, build, checked, command)) return;
		// Nothing back: the user canceled the wait (api.ts cancels the order), the user's own Merge of this Build is
		// already waiting (it goes on), or the window closed (the order stays open). Each merges nothing here.
		const release = await this.#checkoutFor(project, build.baseBranch, build.id, owner);
		if (!release) return;
		try {
			// The open-order gate: a Cancel order, a newer commit or a Discard while waiting merges nothing.
			if (!this.#stillOpen(project, order.id)) return;
			// One writer per worktree (invariant 5): the agent is gone before Lokkit merges and removes it.
			await sessions.endBuild(build.thread);
			const merged = await builds.merge(project, build.id, checked, order.head === undefined);
			this.#putAside(project, build.baseBranch, merged.putAside);
			if (!merged.ok) {
				// Nothing unchecked is merged: the tests ran on the code as it was before the branch moved.
				if (merged.moved) return orders.back(project, order);
				// What the user asked of this piece meanwhile is why it can't be merged.
				if (!this.#stillOpen(project, order.id)) return;
				// The user may switch away or edit a file after the merge's own check: a single order waits for that too (ADR-0052).
				const single = homeBranch(store.snapshot(project), order) !== undefined;
				const folder = merged.folder ?? (single ? await builds.folder(project, build.baseBranch) : undefined);
				if (folder && (single || order.group !== undefined)) return orders.later(project, order, folder);
				orders.stop(project, order.id, reasonLine(merged.error));
				return;
			}
			const now = store.snapshot(project);
			sessions.postNotice(order.conversation, order.group !== undefined ? pieceMergedNotice(nameOf(now, order), build.baseBranch, merged.commit) : mergedNotice(now.plans.find((p) => p.id === build.plan)?.title ?? build.plan, merged.commit, order.said));
			if (note.trim()) sessions.postAgentNote(order.conversation, note);
		} catch (error) {
			orders.stop(project, order.id, reasonLine(error instanceof Error ? error.message : String(error)));
		} finally {
			release();
		}
	}

	/**
	 * Runs the test command on the commit the conversation checked. True only for exit code 0 on an order that is still
	 * open and a Build still at that commit; anything else ends here, and stops an order that is still open. Lokkit
	 * quitting leaves it open: the conversation is asked again once it's opened.
	 */
	async #testsPass(project: string, order: OrderRecord, build: BuildRecord, checked: string, command: string): Promise<boolean> {
		const { store, builds, sessions, orders } = this.#o;
		this.#busy.set(build.id, TESTING);
		try {
			const signal = orders.testing(project, order.id, build.id, checked);
			// One writer per worktree (invariant 5): the agent is gone before Lokkit's command runs there.
			await sessions.endBuild(build.thread);
			const run = await builds.runTests(project, build.id, checked, command, signal);
			if (run.how === "quit" || !this.#stillOpen(project, order.id)) return false;
			if (run.how === "failed") {
				if (run.tail) sessions.postFailedTests(order.conversation, command, run.tail);
				orders.stop(project, order.id, reasonLine(run.reason), run.reason.startsWith("The test command"));
				return false;
			}
			if (lastRecorded(store.tracker(project, build.id).build) !== checked) {
				orders.stop(project, order.id, "The Build changed while Lokkit ran the tests");
				return false;
			}
			if (run.how === "stopped") {
				orders.stop(project, order.id, "The tests were stopped before they finished");
				return false;
			}
			orders.tested(project, order.id);
			return true;
		} catch (error) {
			orders.stop(project, order.id, reasonLine(error instanceof Error ? error.message : String(error)));
			return false;
		} finally {
			this.#busy.delete(build.id);
		}
	}

	/** Whether the order is still open, and its piece doesn't wait for the user: read from the store just before the call it allows. */
	#stillOpen(project: string, orderId: string): boolean {
		const state = this.#o.store.snapshot(project);
		return state.orders?.some((o) => o.id === orderId && goesOn(state, o)) === true;
	}

	/** Stops the order with Lokkit's own reason, and refuses the call with the same words. */
	#stopped(project: string, order: OrderRecord, reason: string): OrderedResult {
		this.#o.orders.stop(project, order.id, reasonLine(reason));
		return { ok: false, error: `${/[.!?]$/.test(reason) ? reason : `${reason}.`} ${order.group !== undefined ? "Lokkit stopped this piece, and the user sees why. The others go on. End your turn." : "Lokkit stopped the order; tell the user."}` };
	}

	discard(owner: number, project: string, buildId: string): Promise<DiscardResult> {
		return answer<DiscardResult>(async () => {
			const { store, builds, sessions, confirm } = this.#o;
			const build = this.#build(project, buildId);
			if (build.status !== "active") return { ok: false, error: `Build ${build.id} is ${build.status}, so there's nothing to discard.` };
			const title = store.snapshot(project).plans.find((plan) => plan.id === build.plan)?.title ?? build.plan;
			if (!await confirm(owner, discardConfirmation(title, ...discards(build)))) return CANCELED;
			await sessions.endBuild(build.thread);
			const discarded = await builds.discard(project, buildId);
			return discarded.ok ? { ok: true } : discarded;
		});
	}

	// ── A plan change (ADR-0018) ──

	/**
	 * Opens the planner thread that wrote the Build's plan with the fixed planChange message. No
	 * confirmation: it only starts the planner on a proposal that exists, and nothing in the Build
	 * changes (ADR-0002's amendment). Once per proposal; again only after a failed delivery, on the
	 * user's retry. A failure is recorded on the change.
	 */
	deliverPlanChange(owner: number, project: string, { buildId }: { buildId: string }): Promise<DeliverResult> {
		return answer<DeliverResult>(async () => {
			const { store, builds, sessions } = this.#o;
			const build = this.#build(project, buildId);
			const change = build.planChange;
			if (build.status !== "active" || !change) return { ok: false, error: `Build ${build.id} has no plan change waiting.` };
			if (change.deliveredAt !== undefined && change.error === undefined) return { ok: false, error: "The planner already has this proposal." };
			const state = store.snapshot(project);
			const plan = state.plans.find((p) => p.id === build.plan);
			const thread = state.threads.find((t) => t.id === plan?.thread);
			const marked = builds.planChangeDelivered(project, build.id);
			if (!marked.ok) return marked;
			const session = thread
				? await sessions.openPlanner(owner, project, thread)
				: { ok: false as const, error: "Lokkit has no saved thread for the planner that wrote this plan." };
			if (!session.ok) builds.planChangeDelivered(project, build.id, oneLine(session.error));
			return { ok: true, session };
		});
	}

	/**
	 * Approve revision: the confirmation shows what the preflight read just before it, and the switch
	 * happens only if the preflight reads the same afterwards. The Build's session ends, the Build
	 * switches to the revision, and its session resumes on it.
	 */
	approveRevision(owner: number, project: string, { buildId, planId }: { buildId: string; planId: string }): Promise<RevisionResult> {
		return answer<RevisionResult>(async () => {
			const { builds, sessions, confirm } = this.#o;
			const shown = builds.revisionPreflight(project, buildId, planId);
			if (!shown.ok) return shown;
			if (!await confirm(owner, revisionConfirmation(shown.preflight))) return CANCELED;
			const now = builds.revisionPreflight(project, buildId, planId);
			if (!now.ok) return now;
			if (JSON.stringify(now.preflight) !== JSON.stringify(shown.preflight)) return { ok: false, error: REVISION_CHANGED };
			// One writer per worktree (invariant 5): the agent is gone before its plan changes under it.
			await sessions.endBuild(this.#build(project, buildId).thread);
			// Checked again inside, in the Build's queue, against what the user saw.
			const switched = await builds.switchPlan(project, buildId, planId, shown.preflight);
			if (!switched.ok) return switched;
			return { ok: true, session: await sessions.resumeBuild(owner, project, this.#target(project, buildId).target, "resume") };
		});
	}

	/**
	 * Dismiss proposal: no confirmation, since nothing in the Build changes. The agent was told to
	 * wait for the user's decision, so its session ends and resumes with the dismissed kick, as
	 * approval resumes it (MF6, roadmap row 61).
	 */
	dismissPlanChange(owner: number, project: string, { buildId }: { buildId: string }): Promise<DismissResult> {
		return answer<DismissResult>(async () => {
			const { builds, sessions } = this.#o;
			const dismissed = await builds.dismissPlanChange(project, buildId);
			if (!dismissed.ok) return dismissed;
			// One writer per worktree (invariant 5): the waiting agent is gone before the new one starts.
			await sessions.endBuild(this.#build(project, buildId).thread);
			return { ok: true, session: await sessions.resumeBuild(owner, project, this.#target(project, buildId).target, "dismissed") };
		});
	}

	/**
	 * Docs setup (ADR-0009): the confirmation lists what the init plan read just before it, and
	 * nothing is written unless the plan reads the same afterwards. Never overwrites a file. Commits
	 * only the files it created and the pointer-block files that had no uncommitted changes, with no
	 * hooks and no signing; a pointer-block file with the user's changes is written and left for them.
	 */
	initDocs(owner: number, project: string): Promise<DocsInitResult> {
		return answer<DocsInitResult>(async () => {
			const { git, sessions, confirm } = this.#o;
			const shown = await planInit(project);
			if (!shown.create.length && !shown.pointerBlocks.length) return { ok: false, error: "This project's engineering docs are already set up." };
			// Whether Lokkit can commit, and the pointer-block files with the user's own uncommitted changes, which stay theirs to commit.
			const read = async (plan: InitPlan) => {
				const repo = await git.repoState(project);
				const dirty = repo.ok ? [...repo.changes, ...(await Promise.all(SPOKE_FILES.map((file) => git.untracked(project, file)))).flat()] : [];
				return { commits: repo.ok && repo.branch !== null && repo.identity, left: plan.pointerBlocks.filter((file) => dirty.includes(file)) };
			};
			const { commits, left } = await read(shown);
			if (!await confirm(owner, docsInitConfirmation(shown, left, commits))) return CANCELED;
			// M10a: wait for the claim, as a merge does; the plan is read again under the hold.
			const release = await sessions.waitForCheckout(project, { docs: true }, owner);
			if (!release) return CANCELED;
			try {
				const now = await planInit(project);
				const again = await read(now);
				if (!samePlan(shown, now) || again.commits !== commits || JSON.stringify(again.left) !== JSON.stringify(left)) return { ok: false, error: DOCS_CHANGED };
				const result = await applyInit(project, now);
				const base = { created: result.created, pointerBlocks: result.pointerBlocks, skipped: result.skipped, left: result.pointerBlocks.filter((file) => left.includes(file)) };
				if (!commits) {
					return { ok: true, ...base, commit: null, message: "Lokkit wrote the docs and committed nothing: the project isn't on a branch of a git repository Lokkit can commit to." };
				}
				const paths = [...result.created, ...result.pointerBlocks.filter((file) => !left.includes(file))];
				const commit = await git.commitPaths(project, paths, "Set up engineering docs\n\nLokkit-Docs: init\n");
				return { ok: true, ...base, commit, ...(commit === null ? { message: "Nothing Lokkit wrote needed a commit." } : {}) };
			} finally {
				release();
			}
		});
	}

	/** Saves the project's setup command, or removes it when `command` is empty. It runs outside any sandbox, so the user confirms the exact text. */
	setSetupCommand(owner: number, project: string, command: string): Promise<SetupCommandResult> {
		return answer<SetupCommandResult>(async () => {
			const { store, confirm } = this.#o;
			const clean = command.trim();
			// The store's rule, checked before the dialog: its text must be the one line that would be saved.
			const error = commandError("setupCommand", clean);
			if (error !== undefined) return { ok: false, error };
			const current = store.snapshot(project).setupCommand;
			if ((current ?? "") === clean) return { ok: true, ...(current !== undefined ? { setupCommand: current } : {}) };
			if (!await confirm(owner, setupConfirmation(clean))) return CANCELED;
			const saved = store.setSetupCommand(project, clean);
			return { ok: true, ...(saved !== undefined ? { setupCommand: saved } : {}) };
		});
	}

	/** Saves the project's test command, or removes it when `command` is empty. As the setup command: the user confirms the exact text. */
	setTestCommand(owner: number, project: string, command: string): Promise<TestCommandResult> {
		return answer<TestCommandResult>(async () => {
			const { store, confirm } = this.#o;
			const clean = command.trim();
			const error = commandError("testCommand", clean);
			if (error !== undefined) return { ok: false, error };
			const current = store.snapshot(project).testCommand;
			if ((current ?? "") === clean) return { ok: true, ...(current !== undefined ? { testCommand: current } : {}) };
			if (!await confirm(owner, testConfirmation(clean))) return CANCELED;
			const saved = store.setTestCommand(project, clean);
			return { ok: true, ...(saved !== undefined ? { testCommand: saved } : {}) };
		});
	}

	/** What Settings shows of the MCP servers, seen from one project: the user's own, those added here, and any on but found nowhere. */
	connections(project: string): Promise<McpServersResult> {
		return answer<McpServersResult>(async () => {
			const found = await this.#o.sessions.userMcpServers();
			const now = this.#now(found);
			const views = serverViews(found.claude, found.codex, now.servers);
			const gone = [...new Set([...now.everywhere, ...listOf(now, project)])].filter((name) => !views.some((v) => v.name === name)).sort();
			const troubles = this.#o.sessions.serverTrouble(project);
			const row = (view: McpServerView) => {
				const on = places(now, view.name);
				const trouble = on === "all" || on.includes(project) ? troubles.get(view.name) : undefined;
				return on === "all" ? { ...view, scope: "all" as const, alsoOn: [], ...(trouble ? { trouble } : {}) }
					: { ...view, ...(trouble ? { trouble } : {}), scope: on.includes(project) ? "one" as const : "off" as const, alsoOn: on.filter((path) => path !== project).map((path) => basename(path)) };
			};
			return { ok: true, servers: [...views.map(row), ...gone.map((name) => ({ ...row({ name, clis: [], command: "" }), gone: true as const }))], connectors: this.#connectorRows(project) };
		});
	}

	/** Each connector that is on somewhere, seen from one project: its name and where, never its address or id. */
	#connectorRows(project: string): ConnectorRow[] {
		const now = connectorNames(this.#o.store.connectorLists());
		return [...new Set([...now.everywhere, ...now.lists.flatMap((l) => l.names)])].sort().map((name) => {
			const on = places(now, name);
			return {
				name, scope: on === "all" ? "all" : on.includes(project) ? "one" : "off", ...(showsEmail(name) ? { showsEmail: true as const } : {}),
				alsoOn: on === "all" ? [] : on.filter((path) => path !== project).map((path) => basename(path)),
			};
		});
	}

	/** One connector's switch. No choice asks (settings README §5): it runs in conversations only. */
	async #setConnector(project: string, name: string, scope: ConnectionScope): Promise<ConnectionResult> {
		const { store, sessions } = this.#o;
		const listed = scope === "off" ? undefined : await sessions.connector(name);
		const connectors = store.connectorLists();
		const next = placedConnector(connectors, project, name, scope, listed);
		if ("error" in next) return { ok: false, ...next };
		const servers = { ...store.connections(), lists: store.allowlists() };
		this.#save({ servers, connectors }, { servers, connectors: next });
		return { ok: true, scope };
	}

	/**
	 * What the connections tool answers without arguments (ADR-0046): what Settings shows of this project, in the words
	 * the tool takes, and which servers need the user's sign-in for the agent that asks. Never a command or an address,
	 * which can hold a key, and never another project's name.
	 */
	async readConnections(project: string, cli: Cli): Promise<OrderedResult> {
		const [account, read] = await Promise.all([this.#o.sessions.connectors(), this.connections(project)]);
		if (!read.ok) return read;
		const listed = account.ok ? account.connectors : [];
		const names = [...new Set([...listed, ...read.connectors].map((c) => c.name))].sort();
		const connectors = names.map((name) => {
			const mine = listed.find((c) => c.name === name);
			const problem = mine ? mine.needsSignIn && "The user has to sign in to it on claude.ai." : account.ok && account.account === "account" && "It isn't in the user's claude.ai account now.";
			return { name, on: ON[read.connectors.find((c) => c.name === name)?.scope ?? "off"], ...(problem ? { problem } : {}) };
		});
		const servers = read.servers.map(({ name, scope, own, gone, trouble }) => {
			const problem = gone ? "Lokkit can't find it now." : scope !== "off" && this.#o.signInNeeded(name, cli) ? SIGN_IN_PROBLEM : trouble && SERVER_PROBLEM[trouble];
			return { name, on: ON[scope], addedInLokkit: own !== undefined, ...(problem ? { problem } : {}) };
		});
		const note = !account.ok ? "Lokkit couldn't read the user's connectors just now, so only those that are on are listed." : account.account !== "account" ? "Claude Code has no claude.ai sign-in, so there are no connectors to turn on." : undefined;
		return { ok: true, text: JSON.stringify({ connectors, servers, ...(note ? { note } : {}) }, null, 2) };
	}

	/**
	 * The connections tool's proposal (rule 1): checked, then shown as one card for the user's click. It saves nothing. The
	 * turn and the message are checked again after the reads, with nothing between that check and the mark.
	 */
	proposeConnections(project: string, id: string, changes: ConnectionRequest[]): Promise<OrderedResult> {
		return answer<OrderedResult>(async () => {
			const { sessions } = this.#o;
			const asked = sessions.connectionMessage(id);
			if (typeof asked === "string") return { ok: false, error: asked };
			const missing = unnamedChange(asked.text, changes);
			if (missing) {
				sessions.postConnectionRefused(id, missing.action, shownName(missing.name));
				return { ok: false, error: `The user's message doesn't name ${shownName(missing.name)}, so Lokkit showed no card. If the user wants this change, ask them to name it in their next message.` };
			}
			if (asked.given) return { ok: false, error: ONE_CARD };
			const { plan } = await this.#planned(project, changes);
			if ("error" in plan) return { ok: false, error: plan.error };
			const still = sessions.connectionMessage(id);
			if (typeof still === "string") return { ok: false, error: still };
			if (still.userTurns !== asked.userTurns) return { ok: false, error: "The user sent another message meanwhile, so Lokkit showed no card. Read it first." };
			if (still.given) return { ok: false, error: ONE_CARD };
			if (!sessions.postConnections(id, { changes, rows: plan.rows, seen: plan.seen })) return { ok: false, error: "Lokkit couldn't show that card." };
			return { ok: true, text: "Shown. Nothing changes until the user approves it. End your turn." };
		});
	}

	/** A proposed list of changes, worked out from what is there now, with what it was worked out from. */
	async #planned(project: string, changes: readonly ConnectionRequest[]): Promise<{ plan: Refusal | Planned; from: Saved }> {
		const { store, sessions } = this.#o;
		const listed = new Map<string, ListedConnector | undefined>();
		for (const { action, name } of changes) if (action === "turn_on" && isConnectorName(name)) listed.set(name, await sessions.connector(name));
		const servers = this.#now(await sessions.userMcpServers());
		const connectors = store.connectorLists();
		return { plan: planned(project, changes, servers, connectors, listed), from: { servers, connectors } };
	}

	/**
	 * The user's click on a connection card (rules 1 and 10): one yes, with no second dialog. It makes the change Lokkit
	 * stored, whole, and only while it is worked out from the same definitions and lists as the card was. The page sends
	 * the card's id and nothing else. The last read, the check and the save have no wait between them.
	 */
	approveConnections(owner: number, card: string): Promise<ConnectionCardResult> {
		return answer<ConnectionCardResult>(async () => {
			const { sessions } = this.#o;
			const taken = sessions.takeConnections(owner, card);
			if (!taken) return { ok: false, error: CARD_CLOSED };
			const { session, project, changes, seen } = taken;
			const signedIn: [string, Cli[]][] = [];
			try {
				let { plan, from } = await this.#planned(project, changes);
				// Every agent signs out of a server it removes first, as in Settings; then all of it is worked out again.
				const leaving = "error" in plan || plan.seen !== seen ? [] : changes.filter(({ action, name }) => action === "remove" && from.servers.servers.some((s) => s.name === name && signsInTo(s)));
				if (leaving.length && sessions.connectionsHeld(session, card)) {
					for (const { name } of leaving) signedIn.push([name, await this.#o.signOut(name)]);
					({ plan, from } = await this.#planned(project, changes));
				}
				if (!sessions.connectionsHeld(session, card)) return { ok: false, error: CARD_CLOSED };
				if ("error" in plan || plan.seen !== seen) {
					sessions.endConnections(session, card, "stale");
					return { ok: false, error: CONNECTIONS_STALE };
				}
				this.#save(from, plan);
			} catch (error) {
				sessions.releaseConnections(session, card);
				throw error;
			}
			for (const { name } of changes) if (!isConnectorName(name)) sessions.serverChanged(name);
			for (const [name, clis] of signedIn) if (clis.length) sessions.postNotice(session, `Removed ${name}. Lokkit couldn't sign ${clis.map((cli) => CLI_NAMES[cli]).join(" and ")} out of it, so it may still be signed in there.`);
			const waits = (c: ConnectionRequest) => (c.action === "add" && "command" in c ? c.variables : []);
			// One that waits for a key stays off, so no agent is asked about its sign-in.
			sessions.endConnections(session, card, "approved", [...new Set(changes.flatMap(waits))],
				changes.filter((c) => (c.action === "add" || c.action === "turn_on") && !isConnectorName(c.name) && !waits(c).length).map((c) => c.name));
			return { ok: true };
		});
	}

	/** Don't change: the card ends, and nothing was saved. */
	declineConnections(owner: number, card: string): ConnectionCardResult {
		const taken = this.#o.sessions.takeConnections(owner, card);
		if (!taken) return { ok: false, error: CARD_CLOSED };
		this.#o.sessions.endConnections(taken.session, card, "notChanged");
		return { ok: true };
	}

	/** One server's or connector's switch: off, on in this project, or on in all. The project lists stay as they were under "all". */
	setConnection(owner: number, project: string, { name, scope }: { name: string; scope: ConnectionScope }): Promise<ConnectionResult> {
		return answer<ConnectionResult>(async () => {
			if (isConnectorName(name)) return this.#setConnector(project, name, scope);
			const failed = await this.#change(owner, (now) => {
				const view = now.views.find((v) => v.name === name);
				if (scope !== "off") {
					if (!view) return { error: `Lokkit can't find a server named ${name} now.` };
					// One found in an agent's settings wasn't checked by the form: it is refused here if the dialog couldn't show it.
					const hidden = shownError(view.command, "A command");
					if (hidden) return { error: `Lokkit can't show what ${name} runs, so it stays off. ${hidden}` };
					const missing = missingValues(view);
					if (missing.length) return { error: `${name} needs a value for ${missing.join(", ")} first. Choose Edit… in its menu.` };
				}
				const next = placed(now, project, name, scope);
				const where = wider(places(now, name), places(next, name));
				return { next, ...(view && where.length ? { confirm: serverConfirmation(view, shownPlaces(where)) } : {}), seen: definition(now, name) };
			});
			if (!failed) this.#o.sessions.serverChanged(name);
			return failed ?? { ok: true, scope };
		});
	}

	/**
	 * Adds a server, or edits the one named `was`: checked, its keys encrypted, asked about when it will run in more places
	 * or as something else, then saved. An empty value or token keeps the saved one.
	 */
	saveServer(owner: number, project: string, input: ServerInput): Promise<ServerSaveResult> {
		return answer<ServerSaveResult>(async () => {
			const bad = serverInputError(input);
			if (bad) return { ok: false, ...bad };
			// Before the dialog, so nothing waits between the last read and the write.
			const typed: string[] = [];
			for (const text of "url" in input ? [input.token] : input.variables.map((v) => v.value)) {
				const kept = text ? await this.#o.encrypt(text) : { ok: true as const, encrypted: "" };
				if (!kept.ok) return kept;
				typed.push(kept.encrypted);
			}
			const { name, was, scope } = input;
			const failed = await this.#change(owner, (now) => {
				const old = now.servers.find((s) => s.name === was);
				if (was !== null && !old) return { error: `There's no server named ${was} added in Lokkit now.` };
				if (name !== was && now.views.some((v) => v.name === name)) return { error: `There's already a server named ${name}.`, field: "name" };
				if (!old && now.servers.length >= MAX_ADDED_SERVERS) return { error: `At most ${MAX_ADDED_SERVERS} servers can be added in Lokkit. Remove one first.` };
				let server: AddedServer;
				if ("url" in input) {
					const token = typed[0] || (old && "url" in old ? old.token : undefined);
					const address = serverAddress(input.url, token !== undefined);
					if ("error" in address) return address;
					server = { name, url: address.url, ...(token !== undefined ? { token } : {}) };
				} else {
					const saved = old && "command" in old ? old.variables : [];
					const variables = input.variables.map((v, i) => ({ name: v.name, value: typed[i] || (saved.find((s) => s.name === v.name)?.value ?? "") }));
					const index = variables.findIndex((v) => !v.value);
					if (index >= 0) return { error: `Enter a value for ${variables[index]!.name}.`, field: "variables", index };
					server = { name, command: input.command.trim(), variables };
				}
				const renamed = was === null ? now : renamedIn(now, was, name);
				const next = placed({ ...renamed, servers: [...now.servers.filter((s) => s !== old), server] }, project, name, scope);
				const after = places(next, name);
				const where = JSON.stringify(old) === JSON.stringify(server) ? wider(places(now, name), after) : after;
				return { next, ...(where.length ? { confirm: serverConfirmation(serverViews({}, [], [server])[0]!, shownPlaces(where)) } : {}), seen: old ?? null };
			});
			if (!failed) this.#o.sessions.serverChanged(name);
			return failed ?? { ok: true, name };
		});
	}

	/**
	 * Removes a server added here, its keys, and its name in every project's list. Every agent signs out of it first, while
	 * Lokkit still has its address (settings README §9): one that can't is named, and doesn't keep the server.
	 */
	removeServer(owner: number, name: string): Promise<ServerRemoveResult> {
		return answer<ServerRemoveResult>(async () => {
			let signedIn: Cli[] = [];
			const failed = await this.#change(owner, (now) => {
				const old = now.servers.find((s) => s.name === name);
				if (!old) return { error: `There's no server named ${name} added in Lokkit now.` };
				const next = renamedIn({ ...now, servers: now.servers.filter((s) => s !== old) }, name);
				const signsIn = signsInTo(old);
				return { next, confirm: removeServerConfirmation(name, shownPlaces(places(now, name)), signsIn), seen: old,
					...(signsIn ? { first: async () => void (signedIn = await this.#o.signOut(name)) } : {}) };
			});
			if (failed) return failed;
			this.#o.sessions.serverChanged(name);
			return { ok: true, ...(signedIn.length ? { signedIn } : {}) };
		});
	}

	#now(found: Found): Now {
		const { store } = this.#o;
		const saved = store.connections();
		return { ...saved, lists: store.allowlists(), found, views: serverViews(found.claude, found.codex, saved.servers) };
	}

	/**
	 * Read, confirm, read again: `work` says what would change and what the user must agree to, once before the dialog and
	 * once after it. Nothing is saved unless both say the same, down to the server's whole definition. The last read and the
	 * write have no wait between them, so another change is never undone. Answers what stopped it, if anything did.
	 */
	async #change(owner: number, plan: (now: Now) => Change): Promise<(Refusal & { ok: false }) | typeof CANCELED | undefined> {
		const { store, sessions, confirm } = this.#o;
		const work = (now: Now): Change => {
			const change = plan(now);
			return "error" in change ? change : tooMany(change.next) ?? change;
		};
		let now = this.#now(await sessions.userMcpServers());
		let change = work(now);
		if ("error" in change) return { ok: false, ...change };
		if (change.confirm) {
			const shown = JSON.stringify([change.confirm, change.seen]);
			if (!await confirm(owner, change.confirm)) return CANCELED;
			await change.first?.();
			now = this.#now(await sessions.userMcpServers());
			change = work(now);
			if ("error" in change || JSON.stringify([change.confirm, change.seen]) !== shown) return { ok: false, error: MCP_CHANGED };
		}
		const connectors = store.connectorLists();
		this.#save({ servers: now, connectors }, { servers: change.next, connectors });
		return undefined;
	}

	/**
	 * Saves what differs, all of it or none: when one write fails, those before it are put back. The projects' lists first:
	 * cut off half way, a server or connector is off somewhere it was to run, never on somewhere it wasn't.
	 */
	#save(from: Saved, next: Saved): void {
		const { store } = this.#o;
		const differ = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
		const writes: ((to: Saved) => void)[] = [
			...next.servers.lists.filter(({ path, names }) => differ(names, listOf(from.servers, path))).map(({ path }) => (to: Saved) => void store.setMcpAllowlist(path, listOf(to.servers, path))),
			...next.connectors.lists.filter(({ path, connectors }) => differ(connectors, connectorsOf(from.connectors, path))).map(({ path }) => (to: Saved) => store.setConnectors(path, connectorsOf(to.connectors, path))),
			...(differ([next.servers.servers, next.servers.everywhere], [from.servers.servers, from.servers.everywhere]) ? [(to: Saved) => store.setConnections(to.servers)] : []),
			...(differ(next.connectors.everywhere, from.connectors.everywhere) ? [(to: Saved) => store.setConnectors(null, to.connectors.everywhere)] : []),
		];
		const done: typeof writes = [];
		try {
			for (const write of writes) {
				write(next);
				done.unshift(write);
			}
		} catch (error) {
			let left = false;
			for (const write of done) {
				try {
					write(from);
				} catch {
					left = true;
				}
			}
			const text = error instanceof Error ? error.message : String(error);
			throw left ? new StoreError(`${text} Lokkit couldn't put back all it had saved before that. Check Connections in Settings.`) : error;
		}
	}

	/** A Build of this project, from the store. Another project's id isn't here. */
	#build(project: string, buildId: string): BuildRecord {
		const build = this.#o.store.snapshot(project).builds.find((b) => b.id === buildId);
		if (!build) throw new StoreError(`There's no Build ${JSON.stringify(buildId)} in this project.`);
		return build;
	}

	/** What a session needs to run an active Build: all of it from the store's records. */
	#target(project: string, buildId: string): { build: BuildRecord; target: BuildTarget } {
		const state = this.#o.store.snapshot(project);
		const build = this.#build(project, buildId);
		if (build.status !== "active") throw new StoreError(`Build ${build.id} is ${build.status}, so it has no session to open.`);
		const thread = state.threads.find((t) => t.id === build.thread);
		return {
			build,
			target: {
				id: build.id, thread: build.thread, cli: build.cli, worktree: build.worktree,
				otherWorktrees: state.builds.filter((b) => b.status === "active" && b.id !== build.id).map((b) => b.worktree),
				createdAt: thread?.createdAt ?? build.createdAt,
				...(thread?.claudeSessionId ? { claudeSessionId: thread.claudeSessionId } : {}),
				...(thread?.codexThreadId ? { codexThreadId: thread.codexThreadId } : {}),
				// Chosen at approval (M8b): every launch of the Build's session uses them.
				...(build.model !== undefined ? { model: build.model } : {}), ...(build.effort !== undefined ? { effort: build.effort } : {}),
			},
		};
	}
}

/** How many commits a Discard deletes, and the branch that already holds the Build when it was merged and is open again. */
const discards = (build: BuildRecord): [commits: number, merged: string | undefined] => {
	const { ticks, followUps } = workSince(build);
	return [ticks.length + followUps.length, build.mergeCommit === undefined ? undefined : build.baseBranch];
};

/** The first message for what waits in a Build that Lokkit brings up to date: a conflict, or a correction to its fix. */
const fixKick = (build: BuildRecord): "update" | "correction" | undefined =>
	build.pendingUpdate?.files.length ? "update" : build.pendingChange?.by === "conversation" ? "correction" : undefined;

/** The same files to create, with the same content, the same skipped, and the same pointer blocks. */
function samePlan(a: InitPlan, b: InitPlan): boolean {
	const key = (plan: InitPlan) => JSON.stringify([plan.create.map((file) => [file.path, file.content]), plan.skip, plan.pointerBlocks]);
	return key(a) === key(b);
}

/** What approve_build and merge_build answer: Lokkit's words for the agent, or why nothing happened. */
export type OrderedResult = { ok: true; text: string } | { ok: false; error: string };

/** A single order that waits for the project folder (ADR-0052): what didn't happen, and what happens next. */
const waitsText = (what: "started" | "merged", branch: string, { branch: elsewhere }: FolderTrouble): string =>
	`Nothing was ${what}: the project folder ${elsewhere ? `isn't on ${branch}` : `has changes on ${branch} that aren't committed`}. The order stays open, and Lokkit asks you about it again once the folder is ready. Leave the folder as it is, tell the user in a line, then end your turn.`;

/** What the window gets of a refused Merge: which part of it an order would wait for is not for the window. */
const refusedMerge = <R extends { folder?: FolderTrouble }>({ folder: _, ...refused }: R): Omit<R, "folder"> => refused;

/** A refusal as one line of at most 200 characters: what a plan change or a stopped order records. */
function oneLine(text: string, fallback = "Lokkit couldn't open the planner."): string {
	return text.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200).toWellFormed().trim() || fallback;
}

const reasonLine = (text: string) => oneLine(text, "Lokkit couldn't do that");

/** Turns anything thrown into a refusal, so an action always answers. */
async function answer<R extends ActionResult<object> | SessionResult | OrderedResult>(work: () => Promise<R> | R): Promise<R> {
	try {
		return await work();
	} catch (error) {
		const text = error instanceof Error ? error.message : String(error);
		return { ok: false, error: error instanceof StoreError ? text : `Lokkit couldn't do that: ${text}` } as R;
	}
}

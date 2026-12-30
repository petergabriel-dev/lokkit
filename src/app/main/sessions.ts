// Agent sessions: one agent process per session, driven through claude.ts or codex.ts (ADR-0021),
// owned by one window. No electron here, so tests drive it with fake drivers. Every launch goes
// through policy.ts's option builders under the data-folder rule (invariants 2 and 6), every child
// process call is async (the main process never blocks), and anything Lokkit can't check fails closed.
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { basename, dirname } from "node:path";
import { promisify } from "node:util";
import { checkAttachments, fileName, type Checked, type SendExtras } from "./attachments.ts";
import { authStatus, loginCommand, runLogin, STATUS_TIMEOUT_MS } from "./auth.ts";
import { newToken } from "./channel.ts";
import { readClaudeUsage, readConnectors, startClaude, type DriverSession, type OnServer, type OnTurnEnd } from "./claude.ts";
import { readCodexUsage, startCodex, type UsageDeps } from "./codex.ts";
import { checkArgs, COMMAND_REFUSALS, commandInfo, COMMANDS, type CommandSpec } from "./commands.ts";
import { plain } from "../renderer/labels.ts";
import type { OpenWork, SwitchRequest } from "./gitActions.ts";
import { buildHandoff } from "./handoff.ts";
import {
	branchLine, CHECKOUT_FREE, CHECKOUT_GRANTED, CHECKOUT_REFUSED, CHECKOUT_SWITCH, CHECKOUT_MERGE, CHECKOUT_DOCS, CHECKOUT_COMMIT, CHECKOUT_PULL, OFFER_ID, type CheckoutWait, type CheckoutView,
	BUILD_ID, chatEvent, CLI_NAMES, checkProject, isLogged, summaryLine, checkWorktree, childEnv, claudeAllowed, codexAllowed, EXPECTED_VERSIONS, FIRST_MESSAGES, launchPrompt, START_MODES, parseCodexServers,
	isInside, LOGIN_PATH_SCRIPT, LOGIN_PATH_TIMEOUT_MS, parseCodexEntries, parseLoginPath, parseVersion, pickBin, PLANNER_FIRST_MESSAGES, readClaudeServers, seen, UUID, CONNECTIONS_APPROVED, CONNECTIONS_SIGN_IN, CONNECTIONS_UNCHANGED, HOME_WHAT_NOW, WHAT_NOW_NOTICE, WHAT_NOW_NO_PLAN, WORK_CHANGED, WORK_TURN, type WhatNowResult,
	skillsConfirmation, commandConfirmation, type CommandListResult, type CommandRunResult, type Confirmation, type MessagePart, type SendResult, type StartParts,
	type AddedServer, type OpenServer, type ServerTrouble, type ObjectKind, type AgentInput, type AgentStatus, type AuthStatus, type ChatEvent, type ClaudeServer, type Cli, type CodexServer, type ConnectionAction, type ConnectionChange, type ConnectionRequest, type ConnectionsEnd, type Connector, type ConnectorRead, type ListedConnector, type Form, type Kick, type LoggedEvent, type LoginResult, type Mode, type ModelOption, type Prompts, type SessionInfo, type SessionResult, type SignInInput, type SignInResult, type Skills, type StartMode, type Split, type StartRequest, type SwitchTarget, type UsageInput, type UsageResult,
} from "./policy.ts";
import type { PlannerKind } from "./notify.ts";
import type { ModelLists, ProposalContext } from "./proposals.ts";
import { needsConsent, promptText, readableText, resolveSkills, sameSkills, type FoundSkill, type ResolvedSkills, type SkillWhere } from "./skills.ts";
import { LOG_FULL, MAX_ORDER_SAID, projectKey, type Store, type WorkEvent } from "./store.ts";

/** Where each conversation's log is kept: the store (ADR-0024). */
export type ConversationLog = Pick<Store, "appendConversation" | "hasConversation" | "importConversation" | "readConversation">;

const LOG_FULL_NOTICE = "This conversation's log is full, so Lokkit no longer saves it. The session carries on.";
const IMPORT_FAILED = "Lokkit couldn't load this conversation's earlier messages. It tries again the next time you open the thread, if nothing new was said.";
const switched = (cli: Cli) => `Switched to ${CLI_NAMES[cli]}. It starts from a record of this conversation.`;
const MODE_NAMES: Readonly<Record<Mode, string>> = { plan: "Plan", build: "Build", home: "Home" };

const run = promisify(execFile);

/** A session as a saved thread: what `main.ts` keeps in the store, and what `resume` takes back. */
export interface ThreadInfo {
	title?: string;
	startedBy?: string;
	/** The Lokkit session id, kept across resumes. */
	id: string;
	cli: Cli;
	mode: Mode | "code" | "discuss";
	/** A Build thread's Build. */
	build?: string;
	createdAt: string;
	/** The conversation's own last activity (L24): the user's message or the end of its agent's turn, never a save. */
	lastActiveAt: string;
	claudeSessionId?: string;
	codexThreadId?: string;
	/** The conversation's chosen model and effort (M8b). */
	model?: string;
	effort?: string;
	/** The branch the project folder was on at its last message; null for none. Absent while that isn't known, and for a Build. */
	branch?: string | null;
}

/**
 * A Build to run a session for. `main.ts` fills it from the store's own records, after the user's
 * approval: nothing here comes from a window or an agent (invariant 1).
 */
export interface BuildTarget {
	/** The Build's id. */
	id: string;
	/** The Build's thread, which is its session's id. */
	thread: string;
	cli: Cli;
	/** The Build's worktree, as recorded when it was made. */
	worktree: string;
	/** The project's other Builds' worktrees. */
	otherWorktrees: readonly string[];
	/** When the Build's thread was made. */
	createdAt: string;
	/** The thread's saved conversation, if it has one: resumeBuild continues it. */
	claudeSessionId?: string;
	codexThreadId?: string;
	/** The model and effort chosen at approval, from the agent's saved list (M8b). */
	model?: string;
	effort?: string;
}

export interface SessionEvents {
	checkout?(project: string): void;
	/** M10c (ADR-0032): a conversation's claim ended, however its turn ended. Once per claim; offers.ts diffs the checkout. */
	released?(project: string, id: string): void;
	/** A chat event from the session's agent, already checked by policy.ts's chatEvent (invariant 10). */
	event(owner: number, id: string, event: ChatEvent): void;
	/** The session's agent process ended on its own or was closed; its exit code when it had one. */
	exit(owner: number, id: string, exitCode: number | null): void;
	/** A conversation's session was closed, by the user or with its window, once its processes are gone. */
	closed?(id: string): void;
	/** ADR-0055: the user pressed Stop, or closed the session, before its processes end: what it had Lokkit do with git ends too. "card": the click on its card stops waiting for the checkout. */
	halted?(id: string, what: "turn" | "card"): void;
	/** Save this thread: at each of the user's messages, each turn's end, when Codex names its thread, and at exit. */
	thread(owner: number, project: string, thread: ThreadInfo): void;
	/** A Build session's process started (start or resume), and live() is already true for it (row 64). */
	buildStarted?(owner: number, project: string, build: string): void;
	/** A Build session's process ended, so the Build is paused. Sent for a closed session too. */
	buildEnded?(owner: number, project: string, build: string): void;
	/**
	 * A Build session's process exited on its own while its session was still current: not by close,
	 * a window closing or quit. Sent after buildEnded; main decides whether to notify.
	 */
	buildStopped?(owner: number, project: string, build: string): void;
	/** The user sent a message to a Build session: an answer, if the Build was waiting for one. */
	buildInput?(owner: number, project: string, build: string): void;
	/**
	 * M9a: Lokkit opened a session the window didn't ask for by itself: a planner from Home's handoff, or a Build on the user's order.
	 * The window adds it to its list without taking focus.
	 */
	opened?(owner: number, session: SessionInfo): void;
	/**
	 * M9b: a Plan session's own status changed in a way the user may want to know about: it waits on a
	 * question ("asks"), or a turn ended ("replied"). From Lokkit's status, never the agent's text.
	 */
	planner?(owner: number, project: string, kind: PlannerKind): void;
	/** A conversation shows a card that waits for the user's click: an email. Once while any of its cards waits. */
	approval?(owner: number, project: string): void;
	/**
	 * Orders (ADR-0042): a session's turn ended with its agent idle, or a resumed conversation's agent is ready and
	 * idle. Once each. orders.ts looks then for what is due.
	 */
	idle?(owner: number, project: string, id: string, mode: Mode): void;
	/**
	 * A conversation can take Lokkit's message now, with no turn's end to say so: it was opened or started again, or
	 * what was queued sent nothing. orders.ts looks then for what is due and what is untold.
	 */
	free?(project: string): void;
}

/** The user message a connection change would come from (ADR-0046). `given`: it already gave a card. */
export interface ConnectionMessage { userTurns: number; text: string; given: boolean }

/** A connection change waiting on its card: what the user approves, and a digest of what it was worked out from. */
export interface ConnectionProposal { changes: ConnectionRequest[]; rows: ConnectionChange[]; seen: string }

/** Orders (ADR-0042): the user message an order would come from, read with no await before markOrder. */
export interface OrderMessage {
	owner: number;
	project: string;
	userTurns: number;
	/** The Lokkit objects the message held, by kind and id. */
	named: { kind: ObjectKind; id: string }[];
	/** Its readable text. */
	text: string;
	/** One line of it, at most MAX_ORDER_SAID characters, for the chat and the order line. */
	said: string;
	/** The planner planHandoff started in this message's turn. */
	handedTo?: string;
}

/** What a conversation may ask Lokkit to do with the project folder's git, each at most once for one message of the user (ADR-0055). */
export type GitAsk = "switch" | "create" | "commit" | "pull" | "push" | "fixed";

/** The user message a git action comes from. `said`: one line of it, for the chat. `giveBack`: nothing was done, so the message still gives this action. */
export interface GitMessage { owner: number; project: string; userTurns: number; said: string; giveBack(): void }

/** ADR-0055: a switch that only the user can say yes to: the open work it would leave waiting, and how many files come along. */
export interface HeldSwitch { request: SwitchRequest; work: OpenWork[]; along: number }

/** M9a: the agent, model and effort a Plan handoff names; with no cli, Home's own agent and its default model. */
export interface HandoffChoice {
	cli?: Cli;
	model?: string;
	effort?: string;
}

/** Starts an agent: claude.ts's startClaude or codex.ts's startCodex, or a test's fake. */
export type StartDriver = (input: AgentInput, onEvent: (event: ChatEvent) => void, onServer?: OnServer, onTurnEnd?: OnTurnEnd) => DriverSession;

/** Lists the claude.ai account's connectors: claude.ts's, or a test's. */
export type ReadConnectors = (input: UsageInput, deps: Pick<UsageDeps, "signal">) => Promise<ConnectorRead>;
/** Reads an agent's plan limits: claude.ts's readClaudeUsage or codex.ts's readCodexUsage, or a test's fake. */
export type ReadUsage = (input: UsageInput, deps: Pick<UsageDeps, "signal">) => Promise<UsageResult>;

export interface SessionOptions {
	/** Mode prompts, passed at every launch (launchPrompt picks one). */
	prompts: Readonly<Prompts>;
	/** The server's environment: PATH, LOKKIT_*_BIN, and the base of each child's environment. Read at each use: its PATH may change. */
	env: Readonly<Record<string, string | undefined>>;
	events: SessionEvents;
	/** M9a: the project's planner default, which Home's cards offer; set only by the user. */
	plannerDefault?: (project: string) => { cli: Cli; model?: string; effort?: string } | undefined;
	/** Each conversation's log: every kept event is appended before the window gets it, and history is read from it. */
	log: ConversationLog;
	/** Saves an agent's reported model list (store.setModels), for Build approval. A throw is caught here. */
	saveModels?(cli: Cli, models: ModelOption[], project: string): void;
	/** Both agents' saved model lists (store.models), for a proposal card's checks (M8c). */
	savedModels?(): ModelLists;
	/** How long a session gets to exit after SIGHUP before SIGKILL. */
	killGraceMs?: number;
	/** Lokkit's MCP relay: the command and arguments that start it, and the app's socket. */
	mcp: { command: string; args: readonly string[]; socket: string };
	/** Lokkit's app data folder, resolved: no agent can write it (invariant 2, ADR-0022). */
	dataDir: string;
	/** Lokkit's plugin folder, passed to every Claude session (ADR-0007). */
	pluginDir: string;
	/** Lokkit's skills, read once at app start (readSkills), or its error, which refuses every launch. */
	skills: Skills;
	/** The folder of the large feature this saved planner plans a piece of (ADR-0050), or undefined for any other. A rejection says why it can't be used. */
	feature?(project: string, planner: string): Promise<SessionFeature | undefined>;
	/** Where Lokkit keeps Build worktrees (worktreesRoot). Without it no Build session starts. `temps` is for tests only. */
	worktrees?: { root: string; temps?: readonly string[] };
	/** The MCP servers on in the project, for it or for all (row 43), read from the store at each launch. Without it, none. */
	mcpAllowlist?: (project: string) => readonly string[];
	/** The servers added in Lokkit, their keys encrypted, and the Electron process's way to read one (ADR-0045). */
	addedServers?: () => readonly AddedServer[];
	decrypt?: (encrypted: string) => Promise<{ ok: true; text: string } | { ok: false; error: string }>;
	/** How often this agent's browser sign-in to a server finished or was undone since Lokkit started (signins.ts). */
	signInTimes?: (name: string, cli: Cli) => number;
	/** The user edited, removed or switched this server. */
	serverChanged?: (name: string) => void;
	/** A session reached this server, or needs the user's sign-in for it. */
	serverHeard?: (name: string, cli: Cli, needed: boolean) => void;
	/** Whether this agent needs a sign-in to this server: what is known, or a short check. It never rejects. */
	signInStatus?: (name: string, cli: Cli) => Promise<SignInResult>;
	/** The claude.ai connectors on in the project, for it or for all (rule 2). */
	connectorsOn?: (project: string) => readonly Connector[];
	/** Why the login shell's PATH couldn't be read the last time, for a CLI that isn't found (M6). */
	pathNote?: () => string | undefined;
	/** Tests only: how long a status check may take, in place of STATUS_TIMEOUT_MS. */
	statusTimeoutMs?: number;
	/** The drivers; tests pass fakes. */
	drivers?: Readonly<Record<Cli, StartDriver>>;
	/** The usage readers; tests pass fakes. */
	usage?: Readonly<Record<Cli, ReadUsage>>;
	/** The connector reader; tests pass a fake. */
	connectors?: ReadConnectors;
	/**
	 * M11b T4: the owner window's native dialog (api's confirmOver). Only `true` is yes; without it,
	 * every question is no, so project skills are never used unasked.
	 */
	confirm?: (owner: number, confirmation: Confirmation) => Promise<boolean>;
	/** Tests only: where project skills are read from, in place of the session's folder (a test project can't be a temp folder). */
	skillsFolder?: string;
	/** M11c, tests only: the command inventory in place of commands.ts's, to reach a confirmation. */
	commands?: readonly CommandSpec[];
}

/** M11b T4: a send with skills or objects that can't go now. Nothing was sent for any of them. */
export const SEND_GONE = "This conversation isn't running. Nothing was sent.";
const RESTARTING = "The agent is starting again. Try again in a moment.";
/** M11c: a command for a session that closed, ended, switched or isn't this window's. */
export const COMMAND_GONE = "This conversation isn't running. Nothing ran.";
export const SKILLS_CANCELED = "Canceled. Nothing was sent.";
export const SKILL_CHANGED = "A skill's file changed before Lokkit could send it. Nothing was sent: send it again to review the change.";
export const skillsUnavailable = (cli: Cli) => `A skill in this message isn't available to ${CLI_NAMES[cli]} here, or can't be read now. Remove it or pick it again. Nothing was sent.`;

const USAGE_READERS: Readonly<Record<Cli, ReadUsage>> = { claude: readClaudeUsage, codex: readCodexUsage };
/** How long an agent's limits are shared before they are read again. */
export const USAGE_KEPT_MS = 30_000;
const CONNECTORS_STOPPED: ConnectorRead = { ok: false, error: "Lokkit stopped reading your connectors." };
const USAGE_STOPPED: UsageResult = { ok: false, error: "Lokkit stopped reading the limits." };

const DRIVERS: Readonly<Record<Cli, StartDriver>> = {
	claude: (input, onEvent, onServer, onTurnEnd) => startClaude(input, { onEvent, onServer, onTurnEnd }),
	codex: (input, onEvent, onServer, onTurnEnd) => startCodex(input, { onEvent, onServer, onTurnEnd, processes: { below: commandsBelow, end: (pids) => endProcesses(pids) } }),
};

/** What the channel needs to act for a session: its thread id and its checked project. */
export interface TokenSession {
	id: string;
	project: string;
	cli: Cli;
	mode: Mode;
	/** The folder the session runs in: the project, a Build's worktree, or a large feature's folder. */
	cwd: string;
	/** A Build session's Build. */
	build?: string;
	/** ADR-0047: the work its turn now tells the user about, while Lokkit's work message is being answered. */
	changed?: readonly WorkKey[];
}

/** Which event of a conversation's work: store.ts's workEvents names them. */
export type WorkKey = Pick<WorkEvent, "plan" | "key">;

/** A split a conversation proposed (ADR-0050): what its card shows, and the message that ordered it. */
export interface SplitProposal extends Split {
	said: string;
}

/** A large feature, by its group's id, and its folder: where the planners of its pieces run (ADR-0050). */
export interface SessionFeature {
	id: string;
	worktree: string;
}

interface Session {
	title?: string;
	startedBy?: string;
	id: string;
	owner: number;
	cli: Cli;
	mode: Mode;
	project: string;
	bin: string;
	version: string | null;
	claudeSessionId: string | undefined;
	/** Codex's id for this session's thread, once its driver has opened it. */
	codexThreadId: string | undefined;
	createdAt: string;
	/** L24: its last message or turn's end, saved as `lastActiveAt`. A resume, a switch, a close and a quit leave it. */
	activeAt: string;
	driver: DriverSession | undefined;
	/** Settles when the agent process has ended and the thread was saved. */
	exited: Promise<void>;
	/** The conversation has a message, so Resume can continue it: the user's first, or a Build's or planner's fixed one. */
	messaged: boolean;
	/** A Build session's Build. The session runs in its worktree, never in the project. */
	build: { id: string; worktree: string; others: readonly string[] } | undefined;
	/** For the planner of a large feature's piece: its feature, whose folder it runs in. It stays in Plan mode, with the project's connections and skills. */
	feature: SessionFeature | undefined;
	/** Events held while the agent's own history is imported into a new log, then logged and sent in order. */
	held: LoggedEvent[] | undefined;
	/** M11a: the user's messages still being sent, so one whose attachments are being read keeps its place. */
	sending: Promise<unknown> | undefined;
	/**
	 * M11b T4: the project skills the user said yes to in this session: each file to the digest shown.
	 * Never saved: a new session, an agent switch or a resume asks again.
	 */
	skillGrants: Map<string, string>;
	/** The log refused a write: full (one notice shown) or failing (one console line). Nothing more is logged. */
	logStopped: boolean;
	/** The models this session's agent last reported; undefined until it reports them. */
	models: ModelOption[] | undefined;
	/** The conversation's chosen model and effort, passed at every launch and saved with the thread. */
	model: string | undefined;
	effort: string | undefined;
	/** The agent's last reported status: a switch waits for it to be idle. */
	status: AgentStatus;
	/** L20: waiting on a question whose turn is over: no turn runs, so the checkout claim doesn't last for it. */
	turnEnded: boolean;
	/**
	 * A fresh session's record of the conversation (M8b), until its first message carries it. Until
	 * then the thread is saved without an agent session id, so it resumes from its log the same way.
	 */
	handoff: string | undefined;
	/** Its agent process has exited: an open tab that no longer changes anything. */
	ended: boolean;
	/** M8c: the notice naming the conversation this one started from, logged once with its first save. */
	startedFrom: string | undefined;
	/** The branch the project folder was on at its last message, saved with the thread: null for none, undefined while it isn't known. */
	branch: string | null | undefined;
	/** M9a: how many messages the user has sent this conversation through the window. */
	userTurns: number;
	/** M9a: the user message (by userTurns) a Plan handoff last started from; -1 for none. */
	handoffTurn: number;
	/** M9b: the user stopped the running turn, so its end isn't a planner's reply. Cleared when it ends. */
	stopping: boolean;
	/** M9c: the user message (by userTurns) Lokkit last asked Home what's next after; -1 for none. start_plan waits for the next. */
	lokkitTurn: number;
	/** M9c: the driver's echo of Lokkit's own message is dropped, so it never shows or logs as the user's. */
	muteUser: boolean;
	/** Orders (ADR-0042): the user message (by userTurns) that last gave an order; -1 for none. Counted apart from handoffTurn. */
	orderTurn: number;
	/** ADR-0049: the message that ordered several pieces: it takes no start_plan either. */
	severalTurn: number;
	/** Orders: the current user message's objects, readable text, one-line words and the planner it started. Never saved. */
	named: { kind: ObjectKind; id: string }[];
	messageText: string;
	/** ADR-0046: the user message (by userTurns) that last gave a connection card; -1 for none. Counted apart from orderTurn. */
	connectionTurn: number;
	/** ADR-0055: the user message (by userTurns) that last gave each git action. Counted apart from orderTurn. */
	gitTurns: Map<GitAsk, number>;
	/** ADR-0055: the switch its card shows, until it ends; `applying` while the user's click is carried out. */
	switchCard: (HeldSwitch & { id: string; turn: number; said: string; applying?: PromiseWithResolvers<void> }) | undefined;
	/** The last refused change shown, by its message, so a second try shows no second line. */
	connectionRefused: string;
	/** The split its card shows, until it ends; `applying` while the user's click is carried out (ADR-0050). */
	split: (SplitProposal & { id: string; turn: number; applying?: true }) | undefined;
	/** The connection change on the open card. Held here only: a page and the log get its words. */
	proposed: (ConnectionProposal & { id: string; applying?: true }) | undefined;
	/** Lokkit's fixed message about the user's click on it, until the conversation is idle. */
	telling: string | undefined;
	/** The lines that say a server needs a sign-in, by row id, until the user has signed in; and which this launch has had. */
	signIns: Map<string, string>;
	signInsTold: Set<string>;
	/** Those waiting for the conversation's first message: the line comes after it, and no log is left for a thread that never was. */
	signInsLater: Set<string>;
	/** The approved card that asks for sign-ins, and the servers a card stands for: the next launch gives those no line of their own. */
	signInCard: { id: string; needs: string[]; names: string[] } | undefined;
	signInsOnCard: Set<string>;
	said: string;
	handedTo: string | undefined;
	/** Orders: resumed with no message, so its first idle is "ready" (SessionEvents.idle). */
	resumed: boolean;
	/** M11c: a command run is being checked, confirmed or is running: its turn's end isn't a planner's reply, and no second run starts. */
	commanding?: "running" | "ended";
	/** M11c: the running command's row, so a close can end it in the log. */
	commandRow?: Extract<ChatEvent, { type: "command" }>;
	/** L3: the replies being written, each to the first row that appeared since it began. In memory: only its text is logged. */
	writing: Map<string, string | undefined>;
	/** L19: the questions the agent still waits on, so a close can end them in the log. */
	asked: Set<string>;
	/** The emails with no end yet: waiting for the user's click, or sent and not answered for. A close ends them in the log. */
	emails: Map<string, "waiting" | "sending">;
	/** The servers it was launched with (#serversOn's key): names, definitions and encrypted keys, never a key's text. */
	servers?: string;
	/** Those of them that didn't start, asked for again at the next message. */
	failed: Set<string>;
	/** Codex's own list of servers at the launch. */
	codexList?: string;
	/** Its agent is being ended and started again before a message (#freshen): no exit, and no status for the window. */
	restarting: boolean;
	/** Why the restarted agent stopped, as it said. */
	stopped?: string;
	/** Its agent ended for a restart and no other runs yet: the next message starts one. The window still shows it idle. */
	gone: boolean;
	/** What a wake couldn't tell it, and said so: not tried again for the same order or work until the user's next message. */
	unwakeable: Set<string>;
	/** ADR-0047: the work this very turn tells the user about, until the turn itself ends: a user message can wait behind it. */
	summary: readonly WorkKey[] | undefined;
}

type Release = () => void;
interface Checkout {
	holder?: Session;
	/** Lokkit's own hold. It can stand beside the claim of the one conversation it acts for (holdFor), and outlives it. */
	action?: { kind: ActionKind };
	/** That claim ended meanwhile: this conversation's. Told once the action has ended (SessionEvents.released). */
	left?: string;
	waiting: Set<Session>;
	told?: Session;
	/** M10a: a merge (by Build id), docs setup ("docs"), what the Git pane asked for ("switch", "commit" or "pull") or, since M10c, an offer's commit (by offer id) waiting for the checkout, with the window that asked. */
	actions: Map<string, { owner: number; resolve: (release: Release | undefined) => void }>;
}

// M10c: an offer's wait is keyed by its id; a merge's by its Build id; every other one by its kind.
const waitKey = (what: CheckoutWait): string => "build" in what ? what.build : "offer" in what ? what.offer : Object.keys(what)[0]!;
type ActionKind = "merge" | "docs" | "commit" | "switch" | "pull";
const kindOf = (key: string): ActionKind => key === "docs" || key === "switch" || key === "commit" || key === "pull" ? key : OFFER_ID.test(key) ? "commit" : "merge";
const BUSY: Readonly<Record<ActionKind, string>> = { merge: CHECKOUT_MERGE, docs: CHECKOUT_DOCS, commit: CHECKOUT_COMMIT, switch: CHECKOUT_SWITCH, pull: CHECKOUT_PULL };

/** Why nobody else gets the checkout now: what Lokkit does there, else who edits. */
const busyWith = ({ action, holder }: Checkout): string => action ? BUSY[action.kind] : `Busy: ${checkoutName(holder!)} is editing.`;

function checkoutName(s: Session): string {
	const name = s.title?.replace(/[\p{Cc}\s]+/gu, " ").trim() || `${CLI_NAMES[s.cli]} · ${s.createdAt.slice(0, 10)}`;
	return shortTitle(name);
}

function shortTitle(name: string): string {
	const chars = Array.from(name);
	return chars.length > 60 ? chars.slice(0, 59).join("") + "…" : name;
}

export class Sessions {
	readonly #options: SessionOptions;
	readonly #sessions = new Map<string, Session>();
	// Sessions closed but not yet exited, by id: a resume of the thread waits for its old process (review).
	readonly #closing = new Map<string, Promise<void>>();
	// One token per running agent process, given to its relay; dropped when the process exits.
	readonly #tokens = new Map<string, Session>();
	readonly #trouble = new Map<string, Map<string, ServerTrouble>>();
	readonly #closedOwners = new Set<number>();
	// Bumped when a window closes or reloads, so a start begun before that never launches (review F4).
	readonly #generations = new Map<number, number>();
	// Logins under way, by CLI.
	/** Each running login: its answer, what cancels it, and its process once started. */
	readonly #logins = new Map<Cli, { result: Promise<LoginResult>; cancel: AbortController; ran?: Promise<unknown> }>();
	/** Each agent's limits: being read, or read at `at`. Memory only; a failed read isn't kept. */
	readonly #usage = new Map<Cli, { result: Promise<UsageResult>; cancel: AbortController; at?: number }>();
	/** The read of the account's connectors under way, or the last one that worked. Memory only: the addresses and ids stay here. */
	#connectors: { result: Promise<ConnectorRead>; cancel: AbortController; done?: true } | undefined;
	/** The account's connectors as last listed, addresses and all; a sign-in empties it. */
	#listed: readonly ListedConnector[] | undefined;
	#quitting = false;
	readonly #locks = new Map<string, Checkout>();
	/** The branch each project folder is on, as last told (onBranch); null for none. */
	readonly #branches = new Map<string, string | null>();

	constructor(options: SessionOptions) {
		this.#options = options;
	}

	/**
	 * M10a: starts a conversation (a Build starts through startBuild only, with a worktree and the user's
	 * approval behind it: invariant 1). The window's first message is the first user turn, sent once the agent
	 * runs, so it names and saves the thread as send does. A start that is refused, fails to launch or finds the
	 * agent signed out saves no thread and no log. Tests may leave the message out.
	 */
	async start(owner: number, project: string, { cli, model, effort, message, parts, attachments }: Omit<StartRequest, "message"> & { message?: string; parts?: StartParts["parts"] }): Promise<SessionResult> {
		const generation = this.#generation(owner);
		const mode = "home";
		if (model !== undefined) {
			const refusal = this.#savedModel(cli, model, effort);
			if (refusal) return { ok: false, error: refusal };
		}
		const session = newSession({ id: randomUUID(), owner, cli, mode, project, createdAt: new Date().toISOString() });
		session.claudeSessionId = cli === "claude" ? randomUUID() : undefined;
		session.model = model;
		session.effort = model === undefined ? undefined : effort;
		// Held from now on, so the agent's first events reach the window.
		this.#sessions.set(session.id, session);
		const drop = () => {
			if (this.#sessions.get(session.id) === session && !session.driver) this.#sessions.delete(session.id);
		};
		try {
			await this.#prepare(session);
			// M11b T4: a first message's project skills are confirmed before the agent starts, so a no starts nothing.
			if (parts) {
				const asked = await this.#confirmSkills(owner, session, parts);
				if (!asked.ok) {
					drop();
					return { ok: false, error: asked.error };
				}
			}
			await this.#launch(session, mode, "start", generation);
		} catch (error) {
			drop();
			return failure(error);
		}
		if (parts) {
			// Checked again after the launch: a file changed meanwhile sends nothing, and nothing is saved.
			const sent = await this.sendParts(owner, session.id, parts, attachments, false);
			if (sent.ok) return { ok: true, session: info(session) };
			await this.close(owner, session.id);
			return { ok: false, error: sent.error };
		}
		// M11a: a first message with attachments waits for them to be read; one without is sent as before.
		if (message !== undefined && (await this.send(owner, session.id, message, attachments)) !== true) {
			// The window closed or the agent ended during the launch: nothing was sent, so nothing is saved.
			await this.close(owner, session.id);
			return { ok: false, error: "The conversation ended before its first message was sent. Send it again." };
		}
		return { ok: true, session: info(session) };
	}

	/**
	 * Continues a saved thread in its saved mode, keeping its id. `project` must be the owner window's
	 * checked project, and `thread` one saved for it. A thread that's already running is refused.
	 */
	async resume(owner: number, project: string, thread: ThreadInfo, message?: string): Promise<SessionResult> {
		const { id, cli, mode } = thread;
		if (typeof id !== "string" || !UUID.test(id) || (cli !== "claude" && cli !== "codex")) return { ok: false, error: "Lokkit can't resume that thread." };
		// A Build's thread opens through resumeBuild only, in its worktree.
		if (mode === "discuss" || mode === "code") return { ok: false, error: "This thread is from before conversations and can't be resumed." };
		if (!START_MODES.includes(mode as StartMode)) return { ok: false, error: ONLY_CONVERSATIONS };
		await this.#dropEnded(id);
		// Just closed: two processes never share a conversation, so its old process exits first.
		await this.#closing.get(id);
		// No await from here until the session is held, so two resumes can't both pass this check.
		if (this.#sessions.has(id)) return { ok: false, error: "That thread is already open." };
		const saved = cli === "claude" ? thread.claudeSessionId : thread.codexThreadId;
		const known = typeof saved === "string" && UUID.test(saved);
		// M8b: a thread with a log and no agent session id (switched, then closed before a message) starts
		// a fresh session from its log, as the switch did.
		let handoff: string | undefined;
		if (!known) {
			try {
				handoff = this.#handoff(project, id, "another session");
			} catch {
				handoff = undefined;
			}
			if (handoff === undefined) {
				return { ok: false, error: cli === "claude" ? "Lokkit didn't save this thread's Claude Code conversation, so it can't resume." : "Lokkit didn't learn this thread's Codex id, so it can't resume." };
			}
		}
		const generation = this.#generation(owner);
		const session = newSession({ id, owner, cli, mode, project, createdAt: thread.createdAt });
		session.startedBy = thread.startedBy;
		session.title = thread.title;
		session.activeAt = thread.lastActiveAt;
		session.branch = thread.branch;
		session.claudeSessionId = cli === "claude" ? (known ? saved : randomUUID()) : undefined;
		session.codexThreadId = cli === "codex" && known ? saved : undefined;
		session.model = thread.model;
		session.effort = thread.effort;
		session.handoff = handoff;
		session.resumed = message === undefined;
		// A saved thread has a conversation, so it's saved again at exit.
		session.messaged = true;
		if (known) this.#holdForImport(session);
		// Held from now on, so a second resume of this thread is refused while this one starts.
		this.#sessions.set(id, session);
		try {
			if (mode === "plan") session.feature = await this.#options.feature?.(project, id);
			await this.#prepare(session);
			await this.#launch(session, mode, known ? "resume" : "start", generation);
			await this.#importHistory(session);
			// M10b: the user's Reply, after the imported history, as the resumed session's one first message.
			if (message !== undefined) this.#userMessage(session, message);
			else this.#free(session);
			return { ok: true, session: info(session) };
		} catch (error) {
			if (this.#sessions.get(id) === session && !session.driver) this.#sessions.delete(id);
			return failure(error);
		}
	}

	/**
	 * Starts an approved Build's session in its worktree, in a new conversation. `project` must be the
	 * owner window's checked project and `build` one of its Builds, from the store. The kick picks the
	 * first message, sent as the first chat message, so the Build starts without typing. `ordered`: Lokkit
	 * starts it on the user's order, so the window hears of it through `opened`.
	 */
	startBuild(owner: number, project: string, build: BuildTarget, kick: Kick, ordered = false): Promise<SessionResult> {
		return this.#openBuild(owner, project, { ...build, claudeSessionId: undefined, codexThreadId: undefined }, kick, undefined, ordered);
	}

	/**
	 * Opens a paused Build's session again, in the same worktree. It continues the thread's saved
	 * conversation, or starts a new one when there is none to continue. The agent reads where the
	 * Build stands from get_build either way.
	 */
	/** M10b: a `message` is the user's Reply, sent in place of the kick's fixed message; the Build's prompt has it call get_build first. */
	resumeBuild(owner: number, project: string, build: BuildTarget, kick: Kick, message?: string): Promise<SessionResult> {
		return this.#openBuild(owner, project, build, kick, message);
	}

	/** `own`: Lokkit opens it by itself. The window adds one it asked for from the answer, and must not add it twice. */
	async #openBuild(owner: number, project: string, build: BuildTarget, kick: Kick, message?: string, own = false): Promise<SessionResult> {
		const { id: buildId, thread: id, cli } = build;
		if (typeof buildId !== "string" || !BUILD_ID.test(buildId) || typeof id !== "string" || !UUID.test(id) || (cli !== "claude" && cli !== "codex")
			|| typeof build.worktree !== "string" || !Array.isArray(build.otherWorktrees) || !Object.hasOwn(FIRST_MESSAGES, kick)) {
			return { ok: false, error: "Lokkit can't open that Build." };
		}
		await this.#dropEnded(id);
		// Just closed: its old process exits first, so the worktree never has two writers (invariant 5).
		await this.#closing.get(id);
		// No await from here until the session is held, so two opens can't both pass this check.
		if (this.#sessions.has(id) || [...this.#sessions.values()].some((s) => s.build?.id === buildId && s.project === project)) {
			return { ok: false, error: "That Build's session is already open." };
		}
		const saved = cli === "claude" ? build.claudeSessionId : build.codexThreadId;
		const resume = typeof saved === "string" && UUID.test(saved);
		const generation = this.#generation(owner);
		const session = newSession({ id, owner, cli, mode: "build", project, createdAt: build.createdAt });
		session.claudeSessionId = cli === "claude" ? (resume ? saved : randomUUID()) : undefined;
		session.codexThreadId = cli === "codex" && resume ? saved : undefined;
		session.messaged = resume;
		session.build = { id: buildId, worktree: build.worktree, others: [...build.otherWorktrees] };
		// Chosen at approval and kept on the Build's record: every launch of its session uses them.
		session.model = build.model;
		session.effort = build.effort;
		if (resume) this.#holdForImport(session);
		this.#sessions.set(id, session);
		try {
			await this.#prepare(session);
			await this.#launch(session, "build", resume ? "resume" : "start", generation);
			// Before the first message, so the imported history comes first in the log.
			await this.#importHistory(session);
			if (own) {
				try {
					this.#options.events.opened?.(owner, info(session));
				} catch {
					// As for a planner: it runs either way.
				}
			}
			if (message !== undefined) this.#userMessage(session, message);
			else this.#message(session, FIRST_MESSAGES[kick]);
			return { ok: true, session: info(session) };
		} catch (error) {
			if (this.#sessions.get(id) === session && !session.driver) this.#sessions.delete(id);
			return failure(error);
		}
	}

	/**
	 * The user asked for changes at review, or Lokkit has a conflict or a correction for the Build (ADR-0048).
	 * A running session of the Build gets the kick's fixed message; a closed one opens again with it. The
	 * note and the files reach the agent through get_build.
	 */
	async requestChanges(owner: number, project: string, build: BuildTarget, kick: "changes" | "update" | "correction" = "changes"): Promise<SessionResult> {
		if (typeof build.thread === "string") await this.#dropEnded(build.thread);
		const session = typeof build.thread === "string" ? this.#sessions.get(build.thread) : undefined;
		// The window asks for the user's changes itself; a conflict or a correction comes from Lokkit.
		if (!session) return this.#openBuild(owner, project, build, kick, undefined, kick !== "changes");
		const refuse = (error: string): SessionResult => ({ ok: false, error, running: session.driver !== undefined });
		if (session.build?.id !== build.id || session.project !== project) return refuse("That session isn't this Build's.");
		if (session.owner !== owner) return refuse("That Build's session is open in another window. Close it there first.");
		if (!session.driver) return refuse("This Build's session is still starting. Try again in a moment.");
		this.#message(session, FIRST_MESSAGES[kick], undefined, FIXED);
		return { ok: true, session: info(session) };
	}

	/**
	 * Opens the planner thread a Build's plan change is for, with the fixed planChange message
	 * (ADR-0018), or the one of a piece whose question the user answered (ADR-0049). The proposal itself reaches the planner through get_plan. A thread open in this
	 * window gets the message; a closed one resumes; a thread with no conversation to continue starts
	 * a new one under the same thread id. A new or resumed Claude planner opens in Plan; Codex in its
	 * saved mode, or Plan for a new conversation.
	 */
	async openPlanner(owner: number, project: string, thread: ThreadInfo, kick: "planChange" | "answered" = "planChange"): Promise<SessionResult> {
		const { id, cli } = thread;
		if (typeof id !== "string" || !UUID.test(id) || (cli !== "claude" && cli !== "codex")) return { ok: false, error: "Lokkit can't open that planner." };
		if (thread.build !== undefined || thread.mode === "build" || thread.mode === "home") return { ok: false, error: "A Build's thread isn't a planner. Lokkit opens the thread that wrote the plan." };
		await this.#dropEnded(id);
		const live = this.#sessions.get(id);
		if (live) {
			const refuse = (error: string): SessionResult => ({ ok: false, error, running: live.driver !== undefined });
			if (live.build || live.project !== project) return refuse("That thread isn't a planner in this project.");
			if (live.owner !== owner) return refuse("The planner is open in another window. Close it there first.");
			if (!live.driver) return refuse("The planner's session is still starting. Try again in a moment.");
			if (this.#stale(live)) {
				const failed = await this.#queue(live, () => this.#freshen(live));
				if (failed !== undefined) return refuse(failed);
				if (this.#own(owner, id) !== live || !live.driver) return refuse("The planner closed before it got the message. Try again.");
			}
			this.#message(live, PLANNER_FIRST_MESSAGES[kick], undefined, FIXED);
			return { ok: true, session: info(live) };
		}
		// Just closed: its old process exits first.
		await this.#closing.get(id);
		// No await from here until the session is held, so two opens can't both pass this check.
		if (this.#sessions.has(id)) return { ok: false, error: "That thread is already open." };
		const saved = cli === "claude" ? thread.claudeSessionId : thread.codexThreadId;
		const resume = typeof saved === "string" && UUID.test(saved);
		const mode = "plan";
		const generation = this.#generation(owner);
		const session = newSession({ id, owner, cli, mode, project, createdAt: thread.createdAt });
		session.startedBy = thread.startedBy;
		session.title = thread.title;
		session.activeAt = thread.lastActiveAt;
		session.branch = thread.branch;
		session.claudeSessionId = cli === "claude" ? (resume ? saved : randomUUID()) : undefined;
		session.codexThreadId = cli === "codex" && resume ? saved : undefined;
		session.messaged = resume;
		this.#sessions.set(id, session);
		try {
			session.feature = await this.#options.feature?.(project, id);
			await this.#prepare(session);
			await this.#launch(session, mode, resume ? "resume" : "start", generation);
			// The window asked for a plan change's; this one Lokkit opens by itself, so the window hears of it first.
			if (kick === "answered") {
				try {
					this.#options.events.opened?.(owner, info(session));
				} catch {
					// As for a new planner: it runs either way.
				}
			}
			this.#message(session, PLANNER_FIRST_MESSAGES[kick]);
			// A resumed planner may open in another mode than it was saved in: saved now, as the thread list shows it.
			if (resume) this.#saveThread(session);
			return { ok: true, session: info(session) };
		} catch (error) {
			if (this.#sessions.get(id) === session && !session.driver) this.#sessions.delete(id);
			return failure(error);
		}
	}

	/**
	 * M9a: Home hands its discussion to a new Plan conversation, in the same window and project. The one
	 * path for both entries: the window's request after the user clicked Plan on Home's card (`owner`
	 * is that window), and Home's own `start_plan` tool after the user said yes (`owner` undefined: the
	 * relay named the session). The planner starts from a record of Home's conversation with the fixed
	 * handoff message, so it plans without the user typing; the window gets `opened`, and Home a notice.
	 * Home is only read, never changed. At most one handoff per user message; the tool is refused a
	 * second, and a click counts too. A refusal or failed launch starts nothing and saves nothing.
	 */
	async planHandoff(owner: number | undefined, id: string, choice: HandoffChoice): Promise<SessionResult> {
		const home = owner === undefined ? this.#sessions.get(id) : this.#own(owner, id);
		if (!home || home.mode !== "home") return { ok: false, error: "Only Home hands a discussion to Plan." };
		if (!home.driver || home.ended) return { ok: false, error: "Home isn't running." };
		if (home.userTurns === 0) return { ok: false, error: "Home has no message from you yet, so there's nothing to plan from." };
		if (owner === undefined && home.handoffTurn === home.userTurns) {
			return { ok: false, error: "A Plan conversation already started from this message. Tell the user, and wait for their next message." };
		}
		if (owner === undefined && home.severalTurn === home.userTurns) {
			return { ok: false, error: "This message ordered several pieces of work, and Lokkit starts a planner for each. Wait for the user's next message." };
		}
		// M9c: Lokkit's own message isn't the user's yes: the tool waits for the user's next message.
		if (owner === undefined && home.lokkitTurn === home.userTurns) {
			return { ok: false, error: WHAT_NOW_NO_PLAN };
		}
		// No await from here until the planner is held and the message marked, so two calls in one turn can't both pass.
		const turn = home.handoffTurn;
		const started = await this.#startPlanner(home, choice, "handoff", () => void (home.handoffTurn = home.userTurns));
		if (!("session" in started)) {
			if (started.marked && home.handoffTurn === home.userTurns) home.handoffTurn = turn;
			return started.refusal;
		}
		const { session, label } = started;
		if (home.handoffTurn === home.userTurns) home.handedTo = session.id;
		const text = `Planning started with ${CLI_NAMES[session.cli]} · ${label ?? "Default model"}. It shows as a row here.`;
		if (this.#sessions.get(home.id) === home) this.#deliver(home, { type: "notice", id: `handoff-${randomUUID()}`, level: "info", text });
		return { ok: true, session: info(session) };
	}

	/**
	 * ADR-0049: the planner of one piece of an order for several, which Lokkit starts for its open conversation on the
	 * recorded order. No tool or window reaches it. `save` keeps the planner with its piece, in one write, before the first
	 * message goes out; when it throws, because the order ended or the piece was left out meanwhile, the planner closes and
	 * got nothing. `planner`: the id of one whose start was cut off there, so it starts once more in its own place.
	 * `feature`: the large feature it's a piece of, whose folder it runs in (ADR-0050).
	 */
	async startPiece(id: string, { choice, block, planner, feature }: { choice: HandoffChoice; block: string; planner?: string; feature?: SessionFeature }, save: (thread: ThreadInfo) => void): Promise<SessionResult> {
		const home = this.#sessions.get(id);
		if (!home || home.mode !== "home" || !home.driver || home.ended) return { ok: false, error: "The conversation isn't running." };
		if (planner !== undefined) {
			await this.#dropEnded(planner);
			await this.#closing.get(planner);
			if (this.#sessions.has(planner)) return { ok: false, error: "That planner is already open." };
		}
		const started = await this.#startPlanner(home, choice, feature ? "featurePiece" : "piece", () => {}, { block, save, ...(planner !== undefined ? { planner } : {}), ...(feature ? { feature } : {}) });
		return "session" in started ? { ok: true, session: info(started.session) } : started.refusal;
	}

	/**
	 * Starts a planner from the record of `home`'s conversation, and sends its fixed first message. `held` runs with no await
	 * before it, once nothing but the launch can refuse; `marked` says that it ran.
	 */
	async #startPlanner(home: Session, choice: HandoffChoice, kick: "handoff" | "piece" | "featurePiece", held: () => void, piece?: { block: string; save: (thread: ThreadInfo) => void; planner?: string; feature?: SessionFeature }): Promise<{ session: Session; label: string | undefined } | { refusal: SessionResult; marked: boolean }> {
		const refuse = (error: string) => ({ refusal: { ok: false as const, error }, marked: false });
		const cli = choice.cli ?? home.cli;
		const { model } = choice;
		const effort = model === undefined ? undefined : choice.effort;
		if (choice.effort !== undefined && model === undefined) return refuse("An effort needs a model.");
		let label: string | undefined;
		if (model !== undefined) {
			const refusal = this.#savedModel(cli, model, effort);
			if (refusal) return refuse(refusal);
			label = this.#options.savedModels?.()[cli]?.find((m) => m.id === model)?.label;
		}
		let handoff: string | undefined;
		try {
			handoff = this.#handoff(home.project, home.id, `${CLI_NAMES[home.cli]} in Home`, piece?.block);
		} catch {
			handoff = undefined;
		}
		if (handoff === undefined) return refuse("Lokkit has no record of Home's conversation to plan from.");
		held();
		const generation = this.#generation(home.owner);
		const session = newSession({ id: piece?.planner ?? randomUUID(), owner: home.owner, cli, mode: "plan", project: home.project, createdAt: new Date().toISOString() });
		session.claudeSessionId = cli === "claude" ? randomUUID() : undefined;
		session.handoff = handoff;
		session.startedBy = home.id;
		session.feature = piece?.feature;
		session.startedFrom = "Started from a record of your conversation, which is unchanged.";
		session.model = model;
		session.effort = effort;
		this.#sessions.set(session.id, session);
		try {
			await this.#prepare(session);
			await this.#launch(session, "plan", "start", generation);
			piece?.save(threadOf(session));
		} catch (error) {
			if (session.driver) await this.close(session.owner, session.id);
			else if (this.#sessions.get(session.id) === session) this.#sessions.delete(session.id);
			return { refusal: failure(error), marked: true };
		}
		// The window learns of the planner first, so the first message's events find it in its list.
		try {
			this.#options.events.opened?.(session.owner, info(session));
		} catch {
			// Telling the window is main's job; the planner runs either way, and shows in the threads list.
		}
		this.#message(session, PLANNER_FIRST_MESSAGES[kick]);
		return { session, label };
	}

	/**
	 * Ends every planner that runs in a large feature's folder, in whichever window it is open, and waits for its processes
	 * to exit: before Lokkit removes the folder. Their agents' own conversations belong to that folder, so each planner
	 * starts from its record afterwards, in the project (ADR-0050). The caller has recorded that the feature has no folder any more.
	 */
	async endPlanners(feature: string): Promise<void> {
		const ending = [...this.#sessions.values()].filter((s) => s.feature?.id === feature);
		await Promise.all(ending.map((session) => {
			session.claudeSessionId = undefined;
			session.codexThreadId = undefined;
			return this.close(session.owner, session.id);
		}));
	}

	/**
	 * Ends a Build's session, in whichever window it is open, and waits for its processes to exit:
	 * before Lokkit merges or discards the Build. `thread` is the Build's thread id.
	 */
	async endBuild(thread: string): Promise<void> {
		const session = this.#sessions.get(thread);
		if (session?.build) await this.close(session.owner, thread);
		await this.#closing.get(thread);
	}

	/**
	 * The user-level MCP servers each CLI defines, for the per-project allowlist (row 43): Claude's
	 * top-level mcpServers, and Codex's list run from Lokkit's run folder, outside every project. Full
	 * definitions, for the main process only; the renderer gets mcpServerViews. No Codex on PATH means
	 * no Codex servers.
	 */
	async userMcpServers(): Promise<{ claude: Record<string, ClaudeServer>; codex: CodexServer[] }> {
		const { env, mcp } = this.#options;
		const claude = await readClaudeServers(env);
		let bin: string | undefined;
		try {
			bin = await pickBin("codex", env.PATH ?? "", env.LOKKIT_CODEX_BIN || undefined, this.#options.pathNote?.());
		} catch {
			// No Codex installed: none of its servers to list.
		}
		const codex = bin === undefined ? [] : (await listCodexServers(bin, dirname(mcp.socket), env)).entries;
		return { claude, codex };
	}

	async switchSession(owner: number, id: string, target: SwitchTarget): Promise<SessionResult> {
		const session = this.#own(owner, id);
		if (!session) return { ok: false, error: "That session isn't open in this window." };
		const refuse = (error: string): SessionResult => ({ ok: false, error, running: session.driver !== undefined });
		const cli = target.cli;
		const mode: Mode = session.mode;
		const idle = (): string | undefined => {
			if (session.build) return "A Build keeps the agent and mode it was approved with.";
			if (!session.driver) return "This session isn't running.";
			if (session.restarting) return RESTARTING;
			if (session.status === "working") return "Wait for the agent to finish its turn, or stop it, then switch.";
			if ([...session.emails.values()].includes("waiting")) return "Answer the email first: Send or Don't send. Then switch.";
			if (session.status === "waiting") return "Answer the agent's question first, then switch.";
			return undefined;
		};
		const busy = idle();
		if (busy) return refuse(busy);
		if (session.cli === cli) return refuse(`This conversation is already with ${CLI_NAMES[cli]}.`);
		// M8c: a model for the new agent, from its saved list, checked before the old agent ends.
		if (target.model !== undefined) {
			const refusal = this.#savedModel(cli, target.model, target.effort);
			if (refusal) return refuse(refusal);
		}
		const generation = this.#generation(owner);
		const next = newSession({ id, owner, cli, mode, project: session.project, createdAt: session.createdAt });
		next.claudeSessionId = cli === "claude" ? randomUUID() : undefined;
		next.messaged = session.messaged;
		next.startedBy = session.startedBy;
		next.feature = session.feature;
		next.title = session.title;
		next.activeAt = session.activeAt;
		next.userTurns = session.userTurns;
		next.handoffTurn = session.handoffTurn;
		next.lokkitTurn = session.lokkitTurn;
		next.orderTurn = session.orderTurn;
		next.named = session.named;
		next.messageText = session.messageText;
		next.connectionTurn = session.connectionTurn;
		next.gitTurns = session.gitTurns;
		next.said = session.said;
		next.handedTo = session.handedTo;
		next.branch = session.branch;
		if (target.model !== undefined) {
			next.model = target.model;
			next.effort = target.effort;
		}
		try {
			// The new agent is found and signed in, and its prompt reads, before the old one ends.
			await this.#prepare(next);
			launchPrompt(this.#options.prompts, cli, mode, this.#options.pluginDir, this.#options.skills);
		} catch (error) {
			const failed = failure(error);
			return failed.ok ? failed : { ...failed, running: session.driver !== undefined };
		}
		await this.#clicked(session);
		// No await from here until the new session holds the id: the old one is still idle and still this window's.
		if (this.#sessions.get(id) !== session) return { ok: false, error: "That session closed." };
		const changed = idle();
		if (changed) return refuse(changed);
		this.#dropConnections(session);
		this.#dropSplit(session);
		this.#dropSwitch(session);
		this.#sessions.set(id, next);
		this.#advance(session.project, session);
		// Not current any more, so its last events and its exit are neither sent nor logged.
		await this.#terminate(session);
		const from = CLI_NAMES[session.cli];
		try {
			if (session.messaged) next.handoff = this.#handoff(session.project, id, from);
			await this.#launch(next, mode, "start", generation);
		} catch (error) {
			if (this.#sessions.get(id) === next && !next.driver) this.#sessions.delete(id);
			const was = `${CLI_NAMES[session.cli]} in ${MODE_NAMES[session.mode]}`;
			return { ok: false, error: `The ${was} session has ended, but the new one didn't start: ${message(error)} Resume the thread to continue as before.`, running: false };
		}
		if (next.messaged) this.#saveThread(next);
		this.#deliver(next, { type: "notice", id: `switch-${randomUUID()}`, level: "info", text: switched(cli) });
		return { ok: true, session: info(next) };
	}

	#lock(project: string): Checkout {
		let lock = this.#locks.get(project);
		if (!lock) {
			lock = { waiting: new Set(), actions: new Map() };
			this.#locks.set(project, lock);
		}
		return lock;
	}

	#inTurn(s: Session): boolean {
		return this.#current(s) && !!s.driver && s.driver.exitCode === null && !s.ended && (s.status === "working" || (s.status === "waiting" && !s.turnEnded));
	}

	#changed(project: string): void {
		// A claim answers from memory; a state push reads the store.
		queueMicrotask(() => this.#options.events.checkout?.(project));
	}

	#advance(project: string, finished?: Session): void {
		const lock = this.#locks.get(project);
		if (!lock) return;
		const gone = (s: Session) => !this.#current(s) || !s.driver || s.driver.exitCode !== null || s.ended || s.status === "ended";
		let changed = false;
		if (lock.holder && !this.#inTurn(lock.holder)) {
			const { id } = lock.holder;
			lock.holder = undefined;
			changed = true;
			// What it changed is worked out from the folder, never while Lokkit moves it (ADR-0055).
			if (lock.action) lock.left = id;
			else this.#released(project, id);
		}
		for (const s of lock.waiting) if (gone(s)) {
			lock.waiting.delete(s);
			changed = true;
		}
		if (lock.told && (gone(lock.told) || lock.told === finished)) lock.told = undefined;
		if (!lock.holder && !lock.action) {
			const first = lock.actions.entries().next().value;
			if (first) {
				const [key, wait] = first;
				lock.actions.delete(key);
				wait.resolve(this.#take(project, lock, key));
				return;
			}
			if (!lock.told) for (const s of lock.waiting) {
				if (s.status !== "idle") continue;
				lock.waiting.delete(s);
				lock.told = s;
				changed = true;
				try {
					this.#lokkitMessage(s, CHECKOUT_FREE, "The checkout is free.");
				} catch {
					lock.told = undefined;
					continue;
				}
				break;
			}
			if (!lock.told && !lock.waiting.size) this.#locks.delete(project);
		}
		if (changed) this.#changed(project);
	}

	#released(project: string, id: string): void {
		// M10c: after this call, so the next claim or Lokkit's own action can't wait on offers.ts.
		queueMicrotask(() => this.#options.events.released?.(project, id));
	}

	#take(project: string, lock: Checkout, key: string): () => void {
		const action = { kind: kindOf(key) };
		lock.action = action;
		this.#changed(project);
		return () => {
			if (lock.action !== action) return;
			// First: a claim that ended during this and isn't noticed yet ends as one, below.
			this.#advance(project);
			lock.action = undefined;
			const { left } = lock;
			lock.left = undefined;
			if (left !== undefined) this.#released(project, left);
			this.#advance(project);
			this.#changed(project);
		};
	}

	/**
	 * M10a: a confirmed merge, docs setup, a commit, a switch or a pull waits here for the checkout. It resolves with Lokkit's hold,
	 * already taken (so no conversation can claim between the release and the action), or undefined when
	 * canceled: by the window, by its window closing, or because the same wait is already queued.
	 */
	waitForCheckout(project: string, what: CheckoutWait, owner: number): Promise<Release | undefined> {
		const key = waitKey(what);
		const lock = this.#lock(project);
		if (lock.actions.has(key)) return Promise.resolve(undefined);
		return new Promise(resolve => {
			lock.actions.set(key, { owner, resolve });
			this.#advance(project);
			if (lock.actions.has(key)) this.#changed(project);
		});
	}

	/**
	 * ADR-0055: Lokkit's hold for what this conversation asked it to do: at once when nobody has the checkout, or when the
	 * conversation has it itself, whose claim then stays under the hold. Otherwise why not, as `claim` says it. It joins
	 * no line and nothing waits, and whatever waits already keeps its place.
	 */
	holdFor(id: string, kind: "commit" | "switch" | "pull"): Release | string {
		const s = this.#sessions.get(id);
		if (!s || s.mode !== "home") return "Only a conversation can ask for this.";
		this.#advance(s.project);
		const lock = this.#lock(s.project);
		return lock.action || (lock.holder && lock.holder !== s) ? busyWith(lock) : this.#take(s.project, lock, kind);
	}

	cancelWait(project: string, what: CheckoutWait): boolean {
		const key = waitKey(what);
		const lock = this.#locks.get(project);
		const wait = lock?.actions.get(key);
		if (!lock || !wait) return false;
		lock.actions.delete(key);
		wait.resolve(undefined);
		this.#changed(project);
		return true;
	}

	checkout(project: string): CheckoutView {
		this.#advance(project);
		const lock = this.#locks.get(project);
		const waiting = [...(lock?.actions.keys() ?? [])];
		// Offers only: a commit from the Git pane has no id, and the pane shows its wait.
		const commits = waiting.filter(key => OFFER_ID.test(key));
		const s = lock?.holder;
		return {
			// Lokkit's action first: under a conversation's own claim (holdFor), that is what goes on in the folder.
			...(lock?.action ? { holder: { lokkit: lock.action.kind } } : s ? { holder: { thread: s.id, name: checkoutName(s) } } : {}),
			waiting: Array.from(lock?.waiting ?? [], w => w.id),
			merges: waiting.filter(key => kindOf(key) === "merge"),
			...(lock?.actions.has("docs") ? { docs: true as const } : {}),
			...(commits.length ? { commits } : {}),
		};
	}

	renamed(project: string, id: string, title: string): void {
		const s = this.#sessions.get(id);
		if (s?.project !== project || s.mode !== "home") return;
		s.title = title;
		if (this.#locks.get(project)?.holder === s) this.#changed(project);
	}

	/**
	 * M10a: grants the checkout to a conversation in its turn, or refuses it as busy. M10c: `fresh` names
	 * the project when this call took a free checkout, so offers.ts records it before the tool answers.
	 */
	claim(id: string): { ok: true; text: string; fresh?: { project: string } } | { ok: false; error: string } {
		const s = this.#sessions.get(id);
		if (!s || s.mode !== "home" || !this.#inTurn(s)) return { ok: false, error: "Only a running conversation can claim the checkout during its turn." };
		// Before any lock or place in the queue: a merge never waits for this turn.
		if (s.summary) return { ok: false, error: WORK_TURN };
		const project = s.project;
		this.#advance(project);
		const lock = this.#lock(project);
		const holder = lock.holder;
		if (!lock.action && (!holder || holder === s)) {
			lock.holder = s;
			lock.waiting.delete(s);
			if (lock.told === s) lock.told = undefined;
			if (holder) return { ok: true, text: CHECKOUT_GRANTED };
			this.#changed(project);
			return { ok: true, text: CHECKOUT_GRANTED, fresh: { project } };
		}
		const busy = busyWith(lock);
		if (holder === s) return { ok: false, error: `${busy} The checkout is still yours: go on once that call has answered.` };
		if (!lock.waiting.has(s)) {
			lock.waiting.add(s);
			const waiting = `${checkoutName(s)} is waiting for the checkout.`;
			queueMicrotask(() => {
				this.#deliver(s, { type: "notice", id: randomUUID(), level: "info", text: busy + " This conversation makes the change when the checkout is free." });
				if (holder) this.#deliver(holder, { type: "notice", id: randomUUID(), level: "info", text: waiting });
			});
			this.#changed(project);
		}
		return { ok: false, error: busy + CHECKOUT_REFUSED };
	}

	/** M10c: whether this conversation holds the checkout claim now, in its turn. */
	holds(id: string): boolean {
		const s = this.#sessions.get(id);
		if (!s || !this.#inTurn(s)) return false;
		return this.#locks.get(s.project)?.holder === s;
	}

	/** M10c: Lokkit's info notice in a current conversation, logged and shown; nothing for an ended one. */
	notice(id: string, text: string): void {
		const s = this.#sessions.get(id);
		if (!s || !this.#current(s)) return;
		this.#deliver(s, { type: "notice", id: `offer-${randomUUID()}`, level: "info", text });
	}

	/** Why a model and effort aren't in the agent's saved list (store.models), or undefined when they are. */
	#savedModel(cli: Cli, model: string, effort: string | undefined): string | undefined {
		let list: readonly ModelOption[] | undefined;
		try {
			list = this.#options.savedModels?.()[cli];
		} catch {
			list = undefined;
		}
		if (!list) return `Lokkit has no model list for ${CLI_NAMES[cli]} yet. Start a ${CLI_NAMES[cli]} session once to list its models.`;
		const found = list.find((m) => m.id === model);
		if (!found) return `That model isn't in ${CLI_NAMES[cli]}'s list.`;
		if (effort !== undefined && !found.efforts.includes(effort)) return `${found.label} doesn't offer that effort.`;
		return undefined;
	}

	/** The record a fresh session of this conversation starts from, or undefined when its log has no rows. */
	#handoff(project: string, id: string, from: string, block?: string): string | undefined {
		const events = this.#options.log.readConversation(project, id);
		return events.length ? buildHandoff(events, { from, ...(block !== undefined ? { block } : {}) }).text : undefined;
	}

	/**
	 * Changes a running session's model and effort from its next turn, to a model
	 * and effort in the list its agent last reported. Saved with the thread, so a resume keeps them.
	 */
	async setModel(owner: number, id: string, model: string, effort: string | undefined): Promise<SessionResult> {
		const session = this.#own(owner, id);
		if (!session) return { ok: false, error: "That session isn't open in this window." };
		const refuse = (error: string): SessionResult => ({ ok: false, error, running: session.driver !== undefined });
		if (session.build) return refuse("A Build's model and effort are chosen when it's approved.");
		const driver = session.driver;
		if (!driver) return refuse("This session isn't running.");
		if (session.restarting) return refuse(RESTARTING);
		if (!session.models) return refuse("This session hasn't listed its models yet.");
		const found = session.models.find((m) => m.id === model);
		if (!found) return refuse("That model isn't in this session's list.");
		if (effort !== undefined && !found.efforts.includes(effort)) return refuse(`${found.label} doesn't offer that effort.`);
		try {
			// With no agent, the one the next message starts is launched with it.
			if (!session.gone) await driver.setModel(model, effort);
		} catch (error) {
			return refuse(`The agent didn't take the change: ${error instanceof Error ? error.message : String(error)}`);
		}
		session.model = model;
		session.effort = effort;
		if (session.messaged) this.#saveThread(session);
		return { ok: true, session: info(session) };
	}

	/**
	 * The user's message to a session open in this window. False when it isn't running.
	 * M11a (ADR-0033): `attachments` are paths the window named. They are read here, at send, before
	 * the message goes: the answer is then a promise. A message sent meanwhile waits behind it, so
	 * the user's messages reach the agent in the order they were sent. One that must wait for a restart
	 * (#freshen) is a promise too, and answers why it couldn't go: nothing was sent, and the window keeps it.
	 */
	send(owner: number, id: string, text: string, attachments?: readonly string[]): boolean | Promise<boolean | SendResult> {
		const session = this.#own(owner, id);
		if (!session?.driver) return false;
		if (!attachments && !session.sending && !this.#stale(session)) {
			this.#retryServers(session);
			this.#userMessage(session, text);
			return true;
		}
		return this.#queue(session, async () => {
			const failed = await this.#freshen(session);
			if (failed !== undefined) return { ok: false as const, error: failed };
			const checked = attachments ? await checkAttachments(attachments, session.cli) : undefined;
			// Closed, ended or switched to the other agent while the files were read: nothing is sent, and the window keeps the draft.
			if (this.#own(owner, id) !== session || !session.driver) return false;
			this.#userMessage(session, text, checked);
			return true;
		});
	}

	/**
	 * M11b T4: a message with skills or Lokkit objects, as one prompt. In the same queue as send, so
	 * checks and waits never reorder the user's messages. Each skill is found again from its id for
	 * this session's agent and folder. Project skills need the owner's yes, once per session and again
	 * when a file changes; after that wait everything is found again and must match what was shown.
	 * Any refusal, cancel or mismatch sends nothing. `ask` false (a start's first message, already
	 * asked) refuses instead of asking.
	 */
	sendParts(owner: number, id: string, parts: readonly MessagePart[], attachments?: readonly string[], ask = true): Promise<SendResult> {
		const session = this.#own(owner, id);
		if (!session?.driver) return Promise.resolve({ ok: false, error: SEND_GONE });
		const live = () => this.#own(owner, id) === session && session.driver !== undefined;
		return this.#queue(session, async (): Promise<SendResult> => {
			const failed = await this.#freshen(session);
			if (failed !== undefined) return { ok: false, error: failed };
			const checked = attachments ? await checkAttachments(attachments, session.cli) : undefined;
			if (!live()) return { ok: false, error: SEND_GONE };
			let resolved = await resolveSkills(parts, this.#skillWhere(session));
			if (!live()) return { ok: false, error: SEND_GONE };
			if (resolved.unavailable.length) return { ok: false, error: skillsUnavailable(session.cli), unavailable: resolved.unavailable };
			if (needsConsent(resolved, session.skillGrants).length) {
				if (!ask) return { ok: false, error: SKILL_CHANGED };
				const asked = await this.#confirmSkills(owner, session, parts, resolved);
				if (!asked.ok) return asked;
				if (!live()) return { ok: false, error: SEND_GONE };
				resolved = asked.resolved;
			}
			// No wait from here to the driver: what was checked is what goes.
			const named = parts.flatMap((part) => part.type === "object" ? [{ kind: part.kind, id: part.id }] : []);
			this.#userMessage(session, readableText(parts, resolved.found), checked, promptText(parts, resolved.found, session.cli), named);
			return { ok: true };
		});
	}

	/**
	 * Asks the owner's window about the project skills this session hasn't said yes to, then finds
	 * every skill again: it must be what was shown. On yes, the grants are recorded for this session.
	 */
	async #confirmSkills(owner: number, session: Session, parts: readonly MessagePart[], first?: ResolvedSkills): Promise<({ ok: true; resolved: ResolvedSkills }) | ({ ok: false } & Exclude<SendResult, { ok: true }>)> {
		const where = this.#skillWhere(session);
		const before = first ?? await resolveSkills(parts, where);
		if (before.unavailable.length) return { ok: false, error: skillsUnavailable(session.cli), unavailable: before.unavailable };
		const asked: FoundSkill[] = needsConsent(before, session.skillGrants);
		if (asked.length === 0) return { ok: true, resolved: before };
		const yes = this.#options.confirm ? await this.#options.confirm(owner, skillsConfirmation(session.cli, asked)) : false;
		if (!yes) return { ok: false, error: SKILLS_CANCELED, canceled: true };
		const after = await resolveSkills(parts, where);
		if (!sameSkills(before, after)) return { ok: false, error: SKILL_CHANGED };
		for (const skill of asked) session.skillGrants.set(skill.file, after.digests.get(skill.file)!);
		return { ok: true, resolved: after };
	}

	#skillWhere(session: Session): SkillWhere {
		const { env, dataDir, pluginDir, skills } = this.#options;
		return { cli: session.cli, folder: this.#options.skillsFolder ?? (session.feature ? session.project : folder(session)), env, dataDir, pluginDir, bundled: skills instanceof Error ? [] : skills };
	}

	/** The session's send queue: each runs after the one before it, settled or not. Cleared before anyone awaiting it resumes. */
	#queue<T>(session: Session, go: () => Promise<T>): Promise<T> {
		const sent: Promise<T> = (session.sending ?? Promise.resolve()).then(go, go).finally(() => {
			if (session.sending !== sent) return;
			session.sending = undefined;
			this.#free(session);
		});
		session.sending = sent;
		return sent;
	}

	/** M11a: where a session open in this window runs, for the @ list: its Build or its feature if it has one, in its project. M11b: and its agent, for the / list. */
	folder(owner: number, id: string): { project: string; cli: Cli; build?: string; feature?: string } | undefined {
		const session = this.#own(owner, id);
		return session && { project: session.project, cli: session.cli, ...(session.build ? { build: session.build.id } : {}), ...(session.feature ? { feature: session.feature.id } : {}) };
	}

	/** The user's own message to a running session: names a new conversation, counts the turn and clears a Build's "needs you". */
	#userMessage(session: Session, text: string, checked?: Checked, prompt?: string, named: Session["named"] = []): void {
		if (session.mode === "home" && !session.messaged) {
			// M11a: a first message with no text is named from the first thing attached.
			const named = text.trim() === "" && checked?.attachments.length ? fileName(checked.attachments[0]!.path) : text;
			const line = named.trimStart().split(/[\r\n\u2028\u2029]/, 1)[0]!.replace(/[\p{Cc}\s]+/gu, " ").trim();
			session.title = shortTitle(line);
		}
		// One being saved right now keeps its yes.
		if (!session.proposed?.applying) this.#dropConnections(session);
		if (!session.split?.applying) this.#dropSplit(session);
		this.#dropSwitch(session);
		session.userTurns += 1;
		session.unwakeable.clear();
		// Orders: what this message holds, for this message only.
		session.named = named;
		session.messageText = text;
		session.said = saidLine(text);
		session.handedTo = undefined;
		session.activeAt = new Date().toISOString();
		if (session.build) {
			try {
				this.#options.events.buildInput?.(session.owner, session.project, session.build.id);
			} catch {
				// Clearing the marker is main's job; a failure there never drops the user's message.
			}
		}
		// The first message, or one that carries a handoff, saves the thread itself.
		const saves = !session.messaged || session.handoff !== undefined;
		this.#message(session, text, undefined, checked, prompt);
		if (!saves) this.#saveThread(session);
	}

	/** Stops the session's current turn. False when it isn't running. */
	stop(owner: number, id: string): boolean {
		const session = this.#own(owner, id);
		const driver = session?.driver;
		if (!session || !driver) return false;
		if (session.status === "working" || session.status === "waiting") session.stopping = true;
		this.#options.events.halted?.(id, "turn");
		void driver.stop().catch(() => {});
		return true;
	}

	/**
	 * M9c: Lokkit asks its window's Home what's next, after the user came back (ADR-0030). Only a running,
	 * idle Home whose checkout isn't held; the caller has checked that no Build is ready to review. One
	 * fixed message (HOME_WHAT_NOW): no worker text (invariant 10). It shows and logs as Lokkit's notice,
	 * never as a user row; it counts no user message, and start_plan waits for the user's next (invariant 1).
	 */
	whatNow(owner: number, id: string): WhatNowResult | Promise<WhatNowResult> {
		const session = this.#own(owner, id);
		// M10a: any of the window's own conversations: the one the user landed on.
		if (!session || session.mode !== "home") return { ok: false, error: "Skipped: that isn't one of this window's conversations." };
		if (!session.driver || session.ended) return { ok: false, error: "Skipped: the conversation isn't running." };
		if (session.status !== "idle") return { ok: false, error: "Skipped: the conversation isn't idle." };
		if (this.#locks.get(session.project)?.action) return { ok: false, error: "Skipped: Lokkit holds the checkout." };
		// Checked again after a restart: the user may have written meanwhile.
		if (this.#stale(session)) return this.#queue(session, () => this.#freshen(session)).then((failed) => failed === undefined ? this.whatNow(owner, id) : { ok: false, error: failed });
		this.#retryServers(session);
		this.#lokkitMessage(session, HOME_WHAT_NOW, WHAT_NOW_NOTICE);
		return { ok: true, asked: true };
	}

	// ── Orders (ADR-0042) ──

	/**
	 * The user message an order would come from, or why there is none: a live conversation in its turn, after a
	 * message the user sent in the window that hasn't given an order, in a turn Lokkit didn't start. Synchronous,
	 * so a caller checks and then marks (markOrder) with no await between, as planHandoff does.
	 */
	orderMessage(id: string): OrderMessage | string {
		const s = this.#sessions.get(id);
		if (!s || s.mode !== "home") return "Only a conversation takes an order.";
		if (!s.driver || s.ended || !this.#inTurn(s)) return "Lokkit takes an order only in the turn of the user's message.";
		if (s.userTurns === 0) return "This conversation has no message from the user yet, so there's no order.";
		if (s.lokkitTurn === s.userTurns) return "Lokkit started this turn, so it gives no order. Wait for the user's next message.";
		if (s.orderTurn === s.userTurns) return "This message already gave an order. One message gives one order: wait for the user's next message.";
		return { owner: s.owner, project: s.project, userTurns: s.userTurns, named: [...s.named], text: s.messageText, said: s.said, ...(s.handedTo ? { handedTo: s.handedTo } : {}) };
	}

	/** This message has given its order. One for `several` pieces (ADR-0049) has used up its start_plan too. */
	markOrder(id: string, several = false): void {
		const s = this.#sessions.get(id);
		if (!s) return;
		s.orderTurn = s.userTurns;
		if (several) s.severalTurn = s.userTurns;
	}

	// ── Git, when the user's message asks for it (ADR-0055) ──

	/**
	 * The user message this git action comes from, marked as having given it, or why there is none: a live conversation in
	 * its turn, after a message the user sent in the window, in a turn Lokkit didn't start, and once for each action
	 * (rule 1). The check and the mark are one synchronous step, so two calls at once can't both pass.
	 */
	takeGit(id: string, action: GitAsk): GitMessage | string {
		const s = this.#sessions.get(id);
		if (!s || s.mode !== "home") return "Only a conversation can ask Lokkit to use git.";
		if (!s.driver || s.ended || !this.#inTurn(s)) return "Lokkit uses git only in the turn of the user's message.";
		if (s.userTurns === 0) return "This conversation has no message from the user yet, so nobody asked for this.";
		if (s.lokkitTurn === s.userTurns) return "Lokkit started this turn, so it gives nothing to do with git. Wait for the user's next message.";
		if (s.gitTurns.get(action) === s.userTurns) return `This message already gave ${GIT_ASKS[action]}. Each works once for one message: wait for the user's next message.`;
		const { owner, project, userTurns, said, gitTurns } = s;
		gitTurns.set(action, userTurns);
		return { owner, project, userTurns, said, giveBack: () => void (gitTurns.get(action) === userTurns && gitTurns.delete(action)) };
	}

	/** Logs, then shows, the card of a clashing pull that this conversation merged. The project's state says what is on it and how it ends. Undefined when the conversation isn't open any more. */
	postFix(id: string, fix: string): string | undefined {
		const s = this.#sessions.get(id);
		if (!s || s.mode !== "home") return undefined;
		const card = `fix-${randomUUID()}`;
		this.#deliver(s, { type: "pullFix", id: card, fix });
		if (![...s.emails.values()].includes("waiting")) this.#approval(s);
		return card;
	}

	/** Logs, then shows, the switch gitActions.ts holds: only the user's click makes it (rule 1). False when it can't be shown as it is, or the user has written since. */
	postSwitch(id: string, held: HeldSwitch, { userTurns, said }: Pick<GitMessage, "userTurns" | "said">): boolean {
		const s = this.#sessions.get(id);
		if (!s || s.userTurns !== userTurns || s.switchCard?.applying) return false;
		const event = switchEvent(`switch-${randomUUID()}`, held);
		if (!event) return false;
		this.#dropSwitch(s);
		this.#deliver(s, event);
		s.switchCard = { ...held, id: event.id, turn: userTurns, said };
		if (![...s.emails.values()].includes("waiting")) this.#approval(s);
		return true;
	}

	/** The user's one click on an open card of this window's: the switch Lokkit holds, for the caller to carry out, or undefined when that card takes no answer any more. A second click gets nothing. */
	takeSwitch(owner: number, card: string): (HeldSwitch & { session: string; project: string; said: string }) | undefined {
		const s = [...this.#sessions.values()].find((session) => session.owner === owner && session.switchCard?.id === card);
		if (!s?.switchCard || s.switchCard.applying) return undefined;
		s.switchCard.applying = Promise.withResolvers<void>();
		const { request, work, along, said } = s.switchCard;
		return { request, work, along, said, session: s.id, project: s.project };
	}

	/** Nothing was switched: the card takes a click again, with `now` in place of the open work it showed. A message the user sent meanwhile ends it, as it would have. */
	releaseSwitch(id: string, card: string, now?: Pick<HeldSwitch, "work" | "along">): void {
		const s = this.#sessions.get(id);
		if (s?.switchCard?.id !== card) return;
		const { applying } = s.switchCard;
		delete s.switchCard.applying;
		const event = now && switchEvent(card, Object.assign(s.switchCard, now));
		// What can't be shown can't be said yes to.
		if (s.userTurns !== s.switchCard.turn || s.ended || (now && !event)) this.#dropSwitch(s);
		else if (event) this.#deliver(s, event);
		applying?.resolve();
	}

	/** The click was carried out: the card says how. */
	endSwitch(id: string, card: string, state: "switched" | "notSwitched"): void {
		const s = this.#sessions.get(id);
		if (s?.switchCard?.id !== card) return;
		const { applying } = s.switchCard;
		s.switchCard = undefined;
		this.#deliver(s, { type: "switchEnded", id: card, state });
		applying?.resolve();
	}

	/** The user's click on the session's card is finished before the session ends, unless it only waits for the checkout: that wait ends. */
	async #clicked(session: Session): Promise<void> {
		const applying = session.switchCard?.applying;
		if (!applying) return;
		this.#options.events.halted?.(session.id, "card");
		await applying.promise;
	}

	/** An open card ends as "Not switched": the user wrote instead, or the conversation closed, ended or changed agents. One whose click is being carried out is finished first. */
	#dropSwitch(session: Session): void {
		const { switchCard } = session;
		if (!switchCard || switchCard.applying) return;
		session.switchCard = undefined;
		this.#deliver(session, { type: "switchEnded", id: switchCard.id, state: "notSwitched" });
	}

	// ── A large feature's split (ADR-0050) ──

	/** Logs, then shows, the split orders.ts has checked. Nothing is recorded and nothing starts: only the user's click does that (rule 1). False when it can't be shown as it is. */
	postSplit(id: string, split: SplitProposal): boolean {
		const s = this.#sessions.get(id);
		const { said: _, ...shown } = split;
		const event = chatEvent({ type: "split", id: `split-${randomUUID()}`, ...shown });
		if (!s || event?.type !== "split") return false;
		// An earlier one still open would be a second yes to give.
		this.#dropSplit(s);
		s.split = { ...split, id: event.id, turn: s.userTurns };
		this.#deliver(s, event);
		if (![...s.emails.values()].includes("waiting")) this.#approval(s);
		return true;
	}

	/** The user's one click on an open card of this window's: the split Lokkit holds, for the caller to start, or undefined when that card takes no answer any more. A second click gets nothing. */
	takeSplit(owner: number, card: string): (SplitProposal & { session: string; project: string }) | undefined {
		const s = [...this.#sessions.values()].find((session) => session.owner === owner && session.split?.id === card);
		if (!s?.split || s.split.applying) return undefined;
		s.split.applying = true;
		const { id: _, applying: __, turn: ___, ...split } = s.split;
		return { ...split, session: s.id, project: s.project };
	}

	/** Whether that click still counts: the conversation wasn't closed or switched meanwhile. No await between this and the save. */
	splitHeld(id: string, card: string): boolean {
		return this.#sessions.get(id)?.split?.id === card;
	}

	/** Nothing was started: the card takes a click again. A message the user sent meanwhile ends it, as it would have. */
	releaseSplit(id: string, card: string): void {
		const s = this.#sessions.get(id);
		if (s?.split?.id !== card) return;
		delete s.split.applying;
		if (s.userTurns !== s.split.turn) this.#dropSplit(s);
	}

	/** The split was recorded: its card says so. */
	approvedSplit(id: string, card: string): void {
		const s = this.#sessions.get(id);
		if (s?.split?.id !== card) return;
		s.split = undefined;
		this.#deliver(s, { type: "splitEnded", id: card, state: "approved" });
	}

	/** An open card ends as "Not started": the user wrote instead, or the conversation closed, ended or changed agents. */
	#dropSplit(session: Session): void {
		const card = session.split?.id;
		session.split = undefined;
		if (card !== undefined) this.#deliver(session, { type: "splitEnded", id: card, state: "notStarted" });
	}

	// ── Connection changes from the chat (ADR-0046) ──

	/**
	 * The user message a connection change would come from, or why there is none: a live conversation in its turn, after
	 * a message the user sent in the window, in a turn Lokkit didn't start. Synchronous, as orderMessage.
	 */
	connectionMessage(id: string): ConnectionMessage | string {
		const s = this.#sessions.get(id);
		if (!s || s.mode !== "home") return "Only a conversation can propose a change to the connections.";
		if (!s.driver || s.ended || !this.#inTurn(s)) return "Lokkit takes a change to the connections only in the turn of the user's message.";
		if (s.userTurns === 0) return "This conversation has no message from the user yet, so there's no change to propose.";
		if (s.lokkitTurn === s.userTurns) return "Lokkit started this turn, so it takes no change to the connections. Wait for the user's next message.";
		return { userTurns: s.userTurns, text: s.messageText, given: s.connectionTurn === s.userTurns };
	}

	/** Logs, then shows, the card for a change actions.ts has checked, and marks its message. It changes no setting (rule 1). */
	postConnections(id: string, proposal: ConnectionProposal): boolean {
		const s = this.#sessions.get(id);
		const event = chatEvent({ type: "connections", id: `connections-${randomUUID()}`, changes: proposal.rows });
		if (!s || event?.type !== "connections") return false;
		s.connectionTurn = s.userTurns;
		// An earlier one still open would be a second yes to give.
		this.#dropConnections(s);
		s.proposed = { ...proposal, id: event.id };
		this.#deliver(s, event);
		if (![...s.emails.values()].includes("waiting")) this.#approval(s);
		return true;
	}

	/**
	 * The user's one click on an open card of this window's (rules 1 and 10): the change Lokkit stored, for the caller to
	 * make, or undefined when that card takes no answer any more. A second click gets nothing.
	 */
	takeConnections(owner: number, card: string): (ConnectionProposal & { session: string; project: string }) | undefined {
		const s = [...this.#sessions.values()].find((session) => session.owner === owner && session.proposed?.id === card);
		if (!s?.proposed || s.proposed.applying) return undefined;
		s.proposed.applying = true;
		const { changes, rows, seen } = s.proposed;
		return { session: s.id, project: s.project, changes, rows, seen };
	}

	/** Whether that click still counts: the conversation wasn't closed or switched meanwhile. No await between this and the save. */
	connectionsHeld(id: string, card: string): boolean {
		return this.#sessions.get(id)?.proposed?.id === card;
	}

	/** The save failed and nothing was changed: the card takes a click again. */
	releaseConnections(id: string, card: string): void {
		const proposed = this.#sessions.get(id)?.proposed;
		if (proposed?.id === card) delete proposed.applying;
	}

	/**
	 * What became of a card the user clicked: logged and shown, then told to the agent once it is idle. `turnedOn`: the
	 * servers an approved one added or turned on; those that need a sign-in are checked for first, and the card offers it.
	 */
	endConnections(id: string, card: string, state: ConnectionsEnd, needs: readonly string[] = [], turnedOn: readonly string[] = []): void {
		const s = this.#sessions.get(id);
		if (!s || s.proposed?.id !== card) return;
		s.proposed = undefined;
		this.#endCard(s, { id: card, needs: [...needs], names: [] }, state);
		const tell = (text: string) => {
			s.telling = text;
			this.#tell(s);
		};
		const check = this.#options.signInStatus;
		if (state !== "approved" || !turnedOn.length || !check) return tell(state === "approved" ? CONNECTIONS_APPROVED : CONNECTIONS_UNCHANGED);
		for (const name of turnedOn) s.signInsOnCard.add(name);
		void Promise.all(turnedOn.map((name) => check(name, s.cli))).then((states) => {
			if (!this.#current(s)) return;
			const names = turnedOn.filter((name, i) => {
				const now = states[i]!;
				if (now.ok && now.state === "needed") return true;
				s.signInsOnCard.delete(name);
				return false;
			});
			if (names.length) this.#endCard(s, s.signInCard = { id: card, needs: [...needs], names }, state);
			tell(names.length ? CONNECTIONS_SIGN_IN : CONNECTIONS_APPROVED);
		});
	}

	#endCard(s: Session, { id, needs, names }: NonNullable<Session["signInCard"]>, state: ConnectionsEnd): void {
		this.#deliver(s, { type: "connectionsEnded", id, state, ...(needs.length ? { needs: [...needs] } : {}), ...(names.length ? { signIn: [...names] } : {}) });
	}

	/** A server that is on here needs the user's sign-in for this session's agent: one line per launch, and no "needs you" (D17). */
	#needsSignIn(s: Session, name: string): void {
		if (s.signInsTold.has(name)) return;
		s.signInsTold.add(name);
		// Its card says so already.
		if (s.signInsOnCard.delete(name)) return;
		if (!s.messaged) return void s.signInsLater.add(name);
		this.#signInLine(s, name);
	}

	#signInLine(s: Session, name: string): void {
		const event = chatEvent({ type: "signIn", id: `sign-in-${randomUUID()}`, name, state: "needed" });
		if (event?.type !== "signIn") return;
		s.signIns.set(event.id, name);
		this.#deliver(s, event);
	}

	/** The user signed this agent in to a server: the lines and cards that asked for it say so. */
	signedIn(name: string, cli: Cli): void {
		for (const s of this.#sessions.values()) {
			if (s.cli !== cli) continue;
			s.signInsLater.delete(name);
			s.signInsOnCard.delete(name);
			for (const [id, server] of s.signIns) {
				if (server !== name) continue;
				s.signIns.delete(id);
				this.#deliver(s, { type: "signIn", id, name, state: "signedIn" });
			}
			const card = s.signInCard;
			if (!card?.names.includes(name)) continue;
			card.names = card.names.filter((n) => n !== name);
			this.#endCard(s, card, "approved");
		}
	}

	/** An open card ends as "Not changed": the user wrote instead, or the conversation closed, ended or changed agents. */
	#dropConnections(session: Session): void {
		const card = session.proposed?.id;
		session.proposed = undefined;
		if (card !== undefined) this.#deliver(session, { type: "connectionsEnded", id: card, state: "notChanged" });
	}

	/**
	 * Tells an idle conversation what the user's click did, as orderWake does, in a turn that gives no order and no card.
	 * What was turned on is there by then: one whose connections changed starts again first. True when it was sent.
	 */
	#tell(s: Session): boolean {
		const text = s.telling;
		if (text === undefined || !this.#current(s) || !s.driver || s.ended || !this.#commandReady(s)) return false;
		if (this.#stale(s)) {
			void this.#queue(s, () => this.#freshen(s)).then((failed) => {
				if (!this.#current(s)) return;
				if (failed === undefined) return void this.#tell(s);
				s.telling = undefined;
				this.postNotice(s.id, `Lokkit couldn't tell the conversation about your answer. ${failed}`);
				this.#free(s);
			}).catch((error: unknown) => console.error(`lokkit: couldn't tell a conversation: ${message(error)}`));
			return false;
		}
		s.telling = undefined;
		this.#retryServers(s);
		this.#lokkitMessage(s, text);
		return true;
	}

	/** A card waits for the user's click: main may notify. */
	#approval(session: Session): void {
		try {
			this.#options.events.approval?.(session.owner, session.project);
		} catch (error) {
			console.error(`lokkit: couldn't report a waiting conversation: ${message(error)}`);
		}
	}

	/** The line for a change the user's message didn't name (D3): once for the same one. */
	postConnectionRefused(id: string, action: ConnectionAction, name: string): void {
		const s = this.#sessions.get(id);
		const line = `${s?.userTurns} ${action} ${name}`;
		if (!s || s.connectionRefused === line) return;
		s.connectionRefused = line;
		this.#post(id, { type: "connectionsRefused", id: `connections-${randomUUID()}`, action, name });
	}

	/** Lokkit's notice in a held session's chat: logged, capped and plain, as every event. Nothing when it isn't held. `about`: "git-line" draws it as picture 14 does. */
	postNotice(id: string, text: string, about: "order" | "git-line" = "order"): void {
		this.#post(id, { type: "notice", id: `${about}-${randomUUID()}`, level: "info", text });
	}

	/** An agent's note (merge_build's), as its own text row in a held session's chat. Nothing when it isn't held. */
	postAgentNote(id: string, text: string): void {
		this.#post(id, { type: "text", id: `order-note-${randomUUID()}`, text });
	}

	/** The project's test command that failed before an ordered merge, as a failed command row with the end of its output. */
	postFailedTests(id: string, command: string, output: string): void {
		const summary = summaryLine(command);
		this.#post(id, { type: "tool", id: `order-tests-${randomUUID()}`, name: "Shell", summary, state: "failed", detail: output, ...(summary !== command ? { command } : {}) });
	}

	#post(id: string, event: ChatEvent): void {
		const session = this.#sessions.get(id);
		const clean = chatEvent(event);
		if (session && clean) this.#deliver(session, clean);
	}

	/**
	 * Wakes a conversation for a due order with Lokkit's fixed message: only a live one, idle, with nothing queued.
	 * Shown as `notice`, it counts no user message and sets lokkitTurn, so the woken turn can't give an order.
	 * One whose servers changed starts again first: false now, and the orders are looked at again after (`free`). `key`:
	 * what is due.
	 */
	orderWake(id: string, text: string, notice: string, key: string): boolean {
		const s = this.#wakeable(id, [key], ORDER_UNTOLD);
		if (!s) return false;
		this.#lokkitMessage(s, text, notice);
		return true;
	}

	/**
	 * ADR-0047: tells a conversation that its work changed, with one fixed message, exactly when orderWake would send one.
	 * `record` runs once it is ready, with no await before the send: it saves that this was told and answers what the turn
	 * is about and its notice, or undefined when that no longer stands; then nothing is sent. A crash between the two
	 * loses this one summary, and never sends a second. `keys`: what there is to tell. True when it was sent.
	 */
	workWake(id: string, keys: readonly string[], record: () => { changed: readonly WorkKey[]; notice: string } | undefined): boolean {
		const s = this.#wakeable(id, keys, WORK_UNTOLD);
		if (!s) return false;
		// Its turn from here on, before a tool call or another wake can come.
		s.summary = [];
		try {
			const told = record();
			if (told) {
				s.summary = told.changed;
				this.#lokkitMessage(s, WORK_CHANGED, told.notice);
				return true;
			}
		} catch (error) {
			this.#untold(s, keys, WORK_UNTOLD, message(error));
		}
		s.summary = undefined;
		return false;
	}

	/** The conversation, when Lokkit can message it at once; else undefined. One to start again first does so now, and then everything is looked at again. */
	#wakeable(id: string, keys: readonly string[], untold: string): Session | undefined {
		const s = this.#sessions.get(id);
		if (!s || s.mode !== "home" || !s.driver || s.ended || s.held || keys.every((key) => s.unwakeable.has(key)) || !this.#commandReady(s)) return undefined;
		if (!this.#stale(s)) {
			this.#retryServers(s);
			return s;
		}
		// Looked at again after a failure too (#free): what came meanwhile has a try of its own.
		void this.#queue(s, async () => {
			const failed = await this.#freshen(s);
			if (failed !== undefined && this.#current(s)) this.#untold(s, keys, untold, failed);
		}).catch((error: unknown) => console.error(`lokkit: couldn't wake a conversation: ${message(error)}`));
		return undefined;
	}

	#untold(s: Session, keys: readonly string[], untold: string, why: string): void {
		for (const key of keys) s.unwakeable.add(key);
		this.postNotice(s.id, `${untold} ${why}`);
	}

	/** `text`: its notice in the chat; none when what is shown there already says it. */
	#lokkitMessage(session: Session, message: string, text?: string): void {
		if (text !== undefined) this.#deliver(session, { type: "notice", id: `what-now-${randomUUID()}`, level: "info", text });
		session.lokkitTurn = session.userTurns;
		session.muteUser = true;
		try {
			this.#message(session, message);
		} finally {
			// A driver that ended meanwhile echoes nothing: the next user message must still show.
			session.muteUser = false;
		}
	}

	/**
	 * M11c: the agent's own commands a live session of this window's can run now, in Lokkit's words, and
	 * whether it is idle (the window shows them only then). Read from the driver: no turn and no new session.
	 */
	async commands(owner: number, id: string): Promise<CommandListResult> {
		const session = this.#own(owner, id);
		const driver = session?.driver;
		if (!session || !driver || session.ended) return { ok: false, error: COMMAND_GONE };
		const generation = this.#generation(owner);
		const ids = await driver.commands().catch(() => [] as string[]);
		if (this.#generation(owner) !== generation || this.#own(owner, id) !== session || session.driver !== driver) return { ok: false, error: COMMAND_GONE };
		const specs = ids.map((c) => this.#commandSpec(session, c)).filter((c): c is CommandSpec => c !== undefined);
		return { ok: true, commands: specs.map(commandInfo), idle: this.#commandReady(session) };
	}

	/**
	 * M11c: runs one of a live session's own commands natively, once, for its owner window only. The
	 * session must be idle with nothing queued, the command its agent's and allowed in its mode, the
	 * arguments checked. A command that needs a confirmation gets the window's native dialog, and after
	 * it everything is checked again: the same session, the same process, still idle. It counts no user
	 * message, names nothing, touches no handoff, grant or claim, and runs no git.
	 */
	async runCommand(owner: number, id: string, command: string, args: Record<string, string>): Promise<CommandRunResult> {
		const session = this.#own(owner, id);
		const driver = session?.driver;
		if (!session || !driver || session.ended) return { ok: false, error: COMMAND_GONE };
		const spec = this.#commandSpec(session, command);
		if (!spec) return { ok: false, error: `${CLI_NAMES[session.cli]} can't run that command here. Nothing ran.` };
		if (!this.#commandReady(session)) return { ok: false, error: `Commands run when ${CLI_NAMES[session.cli]} is idle. Nothing ran.` };
		const checked = checkArgs(spec, args);
		if (!checked.ok) return { ok: false, error: `${checked.error} Nothing ran.` };
		session.commanding = "running";
		let accepted = false;
		// Bound to the window as it is now: a reload or close bumps its generation before its sessions end.
		const generation = this.#generation(owner);
		try {
			const live = () => this.#generation(owner) === generation && this.#own(owner, id) === session && session.driver === driver && !session.ended;
			if (spec.confirm) {
				const yes = this.#options.confirm ? await this.#options.confirm(owner, commandConfirmation(session.cli, spec)) : false;
				if (!yes) return { ok: false, error: "Canceled. Nothing ran.", canceled: true };
				if (!live()) return { ok: false, error: COMMAND_GONE };
				if (session.status !== "idle" || session.sending !== undefined || session.stopping) return { ok: false, error: `Commands run when ${CLI_NAMES[session.cli]} is idle. Nothing ran.` };
			}
			const result = await driver.runCommand(spec.id, checked.values);
			accepted = result.ok;
			return result.ok ? { ok: true } : { ok: false, error: result.error };
		} finally {
			// A run the agent took keeps the flag until its turn ends (the status handler clears it).
			if (!accepted) {
				session.commanding = undefined;
				this.#free(session);
			}
		}
	}

	#commandSpec(session: Session, command: string): CommandSpec | undefined {
		const spec = (this.#options.commands ?? COMMANDS).find((c) => c.id === command && c.cli === session.cli);
		return spec && spec.modes.includes(session.mode) ? spec : undefined;
	}

	/** Says a conversation can take Lokkit's message, when it can (SessionEvents.free). The answer to its connection card comes first. */
	#free(s: Session): void {
		if (s.mode !== "home" || !this.#current(s) || !s.driver || s.ended || s.telling !== undefined || !this.#commandReady(s)) return;
		try {
			this.#options.events.free?.(s.project);
		} catch (error) {
			console.error(`lokkit: couldn't report a free conversation: ${message(error)}`);
		}
	}

	/** Idle, messaged, nothing queued, not stopping and no other run: a command may start. */
	#commandReady(session: Session): boolean {
		return session.status === "idle" && session.messaged && session.sending === undefined && !session.stopping && session.commanding === undefined && session.summary === undefined;
	}

	/** Answers the session's pending question. False when it isn't running or has no such question. */
	answer(owner: number, id: string, questionId: string, answers: Record<string, string>): boolean {
		return this.#own(owner, id)?.driver?.answer(questionId, answers) ?? false;
	}

	/** The user's Send or Don't send for the email on the card `emailId`. False when no such card is waiting. */
	answerEmail(owner: number, id: string, emailId: string, send: boolean): boolean {
		return this.#own(owner, id)?.driver?.answerEmail?.(emailId, send) ?? false;
	}

	/** The conversation of a session open in this window, from its log; null when it isn't running. */
	async history(owner: number, id: string): Promise<LoggedEvent[] | null> {
		const session = this.#own(owner, id);
		if (!session?.driver) return null;
		try {
			return this.#options.log.readConversation(session.project, session.id);
		} catch {
			return [];
		}
	}

	async close(owner: number, id: string): Promise<boolean> {
		const session = this.#own(owner, id);
		if (!session) return false;
		if (session.switchCard?.applying) {
			await this.#clicked(session);
			if (this.#sessions.get(id) !== session) return true;
		}
		// M11c: nothing the agent sends from here on is logged, so a running command's row ends now.
		if (session.commandRow) this.#deliver(session, { ...session.commandRow, state: "failed", error: COMMAND_REFUSALS.ended_during });
		for (const question of [...session.asked]) this.#deliver(session, { type: "settled", id: question, how: "withdrawn" });
		for (const [email, state] of [...session.emails]) this.#deliver(session, { type: "emailed", id: email, state: state === "sending" ? "unknown" : "notSent" });
		this.#dropConnections(session);
		this.#dropSplit(session);
		this.#dropSwitch(session);
		this.#sessions.delete(id);
		this.#options.events.halted?.(id, "turn");
		this.#advance(session.project, session);
		const done = this.#terminate(session);
		this.#closing.set(id, done);
		try {
			await done;
		} finally {
			if (this.#closing.get(id) === done) this.#closing.delete(id);
		}
		if (session.mode === "home") {
			try {
				this.#options.events.closed?.(id);
			} catch (error) {
				console.error(`lokkit: couldn't look at the orders: ${message(error)}`);
			}
		}
		return true;
	}

	/**
	 * L31: a session whose process ended by itself stays held, so its tab can show how it ended. It runs
	 * nothing, so a new launch of its thread takes its place; a running or starting one is left alone.
	 */
	async #dropEnded(id: string): Promise<void> {
		const held = this.#sessions.get(id);
		if (held?.ended) await this.close(held.owner, id);
	}

	/** A window closed or reloaded: end its sessions. A closed window's starts in flight are refused. */
	async closeOwner(owner: number, { final }: { final: boolean }): Promise<void> {
		if (final) this.#closedOwners.add(owner);
		this.#generations.set(owner, this.#generation(owner) + 1);
		// M10a: a closed window's merges and docs setup stop waiting, and change nothing.
		for (const [project, lock] of this.#locks) {
			for (const [key, wait] of lock.actions) if (wait.owner === owner) this.cancelWait(project, key === "docs" ? { docs: true } : { build: key });
		}
		await Promise.all([...this.#sessions.values()].filter((s) => s.owner === owner).map((s) => this.close(owner, s.id)));
	}

	/** Quit: end every session, login and usage read, and refuse new ones. */
	async closeAll(): Promise<void> {
		this.#quitting = true;
		await Promise.all([
			...[...this.#sessions.values()].map((s) => this.close(s.owner, s.id)),
			...[...this.#logins.values()].map((login) => {
				login.cancel.abort();
				return login.ran;
			}),
			...[...this.#usage.values()].map((read) => {
				read.cancel.abort();
				return read.result;
			}),
			this.#connectors?.cancel.abort(),
			this.#connectors?.result,
		]);
	}

	get size(): number {
		return this.#sessions.size;
	}

	/** M9c: the project's sessions with a running agent, for Home's get_work. Reads only; in start order. */
	liveSessions(project: string): { thread: string; startedBy?: string; cli: Cli; mode: Mode; status: AgentStatus }[] {
		return [...this.#sessions.values()]
			.filter((s) => s.project === project && s.driver !== undefined && !s.ended)
			.map((s) => ({ thread: s.id, cli: s.cli, mode: s.mode, status: s.status, ...(s.startedBy ? { startedBy: s.startedBy } : {}) }));
	}

	/** Whether the session with this id has a running agent. */
	/** ADR-0042: the window that owns a session, so a Build a conversation's order starts belongs to that window. */
	ownerOf(id: string): number | undefined {
		return this.#sessions.get(id)?.owner;
	}

	live(id: string): boolean {
		return this.#sessions.get(id)?.driver !== undefined;
	}

	/**
	 * The session whose running process was given `token`, or undefined. The channel asks only when
	 * that process calls one of Lokkit's tools.
	 */
	byToken(token: string): TokenSession | undefined {
		const session = typeof token === "string" ? this.#tokens.get(token) : undefined;
		if (!session || this.#sessions.get(session.id) !== session) return undefined;
		return {
			id: session.id, project: session.project, cli: session.cli, mode: session.mode, cwd: folder(session),
			...(session.build ? { build: session.build.id } : {}), ...(session.summary ? { changed: session.summary } : {}),
		};
	}

	#generation(owner: number): number {
		return this.#generations.get(owner) ?? 0;
	}

	#own(owner: number, id: string): Session | undefined {
		const session = this.#sessions.get(id);
		return session && session.owner === owner ? session : undefined;
	}

	/**
	 * The CLI binary and its version, found again at every launch, and its sign-in: a CLI that reports
	 * it isn't signed in starts nothing (M7 task 12). One whose status can't be read starts, and says
	 * so itself.
	 */
	async #prepare(session: Session): Promise<void> {
		const { env } = this.#options;
		session.bin = await this.#bin(session.cli);
		const [version, signedIn] = await Promise.all([readVersion(session.bin, env), authStatus(session.bin, session.cli, env)]);
		session.version = version;
		if (signedIn === false) throw new SignedOut(session.cli);
	}

	#bin(cli: Cli): Promise<string> {
		const { env } = this.#options;
		return pickBin(cli, env.PATH ?? "", env[`LOKKIT_${cli.toUpperCase()}_BIN`] || undefined, this.#options.pathNote?.());
	}

	/** Whether the CLI is on this Mac. */
	installed(cli: Cli): Promise<boolean> {
		return this.#bin(cli).then(() => true, () => false);
	}

	/**
	 * Whether the CLI is signed in, and its version. A program that isn't found reads as missing (L30); one whose
	 * status can't be read, as not signed in and `unknown`. Both are asked at once, so it answers within one limit.
	 */
	async authStatus(cli: Cli): Promise<AuthStatus> {
		let bin: string;
		try {
			bin = await this.#bin(cli);
		} catch {
			return { signedIn: false, missing: true };
		}
		const { env, statusTimeoutMs = STATUS_TIMEOUT_MS } = this.#options;
		const [signedIn, version] = await Promise.all([authStatus(bin, cli, env, statusTimeoutMs).catch(() => null), readVersion(bin, env, statusTimeoutMs)]);
		return { signedIn: signedIn === true, ...(signedIn === null ? { unknown: true } : {}), ...(version !== null ? { version } : {}) };
	}

	/**
	 * Runs the CLI's own login, sending its cleaned lines to `onLine`, then reads the status again. One
	 * login per CLI at a time: a second request waits for the first, and its window gets no lines. A canceled
	 * one still counts as signed in when the status says so: the user may have just finished in the browser.
	 */
	login(cli: Cli, onLine: (text: string) => void): Promise<LoginResult> {
		const running = this.#logins.get(cli);
		if (running) return running.result;
		if (this.#quitting) return Promise.resolve({ signedIn: false, canceled: true });
		const cancel = new AbortController();
		const { signal } = cancel;
		const result = (async (): Promise<LoginResult> => {
			let bin: string;
			try {
				bin = await this.#bin(cli);
			} catch (error) {
				return { signedIn: false, error: message(error) };
			}
			const run = runLogin(bin, cli, this.#options.env, onLine, signal);
			this.#logins.get(cli)!.ran = run;
			const ran = await run;
			if (this.#quitting) return { signedIn: false, canceled: true };
			if (!ran.started && !signal.aborted) return { terminal: loginCommand(cli) };
			if (await authStatus(bin, cli, this.#options.env) === true) return { signedIn: true };
			if (signal.aborted || !ran.started) return { signedIn: false, canceled: true };
			return { signedIn: false, error: `Still not signed in to ${CLI_NAMES[cli]}${ran.exitCode ? ` (the login exited with code ${ran.exitCode})` : ""}.` };
		})().finally(() => {
			this.#logins.delete(cli);
			// The account may be another one now: what was read, or is being read, of the last one's limits goes.
			this.#usage.get(cli)?.cancel.abort();
			if (cli !== "claude") return;
			this.#connectors?.cancel.abort();
			this.#listed = undefined;
		});
		this.#logins.set(cli, { result, cancel });
		return result;
	}

	/**
	 * How much of the CLI's plan limits is left. One read per agent at a time, for every window; its answer is
	 * shared for 30 s, unless it failed or a sign-in ended since. It never rejects.
	 */
	usage(cli: Cli): Promise<UsageResult> {
		const last = this.#usage.get(cli);
		// The absolute value: a clock set back must not keep an answer for longer.
		if (last && !last.cancel.signal.aborted && (last.at === undefined || Math.abs(Date.now() - last.at) < USAGE_KEPT_MS)) return last.result;
		const cancel = new AbortController();
		const { signal } = cancel;
		const { env, dataDir, mcp, usage = USAGE_READERS } = this.#options;
		const read = async (): Promise<UsageResult> => {
			// One that was cut short ends first, so an agent never has two.
			await last?.result;
			if (this.#quitting) return USAGE_STOPPED;
			try {
				const answer = await usage[cli]({ bin: await this.#bin(cli), cwd: dirname(mcp.socket), dataDir, env }, { signal });
				return signal.aborted ? USAGE_STOPPED : answer;
			} catch (error) {
				return { ok: false, error: message(error) };
			}
		};
		const entry: { result: Promise<UsageResult>; cancel: AbortController; at?: number } = {
			cancel,
			result: read().then((answer) => {
				if (answer.ok) entry.at = Date.now();
				else if (this.#usage.get(cli) === entry) this.#usage.delete(cli);
				return answer;
			}),
		};
		this.#usage.set(cli, entry);
		return entry.result;
	}

	/**
	 * The account's claude.ai connectors, read again each time: one read at a time, for every window that asks
	 * meanwhile. A read cut short by a sign-in ends before the next one starts. It never rejects.
	 */
	connectors(): Promise<ConnectorRead> {
		const last = this.#connectors;
		if (last && !last.done && !last.cancel.signal.aborted) return last.result;
		const cancel = new AbortController();
		const { signal } = cancel;
		const { env, dataDir, mcp, connectors = readConnectors } = this.#options;
		const read = async (): Promise<ConnectorRead> => {
			await last?.result;
			if (this.#quitting) return CONNECTORS_STOPPED;
			try {
				const answer = await connectors({ bin: await this.#bin("claude"), cwd: dirname(mcp.socket), dataDir, env }, { signal });
				if (signal.aborted) return CONNECTORS_STOPPED;
				if (answer.ok) this.#listed = answer.connectors;
				return answer;
			} catch (error) {
				return { ok: false, error: message(error) };
			}
		};
		const entry: { result: Promise<ConnectorRead>; cancel: AbortController; done?: true } = { cancel, result: read().finally(() => (entry.done = true)) };
		return (this.#connectors = entry).result;
	}

	/** One of the account's connectors by its name, from Lokkit's own last list; read first when there is none. */
	async connector(name: string): Promise<ListedConnector | undefined> {
		if (!this.#listed) await this.connectors();
		return this.#listed?.find((c) => c.name === name);
	}

	/** Cancels the CLI's running login, for every window that waits on it. False when there is none. */
	cancelLogin(cli: Cli): boolean {
		const login = this.#logins.get(cli);
		login?.cancel.abort();
		return login !== undefined;
	}

	/** A message into the running session: the conversation now exists, so the thread is saved. */
	// A resumed thread with no log yet (one saved before M8b) gets its agent's history imported once.
	// Until then, its kept events are held, so nothing makes a log before the import does.
	#holdForImport(session: Session): void {
		try {
			if (!this.#options.log.hasConversation(session.project, session.id)) session.held = [];
		} catch {
			// The log can't be checked, so nothing is imported; logging reports its own failure.
		}
	}

	async #importHistory(session: Session): Promise<void> {
		const held = session.held;
		if (!held) return;
		try {
			// An empty history writes nothing, so a thread whose agent couldn't give it is tried again.
			const events = await session.driver!.history();
			if (events.length) this.#options.log.importConversation(session.project, session.id, events);
		} catch {
			if (this.#current(session)) this.#forward(session, { type: "notice", id: `import-${randomUUID()}`, level: "error", text: IMPORT_FAILED });
		} finally {
			session.held = undefined;
			for (const event of held) this.#deliver(session, event);
		}
	}

	#current(session: Session): boolean {
		return this.#sessions.get(session.id) === session;
	}

	// A kept event is appended to the log first, then sent: the window never shows a row the log lacks.
	/**
	 * A running session's agent, mode and model lists, for the propose tool (M8c, ADR-0026), or
	 * undefined once it has ended. Reads only.
	 */
	proposalContext(id: string): ProposalContext | undefined {
		const session = this.#sessions.get(id);
		if (!session || !session.driver || session.ended) return undefined;
		let saved: ModelLists = {};
		try {
			saved = this.#options.savedModels?.() ?? {};
		} catch {
			// No saved lists: a card may still name no model.
		}
		// M9a: Home's card offers the project's planner default; no other mode hands off.
		let plannerDefault: ProposalContext["plannerDefault"];
		if (session.mode === "home") {
			try {
				plannerDefault = this.#options.plannerDefault?.(session.project);
			} catch {
				plannerDefault = undefined;
			}
		}
		return { cli: session.cli, mode: session.mode, ...(session.models ? { models: session.models } : {}), saved, ...(plannerDefault ? { plannerDefault } : {}) };
	}

	/**
	 * Logs, then sends, one proposal card the propose tool checked. Changes nothing of the session or
	 * its saved thread: only the user's click on the card acts, through a window request.
	 */
	postProposal(id: string, card: { ui: string; summary: string; offer?: string; again?: string[] }): { ok: true } | { ok: false; error: string } {
		const session = this.#sessions.get(id);
		if (!session || !session.driver || session.ended) return { ok: false, error: "This session has ended, so Lokkit can't show its card." };
		if (session.mode === "build") return { ok: false, error: "propose isn't available in a Build session." };
		const event = chatEvent({ type: "proposal", id: `proposal-${randomUUID()}`, ui: card.ui, summary: card.summary, ...(card.offer ? { offer: card.offer } : {}), ...(card.again ? { again: card.again } : {}) });
		if (!event) return { ok: false, error: "Lokkit couldn't show that card." };
		this.#deliver(session, event);
		return { ok: true };
	}

	/**
	 * Logs, then sends, the notice that names a plan this session just saved. The window draws the stored plan in
	 * its place. All save_plan reaches here: it approves and starts nothing (invariant 1).
	 */
	postPlanSaved(id: string, plan: { id: string; title: string }): { ok: true } | { ok: false; error: string } {
		const session = this.#sessions.get(id);
		if (!session || !session.driver || session.ended) return { ok: false, error: "This session has ended, so Lokkit can't show its plan." };
		if (session.mode === "build") return { ok: false, error: "A Build's chat shows no saved plan." };
		const event = chatEvent({ type: "notice", id: `plan-${randomUUID()}`, level: "info", text: `Plan saved: ${plan.title} (${plan.id})`, plan: plan.id });
		if (!event) return { ok: false, error: "Lokkit couldn't show that plan." };
		this.#deliver(session, event);
		return { ok: true };
	}

	#deliver(session: Session, sent: ChatEvent): void {
		if (!this.#current(session)) return;
		const event = placed(session, sent);
		if (isLogged(event)) {
			if (session.held) {
				session.held.push(event);
				return;
			}
			this.#log(session, event);
		}
		this.#forward(session, event);
	}

	#log(session: Session, event: LoggedEvent): void {
		if (session.logStopped) return;
		try {
			this.#options.log.appendConversation(session.project, session.id, event);
		} catch (error) {
			session.logStopped = true;
			if (error instanceof Error && error.message === LOG_FULL) this.#forward(session, { type: "notice", id: `log-full-${randomUUID()}`, level: "info", text: LOG_FULL_NOTICE });
			// The store's messages name an error code, never conversation text.
			else console.error(`lokkit: a conversation's log stopped: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	#forward(session: Session, event: ChatEvent): void {
		try {
			this.#options.events.event(session.owner, session.id, event);
		} catch {
			// Forwarding is main's job; a failure there never ends the session.
		}
	}

	/**
	 * The project folder is on this branch now, or on none: from a read of the folder, and from a switch before it lets go of
	 * the checkout. No message goes for it: each agent there hears of it with its next one (#message).
	 */
	onBranch(project: string, branch: string | null): void {
		this.#branches.set(project, branch);
	}

	#message(session: Session, text: string, instructions?: string, checked?: SendExtras, prompt?: string): void {
		const branch = session.build || session.feature ? undefined : this.#branches.get(session.project);
		if (branch !== undefined) {
			if (session.branch !== undefined && session.branch !== branch) prompt = `${branchLine(session.branch, branch)}\n\n${prompt ?? text}`;
			// ponytail: with Lokkit's own message it is saved at that turn's end, so a crash before it says the line once more.
			session.branch = branch;
		}
		// A message with nothing attached calls the driver exactly as before M11a. M11b: `text` is the
		// user's row and the record; `prompt`, when given, is what the agent gets in its place.
		if (prompt !== undefined) session.driver!.send(text, instructions, { ...(checked ?? { attachments: [], images: [], note: "" }), prompt });
		else if (checked && (checked.attachments.length || checked === FIXED)) session.driver!.send(text, instructions, checked);
		else session.driver!.send(text, instructions);
		// The first message carries the handoff: from now on the agent's own session id can resume it.
		if (!session.messaged || session.handoff !== undefined) {
			session.messaged = true;
			session.handoff = undefined;
			this.#saveThread(session);
			// M8c: logged only now that the thread is saved, so no log is left for a thread that never was.
			if (session.startedFrom !== undefined) {
				const text = session.startedFrom;
				session.startedFrom = undefined;
				this.#deliver(session, { type: "notice", id: `started-from-${randomUUID()}`, level: "info", text });
			}
			for (const name of session.signInsLater) this.#signInLine(session, name);
			session.signInsLater.clear();
		}
	}

	// The folder checks, run before every launch, a resume included: the folder may have moved since
	// the last one. Nothing else refuses a launch: the agent has full access (ADR-0022).
	#preflight(session: Session): void {
		// The folder may have moved or become a link since it was opened.
		const checked = checkProject(session.project);
		if (!checked.ok) throw new Error(checked.message);
		if (checked.path !== session.project) throw new Error("The project folder moved or changed since it was opened. Open it again.");
		const { worktrees } = this.#options;
		const own = session.build ?? session.feature;
		if (!own) return;
		// A Build runs in its worktree, and a large feature's planner in the feature's, so that folder is checked again before every launch.
		const what = session.build ? "Build" : "planner";
		if (!worktrees) throw new Error(`Lokkit has no worktrees folder to check a ${what} against, so it won't start one.`);
		const tree = checkWorktree(own.worktree, worktrees.root, worktrees.temps);
		if (!tree.ok) throw new Error(tree.message);
		if (tree.path !== own.worktree || basename(tree.path) !== own.id || basename(dirname(tree.path)) !== projectKey(session.project)) {
			throw new Error(`Lokkit can't run this ${what} in ${own.worktree}: that isn't the worktree Lokkit made for ${session.build ? "it" : "its feature"}.`);
		}
	}

	/**
	 * What an agent's own CLI needs to sign in to a web server (settings README §9): exactly the name, address and headers
	 * a session gives it. Null for a server that takes no browser sign-in: one on this Mac, or one with an access token.
	 */
	async signInInput(name: string, cli: Cli): Promise<SignInInput | null> {
		const { env, dataDir, mcp } = this.#options;
		const run = { name, bin: await this.#bin(cli), cwd: dirname(mcp.socket), dataDir, env };
		const added = this.#options.addedServers?.().find((s) => s.name === name);
		if (added && (!("url" in added) || added.token !== undefined)) return null;
		const url = added && "url" in added ? { url: added.url } : {};
		const missing = new Error(`Lokkit can't find ${name} in ${CLI_NAMES[cli]}'s settings now.`);
		if (cli === "claude") {
			if (added) return { ...run, ...url };
			const found = (await readClaudeServers(env))[name];
			if (!found) throw missing;
			return typeof found.url === "string" ? { ...run, found } : null;
		}
		const listed = await listCodexServers(run.bin, run.cwd, env);
		const found = listed.entries.find((s) => s.name === name);
		if (!added && !found) throw missing;
		return added || typeof found!.transport.url === "string" ? { ...run, ...url, codexServers: listed.names } : null;
	}

	/** What's wrong with a project's servers, as of its last launch or turn: Settings shows it for those that are on. */
	#troubleIn(project: string): Map<string, ServerTrouble> {
		let found = this.#trouble.get(project);
		if (!found) this.#trouble.set(project, found = new Map());
		return found;
	}

	serverTrouble(project: string): ReadonlyMap<string, ServerTrouble> {
		return this.#troubleIn(project);
	}

	/** The user changed this server, so what was wrong with it may not be now. */
	serverChanged(name: string): void {
		for (const found of this.#trouble.values()) found.delete(name);
		this.#options.serverChanged?.(name);
	}

	/**
	 * The servers and connectors a session runs with now. `key` is the same while none of it changes: moving one from this
	 * project to all doesn't. Connectors are for a conversation on Claude Code only (rule 2). A browser sign-in or
	 * sign-out that finished since is a change too: the agent reads it only as it starts.
	 */
	#serversOn({ project, mode, cli }: Session): { on: readonly string[]; added: AddedServer[]; connectors: readonly Connector[]; key: string } {
		const on = this.#options.mcpAllowlist?.(project) ?? [];
		const connectors = mode === "home" && cli === "claude" ? this.#options.connectorsOn?.(project) ?? [] : [];
		const added = (this.#options.addedServers?.() ?? []).filter((s) => on.includes(s.name));
		// ponytail: a found server is known by its name; its own agent's file changing isn't noticed until the next launch, as ever.
		const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1);
		const signIns = [...on].sort().flatMap((name) => {
			const times = this.#options.signInTimes?.(name, cli) ?? 0;
			return times ? [[name, times]] : [];
		});
		return { on, added, connectors, key: JSON.stringify([[...on].sort(), [...added].sort(byName), [...connectors].sort(byName), signIns]) };
	}

	/** An idle conversation or planner launched with other servers than it should have now, or whose restart failed. A Build keeps its own until it is resumed. */
	#stale(session: Session): boolean {
		if (session.build || !session.driver || session.ended || session.restarting) return false;
		return session.gone || (session.status === "idle" && !session.stopping && session.commanding === undefined && session.servers !== this.#serversOn(session).key);
	}

	/**
	 * Before a message to an idle conversation or planner (ADR-0045): one whose servers changed since its launch ends, and
	 * its agent starts again in the same conversation with the new ones, ready before the message goes. Runs in the send
	 * queue, so nothing else is sent meanwhile. Not an exit: the window sees "Sending…". Answers why it couldn't start; then
	 * nothing was sent, and the next message tries again.
	 */
	async #freshen(session: Session): Promise<string | undefined> {
		if (!this.#stale(session)) {
			this.#retryServers(session);
			return undefined;
		}
		const { id } = session;
		const held = () => this.#sessions.get(id) === session && !session.ended;
		const generation = this.#generation(session.owner);
		try {
			// Found and signed in before the old agent ends, so a refusal here leaves it running.
			await this.#prepare(session);
			if (!held()) return SEND_GONE;
			// It began a turn of its own, or the change was undone: the message goes in as it is.
			if (!this.#stale(session)) return undefined;
			session.restarting = true;
			// One agent process per session: the old one and all it started are gone first (invariant 5).
			await this.#terminate(session);
			session.stopped = undefined;
			// One with no message of its own yet has nothing to resume: a new one, with the handoff it still holds.
			const resume = session.messaged && session.handoff === undefined;
			if (!resume) {
				session.claudeSessionId = session.cli === "claude" ? randomUUID() : undefined;
				session.codexThreadId = undefined;
			}
			await this.#launch(session, session.mode, resume ? "resume" : "start", generation);
			await Promise.race([session.driver!.ready, session.exited]);
			if (session.gone) throw new Error(session.stopped ?? "it ended as it started.");
			return held() ? undefined : SEND_GONE;
		} catch (error) {
			if (!held()) return SEND_GONE;
			if (session.gone) session.status = "idle";
			return `Your connections changed, so ${CLI_NAMES[session.cli]} has to start again, and it didn't: ${message(error)}`;
		} finally {
			session.restarting = false;
		}
	}

	/** At a message: servers that didn't start are asked for again, and nothing waits for them. */
	#retryServers(session: Session): void {
		const { driver, codexList } = session;
		if (!driver || session.failed.size === 0 || session.status !== "idle") return;
		const names = [...session.failed];
		if (session.cli === "claude") return driver.retryServers(names);
		// Codex reads its settings again to do it, and would start a server written there since the launch, with no click of the
		// user's (rule 2; probed 2026-12-28 on 0.179.0). So only while its list is still the one this session was launched with.
		void listCodexServers(session.bin, folder(session), this.#options.env).then((now) => {
			if (session.driver === driver && JSON.stringify(now) === codexList) driver.retryServers(names);
		}).catch(() => {});
	}

	/** An added server with its keys read, for the launch about to happen, or undefined when one can't be: it stays out of the session. */
	async #openServer(server: AddedServer): Promise<OpenServer | undefined> {
		const read = async (encrypted: string) => {
			const key = await this.#options.decrypt?.(encrypted);
			return key?.ok ? key.text : undefined;
		};
		if ("url" in server) {
			if (server.token === undefined) return { name: server.name, url: server.url };
			const token = await read(server.token);
			return token === undefined ? undefined : { name: server.name, url: server.url, token };
		}
		const env: Record<string, string> = {};
		for (const { name, value } of server.variables) {
			const text = await read(value);
			if (text === undefined) return undefined;
			env[name] = text;
		}
		return { name: server.name, command: server.command, env };
	}

	async #launch(session: Session, mode: Mode, form: Form, generation: number): Promise<void> {
		const { env, prompts, events, mcp } = this.#options;
		// Build mode and a Build go together: only startBuild, resumeBuild and requestChanges make a
		// session with a Build, each for a Build the user approved (invariant 1).
		if ((mode === "build") !== (session.build !== undefined)) throw new Error(ONLY_CONVERSATIONS);
		this.#preflight(session);
		const cwd = folder(session);
		// Row 43: the allowlisted servers each CLI defines at user level. Nothing more runs while the list is empty.
		const { on, added, connectors, key } = this.#serversOn(session);
		const allowlist = on.filter((name) => !added.some((s) => s.name === name));
		let codexServers: string[] = [];
		let codexNames: string[] = [];
		if (session.cli === "codex") {
			const listed = await listCodexServers(session.bin, cwd, env);
			codexServers = listed.names;
			session.codexList = JSON.stringify(listed);
			// From Lokkit's run folder, outside every project: the user's own definitions.
			if (allowlist.length) codexNames = codexAllowed(allowlist, listed.entries, (await listCodexServers(session.bin, dirname(mcp.socket), env)).entries);
		}
		const claudeServers = session.cli === "claude" && allowlist.length ? claudeAllowed(allowlist, await readClaudeServers(env)) : {};
		const trouble = this.#troubleIn(session.project);
		session.failed.clear();
		session.signInsTold.clear();
		session.signInsLater.clear();
		const addedServers: OpenServer[] = [];
		for (const server of added) {
			const open = await this.#openServer(server);
			if (!open) trouble.set(server.name, "key");
			else {
				addedServers.push(open);
				if (trouble.get(server.name) === "key") trouble.delete(server.name);
			}
		}
		if (this.#quitting || this.#closedOwners.has(session.owner)) throw new Error("The window was closed.");
		if (this.#generation(session.owner) !== generation) throw new Error("The window was reloaded.");
		if (this.#sessions.get(session.id) !== session) throw new Error("The session was closed.");
		// A new token for every process; the old one ends with its process.
		const token = newToken();
		const input: AgentInput = {
			mode, form, cwd, bin: session.bin,
			prompt: launchPrompt(prompts, session.cli, mode, this.#options.pluginDir, this.#options.skills),
			env, session: session.id,
			mcp: { command: mcp.command, args: mcp.args, env: relayEnv(mcp.socket, token) },
			dataDir: this.#options.dataDir,
			...(addedServers.length ? { addedServers } : {}),
			...(session.handoff !== undefined ? { handoff: session.handoff } : {}),
			...(session.model !== undefined ? { model: session.model } : {}),
			...(session.effort !== undefined ? { effort: session.effort } : {}),
			...(session.cli === "claude"
				? { conversation: session.claudeSessionId, pluginDir: this.#options.pluginDir, claudeServers, ...(connectors.length ? { connectors } : {}) }
				: { codexServers, codexAllowed: codexNames, ...(form === "resume" ? { conversation: session.codexThreadId } : {}) }),
		};
		// A closed session's last events and exit aren't forwarded: a resume may already own its id.
		const current = () => this.#sessions.get(session.id) === session;
		const onEvent = (event: ChatEvent) => {
			// M9c: Lokkit's own message to Home: its notice stands in for the user row the driver echoes.
			if (event.type === "user" && session.muteUser) {
				session.muteUser = false;
				return;
			}
			// Codex names its thread when the driver opens it. The first name is kept: Resume continues that thread.
			// The agent's model list: kept for set-model's checks and saved for Build approval.
			const idleFrom = session.status;
			let turnOver = false;
			if (event.type === "status" && current()) {
				const before = session.status;
				session.status = event.status;
				const inTurn = (before === "working" || before === "waiting") && !session.turnEnded;
				session.turnEnded = event.turnEnded === true;
				// L24: its agent's turn ended, by itself or with its process: activity, saved once per turn, never per delta.
				if (inTurn && (session.turnEnded || (event.status !== "working" && event.status !== "waiting"))) {
					session.activeAt = new Date().toISOString();
					turnOver = true;
				}
				// M9b: a planner's question, or its turn's end. Starting to idle is the launch, not a reply,
				// and a turn the user stopped ends without one.
				// M11c: the command's row has ended and a message held behind it started: that turn's end is its own.
				if (session.commanding === "ended" && event.status === "working") {
					session.commanding = undefined;
					session.stopping = false;
				}
				const stopped = (session.stopping || session.commanding !== undefined) && event.status !== "working" && event.status !== "waiting";
				if (stopped) {
					session.stopping = false;
					session.commanding = undefined;
				}
				const kind = session.mode !== "plan" ? undefined
					: event.status === "waiting" && before !== "waiting" ? "asks"
					: event.status === "idle" && (before === "working" || before === "waiting") && !stopped ? "replied"
					: undefined;
				if (kind) {
					try {
						events.planner?.(session.owner, session.project, kind);
					} catch (error) {
						console.error(`lokkit: couldn't report a planner's state: ${error instanceof Error ? error.message : String(error)}`);
					}
				}
			}
			// Told once while any waits: two at once are one thing to look at.
			if (event.type === "email" && current() && ![...session.emails.values()].includes("waiting")) this.#approval(session);
			if (event.type === "command" && current()) {
				session.commandRow = event.state === "running" ? event : undefined;
				if (event.state !== "running" && session.commanding) session.commanding = "ended";
			}
			if (event.type === "models" && current()) {
				session.models = event.models;
				try {
					this.#options.saveModels?.(session.cli, event.models, session.project);
				} catch (error) {
					console.error(`lokkit: couldn't save a model list: ${error instanceof Error ? error.message : String(error)}`);
				}
			}
			if (event.type === "conversation" && session.cli === "codex" && !session.codexThreadId) {
				session.codexThreadId = event.id.toLowerCase();
				if (session.messaged) this.#saveThread(session);
			}
			if (session.restarting && event.type === "status") session.stopped = event.error ?? session.stopped;
			else this.#deliver(session, event);
			if (event.type === "status" && session.mode === "home" && !this.#inTurn(session)) this.#advance(session.project, session);
			if (event.type === "status" && current() && event.status === "idle" && (idleFrom === "working" || idleFrom === "waiting" || session.resumed)) {
				session.resumed = false;
				// Its turn comes first: an order due is looked at again at the next idle.
				if (!this.#tell(session)) try {
					events.idle?.(session.owner, session.project, session.id, session.mode);
				} catch (error) {
					console.error(`lokkit: couldn't report an idle session: ${error instanceof Error ? error.message : String(error)}`);
				}
			} else if (event.type === "status" && event.status === "idle") this.#free(session);
			// Last: a save has the orders looked at. What that asks this conversation next isn't what the turn that ended here left undecided.
			if (turnOver && session.messaged) this.#saveThread(session);
		};
		const driver = (this.#options.drivers ?? DRIVERS)[session.cli](input, onEvent, (name, now) => {
			if (!current() || !(on.includes(name) || connectors.some((c) => c.name === name))) return;
			if (now === "failed") trouble.set(name, "start");
			else trouble.delete(name);
			session.failed[now === "failed" ? "add" : "delete"](name);
			// A session older than a change to its servers, or than a sign-in, says nothing of how they are now.
			if (now === "failed" || !on.includes(name) || this.#serversOn(session).key !== key) return;
			this.#options.serverHeard?.(name, session.cli, now === "signIn");
			if (now === "signIn") this.#needsSignIn(session, name);
		}, () => {
			if (session.driver === driver) session.summary = undefined;
		});
		session.driver = driver;
		session.gone = false;
		session.servers = key;
		this.#tokens.set(token, session);
		// Every Build launch comes through here, so the window learns it's running at once (row 64).
		if (session.build) {
			try {
				events.buildStarted?.(session.owner, session.project, session.build.id);
			} catch {
				// Telling the windows is main's job; a failure there never ends the session.
			}
		}
		session.ended = false;
		session.exited = driver.exited.then(() => {
			this.#tokens.delete(token);
			if (session.restarting) {
				session.gone = true;
				return;
			}
			if (session.driver === driver) {
				session.driver = undefined;
				session.ended = true;
				session.summary = undefined;
				this.#dropConnections(session);
				this.#dropSplit(session);
				this.#dropSwitch(session);
				this.#advance(session.project, session);
			}
			// The thread is saved before `exited` resolves, so quitting waits for it.
			if (session.messaged) this.#saveThread(session);
			if (current()) {
				try {
					events.exit(session.owner, session.id, driver.exitCode);
				} catch {
					// main's job
				}
			}
			this.#buildEnded(session);
			if (current()) this.#buildStopped(session);
		});
	}

	#saveThread(session: Session): void {
		try {
			this.#options.events.thread(session.owner, session.project, threadOf(session));
		} catch {
			// Saving is main's job; a failure there never ends the session.
		}
	}

	#buildStopped(session: Session): void {
		if (!session.build) return;
		try {
			this.#options.events.buildStopped?.(session.owner, session.project, session.build.id);
		} catch {
			// Notifying is main's job; a failure there changes nothing here.
		}
	}

	#buildEnded(session: Session): void {
		if (!session.build) return;
		try {
			this.#options.events.buildEnded?.(session.owner, session.project, session.build.id);
		} catch {
			// Telling the windows is main's job; a failure there changes nothing here.
		}
	}

	// SIGHUP to the agent's process group (it leads its own: the drivers spawn it detached), and the
	// driver closes its end; SIGKILL if it is still running after the grace period. The session's
	// other processes, found by descent or by their tag, get the same signals, and SIGKILL once the
	// agent has exited (review F5, live check RF7). macOS hides the environment of Apple's own
	// programs (/usr/bin/perl, /bin/sh), so one that both detached and lost its parent carries no tag
	// Lokkit can read. Row 37: such a process is still ended when its cwd is inside the session's own
	// Build worktree (cwdOrphans), or a large feature's folder once no other planner runs there: the others' orphans
	// aren't this one's to end. ponytail: one that changed its cwd out of that folder
	// still escapes (traps). The groups and pids are recorded before SIGHUP, so one reused within the
	// grace period would get the SIGKILL: improbable, since pids would have to wrap around first.
	async #terminate(session: Session): Promise<void> {
		const driver = session.driver;
		if (!driver || session.gone) return;
		const pid = driver.pid;
		if (pid === undefined) {
			await driver.close().catch(() => {});
			await session.exited;
			return;
		}
		const own = sweeps(session, [...this.#sessions.values()].filter((s) => s !== session && s.driver));
		const procs = await sessionProcesses(pid, `${SESSION_TAG}=${session.id}`, own === undefined ? undefined : { folder: own, project: session.project });
		const groups = new Set(procs.filter((p) => !p.alone).map((p) => p.pgid).filter((g) => g !== pid));
		const lone = procs.filter((p) => p.alone).map((p) => p.pid);
		signalGroup(pid, "SIGHUP");
		for (const group of groups) killGroup(group, "SIGHUP");
		for (const one of lone) killPid(one, "SIGHUP");
		void driver.close().catch(() => {});
		const timer = setTimeout(() => signalGroup(pid, "SIGKILL"), this.#options.killGraceMs ?? 3000);
		await session.exited;
		clearTimeout(timer);
		for (const group of [pid, ...groups]) killGroup(group, "SIGKILL");
		for (const one of lone) killPid(one, "SIGKILL");
	}
}

/** L19: Lokkit's own fixed message to a running session: not the user's reply to an open question. */
const FIXED: SendExtras = { attachments: [], images: [], note: "", fixed: true };

/**
 * L3: a row that appears while the agent writes a reply comes after that reply, but the log gets the row first and
 * the reply's text when it's whole. So the text says which row it goes before. Nothing waits: the row is logged at once.
 */
function placed(session: Session, event: ChatEvent): ChatEvent {
	const { writing, asked, emails } = session;
	switch (event.type) {
		case "delta":
			if (!writing.has(event.id)) writing.set(event.id, undefined);
			return event;
		case "text": {
			const before = writing.get(event.id);
			writing.delete(event.id);
			return before === undefined ? event : { ...event, before };
		}
		case "status":
			// No turn runs: a reply cut off by a Stop never gets its text.
			if (event.status !== "working" && event.status !== "waiting") writing.clear();
			return event;
		case "settled":
			asked.delete(event.id);
			return event;
		case "question":
			asked.add(event.id);
			break;
		case "emailed":
			if (event.state === "sending") emails.set(event.id, "sending");
			else emails.delete(event.id);
			return event;
		case "email":
			emails.set(event.id, "waiting");
			break;
		case "signIn":
			if (event.state === "signedIn") return event;
			break;
		case "switchAsk":
			// Other open work on the card that is there already.
			if (session.switchCard?.id === event.id) return event;
			break;
		case "connections":
		case "connectionsRefused":
		case "split":
		case "pullFix":
		case "user":
		case "notice":
		case "proposal":
			break;
		default:
			return event;
	}
	for (const [id, before] of writing) if (before === undefined) writing.set(id, event.id);
	return event;
}

function newSession(base: Pick<Session, "id" | "owner" | "cli" | "mode" | "project" | "createdAt">): Session {
	return { ...base, activeAt: base.createdAt, bin: "", version: null, claudeSessionId: undefined, codexThreadId: undefined, driver: undefined, exited: Promise.resolve(), messaged: false, build: undefined, feature: undefined, held: undefined, sending: undefined, skillGrants: new Map(), logStopped: false, models: undefined, model: undefined, effort: undefined, status: "starting", turnEnded: false, handoff: undefined, ended: false, startedFrom: undefined, branch: undefined, userTurns: 0, handoffTurn: -1, stopping: false, lokkitTurn: -1, muteUser: false, orderTurn: -1, severalTurn: -1, named: [], messageText: "", connectionTurn: -1, gitTurns: new Map(), switchCard: undefined, connectionRefused: "", split: undefined, proposed: undefined, telling: undefined, signIns: new Map(), signInsTold: new Set(), signInsLater: new Set(), signInCard: undefined, signInsOnCard: new Set(), said: "", handedTo: undefined, resumed: false, writing: new Map(), asked: new Set(), emails: new Map(), failed: new Set(), restarting: false, gone: false, unwakeable: new Set(), summary: undefined };
}

/**
 * The relay's environment. It runs on Electron's own Node. The token appears only in the agent's
 * MCP configuration and the relay's environment, never in the agent's own environment.
 */
function relayEnv(socket: string, token: string): Record<string, string> {
	return { ELECTRON_RUN_AS_NODE: "1", LOKKIT_SOCKET: socket, LOKKIT_TOKEN: token };
}

/** A switch's card as the window gets it, or null when it can't be shown as it is. Titles are agent text: what can't be seen in one is shown as its code. */
function switchEvent(id: string, { request, work, along }: HeldSwitch): Extract<ChatEvent, { type: "switchAsk" }> | null {
	const event = chatEvent({ type: "switchAsk", id, from: request.from, to: request.to, isNew: request.how === "new", work: work.map((row) => ({ ...row, title: seen(plain(row.title)) })), along });
	return event?.type === "switchAsk" ? event : null;
}

const GIT_ASKS: Readonly<Record<GitAsk, string>> = { switch: "a switch", create: "a new branch", commit: "a commit", pull: "a pull", push: "a push", fixed: "a finished merge" };
const ORDER_UNTOLD = "Lokkit couldn't tell the conversation about your order.";
const WORK_UNTOLD = "Lokkit couldn't tell the conversation what changed in its work. Ask it what's open.";
const ONLY_CONVERSATIONS = "Only a conversation can start here. A Build starts when you approve its plan.";

/** Orders: a message as one line of at most MAX_ORDER_SAID characters, cut visibly; control characters become spaces. */
function saidLine(text: string): string {
	const line = text.replace(/[\p{Cc}\u2028\u2029\s]+/gu, " ").trim().toWellFormed();
	return line.length <= MAX_ORDER_SAID ? line : `${line.slice(0, MAX_ORDER_SAID - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** Where a session runs: its project, its Build's worktree, or the folder of the large feature it plans a piece of. */
function folder(session: Session): string {
	return session.build?.worktree ?? session.feature?.worktree ?? session.project;
}

/** The folder of its own whose orphans a session ends as it closes: its Build's worktree, or a large feature's folder if none of the `others` runs there. */
export const sweeps = (session: Pick<Session, "build" | "feature">, others: readonly Pick<Session, "feature">[]): string | undefined =>
	session.build?.worktree ?? (others.some((s) => s.feature?.id === session.feature?.id) ? undefined : session.feature?.worktree);

/** The session's thread as it is saved. */
function threadOf(session: Session): ThreadInfo {
	return {
		...(session.title ? { title: session.title } : {}),
		...(session.startedBy ? { startedBy: session.startedBy } : {}),
		id: session.id, cli: session.cli, mode: session.mode, createdAt: session.createdAt, lastActiveAt: session.activeAt,
		...(session.build ? { build: session.build.id } : {}),
		// Until the handoff is sent, the agent's own conversation is empty: the thread resumes from its log.
		...(session.claudeSessionId && session.handoff === undefined ? { claudeSessionId: session.claudeSessionId } : {}),
		...(session.codexThreadId && session.handoff === undefined ? { codexThreadId: session.codexThreadId } : {}),
		...(session.model !== undefined ? { model: session.model } : {}),
		...(session.effort !== undefined ? { effort: session.effort } : {}),
		...(session.branch !== undefined ? { branch: session.branch } : {}),
	};
}

function info(session: Session): SessionInfo {
	return {
		...(session.startedBy ? { startedBy: session.startedBy } : {}),
		id: session.id, cli: session.cli, mode: session.mode, version: session.version, expectedVersion: EXPECTED_VERSIONS[session.cli],
		...(session.model !== undefined ? { model: session.model } : {}), ...(session.effort !== undefined ? { effort: session.effort } : {}),
	};
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
	try {
		process.kill(-pid, signal); // the agent leads its own process group (spawned detached)
	} catch {
		try {
			process.kill(pid, signal);
		} catch {
			// already gone
		}
	}
}

/** Set in each CLI's environment; its child processes inherit it. */
const SESSION_TAG = "LOKKIT_SESSION";
/** The most tagged processes outside the CLI's tree that close checks, two `ps` runs each. */
const MAX_TAGGED = 64;

/** `alone`: signal this process only, not its group, which it doesn't lead (row 37). */
type Proc = { pid: number; pgid: number; alone?: boolean };
/** One `ps` line: numbers only. `elapsed` is seconds since the process started. */
export type TreeProc = { pid: number; ppid: number; pgid: number; elapsed: number };

/**
 * A session's processes: every process below `pid`, up to MAX_TAGGED others whose environment
 * carries `tag`, orphans included, and, with `own`, up to MAX_TAGGED orphans whose cwd is in the
 * session's own folder (cwdOrphans). The tree and the tag scan fail independently, so one failing
 * still leaves the other. Environments and cwds are matched in memory, never stored or logged.
 * ponytail: past MAX_TAGGED, tagged orphans escape, still inside the CLI's sandbox.
 */
async function sessionProcesses(pid: number, tag: string, own?: { folder: string; project: string }): Promise<Proc[]> {
	const [tree, candidates] = await Promise.all([processTree(), tagCandidates(tag)]);
	const children = new Map<number, Proc[]>();
	for (const p of tree) children.set(p.ppid, [...(children.get(p.ppid) ?? []), { pid: p.pid, pgid: p.pgid }]);
	const found = new Map<number, Proc>();
	for (const queue = [pid]; queue.length;) {
		for (const c of children.get(queue.shift()!) ?? []) {
			found.set(c.pid, c);
			queue.push(c.pid);
		}
	}
	for (const candidate of candidates.filter((p) => p !== pid && !found.has(p)).slice(0, MAX_TAGGED)) {
		const pgid = await taggedGroup(candidate, tag);
		if (pgid !== undefined) found.set(candidate, { pid: candidate, pgid });
	}
	if (own) for (const orphan of await cwdOrphans(tree, pid, new Set(found.keys()), own.folder, own.project, lsofCwd)) found.set(orphan.pid, orphan);
	return [...found.values()];
}

/**
 * Row 37: the detached orphans of the session whose CLI is `cli`, found by their cwd. A process is
 * one only if all of these hold (ADR-0003, ADR-0016: Lokkit ends only its own sessions' processes):
 * its parent is launchd (pid 1); it started no earlier than the CLI (to the second); its cwd is
 * `folder`, the session's own Build worktree, or inside it, and never in `project`; and
 * it isn't in `known`, the tree and the tag. At most MAX_TAGGED candidates, one `cwdOf` each. Its
 * group is signalled only when it leads it; else it alone is.
 */
export async function cwdOrphans(tree: readonly TreeProc[], cli: number, known: ReadonlySet<number>, folder: string, project: string, cwdOf: (pid: number) => Promise<string>): Promise<Proc[]> {
	if (isInside(folder, project) || isInside(project, folder)) return [];
	const started = tree.find((p) => p.pid === cli)?.elapsed;
	if (started === undefined) return [];
	const candidates = tree.filter((p) => p.ppid === 1 && p.pid !== cli && !known.has(p.pid) && p.elapsed <= started).slice(0, MAX_TAGGED);
	const found: Proc[] = [];
	for (const p of candidates) {
		const cwd = parseCwd(await cwdOf(p.pid).catch(() => ""), p.pid);
		if (cwd !== undefined && isInside(cwd, folder) && !isInside(cwd, project)) found.push({ pid: p.pid, pgid: p.pgid, ...(p.pgid === p.pid ? {} : { alone: true }) });
	}
	return found;
}

/**
 * The cwd in `lsof -a -d cwd -p <pid> -Fn` output, only when it's exactly that pid's three lines:
 * `p<pid>`, `fcwd`, `n<path>`. A path holding a newline gives more lines, so it can't fake another
 * process's; such output is skipped.
 */
export function parseCwd(output: string, pid: number): string | undefined {
	const lines = output.replace(/\n$/, "").split("\n");
	if (lines.length !== 3 || lines[0] !== `p${pid}` || lines[1] !== "fcwd" || !lines[2]!.startsWith("n/")) return undefined;
	return lines[2]!.slice(1);
}

/** A process's cwd as lsof reports it, or "" if lsof fails or takes over 5 s: the candidate is skipped. */
async function lsofCwd(pid: number): Promise<string> {
	try {
		return (await run("/usr/sbin/lsof", ["-a", "-d", "cwd", "-p", String(pid), "-Fn"], { timeout: 5_000, maxBuffer: 1 << 20 })).stdout;
	} catch {
		return "";
	}
}

/** Every process's pid, parent, group and elapsed time: numbers only, so no process's own text can fake a line. */
async function processTree(): Promise<TreeProc[]> {
	return parseTree(await ps(["-A", "-o", "pid=,ppid=,pgid=,etime="], 8 << 20));
}

/**
 * The pids below `pid` that aren't the CLI's own helpers, from one `ps`. A helper is a process whose
 * executable is in the same folder as `pid`'s: Codex starts `codex-code-mode-host` there mid-turn,
 * and ending it breaks Codex's next call ("connection reset", MF-M7-1). A helper's own children are
 * spared with it. Throws when `ps` gave nothing, so no caller takes that for "none".
 */
export async function commandsBelow(pid: number): Promise<number[]> {
	const rows = parseCommands(await ps(["-A", "-o", "pid=,ppid=,comm="], 8 << 20));
	if (rows.length === 0) throw new Error("ps listed no processes");
	return commandsIn(rows, pid);
}

/** `ps -o pid=,ppid=,comm=` lines; `comm` is the executable's path, spaces included. */
export function parseCommands(output: string): { pid: number; ppid: number; command: string }[] {
	return output.split("\n").flatMap((line) => {
		const match = /^\s*(\d+)\s+(\d+)\s(.+)$/.exec(line);
		return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3]!.trim() }] : [];
	});
}

/** commandsBelow over rows already read. */
export function commandsIn(rows: readonly { pid: number; ppid: number; command: string }[], pid: number): number[] {
	const own = rows.find((r) => r.pid === pid)?.command;
	const folder = own === undefined ? undefined : own.slice(0, own.lastIndexOf("/") + 1);
	const helper = (command: string) => folder !== undefined && folder !== "" && command.startsWith(folder) && !command.slice(folder.length).includes("/");
	const children = new Map<number, typeof rows[number][]>();
	for (const r of rows) children.set(r.ppid, [...(children.get(r.ppid) ?? []), r]);
	const found: number[] = [];
	for (const queue = [pid]; queue.length;) {
		for (const c of children.get(queue.shift()!) ?? []) {
			if (helper(c.command)) continue;
			found.push(c.pid);
			queue.push(c.pid);
		}
	}
	return found;
}

/**
 * SIGTERM to each pid, then SIGKILL to each after `graceMs` (MF-M7-1: what a stopped Codex turn
 * started). One pid at a time: Codex may run a command in the app-server's own group. A pid reused
 * within the grace period would get the SIGKILL: improbable, as for #terminate.
 */
export function endProcesses(pids: readonly number[], graceMs = 3000): void {
	if (pids.length === 0) return;
	for (const pid of pids) killPid(pid, "SIGTERM");
	setTimeout(() => {
		for (const pid of pids) killPid(pid, "SIGKILL");
	}, graceMs).unref();
}

/** `ps -o pid=,ppid=,pgid=,etime=` lines; `etime` is `[[dd-]hh:]mm:ss`. Any other line is dropped. */
export function parseTree(output: string): TreeProc[] {
	return output.split("\n").flatMap((line) => {
		const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*$/.exec(line);
		if (!match) return [];
		const [days, hours, minutes, seconds] = [match[4], match[5], match[6], match[7]].map((n) => Number(n ?? 0));
		return [{ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), elapsed: ((days! * 24 + hours!) * 60 + minutes!) * 60 + seconds! }];
	});
}

/**
 * Pids whose `ps -E` line mentions `tag`. A process's arguments or environment may hold a newline
 * that fakes another process's line here, so `taggedGroup` checks each pid again on its own.
 */
async function tagCandidates(tag: string): Promise<number[]> {
	return (await ps(["-A", "-E", "-ww", "-o", "pid=,command="], 64 << 20)).split("\n").flatMap((line) => {
		const match = /^\s*(\d+)\s(.*)$/.exec(line);
		return match && ` ${match[2]} `.includes(` ${tag} `) ? [Number(match[1])] : [];
	});
}

/**
 * The process group of `pid` if its environment, not just its arguments, carries `tag`. `ps -E`
 * prints the arguments, then the environment, so the environment is what follows the plain line.
 */
async function taggedGroup(pid: number, tag: string): Promise<number | undefined> {
	const fields = ["-ww", "-o", "pgid=,command=", "-p", String(pid)];
	const [plain, withEnv] = (await Promise.all([ps(fields, 1 << 20), ps(["-E", ...fields], 1 << 20)])).map((out) => out.replace(/\n$/, ""));
	const group = /^\s*(\d+)\s/.exec(withEnv);
	if (!plain || !group || !withEnv.startsWith(plain)) return undefined;
	return ` ${withEnv.slice(plain.length)} `.includes(` ${tag} `) ? Number(group[1]) : undefined;
}

/**
 * The packaged app's PATH, read at start (M6) and on Check again for an agent that isn't found: `<shell> -lic` prints a marked line with $PATH,
 * with stdin closed and only HOME, USER and SHELL in its environment. Past `timeoutMs` its process
 * group is ended. It never throws: a failure gives the reason, and the app keeps the PATH it has.
 */
export function readLoginPath(shell: string, env: Readonly<Record<string, string | undefined>>, timeoutMs = LOGIN_PATH_TIMEOUT_MS): Promise<{ path: string } | { error: string }> {
	return new Promise((resolve) => {
		let out = "";
		let settled = false;
		const done = (result: { path: string } | { error: string }) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};
		const minimal = Object.fromEntries((["HOME", "USER", "SHELL"] as const).flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]!]])));
		let child: ReturnType<typeof spawn>;
		try {
			child = spawn(shell, ["-lic", LOGIN_PATH_SCRIPT], { env: minimal, stdio: ["ignore", "pipe", "ignore"], detached: true });
		} catch (error) {
			return resolve({ error: `couldn't start ${shell}: ${message(error)}` });
		}
		const timer = setTimeout(() => {
			if (child.pid !== undefined) killGroup(child.pid, "SIGKILL");
			done({ error: `${shell} took over ${timeoutMs / 1000} s` });
		}, timeoutMs);
		child.stdout!.setEncoding("utf8");
		child.stdout!.on("data", (data: string) => {
			if (out.length < 1 << 20) out += data;
		});
		child.on("error", (error) => done({ error: `couldn't start ${shell}: ${message(error)}` }));
		child.on("close", (code) => {
			const parsed = parseLoginPath(out);
			done("path" in parsed || code === 0 ? parsed : { error: `${shell} exited with code ${code}` });
		});
	});
}

/** `ps`'s output, or "" if it fails: the group signals still apply. */
async function ps(args: string[], maxBuffer: number): Promise<string> {
	try {
		return (await run("/bin/ps", args, { timeout: 5_000, maxBuffer })).stdout;
	} catch {
		return "";
	}
}

/** Row 37: one process that doesn't lead its group. Never pid 0 or 1. */
function killPid(pid: number, signal: NodeJS.Signals): void {
	if (!Number.isInteger(pid) || pid <= 1) return;
	try {
		process.kill(pid, signal);
	} catch {
		// it's gone
	}
}

/**
 * Signals a whole process group, never a lone PID that may have been reused. Never group 0 or 1:
 * kill(-1) would signal every process the user owns.
 */
export function killGroup(group: number, signal: NodeJS.Signals): void {
	if (!Number.isInteger(group) || group <= 1) return;
	try {
		process.kill(-group, signal);
	} catch {
		// the group is gone
	}
}


/** The CLI reported it isn't signed in: nothing was started. */
class SignedOut extends Error {
	constructor(cli: Cli) {
		super(`Not signed in to ${CLI_NAMES[cli]}.`);
	}
}

/** A launch that failed, as a result: a signed-out CLI says so, so the window can offer its login. */
function failure(error: unknown): SessionResult {
	return { ok: false, error: message(error), ...(error instanceof SignedOut ? { signedOut: true } : {}) };
}

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** The CLI's version, or null. A mismatch or an unreadable version warns; it never blocks. */
async function readVersion(bin: string, env: Readonly<Record<string, string | undefined>>, timeout = 30_000): Promise<string | null> {
	try {
		const { stdout, stderr } = await run(bin, ["--version"], { env: childEnv(env), timeout, maxBuffer: 1 << 20 });
		return parseVersion(stdout) ?? parseVersion(stderr);
	} catch {
		return null;
	}
}

// Run from the project folder, so a project-level `.codex/config.toml` there is included.
/**
 * `codex mcp list --json` run in `cwd`: every name, for the disable list (a bad one refuses the
 * launch), and the full entries, for the allowlist (row 43). From a project folder it includes that
 * project's Codex config; from Lokkit's run folder, only the user's own.
 */
async function listCodexServers(bin: string, cwd: string, env: Readonly<Record<string, string | undefined>>): Promise<{ names: string[]; entries: CodexServer[] }> {
	let stdout: string;
	try {
		({ stdout } = await run(bin, ["--disable", "plugins", "--disable", "apps", "mcp", "list", "--json"], {
			cwd, env: childEnv(env), timeout: 60_000, maxBuffer: 4 << 20,
		}));
	} catch {
		throw new Error("`codex mcp list --json` failed, so Lokkit can't turn off your Codex MCP servers. Not launching.");
	}
	return { names: parseCodexServers(stdout), entries: parseCodexEntries(stdout) };
}

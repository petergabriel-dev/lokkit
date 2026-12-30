// The project store: saved plans, threads, notes and Builds, in the app's own data folder (M3, M4a; open decision
// (a)). Only the main process writes it, through this class; agents reach it only through the MCP
// tools (invariant 1). No Electron, so tests run it under plain Node. Calls are synchronous: the main
// process is the only writer, so one call finishes before the next starts.
//
// <root>/<first 32 hex of sha256(project path)>/
//   project.json   { version, path }
//   state.json     { version, threads, plans, notes, builds, setupCommand?, testCommand?, mcpAllowlist?, connectors?, defaults?, offers?, orders?, groups?, fixes? }, replaced atomically
//   plans/<id>.md  each plan body, written once and never changed (invariant 9)
//   conversations/<thread>.jsonl   each conversation's log, one chat event per line, appended (M8b)
// <root>/models.json   { version, claude?, codex? }: each agent's last reported model list (M8b)
// <root>/settings.json { version, appearance?, keepAwake?, quiet? }: the whole app's settings (ADR-0043)
// <root>/last.json     { version, path }: the project Lokkit reopens at launch
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, closeSync, constants, copyFileSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { applyEdits, carryOver, checkPlan, type PlanEdit, type PlanTask } from "./plans.ts";
import type { NotifyKind } from "./notify.ts";
import { AWAY_MINUTES, conversationName, isAwayMinutes } from "../renderer/labels.ts";
import { MAX_LISTED } from "./git.ts";
import { chatEvent, EFFORT, FEATURE_BRANCH, FIX_CARD, FIX_ID, GROUP_ID, isAfter, isAppSetting, isServerList, isConnectorList, isLogged, isMcpAllowlist, isModelList, MAX_FEATURE_TITLE, MAX_PIECE_LINE, MAX_PIECE_TITLE, MIN_PIECES, MAX_HOLD_ANSWER, MAX_MCP_ALLOWLIST, MAX_PIECES, MODEL_ID, ORDER_ID, PART_LIMITS, START_SETTINGS, type AddedServer, type AppSetting, type AppSettings, type AppSettingsView, type BuildView, type ChatEvent, type Connector, type LoggedEvent, type MessagePart, type ModelOption, type ObjectKind, type ObjectSnapshot } from "./policy.ts";

/**
 * state.json's version. Version 1 (M3) had no Builds; version 2 had no Code threads and no
 * model choices; version 3 had no Home threads and no defaults (M9a). Each is read as version 4
 * and written back as 4. An app before M9a refuses version 4 whole, so it never drops what it can't read.
 * Version 5 (M10a) added a planner's conversation (startedBy). Version 6 (M10c) added the commit offers.
 * Version 7 (Orders, ADR-0042) adds the orders; an older file is read as 7 with none, and an app before
 * Orders refuses version 7 whole. Version 8 (Settings) adds the test command and the connectors; an older
 * file is read as 8 with neither. Version 9 (ADR-0047) adds what each conversation was told of its work; an
 * older file is read as 9 with everything finished or stuck in it told already (seedTold). Version 10 (ADR-0048)
 * adds a Build's updates and what the conversation sent back; an older file is read as 10 with none. Version 11
 * (ADR-0049) adds the groups, orders for several pieces of work; an older file is read as 11 with none. Version 12
 * (ADR-0050) adds large features: a group with a branch of its own; an older file is read as 12 with none. Version 13
 * (ADR-0052) adds the branch a single order was given on; an older file is read as 13 with none. Version 14
 * (ADR-0053) adds the branch the project folder was on at a thread's last message; an older file is read as 14 with none. Version 15
 * (ADR-0055) adds the clashing pulls that conversations merge; an older file is read as 15 with none.
 */
export const STATE_VERSION = 15;
/** models.json's version. */
const MODELS_VERSION = 1;
/** settings.json's version. */
const SETTINGS_VERSION = 1;
const SETTINGS_UNREAD = "Lokkit couldn't read your settings, so it's using the start values. Your next change replaces the file.";
/** last.json's version. */
const LAST_VERSION = 1;
/** The open screen's list: this many projects, each with this many conversations. */
const MAX_RECENT_PROJECTS = 6;
const MAX_RECENT_CONVERSATIONS = 3;
/** A conversation's log stops growing here (Section 1 of the M8b plan). */
export const MAX_CONVERSATION_BYTES = 64 * 1024 * 1024;
/** appendConversation's refusal once a log is full. */
export const LOG_FULL = "This conversation's log is full, so Lokkit no longer saves it.";
/** project.json's version, which hasn't changed. */
const PROJECT_VERSION = 1;
export const MAX_PLANS = 2000;
export const MAX_BUILDS = 2000;
/** The setup command's and the test command's limit. */
export const MAX_SETUP_COMMAND = 2000;
export const MAX_CHANGE_NOTE = 2000;
export const MAX_NEEDS_USER = 200;
export const MAX_SUMMARY = 200;
export const MAX_NOTES = 5000;
export const MAX_NOTES_PER_CALL = 20;
export const MAX_NOTE_CHARS = 1000;
export const MAX_THREAD_TITLE = 80;
/** A plan change's reason: one line. */
export const MAX_PLAN_CHANGE_REASON = 200;
/** A plan change's proposal: what the Build agent says should change. */
export const MAX_PLAN_CHANGE_PROPOSAL = 8000;
export const PLAN_CHANGE_WAITING = "A plan change is waiting for the user's decision.";
/** Commit offers (M10c, ADR-0032): files per offer, bytes per path, characters per message, offers kept per project. */
export const MAX_OFFER_FILES = 100;
export const MAX_OFFER_PATH_BYTES = 4096;
export const MAX_OFFER_MESSAGE = 2000;
export const MAX_OFFERS = 500;
/** Clashing pulls (ADR-0055): the ended ones kept per project, and the files of one. */
export const MAX_FIXES = 20;
export const MAX_FIX_FILES = 2000;
/** Orders (ADR-0042): open orders per project (D9), orders kept per project, and the characters of `said` and `reason`. */
export const MAX_OPEN_ORDERS = 50;
export const MAX_ORDERS = 500;
export const MAX_ORDER_SAID = 200;
export const MAX_ORDER_REASON = 200;
/** Groups (ADR-0049): pieces in one, groups kept per project, and the characters of what a piece and its hold say. */
export { MAX_FEATURE_TITLE, MAX_HOLD_ANSWER, MAX_PIECE_LINE, MAX_PIECE_TITLE, MAX_PIECES, MIN_PIECES };
export const MAX_GROUPS = 50;
export const MAX_HOLD_REASON = 200;
export const MAX_HOLD_QUESTION = 500;
export const MAX_HOLD_OPTIONS = 4;
export const MAX_OPTION_LABEL = 80;
export const MAX_OPTION_NOTE = 200;
export const PLAN_CLEARED = "The plan was cleared";
/** What Lokkit asks about a discarded piece of a large feature (ADR-0050), and its two answers. */
export const BUILD_DISCARDED = "You discarded its Build";
export const FINISH_WITHOUT = "Finish without it";
export const BUILD_AGAIN = "Build it again";
/** An update of a Build (ADR-0048): conflicting files at most, and how often one order's fix may be sent back. */
export const MAX_UPDATE_FILES = 500;
export const MAX_SENT_BACK = 2;
export const UPDATE_WAITING = "Lokkit is bringing this Build up to date, so its plan can't change now. If the two sides can't both be right, call needs_user and say why.";
export const REOPENED_PLAN = "This Build is already merged and is only open again for a fix, so its plan can't change. If the fix needs another plan, call needs_user and say why.";

export type PlanStatus = "draft" | "active" | "completed" | "cleared";
export type BuildStatus = "active" | "merged" | "discarded";
type Cli = "claude" | "codex";
export const NOTE_TYPES = ["requirement", "decision", "constraint", "question", "preference", "implementation", "lesson"] as const;
export type NoteType = (typeof NOTE_TYPES)[number];

export interface PlanRecord {
	id: string;
	/** The thread (Lokkit session id) that saved it. */
	thread: string;
	title: string;
	status: PlanStatus;
	sha256: string;
	bytes: number;
	taskCount: number;
	createdAt: string;
	/** The plan this one revises, named by the agent. */
	basedOn?: string;
	/** The later save from the same thread that replaced this draft. */
	replacedBy?: string;
	/**
	 * The planner or the user asked for this draft to be built. Nothing starts until the user approves.
	 * M8c: the planner may suggest a model and effort, checked against the agent's saved list; they
	 * only prefill the selects beside Approve Build.
	 */
	buildRequest?: { cli: Cli; at: string; model?: string; effort?: string };
	/** ADR-0047: this plan's id, once its conversation was told it was saved (or never needs to be). Never leaves the server. */
	told?: string;
}

export interface ThreadRecord {
	startedBy?: string;
	id: string;
	cli: Cli;
	mode: "discuss" | "plan" | "build" | "code" | "home";
	/** A Build thread's Build. Set with mode "build", by createBuild only. */
	build?: string;
	title?: string;
	createdAt: string;
	lastActiveAt: string;
	claudeSessionId?: string;
	codexThreadId?: string;
	/** The model and effort the user chose for this conversation, from its agent's reported list (M8b). */
	model?: string;
	effort?: string;
	/** The branch the project folder was on at its last message, null for none (ADR-0053). Absent while that isn't known, and for a Build. */
	branch?: string | null;
}

export interface NoteRecord {
	id: string;
	thread: string;
	type: NoteType;
	text: string;
	createdAt: string;
}

/** One approved plan being built in its own worktree, on its own branch (ADR-0004, ADR-0016). */
export interface BuildRecord {
	/** `b-<12 hex>`. */
	id: string;
	plan: string;
	/** The Build's own thread: its one writer session (invariant 5). */
	thread: string;
	cli: Cli;
	status: BuildStatus;
	baseBranch: string;
	/** The commit the Build's branch started from. */
	baseSha: string;
	/** `lokkit/<id>`. */
	branch: string;
	worktree: string;
	/** The worktree's git directory, recorded before any agent ran there. */
	gitDir: string;
	createdAt: string;
	/** One per task Lokkit committed, in the tracker's order. `unverified`: its summary began "unverified:" (ADR-0042). */
	ticks: { task: string; commit: string; at: string; unverified?: true }[];
	/**
	 * Commits made after every task was done: changes the user or the conversation asked for, and updates (ADR-0048).
	 * `update`: the commit brought the Build up to date with `from`; `files` conflicted and `with` are the Builds on the
	 * other side, both empty when nothing did. `setupDue` until the project's setup command has finished after it. `branch`:
	 * where `from` is, when not on the Build's own base branch (ADR-0050). Where a merged Build was opened again, the entry's
	 * commit is `from` itself: its branch starts there anew.
	 */
	followUps: { commit: string; summary: string; at: string; unverified?: true; update?: { from: string; files: string[]; with: string[]; setupDue?: true; branch?: string } }[];
	/** Changes asked for at review, until the agent signals them done. `by`: the conversation sent a conflict's fix back; else the user asked. */
	pendingChange?: { note: string; at: string; by?: "conversation" };
	/**
	 * ADR-0048: `from`, a commit of the base branch, is being merged into this Build's branch. With no `files` and no
	 * `numbers` Lokkit itself is at it; else the Build's agent fixes them: files that conflict, and decision numbers both
	 * sides used. `with`: the Builds on the other side that touched them. `branch`: as on a finished one.
	 */
	pendingUpdate?: { from: string; files: string[]; numbers?: string[]; with: string[]; at: string; branch?: string };
	/** The agent stopped and is waiting for the user. `told`: its `at`, once the Build's conversation was told (ADR-0047). */
	needsUser?: { reason: string; at: string; told?: string };
	/**
	 * The Build's agent proposed a change to its plan (ADR-0018). While it waits, no task is ticked.
	 * `deliveredAt` is when the planner was reopened with it, `error` why that failed, and `revision`
	 * the planner's draft that would replace the Build's plan, once the user approves it. `told` as needsUser's.
	 */
	planChange?: { reason: string; proposal: string; at: string; deliveredAt?: string; error?: string; revision?: string; told?: string };
	/** ADR-0047: the finished commit the Build's conversation was last told of. It stays while a marker hides the finished Build. */
	told?: string;
	/** ADR-0047: the session ended by itself and left the Build paused. Each stop has its own id; any progress or restart removes it. */
	stopped?: { id: string; told?: string };
	/** How the project's setup command ended in this worktree. `exit` is null when it was killed. */
	setup?: { exit: number | null; timedOut: boolean; tail: string };
	mergedAt?: string;
	/** On an active Build (ADR-0050): it was merged into its feature's branch, and is open again to fix something. */
	mergeCommit?: string;
	/** The model and effort chosen at approval, from the agent's saved list (M8b). None means the agent's default. */
	model?: string;
	effort?: string;
}

export interface ProjectState {
	version: typeof STATE_VERSION;
	threads: ThreadRecord[];
	plans: PlanRecord[];
	notes: NoteRecord[];
	builds: BuildRecord[];
	/** Run in each new Build worktree. Set by the user in Lokkit only, and kept only here. */
	setupCommand?: string;
	/** Run in a Build's worktree before a merge ordered ahead. Set by the user in Lokkit only, and kept only here. */
	testCommand?: string;
	/** The claude.ai connectors this project's conversations may use. Set by the user in Lokkit only. */
	connectors?: Connector[];
	/**
	 * The user-level MCP servers this project's sessions may run, outside the sandbox, in every mode
	 * (row 43). Set by the user in Lokkit only, through actions.ts after a confirmation; sorted.
	 */
	mcpAllowlist?: string[];
	/** The agent, model and effort Home and a planner start with (M9a). Set by the user in Lokkit only, never by a tool. */
	defaults?: Defaults;
	/** M10c (ADR-0032): conversations' commit offers, oldest first. Absent means none. */
	offers?: OfferRecord[];
	/** Orders (ADR-0042): what the user ordered a conversation to build or merge, oldest first. Absent means none. */
	orders?: OrderRecord[];
	/** Groups (ADR-0049): orders for several pieces of work, oldest first. Absent means none. */
	groups?: GroupRecord[];
	/** ADR-0055: clashing pulls that conversations merge, oldest first: at most one that isn't over, and the last MAX_FIXES that are. Absent means none. */
	fixes?: FixRecord[];
}

/**
 * ADR-0055: a clashing pull that a conversation merges in a folder of its own. `ours` and `theirs`: the branch's commit and the
 * remote's, which the merge began from. "merging" until the conversation is done, "ready" while its card waits for the click.
 */
export interface FixRecord {
	/** `pull-<12 hex>`: also the last part of its folder and of its branch. */
	id: string;
	/** The conversation (a home thread) whose message asked for it. */
	conversation: string;
	branch: string;
	/** The remote's word, such as "GitHub". */
	remote: string;
	ours: string;
	theirs: string;
	at: string;
	state: "merging" | "ready" | "committed" | "thrownAway";
	/** Its folder: from before it is made until nothing is left of it. */
	worktree?: string;
	/** Once the folder is made: its git directory, the tree as git left it, and the files that clash. Of one that is over only the first MAX_LISTED of `total` files. */
	gitDir?: string;
	start?: string;
	files?: string[];
	total?: number;
	/** Once the conversation was done the first time: the merge commit, and the newest card, the only one that takes a click. */
	commit?: string;
	card?: string;
}

export type OrderState = "open" | "done" | "stopped" | "canceled";

/**
 * Orders (ADR-0042): the user's own message telling a conversation to build a plan, merge its Build, or both.
 * Bound to one user message (`said`), one plan and its Build. Given before the plan existed, it names the
 * planner and follows that planner's current draft. `head`: the commit a Build that was finished when the
 * order was given is merged at; absent for an order to merge given ahead.
 */
export interface OrderRecord {
	/** `r-<12 hex>`. */
	id: string;
	/** The conversation (a home thread) it was given to. */
	conversation: string;
	build: boolean;
	merge: boolean;
	planner?: string;
	plan?: string;
	buildId?: string;
	head?: string;
	said: string;
	state: OrderState;
	at: string;
	endedAt?: string;
	/** One line, only for "stopped". */
	reason?: string;
	/** ADR-0048: how often its conversation sent a conflict's fix back to the Build. Only on a merge given ahead. */
	sentBack?: 1 | 2;
	/** ADR-0049: the group this order is one piece of. Trouble holds that piece; only a merge, Discard or a cancel ends this order. */
	group?: string;
	/** ADR-0052: the branch the project folder was on when it was given, only on a single order that builds. `homeBranch` says which branch counts. */
	branch?: string;
}

/**
 * One order for several pieces of work (ADR-0049), from one user message. With `build` and `merge` both false it's for the
 * plans only. Each piece's work has an order of its own, so what builds and merges a single order does so here too.
 */
export interface GroupRecord {
	/** `g-<12 hex>`. */
	id: string;
	/** The conversation (a home thread) it was given to. */
	conversation: string;
	said: string;
	build: boolean;
	merge: boolean;
	/** The branch the project folder was on when it was given: every piece starts from it and merges into it. */
	baseBranch: string;
	state: "open" | "done" | "canceled";
	/** In the order they're shown; a piece's number is its place, from 1. */
	pieces: PieceRecord[];
	at: string;
	endedAt?: string;
	/** The pieces are parts of one large feature (ADR-0050), and merge into its own branch in place of `baseBranch`. */
	feature?: Feature;
	/** A question about the whole feature. */
	hold?: Hold;
}

/** A large feature's own branch and folder (ADR-0050). Its group is done, when a merge was ordered, only once it is in `baseBranch`. */
export interface Feature {
	/** Agent text, one line. */
	title: string;
	branch: string;
	/** The commit of `baseBranch` it started from. */
	baseSha: string;
	/** The commit Lokkit last left the branch at. */
	head: string;
	worktree: string;
	/** The worktree's git directory, recorded before any agent ran there. */
	gitDir: string;
	/** The commit of `baseBranch` Lokkit is bringing in: saved before git runs, so a quit can't hide it. */
	pending?: string;
	/** The one merge commit that took it into `baseBranch`. */
	mergeCommit?: string;
}
export type FeatureGroup = GroupRecord & { feature: Feature };

/** One piece. Its state is worked out from the records it names and never saved. */
export interface PieceRecord {
	/** Agent text, one line each. */
	title: string;
	line: string;
	/** The planner Lokkit started for it, or the one the message named. */
	planner?: string;
	/** The saved plan the message named, or, in a group for plans only, the plan its planner saved. */
	plan?: string;
	/** Its order, once its work exists; none in a group for plans only. */
	order?: string;
	hold?: Hold;
	/** What goes back to its planner, until that saves a new version. */
	note?: string;
	/** Left out of the order; the others go on. */
	dropped?: true;
	/** In a large feature: the numbers of the earlier pieces it needs, in order. */
	after?: number[];
}

/** Why a piece waits for the user: it is held while there's no answer. An answer stays until the conversation's next decision about the piece. */
export interface Hold {
	reason: string;
	at: string;
	/** The conversation's question and the choices, as agent text. */
	question?: string;
	options?: { label: string; note?: string }[];
	/** The user's own words. */
	answer?: string;
	answeredAt?: string;
}

/**
 * What takeGroup records; a piece names work that exists by its planner, its plan, or its plan and Build. With `feature` the
 * caller has already made the branch and its worktree, a folder named with the group's `id`, and every piece is new work.
 */
export type GroupInput = Pick<GroupRecord, "conversation" | "said" | "build" | "merge" | "baseBranch"> & {
	pieces: readonly { title: string; line: string; planner?: string; plan?: string; buildId?: string; after?: readonly number[] }[];
	id?: string;
	feature?: Omit<Feature, "head" | "pending" | "mergeCommit">;
};

export type HoldInput = { reason: string; question?: string; options?: readonly { label: string; note?: string }[] };

/** What takeOrder records: the order's target and its words; the id, state and time are the store's. */
export type OrderInput = Pick<OrderRecord, "conversation" | "build" | "merge" | "planner" | "plan" | "buildId" | "head" | "said" | "branch">;

export type OfferState = "offered" | "declined" | "committed" | "empty";

/**
 * A conversation's offer to commit its own edits (M10c, ADR-0032). The files and message are the
 * agent's, checked against its claim before they get here; only the user's Commit commits them.
 * `taken` lists files another offer's commit already took (the shared-file rule).
 */
export interface OfferRecord {
	id: string;
	/** The conversation (a home thread) that offered it. */
	conversation: string;
	files: string[];
	message: string;
	state: OfferState;
	at: string;
	commit?: { sha: string; branch: string; files: string[]; at: string };
	taken: { path: string; offer: string; sha: string }[];
	/**
	 * L25: what each file held (git.ts contentOfPrint) when it was offered, and when a Commit last refused it as
	 * changed: a Commit is for one of the two. A file without `offered` is from before this was saved, and counts as changed.
	 */
	prints?: { path: string; offered?: string; checked?: string }[];
	/** L25: files left that don't hold what was offered. */
	changed?: string[];
	/** L25: files with nothing left to commit: committed with git, or put back. They stay so. */
	clean?: string[];
}

/** What addOffer saved: the new offer, if a file was new, and each open offer of the conversation it updated instead. */
export interface SavedOffer {
	offer?: OfferRecord;
	again: { offer: OfferRecord; files: string[] }[];
}

/** An agent with an optional model and effort from its saved list: an effort only with a model. */
export interface Choice {
	cli: Cli;
	model?: string;
	effort?: string;
}
/** Which default: the one Home starts with, or the one a planner starts with after Home's handoff (M9a). */
export type DefaultRole = "home" | "planner";
/**
 * The project's defaults. M9c: `awayMinutes`, the time away before a return gathers Home's open work
 * (labels.ts's AWAY_MINUTES); absent means the default, so 5 is never saved.
 */
export type Defaults = { [R in DefaultRole]?: Choice } & { awayMinutes?: number };
export const DEFAULT_ROLES: readonly DefaultRole[] = ["home", "planner"];
/** Every key a defaults save may carry: the roles, and (M9c) the away time. */
const DEFAULT_KEYS: readonly string[] = [...DEFAULT_ROLES, "awayMinutes"];

/** A plan's task with where its Build stands on it. */
export type TrackerTask = PlanTask & { done: boolean; commit?: string };

/** A saved plan with its text, as read and checked against its hash (invariant 9). */
export interface PlanDetail {
	plan: PlanRecord;
	text: string;
	tasks: PlanTask[];
	warnings: string[];
}

export interface Tracker {
	build: BuildRecord;
	plan: PlanRecord;
	text: string;
	tasks: TrackerTask[];
	/** The task to do now; undefined once every task is committed. */
	next?: TrackerTask;
	/** Every task is committed and no change request is waiting, so the Build can be reviewed and merged. */
	ready: boolean;
}

/** Who asks for a change: an agent, through its own thread, or the user, through the UI. */
export type Actor = { thread: string } | "user";

/** Each agent's last reported model list, kept in models.json. */
export type SavedModels = { [K in Cli]?: { list: ModelOption[]; at: string } };

export interface Orphan {
	key: string;
	/** The project path the state was saved for, which no longer exists. */
	path: string;
	plans: number;
	threads: number;
	/** Active Builds, which can't be resumed or merged once the project has moved. */
	builds: number;
}

/** A saved project as the open screen lists it. The window opens it by `key`; `path` is only for display. */
export interface RecentProject {
	/** The state folder's name. */
	key: string;
	name: string;
	/** With the home folder as "~". */
	path: string;
	/** The folder no longer exists there. */
	missing: boolean;
	/** The newest over all its threads, planners and Builds included. */
	lastActiveAt?: string;
	/** Builds ready to review. */
	ready: number;
	/** Its newest conversations. */
	conversations: { id: string; name: string; lastActiveAt: string }[];
}

/** One saved project as read from disk; no `state` when state.json can't be read. */
interface SavedProject {
	key: string;
	path: string;
	state?: ProjectState;
	lastActiveAt?: string;
}

/** A refusal or failure, with a message for the user or agent. Nothing has been written. */
/** Why a setup or a test command can't be saved, or undefined. Checked before the dialog that shows it, and again by the store. */
export function commandError(which: "setupCommand" | "testCommand", command: unknown): string | undefined {
	const clean = typeof command === "string" ? command.trim() : null;
	return clean === null || clean.length > MAX_SETUP_COMMAND || /[\u0000-\u001F\u007F]/.test(clean) || !clean.isWellFormed()
		? `A ${which === "testCommand" ? "test" : "setup"} command is one line of at most ${MAX_SETUP_COMMAND} characters.` : undefined;
}

export class StoreError extends Error {
	readonly details: string[];
	constructor(message: string, details: string[] = []) {
		super(details.length ? `${message}\n${details.map((d) => `- ${d}`).join("\n")}` : message);
		this.name = "StoreError";
		this.details = details;
	}
}

export interface StoreOptions {
	/** Called after every change, with the project path. */
	onChange?(project: string): void;
	/**
	 * A Build event the store sees first: a revision saved for its waiting plan change. Called after
	 * the write; a throw is caught here and never reaches the caller (notify.ts).
	 */
	onBuildEvent?(project: string, build: string, kind: NotifyKind): void;
	now?(): Date;
}

const KEY = /^[0-9a-f]{32}$/;
const PLAN_ID = /^p-[0-9a-f]{12}$/;
const NOTE_ID = /^n-[0-9a-f]{12}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const BUILD_ID = /^b-[0-9a-f]{12}$/;
export const OFFER_ID = /^o-[0-9a-f]{12}$/;
const STOP_ID = /^s-[0-9a-f]{12}$/;
const OFFER_STATES: readonly string[] = ["offered", "declined", "committed", "empty"];
const ORDER_STATES: readonly string[] = ["open", "done", "stopped", "canceled"];
const ORDER_KEYS: readonly string[] = ["id", "conversation", "build", "merge", "planner", "plan", "buildId", "head", "said", "state", "at", "endedAt", "reason", "sentBack", "group", "branch"];
const GROUP_KEYS: readonly string[] = ["id", "conversation", "said", "build", "merge", "baseBranch", "state", "pieces", "at", "endedAt", "feature", "hold"];
const FEATURE_KEYS: readonly string[] = ["title", "branch", "baseSha", "head", "worktree", "gitDir", "pending", "mergeCommit"];
const PIECE_KEYS: readonly string[] = ["title", "line", "planner", "plan", "order", "hold", "note", "dropped", "after"];
const HOLD_KEYS: readonly string[] = ["reason", "at", "question", "options", "answer", "answeredAt"];
const DECISION = /^ADR-\d{1,9}$/;
const TASK_ID = /^task-[0-9a-f]{16}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const BUILD_STATUSES: readonly string[] = ["active", "merged", "discarded"];
const PLAN_STATUSES: readonly string[] = ["draft", "active", "completed", "cleared"];
// Control characters other than tab and LF, and DEL.
const UNSAFE = /[\u0000-\u0008\u000B-\u001F\u007F]/;

const empty = (): ProjectState => ({ version: STATE_VERSION, threads: [], plans: [], notes: [], builds: [] });

export function projectKey(path: string): string {
	return createHash("sha256").update(path, "utf8").digest("hex").slice(0, 32);
}

const refusedKey = (project: string, thread: string) => `${project}\u0000${thread}`;

/** What settings.json holds of the MCP servers: those added in Lokkit, and the names on for all projects. */
export interface Connections { servers: AddedServer[]; everywhere: string[] }
/** All settings.json holds of what is on: the connectors on for all projects too. */
interface Everywhere extends Connections { connectors: Connector[] }

export class Store {
	readonly #root: string;
	readonly #options: StoreOptions;
	/** Each thread's last text a plan check refused, so it's fixed with edits. In memory only: a restart loses it. */
	readonly #refused = new Map<string, { text: string; basedOn?: string }>();

	constructor(root: string, options: StoreOptions = {}) {
		this.#root = root;
		this.#options = options;
	}

	/** The project's state as saved; an empty state for a project with none. */
	snapshot(project: string): ProjectState {
		return this.#read(project);
	}

	/**
	 * Saves a plan as a draft of `thread`. Text identical to a plan that isn't cleared returns that
	 * plan and writes nothing. Otherwise the body is written once, and the thread's earlier draft is
	 * cleared, pointing at the new one. With no `basedOn`, the new plan is based on that draft. Text the
	 * plan checks or the finished-task rule refuse is kept for `editPlan`.
	 */
	savePlan(project: string, thread: string, text: string, basedOn?: string): { plan: PlanRecord; saved: boolean } {
		requireId(thread, "thread");
		const check = checkPlan(text);
		const held = refusedKey(project, thread);
		const refuse = (message: string, details: string[]) => {
			this.#refused.set(held, { text, ...(basedOn !== undefined ? { basedOn } : {}) });
			return new StoreError(`${message} Lokkit kept this text: call save_plan with edits only, and without basedOn, to fix it.`, details);
		};
		if (check.errors.length) throw refuse("The plan can't be saved.", check.errors);
		const state = this.#read(project);
		const same = state.plans.find((p) => p.sha256 === check.sha256 && p.status !== "cleared");
		if (same) {
			this.#refused.delete(held);
			return { plan: same, saved: false };
		}
		if (basedOn !== undefined && !state.plans.some((p) => p.id === basedOn)) throw new StoreError(`There's no plan ${JSON.stringify(basedOn)} in this project to base the new plan on.`);
		if (state.plans.length >= MAX_PLANS) throw new StoreError(`This project already has ${MAX_PLANS} plans, Lokkit's limit.`);
		// A revision without a named base is based on the thread's draft it replaces (F3).
		const base = basedOn ?? state.plans.find((p) => p.thread === thread && p.status === "draft")?.id;
		// A revision of a Build's plan, or of the revision linked to it, while a change waits: it must keep
		// the Build's finished tasks (ADR-0018). It's then linked as the revision the user may approve.
		const waiting = base === undefined ? undefined
			: state.builds.find((b) => b.status === "active" && b.planChange && (b.plan === base || b.planChange.revision === base));
		if (waiting) {
			const problems = this.#carryOverProblems(project, state, waiting, check.tasks);
			if (problems.length) throw refuse(`This revision can't replace Build ${waiting.id}'s plan: it must start with the Build's finished tasks, unchanged and in order. Nothing was saved.`, problems);
		}
		let id: string;
		do id = `p-${randomBytes(6).toString("hex")}`; while (state.plans.some((p) => p.id === id));
		const dir = this.#dir(project, true);
		mkdirSync(join(dir, "plans"), { recursive: true, mode: 0o700 });
		writeFileSync(join(dir, "plans", `${id}.md`), text, { flag: "wx", mode: 0o600 });
		const plan: PlanRecord = {
			id, thread, title: check.title || "Untitled plan", status: "draft", sha256: check.sha256, bytes: check.bytes,
			taskCount: check.tasks.length, createdAt: this.#now(), ...(base !== undefined ? { basedOn: base } : {}),
		};
		for (const previous of state.plans) {
			if (previous.thread !== thread || previous.status !== "draft") continue;
			Object.assign(previous, { status: "cleared", replacedBy: id });
			delete previous.buildRequest;
			this.#endOrders(state, (o) => o.plan === previous.id && o.buildId === undefined, "stopped", "The plan was replaced");
		}
		state.plans.push(plan);
		followPlan(state, plan);
		if (waiting?.planChange) waiting.planChange.revision = id;
		this.#write(project, state);
		this.#refused.delete(held);
		if (waiting) this.#buildEvent(project, waiting.id, "revision");
		return { plan, saved: true };
	}

	/**
	 * Saves a new version of a plan from edits to its text, through savePlan, so every check runs and the
	 * earlier file stays as it was (invariant 9). The text edited is the plan `basedOn` names, else this
	 * thread's refused text, else its draft. `edited` is that plan's id; none means the refused text.
	 */
	editPlan(project: string, thread: string, edits: readonly PlanEdit[], basedOn?: string): { plan: PlanRecord; saved: boolean; edited?: string } {
		requireId(thread, "thread");
		const refused = basedOn === undefined ? this.#refused.get(refusedKey(project, thread)) : undefined;
		const edited = refused ? undefined : basedOn ?? this.#read(project).plans.find((p) => p.thread === thread && p.status === "draft")?.id;
		if (!refused && edited === undefined) {
			throw new StoreError("There's no text to edit: this thread has no draft, and text Lokkit refused is lost when Lokkit restarts. Send the whole plan as text, or name the plan to edit with basedOn.");
		}
		const result = applyEdits(refused?.text ?? this.getPlan(project, edited!).text, edits);
		if (!result.ok) throw new StoreError(`${result.error} Nothing was saved. The edits were for ${refused ? "the text Lokkit refused before" : `plan ${edited}`}.`);
		return { ...this.savePlan(project, thread, result.text, refused ? refused.basedOn : edited), ...(edited !== undefined ? { edited } : {}) };
	}

	/** A plan, its text and the tasks and warnings in it. The text must still match its hash. */
	getPlan(project: string, id: string): PlanDetail {
		const state = this.#read(project);
		const plan = find(state, id);
		let text: string;
		try {
			text = readFileSync(join(this.#dir(project, false), "plans", `${plan.id}.md`), "utf8");
		} catch (error) {
			throw new StoreError(`Lokkit can't read the text of plan ${plan.id} (${code(error)}).`);
		}
		if (createHash("sha256").update(text, "utf8").digest("hex") !== plan.sha256) {
			throw new StoreError(`The saved text of plan ${plan.id} changed on disk after it was saved, so Lokkit won't use it.`);
		}
		const check = checkPlan(text);
		return { plan, text, tasks: check.tasks, warnings: check.warnings };
	}

	/** Draft → cleared. An agent may clear only its own thread's drafts. Clearing a cleared plan changes nothing. */
	clearPlan(project: string, id: string, actor: Actor): PlanRecord {
		const state = this.#read(project);
		const plan = find(state, id);
		allowed(plan, actor);
		if (plan.status === "cleared") return plan;
		if (plan.status !== "draft") throw new StoreError(`Plan ${plan.id} is ${plan.status}; only a draft can be cleared.`);
		plan.status = "cleared";
		delete plan.buildRequest;
		this.#endOrders(state, (o) => o.plan === plan.id && o.buildId === undefined, "stopped", PLAN_CLEARED);
		for (const { piece, order } of openPieces(state)) {
			if (order?.state === "open" && order.buildId === undefined && (order.plan ?? plan.id) === plan.id && (order.plan !== undefined || order.planner === plan.thread)) piece.hold = { reason: PLAN_CLEARED, at: this.#now() };
		}
		this.#write(project, state);
		return plan;
	}

	/** Cleared → draft. The thread's current draft is cleared, so a thread keeps at most one draft. */
	restorePlan(project: string, id: string, actor: Actor): PlanRecord {
		const state = this.#read(project);
		const plan = find(state, id);
		allowed(plan, actor);
		if (plan.status === "draft") return plan;
		if (plan.status !== "cleared") throw new StoreError(`Plan ${plan.id} is ${plan.status}; only a cleared plan can be restored.`);
		for (const other of state.plans) {
			if (other.thread !== plan.thread || other.status !== "draft") continue;
			other.status = "cleared";
			delete other.buildRequest;
			this.#endOrders(state, (o) => o.plan === other.id && o.buildId === undefined, "stopped", "The plan was replaced");
		}
		plan.status = "draft";
		followPlan(state, plan);
		// Back again isn't a new save: nothing to tell (ADR-0047).
		plan.told = plan.id;
		delete plan.replacedBy;
		this.#write(project, state);
		return plan;
	}

	// ── Builds (M4a) ──

	/**
	 * Marks a draft as asked to be built, with the agent that should build it. It starts nothing: the
	 * user approves in Lokkit. An agent may ask only for its own thread's draft. Without `cli`, the
	 * plan's own thread's agent builds it.
	 */
	requestBuild(project: string, actor: Actor, planId: string, cli?: string, suggestion: { model?: string; effort?: string } = {}): PlanRecord {
		const state = this.#read(project);
		const plan = find(state, planId);
		allowed(plan, actor);
		if (plan.status !== "draft") throw new StoreError(`Plan ${plan.id} is ${plan.status}; only a draft can be built.`);
		if (plan.taskCount < 1) throw new StoreError(`Plan ${plan.id} has no tasks, so there's nothing to build.`);
		if (cli !== undefined && cli !== "claude" && cli !== "codex") throw new StoreError('cli must be "claude" or "codex".');
		const chosen = cli ?? state.threads.find((t) => t.id === plan.thread)?.cli;
		if (!chosen) throw new StoreError(`Lokkit doesn't know which agent wrote plan ${plan.id}; say which should build it, "claude" or "codex".`);
		const { model, effort } = suggestion;
		if (model !== undefined && !MODEL_ID.test(model)) throw new StoreError("model must be a model id.");
		if (effort !== undefined && (model === undefined || !EFFORT.test(effort))) throw new StoreError("effort must be an effort level, given with a model.");
		plan.buildRequest = { cli: chosen, at: this.#now(), ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) };
		this.#write(project, state);
		return plan;
	}

	/**
	 * Records a new Build, its own thread, and its plan as active, in one write. The caller has
	 * already made the worktree and the branch `lokkit/<id>`. A plan has one active Build at most.
	 */
	createBuild(project: string, input: { id: string; plan: string; cli: Cli; baseBranch: string; baseSha: string; worktree: string; gitDir: string; setup?: BuildRecord["setup"]; model?: string; effort?: string }): { build: BuildRecord; thread: ThreadRecord } {
		const state = this.#read(project);
		const plan = find(state, input.plan);
		if (state.builds.some((b) => b.plan === plan.id && b.status === "active")) throw new StoreError(`Plan ${plan.id} already has a Build.`);
		if (plan.status !== "draft") throw new StoreError(`Plan ${plan.id} is ${plan.status}; only a draft can be built.`);
		if (plan.taskCount < 1) throw new StoreError(`Plan ${plan.id} has no tasks, so there's nothing to build.`);
		if (state.builds.length >= MAX_BUILDS) throw new StoreError(`This project already has ${MAX_BUILDS} Builds, Lokkit's limit.`);
		const at = this.#now();
		const build: BuildRecord = {
			id: input.id, plan: plan.id, thread: randomUUID(), cli: input.cli, status: "active", baseBranch: input.baseBranch, baseSha: input.baseSha,
			branch: `lokkit/${input.id}`, worktree: input.worktree, gitDir: input.gitDir, createdAt: at, ticks: [], followUps: [],
			...(input.setup ? { setup: { exit: input.setup.exit, timedOut: input.setup.timedOut, tail: input.setup.tail } } : {}),
			...(input.model !== undefined ? { model: input.model } : {}), ...(input.effort !== undefined ? { effort: input.effort } : {}),
		};
		if (!isBuild(build) || state.builds.some((b) => b.id === build.id)) throw new StoreError("Lokkit can't record this Build: its details aren't in the form Lokkit expects.");
		const title = plan.title.slice(0, MAX_THREAD_TITLE).trim();
		const thread: ThreadRecord = { id: build.thread, cli: build.cli, mode: "build", build: build.id, ...(title ? { title } : {}), createdAt: at, lastActiveAt: at };
		plan.status = "active";
		delete plan.buildRequest;
		state.builds.push(build);
		state.threads.push(thread);
		// An open order for this plan, or for the planner whose current draft it is, now names the Build; one to
		// build only is done. The user's own Approve Build counts too (D5).
		for (const order of state.orders ?? []) {
			if (order.state !== "open" || order.buildId !== undefined || (order.plan !== plan.id && (order.plan !== undefined || order.planner !== plan.thread))) continue;
			Object.assign(order, { plan: plan.id, buildId: build.id });
			if (!order.merge) endOrder(order, "done", at);
			// It was decided: by the user's own click, or by the conversation, which uses an answer up.
			delete pieceOf(state, order)?.piece.hold;
		}
		this.#write(project, state);
		return { build, thread };
	}

	/** A Build with its plan's tasks, each marked done or not, and the task to do next. */
	tracker(project: string, buildId: string): Tracker {
		return this.#tracker(project, this.#read(project), buildId);
	}

	/**
	 * Records the commit Lokkit made for the tracker's next task. Any other task is refused, naming
	 * the current one. The same task with the same commit again changes nothing.
	 */
	tick(project: string, buildId: string, taskId: string, commit: string, unverified = false): BuildRecord {
		const state = this.#read(project);
		const { build, tasks, next } = this.#tracker(project, state, buildId);
		const done = build.ticks.find((t) => t.task === taskId);
		if (done && done.commit === commit) return build;
		active(build);
		if (build.planChange) throw new StoreError(PLAN_CHANGE_WAITING);
		if (!COMMIT.test(String(commit))) throw new StoreError("A tick needs the task's full commit id.");
		if (done) throw new StoreError(`Task ${taskId} is already committed as ${done.commit}.`);
		if (!next) throw new StoreError("Every task in this Build is already committed.");
		if (taskId !== next.id) {
			const known = tasks.some((t) => t.id === taskId) ? "isn't the next task" : "isn't a task in this plan";
			throw new StoreError(`${JSON.stringify(taskId)} ${known}. The current task is ${next.id}: ${next.title}`);
		}
		build.ticks.push({ task: next.id, commit, at: this.#now(), ...(unverified ? { unverified: true as const } : {}) });
		delete build.stopped;
		this.#movedPastHead(state, build);
		this.#write(project, state);
		return build;
	}

	/** Records a commit Lokkit made for changes the user asked for. */
	addFollowUp(project: string, buildId: string, commit: string, summary = "", unverified = false): BuildRecord {
		if (!COMMIT.test(String(commit))) throw new StoreError("A follow-up needs its full commit id.");
		const line = summary === "" ? "" : words(summary, MAX_SUMMARY, "A summary");
		return this.#change(project, buildId, (build, state) => {
			if (build.planChange) throw new StoreError(PLAN_CHANGE_WAITING);
			build.followUps.push({ commit, summary: line, at: this.#now(), ...(unverified ? { unverified: true as const } : {}) });
			this.#movedPastHead(state, build);
		});
	}

	// ── Updates (ADR-0048) ──

	/** Lokkit is about to merge `from` into a finished Build's branch: saved before git runs, so a quit can't hide it. `branch`: where it is, when not on the Build's base branch. */
	startUpdate(project: string, buildId: string, from: string, branch?: string): BuildRecord {
		if (!COMMIT.test(String(from))) throw new StoreError("An update needs the full commit id it brings in.");
		return this.#change(project, buildId, (build, state) => {
			if (!this.#tracker(project, state, build.id).ready) throw new StoreError(`Build ${build.id} isn't finished, so Lokkit can't bring it up to date.`);
			build.pendingUpdate = { from, files: [], with: [], at: this.#now(), ...(branch !== undefined ? { branch } : {}) };
		});
	}

	/** The update conflicts: which files, which decision numbers both sides used, and the Builds on the other side. */
	setUpdateConflict(project: string, buildId: string, conflict: { files: readonly string[]; numbers?: readonly string[]; with: readonly string[] }): BuildRecord {
		return this.#change(project, buildId, (build) => {
			if (!build.pendingUpdate) throw new StoreError(`Build ${build.id} has no update waiting.`);
			const { from, at, branch } = build.pendingUpdate;
			const update = { from, files: [...conflict.files], ...(conflict.numbers?.length ? { numbers: [...conflict.numbers] } : {}), with: [...conflict.with], at, ...(branch !== undefined ? { branch } : {}) };
			if (!update.files.length || !isUpdate(update)) throw new StoreError("Lokkit can't record this conflict: its files aren't in the form Lokkit expects.");
			build.pendingUpdate = update;
		});
	}

	clearUpdate(project: string, buildId: string): BuildRecord {
		return this.#change(project, buildId, (build) => build.pendingUpdate !== undefined && delete build.pendingUpdate);
	}

	/** Records the commit that finished the waiting update, in one write with clearing it. */
	finishUpdate(project: string, buildId: string, commit: string, summary: string, { setupDue = false, unverified = false }: { setupDue?: boolean; unverified?: boolean } = {}): BuildRecord {
		if (!COMMIT.test(String(commit))) throw new StoreError("An update needs its full commit id.");
		const line = words(summary, MAX_SUMMARY, "A summary");
		return this.#change(project, buildId, (build, state) => {
			if (!build.pendingUpdate) throw new StoreError(`Build ${build.id} has no update waiting.`);
			const { from, files, with: others, branch } = build.pendingUpdate;
			build.followUps.push({ commit, summary: line, at: this.#now(), ...(unverified ? { unverified: true as const } : {}), update: { from, files, with: others, ...(setupDue ? { setupDue: true as const } : {}), ...(branch !== undefined ? { branch } : {}) } });
			delete build.pendingUpdate;
			this.#movedPastHead(state, build);
		});
	}

	/**
	 * The conversation sends a conflict's fix back to the Build with what to correct (ADR-0048), under its own open order
	 * to merge that Build given ahead. Counted on the order, at most MAX_SENT_BACK times, in one write. It ends no order.
	 */
	sendBack(project: string, orderId: string, note: string): BuildRecord {
		const change = this.#changeNote(note);
		const state = this.#read(project);
		const order = findOrder(state, orderId);
		if (order.state !== "open") throw new StoreError("That order has already ended.");
		if (!order.merge || order.buildId === undefined || order.head !== undefined) throw new StoreError("That order isn't one to merge a Build given ahead.");
		const sent = order.sentBack ?? 0;
		if (sent >= MAX_SENT_BACK) throw new StoreError(`This order's fix was already sent back ${MAX_SENT_BACK} times.`);
		const { build, ready } = this.#tracker(project, state, order.buildId);
		if (!ready) throw new StoreError(`Build ${build.id} isn't finished, so there's nothing to send back.`);
		order.sentBack = sent === 0 ? 1 : 2;
		// ADR-0049: this is what the user's answer about the piece was for.
		delete pieceOf(state, order)?.piece.hold;
		build.pendingChange = { note: change, at: this.#now(), by: "conversation" };
		this.#write(project, state);
		return build;
	}

	// ── Plan changes (M4b; ADR-0018) ──

	/** The Build's agent proposes a change to its plan. One at a time: a second is refused until this one is settled. */
	setPlanChange(project: string, buildId: string, reason: string, proposal: string): BuildRecord {
		const line = words(reason, MAX_PLAN_CHANGE_REASON, "A reason");
		const body = typeof proposal === "string" ? proposal.trim() : "";
		if (!body || body.length > MAX_PLAN_CHANGE_PROPOSAL || UNSAFE.test(body) || !body.isWellFormed()) {
			throw new StoreError(`A proposal is 1 to ${MAX_PLAN_CHANGE_PROPOSAL} characters of text.`);
		}
		return this.#change(project, buildId, (build, state) => {
			if (build.planChange) throw new StoreError(PLAN_CHANGE_WAITING);
			if (build.pendingUpdate) throw new StoreError(UPDATE_WAITING);
			if (build.mergeCommit !== undefined) throw new StoreError(REOPENED_PLAN);
			build.planChange = { reason: line, proposal: body, at: this.#now() };
			this.#endOrders(state, ofBuild(build), "stopped", "The Build proposes a plan change");
		});
	}

	/** The planner was reopened with the proposal, or couldn't be: `error` says why. */
	markPlanChangeDelivered(project: string, buildId: string, error?: string): BuildRecord {
		const reason = error === undefined ? undefined : words(error, MAX_PLAN_CHANGE_REASON, "An error");
		return this.#change(project, buildId, (build) => {
			const change = waitingChange(build);
			change.deliveredAt = this.#now();
			if (reason === undefined) delete change.error;
			else change.error = reason;
		});
	}

	/** The user dismissed the proposal. The Build carries on with its plan; nothing else changes. */
	clearPlanChange(project: string, buildId: string): BuildRecord {
		return this.#change(project, buildId, (build) => build.planChange !== undefined && delete build.planChange);
	}

	/**
	 * The user approved the revision linked to the Build's waiting change: the Build now follows it. The
	 * carry-over rule is checked again. The old plan is cleared, replaced by the revision, which becomes
	 * active; the change and "needs you" are cleared. Ticks stay, since the finished tasks keep their
	 * ids. No plan file changes (invariant 9). Reached only from the user's confirmed action (invariant 1).
	 */
	switchBuildPlan(project: string, buildId: string, revisionId: string): BuildRecord {
		return this.#change(project, buildId, (build, state) => {
			const { revision } = this.#revision(project, state, build, revisionId);
			const old = state.plans.find((p) => p.id === build.plan);
			if (old) Object.assign(old, { status: "cleared", replacedBy: revision.id });
			revision.status = "active";
			delete revision.buildRequest;
			build.plan = revision.id;
			for (const order of state.orders ?? []) if (order.state === "open" && order.buildId === build.id) order.plan = revision.id;
			delete build.planChange;
			delete build.needsUser;
		});
	}

	/**
	 * Reads only: the Build's plan and the revision waiting to replace it, with both task lists, or the
	 * reason the switch would be refused. The switch checks the same things again.
	 */
	revisionFor(project: string, buildId: string, revisionId: string): { from: PlanDetail; to: PlanDetail; tracker: Tracker } {
		const state = this.#read(project);
		const build = active(findBuild(state, buildId));
		this.#revision(project, state, build, revisionId);
		return { from: this.getPlan(project, build.plan), to: this.getPlan(project, revisionId), tracker: this.#tracker(project, state, build.id) };
	}

	/** The revision linked to the Build's waiting change, checked against the carry-over rule; throws when it can't replace the Build's plan. */
	#revision(project: string, state: ProjectState, build: BuildRecord, revisionId: string): { revision: PlanRecord } {
		const change = waitingChange(build);
		if (change.revision === undefined) throw new StoreError("The planner hasn't saved a revision for this Build yet.");
		if (change.revision !== revisionId) throw new StoreError("That isn't the revision waiting for this Build. Look at the Build again.");
		const revision = find(state, revisionId);
		if (revision.status !== "draft") throw new StoreError(`Plan ${revision.id} is ${revision.status}; only a draft can replace a Build's plan.`);
		if (revision.taskCount < 1) throw new StoreError(`Plan ${revision.id} has no tasks.`);
		const problems = this.#carryOverProblems(project, state, build, this.getPlan(project, revision.id).tasks);
		if (problems.length) throw new StoreError(`Plan ${revision.id} can't replace Build ${build.id}'s plan: it must start with the Build's finished tasks, unchanged and in order.`, problems);
		return { revision };
	}

	/** Each of the Build's finished tasks that `tasks` doesn't keep, as lines for the agent or the user. */
	#carryOverProblems(project: string, state: ProjectState, build: BuildRecord, tasks: readonly PlanTask[]): string[] {
		const finished = this.#tracker(project, state, build.id).tasks.filter((task) => task.done);
		return carryOver(finished, tasks).map(({ task, title, problem }) => `${title} (${task}): ${problem === "missing" ? "missing from the revision" : problem === "changed" ? "its text or details changed" : "not in its place"}`);
	}

	#changeNote(note: string): string {
		if (typeof note !== "string" || !note.trim() || note.trim().length > MAX_CHANGE_NOTE || UNSAFE.test(note) || !note.isWellFormed()) {
			throw new StoreError(`A change request is 1 to ${MAX_CHANGE_NOTE} characters of text.`);
		}
		return note.trim();
	}

	/** The user's change request, kept until the agent signals the changes done. */
	setPendingChange(project: string, buildId: string, note: string): BuildRecord {
		const change = this.#changeNote(note);
		return this.#change(project, buildId, (build, state) => {
			build.pendingChange = { note: change, at: this.#now() };
			this.#endOrders(state, ofBuild(build), "stopped", "You asked for changes");
			// The user decided about the piece here.
			for (const { piece, order } of openPieces(state)) if (order?.buildId === build.id) delete piece.hold;
		});
	}

	clearPendingChange(project: string, buildId: string): BuildRecord {
		return this.#change(project, buildId, (build) => build.pendingChange !== undefined && delete build.pendingChange);
	}

	/** The agent stopped and waits for the user, with its one-line reason. */
	setNeedsUser(project: string, buildId: string, reason: string): BuildRecord {
		const line = words(reason, MAX_NEEDS_USER, "A reason");
		return this.#change(project, buildId, (build, state) => {
			build.needsUser = { reason: line, at: this.#now() };
			this.#endOrders(state, ofBuild(build), "stopped", "The Build needs you");
		});
	}

	clearNeedsUser(project: string, buildId: string): BuildRecord {
		return this.#change(project, buildId, (build) => build.needsUser !== undefined && delete build.needsUser);
	}

	/** How the setup command ended in this Build's worktree. It's no longer due after an update; without a result, because the project has none now. */
	setSetup(project: string, buildId: string, setup: BuildRecord["setup"]): BuildRecord {
		if (setup !== undefined && !isSetup(setup)) throw new StoreError("Lokkit can't record that setup result.");
		return this.#change(project, buildId, (build) => {
			if (setup) build.setup = { exit: setup.exit, timedOut: setup.timedOut, tail: setup.tail };
			for (const { update } of build.followUps) delete update?.setupDue;
		});
	}

	/** Build → merged and its plan → completed, in one write. The caller has made the merge. A piece's leaves its feature's branch at that commit. */
	finishMerge(project: string, buildId: string, mergeCommit: string): BuildRecord {
		if (!COMMIT.test(String(mergeCommit))) throw new StoreError("A merge needs its full commit id.");
		return this.#change(project, buildId, (build, state) => {
			Object.assign(build, { status: "merged", mergedAt: this.#now(), mergeCommit });
			const plan = state.plans.find((p) => p.id === build.plan);
			if (plan) plan.status = "completed";
			this.#endOrders(state, ofBuild(build), "done");
			const group = featureOn(state, build.baseBranch);
			if (!group) return;
			group.feature.head = mergeCommit;
			// What the user's answer about the whole changed is in, so it says nothing about what is checked next. A fix of a conflict isn't that.
			if (build.followUps[reopenedAt(build) + 1]?.update === undefined && reopenedAt(build) >= 0 && !isHeld(group)) delete group.hold;
		});
	}

	/**
	 * A merged piece's Build is open again to fix something (ADR-0050), in one write. The caller has made its worktree and
	 * branch again at `head`, where the feature's branch is. Either main's commit conflicts there, which it resolves as an
	 * `update`, or the conversation sends it back with what to correct (`note`). Its order is open again; its plan stays completed.
	 */
	reopenBuild(project: string, buildId: string, input: { head: string; gitDir: string; setup?: BuildRecord["setup"] } & (
		{ note: string } | { update: { from: string; files: readonly string[]; numbers?: readonly string[]; with: readonly string[]; branch: string } })): BuildRecord {
		const note = "note" in input ? this.#changeNote(input.note) : undefined;
		const state = this.#read(project);
		const build = findBuild(state, buildId);
		if (build.status !== "merged") throw new StoreError(`Build ${build.id} is ${build.status}, so it can't be opened again.`);
		const at = openPieces(state).find(({ group, order }) => group.feature?.branch === build.baseBranch && order?.buildId === build.id);
		if (!at?.group.merge || at.order!.state !== "done") throw new StoreError("That Build isn't a merged piece of an open feature.");
		if (input.head !== at.group.feature!.head) throw new StoreError("The feature's branch has moved, so that piece can't be opened there.");
		const now = this.#now();
		build.status = "active";
		build.gitDir = input.gitDir;
		if (input.setup) build.setup = { exit: input.setup.exit, timedOut: input.setup.timedOut, tail: input.setup.tail };
		build.followUps.push({ commit: input.head, summary: "Opened again", at: now, update: { from: input.head, files: [], with: [] } });
		if ("update" in input) {
			const { from, files, numbers, with: others, branch } = input.update;
			if (!files.length) throw new StoreError("Only a conflict opens a merged Build again.");
			build.pendingUpdate = { from, files: [...files], ...(numbers?.length ? { numbers: [...numbers] } : {}), with: [...others], at: now, branch };
		} else build.pendingChange = { note: note!, at: now, by: "conversation" };
		if (!isBuild(build)) throw new StoreError("Lokkit can't open this Build again: its details aren't in the form Lokkit expects.");
		Object.assign(at.order!, { state: "open", merge: true });
		delete at.order!.endedAt;
		delete at.order!.sentBack;
		this.#write(project, state);
		return build;
	}

	/**
	 * Build → discarded and its plan → draft again, in one write. The caller has removed the worktree
	 * and the branch. If the plan's thread has saved a newer draft meanwhile, the plan is cleared
	 * instead, so the thread keeps one draft and nothing is lost: either can be restored.
	 *
	 * ADR-0050: a piece of an open feature then waits for the user's answer, with its order open and no Build. A Build that
	 * was merged and is open again is merged as it was, its plan still completed, and the whole feature waits for the user.
	 */
	discardBuild(project: string, buildId: string): BuildRecord {
		return this.#change(project, buildId, (build, state) => {
			delete build.needsUser;
			delete build.pendingChange;
			delete build.pendingUpdate;
			delete build.planChange;
			const at = openPieces(state).find(({ order }) => order?.buildId === build.id);
			if (build.mergeCommit !== undefined) {
				build.status = "merged";
				build.followUps.splice(reopenedAt(build));
				if (![...build.ticks, ...build.followUps].some((c) => c.commit === build.told)) delete build.told;
				this.#endOrders(state, ofBuild(build), "done");
				if (at?.group.feature) at.group.hold = { reason: `You discarded the fix “${at.piece.title}” was making`, at: this.#now() };
				return;
			}
			build.status = "discarded";
			const plan = state.plans.find((p) => p.id === build.plan);
			if (plan) Object.assign(plan, { status: state.plans.some((p) => p.thread === plan.thread && p.status === "draft") ? "cleared" : "draft", told: plan.id });
			this.#endOrders(state, ofBuild(build), "stopped", "You discarded the Build");
			if (!at) return;
			if (!at.group.feature) return leaveOut(at.piece, at.order, this.#now());
			// Its order goes on with the draft there is now: this plan again, or the newer one that took its place.
			const order = at.order!;
			Object.assign(order, { state: "open", build: true, plan: state.plans.find((p) => p.thread === plan?.thread && p.status === "draft")?.id ?? build.plan });
			for (const key of ["buildId", "sentBack", "endedAt"] as const) delete order[key];
			at.piece.hold = {
				reason: BUILD_DISCARDED, at: this.#now(), question: `${BUILD_DISCARDED}. Finish the ${at.group.feature.title} without it?`, options: [{ label: FINISH_WITHOUT }, { label: BUILD_AGAIN }],
			};
		});
	}

	/** The project's setup command: one line, run in each new Build worktree. Empty removes it. */
	setSetupCommand(project: string, command: string): string | undefined {
		return this.#setCommand(project, "setupCommand", command);
	}

	/** The project's test command: one line, run in a Build's worktree before a merge ordered ahead. Empty removes it. */
	setTestCommand(project: string, command: string): string | undefined {
		return this.#setCommand(project, "testCommand", command);
	}

	#setCommand(project: string, which: "setupCommand" | "testCommand", command: string): string | undefined {
		const error = commandError(which, command);
		if (error !== undefined) throw new StoreError(error);
		const clean = command.trim();
		const state = this.#read(project);
		if ((state[which] ?? "") === clean) return state[which];
		if (clean) state[which] = clean;
		else delete state[which];
		this.#write(project, state);
		return state[which];
	}

	/**
	 * The project's own MCP servers (row 43). Only actions.ts calls this, after the user confirms a wider
	 * choice (a test checks). An empty list removes it.
	 */
	setMcpAllowlist(project: string, names: readonly string[]): string[] {
		if (!isMcpAllowlist(names)) {
			throw new StoreError(`An MCP allowlist is at most ${MAX_MCP_ALLOWLIST} different server names of letters, digits, - and _, never "lokkit".`);
		}
		const state = this.#read(project);
		const sorted = [...names].sort();
		if (JSON.stringify(state.mcpAllowlist ?? []) === JSON.stringify(sorted)) return state.mcpAllowlist ?? [];
		if (sorted.length) state.mcpAllowlist = sorted;
		else delete state.mcpAllowlist;
		this.#write(project, state);
		return state.mcpAllowlist ?? [];
	}

	/**
	 * Sets or (with undefined) removes one of the project's defaults (M9a). The agent must be one
	 * Lokkit knows; a model must be in that agent's saved list, and an effort one that model offers.
	 * Only a window request reaches this, never a tool (invariant 1). A refusal changes nothing.
	 */
	setDefault(project: string, role: DefaultRole, choice: Choice | undefined): Defaults {
		if (!DEFAULT_ROLES.includes(role)) throw new StoreError("That isn't a default Lokkit keeps.");
		const clean = choice === undefined ? undefined : this.#checkChoice(choice);
		const state = this.#read(project);
		const defaults: Defaults = { ...state.defaults };
		if (clean) defaults[role] = clean;
		else delete defaults[role];
		if (JSON.stringify(state.defaults ?? {}) === JSON.stringify(defaults)) return state.defaults ?? {};
		if (Object.keys(defaults).length) state.defaults = defaults;
		else delete state.defaults;
		this.#write(project, state);
		return state.defaults ?? {};
	}

	/**
	 * M9a: the project's defaults as the Defaults dialog saves them: both roles at once, a role left out
	 * removed. Every choice is checked before anything is written, so a refusal of either writes nothing.
	 * M9c: with the away time, a whole number of minutes from 1 to 240; left out, or 5, it's removed.
	 */
	setDefaults(project: string, next: unknown): Defaults {
		if (!isObject(next) || Object.getPrototypeOf(next) !== Object.prototype || !Object.keys(next).every((key) => DEFAULT_KEYS.includes(key))) {
			throw new StoreError("Those aren't defaults Lokkit keeps.");
		}
		const defaults: Defaults = {};
		for (const role of DEFAULT_ROLES) {
			if (Object.hasOwn(next, role)) defaults[role] = this.#checkChoice((next as Record<string, unknown>)[role]);
		}
		if (Object.hasOwn(next, "awayMinutes")) {
			const away = (next as Record<string, unknown>).awayMinutes;
			if (!isAwayMinutes(away)) throw new StoreError(`The away time must be a whole number of minutes from ${AWAY_MINUTES.min} to ${AWAY_MINUTES.max}.`);
			if (away !== AWAY_MINUTES.default) defaults.awayMinutes = away;
		}
		const state = this.#read(project);
		if (JSON.stringify(state.defaults ?? {}) === JSON.stringify(defaults)) return state.defaults ?? {};
		if (Object.keys(defaults).length) state.defaults = defaults;
		else delete state.defaults;
		this.#write(project, state);
		return state.defaults ?? {};
	}

	// A choice checked against models.json: exact keys, a known agent, a model from its list, an effort that model offers.
	#checkChoice(choice: unknown): Choice {
		const refuse = () => new StoreError("That agent, model or effort isn't one Lokkit has for it.");
		if (!isObject(choice) || Object.getPrototypeOf(choice) !== Object.prototype || !isChoiceRecord(choice)) throw refuse();
		const { cli, model, effort } = choice as unknown as Choice;
		if (model === undefined) return { cli };
		const found = this.models()[cli]?.list.find((m) => m.id === model);
		if (!found || (effort !== undefined && !found.efforts.includes(effort))) throw refuse();
		return { cli, model, ...(effort !== undefined ? { effort } : {}) };
	}

	// One change to an active Build. `change` returns false when there was nothing to change.
	#change(project: string, buildId: string, change: (build: BuildRecord, state: ProjectState) => boolean | void): BuildRecord {
		const state = this.#read(project);
		const build = active(findBuild(state, buildId));
		if (change(build, state) === false) return build;
		delete build.stopped;
		this.#write(project, state);
		return build;
	}

	// ── What each conversation was told of its work (ADR-0047) ──

	/**
	 * Records that `owner` is told of these events, in one write, or writes nothing and answers false when any of them
	 * isn't there to tell any more: its owner, its state or its key changed, or it was told meanwhile. The caller then
	 * works its batch out again. It isn't a change to the project, so onChange isn't called.
	 */
	markTold(project: string, owner: string, events: readonly Pick<WorkEvent, "plan" | "key">[]): boolean {
		const state = this.#read(project);
		const untold = workEvents(state).filter((e) => e.owner === owner && !e.told);
		if (!events.length || !events.every((e) => untold.some((u) => u.plan === e.plan && u.key === e.key))) return false;
		for (const { plan, key } of untold) {
			if (events.some((e) => e.plan === plan && e.key === key)) tell(state, plan, key);
		}
		this.#save(project, state);
		return true;
	}

	/** The Build's session ended by itself: kept until its conversation is told, if that left the Build paused. As markTold, no onChange. */
	recordStop(project: string, buildId: string): boolean {
		const state = this.#read(project);
		const build = findBuild(state, buildId);
		if (build.status !== "active" || markerOf(build) || isFinished(state.plans.find((p) => p.id === build.plan), build)) return false;
		build.stopped = { id: `s-${randomBytes(6).toString("hex")}` };
		this.#save(project, state);
		return true;
	}

	/** The Build's session runs again, so its last stop is over. As markTold, no onChange; with no stop, no write. */
	clearStop(project: string, buildId: string): void {
		const state = this.#read(project);
		const build = findBuild(state, buildId);
		if (!build.stopped) return;
		delete build.stopped;
		this.#save(project, state);
	}

	#tracker(project: string, state: ProjectState, buildId: string): Tracker {
		const build = findBuild(state, buildId);
		const { plan, text, tasks: planTasks } = this.getPlan(project, build.plan);
		const tasks = planTasks.map((task) => {
			const tick = build.ticks.find((t) => t.task === task.id);
			return { ...task, done: tick !== undefined, ...(tick ? { commit: tick.commit } : {}) };
		});
		const next = tasks.find((task) => !task.done);
		return { build, plan, text, tasks, ...(next ? { next } : {}), ready: build.status === "active" && !next && !build.pendingChange && !build.pendingUpdate && !build.planChange };
	}

	/** Adds notes to a thread. Each is checked; one bad note refuses the whole call. */
	addNotes(project: string, thread: string, notes: readonly { type: string; text: string }[]): NoteRecord[] {
		requireId(thread, "thread");
		if (!Array.isArray(notes) || notes.length === 0) throw new StoreError("Give at least one note.");
		if (notes.length > MAX_NOTES_PER_CALL) throw new StoreError(`At most ${MAX_NOTES_PER_CALL} notes per call.`);
		const problems = notes.flatMap((note, i) => {
			const type = (note as { type?: unknown })?.type;
			const text = (note as { text?: unknown })?.text;
			if (!(NOTE_TYPES as readonly unknown[]).includes(type)) return [`Note ${i + 1}: type must be one of ${NOTE_TYPES.join(", ")}.`];
			if (typeof text !== "string" || !text.trim()) return [`Note ${i + 1}: text is empty.`];
			if (text.length > MAX_NOTE_CHARS) return [`Note ${i + 1}: text is ${text.length} characters; the limit is ${MAX_NOTE_CHARS}.`];
			if (UNSAFE.test(text) || !text.isWellFormed()) return [`Note ${i + 1}: text has control characters or broken Unicode.`];
			return [];
		});
		if (problems.length) throw new StoreError("The notes weren't saved:", problems);
		const state = this.#read(project);
		if (state.notes.length + notes.length > MAX_NOTES) throw new StoreError(`This project already has ${state.notes.length} notes; Lokkit's limit is ${MAX_NOTES}.`);
		const createdAt = this.#now();
		const added = notes.map(({ type, text }) => ({ id: `n-${randomBytes(6).toString("hex")}`, thread, type: type as NoteType, text: text.trim(), createdAt }));
		state.notes.push(...added);
		this.#write(project, state);
		return added;
	}

	/** One thread's notes, or every thread's when `thread` is undefined, oldest first. */
	listNotes(project: string, thread?: string): NoteRecord[] {
		const { notes } = this.#read(project);
		return thread === undefined ? notes : notes.filter((n) => n.thread === thread);
	}

	/** Adds a thread, or updates the saved one with the same id. */
	upsertThread(project: string, record: ThreadRecord): ThreadRecord {
		requireId(record.id, "thread");
		const state = this.#read(project);
		const merged = this.#putThread(state, record);
		this.#write(project, state);
		return merged;
	}

	#putThread(state: ProjectState, record: ThreadRecord): ThreadRecord {
		const index = state.threads.findIndex((t) => t.id === record.id);
		// A Build thread is made by createBuild only, and stays its Build's.
		const before = state.threads[index];
		if ((before?.mode === "build" || record.mode === "build") && (before?.mode !== record.mode || (record.build ?? before.build) !== before.build)) {
			throw new StoreError("A Build's thread is made when its Build is approved, and can't change mode or Build.");
		}
		// The agent's own fields come whole from the record, which Sessions always sends complete: a switch
		// to the other agent (M8b) leaves none of the old agent's session id, model or effort behind.
		const merged = index === -1 ? record : { ...withoutAgentFields(state.threads[index]!), ...record };
		// git's own words, so checked before they are kept: one that this file can't hold isn't known.
		if (!isLastBranch(merged)) delete merged.branch;
		if (before?.title) merged.title = before.title;
		if (before?.startedBy) merged.startedBy = before.startedBy;
		// L24: activity never goes back: a save for another reason (an exit, a model, a Build's reopened session) doesn't move it.
		if (before && before.lastActiveAt > merged.lastActiveAt) merged.lastActiveAt = before.lastActiveAt;
		if (merged.startedBy !== undefined && (merged.mode !== "plan" || !state.threads.some(t => t.mode === "home" && t.id === merged.startedBy))) {
			throw new StoreError("Invalid planner conversation.");
		}
		if (before?.mode === "home" && merged.mode !== "home" && state.threads.some(t => t.startedBy === before.id)) throw new StoreError("A planner needs its conversation.");
		if (index === -1) {
			if (merged.mode === "home" && !state.threads.some(t => t.mode === "home")) adoptOpenWork(state, merged.id);
			state.threads.push(merged);
		}
		else state.threads[index] = merged;
		return merged;
	}

	renameThread(project: string, id: string, title: string): ThreadRecord {
		const clean = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
		if (!clean || clean.length > MAX_THREAD_TITLE || UNSAFE.test(clean) || !clean.isWellFormed()) {
			throw new StoreError(`A thread title is 1 to ${MAX_THREAD_TITLE} characters of text.`);
		}
		const state = this.#read(project);
		const thread = state.threads.find((t) => t.id === id);
		if (!thread) throw new StoreError("That thread isn't saved in this project.");
		thread.title = clean;
		this.#write(project, state);
		return thread;
	}

	/**
	 * Appends one event to the conversation's log. Only the kinds in LOGGED_EVENTS are kept, each
	 * cleaned by chatEvent. A log that would pass MAX_CONVERSATION_BYTES isn't written to.
	 */
	appendConversation(project: string, thread: string, event: ChatEvent): void {
		const line = logLine(event);
		if (line === null) throw new StoreError("That event isn't one a conversation's log keeps.");
		const path = this.#conversation(project, thread, true);
		let size = 0;
		try {
			size = statSync(path).size;
		} catch (error) {
			if (code(error) !== "ENOENT") throw new StoreError(`Lokkit can't read this conversation's log (${code(error)}).`);
		}
		// A torn last line (a crash mid-append) gets its own line ended first, so this event isn't joined to it.
		const text = size > 0 && !endsWithNewline(path, size) ? `\n${line}` : line;
		if (size + Buffer.byteLength(text, "utf8") > MAX_CONVERSATION_BYTES) throw new StoreError(LOG_FULL);
		try {
			appendFileSync(path, text, { mode: 0o600 });
		} catch (error) {
			throw new StoreError(`Lokkit can't save this conversation's log (${code(error)}).`);
		}
	}

	/**
	 * Writes a whole log for a conversation that has none, as when an older thread's history is
	 * imported. Returns false, writing nothing, when a log exists. When the events pass the cap, the
	 * oldest are left out.
	 */
	importConversation(project: string, thread: string, events: readonly ChatEvent[]): boolean {
		const path = this.#conversation(project, thread, true);
		if (existsSync(path)) return false;
		const lines = events.map(logLine).filter((line) => line !== null);
		let bytes = 0;
		let first = lines.length;
		while (first > 0 && bytes + Buffer.byteLength(lines[first - 1]!, "utf8") <= MAX_CONVERSATION_BYTES) bytes += Buffer.byteLength(lines[--first]!, "utf8");
		const temp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
		try {
			writeFileSync(temp, lines.slice(first).join(""), { flag: "wx", mode: 0o600 });
			linkSync(temp, path); // fails if a log appeared meanwhile: an import never overwrites
			return true;
		} catch (error) {
			if (code(error) === "EEXIST") return false;
			throw new StoreError(`Lokkit can't save this conversation's earlier messages (${code(error)}).`);
		} finally {
			rmSync(temp, { force: true });
		}
	}

	/** The conversation's logged events, oldest first; a line that doesn't parse or check out is skipped. */
	readConversation(project: string, thread: string): LoggedEvent[] {
		const path = this.#conversation(project, thread, false);
		let text: string;
		try {
			text = readFileSync(path, "utf8");
		} catch (error) {
			if (code(error) === "ENOENT") return [];
			throw new StoreError(`Lokkit can't read this conversation's log (${code(error)}).`);
		}
		const events: LoggedEvent[] = [];
		for (const line of text.split("\n")) {
			if (!line) continue;
			let event: ChatEvent | null;
			try {
				event = chatEvent(JSON.parse(line));
			} catch {
				continue;
			}
			if (event && isLogged(event)) events.push(event);
		}
		return events;
	}

	hasConversation(project: string, thread: string): boolean {
		return existsSync(this.#conversation(project, thread, false));
	}

	/** Saves an agent's reported model list in models.json, for Build approval and the window. */
	setModels(cli: Cli, list: ModelOption[]): void {
		if (!isCli(cli) || !isModelList(list)) throw new StoreError("That model list isn't one Lokkit keeps.");
		const saved = this.models();
		saved[cli] = { list: list.map(({ id, label, efforts }) => ({ id, label, efforts: [...efforts] })), at: this.#now() };
		this.#writeRoot("models.json", { version: MODELS_VERSION, ...saved }, "the model list");
	}

	/** Each agent's last reported model list. A missing or unreadable models.json gives none: the lists are reported again. */
	models(): SavedModels {
		let data: Fields;
		try {
			const parsed: unknown = JSON.parse(readFileSync(join(this.#root, "models.json"), "utf8"));
			if (!isObject(parsed) || parsed.version !== MODELS_VERSION) return {};
			data = parsed;
		} catch {
			return {};
		}
		const saved: SavedModels = {};
		for (const cli of ["claude", "codex"] as const) {
			const entry = data[cli];
			if (isObject(entry) && isModelList(entry.list) && isText(entry.at)) saved[cli] = { list: entry.list, at: entry.at as string };
		}
		return saved;
	}

	/**
	 * The whole app's settings. With no settings.json, the start values. A file that is damaged, of another version, or
	 * holds anything Lokkit doesn't know gives the start values with an error, and stays as it is until the user's next change.
	 */
	appSettings(): AppSettingsView {
		const { settings, error } = this.#settings();
		return { ...settings, ...(error !== undefined ? { error } : {}) };
	}

	/** The servers added in Lokkit, their keys encrypted, and the names on for all projects. Never for a page: actions.ts makes its view. */
	connections(): Connections {
		const { servers, everywhere } = this.#settings();
		return { servers, everywhere };
	}

	/** Saves both, in one write. Only actions.ts calls this, after the user confirms a wider choice (a test checks). */
	setConnections({ servers, everywhere }: Connections): void {
		if (!isServerList(servers) || !isMcpAllowlist(everywhere)) throw new StoreError("Lokkit can't save those servers.");
		const saved = this.#settings();
		this.#writeSettings(saved.settings, { ...saved, servers, everywhere: [...everywhere].sort() });
	}

	/** The servers that run in a project: its own list, then those on for all projects. */
	serversOn(project: string): string[] {
		return [...new Set([...this.snapshot(project).mcpAllowlist ?? [], ...this.#settings().everywhere])];
	}

	/** Whether a server is on anywhere: for all projects, or in one saved project. */
	serverOn(name: string): boolean {
		return this.#settings().everywhere.includes(name) || this.allowlists().some((l) => l.names.includes(name));
	}

	/** Every saved project's own list of servers that are on, for "Also on in". One whose state can't be read has none here. */
	allowlists(): { path: string; names: string[] }[] {
		return this.#saved().flatMap(({ path, state }) => state?.mcpAllowlist ? [{ path, names: state.mcpAllowlist }] : []);
	}

	/** The connectors a project's conversations get: its own, then those on for all projects, each name once. */
	connectorsOn(project: string): Connector[] {
		const own = this.snapshot(project).connectors ?? [];
		return [...own, ...this.#settings().connectors.filter((c) => !own.some((o) => o.name === c.name))];
	}

	/** Where each connector is on: for all projects, and each saved project's own list. Never for a page: actions.ts makes its view. */
	connectorLists(): { everywhere: Connector[]; lists: { path: string; connectors: Connector[] }[] } {
		return { everywhere: this.#settings().connectors, lists: this.#saved().flatMap(({ path, state }) => state?.connectors ? [{ path, connectors: state.connectors }] : []) };
	}

	/** Saves a project's connectors, or (with null) those on for all projects. The same list again writes nothing. Only actions.ts calls this. */
	setConnectors(project: string | null, connectors: readonly Connector[]): void {
		if (!isConnectorList(connectors)) throw new StoreError("Lokkit can't save those connectors.");
		const sorted = [...connectors].sort((a, b) => (a.name < b.name ? -1 : 1));
		if (project === null) {
			const saved = this.#settings();
			if (JSON.stringify(saved.connectors) !== JSON.stringify(sorted)) this.#writeSettings(saved.settings, { ...saved, connectors: sorted });
			return;
		}
		const state = this.#read(project);
		if (JSON.stringify(state.connectors ?? []) === JSON.stringify(sorted)) return;
		if (sorted.length) state.connectors = sorted;
		else delete state.connectors;
		this.#write(project, state);
	}

	// settings.json, whole. Anything in it that Lokkit doesn't know makes all of it the start values: nothing is on for all projects.
	#settings(): Everywhere & { settings: AppSettings; error?: string } {
		const settings = { ...START_SETTINGS, quiet: [...START_SETTINGS.quiet] };
		try {
			const parsed: unknown = JSON.parse(readFileSync(join(this.#root, "settings.json"), "utf8"));
			if (!isObject(parsed)) throw new Error("not an object");
			const { version, servers = [], everywhere = [], connectors = [], ...saved } = parsed;
			if (version !== SETTINGS_VERSION || !Object.entries(saved).every(([name, value]) => isAppSetting(name, value)) || !isServerList(servers) || !isMcpAllowlist(everywhere) || !isConnectorList(connectors)) throw new Error("not known");
			return { settings: { ...settings, ...saved }, servers, everywhere, connectors };
		} catch (error) {
			return { settings, servers: [], everywhere: [], connectors: [], ...(code(error) === "ENOENT" ? {} : { error: SETTINGS_UNREAD }) };
		}
	}

	#writeSettings(settings: AppSettings, { servers, everywhere, connectors }: Everywhere): void {
		this.#writeRoot("settings.json", {
			version: SETTINGS_VERSION, ...settings, ...(servers.length ? { servers } : {}), ...(everywhere.length ? { everywhere } : {}), ...(connectors.length ? { connectors } : {}),
		}, "your settings");
	}

	/** Saves one of the whole app's settings, and answers them all. A failed write leaves the file as it was. */
	setAppSetting({ name, value }: AppSetting): AppSettingsView {
		if (!isAppSetting(name, value)) throw new StoreError("That isn't a setting Lokkit has.");
		const saved = this.#settings();
		const settings = { ...saved.settings, [name]: value };
		this.#writeSettings(settings, saved);
		return settings;
	}

	/** Remembers the project to reopen at launch. The same path again writes nothing. */
	setLastProject(path: string): void {
		if (!isProjectPath(path)) throw new StoreError("That isn't a project's path.");
		if (this.#last() === path) return;
		this.#writeRoot("last.json", { version: LAST_VERSION, path }, "which project was open last");
	}

	/**
	 * The path of the project to reopen: the one saved, or with none saved (a missing, damaged or unknown
	 * last.json) the most recently active one. The path isn't checked here: the folder may be gone.
	 */
	lastProject(): string | undefined {
		return this.#last() ?? this.#saved().find((p) => p.lastActiveAt !== undefined)?.path;
	}

	/**
	 * The open screen's list: the most recently active projects, then those with no threads, by name.
	 * The last project always has a place, the last one if it's older than the rest; `selected` is its key. `home`
	 * is the user's home folder, shown as "~". `own`, an open project, takes the last one's place, saved or not.
	 */
	recentProjects(home: string, own?: string): { projects: RecentProject[]; selected?: string } {
		const saved = this.#saved();
		if (own !== undefined && !saved.some((p) => p.path === own)) saved.push({ key: projectKey(own), path: own });
		const last = own ?? this.lastProject();
		const selected = saved.find((p) => p.path === last);
		const listed = saved.slice(0, MAX_RECENT_PROJECTS);
		if (selected && !listed.includes(selected)) listed[MAX_RECENT_PROJECTS - 1] = selected;
		return { projects: listed.map((p) => recentProject(p, home)), ...(selected ? { selected: selected.key } : {}) };
	}

	/** The path a saved project's key stands for, or undefined for a key that isn't one. */
	savedPath(key: string): string | undefined {
		return typeof key === "string" && KEY.test(key) ? this.#savedProject(key)?.path : undefined;
	}

	/** Saved state whose project folder no longer exists, as after a move or rename. */
	orphans(): Orphan[] {
		// Unreadable state isn't offered; it stays on disk.
		return this.#saved().flatMap(({ key, path, state }) => !state || existsSync(path) ? []
			: [{ key, path, plans: state.plans.length, threads: state.threads.length, builds: state.builds.filter((b) => b.status === "active").length }]);
	}

	/**
	 * Moves an orphan's state into `project`'s. Bodies are copied first, then the merged state is
	 * written, then the old folder goes, so a failure part-way leaves a duplicate, never a loss.
	 */
	relink(fromKey: string, project: string): ProjectState {
		if (!KEY.test(fromKey)) throw new StoreError("That isn't a saved project.");
		const toKey = projectKey(project);
		if (fromKey === toKey) throw new StoreError("That state already belongs to this project.");
		const from = join(this.#root, fromKey);
		let old: ProjectState;
		try {
			if (existsSync(readProjectFile(from).path)) throw new StoreError("That project's folder still exists, so its state isn't moved.");
			old = parseState(readFileSync(join(from, "state.json"), "utf8"));
		} catch (error) {
			if (error instanceof StoreError) throw error;
			throw new StoreError(`Lokkit can't read that saved project (${code(error)}).`);
		}
		const state = this.#read(project);
		if (state.plans.length + old.plans.length > MAX_PLANS || state.notes.length + old.notes.length > MAX_NOTES || state.builds.length + old.builds.length > MAX_BUILDS
			|| (state.offers?.length ?? 0) + (old.offers?.length ?? 0) > MAX_OFFERS || (state.orders?.length ?? 0) + (old.orders?.length ?? 0) > MAX_ORDERS
			|| (state.groups?.length ?? 0) + (old.groups?.length ?? 0) > MAX_GROUPS) {
			throw new StoreError("Together the two projects would pass Lokkit's limits on plans, notes, Builds, commit offers or orders.");
		}
		const dir = this.#dir(project, true);
		mkdirSync(join(dir, "plans"), { recursive: true, mode: 0o700 });
		for (const plan of old.plans) {
			if (state.plans.some((p) => p.id === plan.id)) continue;
			try {
				copyFileSync(join(from, "plans", `${plan.id}.md`), join(dir, "plans", `${plan.id}.md`), constants.COPYFILE_EXCL);
			} catch (error) {
				if (code(error) !== "EEXIST") throw new StoreError(`Lokkit can't copy plan ${plan.id} (${code(error)}).`);
			}
			chmodSync(join(dir, "plans", `${plan.id}.md`), 0o600);
		}
		let logs: string[] = [];
		try {
			logs = readdirSync(join(from, "conversations")).filter((name) => LOG_FILE.test(name));
		} catch (error) {
			if (code(error) !== "ENOENT") throw new StoreError(`Lokkit can't read that project's conversations (${code(error)}).`);
		}
		if (logs.length) mkdirSync(join(dir, "conversations"), { recursive: true, mode: 0o700 });
		for (const name of logs) {
			try {
				copyFileSync(join(from, "conversations", name), join(dir, "conversations", name), constants.COPYFILE_EXCL);
			} catch (error) {
				if (code(error) !== "EEXIST") throw new StoreError(`Lokkit can't copy conversation ${name} (${code(error)}).`);
				continue; // this project's own log for the thread stays
			}
			chmodSync(join(dir, "conversations", name), 0o600);
		}
		const merge = <T extends { id: string }>(a: T[], b: T[]) => [...a, ...b.filter((x) => !a.some((y) => y.id === x.id))];
		const setupCommand = state.setupCommand ?? old.setupCommand;
		const testCommand = state.testCommand ?? old.testCommand;
		const connectors = state.connectors ?? old.connectors;
		const mcpAllowlist = state.mcpAllowlist ?? old.mcpAllowlist;
		const defaults = state.defaults ?? old.defaults;
		const merged: ProjectState = {
			version: STATE_VERSION, threads: merge(state.threads, old.threads), plans: merge(state.plans, old.plans), notes: merge(state.notes, old.notes),
			builds: merge(state.builds, old.builds), ...(setupCommand !== undefined ? { setupCommand } : {}), ...(mcpAllowlist !== undefined ? { mcpAllowlist } : {}),
			...(defaults !== undefined ? { defaults } : {}), ...(testCommand !== undefined ? { testCommand } : {}), ...(connectors !== undefined ? { connectors } : {}),
		};
		const offers = merge(state.offers ?? [], old.offers ?? []);
		if (offers.length) merged.offers = offers;
		// A merge's folder doesn't survive a move either, so the old folder's aren't kept.
		if (state.fixes) merged.fixes = state.fixes;
		// A Build doesn't survive a move, so no order from the old folder goes on.
		for (const group of old.groups ?? []) if (group.state === "open") cancelGroup(old, group, this.#now());
		const groups = merge(state.groups ?? [], old.groups ?? []);
		if (groups.length) merged.groups = groups;
		this.#endOrders(old, () => true, "stopped", "The project moved, so its Builds can't go on");
		const orders = merge(state.orders ?? [], old.orders ?? []);
		if (orders.length) merged.orders = orders;
		this.#write(project, merged);
		rmSync(from, { recursive: true, force: true });
		return merged;
	}

	// ── Commit offers (M10c; ADR-0032) ──

	/**
	 * Saves a conversation's checked commit offer. The caller (offers.ts) has already kept only files that
	 * changed during the conversation's claim; this checks the shapes and limits again. At the cap the
	 * oldest committed or empty offer goes; with none to drop, the offer is refused. Nothing is written on a refusal.
	 *
	 * L25: a file already in an open offer of this conversation updates that offer, which keeps its id, place, state
	 * and other files; only the rest make a new offer, so an open offer never gains a file. The updated offer takes
	 * the new message when it covers everything the offer has left. `contents`: what each file holds now.
	 */
	addOffer(project: string, conversation: string, files: readonly string[], message: string, contents: ReadonlyMap<string, string> = new Map()): SavedOffer {
		const paths = offerFiles(files);
		const text = offerMessage(message);
		const state = this.#read(project);
		if (!state.threads.some((t) => t.id === conversation && t.mode === "home")) throw new StoreError("Only a conversation of this project can offer a commit.");
		dedupeOffers(state);
		const offers = [...(state.offers ?? [])];
		const again: SavedOffer["again"] = [];
		for (const offer of offers) {
			if (offer.conversation !== conversation || !isOpenOffer(offer)) continue;
			const left = offerLeft(offer);
			const repeated = paths.filter((path) => left.includes(path));
			if (!repeated.length) continue;
			offer.prints = [...(offer.prints ?? []).filter((p) => !repeated.includes(p.path)), ...printsOf(repeated, contents)];
			setChanged(offer, (offer.changed ?? []).filter((path) => !repeated.includes(path)));
			if (left.every((path) => repeated.includes(path))) offer.message = text;
			again.push({ offer, files: repeated });
		}
		const fresh = paths.filter((path) => !again.some((a) => a.files.includes(path)));
		if (!fresh.length) {
			this.#write(project, state);
			return { again };
		}
		if (offers.length >= MAX_OFFERS) {
			const settled = offers.findIndex((o) => o.state === "committed" || o.state === "empty");
			if (settled < 0) throw new StoreError(`This project already keeps ${MAX_OFFERS} open commit offers. Commit or settle some first.`);
			offers.splice(settled, 1);
		}
		let id: string;
		do id = `o-${randomBytes(6).toString("hex")}`; while (offers.some((o) => o.id === id));
		const prints = printsOf(fresh, contents);
		const offer: OfferRecord = { id, conversation, files: fresh, message: text, state: "offered", at: this.#now(), taken: [], ...(prints.length ? { prints } : {}) };
		offers.push(offer);
		state.offers = offers;
		this.#write(project, state);
		return { offer, again };
	}

	/**
	 * L25: brings the open offers in line with the checkout, in one write, or none when nothing changed. `contents`: what
	 * each uncommitted file holds; `only`: the paths it was read for, when not all. A file no longer uncommitted has
	 * nothing left, for good; one that holds something else is marked changed; an offer with nothing left is empty. A file
	 * in two open offers of one conversation, from before addOffer updated them, stays in the newest.
	 */
	reconcileOffers(project: string, contents: ReadonlyMap<string, string>, only?: ReadonlySet<string>): void {
		const state = this.#read(project);
		if (!state.offers?.some(isOpenOffer)) return;
		const before = JSON.stringify(state.offers);
		dedupeOffers(state);
		for (const offer of state.offers) {
			if (!isOpenOffer(offer)) continue;
			for (const path of offerLeft(offer)) {
				if (only && !only.has(path)) continue;
				const now = contents.get(path);
				const print = offer.prints?.find((p) => p.path === path);
				if (now === undefined) offer.clean = [...(offer.clean ?? []), path];
				const changed = now !== undefined && (print?.offered !== undefined ? print.offered !== now : print?.checked !== undefined);
				setChanged(offer, [...(offer.changed ?? []).filter((p) => p !== path), ...(changed ? [path] : [])]);
			}
			settleOffer(offer);
		}
		if (JSON.stringify(state.offers) !== before) this.#write(project, state);
	}

	/** L25: a Commit found files that aren't what was offered and committed nothing: the next one is for `contents`. */
	recordChecked(project: string, id: string, contents: ReadonlyMap<string, string>): OfferRecord {
		return this.#offer(project, id, (offer) => {
			const prints = new Map((offer.prints ?? []).map((p) => [p.path, p]));
			const changed = new Set(offer.changed);
			for (const path of offerLeft(offer)) {
				const now = contents.get(path);
				const print = prints.get(path);
				if (now === undefined || print?.offered === now) continue;
				prints.set(path, { path, ...(print?.offered !== undefined ? { offered: print.offered } : {}), checked: now });
				changed.add(path);
			}
			offer.prints = [...prints.values()];
			setChanged(offer, [...changed]);
		});
	}

	/** Not now: an offered offer becomes declined. A declined one stays so; a settled one is refused. */
	declineOffer(project: string, id: string): OfferRecord {
		return this.#offer(project, id, (offer) => {
			if (offer.state === "declined") return false;
			offer.state = "declined";
		});
	}

	/**
	 * The user's Commit went in. In the same write, every other open offer that lists one of the
	 * committed files records that this commit took it (the shared-file rule).
	 */
	recordCommit(project: string, id: string, commit: { sha: string; branch: string; files: readonly string[] }): OfferRecord {
		if (!COMMIT.test(String(commit.sha))) throw new StoreError("A commit needs its full commit id.");
		if (!isLine(commit.branch, 255)) throw new StoreError("A commit needs its branch.");
		return this.#offer(project, id, (offer, state) => {
			const files = [...new Set(commit.files)];
			if (!files.length || !files.every((f) => offer.files.includes(f))) throw new StoreError("A commit records only files of its own offer.");
			offer.state = "committed";
			offer.commit = { sha: commit.sha, branch: commit.branch, files, at: this.#now() };
			for (const other of state.offers ?? []) {
				if (other === offer || (other.state !== "offered" && other.state !== "declined")) continue;
				for (const path of files) {
					if (offerLeft(other).includes(path)) other.taken.push({ path, offer: id, sha: commit.sha });
				}
				setChanged(other, other.changed ?? []);
				settleOffer(other);
			}
		});
	}

	/** The user's Commit found nothing left to commit. */
	recordEmpty(project: string, id: string): OfferRecord {
		return this.#offer(project, id, (offer) => {
			offer.state = "empty";
		});
	}

	// One open offer changed in one write; `false` from change means nothing changed, so nothing is written.
	#offer(project: string, id: string, change: (offer: OfferRecord, state: ProjectState) => void | false): OfferRecord {
		const state = this.#read(project);
		const offer = state.offers?.find((o) => o.id === id);
		if (!offer) throw new StoreError("That commit offer is no longer kept.");
		if (offer.state !== "offered" && offer.state !== "declined") throw new StoreError(offer.state === "committed" ? "That offer is already committed." : "That offer has nothing left to commit.");
		if (change(offer, state) !== false) this.#write(project, state);
		return offer;
	}

	// ── Clashing pulls that conversations merge (ADR-0055) ──

	/** Saves one before its folder is made. One at a time for each project. */
	addFix(project: string, fix: Omit<FixRecord, "at" | "state">): FixRecord {
		const state = this.#read(project);
		if (state.fixes?.some((one) => !isEndedFix(one))) throw new StoreError("The two versions are being merged already.");
		if (!state.threads.some((t) => t.id === fix.conversation && t.mode === "home")) throw new StoreError("Only a conversation of this project can merge the two versions.");
		const record: FixRecord = { ...fix, at: this.#now(), state: "merging" };
		if (!isFix(record)) throw new StoreError("Lokkit can't save this merge.");
		state.fixes = [...(state.fixes ?? []), record];
		this.#write(project, state);
		return record;
	}

	/** Its next step. One that is over never changes again, and keeps only what its card shows. */
	changeFix(project: string, id: string, change: Partial<Pick<FixRecord, "state" | "gitDir" | "start" | "files" | "commit" | "card">>): void {
		const state = this.#read(project);
		const at = (state.fixes ?? []).findIndex((one) => one.id === id);
		const fix = state.fixes?.[at];
		if (!fix || isEndedFix(fix)) throw new StoreError("That merge is no longer kept.");
		const next: FixRecord = { ...fix, ...change };
		if (isEndedFix(next)) {
			delete next.gitDir;
			delete next.start;
			if (next.files) Object.assign(next, { files: next.files.slice(0, MAX_LISTED), total: next.files.length });
		}
		if (!isFix(next)) throw new StoreError("Lokkit can't save this merge.");
		state.fixes![at] = next;
		this.#write(project, state);
	}

	/** Nothing is left of an ended one's folder. Without a card nobody can see it, so it goes too; so does the oldest past MAX_FIXES. */
	forgetFix(project: string, id: string): void {
		const state = this.#read(project);
		const fix = state.fixes?.find((one) => one.id === id);
		if (!fix || !isEndedFix(fix)) return;
		delete fix.worktree;
		const kept = state.fixes!.filter((one) => one !== fix || fix.card !== undefined);
		const over = kept.filter((one) => isEndedFix(one) && one.worktree === undefined);
		const old = new Set(over.slice(0, Math.max(0, over.length - MAX_FIXES)));
		state.fixes = kept.filter((one) => !old.has(one));
		if (!state.fixes.length) delete state.fixes;
		this.#write(project, state);
	}

	// ── Orders (ADR-0042) ──

	/**
	 * Records an order. Its target must be in this project: a planner, a plan, or a plan's Build. An older open
	 * order for the same planner, plan or Build stops, "Replaced by a newer order", in the same write. At most
	 * MAX_OPEN_ORDERS stay open (D9); at MAX_ORDERS the oldest ended order goes. A refusal writes nothing.
	 */
	takeOrder(project: string, input: OrderInput): OrderRecord {
		const state = this.#read(project);
		const at = this.#now();
		if (workInGroup(state, input)) throw new StoreError(IN_GROUP);
		const order = this.#addOrder(state, input, at);
		this.#write(project, state);
		return order;
	}

	/** Checks a new open order and adds it, in the caller's write: it replaces an open single order for the same work. */
	#addOrder(state: ProjectState, input: OrderInput & { group?: string }, at: string): OrderRecord {
		let id: string;
		do id = `r-${randomBytes(6).toString("hex")}`; while (state.orders?.some((o) => o.id === id));
		const order: OrderRecord = {
			id, conversation: input.conversation, build: input.build, merge: input.merge,
			...(input.planner !== undefined ? { planner: input.planner } : {}), ...(input.plan !== undefined ? { plan: input.plan } : {}),
			...(input.buildId !== undefined ? { buildId: input.buildId } : {}), ...(input.head !== undefined ? { head: input.head } : {}),
			said: input.said, state: "open", at, ...(input.group !== undefined ? { group: input.group } : {}), ...(input.branch !== undefined ? { branch: input.branch } : {}),
		};
		if (!isOrder(order) || !state.threads.some((t) => t.id === order.conversation && t.mode === "home")) throw new StoreError("Lokkit can't record this order: its details aren't in the form Lokkit expects.");
		if (order.planner !== undefined && !state.threads.some((t) => t.id === order.planner && t.mode === "plan")) throw new StoreError("There's no such planner in this project.");
		if (order.plan !== undefined && !state.plans.some((p) => p.id === order.plan)) throw new StoreError(`There's no plan ${JSON.stringify(order.plan)} in this project.`);
		if (order.buildId !== undefined && !state.builds.some((b) => b.id === order.buildId && b.plan === order.plan)) throw new StoreError(`There's no Build ${JSON.stringify(order.buildId)} of that plan in this project.`);
		const orders = [...(state.orders ?? [])];
		const replaced = orders.filter((o) => o.state === "open" && o.group === undefined && sameWork(state, o, order));
		if (orders.filter((o) => o.state === "open").length - replaced.length >= MAX_OPEN_ORDERS) {
			throw new StoreError(`This project already has ${MAX_OPEN_ORDERS} open orders. Cancel or finish some first.`);
		}
		if (orders.length >= MAX_ORDERS) {
			// Never one that a piece names while its group is open, or is a feature that can go on.
			const named = new Set((state.groups ?? []).filter((g) => g.state === "open" || notInMain(g)).flatMap((g) => g.pieces.map((p) => p.order)));
			const ended = orders.findIndex((o) => o.state !== "open" && !named.has(o.id));
			if (ended < 0) throw new StoreError(`This project already keeps ${MAX_ORDERS} orders. Cancel or finish some first.`);
			orders.splice(ended, 1);
		}
		for (const old of replaced) endOrder(old, "stopped", at, "Replaced by a newer order");
		orders.push(order);
		state.orders = orders;
		return order;
	}

	/**
	 * An open order's Build was started: it now names the plan and the Build, and an order to build only is done.
	 * createBuild already does this in its own write; an order that already names this Build writes nothing.
	 */
	orderBuilt(project: string, id: string, plan: string, buildId: string): OrderRecord {
		const state = this.#read(project);
		const order = findOrder(state, id);
		if (order.plan === plan && order.buildId === buildId) return order;
		if (order.state !== "open") throw new StoreError("That order has already ended.");
		if (order.buildId !== undefined || !state.builds.some((b) => b.id === buildId && b.plan === plan)) throw new StoreError("That Build isn't the one this order is for.");
		Object.assign(order, { plan, buildId });
		if (!order.merge) endOrder(order, "done", this.#now());
		this.#write(project, state);
		return order;
	}

	/** Ends an open order: done, canceled, or stopped with a one-line reason. An order that already ended is refused. */
	endOrder(project: string, id: string, to: Exclude<OrderState, "open">, reason?: string): OrderRecord {
		if (to !== "done" && to !== "stopped" && to !== "canceled") throw new StoreError("An order ends as done, stopped or canceled.");
		if ((to === "stopped") !== (reason !== undefined)) throw new StoreError("A stopped order needs its reason, and only a stopped one has one.");
		const line = reason === undefined ? undefined : words(reason, MAX_ORDER_REASON, "A reason");
		const state = this.#read(project);
		const order = findOrder(state, id);
		if (order.state !== "open") throw new StoreError("That order has already ended.");
		if (order.group !== undefined) throw new StoreError("That order is one piece of a larger one, so it doesn't end by itself.");
		endOrder(order, to, this.#now(), line);
		this.#write(project, state);
		return order;
	}

	// ── Groups (ADR-0049) ──

	/**
	 * Records an order for several pieces of work, with an order of its own for each piece that names existing work, in one
	 * write. It replaces an open single order for the same work; work in another open group is refused. At MAX_GROUPS the
	 * oldest ended one goes, a feature that isn't in main last. A refusal writes nothing.
	 */
	takeGroup(project: string, input: GroupInput): GroupRecord {
		const state = this.#read(project);
		const at = this.#now();
		const groups = [...(state.groups ?? [])];
		const { conversation, said, build, merge, baseBranch, feature } = input;
		let id = input.id ?? "";
		if (!feature) do id = `g-${randomBytes(6).toString("hex")}`; while (groups.some((g) => g.id === id));
		const group: GroupRecord = {
			id, conversation, said, build, merge, baseBranch, state: "open", at,
			...(feature ? { feature: { ...feature, title: words(feature.title, MAX_FEATURE_TITLE, "A feature's title"), head: feature.baseSha } } : {}),
			pieces: input.pieces.map(({ title, line, planner, plan, after }) => ({
				title: words(title, MAX_PIECE_TITLE, "A piece's title"), line: words(line, MAX_PIECE_LINE, "A piece's line"),
				...(planner !== undefined ? { planner } : {}), ...(plan !== undefined ? { plan } : {}), ...(after?.length ? { after: [...after] } : {}),
			})),
		};
		if (!isGroup(group) || !state.threads.some((t) => t.id === conversation && t.mode === "home")) throw new StoreError("Lokkit can't record this order: its details aren't in the form Lokkit expects.");
		if (groups.some((g) => g.id === id)) throw new StoreError("Lokkit already keeps an order with that id.");
		if (feature && input.pieces.some((p) => p.planner !== undefined || p.plan !== undefined || p.buildId !== undefined)) throw new StoreError("Every piece of a large feature is new work.");
		if (feature && groups.some((g) => g.state === "open" && g.feature?.branch === feature.branch)) throw new StoreError(`The branch ${feature.branch} already belongs to an open feature.`);
		if (!build && input.pieces.some((p) => p.planner !== undefined || p.plan !== undefined)) throw new StoreError("An order for plans only is for work that has no planner and no plan yet.");
		if (input.pieces.some((p) => workInGroup(state, p))) throw new StoreError(IN_GROUP);
		if (input.pieces.some((p, i) => input.pieces.slice(0, i).some((other) => samePiece(state, p, other)))) throw new StoreError("Two pieces name the same work. Name each once.");
		const orders = (state.orders ?? []).filter((o) => o.state === "open").length;
		if (build && orders + group.pieces.length > MAX_OPEN_ORDERS) throw new StoreError(`This project may have ${MAX_OPEN_ORDERS} open orders and has ${orders}. Cancel or finish some first.`);
		if (groups.length >= MAX_GROUPS) {
			const over = groups.findIndex((g) => g.state !== "open" && !notInMain(g));
			const ended = over < 0 ? groups.findIndex((g) => g.state !== "open") : over;
			if (ended < 0) throw new StoreError(`This project already has ${MAX_GROUPS} open orders for several pieces. Cancel or finish some first.`);
			for (const order of state.orders ?? []) if (order.group === groups[ended]!.id) delete order.group;
			groups.splice(ended, 1);
		}
		state.groups = [...groups, group];
		input.pieces.forEach(({ planner, plan, buildId }, i) => {
			if (planner === undefined && plan === undefined) return;
			group.pieces[i]!.order = this.#addOrder(state, {
				conversation, said, group: id, build: buildId === undefined, merge,
				...(planner !== undefined ? { planner } : {}), ...(plan !== undefined ? { plan } : {}), ...(buildId !== undefined ? { buildId } : {}),
			}, at).id;
		});
		this.#write(project, state);
		return group;
	}

	/**
	 * The planner Lokkit started for a piece: its thread, and the piece's order, saved together before its first message goes
	 * out. A piece whose planner never got that far takes this one in its place.
	 */
	startPiece(project: string, groupId: string, number: number, thread: ThreadRecord): GroupRecord {
		return this.#piece(project, groupId, number, ({ group, piece, order, state }) => {
			if (piece.plan !== undefined || (order && (order.plan !== undefined || order.buildId !== undefined))) throw new StoreError("That piece already has a plan.");
			if (thread.mode !== "plan" || thread.startedBy !== group.conversation) throw new StoreError("That isn't a planner of this order's conversation.");
			const planner = this.#putThread(state, thread).id;
			piece.planner = planner;
			if (order) order.planner = planner;
			else if (group.build) piece.order = this.#addOrder(state, { conversation: group.conversation, said: group.said, group: group.id, build: true, merge: group.merge, planner }, this.#now()).id;
		});
	}

	/** Holds a piece: it waits for the user, with why and perhaps a question. A question joins a hold that has none. */
	holdPiece(project: string, groupId: string, number: number, input: HoldInput): GroupRecord {
		const next = holdOf(input);
		return this.#piece(project, groupId, number, ({ piece }) => hold(piece, next, this.#now(), "That piece already waits for the user."));
	}

	/**
	 * The user's answer about a held piece. The two corrections its order allows start again. A second answer is refused.
	 * "Finish without it", to Lokkit's own question about a discarded piece, leaves it out in the same write.
	 */
	answerPiece(project: string, groupId: string, number: number, answer: string): GroupRecord {
		const text = answerText(answer);
		return this.#piece(project, groupId, number, ({ group, piece, order }) => {
			if (!isHeld(piece)) throw new StoreError("That piece isn't waiting for an answer.");
			if (group.feature && piece.hold!.reason === BUILD_DISCARDED && text === FINISH_WITHOUT) return leaveOut(piece, order, this.#now());
			Object.assign(piece.hold!, { answer: text, answeredAt: this.#now() });
			if (order) delete order.sentBack;
		});
	}

	/** The hold is over: the user tries again, or the conversation used the answer. With none, nothing is written. */
	clearHold(project: string, groupId: string, number: number): GroupRecord {
		return this.#piece(project, groupId, number, ({ piece }) => piece.hold !== undefined && delete piece.hold);
	}

	/** What goes back to the piece's planner, which uses up the user's answer; without one it's cleared. A new version of the plan clears it too. */
	setPieceNote(project: string, groupId: string, number: number, note?: string): GroupRecord {
		const text = note === undefined ? undefined : this.#changeNote(note);
		return this.#piece(project, groupId, number, ({ piece }) => {
			if (text === undefined) return piece.note !== undefined && delete piece.note;
			if (isHeld(piece)) throw new StoreError("That piece waits for the user.");
			piece.note = text;
			delete piece.hold;
		});
	}

	/** A piece is left out of the order, whose own order ends as canceled. The others go on. */
	leaveOutPiece(project: string, groupId: string, number: number): GroupRecord {
		return this.#piece(project, groupId, number, ({ piece, order }) => leaveOut(piece, order, this.#now()));
	}

	/** Cancels the whole order: every open order of it, in one write. What runs keeps running. */
	cancelGroup(project: string, groupId: string): GroupRecord {
		const state = this.#read(project);
		const group = openGroup(state, groupId);
		cancelGroup(state, group, this.#now());
		this.#write(project, state);
		return group;
	}

	// ── Large features (ADR-0050) ──

	/** Lokkit is about to merge `from`, a commit of the base branch, into the feature's branch. */
	startBringIn(project: string, groupId: string, from: string): GroupRecord {
		if (!COMMIT.test(String(from))) throw new StoreError("Bringing in a branch needs the full commit id.");
		return this.#feature(project, groupId, ({ feature, state }) => {
			if (state !== "open") throw new StoreError("That order has already ended.");
			if (feature.pending !== undefined) throw new StoreError(`Lokkit is already bringing ${feature.pending} into this feature.`);
			feature.pending = from;
		});
	}

	/** It is in, as `commit`, where the feature's branch is now; or, without one, it was undone and the branch is where it was. */
	endBringIn(project: string, groupId: string, commit?: string): GroupRecord {
		if (commit !== undefined && !COMMIT.test(String(commit))) throw new StoreError("Bringing in a branch needs the full commit id it made.");
		return this.#feature(project, groupId, ({ feature }) => {
			if (feature.pending === undefined) throw new StoreError("Lokkit isn't bringing anything into this feature.");
			delete feature.pending;
			if (commit !== undefined) feature.head = commit;
		});
	}

	/** The whole feature waits for the user, as a piece does with holdPiece. */
	holdFeature(project: string, groupId: string, input: HoldInput): GroupRecord {
		const next = holdOf(input);
		return this.#feature(project, groupId, (group) => {
			if (group.state !== "open") throw new StoreError("That order has already ended.");
			hold(group, next, this.#now(), "The whole feature already waits for the user.");
		});
	}

	/** The user's answer about the whole feature. */
	answerFeature(project: string, groupId: string, answer: string): GroupRecord {
		const text = answerText(answer);
		return this.#feature(project, groupId, (group) => {
			if (group.state !== "open") throw new StoreError("That order has already ended.");
			if (!isHeld(group)) throw new StoreError("The feature isn't waiting for an answer.");
			Object.assign(group.hold!, { answer: text, answeredAt: this.#now() });
		});
	}

	clearFeatureHold(project: string, groupId: string): GroupRecord {
		return this.#feature(project, groupId, (group) => group.hold !== undefined && delete group.hold);
	}

	/**
	 * The feature is in its base branch, as `mergeCommit`, which the caller has made: the order is done. Its planners' agents
	 * talked in the feature's folder, which goes, so their conversations are forgotten: opened later, each starts from its
	 * record in the project folder.
	 */
	finishFeature(project: string, groupId: string, mergeCommit: string): GroupRecord {
		if (!COMMIT.test(String(mergeCommit))) throw new StoreError("A merge needs its full commit id.");
		return this.#feature(project, groupId, (group, state) => {
			if (group.state !== "open" || !group.merge) throw new StoreError("There's no open order to merge that feature.");
			if (!group.pieces.every((piece) => piece.dropped || pieceFinished(state, group, piece))) throw new StoreError("Not every piece of the feature is in.");
			group.feature.mergeCommit = mergeCommit;
			delete group.feature.pending;
			delete group.hold;
			Object.assign(group, { state: "done", endedAt: this.#now() });
			for (const thread of state.threads) {
				if (!group.pieces.some((p) => p.planner === thread.id)) continue;
				delete thread.claudeSessionId;
				delete thread.codexThreadId;
			}
		});
	}

	/**
	 * A feature that isn't in main goes on, on a new order for what `build` and `merge` say, with the same pieces: one that has
	 * ended, or one ordered without merging. Merged pieces stay merged, left-out ones stay out, and holds go. A piece with a
	 * planner, a plan or a Build gets a new order for it; the rest start as they would have.
	 */
	goOnFeature(project: string, groupId: string, { said, build, merge }: Pick<GroupRecord, "said" | "build" | "merge">): GroupRecord {
		return this.#feature(project, groupId, (group, state) => {
			if (group.state === "open" && (group.merge || !(merge || (build && !group.build)))) throw new StoreError("That order is still open.");
			if (state.groups!.some((g) => g !== group && g.state === "open" && g.feature?.branch === group.feature.branch)) throw new StoreError(`The branch ${group.feature.branch} belongs to another open feature now.`);
			if (group.pieces.every((p) => p.dropped)) throw new StoreError("Every piece of that feature was left out, so there's nothing to go on with.");
			const at = this.#now();
			const others = openPieces(state).filter((p) => p.group !== group);
			for (const order of state.orders ?? []) if (order.group === group.id && order.state === "open") endOrder(order, "canceled", at);
			Object.assign(group, { said, build, merge, state: "open" });
			delete group.endedAt;
			delete group.hold;
			if (!isGroup(group)) throw new StoreError("Lokkit can't record this order: its details aren't in the form Lokkit expects.");
			for (const piece of group.pieces) {
				delete piece.hold;
				if (piece.dropped || piece.planner === undefined) continue;
				const { planner } = piece;
				const old = state.orders?.find((o) => o.id === piece.order);
				const own = state.plans.filter((p) => p.thread === planner);
				const builds = state.builds.filter((b) => b.status !== "discarded" && b.baseBranch === group.feature.branch && own.some((p) => p.id === b.plan));
				const built = builds.find((b) => b.id === old?.buildId) ?? builds.at(-1);
				const plan = built?.plan ?? own.find((p) => p.status === "draft")?.id;
				const work = { planner, ...(plan !== undefined ? { plan } : {}), ...(built ? { buildId: built.id } : {}) };
				if (others.some((p) => samePiece(state, p.order ?? p.piece, work))) throw new StoreError(IN_GROUP);
				delete piece.plan;
				if (!build) {
					delete piece.order;
					if (plan !== undefined) piece.plan = plan;
					continue;
				}
				if (built?.status === "merged" && old?.state === "done" && old.buildId === built.id) continue;
				const order = this.#addOrder(state, { conversation: group.conversation, said, group: group.id, build: !built || !merge, merge, ...work }, at);
				piece.order = order.id;
				if (built && (built.status === "merged" || !merge)) endOrder(order, "done", at);
			}
		});
	}

	// One change to a feature that isn't in main. `change` returns false when there was nothing to change.
	#feature(project: string, groupId: string, change: (group: FeatureGroup, state: ProjectState) => boolean | void): GroupRecord {
		const state = this.#read(project);
		const group = findGroup(state, groupId);
		if (!group.feature) throw new StoreError("That order isn't one large feature.");
		if (!notInMain(group)) throw new StoreError(`The ${group.feature.title} is already merged.`);
		if (change(group, state) !== false) this.#write(project, state);
		return group;
	}

	// One change to an unfinished piece of an open group. `change` returns false when there was nothing to change.
	#piece(project: string, groupId: string, number: number, change: (at: GroupPiece & { state: ProjectState }) => boolean | void): GroupRecord {
		const state = this.#read(project);
		const group = openGroup(state, groupId);
		const piece = Number.isInteger(number) ? group.pieces[number - 1] : undefined;
		if (!piece) throw new StoreError(`That order has no piece ${JSON.stringify(number)}.`);
		if (piece.dropped) throw new StoreError(`“${piece.title}” was left out of the order.`);
		if (pieceFinished(state, group, piece)) throw new StoreError(`“${piece.title}” is already finished.`);
		const order = state.orders?.find((o) => o.id === piece.order);
		if (change({ state, group, piece, number, ...(order ? { order } : {}) }) !== false) this.#write(project, state);
		return group;
	}

	// Ends every open order `match` picks, in the caller's write. What stops a single order never stops a piece's.
	#endOrders(state: ProjectState, match: (order: OrderRecord) => boolean, to: "done" | "stopped", reason?: string): void {
		const at = this.#now();
		for (const order of state.orders ?? []) if (order.state === "open" && match(order) && (to === "done" || order.group === undefined)) endOrder(order, to, at, reason);
	}

	// A commit recorded past an order's head: that order covered older code.
	#movedPastHead(state: ProjectState, build: BuildRecord): void {
		const head = lastRecorded(build);
		this.#endOrders(state, (o) => ofBuild(build)(o) && o.head !== undefined && o.head !== head, "stopped", "The Build changed after your order");
	}

	// The path in last.json, or undefined for a file that's missing, damaged or of another version.
	#last(): string | undefined {
		try {
			const data: unknown = JSON.parse(readFileSync(join(this.#root, "last.json"), "utf8"));
			return isObject(data) && data.version === LAST_VERSION && isProjectPath(data.path) ? data.path : undefined;
		} catch {
			return undefined;
		}
	}

	// Every saved project whose project.json can be read: the most recently active first, then those with no threads, by name.
	#saved(): SavedProject[] {
		let entries: string[];
		try {
			entries = readdirSync(this.#root);
		} catch {
			return [];
		}
		return entries.filter((key) => KEY.test(key)).flatMap((key) => this.#savedProject(key) ?? []).sort((a, b) =>
			a.lastActiveAt !== b.lastActiveAt ? ((a.lastActiveAt ?? "") < (b.lastActiveAt ?? "") ? 1 : -1)
				: basename(a.path).localeCompare(basename(b.path)) || (a.path < b.path ? -1 : 1));
	}

	// One saved project; undefined when its project.json can't be read or is another folder's. Reads only.
	#savedProject(key: string): SavedProject | undefined {
		const dir = join(this.#root, key);
		let path: string;
		try {
			({ path } = readProjectFile(dir));
		} catch {
			return undefined;
		}
		if (projectKey(path) !== key) return undefined;
		try {
			const state = parseState(readFileSync(join(dir, "state.json"), "utf8"));
			const lastActiveAt = state.threads.reduce((newest, t) => t.lastActiveAt > newest ? t.lastActiveAt : newest, "");
			return { key, path, state, ...(lastActiveAt ? { lastActiveAt } : {}) };
		} catch {
			return { key, path };
		}
	}

	// A file beside the projects' folders, replaced whole: a temp file, then a rename.
	#writeRoot(name: string, data: object, what: string): void {
		const target = join(this.#root, name);
		const temp = `${target}.${randomBytes(4).toString("hex")}.tmp`;
		try {
			mkdirSync(this.#root, { recursive: true, mode: 0o700 });
			writeFileSync(temp, `${JSON.stringify(data)}\n`, { flag: "wx", mode: 0o600 });
			renameSync(temp, target);
		} catch (error) {
			rmSync(temp, { force: true });
			throw new StoreError(`Lokkit can't save ${what} (${code(error)}).`);
		}
	}

	#now(): string {
		return (this.#options.now?.() ?? new Date()).toISOString();
	}

	// The project's folder; `create` makes it, with project.json, when it doesn't exist yet.
	#dir(project: string, create: boolean): string {
		const dir = join(this.#root, projectKey(project));
		if (!create) return dir;
		mkdirSync(this.#root, { recursive: true, mode: 0o700 });
		try {
			mkdirSync(dir, { mode: 0o700 });
			writeFileSync(join(dir, "project.json"), `${JSON.stringify({ version: PROJECT_VERSION, path: project })}\n`, { flag: "wx", mode: 0o600 });
		} catch (error) {
			if (code(error) !== "EEXIST") throw new StoreError(`Lokkit can't create its state folder (${code(error)}).`);
		}
		return dir;
	}

	// A conversation's log file. The thread id is checked before it names a file.
	#conversation(project: string, thread: string, create: boolean): string {
		if (typeof thread !== "string" || !UUID.test(thread)) throw new StoreError("That isn't a conversation Lokkit knows.");
		const dir = join(this.#dir(project, create), "conversations");
		if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
		return join(dir, `${thread.toLowerCase()}.jsonl`);
	}

	#read(project: string): ProjectState {
		const dir = join(this.#root, projectKey(project));
		let text: string;
		try {
			text = readFileSync(join(dir, "state.json"), "utf8");
		} catch (error) {
			if (code(error) === "ENOENT") return empty();
			throw new StoreError(`Lokkit can't read this project's saved state (${code(error)}). It won't change it until that's fixed: ${join(dir, "state.json")}`);
		}
		try {
			if (readProjectFile(dir).path !== project) throw new Error("path");
			return parseState(text);
		} catch {
			throw new StoreError(`This project's saved state isn't in a form Lokkit knows, so Lokkit won't change it: ${join(dir, "state.json")}`);
		}
	}

	#write(project: string, state: ProjectState): void {
		settleGroups(state, () => this.#now());
		this.#save(project, state);
		this.#options.onChange?.(project);
	}

	// A temp file in the same folder, then a rename: a failed write never truncates state.json.
	#save(project: string, state: ProjectState): void {
		const dir = this.#dir(project, true);
		const target = join(dir, "state.json");
		const temp = `${target}.${randomBytes(4).toString("hex")}.tmp`;
		try {
			writeFileSync(temp, `${JSON.stringify(state)}\n`, { flag: "wx", mode: 0o600 });
			renameSync(temp, target);
		} catch (error) {
			rmSync(temp, { force: true });
			throw new StoreError(`Lokkit can't save this project's state (${code(error)}).`);
		}
	}

	#buildEvent(project: string, build: string, kind: NotifyKind): void {
		try {
			this.#options.onBuildEvent?.(project, build, kind);
		} catch (error) {
			console.error(`lokkit: a Build event failed: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
}

const isProjectPath = (value: unknown): value is string => typeof value === "string" && isAbsolute(value) && !value.includes("\0");

/** A path as people write it: "~" for the home folder. */
export const shownPath = (path: string, home: string) => (path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);

function recentProject({ key, path, state, lastActiveAt }: SavedProject, home: string): RecentProject {
	const conversations = (state?.threads ?? []).filter((t) => t.mode === "home")
		.sort((a, b) => a.lastActiveAt < b.lastActiveAt ? 1 : a.lastActiveAt > b.lastActiveAt ? -1 : 0)
		.slice(0, MAX_RECENT_CONVERSATIONS).map((t) => ({ id: t.id, name: conversationName(t), lastActiveAt: t.lastActiveAt }));
	return {
		key, name: basename(path) || path, path: shownPath(path, home), missing: !existsSync(path),
		...(lastActiveAt !== undefined ? { lastActiveAt } : {}), ready: state ? buildViews(state).filter((b) => b.ready).length : 0, conversations,
	};
}

function readProjectFile(dir: string): { path: string } {
	const data = JSON.parse(readFileSync(join(dir, "project.json"), "utf8")) as { version?: unknown; path?: unknown };
	if (data?.version !== PROJECT_VERSION || typeof data.path !== "string") throw new Error("unknown project.json");
	return { path: data.path };
}

/**
 * Every record is checked, so a damaged or hand-edited state.json, or an orphan's at re-link, is
 * refused whole: never shown half-formed, and never used to build a path (plan ids name files).
 * Dropping a bad record instead would erase it from disk at the next write.
 */
function parseState(text: string): ProjectState {
	const data = JSON.parse(text) as (Omit<Partial<ProjectState>, "version"> & { version?: unknown }) | null;
	// Version 1 (M3) had no Builds and no setup command, and carries neither.
	const old = data?.version === 1 && data.builds === undefined && data.setupCommand === undefined && data.mcpAllowlist === undefined;
	const version = Number.isInteger(data?.version) ? data!.version as number : 0;
	if (!data || !(old || (version >= 2 && version <= STATE_VERSION)) || !Array.isArray(data.threads) || !Array.isArray(data.plans) || !Array.isArray(data.notes)) {
		throw new Error("unknown state.json");
	}
	// Home threads and defaults came with version 4 (M9a): an older file holding them isn't one Lokkit wrote.
	if (version < 4 && (data.defaults !== undefined || data.threads.some((t) => isObject(t) && t.mode === "home"))) throw new Error("unknown state.json");
	// The test command and the connectors came with version 8.
	if (version < 8 && (data.testCommand !== undefined || data.connectors !== undefined)) throw new Error("unknown state.json");
	// What was told came with version 9.
	if (version < 9 && [...data.plans, ...(Array.isArray(data.builds) ? data.builds : [])].some(hasTold)) throw new Error("unknown state.json");
	// A Build's updates and what was sent back came with version 10.
	if (version < 10 && ((Array.isArray(data.builds) && data.builds.some(hasUpdate)) || (Array.isArray(data.orders) && data.orders.some((o) => isObject(o) && o.sentBack !== undefined)))) throw new Error("unknown state.json");
	// Groups came with version 11.
	if (version < 11 && (data.groups !== undefined || (Array.isArray(data.orders) && data.orders.some((o) => isObject(o) && o.group !== undefined)))) throw new Error("unknown state.json");
	// Large features came with version 12.
	if (version < 12 && ((Array.isArray(data.groups) && data.groups.some(hasFeature)) || (Array.isArray(data.builds) && data.builds.some(hasReopened)))) throw new Error("unknown state.json");
	// The branch an order was given on came with version 13.
	if (version < 13 && Array.isArray(data.orders) && data.orders.some((o) => isObject(o) && o.branch !== undefined)) throw new Error("unknown state.json");
	// The branch of a thread's last message came with version 14.
	if (version < 14 && data.threads.some((t) => isObject(t) && t.branch !== undefined)) throw new Error("unknown state.json");
	// Clashing pulls came with version 15: each names a conversation of this file, ids are unique, and at most one isn't over.
	if (data.fixes !== undefined) {
		const homes = new Set(data.threads.filter((t) => isObject(t) && t.mode === "home").map((t) => t.id));
		if (version < 15) throw new Error("unknown state.json");
		if (!Array.isArray(data.fixes) || !data.fixes.every((f) => isFix(f) && homes.has(f.conversation)) || new Set(data.fixes.map((f) => f.id)).size !== data.fixes.length
			|| data.fixes.filter((f) => !isEndedFix(f)).length > 1) throw new Error("bad merge in state.json");
	}
	const builds = old ? [] : data.builds;
	if (!Array.isArray(builds) || !data.threads.every(isThread) || !data.plans.every(isPlan) || !data.notes.every(isNote) || !builds.every(isBuild)
		|| !optional(data.setupCommand, isSetupCommand) || !optional(data.testCommand, isSetupCommand) || !optional(data.connectors, isConnectorList) || !optional(data.mcpAllowlist, isMcpAllowlist) || !optional(data.defaults, isDefaults)) throw new Error("bad record in state.json");
	// Offers came with version 6 (M10c): each names a conversation of this file, and ids are unique.
	if (data.offers !== undefined) {
		const homes = new Set(data.threads.filter((t) => isObject(t) && t.mode === "home").map((t) => t.id));
		if (version < 6 || !Array.isArray(data.offers) || data.offers.length > MAX_OFFERS || !data.offers.every((o) => isOffer(o) && homes.has(o.conversation))
			|| new Set(data.offers.map((o) => o.id)).size !== data.offers.length) throw new Error("bad offer in state.json");
	}
	// Orders came with version 7 (ADR-0042): each whole, naming a conversation of this file, and ids are unique.
	if (data.orders !== undefined) {
		const homes = new Set(data.threads.filter((t) => isObject(t) && t.mode === "home").map((t) => t.id));
		if (version < 7 || !Array.isArray(data.orders) || data.orders.length > MAX_ORDERS || !data.orders.every((o) => isOrder(o) && homes.has(o.conversation))
			|| new Set(data.orders.map((o) => o.id)).size !== data.orders.length) throw new Error("bad order in state.json");
	}
	// Each group names a conversation of this file, and ids are unique. A piece's order names its group, an open group's orders are
	// all here, and an open order is the one of one piece: nothing builds or merges for a group that has ended.
	const groups: unknown = data.groups ?? [];
	const orders = data.orders ?? [];
	if (!Array.isArray(groups) || groups.length > MAX_GROUPS || !groups.every((g) => isGroup(g) && data.threads!.some((t) => t.mode === "home" && t.id === g.conversation))
		|| new Set(groups.map((g) => g.id)).size !== groups.length || !uniqueBranches(groups)
		|| !orders.every((o) => o.group === undefined || groups.some((g) => g.id === o.group))
		|| !groups.every((g) => g.state !== "open" || g.pieces.every((p: PieceRecord) => p.order === undefined || orders.some((o) => o.id === p.order && o.group === g.id)))
		|| !orders.every((o) => o.group === undefined || o.state !== "open" || groups.flatMap((g) => g.state === "open" ? g.pieces : []).filter((p: PieceRecord) => p.order === o.id && !p.dropped).length === 1)) throw new Error("bad group in state.json");
	// A Build thread names a Build that names it back, and no two Builds share an id.
	const ids = new Set(builds.map((b) => b.id));
	if (ids.size !== builds.length || !data.threads.every((t) => t.mode !== "build" || builds.some((b) => b.id === t.build && b.thread === t.id))) {
		throw new Error("bad Build in state.json");
	}
	const state = { ...data, version: STATE_VERSION, builds } as ProjectState;
	const homes = state.threads.filter(t => t.mode === "home");
	const owners = new Set(homes.map(t => t.id));
	for (const t of state.threads) {
		if (t.startedBy !== undefined && (version < 5 || t.mode !== "plan" || !owners.has(t.startedBy))) throw new Error("bad planner owner in state.json");
	}
	// Version 5 (M10a) adopted the open work; a version 5 file already did.
	if (version < 5 && homes.length) {
		adoptOpenWork(state, homes.reduce((a, b) => a.lastActiveAt >= b.lastActiveAt ? a : b).id);
	}
	if (version < 9) seedTold(state);
	return state;
}

/**
 * A project from before version 9: everything already saved, finished or waiting in it counts as told, so an upgrade
 * tells nothing old. What finishes later is told. In memory only: the next write saves it.
 */
function seedTold(state: ProjectState): void {
	for (const plan of state.plans) plan.told = plan.id;
	for (const build of state.builds) {
		for (const marker of [build.needsUser, build.planChange]) if (marker) marker.told = marker.at;
		if (isRecorded(state.plans.find((p) => p.id === build.plan), build)) build.told = lastRecorded(build);
	}
}

const hasTold = (r: unknown): boolean => isObject(r) && (r.told !== undefined || r.stopped !== undefined || [r.needsUser, r.planChange].some((m) => isObject(m) && m.told !== undefined));

const hasUpdate = (b: unknown): boolean => isObject(b) && (b.pendingUpdate !== undefined || (isObject(b.pendingChange) && b.pendingChange.by !== undefined)
	|| (Array.isArray(b.followUps) && b.followUps.some((f) => isObject(f) && f.update !== undefined)));

const hasFeature = (g: unknown): boolean => isObject(g) && (g.feature !== undefined || g.hold !== undefined || (Array.isArray(g.pieces) && g.pieces.some((p) => isObject(p) && p.after !== undefined)));
const hasReopened = (b: unknown): boolean => isObject(b) && ((b.status === "active" && b.mergeCommit !== undefined) || (isObject(b.pendingUpdate) && b.pendingUpdate.branch !== undefined)
	|| (Array.isArray(b.followUps) && b.followUps.some((f) => isObject(f) && isObject(f.update) && f.update.branch !== undefined)));
/** No two open features have one branch. */
const uniqueBranches = (groups: readonly GroupRecord[]): boolean => {
	const branches = groups.flatMap((g) => g.state === "open" && g.feature ? [g.feature.branch] : []);
	return new Set(branches).size === branches.length;
};

function adoptOpenWork(state: ProjectState, owner: string): void {
	const active = new Set(state.builds.filter(b => b.status === "active").map(b => b.plan));
	const planners = new Set(state.plans.filter(p => active.has(p.id) || (p.status === "draft" && p.buildRequest)).map(p => p.thread));
	for (const t of state.threads) {
		if (t.mode === "plan" && planners.has(t.id)) t.startedBy ??= owner;
	}
}

export function conversationOf(state: ProjectState, planId: string): string | undefined {
	const thread = state.plans.find(p => p.id === planId)?.thread;
	return state.threads.find(t => t.id === thread)?.startedBy;
}

/** The commit Lokkit left the Build's branch at: its last follow-up, else its last task, else where it started. */
export function lastRecorded(build: BuildRecord): string {
	return build.followUps.at(-1)?.commit ?? build.ticks.at(-1)?.commit ?? build.baseSha;
}

/** Where in its follow-ups a merged Build was last opened again, or -1. An update's own commit is never the commit it brought in. */
const reopenedAt = (build: Pick<BuildRecord, "followUps">): number => build.followUps.findLastIndex((f) => f.update?.from === f.commit);

/** The commit a Build's own work starts at: where it was opened again, else where its branch started. */
export const startOf = (build: BuildRecord): string => build.followUps[reopenedAt(build)]?.commit ?? build.baseSha;

/** The Build's own work since then: all of it, unless it was merged and is open again, when what was merged before no longer counts. */
export const workSince = (build: BuildRecord): Pick<BuildRecord, "ticks" | "followUps"> => {
	const at = reopenedAt(build);
	return { ticks: at < 0 ? build.ticks : [], followUps: build.followUps.slice(at + 1) };
};

/** Every task of the Build has its commit. A change or a marker may still be open. */
const isRecorded = (plan: PlanRecord | undefined, build: BuildRecord) => plan !== undefined && build.ticks.length > 0 && build.ticks.length >= plan.taskCount;
const isFinished = (plan: PlanRecord | undefined, build: BuildRecord) => isRecorded(plan, build) && !build.pendingChange && !build.pendingUpdate;

/** What a Build waits for the user with, the plan change first, as buildState (labels.ts) has it. */
const markerOf = (build: BuildRecord) => build.planChange ? { kind: "planChange" as const, marker: build.planChange } : build.needsUser ? { kind: "needsUser" as const, marker: build.needsUser } : undefined;

/**
 * One thing a conversation is told of its work, once (ADR-0047): a planner's saved draft (`draft`), or what its Build
 * stands at: a plan change, a question, finished, or stopped by itself. `key` names that event, with its plan: the
 * plan's id, the marker's time, the last recorded commit, or the stop's id.
 */
export interface WorkEvent {
	owner: string;
	kind: "draft" | "planChange" | "needsUser" | "ready" | "stopped";
	plan: string;
	build?: string;
	key: string;
	title: string;
	told: boolean;
}

/** Every such event in the project now, told or not: at most one for each draft and each active Build that a conversation owns. */
export function workEvents(state: ProjectState): WorkEvent[] {
	const plans = new Map(state.plans.map((p) => [p.id, p]));
	const owners = new Map(state.threads.map((t) => [t.id, t.startedBy]));
	const events: WorkEvent[] = [];
	const add = (plan: PlanRecord | undefined, event: Pick<WorkEvent, "kind" | "key" | "build"> & { told: string | undefined }) => {
		const owner = plan && owners.get(plan.thread);
		if (plan && owner !== undefined) events.push({ ...event, owner, plan: plan.id, title: plan.title, told: event.told === event.key });
	};
	for (const plan of state.plans) if (plan.status === "draft") add(plan, { kind: "draft", key: plan.id, told: plan.told });
	for (const build of state.builds) {
		if (build.status !== "active") continue;
		const plan = plans.get(build.plan);
		const waits = markerOf(build);
		if (waits) add(plan, { kind: waits.kind, build: build.id, key: waits.marker.at, told: waits.marker.told });
		else if (isFinished(plan, build)) add(plan, { kind: "ready", build: build.id, key: lastRecorded(build), told: build.told });
		else if (build.stopped) add(plan, { kind: "stopped", build: build.id, key: build.stopped.id, told: build.stopped.told });
	}
	return events;
}

/** Marks one of workEvents' events told, on its own record. */
function tell(state: ProjectState, planId: string, key: string): void {
	const plan = state.plans.find((p) => p.id === planId)!;
	if (key === plan.id) {
		plan.told = key;
		return;
	}
	const build = state.builds.find((b) => b.plan === planId && b.status === "active")!;
	(markerOf(build)?.marker ?? (build.stopped?.id === key ? build.stopped : build)).told = key;
}

/** A plan as a window or an agent gets it: without what its conversation was told, which is Lokkit's own bookkeeping. */
export function planView<P extends PlanRecord>({ told: _told, ...plan }: P): Omit<P, "told"> {
	return plan;
}

/** An order is for this Build: it names it, or names its plan before the Build was recorded. */
const ofBuild = (build: BuildRecord) => (order: OrderRecord) => order.buildId === build.id || (order.buildId === undefined && order.plan === build.plan);

type Work = Pick<OrderRecord, "planner" | "plan" | "buildId">;
/** Two orders are for the same work: one planner, plan or Build, or a planner and a plan it saved. */
function sameWork(state: ProjectState, a: Work, b: Work): boolean {
	const savedBy = (planId: string | undefined) => state.plans.find((p) => p.id === planId)?.thread;
	return (a.plan !== undefined && a.plan === b.plan) || (a.buildId !== undefined && a.buildId === b.buildId) || (a.planner !== undefined && a.planner === b.planner)
		|| (a.planner !== undefined && a.planner === savedBy(b.plan)) || (b.planner !== undefined && b.planner === savedBy(a.plan));
}

function endOrder(order: OrderRecord, to: Exclude<OrderState, "open">, at: string, reason?: string): void {
	order.state = to;
	order.endedAt = at;
	if (to === "stopped" && reason !== undefined) order.reason = reason;
	else delete order.reason;
}

// ── Groups (ADR-0049) ──

export const IN_GROUP = "That work is part of an order for several pieces that is still open, so it takes no other order. The user can cancel that order, or act on the plan or the Build in Lokkit.";

export interface GroupPiece {
	group: GroupRecord;
	piece: PieceRecord;
	/** Its place in the group, from 1. */
	number: number;
	order?: OrderRecord;
}

/** The pieces of every open group, but those left out. */
export function openPieces(state: ProjectState): GroupPiece[] {
	return (state.groups ?? []).filter((g) => g.state === "open").flatMap((group) => group.pieces.flatMap((piece, i) => {
		const order = piece.order === undefined ? undefined : state.orders?.find((o) => o.id === piece.order);
		return piece.dropped ? [] : [{ group, piece, number: i + 1, ...(order ? { order } : {}) }];
	}));
}

/** The piece of an open group this order is for. */
export const pieceOf = (state: ProjectState, order: Pick<OrderRecord, "id" | "group">): GroupPiece | undefined =>
	order.group === undefined ? undefined : openPieces(state).find((p) => p.piece.order === order.id);

/** The piece, or the whole feature, waits for the user. */
export const isHeld = ({ hold }: { hold?: Hold }): boolean => hold !== undefined && hold.answer === undefined;

/** A hold's words, checked; when it began is the write's. */
function holdOf(input: HoldInput): Omit<Hold, "at"> {
	const question = input.question === undefined ? undefined : words(input.question, MAX_HOLD_QUESTION, "A question");
	const options = input.options?.map(({ label, note }) => ({ label: words(label, MAX_OPTION_LABEL, "An option's label"), ...(note !== undefined ? { note: words(note, MAX_OPTION_NOTE, "An option's note") } : {}) }));
	return { reason: words(input.reason, MAX_HOLD_REASON, "A reason"), ...(question !== undefined ? { question } : {}), ...(options ? { options } : {}) };
}

/** Holds a piece or the whole feature. A question joins a hold that has none, and keeps its time. */
function hold(what: { hold?: Hold }, input: Omit<Hold, "at">, now: string, waits: string): void {
	const held = isHeld(what) ? what.hold! : undefined;
	if (held && (held.question !== undefined || input.question === undefined)) throw new StoreError(waits);
	const next: Hold = { ...input, at: held?.at ?? now };
	if (!isHold(next)) throw new StoreError(`A question has either no options or 2 to ${MAX_HOLD_OPTIONS} different ones.`);
	what.hold = next;
}

function answerText(answer: string): string {
	const text = typeof answer === "string" ? answer.trim() : "";
	if (!isAnswer(text)) throw new StoreError(`An answer is 1 to ${MAX_HOLD_ANSWER} characters of text.`);
	return text;
}

/** Merged; or its Build has started, when no merge was ordered; or its plan is saved, when only plans were. */
export const pieceFinished = (state: ProjectState, group: GroupRecord, piece: PieceRecord): boolean =>
	group.build ? piece.order !== undefined && state.orders?.find((o) => o.id === piece.order)?.state === "done" : piece.plan !== undefined;

/** One large feature whose branch isn't in its base branch yet, open or ended (ADR-0050). */
export const notInMain = (group: GroupRecord): group is FeatureGroup => group.feature !== undefined && group.feature.mergeCommit === undefined;

/** The feature whose own branch this is, until it's in main: an open one, else the newest. */
export function featureOn(state: ProjectState, branch: string): FeatureGroup | undefined {
	const on = (state.groups ?? []).filter(notInMain).filter((g) => g.feature.branch === branch);
	return on.find((g) => g.state === "open") ?? on.at(-1);
}

/** The feature this planner plans a piece of, until it's in main. */
export const featureFor = (state: ProjectState, planner: string): FeatureGroup | undefined => (state.groups ?? []).filter(notInMain).find((g) => g.pieces.some((p) => p.planner === planner));

/** The feature this plan is a piece of, by the piece's planner, until it's in main. */
export function featureOf(state: ProjectState, planId: string): FeatureGroup | undefined {
	const planner = state.plans.find((p) => p.id === planId)?.thread;
	return planner === undefined ? undefined : featureFor(state, planner);
}

/** The branch an order of this group starts its Build from and merges it into: the feature's, for a plan or a Build of one, else the project's (ADR-0050). */
export const intoBranch = (state: ProjectState, group: GroupRecord, order: Work): string =>
	state.builds.find((b) => b.id === order.buildId)?.baseBranch ?? (order.plan === undefined ? undefined : featureOf(state, order.plan)?.feature.branch) ?? (notInMain(group) ? group.feature.branch : group.baseBranch);

/**
 * ADR-0052: the branch a single order waits for the project folder to be on: its Build's, else the one it was given on. None for
 * a piece of a group, for work of a large feature that isn't in main, whose own branch and folder decide, or when none is known.
 */
export function homeBranch(state: ProjectState, order: OrderRecord): string | undefined {
	if (order.group !== undefined) return undefined;
	const built = state.builds.find((b) => b.id === order.buildId)?.baseBranch;
	if (built === undefined && ((order.plan !== undefined && featureOf(state, order.plan)) || (order.planner !== undefined && featureFor(state, order.planner)))) return undefined;
	const branch = built ?? order.branch;
	return branch === undefined || featureOn(state, branch) ? undefined : branch;
}

/** Two pieces are the same work. One with a Build is only that Build: its planner may plan other work. */
const samePiece = (state: ProjectState, a: Work, b: Work): boolean =>
	a.buildId === undefined && b.buildId === undefined ? sameWork(state, a, b) : a.plan !== undefined && a.plan === b.plan;

/** The piece of an open group that this work is, if any. */
export const workInGroup = (state: ProjectState, work: Work): GroupPiece | undefined => openPieces(state).find(({ piece, order }) => samePiece(state, order ?? piece, work));

/** A thread's new draft: a piece whose plan it replaces follows it, and in a group for plans only its piece has its plan now. */
function followPlan(state: ProjectState, plan: PlanRecord): void {
	for (const { group, piece, order } of openPieces(state)) {
		const own = order?.state === "open" && order.buildId === undefined && (order.planner === plan.thread || state.plans.find((p) => p.id === order.plan)?.thread === plan.thread);
		if (own) {
			if (order.plan !== undefined) order.plan = plan.id;
			if (piece.plan !== undefined) piece.plan = plan.id;
			if (piece.hold?.reason === PLAN_CLEARED && piece.hold.question === undefined) delete piece.hold;
		} else if (group.build || piece.plan !== undefined || piece.planner !== plan.thread) continue;
		else piece.plan = plan.id;
		delete piece.note;
	}
}

function leaveOut(piece: PieceRecord, order: OrderRecord | undefined, at: string): void {
	piece.dropped = true;
	if (order?.state === "open") endOrder(order, "canceled", at);
}

function cancelGroup(state: ProjectState, group: GroupRecord, at: string): void {
	Object.assign(group, { state: "canceled", endedAt: at });
	for (const order of state.orders ?? []) if (order.group === group.id && order.state === "open") endOrder(order, "canceled", at);
}

/**
 * Before each write: nothing asks about a piece that is finished or left out, and a group with no other piece is done. A
 * feature with a merge ordered isn't: finishFeature ends it. One with every piece left out is canceled.
 */
function settleGroups(state: ProjectState, now: () => string): void {
	for (const group of state.groups ?? []) {
		if (group.state !== "open") continue;
		const over = group.pieces.filter((piece) => piece.dropped || pieceFinished(state, group, piece));
		for (const piece of over) {
			delete piece.hold;
			delete piece.note;
		}
		if (group.feature && group.pieces.every((piece) => piece.dropped)) cancelGroup(state, group, now());
		else if (over.length === group.pieces.length && !(group.feature && group.merge)) Object.assign(group, { state: "done", endedAt: now() });
	}
}

function findGroup(state: ProjectState, id: string): GroupRecord {
	const group = typeof id === "string" && GROUP_ID.test(id) ? state.groups?.find((g) => g.id === id) : undefined;
	if (!group) throw new StoreError("That order is no longer kept.");
	return group;
}

function openGroup(state: ProjectState, id: string): GroupRecord {
	const group = findGroup(state, id);
	if (group.state !== "open") throw new StoreError("That order has already ended.");
	return group;
}

function findOrder(state: ProjectState, id: string): OrderRecord {
	const order = typeof id === "string" && ORDER_ID.test(id) ? state.orders?.find((o) => o.id === id) : undefined;
	if (!order) throw new StoreError("That order is no longer kept.");
	return order;
}

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown) => typeof value === "string";
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const optional = (value: unknown, check: (v: unknown) => boolean) => value === undefined || check(value);
const matches = (pattern: RegExp) => (value: unknown) => typeof value === "string" && pattern.test(value);

function isThread(t: unknown): boolean {
	return isObject(t) && matches(UUID)(t.id) && isCli(t.cli)
		&& (t.mode === "build" ? matches(BUILD_ID)(t.build) : (t.mode === "discuss" || t.mode === "plan" || t.mode === "code" || t.mode === "home") && t.build === undefined)
		&& optional(t.title, isText) && isText(t.createdAt) && isText(t.lastActiveAt)
		&& optional(t.claudeSessionId, matches(UUID)) && optional(t.codexThreadId, matches(UUID)) && isChoice(t)
		&& isLastBranch(t);
}

const isLastBranch = ({ mode, branch }: Fields | ThreadRecord): boolean => branch === undefined || (mode !== "build" && (branch === null || isBranch(branch)));

function isPlan(p: unknown): boolean {
	return isObject(p) && matches(PLAN_ID)(p.id) && isText(p.thread) && isText(p.title) && PLAN_STATUSES.includes(p.status as string)
		&& matches(SHA256)(p.sha256) && isCount(p.bytes) && isCount(p.taskCount) && isText(p.createdAt)
		&& optional(p.basedOn, matches(PLAN_ID)) && optional(p.replacedBy, matches(PLAN_ID))
		&& optional(p.buildRequest, (r) => isObject(r) && isCli(r.cli) && isText(r.at) && optional(r.model, matches(MODEL_ID)) && optional(r.effort, matches(EFFORT)) && (r.effort === undefined || r.model !== undefined))
		&& optional(p.told, (told) => told === p.id);
}

function isBuild(b: unknown): boolean {
	return isObject(b) && matches(BUILD_ID)(b.id) && matches(PLAN_ID)(b.plan) && matches(UUID)(b.thread) && isCli(b.cli) && BUILD_STATUSES.includes(b.status as string)
		&& isLine(b.baseBranch, 255) && matches(COMMIT)(b.baseSha) && b.branch === `lokkit/${b.id}` && isPath(b.worktree) && isPath(b.gitDir) && isText(b.createdAt)
		&& Array.isArray(b.ticks) && b.ticks.every((t) => isObject(t) && matches(TASK_ID)(t.task) && matches(COMMIT)(t.commit) && isText(t.at) && optional(t.unverified, (v) => v === true))
		&& new Set(b.ticks.map((t: Fields) => t.task)).size === b.ticks.length
		&& Array.isArray(b.followUps) && b.followUps.every((f) => isObject(f) && matches(COMMIT)(f.commit) && (f.summary === "" || isLine(f.summary, MAX_SUMMARY)) && isText(f.at) && optional(f.unverified, (v) => v === true) && optional(f.update, isUpdated))
		&& optional(b.pendingChange, (c) => isObject(c) && isText(c.note) && (c.note as string).length >= 1 && (c.note as string).length <= MAX_CHANGE_NOTE && !UNSAFE.test(c.note as string) && isText(c.at) && optional(c.by, (by) => by === "conversation"))
		&& optional(b.pendingUpdate, isUpdate)
		&& optional(b.needsUser, (n) => isObject(n) && isLine(n.reason, MAX_NEEDS_USER) && isText(n.at) && optional(n.told, (told) => told === n.at))
		&& optional(b.told, (told) => [...b.ticks as Fields[], ...b.followUps as Fields[]].some((c) => c.commit === told))
		&& optional(b.stopped, (s) => isObject(s) && matches(STOP_ID)(s.id) && optional(s.told, (told) => told === s.id))
		&& optional(b.planChange, isPlanChange)
		&& optional(b.setup, isSetup) && optional(b.mergedAt, isText) && optional(b.mergeCommit, matches(COMMIT)) && isChoice(b)
		// Merged and open again: only from where it was opened.
		&& (b.status !== "active" || b.mergeCommit === undefined || reopenedAt(b as unknown as BuildRecord) >= 0);
}

/** An update's files and the Builds on its other side: paths inside the repository and Build ids, each once. */
const isUpdateList = (u: Fields): boolean => matches(COMMIT)(u.from)
	&& [[u.files, isOfferPath], [u.with, matches(BUILD_ID)]].every(([list, check]) => Array.isArray(list) && list.length <= MAX_UPDATE_FILES && new Set(list).size === list.length && list.every(check as (v: unknown) => boolean));
/** A waiting update; `numbers` only with the files they are about. */
const isUpdate = (u: unknown): boolean => isObject(u) && isUpdateList(u) && isText(u.at) && Object.keys(u).every((key) => ["from", "files", "numbers", "with", "at", "branch"].includes(key)) && optional(u.branch, isBranch)
	&& optional(u.numbers, (n) => Array.isArray(n) && n.length > 0 && n.length <= MAX_UPDATE_FILES && new Set(n).size === n.length && n.every(matches(DECISION)) && (u.files as unknown[]).length > 0);
/** A finished one, on its follow-up. */
const isUpdated = (u: unknown): boolean => isObject(u) && isUpdateList(u) && optional(u.setupDue, (due) => due === true) && Object.keys(u).every((key) => ["from", "files", "with", "setupDue", "branch"].includes(key)) && optional(u.branch, isBranch);

/** A repository-relative path an offer may name: no NUL or newline, not absolute, no `..` part, at most 4,096 bytes. */
export function isOfferPath(path: unknown): path is string {
	return typeof path === "string" && path.length > 0 && Buffer.byteLength(path) <= MAX_OFFER_PATH_BYTES && !/[\u0000\n\r]/.test(path)
		&& !path.startsWith("/") && !path.split("/").some((part) => part === ".." || part === "" || part === ".");
}

function isOfferMessage(value: unknown): boolean {
	return typeof value === "string" && value.trim() === value && value.length >= 1 && value.length <= MAX_OFFER_MESSAGE && !UNSAFE.test(value) && value.isWellFormed();
}

export const isOpenOffer = (offer: OfferRecord): boolean => offer.state === "offered" || offer.state === "declined";

/** An offer's files that are still its to commit: not in another offer's commit, and not clean. */
export function offerLeft(offer: OfferRecord): string[] {
	return offer.files.filter((path) => !offer.clean?.includes(path) && !offer.taken.some((t) => t.path === path));
}

function printsOf(files: readonly string[], contents: ReadonlyMap<string, string>): { path: string; offered: string }[] {
	return files.flatMap((path) => {
		const offered = contents.get(path);
		return offered === undefined ? [] : [{ path, offered }];
	});
}

/** Sets an offer's changed files: only those it has left, in its own order; none, no key. */
function setChanged(offer: OfferRecord, changed: readonly string[]): void {
	const kept = offerLeft(offer).filter((path) => changed.includes(path));
	if (kept.length) offer.changed = kept;
	else delete offer.changed;
}

function settleOffer(offer: OfferRecord): void {
	if (!offerLeft(offer).length) offer.state = "empty";
}

/** L25: each file in one open offer per conversation: the newest keeps it, and an older offer left with no file at all goes. */
function dedupeOffers(state: ProjectState): void {
	if (!state.offers) return;
	const seen = new Map<string, Set<string>>();
	const gone = new Set<OfferRecord>();
	for (const offer of [...state.offers].reverse()) {
		if (!isOpenOffer(offer)) continue;
		const mine = seen.get(offer.conversation) ?? new Set();
		seen.set(offer.conversation, mine);
		const left = offerLeft(offer);
		const twice = left.filter((path) => mine.has(path));
		for (const path of left) mine.add(path);
		if (!twice.length) continue;
		offer.files = offer.files.filter((path) => !twice.includes(path));
		if (offer.prints) offer.prints = offer.prints.filter((p) => !twice.includes(p.path));
		setChanged(offer, offer.changed ?? []);
		if (offer.files.length) settleOffer(offer);
		else gone.add(offer);
	}
	if (gone.size) state.offers = state.offers.filter((offer) => !gone.has(offer));
}

const isContent = (value: unknown) => typeof value === "string" && value.length <= MAX_OFFER_PATH_BYTES + 2;
/** Distinct paths, each one of the offer's files. */
const areOfferFiles = (files: readonly unknown[], paths: unknown) => Array.isArray(paths) && new Set(paths).size === paths.length && paths.every((p) => files.includes(p));

function isOffer(o: unknown): o is OfferRecord {
	return isObject(o) && matches(OFFER_ID)(o.id) && matches(UUID)(o.conversation) && OFFER_STATES.includes(o.state as string) && isText(o.at)
		&& Array.isArray(o.files) && o.files.length >= 1 && o.files.length <= MAX_OFFER_FILES && o.files.every(isOfferPath) && new Set(o.files).size === o.files.length
		&& isOfferMessage(o.message)
		&& (o.state === "committed") === (o.commit !== undefined)
		&& optional(o.commit, (c) => isObject(c) && matches(COMMIT)(c.sha) && isLine(c.branch, 255) && isText(c.at) && Array.isArray(c.files) && c.files.length >= 1
			&& c.files.every((f) => (o.files as unknown[]).includes(f)))
		&& Array.isArray(o.taken) && o.taken.every((t) => isObject(t) && (o.files as unknown[]).includes(t.path) && matches(OFFER_ID)(t.offer) && matches(COMMIT)(t.sha))
		&& optional(o.changed, (c) => areOfferFiles(o.files as unknown[], c)) && optional(o.clean, (c) => areOfferFiles(o.files as unknown[], c))
		&& optional(o.prints, (p) => Array.isArray(p) && p.every((x) => isObject(x) && optional(x.offered, isContent) && optional(x.checked, isContent)) && areOfferFiles(o.files as unknown[], p.map((x: Fields) => x.path)));
}

const FIX_KEYS: readonly string[] = ["id", "conversation", "branch", "remote", "ours", "theirs", "at", "state", "worktree", "gitDir", "start", "files", "total", "commit", "card"];
const FIX_STATES: readonly string[] = ["merging", "ready", "committed", "thrownAway"];
const isEndedFix = (fix: FixRecord): boolean => fix.state === "committed" || fix.state === "thrownAway";

/** A clashing pull as saved: exactly its keys, each in its form, and what each state needs. Its folder's last part is its id. */
function isFix(f: unknown): f is FixRecord {
	if (!isObject(f) || !Object.keys(f).every((key) => FIX_KEYS.includes(key) && f[key] !== undefined) || !FIX_STATES.includes(f.state as string)) return false;
	const over = isEndedFix(f as unknown as FixRecord), made = f.gitDir !== undefined;
	return matches(FIX_ID)(f.id) && matches(UUID)(f.conversation) && isBranch(f.branch) && isLine(f.remote, 255) && matches(COMMIT)(f.ours) && matches(COMMIT)(f.theirs) && isText(f.at)
		&& (over ? optional(f.worktree, isPath) : isPath(f.worktree)) && (f.worktree === undefined || basename(f.worktree as string) === f.id)
		&& optional(f.gitDir, isPath) && optional(f.start, matches(COMMIT)) && made === (f.start !== undefined) && (over ? !made : made === (f.files !== undefined))
		&& optional(f.files, (files) => Array.isArray(files) && files.length >= 1 && files.length <= MAX_FIX_FILES && files.every(isOfferPath) && new Set(files).size === files.length)
		&& (f.total !== undefined) === (over && f.files !== undefined) && optional(f.total, (total) => isCount(total) && total >= (f.files as unknown[]).length)
		&& optional(f.commit, matches(COMMIT)) && optional(f.card, matches(FIX_CARD)) && (f.commit === undefined) === (f.card === undefined)
		&& (f.state !== "ready" || (made && f.commit !== undefined)) && (f.state !== "merging" || f.commit === undefined) && (f.state !== "committed" || f.commit !== undefined);
}

/**
 * An order as saved: exactly its keys, each in its form; `build` or `merge`; a planner or a plan; a Build only with its
 * plan; a head only to merge; `endedAt` exactly when it ended, and a reason only when it stopped; a branch only on a
 * single order that builds.
 */
function isOrder(o: unknown): o is OrderRecord {
	return isObject(o) && Object.keys(o).every((key) => ORDER_KEYS.includes(key) && o[key] !== undefined)
		&& matches(ORDER_ID)(o.id) && matches(UUID)(o.conversation) && typeof o.build === "boolean" && typeof o.merge === "boolean" && (o.build || o.merge)
		&& optional(o.planner, matches(UUID)) && optional(o.plan, matches(PLAN_ID)) && (o.planner !== undefined || o.plan !== undefined)
		&& optional(o.buildId, matches(BUILD_ID)) && (o.buildId === undefined || o.plan !== undefined)
		&& optional(o.head, matches(COMMIT)) && (o.head === undefined || o.merge === true)
		&& isLine(o.said, MAX_ORDER_SAID) && (o.said as string).isWellFormed() && ORDER_STATES.includes(o.state as string) && isText(o.at)
		&& (o.state === "open") === (o.endedAt === undefined) && optional(o.endedAt, isText)
		&& (o.state === "stopped") === (o.reason !== undefined) && optional(o.reason, (r) => isLine(r, MAX_ORDER_REASON) && (r as string).isWellFormed())
		&& optional(o.sentBack, (n) => (n === 1 || n === 2) && o.merge === true && o.buildId !== undefined && o.head === undefined)
		// A piece's order never binds a commit, and never stops.
		&& optional(o.group, (id) => matches(GROUP_ID)(id) && o.head === undefined && o.state !== "stopped")
		&& optional(o.branch, (branch) => isBranch(branch) && o.build === true && o.group === undefined);
}

const hasOnly = (value: Fields, keys: readonly string[]) => Object.keys(value).every((key) => keys.includes(key) && value[key] !== undefined);
/** One line of agent text, as `words` leaves it. */
const isWords = (value: unknown, max: number) => isLine(value, max) && (value as string).isWellFormed();
const isAnswer = (value: unknown) => typeof value === "string" && value.trim() !== "" && value.length <= MAX_HOLD_ANSWER && !UNSAFE.test(value) && value.isWellFormed();

function isHold(h: unknown): h is Hold {
	return isObject(h) && hasOnly(h, HOLD_KEYS) && isWords(h.reason, MAX_HOLD_REASON) && isText(h.at) && optional(h.question, (q) => isWords(q, MAX_HOLD_QUESTION))
		&& optional(h.options, (o) => h.question !== undefined && Array.isArray(o) && o.length >= 2 && o.length <= MAX_HOLD_OPTIONS && new Set(o.map((x) => isObject(x) && x.label)).size === o.length
			&& o.every((x) => isObject(x) && hasOnly(x, ["label", "note"]) && isWords(x.label, MAX_OPTION_LABEL) && optional(x.note, (n) => isWords(n, MAX_OPTION_NOTE))))
		&& optional(h.answer, isAnswer) && (h.answer === undefined) === (h.answeredAt === undefined) && optional(h.answeredAt, isText);
}

function isPiece(p: unknown): p is PieceRecord {
	return isObject(p) && hasOnly(p, PIECE_KEYS) && isWords(p.title, MAX_PIECE_TITLE) && isWords(p.line, MAX_PIECE_LINE)
		&& optional(p.planner, matches(UUID)) && optional(p.plan, matches(PLAN_ID)) && optional(p.order, matches(ORDER_ID)) && optional(p.hold, isHold)
		&& optional(p.note, (n) => isText(n) && (n as string).trim() !== "" && (n as string).length <= MAX_CHANGE_NOTE && !UNSAFE.test(n as string)) && optional(p.dropped, (d) => d === true) && optional(p.after, (a) => Array.isArray(a) && a.length > 0);
}

/** A feature as saved: its folder is named for its group, and nothing is being brought into one that is merged. */
function isFeature(f: unknown, id: unknown): f is Feature {
	return isObject(f) && hasOnly(f, FEATURE_KEYS) && isWords(f.title, MAX_FEATURE_TITLE) && matches(FEATURE_BRANCH)(f.branch) && matches(COMMIT)(f.baseSha) && matches(COMMIT)(f.head)
		&& isPath(f.worktree) && basename(f.worktree as string) === id && isPath(f.gitDir) && optional(f.pending, matches(COMMIT)) && optional(f.mergeCommit, matches(COMMIT)) && (f.pending === undefined || f.mergeCommit === undefined);
}

/**
 * A group as saved: exactly its keys, each in its form; a merge only with a build; `endedAt` exactly when it ended. Only a
 * large feature has a hold of its own and pieces that need others, and one with a merge ordered is done only in main.
 */
function isGroup(g: unknown): g is GroupRecord {
	return isObject(g) && hasOnly(g, GROUP_KEYS) && matches(GROUP_ID)(g.id) && matches(UUID)(g.conversation) && isWords(g.said, MAX_ORDER_SAID)
		&& typeof g.build === "boolean" && typeof g.merge === "boolean" && (g.build || !g.merge) && isLine(g.baseBranch, 255)
		&& (g.state === "open" || g.state === "done" || g.state === "canceled") && Array.isArray(g.pieces) && g.pieces.length >= MIN_PIECES && g.pieces.length <= MAX_PIECES && g.pieces.every(isPiece)
		&& isText(g.at) && (g.state === "open") === (g.endedAt === undefined) && optional(g.endedAt, isText) && optional(g.hold, isHold)
		&& (g.feature === undefined ? g.hold === undefined && g.pieces.every((p) => p.after === undefined)
			: isFeature(g.feature, g.id) && g.feature.branch !== g.baseBranch && g.pieces.every((p, i) => p.after === undefined || isAfter(p.after, i + 1))
				&& (g.feature.mergeCommit !== undefined) === (g.state === "done" && g.merge));
}

/** An offer's files, checked: 1 to 100 distinct repository-relative paths, kept in the agent's order. */
function offerFiles(files: unknown): string[] {
	if (!Array.isArray(files) || files.length < 1 || files.length > MAX_OFFER_FILES) throw new StoreError(`An offer lists 1 to ${MAX_OFFER_FILES} files.`);
	const bad = files.find((f) => !isOfferPath(f));
	if (bad !== undefined) throw new StoreError(`An offer's file must be a path inside the project, at most ${MAX_OFFER_PATH_BYTES} bytes, with no .. part: ${JSON.stringify(String(bad)).slice(0, 120)}`);
	if (new Set(files).size !== files.length) throw new StoreError("An offer lists each file once.");
	return [...files] as string[];
}

/** An offer's message, trimmed: 1 to 2,000 characters, newlines and tabs allowed, no other control characters. */
export function offerMessage(message: unknown): string {
	const text = typeof message === "string" ? message.trim() : "";
	if (!isOfferMessage(text)) throw new StoreError(`A commit message is 1 to ${MAX_OFFER_MESSAGE} characters, with no control characters but newlines.`);
	return text;
}

/** A default as saved: exactly cli, model? and effort?, with a known agent and a model and effort in their checked forms. */
function isChoiceRecord(r: Fields): boolean {
	return Object.keys(r).every((key) => key === "cli" || key === "model" || key === "effort") && isCli(r.cli) && isChoice(r)
		&& !(Object.hasOwn(r, "model") && r.model === undefined) && !(Object.hasOwn(r, "effort") && r.effort === undefined);
}

/** The project's defaults: an object with only the roles Lokkit keeps, each a choice, and (M9c) the away time. */
function isDefaults(d: unknown): boolean {
	return isObject(d) && Object.keys(d).every((key) => key === "awayMinutes" ? isAwayMinutes(d[key])
		: (DEFAULT_ROLES as readonly string[]).includes(key) && isObject(d[key]) && isChoiceRecord(d[key] as Fields));
}

/** A model and effort as saved: an effort only with a model. */
const isChoice = (r: Fields) => optional(r.model, matches(MODEL_ID)) && optional(r.effort, matches(EFFORT)) && (r.effort === undefined || r.model !== undefined);

/** A log's file name: a thread id. */
const LOG_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/;

/** The event as one log line, or null for an event a log doesn't keep. */
function logLine(event: unknown): string | null {
	const clean = chatEvent(event);
	return clean && isLogged(clean) ? `${JSON.stringify(clean)}\n` : null;
}

// Whether the file's last byte is a newline. Reads one byte.
function endsWithNewline(path: string, size: number): boolean {
	const fd = openSync(path, "r");
	try {
		const byte = Buffer.alloc(1);
		readSync(fd, byte, 0, 1, size - 1);
		return byte[0] === 0x0a;
	} finally {
		closeSync(fd);
	}
}

/** The most of a setup command's output Lokkit keeps: its last 4 KiB, with room for multi-byte text. */
const MAX_SETUP_TAIL = 16 * 1024;
const isCli = (value: unknown) => value === "claude" || value === "codex";
/** One line of 1 to `max` characters with no control characters. */
const isLine = (value: unknown, max: number) => typeof value === "string" && value.length >= 1 && value.length <= max && !/[\u0000-\u001F\u007F]/.test(value);
const isPath = (value: unknown) => typeof value === "string" && isAbsolute(value) && value.length <= 4096 && !/[\u0000-\u001F\u007F]/.test(value);
export const isBranch = (value: unknown) => isLine(value, 255);
const isSetupCommand = (value: unknown) => isLine(value, MAX_SETUP_COMMAND);

function isPlanChange(c: unknown): boolean {
	return isObject(c) && isLine(c.reason, MAX_PLAN_CHANGE_REASON) && isText(c.proposal) && (c.proposal as string).length >= 1 && (c.proposal as string).length <= MAX_PLAN_CHANGE_PROPOSAL
		&& !UNSAFE.test(c.proposal as string) && isText(c.at) && optional(c.deliveredAt, isText) && optional(c.error, (e) => isLine(e, MAX_PLAN_CHANGE_REASON))
		&& optional(c.revision, matches(PLAN_ID)) && optional(c.told, (told) => told === c.at);
}

function isSetup(s: unknown): boolean {
	return isObject(s) && (s.exit === null || Number.isSafeInteger(s.exit)) && typeof s.timedOut === "boolean" && isText(s.tail) && (s.tail as string).length <= MAX_SETUP_TAIL;
}

/** The plan titles of these Builds; one this project doesn't have is left out. */
export function titlesOf(state: ProjectState, builds: readonly string[]): string[] {
	return builds.flatMap((id) => state.plans.find((p) => p.id === state.builds.find((b) => b.id === id)?.plan)?.title ?? []);
}

/** What a window sees of each Build: never its worktree path or git directory. */
export function buildViews(state: ProjectState): BuildView[] {
	return state.builds.map((build) => {
		const total = state.plans.find((p) => p.id === build.plan)?.taskCount ?? 0;
		const done = build.ticks.length;
		const conversation = conversationOf(state, build.plan);
		return {
			...(conversation ? { conversation } : {}),
			id: build.id, plan: build.plan, thread: build.thread, cli: build.cli, status: build.status, baseBranch: build.baseBranch, branch: build.branch,
			done, total, ticks: build.ticks.map(({ task, commit }) => ({ task, commit })), ready: build.status === "active" && done >= total && !build.pendingChange && !build.pendingUpdate && !build.planChange,
			...(build.needsUser ? { needsUser: { reason: build.needsUser.reason, at: build.needsUser.at } } : {}), ...(build.pendingChange ? { pendingChange: build.pendingChange } : {}),
			// The proposal's text isn't sent with every state: the planner reads it through get_plan, the user with the revision (plan:get).
			...(build.planChange ? { planChange: {
				reason: build.planChange.reason, at: build.planChange.at, delivered: build.planChange.deliveredAt !== undefined,
				...(build.planChange.error !== undefined ? { error: build.planChange.error } : {}), ...(build.planChange.revision ? { revision: build.planChange.revision } : {}),
			} } : {}),
			...(build.pendingUpdate ? { update: { files: build.pendingUpdate.files, with: titlesOf(state, build.pendingUpdate.with) } } : {}),
			...(build.setup ? { setup: build.setup } : {}), ...(build.mergedAt !== undefined ? { mergedAt: build.mergedAt } : {}),
		};
	});
}

function findBuild(state: ProjectState, id: string): BuildRecord {
	const build = typeof id === "string" && BUILD_ID.test(id) ? state.builds.find((b) => b.id === id) : undefined;
	if (!build) throw new StoreError(`There's no Build ${JSON.stringify(id)} in this project.`);
	return build;
}

function waitingChange(build: BuildRecord): NonNullable<BuildRecord["planChange"]> {
	if (!build.planChange) throw new StoreError(`Build ${build.id} has no plan change waiting.`);
	return build.planChange;
}

function active(build: BuildRecord): BuildRecord {
	if (build.status !== "active") throw new StoreError(`Build ${build.id} is ${build.status}, so it can't change.`);
	return build;
}

/** One line of 1 to `max` characters, with runs of whitespace made single spaces. */
function words(text: unknown, max: number, what: string): string {
	const line = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
	if (!isLine(line, max) || !line.isWellFormed()) throw new StoreError(`${what} is one line of 1 to ${max} characters.`);
	return line;
}

function isNote(n: unknown): boolean {
	return isObject(n) && matches(NOTE_ID)(n.id) && isText(n.thread) && (NOTE_TYPES as readonly string[]).includes(n.type as string)
		&& isText(n.text) && isText(n.createdAt);
}

function find(state: ProjectState, id: string): PlanRecord {
	const plan = typeof id === "string" && PLAN_ID.test(id) ? state.plans.find((p) => p.id === id) : undefined;
	if (!plan) throw new StoreError(`There's no plan ${JSON.stringify(id)} in this project.`);
	return plan;
}

function allowed(plan: PlanRecord, actor: Actor): void {
	if (actor !== "user" && plan.thread !== actor.thread) throw new StoreError(`Plan ${plan.id} belongs to another thread; only its own thread or you, in Lokkit's plans pane, can change it.`);
}

function requireId(id: unknown, what: string): void {
	if (typeof id !== "string" || !id.trim()) throw new Error(`${what} id is required`);
}

function code(error: unknown): string {
	const value = (error as { code?: unknown } | null)?.code;
	return typeof value === "string" ? value : "error";
}


/** A thread without the fields its agent session owns: the agent's ids, model and effort. */
function withoutAgentFields(thread: ThreadRecord): ThreadRecord {
	const { claudeSessionId: _claude, codexThreadId: _codex, model: _model, effort: _effort, ...rest } = thread;
	return rest;
}

// ── M11b T3: Lokkit objects as the user picks them ──────────────────────────────────────────────

/** One line of agent-written or stored text: control and line-separator characters become spaces; at most `max` characters. */
function oneLine(text: string, max: number): string {
	const line = text.replace(/[\p{Cc}\u2028\u2029\s]+/gu, " ").trim().toWellFormed();
	return line.length <= max ? line : `${line.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** `text` within `max` UTF-8 bytes: whole if it fits, else cut at a character and ended with "…". */
export function fitBytes(text: string, max: number): { text: string; shortened: boolean } {
	if (Buffer.byteLength(text, "utf8") <= max) return { text, shortened: false };
	let out = "";
	let bytes = Buffer.byteLength("…", "utf8");
	for (const char of text) {
		const size = Buffer.byteLength(char, "utf8");
		if (bytes + size > max) break;
		out += char;
		bytes += size;
	}
	return { text: `${out.trimEnd()}…`, shortened: true };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const THREAD_KINDS: Record<ThreadRecord["mode"], string> = { home: "conversation", discuss: "conversation", code: "conversation", plan: "planner", build: "Build" };

/**
 * A plan, conversation or Build of this project as it is now (M11b T3): its kind, Lokkit id, the
 * time, its name and status, and a summary of at most 1 KiB, cut visibly. Only what the store
 * records, in Lokkit's words: no log, setup output, agent session id or guessed failure. Names
 * and reasons are agent-written and stay one line each. Null when it isn't in this project; a
 * Build's own thread is its Build, never a conversation.
 */
export function objectSnapshot(state: ProjectState, kind: ObjectKind, id: string, at: string, live: (thread: string) => boolean): ObjectSnapshot | null {
	let name: string;
	let status: string;
	let lines: string[];
	if (kind === "plan") {
		const plan = state.plans.find((p) => p.id === id);
		if (!plan) return null;
		name = oneLine(plan.title, PART_LIMITS.name);
		status = `${plan.status} · ${plural(plan.taskCount, "task")}`;
		lines = [`Plan ${plan.id}: ${name}`, `Status: ${plan.status}`, `Tasks: ${plan.taskCount}`, `Saved: ${plan.createdAt}`];
	} else if (kind === "thread") {
		const thread = state.threads.find((t) => t.id === id);
		if (!thread || thread.mode === "build") return null;
		name = oneLine(conversationName(thread), PART_LIMITS.name);
		const running = live(thread.id);
		// L13: its pill already says conversation; a planner is one of another kind.
		status = `${thread.mode === "plan" ? `${THREAD_KINDS.plan} · ` : ""}${running ? "running" : "not running"}`;
		lines = [`Conversation ${thread.id}: ${name}`, `Kind: ${THREAD_KINDS[thread.mode]}`, `Agent: ${thread.cli}`, `Running: ${running ? "yes" : "no"}`, `Last active: ${thread.lastActiveAt}`];
	} else {
		const build = state.builds.find((b) => b.id === id);
		if (!build) return null;
		const plan = state.plans.find((p) => p.id === build.plan);
		const total = plan?.taskCount ?? 0;
		name = oneLine(plan?.title ?? build.plan, PART_LIMITS.name);
		const reason = build.planChange ? `Plan change: ${oneLine(build.planChange.reason, PART_LIMITS.summary)}` : build.needsUser ? `Needs you: ${oneLine(build.needsUser.reason, PART_LIMITS.summary)}` : undefined;
		const word = build.status !== "active" ? build.status : build.planChange ? "plan change" : build.needsUser ? "needs you" : "active";
		status = `${word} · ${build.ticks.length} of ${total}`;
		lines = [`Build ${build.id}: ${name}`, `Plan: ${build.plan}`, `Status: ${word}`, `Progress: ${build.ticks.length} of ${plural(total, "task")}`, `Branch: ${build.branch}`, ...(reason ? [reason] : [])];
	}
	const fit = fitBytes(lines.join("\n"), PART_LIMITS.summary);
	return { kind, id, at, name, status, summary: fit.text, ...(fit.shortened ? { shortened: true as const } : {}) };
}

/** Why a message's objects can't be sent from this project, or undefined: each must still be one of its own. */
export function foreignRef(state: ProjectState, parts: readonly MessagePart[]): string | undefined {
	for (const part of parts) {
		if (part.type !== "object") continue;
		const known = part.kind === "plan" ? state.plans.some((p) => p.id === part.id)
			: part.kind === "thread" ? state.threads.some((t) => t.id === part.id && t.mode !== "build")
			: state.builds.some((b) => b.id === part.id);
		if (!known) return `${part.name} isn't in this project any more. Remove it, or pick it again.`;
	}
	return undefined;
}

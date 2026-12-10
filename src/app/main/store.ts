// The project store: saved plans, threads and notes, in the app's own data folder (M3; open decision
// (a)). Only the main process writes it, through this class; agents reach it only through the MCP
// tools (invariant 1). No Electron, so tests run it under plain Node. Calls are synchronous: the main
// process is the only writer, so one call finishes before the next starts.
//
// <root>/<first 32 hex of sha256(project path)>/
//   project.json   { version, path }
//   state.json     { version, threads, plans, notes }, replaced atomically
//   plans/<id>.md  each plan body, written once and never changed (invariant 9)
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkPlan, type PlanTask } from "./plans.ts";

export const STATE_VERSION = 1;
export const MAX_PLANS = 2000;
export const MAX_NOTES = 5000;
export const MAX_NOTES_PER_CALL = 20;
export const MAX_NOTE_CHARS = 1000;
export const MAX_THREAD_TITLE = 80;

export type PlanStatus = "draft" | "active" | "completed" | "cleared";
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
}

export interface ThreadRecord {
	id: string;
	cli: "claude" | "codex";
	mode: "discuss" | "plan";
	title?: string;
	createdAt: string;
	lastActiveAt: string;
	claudeSessionId?: string;
	codexThreadId?: string;
}

export interface NoteRecord {
	id: string;
	thread: string;
	type: NoteType;
	text: string;
	createdAt: string;
}

export interface ProjectState {
	version: typeof STATE_VERSION;
	threads: ThreadRecord[];
	plans: PlanRecord[];
	notes: NoteRecord[];
}

/** Who asks for a change: an agent, through its own thread, or the user, through the UI. */
export type Actor = { thread: string } | "user";

export interface Orphan {
	key: string;
	/** The project path the state was saved for, which no longer exists. */
	path: string;
	plans: number;
	threads: number;
}

/** A refusal or failure, with a message for the user or agent. Nothing has been written. */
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
	now?(): Date;
}

const KEY = /^[0-9a-f]{32}$/;
const PLAN_ID = /^p-[0-9a-f]{12}$/;
const NOTE_ID = /^n-[0-9a-f]{12}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const PLAN_STATUSES: readonly string[] = ["draft", "active", "completed", "cleared"];
// Control characters other than tab and LF, and DEL.
const UNSAFE = /[\u0000-\u0008\u000B-\u001F\u007F]/;

const empty = (): ProjectState => ({ version: STATE_VERSION, threads: [], plans: [], notes: [] });

export function projectKey(path: string): string {
	return createHash("sha256").update(path, "utf8").digest("hex").slice(0, 32);
}

export class Store {
	readonly #root: string;
	readonly #options: StoreOptions;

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
	 * cleared, pointing at the new one. With no `basedOn`, the new plan is based on that draft.
	 */
	savePlan(project: string, thread: string, text: string, basedOn?: string): { plan: PlanRecord; saved: boolean } {
		requireId(thread, "thread");
		const check = checkPlan(text);
		if (check.errors.length) throw new StoreError("The plan can't be saved:", check.errors);
		const state = this.#read(project);
		const same = state.plans.find((p) => p.sha256 === check.sha256 && p.status !== "cleared");
		if (same) return { plan: same, saved: false };
		if (basedOn !== undefined && !state.plans.some((p) => p.id === basedOn)) throw new StoreError(`There's no plan ${JSON.stringify(basedOn)} in this project to base the new plan on.`);
		if (state.plans.length >= MAX_PLANS) throw new StoreError(`This project already has ${MAX_PLANS} plans, Lokkit's limit.`);
		let id: string;
		do id = `p-${randomBytes(6).toString("hex")}`; while (state.plans.some((p) => p.id === id));
		const dir = this.#dir(project, true);
		mkdirSync(join(dir, "plans"), { recursive: true, mode: 0o700 });
		writeFileSync(join(dir, "plans", `${id}.md`), text, { flag: "wx", mode: 0o600 });
		// A revision without a named base is based on the thread's draft it replaces (F3).
		const base = basedOn ?? state.plans.find((p) => p.thread === thread && p.status === "draft")?.id;
		const plan: PlanRecord = {
			id, thread, title: check.title || "Untitled plan", status: "draft", sha256: check.sha256, bytes: check.bytes,
			taskCount: check.tasks.length, createdAt: this.#now(), ...(base !== undefined ? { basedOn: base } : {}),
		};
		for (const previous of state.plans) {
			if (previous.thread === thread && previous.status === "draft") Object.assign(previous, { status: "cleared", replacedBy: id });
		}
		state.plans.push(plan);
		this.#write(project, state);
		return { plan, saved: true };
	}

	/** A plan, its text and the tasks and warnings in it. The text must still match its hash. */
	getPlan(project: string, id: string): { plan: PlanRecord; text: string; tasks: PlanTask[]; warnings: string[] } {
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
			if (other.thread === plan.thread && other.status === "draft") other.status = "cleared";
		}
		plan.status = "draft";
		delete plan.replacedBy;
		this.#write(project, state);
		return plan;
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
		const index = state.threads.findIndex((t) => t.id === record.id);
		const merged = index === -1 ? record : { ...state.threads[index]!, ...record };
		if (index === -1) state.threads.push(merged);
		else state.threads[index] = merged;
		this.#write(project, state);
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

	/** Saved state whose project folder no longer exists, as after a move or rename. */
	orphans(): Orphan[] {
		let entries: string[];
		try {
			entries = readdirSync(this.#root);
		} catch {
			return [];
		}
		return entries.filter((key) => KEY.test(key)).flatMap((key) => {
			try {
				const { path } = readProjectFile(join(this.#root, key));
				if (existsSync(path)) return [];
				const state = parseState(readFileSync(join(this.#root, key, "state.json"), "utf8"));
				return [{ key, path, plans: state.plans.length, threads: state.threads.length }];
			} catch {
				return []; // unreadable state isn't offered; it stays on disk
			}
		});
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
		if (state.plans.length + old.plans.length > MAX_PLANS || state.notes.length + old.notes.length > MAX_NOTES) {
			throw new StoreError("Together the two projects would pass Lokkit's limits on plans or notes.");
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
		const merge = <T extends { id: string }>(a: T[], b: T[]) => [...a, ...b.filter((x) => !a.some((y) => y.id === x.id))];
		const merged: ProjectState = { version: STATE_VERSION, threads: merge(state.threads, old.threads), plans: merge(state.plans, old.plans), notes: merge(state.notes, old.notes) };
		this.#write(project, merged);
		rmSync(from, { recursive: true, force: true });
		return merged;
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
			writeFileSync(join(dir, "project.json"), `${JSON.stringify({ version: STATE_VERSION, path: project })}\n`, { flag: "wx", mode: 0o600 });
		} catch (error) {
			if (code(error) !== "EEXIST") throw new StoreError(`Lokkit can't create its state folder (${code(error)}).`);
		}
		return dir;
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

	// A temp file in the same folder, then a rename: a failed write never truncates state.json.
	#write(project: string, state: ProjectState): void {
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
		this.#options.onChange?.(project);
	}
}

function readProjectFile(dir: string): { path: string } {
	const data = JSON.parse(readFileSync(join(dir, "project.json"), "utf8")) as { version?: unknown; path?: unknown };
	if (data?.version !== STATE_VERSION || typeof data.path !== "string") throw new Error("unknown project.json");
	return { path: data.path };
}

/**
 * Every record is checked, so a damaged or hand-edited state.json, or an orphan's at re-link, is
 * refused whole: never shown half-formed, and never used to build a path (plan ids name files).
 * Dropping a bad record instead would erase it from disk at the next write.
 */
function parseState(text: string): ProjectState {
	const data = JSON.parse(text) as Partial<ProjectState> | null;
	if (data?.version !== STATE_VERSION || !Array.isArray(data.threads) || !Array.isArray(data.plans) || !Array.isArray(data.notes)) {
		throw new Error("unknown state.json");
	}
	if (!data.threads.every(isThread) || !data.plans.every(isPlan) || !data.notes.every(isNote)) throw new Error("bad record in state.json");
	return data as ProjectState;
}

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown) => typeof value === "string";
const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const optional = (value: unknown, check: (v: unknown) => boolean) => value === undefined || check(value);
const matches = (pattern: RegExp) => (value: unknown) => typeof value === "string" && pattern.test(value);

function isThread(t: unknown): boolean {
	return isObject(t) && matches(UUID)(t.id) && (t.cli === "claude" || t.cli === "codex") && (t.mode === "discuss" || t.mode === "plan")
		&& optional(t.title, isText) && isText(t.createdAt) && isText(t.lastActiveAt)
		&& optional(t.claudeSessionId, matches(UUID)) && optional(t.codexThreadId, matches(UUID));
}

function isPlan(p: unknown): boolean {
	return isObject(p) && matches(PLAN_ID)(p.id) && isText(p.thread) && isText(p.title) && PLAN_STATUSES.includes(p.status as string)
		&& matches(SHA256)(p.sha256) && isCount(p.bytes) && isCount(p.taskCount) && isText(p.createdAt)
		&& optional(p.basedOn, matches(PLAN_ID)) && optional(p.replacedBy, matches(PLAN_ID));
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


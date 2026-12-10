// Handles the agents' MCP tool calls in the main process. The relay forwards each call with the
// session it was launched for; the session never comes from the agent's arguments (invariant 1).
// Every argument is checked here, at the trust boundary, and every failure is an error result the
// agent sees: nothing throws.
import { check as docsCheck } from "../../docs/docs.ts";
import { TOOL_NAMES } from "../../mcp/tools.ts";
import { checkPlan, diffPlans, type PlanTask } from "./plans.ts";
import { StoreError, type PlanRecord, type Store, type ThreadRecord } from "./store.ts";

export interface ToolSession {
	/** The Lokkit session id, which is also its thread id. */
	id: string;
	/** The session's project, a realpath checked when the project was opened. */
	project: string;
}

export interface ToolResult {
	content: { type: "text"; text: string }[];
	isError?: true;
}

const STATUSES: readonly string[] = ["draft", "active", "completed", "cleared", "all"];
const PLAN_ID = /^p-[0-9a-f]{12}$/;
const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ArgumentError extends Error {}

const ok = (value: unknown, ...more: string[]): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }, ...more.map((text) => ({ type: "text" as const, text }))] });
const fail = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });

/** Runs one tool for one session. Never throws. */
export async function callTool(store: Store, session: ToolSession, name: unknown, args: unknown): Promise<ToolResult> {
	try {
		if (typeof name !== "string" || !TOOL_NAMES.includes(name)) return fail(`Lokkit has no tool named ${JSON.stringify(name)}.`);
		return await handlers[name]!(store, session, args ?? {});
	} catch (error) {
		if (error instanceof ArgumentError || error instanceof StoreError) return fail(error.message);
		return fail(`Lokkit couldn't do that: ${error instanceof Error ? error.message : String(error)}`);
	}
}

type Handler = (store: Store, session: ToolSession, args: unknown) => Promise<ToolResult> | ToolResult;

// One handler per tool in src/mcp/tools.ts; a test checks the two lists match.
export const handlers: Readonly<Record<string, Handler>> = {
	save_plan(store, { id, project }, raw) {
		const args = parse(raw, ["text"], ["basedOn"]);
		const text = planText(args.text);
		const basedOn = args.basedOn === undefined ? undefined : planId(args.basedOn, "basedOn");
		const { plan, saved } = store.savePlan(project, id, text, basedOn);
		const check = checkPlan(text);
		return ok({ saved, plan: summary(plan, id, store.snapshot(project).threads), warnings: check.warnings, tasks: briefTasks(check.tasks) });
	},

	check_plan(_store, _session, raw) {
		const { text } = parse(raw, ["text"]);
		const check = checkPlan(planText(text));
		return ok({ ok: check.errors.length === 0, errors: check.errors, warnings: check.warnings, bytes: check.bytes, title: check.title, tasks: briefTasks(check.tasks) });
	},

	get_plan(store, { id, project }, raw) {
		const args = parse(raw, [], ["id"]);
		let planIdValue: string;
		const state = store.snapshot(project);
		if (args.id === undefined) {
			const draft = state.plans.find((p) => p.thread === id && p.status === "draft");
			if (!draft) throw new ArgumentError("This thread has no draft plan. Pass an id from list_plans.");
			planIdValue = draft.id;
		} else {
			planIdValue = planId(args.id, "id");
		}
		const { plan, text, tasks, warnings } = store.getPlan(project, planIdValue);
		return ok({ plan: summary(plan, id, state.threads), warnings, tasks }, text);
	},

	list_plans(store, { id, project }, raw) {
		const { status } = parse(raw, [], ["status"]);
		if (status !== undefined && !STATUSES.includes(status as string)) throw new ArgumentError(`status must be one of ${STATUSES.join(", ")}.`);
		const state = store.snapshot(project);
		const plans = state.plans
			.filter((p) => (status === undefined ? p.status !== "cleared" : status === "all" || p.status === status))
			.reverse();
		return ok({ plans: plans.map((p) => summary(p, id, state.threads)) });
	},

	clear_plan(store, { id, project }, raw) {
		const args = parse(raw, ["id"]);
		const plan = store.clearPlan(project, planId(args.id, "id"), { thread: id });
		return ok({ plan: summary(plan, id, store.snapshot(project).threads) });
	},

	restore_plan(store, { id, project }, raw) {
		const args = parse(raw, ["id"]);
		const plan = store.restorePlan(project, planId(args.id, "id"), { thread: id });
		return ok({ plan: summary(plan, id, store.snapshot(project).threads) });
	},

	diff_plans(store, { id, project }, raw) {
		const args = parse(raw, ["a", "b"]);
		const a = store.getPlan(project, planId(args.a, "a"));
		const b = store.getPlan(project, planId(args.b, "b"));
		const { threads } = store.snapshot(project);
		return ok({ a: summary(a.plan, id, threads), b: summary(b.plan, id, threads), sections: diffPlans(a.text, b.text) });
	},

	async docs_check(_store, { project }, raw) {
		parse(raw, []);
		return ok(await docsCheck(project));
	},

	add_notes(store, { id, project }, raw) {
		const { notes } = parse(raw, ["notes"]);
		if (!Array.isArray(notes)) throw new ArgumentError("notes must be a list of { type, text }.");
		for (const note of notes) parse(note, ["type", "text"]);
		const added = store.addNotes(project, id, notes as { type: string; text: string }[]);
		return ok({ added: added.length, notes: added });
	},

	get_notes(store, { id, project }, raw) {
		const { thread } = parse(raw, [], ["thread"]);
		if (thread !== undefined && thread !== "all" && (typeof thread !== "string" || !THREAD_ID.test(thread))) {
			throw new ArgumentError("thread must be \"all\" or a thread id.");
		}
		// Thread ids are stored lower-case (randomUUID), and the check above accepts either case.
		const notes = store.listNotes(project, thread === "all" ? undefined : (thread as string | undefined)?.toLowerCase() ?? id);
		return ok({ notes });
	},
};

/** A plain object with every required key, and no key outside required and optional. */
function parse(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ArgumentError("Arguments must be an object.");
	const keys = Object.keys(value);
	const extra = keys.filter((k) => !required.includes(k) && !optional.includes(k));
	if (extra.length) throw new ArgumentError(`Unknown argument${extra.length > 1 ? "s" : ""}: ${extra.join(", ")}.`);
	const missing = required.filter((k) => !Object.hasOwn(value, k));
	if (missing.length) throw new ArgumentError(`Missing argument${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`);
	return value as Record<string, unknown>;
}

function planText(value: unknown): string {
	if (typeof value !== "string") throw new ArgumentError("text must be the plan as a string.");
	return value; // checkPlan and the store check its content and size
}

function planId(value: unknown, name: string): string {
	if (typeof value !== "string" || !PLAN_ID.test(value)) throw new ArgumentError(`${name} must be a plan id, such as p-0123456789ab.`);
	return value;
}

/** A plan for an agent: `own` when its thread saved it, and the CLI and current mode of the thread that did (F5). */
function summary(plan: PlanRecord, thread: string, threads: readonly ThreadRecord[]): PlanRecord & { own: boolean; cli?: ThreadRecord["cli"]; mode?: ThreadRecord["mode"] } {
	const owner = threads.find((t) => t.id === plan.thread);
	return { ...plan, own: plan.thread === thread, ...(owner ? { cli: owner.cli, mode: owner.mode } : {}) };
}

function briefTasks(tasks: PlanTask[]): { id: string; title: string }[] {
	return tasks.map(({ id, title }) => ({ id, title }));
}


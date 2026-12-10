// The tools Lokkit's MCP server offers agents, as the MCP `tools/list` result. The relay answers
// `tools/list` from this list and forwards each call to the app, which handles it
// (`src/app/main/tools.ts`). Node's standard library only, and nothing from `src/app/`.
//
// Invariant 1: these are the only things an agent can ask of Lokkit. None approves a Build, ticks or
// commits a task, or changes a launch limit. An agent changes only its own thread's drafts and notes.

export interface ToolDefinition {
	name: string;
	description: string;
	inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
}

const PLAN_TEXT = { type: "string", minLength: 1, maxLength: 262_144, description: "The whole plan, in the Structured Plan Template (at most 256 KiB)." };
const PLAN_ID = { type: "string", pattern: "^p-[0-9a-f]{12}$", description: "A plan id, such as p-0123456789ab." };
const NOTE_TYPES = ["requirement", "decision", "constraint", "question", "preference", "implementation", "lesson"];

const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): ToolDefinition =>
	({ name, description, inputSchema: { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false } });

export const TOOLS: readonly ToolDefinition[] = [
	tool("save_plan",
		"Save a plan in Lokkit after the user confirms it. A saved plan never changes: saving again makes a new plan, which replaces this thread's earlier draft. Text identical to a saved plan returns that plan. Refused if check_plan would report errors. Saving doesn't start a Build; only the user can, in Lokkit.",
		{ text: PLAN_TEXT, basedOn: { ...PLAN_ID, description: "The id of a plan, from any thread, that this plan revises. Leave it out to revise this thread's own draft: Lokkit links that one itself." } }, ["text"]),
	tool("check_plan",
		"Check plan text without saving it: the errors that would refuse it, warnings, its size, and the tasks it would seed from Section 4.",
		{ text: PLAN_TEXT }, ["text"]),
	tool("get_plan",
		"Read a saved plan: its status, lineage, tasks and full text, and the CLI of the thread that saved it, with that thread's current mode. Without an id, this thread's current draft.",
		{ id: PLAN_ID }),
	tool("list_plans",
		"List this project's saved plans, newest first: id, title, status, thread, the CLI that saved it and that thread's current mode, date and task count. By default, every plan that isn't cleared.",
		{ status: { type: "string", enum: ["draft", "active", "completed", "cleared", "all"] } }),
	tool("clear_plan",
		"Clear one of this thread's draft plans. It stays on disk and can be restored. Plans from other threads, and plans past draft, are refused.",
		{ id: PLAN_ID }, ["id"]),
	tool("restore_plan",
		"Restore one of this thread's cleared plans as its draft. This thread's current draft, if any, is cleared.",
		{ id: PLAN_ID }, ["id"]),
	tool("diff_plans",
		"Compare two saved plans section by section: which sections are the same, changed, added or removed, with +/- lines for changed ones. `a` is the older plan.",
		{ a: PLAN_ID, b: PLAN_ID }, ["a", "b"]),
	tool("docs_check",
		"Run Lokkit's engineering-docs check on this project, read-only: errors and warnings in docs/engineering/ (manifest, ADRs, index, pointer blocks).",
		{}),
	tool("add_notes",
		"Record durable notes from this conversation as they are confirmed: requirements, decisions, constraints, open questions, preferences, implementation facts, and lessons (a failure with its resolution). The user sees them in Lokkit, and later threads can read them.",
		{
			notes: {
				type: "array", minItems: 1, maxItems: 20,
				items: {
					type: "object", additionalProperties: false, required: ["type", "text"],
					properties: { type: { type: "string", enum: NOTE_TYPES }, text: { type: "string", minLength: 1, maxLength: 1000 } },
				},
			},
		}, ["notes"]),
	tool("get_notes",
		"Read notes, oldest first. By default this thread's; pass thread \"all\" for every thread in this project, or a thread id from list_plans.",
		{ thread: { type: "string", description: "\"all\", or a thread id." } }),
];

export const TOOL_NAMES: readonly string[] = TOOLS.map((t) => t.name);

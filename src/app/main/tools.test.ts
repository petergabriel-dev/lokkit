import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { TOOL_NAMES, TOOLS } from "../../mcp/tools.ts";
import { callTool, handlers, type ToolResult } from "./tools.ts";
import { Store } from "./store.ts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const plan = (body = "do it") => `# Plan ${body}\n\n## Section 1 — NFRs\nx\n## Section 2 — Metrics\nx\n## Section 3 — Risks\nx\n## Section 4 — Tasks\n- [ ] ${body}\n## Section 5 — Done\nx\n`;

function setup(t: TestContext) {
	const base = mkdtempSync(join(tmpdir(), "lokkit-tools-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const project = join(base, "app");
	mkdirSync(project);
	const store = new Store(join(base, "state"));
	const call = (session: string, name: string, args?: unknown) => callTool(store, { id: session, project }, name, args);
	return { base, project, store, call };
}

const json = (result: ToolResult) => {
	assert.equal(result.isError, undefined, result.content[0]?.text);
	return JSON.parse(result.content[0]!.text);
};
const error = (result: ToolResult) => {
	assert.equal(result.isError, true);
	return result.content[0]!.text;
};

test("invariant 1: agents get exactly these ten tools, each with a handler, and none that approves, ticks or commits", () => {
	assert.deepEqual([...TOOL_NAMES].sort(), ["add_notes", "check_plan", "clear_plan", "diff_plans", "docs_check", "get_notes", "get_plan", "list_plans", "restore_plan", "save_plan"]);
	assert.deepEqual(Object.keys(handlers).sort(), [...TOOL_NAMES].sort());
	for (const tool of TOOLS) {
		assert.doesNotMatch(tool.name, /approve|tick|commit|build|activ|complet|merge/);
		assert.equal(tool.inputSchema.additionalProperties, false);
		assert.ok(tool.description.length > 20);
	}
});

test("invariant 1: no tool call can make a plan active or completed, or change another thread's plan", async (t) => {
	const { call, store, project } = setup(t);
	const mine = json(await call(A, "save_plan", { text: plan("mine") })).plan;
	assert.match(error(await call(B, "clear_plan", { id: mine.id })), /another thread/);
	assert.match(error(await call(B, "restore_plan", { id: mine.id })), /another thread/);
	// The agent can't name a session or a status.
	assert.match(error(await call(B, "clear_plan", { id: mine.id, thread: A })), /Unknown argument: thread/);
	assert.match(error(await call(A, "save_plan", { text: plan("x"), status: "active" })), /Unknown argument: status/);
	assert.match(error(await call(A, "approve_build", {})), /no tool named/);
	assert.ok(store.snapshot(project).plans.every((p) => p.status === "draft" || p.status === "cleared"));
	assert.equal(store.snapshot(project).plans.find((p) => p.id === mine.id)!.status, "draft");
});

test("save_plan, check_plan and get_plan", async (t) => {
	const { call } = setup(t);
	const checked = json(await call(A, "check_plan", { text: plan() }));
	assert.equal(checked.ok, true);
	assert.deepEqual(checked.tasks.map((x: { title: string }) => x.title), ["do it"]);
	assert.ok(checked.warnings.length === 0);
	const bad = json(await call(A, "check_plan", { text: "# nothing" }));
	assert.equal(bad.ok, false);
	assert.ok(bad.errors.length > 0);

	const saved = json(await call(A, "save_plan", { text: plan() }));
	assert.equal(saved.saved, true);
	assert.equal(saved.plan.own, true);
	assert.equal(saved.plan.status, "draft");
	assert.equal(json(await call(A, "save_plan", { text: plan() })).saved, false);
	assert.match(error(await call(A, "save_plan", { text: "# nothing" })), /can't be saved[\s\S]*Section 4/);

	const draft = await call(A, "get_plan");
	assert.equal(json(draft).plan.id, saved.plan.id);
	assert.equal(draft.content[1]!.text, plan());
	assert.equal(json(await call(B, "get_plan", { id: saved.plan.id })).plan.own, false);
	assert.match(error(await call(B, "get_plan", {})), /no draft plan/);
	assert.match(error(await call(A, "get_plan", { id: "p-000000000000" })), /no plan/);
});

test("revisions, list_plans, clear and restore", async (t) => {
	const { call } = setup(t);
	const one = json(await call(A, "save_plan", { text: plan("one") })).plan;
	const other = json(await call(B, "save_plan", { text: plan("other") })).plan;
	const two = json(await call(A, "save_plan", { text: plan("two"), basedOn: other.id })).plan;
	assert.equal(two.basedOn, other.id);
	const listed = json(await call(A, "list_plans")).plans;
	assert.deepEqual(listed.map((p: { id: string }) => p.id), [two.id, other.id]);
	assert.deepEqual(json(await call(A, "list_plans", { status: "cleared" })).plans.map((p: { id: string; replacedBy: string }) => [p.id, p.replacedBy]), [[one.id, two.id]]);
	assert.equal(json(await call(A, "list_plans", { status: "all" })).plans.length, 3);
	assert.match(error(await call(A, "list_plans", { status: "gone" })), /status must be/);

	assert.equal(json(await call(A, "restore_plan", { id: one.id })).plan.status, "draft");
	assert.equal(json(await call(A, "get_plan")).plan.id, one.id);
	assert.equal(json(await call(A, "clear_plan", { id: one.id })).plan.status, "cleared");
	assert.match(error(await call(A, "get_plan")), /no draft/);
});

test("plan summaries say which CLI saved each plan, and its thread's current mode (F5)", async (t) => {
	const { store, project, call } = setup(t);
	const C = "33333333-3333-4333-8333-333333333333"; // never saved as a thread
	const at = "2026-12-10T12:00:00.000Z";
	store.upsertThread(project, { id: A, cli: "claude", mode: "plan", createdAt: at, lastActiveAt: at });
	store.upsertThread(project, { id: B, cli: "codex", mode: "discuss", createdAt: at, lastActiveAt: at });
	const saved = json(await call(A, "save_plan", { text: plan("a") })).plan;
	assert.deepEqual([saved.cli, saved.mode], ["claude", "plan"]);
	const b = json(await call(B, "save_plan", { text: plan("b") })).plan;
	json(await call(C, "save_plan", { text: plan("c") }));
	const listed = json(await call(A, "list_plans")).plans;
	assert.deepEqual(listed.map((p: { cli?: string; mode?: string }) => [p.cli, p.mode]), [[undefined, undefined], ["codex", "discuss"], ["claude", "plan"]]);
	assert.equal(json(await call(A, "get_plan", { id: b.id })).plan.cli, "codex");
	assert.equal(json(await call(B, "clear_plan", { id: b.id })).plan.cli, "codex");
	assert.equal(json(await call(B, "restore_plan", { id: b.id })).plan.mode, "discuss");
	const diff = json(await call(A, "diff_plans", { a: saved.id, b: b.id }));
	assert.deepEqual([diff.a.cli, diff.b.cli], ["claude", "codex"]);
});

test("diff_plans and docs_check", async (t) => {
	const { call, project } = setup(t);
	const a = json(await call(A, "save_plan", { text: plan("one") })).plan;
	const b = json(await call(A, "save_plan", { text: plan("two") })).plan;
	const sections: { heading: string; change: string; lines?: string[] }[] = json(await call(A, "diff_plans", { a: a.id, b: b.id })).sections;
	assert.deepEqual(sections.filter((s) => s.change !== "same").map((s) => s.heading), ["", "## Section 4 — Tasks"]);
	assert.ok(sections.find((s) => s.heading === "## Section 4 — Tasks")!.lines!.includes("+ - [ ] two"));
	assert.match(error(await call(A, "diff_plans", { a: a.id })), /Missing argument: b/);

	// No docs/engineering here: check reports that, and writes nothing into the project.
	const docs = json(await call(A, "docs_check"));
	assert.ok(Array.isArray(docs.errors) && docs.errors.length > 0);
	assert.deepEqual(readdirSync(project), []);
});

test("add_notes and get_notes", async (t) => {
	const { call } = setup(t);
	assert.equal(json(await call(A, "add_notes", { notes: [{ type: "decision", text: "socket" }, { type: "question", text: "why?" }] })).added, 2);
	json(await call(B, "add_notes", { notes: [{ type: "lesson", text: "x failed; y fixed it" }] }));
	assert.equal(json(await call(A, "get_notes")).notes.length, 2);
	assert.equal(json(await call(A, "get_notes", { thread: B })).notes.length, 1);
	assert.equal(json(await call(A, "get_notes", { thread: "all" })).notes.length, 3);
	// Thread ids are lower-case, as randomUUID makes them; an agent may pass one upper-cased.
	const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
	json(await call(C, "add_notes", { notes: [{ type: "decision", text: "case" }] }));
	assert.equal(json(await call(A, "get_notes", { thread: C.toUpperCase() })).notes.length, 1, "either case names the thread");
	assert.match(error(await call(A, "get_notes", { thread: "../x" })), /thread must be/);
	assert.match(error(await call(A, "add_notes", { notes: [{ type: "decision", text: "x", extra: 1 }] })), /Unknown argument: extra/);
	assert.match(error(await call(A, "add_notes", { notes: [{ type: "idea", text: "x" }] })), /type must be one of/);
	assert.match(error(await call(A, "add_notes", { notes: "x" })), /list/);
	assert.equal(json(await call(A, "get_notes", { thread: "all" })).notes.length, 4, "the refused calls added nothing");
});

test("bad arguments are error results, never throws", async (t) => {
	const { call } = setup(t);
	for (const args of [[], "x", 5]) assert.match(error(await call(A, "get_plan", args)), /must be an object/);
	// No arguments, or null, means none: MCP clients may send either.
	assert.match(error(await call(A, "get_plan", null)), /no draft plan/);
	assert.match(error(await call(A, "save_plan", {})), /Missing argument: text/);
	assert.match(error(await call(A, "save_plan", { text: 5 })), /text must be/);
	assert.match(error(await call(A, "clear_plan", { id: "../../etc" })), /plan id/);
	assert.match(error(await call(A, "docs_check", { x: 1 })), /Unknown argument/);
	assert.match(error(await callTool(null as never, { id: A, project: "/x" }, "list_plans", {})), /couldn't do that/);
	assert.match(error(await callTool(null as never, { id: A, project: "/x" }, 7, {})), /no tool named/);
});

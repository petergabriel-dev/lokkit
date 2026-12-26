import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { applyEdits, carryOver, checkPlan, diffPlans, MAX_PLAN_BYTES, MAX_PLAN_TASKS, parsePlanTasks, planTitle, validatePlanDocsTags } from "./plans.ts";

const TASK = "- [ ] Do the thing\n  - **Given** a **When** b **Then** c\n";
const plan = (tasks = TASK, title = "# A plan") =>
	`${title}\n\n## Section 1 — Non-Functional Requirements\n\nfast\n\n## Section 2 — Success Metrics\n\nworks\n\n## Section 3 — Risks and Assumptions\n\nnone\n\n## Section 3.5 — Context Package\n\nfiles\n\n## Section 4 — Tasks\n\n${tasks}\n## Section 5 — Definition of Done\n\n- [ ] Done\n`;

test("checkPlan accepts a complete plan and reports its size, hash, title and tasks", () => {
	const text = plan();
	const result = checkPlan(text);
	assert.deepEqual(result.errors, []);
	assert.deepEqual(result.warnings, []);
	assert.equal(result.bytes, Buffer.byteLength(text));
	assert.equal(result.sha256, createHash("sha256").update(text).digest("hex"));
	assert.equal(result.title, "A plan");
	assert.deepEqual(result.tasks.map((t) => t.title), ["Do the thing"]);
	assert.deepEqual(result.tasks[0]!.metadata, { given: "a", when: "b", then: "c" });
});

test("checkPlan errors: not text, empty, control characters, broken Unicode", () => {
	assert.deepEqual(checkPlan(42).errors, ["The plan must be text."]);
	assert.deepEqual(checkPlan(undefined).errors, ["The plan must be text."]);
	assert.ok(checkPlan("  \n\t").errors.some((e) => e.includes("empty")));
	assert.ok(checkPlan(plan().replace("fast", "fa\u0000st")).errors.some((e) => e.includes("control")));
	assert.ok(checkPlan(plan().replace("fast", "fa\u001bst")).errors.some((e) => e.includes("control")));
	assert.ok(checkPlan(plan().replace("fast", "fa\ud800st")).errors.some((e) => e.includes("Unicode")));
	// Tab, LF and CR are text.
	assert.deepEqual(checkPlan(plan().replace("fast", "f\ta\r\nst")).errors, []);
});

test("checkPlan: 256 KiB is the limit, by UTF-8 bytes", () => {
	const base = plan();
	const pad = (n: number) => base.replace("fast", `fast ${"x".repeat(n)}`);
	const room = MAX_PLAN_BYTES - Buffer.byteLength(base) - 1;
	const atLimit = pad(room);
	assert.equal(Buffer.byteLength(atLimit), MAX_PLAN_BYTES);
	assert.deepEqual(checkPlan(atLimit).errors, []);
	const over = pad(room + 1);
	assert.equal(Buffer.byteLength(over), MAX_PLAN_BYTES + 1);
	const result = checkPlan(over);
	assert.equal(result.errors.length, 1);
	assert.match(result.errors[0]!, /limit is 262144 bytes/);
	assert.deepEqual(result.tasks, []);
	// Multi-byte characters count as their UTF-8 size.
	assert.ok(checkPlan(base.replace("fast", "é".repeat(MAX_PLAN_BYTES / 2))).errors.some((e) => e.includes("limit")));
});

test("checkPlan errors without Section 4 or an unchecked task in it", () => {
	const noSection4 = plan().replace("## Section 4 — Tasks", "## Tasks");
	assert.ok(checkPlan(noSection4).errors.some((e) => e.includes("Section 4")));
	const onlyChecked = plan("- [x] Already done\n  1. a numbered line\n");
	assert.ok(checkPlan(onlyChecked).errors.some((e) => e.includes("no unchecked top-level task")));
	// A nested checkbox isn't a top-level task.
	assert.ok(checkPlan(plan("  - [ ] nested\n")).errors.some((e) => e.includes("no unchecked")));
	// Section 5's checkboxes never count.
	assert.deepEqual(parsePlanTasks(plan("")).length, 0);
});

test("checkPlan warns, without erroring, when Sections 1, 2, 3 or 5 are missing; 3.5 isn't 3", () => {
	const text = "# P\n\n## Section 3.5 — Context Package\n\nx\n\n## Section 4 — Tasks\n\n- [ ] A\n";
	const result = checkPlan(text);
	assert.deepEqual(result.errors, []);
	assert.deepEqual(result.warnings.map((w) => w.match(/Section (\d)/)![1]), ["1", "2", "3", "5"]);
});

test("checkPlan warns, without erroring, when the plan has no \"# \" title; a fenced one doesn't count (F4)", () => {
	const untitled = checkPlan(plan(TASK, ""));
	assert.deepEqual(untitled.errors, []);
	assert.deepEqual(untitled.warnings, ["The plan has no \"# \" title line, so Lokkit uses its first line as the title."]);
	assert.equal(untitled.title, "## Section 1 — Non-Functional Requirements");
	const fenced = checkPlan(plan(TASK, "```\n# fenced\n```"));
	assert.equal(fenced.warnings.length, 1);
	assert.deepEqual(checkPlan(plan()).warnings, []);
});

test("checkPlan: headings and tasks inside code fences don't count", () => {
	const fenced = "# P\n\n```markdown\n## Section 4 — Tasks\n- [ ] fenced\n```\n";
	assert.ok(checkPlan(fenced).errors.some((e) => e.includes("Section 4")));
	const tasks = plan("- [ ] Real\n~~~\n- [ ] Not real\n```\n- [ ] still fenced\n~~~\n- [ ] Also real\n");
	assert.deepEqual(checkPlan(tasks).tasks.map((t) => t.title), ["Real", "Also real"]);
});

test("checkPlan reports every invalid docs or ADR tag as an error", () => {
	const bad = plan("- [ ] [DOCS] bare\n- [ ] [DOCS:readme] area\n- [ ] [DOCS:decisions] no action\n- [ ] [ADR] bare\n- [ ] [DOCS:decisions][ADR:rewrite] bad action\n");
	const errors = checkPlan(bad).errors;
	assert.ok(errors.some((e) => e.startsWith("[DOCS]: Bare [DOCS]")));
	assert.ok(errors.some((e) => e.startsWith("[DOCS:readme]: Unknown docs area")));
	assert.ok(errors.some((e) => e.startsWith("[DOCS:decisions]: [DOCS:decisions] must be accompanied")));
	assert.ok(errors.some((e) => e.startsWith("[ADR]: Bare [ADR]")));
	assert.ok(errors.some((e) => e.startsWith("[ADR:rewrite]: Unknown ADR action")));
	const good = plan("- [ ] [DOCS:design] a\n- [ ] [DOCS:decisions][ADR:new] b\n- [ ] [DOCS:architecture][DOCS:traps] c\n");
	assert.deepEqual(checkPlan(good).errors, []);
	assert.ok(validatePlanDocsTags(good).every((f) => f.valid));
});

// Expected ids and metadata come from pi-extensions' own parsePlanTasks (5a5789d) run on the same text,
// so Lokkit's ids match Pi's. The text is CRLF and has a fence, a checked box, duplicates and Section 5.
test("task ids, titles and metadata match Pi's parser for the same text", () => {
	const text = "# Demo plan\r\n\r\n## Section 4 — Tasks\r\n\r\n- [ ] [LOAD-BEARING] Build   the store\r\n  - **Given** a root **When** saved **Then** written\r\n  - **NFRs:** fast\r\n  - **Verification Gate:** tests pass\r\n  - **Files:** `src/a.ts`\r\n- [x] Done already\r\n```\r\n- [ ] Inside a fence\r\n```\r\n- [ ] Build the store\r\n  - **When** x **Then** y\r\n- [ ] Build the store\r\n\r\n## Section 5 — Definition of Done\r\n- [ ] Not a task\r\n";
	assert.deepEqual(parsePlanTasks(text), [
		{ id: "task-df220c214d93469e", title: "[LOAD-BEARING] Build   the store", metadata: { given: "a root", when: "saved", then: "written", nfrs: "fast", verificationGate: "tests pass", files: "`src/a.ts`" } },
		{ id: "task-b238f902f4c6f68b", title: "Build the store", metadata: { when: "x", then: "y" } },
		{ id: "task-df6981f59589c45a", title: "Build the store", metadata: {} },
	]);
	// The M3 plan's first task, as Pi's tracker seeded it.
	const m3 = parsePlanTasks("## Section 4 — Tasks\n\n- [ ] [DOCS:design] Design docs and tokens for the threads | terminal | plans layout\n");
	assert.equal(m3[0]!.id, "task-8f76c540d791ce6b");
});

test("task seeding stops at 1,000 tasks", () => {
	const many = Array.from({ length: MAX_PLAN_TASKS + 5 }, (_, i) => `- [ ] Task ${i}`).join("\n");
	assert.equal(parsePlanTasks(`## Section 4 — Tasks\n${many}\n`).length, MAX_PLAN_TASKS);
});

test("planTitle: first # heading, else the first line, at most 120 characters", () => {
	assert.equal(planTitle("intro\n# The   title\n"), "The title");
	assert.equal(planTitle("\n\n  First line  \nsecond"), "First line");
	assert.equal(planTitle("```\n# fenced\n```\nreal"), "real");
	const long = planTitle(`# ${"x".repeat(200)}`);
	assert.equal(long.length, 120);
	assert.ok(long.endsWith("…"));
});

test("diffPlans: same, changed, added and removed sections, with +/- lines", () => {
	const a = "# P\n\n## Section 1\nkeep\n\n## Section 2\nold line\nshared\n\n## Section 9\ngone\n";
	const b = "# P\n\n## Section 1\nkeep\n\n## Section 2\nshared\nnew line\n\n## Section 7\nfresh\n";
	assert.deepEqual(diffPlans(a, b), [
		{ heading: "", change: "same" },
		{ heading: "## Section 1", change: "same" },
		{ heading: "## Section 2", change: "changed", lines: ["- old line", "  shared", "+ new line", "  "] },
		{ heading: "## Section 7", change: "added" },
		{ heading: "## Section 9", change: "removed" },
	]);
	assert.ok(diffPlans(a, a).every((s) => s.change === "same"));
	// A heading inside a fence doesn't start a section; CRLF and LF compare equal.
	assert.deepEqual(diffPlans("## A\n```\n## B\n```\n", "## A\r\n```\r\n## B\r\n```\r\n"), [{ heading: "## A", change: "same" }]);
});

test("carryOver: a revision keeps the finished tasks first, unchanged and in order; later tasks are free", () => {
	const tasks = (...lines: string[]) => parsePlanTasks(`## Section 4 — Tasks\n${lines.join("\n")}\n`);
	const finished = tasks("- [ ] one", "  - **Verification Gate:** tests pass", "- [ ] two");
	const [one, two] = finished;
	assert.deepEqual(carryOver(finished, tasks("- [ ] one", "  - **Verification Gate:** tests pass", "- [ ] two", "- [ ] new")), []);
	assert.deepEqual(carryOver(finished, tasks("- [ ]   one  ", "  - **Verification Gate:** tests pass", "- [ ] two")), [], "the same title by whitespace is the same task");
	assert.deepEqual(carryOver([], tasks("- [ ] anything")), []);
	assert.deepEqual(carryOver(finished, tasks("- [ ] two", "- [ ] three")), [
		{ task: one!.id, title: "one", problem: "missing" }, { task: two!.id, title: "two", problem: "out of order" },
	]);
	assert.deepEqual(carryOver(finished, tasks("- [ ] one", "  - **Verification Gate:** all tests pass", "- [ ] two")), [{ task: one!.id, title: "one", problem: "changed" }]);
	assert.deepEqual(carryOver(finished, tasks("- [ ] one", "- [ ] two")), [{ task: one!.id, title: "one", problem: "changed" }], "dropped metadata is a change");
	assert.deepEqual(carryOver(finished, tasks("- [ ] two", "- [ ] one", "  - **Verification Gate:** tests pass")), [
		{ task: one!.id, title: "one", problem: "out of order" }, { task: two!.id, title: "two", problem: "out of order" },
	]);
	assert.deepEqual(carryOver(finished, tasks("- [ ] new", "- [ ] one", "  - **Verification Gate:** tests pass", "- [ ] two")).map((p) => p.problem), ["out of order", "out of order"], "nothing goes before them");
});

test("applyEdits: one or several in order, each old text exactly once, all or none", () => {
	assert.deepEqual(applyEdits("one two three", [{ old: "two", new: "2" }]), { ok: true, text: "one 2 three" });
	// A later edit sees the text the earlier ones made.
	assert.deepEqual(applyEdits("one two three", [{ old: "two", new: "four five" }, { old: "five three", new: "six" }]), { ok: true, text: "one four six" });
	assert.deepEqual(applyEdits("one two three", [{ old: " two", new: "" }]), { ok: true, text: "one three" }, "an empty new text removes");
	const refused = (text: string, edits: { old: string; new: string }[]) => {
		const result = applyEdits(text, edits);
		assert.ok(!result.ok);
		return result.error;
	};
	assert.match(refused("one two", [{ old: "one", new: "1" }, { old: "one", new: "x" }]), /^Edit 2 of 2: its old text isn't in the plan/);
	assert.match(refused("one one", [{ old: "one", new: "1" }]), /^Edit 1 of 1: its old text is in the plan more than once/);
	assert.match(refused("aaa", [{ old: "aa", new: "b" }]), /more than once/, "matches that overlap count too");
	assert.match(refused("one", [{ old: "", new: "b" }]), /^Edit 1 of 1: its old text is empty/);
});

test("applyEdits: $& and $1 are text, in the old and the new", () => {
	assert.deepEqual(applyEdits("cost (a) $1.", [{ old: "(a) $1", new: "$& $1 $$ $`" }]), { ok: true, text: "cost $& $1 $$ $`." });
});

test("applyEdits: 100 edits on a 256 KiB plan take under 50 ms", () => {
	const marks = Array.from({ length: 100 }, (_, i) => `<mark ${i}>`);
	const chunk = "x".repeat(Math.floor(MAX_PLAN_BYTES / 100) - 12);
	const text = marks.map((mark) => `${chunk}\n${mark}`).join("");
	assert.ok(text.length > MAX_PLAN_BYTES * 0.99);
	const edits = marks.map((old, i) => ({ old, new: `[done ${i}]` }));
	const start = performance.now();
	const result = applyEdits(text, edits);
	const took = performance.now() - start;
	assert.ok(result.ok && result.text.endsWith("[done 99]") && !result.text.includes("<mark"));
	assert.ok(took < 50, `${took} ms`);
});

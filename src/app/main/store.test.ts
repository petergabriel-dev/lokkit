import { strict as assert } from "node:assert";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { MAX_NOTE_CHARS, MAX_NOTES_PER_CALL, projectKey, Store, StoreError, type ThreadRecord } from "./store.ts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

const plan = (body = "do it") => `# Plan ${body}\n\n## Section 1 — Non-Functional Requirements\nx\n## Section 2 — Success Metrics\nx\n## Section 3 — Risks and Assumptions\nx\n## Section 4 — Tasks\n- [ ] ${body}\n- [ ] then more\n## Section 5 — Definition of Done\nx\n`;

function setup(t: TestContext) {
	const base = mkdtempSync(join(tmpdir(), "lokkit-store-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const root = join(base, "projects");
	const project = join(base, "work", "app");
	mkdirSync(project, { recursive: true });
	const changes: string[] = [];
	const store = new Store(root, { onChange: (p) => changes.push(p), now: () => new Date("2026-12-10T12:00:00Z") });
	const dir = join(root, projectKey(project));
	return { base, root, project, store, changes, dir };
}

const mode = (path: string) => statSync(path).mode & 0o777;
const thread = (id: string, extra: Partial<ThreadRecord> = {}): ThreadRecord =>
	({ id, cli: "claude", mode: "discuss", createdAt: "2026-12-10T12:00:00.000Z", lastActiveAt: "2026-12-10T12:00:00.000Z", ...extra });

test("a project with no saved state reads as empty and creates nothing", (t) => {
	const { root, project, store } = setup(t);
	assert.deepEqual(store.snapshot(project), { version: 1, threads: [], plans: [], notes: [] });
	assert.equal(existsSync(root), false);
});

test("invariant 9: savePlan writes the body once, with owner-only modes, and records its hash", (t) => {
	const { root, project, store, changes, dir } = setup(t);
	const { plan: saved, saved: wrote } = store.savePlan(project, A, plan());
	assert.equal(wrote, true);
	assert.match(saved.id, /^p-[0-9a-f]{12}$/);
	assert.deepEqual({ ...saved, id: "" }, {
		id: "", thread: A, title: "Plan do it", status: "draft", sha256: saved.sha256, bytes: Buffer.byteLength(plan()), taskCount: 2, createdAt: "2026-12-10T12:00:00.000Z",
	});
	const body = join(dir, "plans", `${saved.id}.md`);
	assert.equal(readFileSync(body, "utf8"), plan());
	assert.deepEqual(JSON.parse(readFileSync(join(dir, "project.json"), "utf8")), { version: 1, path: project });
	assert.equal(mode(root), 0o700);
	assert.equal(mode(dir), 0o700);
	assert.equal(mode(join(dir, "plans")), 0o700);
	for (const file of ["project.json", "state.json", join("plans", `${saved.id}.md`)]) assert.equal(mode(join(dir, file)), 0o600, file);
	assert.deepEqual(changes, [project]);
	const read = store.getPlan(project, saved.id);
	assert.equal(read.text, plan());
	assert.deepEqual(read.tasks.map((x) => x.title), ["do it", "then more"]);
	assert.deepEqual(read.warnings, []);
});

test("saving identical text returns the same plan and writes nothing", (t) => {
	const { project, store, changes, dir } = setup(t);
	const first = store.savePlan(project, A, plan()).plan;
	const stateBefore = statSync(join(dir, "state.json")).mtimeMs;
	const filesBefore = readdirSync(join(dir, "plans")).length;
	// Even from another thread: the text is already saved.
	for (const who of [A, B]) {
		const again = store.savePlan(project, who, plan());
		assert.equal(again.saved, false);
		assert.deepEqual(again.plan, first);
	}
	assert.equal(statSync(join(dir, "state.json")).mtimeMs, stateBefore);
	assert.equal(readdirSync(join(dir, "plans")).length, filesBefore);
	assert.equal(changes.length, 1);
});

test("a plan with errors is refused, with each error listed, and nothing is written", (t) => {
	const { root, project, store } = setup(t);
	assert.throws(() => store.savePlan(project, A, "# no tasks\n"), (error: unknown) => {
		assert.ok(error instanceof StoreError);
		assert.ok(error.details.some((d) => d.includes("Section 4")));
		return true;
	});
	assert.equal(existsSync(root), false);
});

test("invariant 9: a body changed on disk fails the read; the file is never repaired", (t) => {
	const { project, store, dir } = setup(t);
	const { id } = store.savePlan(project, A, plan()).plan;
	const body = join(dir, "plans", `${id}.md`);
	chmodSync(body, 0o600);
	writeFileSync(body, plan("tampered"));
	assert.throws(() => store.getPlan(project, id), /changed on disk/);
	assert.equal(readFileSync(body, "utf8"), plan("tampered"));
	rmSync(body);
	assert.throws(() => store.getPlan(project, id), /can't read the text/);
});

test("a revision replaces only its own thread's draft; other threads keep theirs", (t) => {
	const { project, store } = setup(t);
	const a1 = store.savePlan(project, A, plan("one")).plan;
	const b1 = store.savePlan(project, B, plan("other")).plan;
	const a2 = store.savePlan(project, A, plan("two"), b1.id).plan;
	const plans = Object.fromEntries(store.snapshot(project).plans.map((p) => [p.id, p]));
	assert.equal(plans[a1.id]!.status, "cleared");
	assert.equal(plans[a1.id]!.replacedBy, a2.id);
	assert.equal(plans[b1.id]!.status, "draft");
	assert.equal(plans[b1.id]!.replacedBy, undefined);
	assert.equal(plans[a2.id]!.status, "draft");
	assert.equal(plans[a2.id]!.basedOn, b1.id);
	assert.throws(() => store.savePlan(project, A, plan("three"), "p-000000000000"), /no plan/);
	// Text equal to a cleared plan saves anew.
	assert.equal(store.savePlan(project, A, plan("one")).saved, true);
});

test("a same-thread revision is based on the draft it replaces unless the agent names another (F3)", (t) => {
	const { project, store } = setup(t);
	const first = store.savePlan(project, A, plan("one")).plan;
	assert.equal(first.basedOn, undefined); // nothing to revise yet
	const second = store.savePlan(project, A, plan("two")).plan;
	assert.equal(second.basedOn, first.id);
	assert.equal(store.snapshot(project).plans.find((p) => p.id === second.id)!.basedOn, first.id);
	// Identical text saves nothing and changes nothing.
	const same = store.savePlan(project, A, plan("two"));
	assert.equal(same.saved, false);
	assert.equal(same.plan.basedOn, first.id);
	// An explicit basedOn wins over the thread's draft.
	const other = store.savePlan(project, B, plan("other")).plan;
	const third = store.savePlan(project, A, plan("three"), other.id).plan;
	assert.equal(third.basedOn, other.id);
	// Another thread's first save has nothing of its own to revise.
	assert.equal(other.basedOn, undefined);
});

test("invariant 1: an agent clears or restores only its own thread's plans; the user any; nothing reaches active or completed", (t) => {
	const { project, store } = setup(t);
	const a = store.savePlan(project, A, plan("a")).plan;
	assert.throws(() => store.clearPlan(project, a.id, { thread: B }), /another thread/);
	assert.throws(() => store.restorePlan(project, a.id, { thread: B }), /another thread/);
	assert.equal(store.snapshot(project).plans[0]!.status, "draft");
	assert.equal(store.clearPlan(project, a.id, { thread: A }).status, "cleared");
	assert.equal(store.clearPlan(project, a.id, "user").status, "cleared"); // no change
	assert.equal(store.restorePlan(project, a.id, "user").status, "draft");
	assert.throws(() => store.clearPlan(project, "p-123", "user"), /no plan/);
	assert.ok(store.snapshot(project).plans.every((p) => p.status === "draft" || p.status === "cleared"));
	// The store has no way to set active or completed.
	const methods = Object.getOwnPropertyNames(Store.prototype).join(" ");
	assert.doesNotMatch(methods, /activ|complet|approve|tick|commit/i);
});

test("restore swaps with the thread's current draft, so a thread keeps one draft", (t) => {
	const { project, store } = setup(t);
	const one = store.savePlan(project, A, plan("one")).plan;
	const two = store.savePlan(project, A, plan("two")).plan;
	const restored = store.restorePlan(project, one.id, { thread: A });
	assert.equal(restored.status, "draft");
	assert.equal(restored.replacedBy, undefined);
	const plans = store.snapshot(project).plans;
	assert.equal(plans.find((p) => p.id === two.id)!.status, "cleared");
	assert.equal(plans.filter((p) => p.thread === A && p.status === "draft").length, 1);
});

test("active and completed plans can't be cleared or restored", (t) => {
	const { project, store, dir } = setup(t);
	const { id } = store.savePlan(project, A, plan()).plan;
	const path = join(dir, "state.json");
	for (const status of ["active", "completed"]) {
		const state = JSON.parse(readFileSync(path, "utf8"));
		state.plans[0].status = status;
		writeFileSync(path, JSON.stringify(state));
		assert.throws(() => store.clearPlan(project, id, "user"), new RegExp(`is ${status}`));
		assert.throws(() => store.restorePlan(project, id, "user"), new RegExp(`is ${status}`));
	}
});

test("notes: types, limits and per-thread listing", (t) => {
	const { project, store } = setup(t);
	const added = store.addNotes(project, A, [{ type: "decision", text: "  use a socket  " }, { type: "lesson", text: "x\nfixed by y" }]);
	assert.deepEqual(added.map((n) => [n.type, n.text, n.thread]), [["decision", "use a socket", A], ["lesson", "x\nfixed by y", A]]);
	store.addNotes(project, B, [{ type: "question", text: "which?" }]);
	assert.equal(store.listNotes(project, A).length, 2);
	assert.equal(store.listNotes(project).length, 3);
	const refused = [
		[],
		Array.from({ length: MAX_NOTES_PER_CALL + 1 }, () => ({ type: "decision", text: "x" })),
		[{ type: "idea", text: "x" }],
		[{ type: "decision", text: " " }],
		[{ type: "decision", text: "x".repeat(MAX_NOTE_CHARS + 1) }],
		[{ type: "decision", text: "bell\u0007" }],
		[{ type: "decision", text: "ok" }, { type: "decision", text: "" }],
	];
	for (const notes of refused) assert.throws(() => store.addNotes(project, A, notes), StoreError);
	assert.equal(store.listNotes(project).length, 3);
});

test("threads: upsert merges by id, and rename checks the title", (t) => {
	const { project, store } = setup(t);
	store.upsertThread(project, thread(A));
	store.upsertThread(project, thread(A, { mode: "plan", lastActiveAt: "2026-12-10T13:00:00.000Z" }));
	assert.equal(store.snapshot(project).threads.length, 1);
	assert.equal(store.renameThread(project, A, "  Socket   work ").title, "Socket work");
	assert.equal(store.snapshot(project).threads[0]!.mode, "plan");
	// A later upsert without a title keeps it.
	store.upsertThread(project, thread(A));
	assert.equal(store.snapshot(project).threads[0]!.title, "Socket work");
	for (const bad of ["", "   ", "x".repeat(81), "a\u0000b"]) assert.throws(() => store.renameThread(project, A, bad), StoreError);
	assert.throws(() => store.renameThread(project, B, "missing"), /isn't saved/);
});

test("a corrupt or unknown state.json is never overwritten", (t) => {
	const { project, store, dir } = setup(t);
	store.savePlan(project, A, plan());
	const path = join(dir, "state.json");
	for (const bad of ["{not json", JSON.stringify({ version: 2, threads: [], plans: [], notes: [] })]) {
		writeFileSync(path, bad);
		assert.throws(() => store.snapshot(project), /isn't in a form Lokkit knows/);
		assert.throws(() => store.savePlan(project, A, plan("new")), StoreError);
		assert.throws(() => store.addNotes(project, A, [{ type: "decision", text: "x" }]), StoreError);
		assert.equal(readFileSync(path, "utf8"), bad);
	}
	assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith(".tmp")), []);
});

test("a state.json with a malformed record is refused whole, and never overwritten", (t) => {
	const { project, store, dir } = setup(t);
	store.savePlan(project, A, plan());
	store.upsertThread(project, thread(A));
	store.addNotes(project, A, [{ type: "decision", text: "x" }]);
	const path = join(dir, "state.json");
	const good = JSON.parse(readFileSync(path, "utf8"));
	const broken = [
		{ ...good, threads: [{ ...good.threads[0], lastActiveAt: undefined }] },
		{ ...good, threads: [{ ...good.threads[0], cli: "gemini" }] },
		{ ...good, plans: [{ ...good.plans[0], id: "../../escape" }] },
		{ ...good, plans: [{ ...good.plans[0], basedOn: "../x" }] },
		{ ...good, plans: [{ ...good.plans[0], status: "approved" }] },
		{ ...good, notes: [{ ...good.notes[0], type: "secret" }] },
		{ ...good, notes: [null] },
	];
	for (const bad of broken) {
		const text = JSON.stringify(bad);
		writeFileSync(path, text);
		assert.throws(() => store.snapshot(project), /isn't in a form Lokkit knows/, text);
		assert.throws(() => store.addNotes(project, A, [{ type: "decision", text: "y" }]), StoreError);
		assert.equal(readFileSync(path, "utf8"), text);
	}
	writeFileSync(path, JSON.stringify(good));
	assert.equal(store.snapshot(project).plans.length, 1, "the untouched state still reads");
});

test("relink refuses an orphan whose plan id would name a path outside the store, and keeps it", (t) => {
	const { base, root, project, store } = setup(t);
	store.savePlan(project, A, plan());
	const from = join(root, projectKey(project));
	const statePath = join(from, "state.json");
	const state = JSON.parse(readFileSync(statePath, "utf8"));
	state.plans[0].id = "../../../escape";
	writeFileSync(statePath, JSON.stringify(state));
	const moved = join(base, "work", "moved");
	renameSync(project, moved);
	assert.throws(() => store.relink(projectKey(project), moved), /can't read that saved project/);
	assert.equal(existsSync(join(base, "escape.md")), false);
	assert.equal(existsSync(statePath), true, "the orphan's folder is kept");
	assert.equal(existsSync(join(root, projectKey(moved))), false, "nothing was written for the open project");
});

test("orphans and relink: a moved project's state merges into the open project's", (t) => {
	const { base, root, project, store } = setup(t);
	const moved = join(base, "work", "moved");
	const old = store.savePlan(project, A, plan("old")).plan;
	store.upsertThread(project, thread(A));
	store.addNotes(project, A, [{ type: "decision", text: "kept" }]);
	assert.deepEqual(store.orphans(), []);
	renameSync(project, moved);
	assert.deepEqual(store.orphans(), [{ key: projectKey(project), path: project, plans: 1, threads: 1 }]);
	// The moved folder already has state of its own.
	store.savePlan(moved, B, plan("new"));
	const merged = store.relink(projectKey(project), moved);
	assert.equal(merged.plans.length, 2);
	assert.equal(merged.threads.length, 1);
	assert.equal(merged.notes.length, 1);
	assert.equal(store.getPlan(moved, old.id).text, plan("old"));
	assert.equal(mode(join(root, projectKey(moved), "plans", `${old.id}.md`)), 0o600);
	assert.equal(existsSync(join(root, projectKey(project))), false);
	assert.deepEqual(store.orphans(), []);
	assert.throws(() => store.relink(projectKey(project), moved), StoreError);
	assert.throws(() => store.relink("../x", moved), /isn't a saved project/);
});

test("relink refuses state whose folder still exists, and works into a project with no state", (t) => {
	const { base, project, store } = setup(t);
	store.savePlan(project, A, plan());
	const other = join(base, "work", "other");
	mkdirSync(other);
	assert.throws(() => store.relink(projectKey(project), other), /still exists/);
	const moved = join(base, "work", "moved");
	renameSync(project, moved);
	assert.equal(store.relink(projectKey(project), moved).plans.length, 1);
});

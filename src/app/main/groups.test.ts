// Orders for several pieces (ADR-0049): which pieces start, from saved state in a real temp store.
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { nextPieces, pieceBlock, pieceKey } from "./groups.ts";
import { Store, type GroupInput, type ThreadRecord } from "./store.ts";

const H = "33333333-3333-4333-8333-333333333333";
const G = "55555555-5555-4555-8555-555555555555";
const plan = (title: string) => `# ${title}\n\n## Section 1 — Non-Functional Requirements\nx\n## Section 2 — Success Metrics\nx\n## Section 3 — Risks and Assumptions\nx\n## Section 4 — Tasks\n- [ ] one\n## Section 5 — Definition of Done\nx\n`;
const thread = (id: string, extra: Partial<ThreadRecord> = {}): ThreadRecord => ({ id, cli: "claude", mode: "home", createdAt: "2026-12-10T12:00:00.000Z", lastActiveAt: "2026-12-10T12:00:00.000Z", ...extra });

function fixture(t: TestContext) {
	const base = mkdtempSync(join(tmpdir(), "lokkit-groups-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const project = join(base, "app");
	mkdirSync(project);
	const store = new Store(join(base, "projects"), { now: () => new Date("2026-12-10T12:00:00Z") });
	for (const id of [H, G]) store.upsertThread(project, thread(id));
	const live = new Set([H]);
	const recorded = new Set<string>();
	const starting = new Set<string>();
	const pieces = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Piece ${i + 1}`, line: "x" }));
	const group = (n: number, extra: Partial<GroupInput> = {}) => store.takeGroup(project, { conversation: H, said: "all", build: true, merge: true, baseBranch: "main", pieces: pieces(n), ...extra }).id;
	/** The numbers of the pieces that start now. */
	const next = (id?: string) => nextPieces(store.snapshot(project), { live, recorded: (x) => recorded.has(x), starting }).filter((p) => id === undefined || p.group.id === id).map((p) => p.number);
	/** Piece `number` gets a planner that works, as Lokkit saves it. */
	const start = (id: string, number: number, planner = randomUUID() as string) => {
		store.startPiece(project, id, number, thread(planner, { mode: "plan", startedBy: H }));
		live.add(planner);
		recorded.add(planner);
		return planner;
	};
	let builds = 0;
	const build = (planner: string) => {
		const saved = store.savePlan(project, planner, plan(`Plan ${builds}`)).plan;
		const id = `b-${String(++builds).padStart(12, "0")}`;
		return store.createBuild(project, { id, plan: saved.id, cli: "claude", baseBranch: "main", baseSha: "a".repeat(40), worktree: `/w/${id}`, gitDir: `/g/${id}` }).build;
	};
	/** `n` Builds that are no piece. */
	const others = (n: number) => Array.from({ length: n }, () => {
		const planner = randomUUID();
		store.upsertThread(project, thread(planner, { mode: "plan", startedBy: G }));
		return build(planner);
	});
	return { project, store, live, recorded, starting, group, next, start, build, others };
}

test("eight pieces with 0, 1 and 3 other Builds open: three places less the Builds", (t) => {
	for (const [open, expected] of [[0, [1, 2, 3]], [1, [1, 2]], [3, []]] as const) {
		const { group, next, others } = fixture(t);
		others(open);
		group(8);
		assert.deepEqual(next(), expected, `${open} other Builds`);
	}
});

test("a started piece keeps its place until its Build is merged, its plan is its whole order, it is held or it is left out", (t) => {
	const { project, store, group, next, start, build, starting } = fixture(t);
	const id = group(8);
	const [one] = [start(id, 1), start(id, 2), start(id, 3)];
	assert.deepEqual(next(), []);
	const made = build(one!);
	assert.deepEqual(next(), [], "planned, then built: the same place");
	store.finishMerge(project, made.id, "e".repeat(40));
	assert.deepEqual(next(), [4], "merged");
	starting.add(pieceKey(id, 4));
	assert.deepEqual(next(), [], "one being started counts, and isn't chosen again");
	store.holdPiece(project, id, 2, { reason: "The tests failed" });
	assert.deepEqual(next(), [5], "held");
	store.answerPiece(project, id, 2, "Go on");
	assert.deepEqual(next(), [], "answered: it goes on, so it has its place again");
	store.leaveOutPiece(project, id, 3);
	assert.deepEqual(next(), [5], "left out");
	store.holdPiece(project, id, 5, { reason: "It couldn't start" });
	assert.deepEqual(next(), [6], "a held piece doesn't start");
	store.cancelGroup(project, id);
	assert.deepEqual(next(), []);

	const plans = group(4, { build: false, merge: false });
	const planner = start(plans, 1);
	assert.deepEqual(next(), [2, 3]);
	store.savePlan(project, planner, plan("Saved"));
	assert.deepEqual(next(), [2, 3, 4], "a saved plan finishes a piece ordered planned only");
});

test("a closed conversation starts none, the older order goes first, and named work takes a place", (t) => {
	const { project, store, live, group, next, others, build } = fixture(t);
	const [other] = others(1);
	store.discardBuild(project, other!.id);
	const first = group(2);
	const second = group(4);
	assert.deepEqual([next(first), next(second)], [[1, 2], [1]]);
	live.delete(H);
	assert.deepEqual(next(), []);
	live.add(H);
	store.cancelGroup(project, first);
	store.cancelGroup(project, second);
	const planner = randomUUID();
	store.upsertThread(project, thread(planner, { mode: "plan", startedBy: H }));
	const draft = store.savePlan(project, planner, plan("Drafted")).plan;
	const mixed = group(4, { pieces: [{ title: "Old", line: "x", plan: draft.id }, ...["a", "b", "c"].map((title) => ({ title, line: "x" }))] });
	assert.deepEqual(next(mixed), [2, 3], "a saved plan that waits for its Build has started");
	assert.ok(build(planner));
	assert.deepEqual(next(mixed), [2, 3]);
});

test("a start cut off before, between and after its steps: only a planner that got its message has started", (t) => {
	const { store, project, live, recorded, group, next } = fixture(t);
	const id = group(2);
	assert.deepEqual(next(), [1, 2], "nothing saved");
	const planner = randomUUID();
	store.startPiece(project, id, 1, thread(planner, { mode: "plan", startedBy: H }));
	assert.deepEqual(next(), [1, 2], "saved, with no conversation record: it starts once more");
	live.add(planner);
	assert.deepEqual(next(), [2], "while it runs it has started");
	live.delete(planner);
	recorded.add(planner);
	assert.deepEqual(next(), [2], "it got its message, so it is only paused");
});

test("a piece's block names it and the others, left-out ones too, as one line each", () => {
	const pieces = [{ title: "One", line: "The first" }, { title: "Two", line: "The second" }, { title: "Three", line: "The third", dropped: true as const }];
	assert.equal(pieceBlock({ pieces }, 2), "The user ordered these together. You plan piece 2 of 3: Two. The second\nThe other pieces, each with its own planner:\n1. One: The first\n3. Three: The third (left out since)");
});

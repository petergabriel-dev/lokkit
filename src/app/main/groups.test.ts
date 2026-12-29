// Orders for several pieces (ADR-0049): which pieces start, from saved state in a real temp store.
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { groupViews, nextPieces, pieceBlock, pieceKey } from "./groups.ts";
import type { OrderPhase, OrderView, PieceView, WholeView } from "./policy.ts";
import { Store, type Feature, type GroupInput, type ThreadRecord } from "./store.ts";

const H = "33333333-3333-4333-8333-333333333333";
const G = "55555555-5555-4555-8555-555555555555";
const planText = (title: string) => `# ${title}\n\n## Section 1 — Non-Functional Requirements\nx\n## Section 2 — Success Metrics\nx\n## Section 3 — Risks and Assumptions\nx\n## Section 4 — Tasks\n- [ ] one\n## Section 5 — Definition of Done\nx\n`;
const thread = (id: string, extra: Partial<ThreadRecord> = {}): ThreadRecord => ({ id, cli: "claude", mode: "home", createdAt: "2026-12-10T12:00:00.000Z", lastActiveAt: "2026-12-10T12:00:00.000Z", ...extra });

function fixture(t: TestContext) {
	const base = mkdtempSync(join(tmpdir(), "lokkit-groups-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const project = join(base, "app");
	mkdirSync(project);
	let clock = new Date("2026-12-10T12:00:00Z");
	const tick = (seconds: number) => void (clock = new Date(clock.getTime() + seconds * 1000));
	const store = new Store(join(base, "projects"), { now: () => clock });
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
	const build = (planner: string, baseBranch = "main") => {
		const saved = store.savePlan(project, planner, planText(`Plan ${builds}`)).plan;
		const id = `b-${String(++builds).padStart(12, "0")}`;
		return store.createBuild(project, { id, plan: saved.id, cli: "claude", baseBranch, baseSha: "a".repeat(40), worktree: `/w/${id}`, gitDir: `/g/${id}` }).build;
	};
	/** `n` Builds that are no piece. */
	const others = (n: number) => Array.from({ length: n }, () => {
		const planner = randomUUID();
		store.upsertThread(project, thread(planner, { mode: "plan", startedBy: G }));
		return build(planner);
	});
	/** One large feature (ADR-0050): what each piece waits for, in order. */
	const feature = (afters: number[][], extra: Partial<GroupInput> = {}) => {
		const id = `g-${String((store.snapshot(project).groups ?? []).length + 1).padStart(12, "0")}`;
		return group(afters.length, { id, feature: { title: "trip planner", branch: "trip-planner", baseSha: "a".repeat(40), worktree: `/w/${id}`, gitDir: `/g/${id}` }, pieces: afters.map((after, i) => ({ title: `Piece ${i + 1}`, line: "x", after })), ...extra });
	};
	/** The piece's Build is merged into the feature's branch. */
	const merge = (planner: string) => store.finishMerge(project, build(planner, "trip-planner").id, "e".repeat(40));
	return { project, store, live, recorded, starting, group, next, start, build, others, tick, feature, merge };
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
	store.savePlan(project, planner, planText("Saved"));
	assert.deepEqual(next(), [2, 3, 4], "a saved plan finishes a piece ordered planned only");
});

test("a large feature: a piece starts once each piece it needs is merged into the feature or left out, and takes no place until then", (t) => {
	const three = fixture(t);
	const id = three.feature([[], [1], [1], [1]]);
	assert.deepEqual(three.next(), [1], "one before three");
	const one = three.start(id, 1);
	assert.deepEqual(three.next(), []);
	const plan = three.store.savePlan(three.project, one, planText("One")).plan;
	assert.deepEqual(three.next(), [], "a saved plan isn't in, when its Build was ordered");
	assert.equal(three.store.snapshot(three.project).plans.at(-1)!.id, plan.id);
	three.merge(one);
	assert.deepEqual(three.next(), [2, 3, 4], "then the three side by side");

	const chain = fixture(t);
	const line = chain.feature([[], [1], [2]]);
	for (const n of [1, 2, 3]) {
		assert.deepEqual(chain.next(), [n], "a chain");
		chain.merge(chain.start(line, n));
	}
	assert.deepEqual(chain.next(), []);

	const two = fixture(t);
	const both = two.feature([[], [], [1, 2], []]);
	assert.deepEqual(two.next(), [1, 2, 4], "the third waits, and takes no place");
	const planners = [two.start(both, 1), two.start(both, 2)];
	two.merge(planners[1]!);
	assert.deepEqual(two.next(), [4]);
	two.merge(planners[0]!);
	assert.deepEqual(two.next(), [3, 4], "two before one");
	// Places are shared with every other Build of the project.
	two.others(2);
	assert.deepEqual(two.next(), [3]);
	two.others(1);
	assert.deepEqual(two.next(), []);
});

test("a large feature: a held piece keeps only the ones after it waiting; one left out, before or after it started, lets them start", (t) => {
	const { project, store, feature, next, start, merge } = fixture(t);
	const id = feature([[], [], [1], [2], [3]]);
	const [one, two] = [start(id, 1), start(id, 2)];
	store.holdPiece(project, id, 1, { reason: "The tests failed" });
	assert.deepEqual(next(), []);
	merge(two);
	assert.deepEqual(next(), [4], "not after the held one");
	merge(start(id, 4));
	store.answerPiece(project, id, 1, "Go on");
	assert.deepEqual(next(), [], "answered isn't merged");
	assert.ok(one);
	store.leaveOutPiece(project, id, 1);
	assert.deepEqual(next(), [3]);
	store.leaveOutPiece(project, id, 3);
	assert.deepEqual(next(), [5], "one that never started");
});

test("a large feature ordered as plans only: a piece starts once the plans it needs are saved", (t) => {
	const { project, store, feature, next, start } = fixture(t);
	const id = feature([[], [1], [1, 2]], { build: false, merge: false });
	assert.deepEqual(next(), [1]);
	const one = start(id, 1);
	assert.deepEqual(next(), []);
	store.savePlan(project, one, planText("One"));
	assert.deepEqual(next(), [2]);
	store.leaveOutPiece(project, id, 2);
	assert.deepEqual(next(), [3]);
});

test("a large feature ordered without a merge: a piece starts once the user merged the ones it needs, not as their Builds start", (t) => {
	const f = fixture(t);
	const { project, store, feature, next, start, build } = f;
	const id = feature([[], [1]], { merge: false });
	const made = build(start(id, 1), "trip-planner");
	const states = () => shown(f).pieces.map((p) => [p.state, p.after]);
	assert.deepEqual([next(), states()[1], store.snapshot(project).groups![0]!.state], [[], ["after", [1]], "open"]);
	store.finishMerge(project, made.id, "e".repeat(40));
	assert.deepEqual([next(), states()], [[2], [["done", undefined], ["place", undefined]]]);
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
	const draft = store.savePlan(project, planner, planText("Drafted")).plan;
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
	// Of a large feature, with what each waits for (ADR-0050).
	const feature = { title: "trip planner" } as Feature;
	const split = pieces.map((piece, i) => (i ? { ...piece, after: i === 1 ? [1] : [1, 2] } : piece));
	assert.equal(pieceBlock({ pieces: split, feature }, 1), "The user approved this split. You plan piece 1 of 3: One. The first\nThe other pieces, each with its own planner:\n2. Two (after 1): The second\n3. Three (after 1, 2): The third (left out since)");
	assert.equal(pieceBlock({ pieces: split, feature }, 2).split("\n")[0], "The user approved this split. You plan piece 2 of 3: Two. The second");
});

/** What a window gets of the newest group, with the phase each piece's order would have. */
function shown(f: ReturnType<typeof fixture>, phases: Partial<Record<number, OrderPhase>> = {}, { status = {}, folder, whole = "next" }: { status?: Record<string, string>; folder?: string; whole?: WholeView["state"] } = {}) {
	const state = f.store.snapshot(f.project);
	const group = state.groups!.at(-1)!;
	const orders = group.pieces.flatMap((p, i) => (p.order ? [{ id: p.order, phase: phases[i + 1] ?? "open", files: ["src/map.ts"] } as OrderView] : []));
	const running = new Map([...f.live].map((id) => [id, status[id] ?? "working"]));
	return groupViews(state, { status: running, recorded: (id) => f.recorded.has(id), starting: f.starting, orders, folder: () => folder, whole: () => whole }).at(-1)!;
}

test("the card, state by state before a Build: from what is saved, the sessions and the order's phase", (t) => {
	const f = fixture(t);
	const { project, store, group, start, starting, live, recorded } = f;
	const id = group(3);
	const first = (phase?: OrderPhase, status?: string) => {
		const view = shown(f, phase ? { 1: phase } : {}, status ? { status: { [planner]: status } } : {}).pieces[0]!;
		assert.deepEqual([view.number, view.title], [1, "Piece 1"]);
		return view.state;
	};
	let planner = "";
	assert.equal(first(), "place", "not started");
	starting.add(pieceKey(id, 1));
	assert.equal(first(), "planning", "being started");
	starting.clear();
	planner = start(id, 1);
	assert.deepEqual([first(), first("open", "starting")], ["planning", "planning"]);
	// It asks, or ended its turn without a plan: the words are its own chat's.
	for (const status of ["waiting", "idle", "error"]) assert.equal(first("open", status), "needs", status);
	assert.deepEqual(shown(f, {}, { status: { [planner]: "idle" } }).pieces[0], { number: 1, title: "Piece 1", state: "needs", planner });
	live.delete(planner);
	assert.equal(first(), "paused", "closed, or stopped by itself");
	recorded.delete(planner);
	assert.equal(first(), "place", "saved, but its first message never went out: it starts once more");
	const { id: plan } = store.savePlan(project, planner, planText("One")).plan;
	assert.deepEqual([first("checks"), first("next"), first("waits"), first("place")], ["plan-check", "plan-check", "plan-check", "place"]);
	assert.equal(shown(f).pieces[0]!.plan, plan);
	// Held: what the user is asked, and since when. Left out.
	store.holdPiece(project, id, 1, { reason: "Two plans contradict each other", question: "Which clock?", options: [{ label: "UTC", note: "x" }, { label: "Local" }] });
	assert.deepEqual(shown(f, { 1: "held" }).pieces[0], { number: 1, title: "Piece 1", state: "needs", planner, plan, reason: "Two plans contradict each other", question: "Which clock?", options: [{ label: "UTC", note: "x" }, { label: "Local" }], at: "2026-12-10T12:00:00.000Z" });
	store.answerPiece(project, id, 1, "UTC");
	assert.deepEqual([first("next"), shown(f).pieces[0]!.question], ["plan-check", undefined], "answered");
	store.leaveOutPiece(project, id, 1);
	assert.deepEqual([first(), shown(f).pieces.length], ["out", 3]);

	// The head and the order line.
	const { pieces: _, ...rest } = shown(f);
	assert.deepEqual(rest, { id, conversation: rest.conversation, conversationId: H, said: "all", build: true, merge: true, branch: "main" });
	live.delete(H);
	assert.deepEqual([shown(f).waits, shown(f, {}, { folder: "The project is on side, not main." }).folder], [true, "The project is on side, not main."]);
	store.cancelGroup(project, id);
	assert.deepEqual(groupViews(store.snapshot(project), { status: new Map(), recorded: () => false, starting, orders: [], folder: () => undefined, whole: () => "next" }), [], "only while it's open");
});

test("the card, state by state with a Build: the line's phases, what conflicts and what it is tested with, its Build's own question, and the end", (t) => {
	const f = fixture(t);
	const { project, store, group, start, live } = f;
	const id = group(3);
	const planner = start(id, 1);
	const made = f.build(planner);
	const own = (phase?: OrderPhase) => shown(f, phase ? { 1: phase } : {}).pieces[0]!;
	assert.deepEqual(own(), { number: 1, title: "Piece 1", state: "paused", planner, plan: made.plan, buildId: made.id, done: 0, total: 1 });
	live.add(made.thread);
	assert.equal(own().state, "building");
	store.setNeedsUser(project, made.id, "Which colour?");
	assert.deepEqual([own().state, own().reason], ["needs", undefined], "its Build's own words are on its row's item");
	store.clearNeedsUser(project, made.id);
	store.tick(project, made.id, store.tracker(project, made.id).tasks[0]!.id, "1".repeat(40));
	live.delete(made.thread);
	const states: Partial<Record<OrderPhase, PieceView["state"]>> = { open: "behind", waits: "behind", behind: "behind", line: "next", next: "next", update: "update", checks: "check", tests: "tests" };
	for (const [phase, state] of Object.entries(states)) assert.equal(own(phase as OrderPhase).state, state, phase);
	// Tested together with what was merged since it began: a piece by its title here, another Build by its plan's.
	const [two] = [f.build(start(id, 2))];
	const [other] = f.others(1);
	f.tick(1);
	for (const b of [two!, other!]) store.finishMerge(project, b.id, "e".repeat(40));
	const title = store.snapshot(project).plans.find((p) => p.id === other!.plan)!.title;
	assert.deepEqual([own("tests").with, own("checks").with], [["Piece 2", title], undefined]);
	assert.equal(shown(f).pieces[1]!.state, "done");
	// A conflict, by what it is with; the same phase while the conversation's correction is made.
	store.startUpdate(project, made.id, "f".repeat(40));
	store.setUpdateConflict(project, made.id, { files: ["src/map.ts"], with: [two!.id] });
	assert.deepEqual([own("conflict").state, own("conflict").with, own("conflict").files], ["conflict", ["Piece 2"], ["src/map.ts"]]);
	store.finishUpdate(project, made.id, "a".repeat(40), "Kept both");
	store.sendBack(project, store.snapshot(project).groups![0]!.pieces[0]!.order!, "Keep both");
	assert.deepEqual([own("conflict").state, own("conflict").files], ["fixing", undefined]);
	store.discardBuild(project, made.id);
	assert.equal(own().state, "out");
});

test("the card of a large feature: what waits for what, its branch, a discarded piece's question, and where the whole is once every piece is in", (t) => {
	const f = fixture(t);
	const { project, store, feature, start, merge } = f;
	const id = feature([[], [], [1, 2], [3]]);
	const states = (view = shown(f)) => view.pieces.map((p) => [p.state, p.after]);
	const { pieces: _, conversation: __, ...head } = shown(f);
	assert.deepEqual(head, { id, conversationId: H, said: "all", build: true, merge: true, branch: "trip-planner", feature: { title: "trip planner", base: "main" } });
	assert.deepEqual(states(), [["place", undefined], ["place", undefined], ["after", [1, 2]], ["after", [3]]]);
	const [one, two] = [start(id, 1), start(id, 2)];
	merge(one);
	assert.deepEqual(states(), [["done", undefined], ["planning", undefined], ["after", [2]], ["after", [3]]], "only what isn't in yet");
	// Tested with what was merged into the feature's branch since it began, not with what went into main.
	const made = f.build(two, "trip-planner");
	f.tick(1);
	store.finishMerge(project, f.others(1)[0]!.id, "e".repeat(40));
	assert.deepEqual(shown(f, { 2: "tests" }).pieces[1]!.with, []);
	store.discardBuild(project, made.id);
	const { state, reason, question, options } = shown(f).pieces[1]!;
	assert.deepEqual([state, reason, question, options!.map((o) => o.label)], ["needs", "You discarded its Build", "You discarded its Build. Finish the trip planner without it?", ["Finish without it", "Build it again"]]);
	store.answerPiece(project, id, 2, "Finish without it");
	assert.deepEqual(states(), [["done", undefined], ["out", undefined], ["place", undefined], ["after", [3]]]);
	merge(start(id, 3));
	assert.equal(shown(f).whole, undefined, "a piece is still to come");
	merge(start(id, 4));
	assert.deepEqual(shown(f, {}, { whole: "tests" }).whole, { state: "tests" });
	store.holdFeature(project, id, { reason: "The tests failed", question: "Which clock?", options: [{ label: "UTC" }, { label: "Local", note: "x" }] });
	assert.deepEqual(shown(f, {}, { whole: "tests" }).whole, { state: "needs", reason: "The tests failed", question: "Which clock?", options: [{ label: "UTC" }, { label: "Local", note: "x" }], at: store.snapshot(project).groups![0]!.hold!.at });
	store.answerFeature(project, id, "UTC");
	assert.deepEqual(shown(f).whole, { state: "next" });
	store.cancelGroup(project, id);

	// Ordered without a merge, or as plans only: there is no whole, and what waits, waits.
	const plans = feature([[], [1]], { build: false, merge: false });
	assert.deepEqual(states(), [["place", undefined], ["after", [1]]]);
	store.savePlan(project, start(plans, 1), planText("One"));
	assert.deepEqual([states(), shown(f).whole], [[["done", undefined], ["place", undefined]], undefined]);
});

test("the card in an order without a merge: a started Build shows its own state until the user merged it; a plan is the end of an order for plans", (t) => {
	const f = fixture(t);
	const { project, store, group, start, live } = f;
	group(2, { merge: false });
	const id = store.snapshot(project).groups![0]!.id;
	const made = f.build(start(id, 1));
	const own = () => shown(f).pieces[0]!;
	assert.equal(own().state, "paused");
	live.add(made.thread);
	assert.equal(own().state, "building");
	store.setPlanChange(project, made.id, "Wrong", "Wrong");
	assert.equal(own().state, "needs");
	store.clearPlanChange(project, made.id);
	store.tick(project, made.id, store.tracker(project, made.id).tasks[0]!.id, "1".repeat(40));
	assert.deepEqual([own().state, own().done, own().total], ["ready", 1, 1]);
	store.finishMerge(project, made.id, "e".repeat(40));
	assert.equal(own().state, "done");
	store.cancelGroup(project, id);

	const plans = group(2, { build: false, merge: false });
	const planner = start(plans, 1);
	assert.equal(own().state, "planning");
	const saved = store.savePlan(project, planner, planText("Only a plan")).plan;
	assert.deepEqual([own().state, own().plan], ["done", saved.id]);
});

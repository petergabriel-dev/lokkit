// Orders T7 (ADR-0042): taking, naming and ending orders against a real temp store, with Sessions faked:
// the message an order comes from, whether a planner runs, and Lokkit's notices.
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { AMBIGUOUS, CANCELED_NOTICE, mergedNotice, NOT_OWN, Orders, startedNotice, stoppedNotice, takenNotice, UNDECIDED } from "./orders.ts";
import type { OrderMessage } from "./sessions.ts";
import { ORDER_BUILD_NOTICE, ORDER_BUILD_READY, ORDER_BUILD_READY_TESTED, ORDER_PLAN_NOTICE, ORDER_PLAN_READY } from "./policy.ts";
import { projectKey, Store, type PlanRecord, type ThreadRecord } from "./store.ts";

const H = "33333333-3333-4333-8333-333333333333";
const G = "55555555-5555-4555-8555-555555555555";
const P1 = "44444444-4444-4444-8444-444444444441";
const P2 = "44444444-4444-4444-8444-444444444442";
const Q = "66666666-6666-4666-8666-666666666666";
const plan = (title: string) => `# ${title}\n\n## Section 1 — Non-Functional Requirements\nx\n## Section 2 — Success Metrics\nx\n## Section 3 — Risks and Assumptions\nx\n## Section 4 — Tasks\n- [ ] one\n- [ ] two\n## Section 5 — Definition of Done\nx\n`;
const thread = (id: string, extra: Partial<ThreadRecord> = {}): ThreadRecord =>
	({ id, cli: "claude", mode: "home", createdAt: "2026-12-10T12:00:00.000Z", lastActiveAt: "2026-12-10T12:00:00.000Z", ...extra });

/** Conversations H and G; H started planners P1 and P2, G started Q. `say` sets the message each conversation is in. */
function fixture(t: TestContext) {
	const base = mkdtempSync(join(tmpdir(), "lokkit-orders-"));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const project = join(base, "work", "app");
	mkdirSync(project, { recursive: true });
	let orders: Orders | undefined;
	// One clock for the store and Orders; `later` moves it on a second.
	let clock = new Date("2026-12-10T12:00:00Z");
	const later = () => void (clock = new Date(clock.getTime() + 1000));
	const store = new Store(join(base, "projects"), { onChange: (p) => orders?.changed(p), now: () => clock });
	store.upsertThread(project, thread(H));
	store.upsertThread(project, thread(G));
	for (const [id, by] of [[P1, H], [P2, H], [Q, G]] as const) store.upsertThread(project, thread(id, { mode: "plan", startedBy: by }));
	const messages = new Map<string, OrderMessage | string>();
	const marked: string[] = [];
	const notices: { id: string; text: string }[] = [];
	const live = new Set<string>();
	// A live session's status (idle unless set), and the wakes Lokkit sent: only to a live, idle conversation.
	const status = new Map<string, string>();
	const wakes: { id: string; message: string; notice: string }[] = [];
	const say = (id: string, message: Partial<OrderMessage> | string = {}) =>
		messages.set(id, typeof message === "string" ? message : { owner: 1, project, userTurns: 1, named: [], text: "build it", said: "build it", ...message });
	const sessions = {
		orderMessage: (id: string) => messages.get(id) ?? "Only a conversation takes an order.",
		markOrder: (id: string) => {
			marked.push(id);
			messages.set(id, "This message already gave an order. One message gives one order: wait for the user's next message.");
		},
		live: (id: string) => live.has(id),
		postNotice: (id: string, text: string) => void notices.push({ id, text }),
		liveSessions: () => [...live].map((thread) => ({ thread, status: status.get(thread) ?? "idle" })),
		orderWake: (id: string, message: string, notice: string) => {
			if (!live.has(id) || (status.get(id) ?? "idle") !== "idle") return false;
			wakes.push({ id, message, notice });
			status.set(id, "working");
			return true;
		},
	};
	const notified: unknown[][] = [];
	const make = () => new Orders({ store, sessions, now: () => clock, notify: (...args) => void notified.push(args) });
	orders = make();
	/** Lokkit restarts: a new Orders on the same store, with nothing in memory and no session live. */
	const restart = () => {
		live.clear();
		status.clear();
		return (orders = make());
	};
	const draft = (planner: string, title: string) => store.savePlan(project, planner, plan(title)).plan;
	const path = join(base, "projects", projectKey(project), "state.json");
	const read = () => { try { return readFileSync(path, "utf8"); } catch { return ""; } };
	/** A refusal: the exact error, and nothing written, marked or posted. */
	const refused = (answer: ReturnType<Orders["take"]>, error: string | RegExp, before: string) => {
		assert.equal(answer.ok, false);
		if (!answer.ok) typeof error === "string" ? assert.equal(answer.error, error) : assert.match(answer.error, error);
		assert.equal(read(), before, "a refusal writes nothing");
	};
	const open = () => (store.snapshot(project).orders ?? []).filter((o) => o.state === "open");
	/** A Build of `plan`, with every task ticked (finished) or none. */
	const build = (plan: PlanRecord, id: string, finished = true) => {
		const made = store.createBuild(project, { id, plan: plan.id, cli: "claude", baseBranch: "main", baseSha: "a".repeat(40), worktree: `/w/${id}`, gitDir: `/g/${id}` }).build;
		if (finished) finish(id);
		return made;
	};
	const finish = (id: string) => {
		for (const [i, task] of store.tracker(project, id).tasks.entries()) store.tick(project, id, task.id, String(i + 1).repeat(40));
	};
	return { project, store, orders, say, marked, notices, live, status, wakes, notified, draft, read, refused, open, later, restart, build, finish };
}

test("Orders T7: an immediate build order on the conversation's one draft is recorded, marks the message, and posts its notice", (t) => {
	const { project, store, orders, say, marked, notices, draft } = fixture(t);
	const saved = draft(P1, "Add search");
	say(H, { said: "Build the search plan" });
	const answer = orders.take(H, { what: "build", plan: saved.id });
	assert.ok(answer.ok);
	assert.deepEqual(answer.order, { id: answer.order.id, conversation: H, build: true, merge: false, plan: saved.id, said: "Build the search plan", state: "open", at: "2026-12-10T12:00:00.000Z" });
	assert.equal(answer.text, `Lokkit recorded the order to build “Add search”. Call approve_build with plan ${saved.id}.`);
	assert.deepEqual(marked, [H]);
	assert.deepEqual(notices, [{ id: H, text: "Order: build “Add search”. From your message: “Build the search plan”" }]);
	assert.deepEqual(store.snapshot(project).orders, [answer.order]);
	// The planner names the same draft.
	say(H);
	const byPlanner = orders.take(H, { what: "build", planner: P1 });
	assert.ok(byPlanner.ok);
	assert.equal(byPlanner.order.plan, saved.id);
});

test("Orders T7: each §3.2 refusal writes nothing, marks nothing and posts nothing", (t) => {
	const { orders, say, marked, notices, draft, read, refused } = fixture(t);
	const saved = draft(P1, "Add search");
	const before = read();
	// Checks 1–3 come from the session: not a conversation, not in its turn, no message, Lokkit's own turn.
	for (const why of ["Only a conversation takes an order.", "Lokkit takes an order only in the turn of the user's message.",
		"This conversation has no message from the user yet, so there's no order.", "Lokkit started this turn, so it gives no order. Wait for the user's next message."]) {
		say(H, why);
		refused(orders.take(H, { what: "build", plan: saved.id }), why, before);
	}
	// Check 2: one message gives one order.
	say(H);
	assert.ok(orders.take(H, { what: "build", plan: saved.id }).ok);
	const after = read();
	refused(orders.take(H, { what: "build", plan: saved.id }), /^This message already gave an order\./, after);
	say(H);
	refused(orders.take(H, { what: "build", plan: saved.id, planner: P1 }), "Name exactly one of plan and planner.", after);
	refused(orders.take(H, { what: "ship" as never, plan: saved.id }), /^what must be/, after);
	assert.deepEqual(marked, [H]);
	assert.equal(notices.length, 1);
});

test("Orders T7: another conversation's plan, planner or Build is refused", (t) => {
	const { project, store, orders, say, draft, read, refused } = fixture(t);
	const theirs = draft(Q, "Their plan");
	say(H);
	const before = read();
	refused(orders.take(H, { what: "build", plan: theirs.id }), NOT_OWN, before);
	refused(orders.take(H, { what: "build", planner: Q }), NOT_OWN, before);
	refused(orders.take(H, { what: "build", plan: "p-000000000000" }), NOT_OWN, before);
	refused(orders.take(H, { what: "build", planner: H }), NOT_OWN, before);
	store.createBuild(project, { id: "b-000000000001", plan: theirs.id, cli: "claude", baseBranch: "main", baseSha: "a".repeat(40), worktree: "/w/b-000000000001", gitDir: "/g/b-000000000001" });
	refused(orders.take(H, { what: "merge", plan: theirs.id }), NOT_OWN, read());
	// G itself may.
	say(G);
	assert.ok(orders.take(G, { what: "build", planner: Q }).ok === false, "G's plan is built now, so it has no draft");
});

test("Orders T7: two candidates are refused until the message names one by @, by its full title or by the planner it started", (t) => {
	const { orders, say, draft, read, refused } = fixture(t);
	const one = draft(P1, "Add search");
	const two = draft(P2, "Fix login");
	const before = read();
	say(H, { text: "build the plan" });
	refused(orders.take(H, { what: "build", plan: one.id }), AMBIGUOUS, before);
	// A running planner with no draft is a candidate too.
	say(H, { text: "build add SEARCH now" });
	assert.ok(orders.take(H, { what: "build", plan: one.id }).ok, "by title, ignoring case");
	say(H, { named: [{ kind: "plan", id: two.id }] as OrderMessage["named"] });
	assert.ok(orders.take(H, { what: "build", plan: two.id }).ok, "by @");
	say(H, { handedTo: P1 });
	assert.ok(orders.take(H, { what: "build", planner: P1 }).ok, "by the planner this message started");
	say(H, { handedTo: P2, text: "build it" });
	refused(orders.take(H, { what: "build", plan: one.id }), AMBIGUOUS, read());
});

test("Orders T7: an @ that points elsewhere is refused even with one candidate", (t) => {
	const { orders, say, draft, read, refused } = fixture(t);
	const one = draft(P1, "Add search");
	say(H, { named: [{ kind: "thread", id: Q }] as OrderMessage["named"] });
	refused(orders.take(H, { what: "build", plan: one.id }), AMBIGUOUS, read());
	say(H, { named: [{ kind: "thread", id: P1 }] as OrderMessage["named"] });
	assert.ok(orders.take(H, { what: "build", plan: one.id }).ok, "its planner, as an @, names it");
});

test("Orders T7: a running planner with no draft counts as a candidate", (t) => {
	const { orders, say, live, draft, read, refused } = fixture(t);
	const one = draft(P1, "Add search");
	live.add(P2);
	say(H);
	refused(orders.take(H, { what: "build", plan: one.id }), AMBIGUOUS, read());
	live.delete(P2);
	assert.ok(orders.take(H, { what: "build", plan: one.id }).ok);
});

test("Orders T15: the ahead forms are taken: a running planner's plan to build (and merge), a saved draft to build and merge, an unfinished Build to merge; a planner with nothing to build is refused", (t) => {
	const { project, store, orders, say, live, notices, draft, read, refused, open } = fixture(t);
	const one = draft(P1, "Add search");
	say(H, { named: [{ kind: "plan", id: one.id }] as OrderMessage["named"] });
	const both = orders.take(H, { what: "build_and_merge", plan: one.id });
	assert.ok(both.ok);
	assert.deepEqual([both.order.build, both.order.merge, both.order.plan, both.order.head], [true, true, one.id, undefined]);
	assert.equal(both.text, `Lokkit recorded the order to build “Add search” and merge it when it's done. Call approve_build with plan ${one.id}.`);
	assert.equal(notices.at(-1)!.text, "Order: build “Add search” and merge it when it's done. From your message: “build it”");
	say(H, { named: [{ kind: "thread", id: P2 }] as OrderMessage["named"] });
	const before = read();
	refused(orders.take(H, { what: "build", planner: P2 }), "That planner isn't running and has no saved plan, so there's nothing to build.", before);
	live.add(P2);
	refused(orders.take(H, { what: "merge", planner: P2 }), "A planner has no Build to merge. Name the plan of the Build.", before);
	const ahead = orders.take(H, { what: "build_and_merge", planner: P2 });
	assert.ok(ahead.ok);
	assert.deepEqual([ahead.order.planner, ahead.order.plan, ahead.order.build, ahead.order.merge], [P2, undefined, true, true]);
	assert.equal(ahead.text, "Lokkit recorded the order to build the plan when it's saved, then merge it when it's done. Tell the user what you'll do and when: Lokkit messages you when it's time.");
	assert.equal(notices.at(-1)!.text, "Order: build this plan when it's saved, then merge it. From your message: “build it”");
	// A running Build: merging it when it's done holds no head.
	store.createBuild(project, { id: "b-000000000001", plan: one.id, cli: "claude", baseBranch: "main", baseSha: "a".repeat(40), worktree: "/w/b-000000000001", gitDir: "/g/b-000000000001" });
	say(H, { said: "merge it when it's done" });
	const merge = orders.take(H, { what: "merge", plan: one.id });
	assert.ok(merge.ok);
	assert.deepEqual([merge.order.buildId, merge.order.head], ["b-000000000001", undefined]);
	assert.equal(merge.text, "Lokkit recorded the order to merge “Add search” when it's done. Tell the user what you'll do and when: Lokkit messages you when it's time.");
	assert.equal(notices.at(-1)!.text, "Order: merge “Add search” when it's done. From your message: “merge it when it's done”");
	// build_and_merge only before a Build: the plan isn't a draft any more.
	say(H);
	const running = read();
	refused(orders.take(H, { what: "build_and_merge", plan: one.id }), "“Add search” isn't a saved draft, so there's nothing to build.", running);
	assert.equal(open().length, 2, "the planner's order and the merge (which replaced the first)");
});

test("Orders T7: an immediate merge order on a finished Build keeps the commit it's at", (t) => {
	const { project, store, orders, say, notices, draft } = fixture(t);
	const one = draft(P1, "Add search");
	const build = store.createBuild(project, { id: "b-000000000001", plan: one.id, cli: "claude", baseBranch: "main", baseSha: "a".repeat(40), worktree: "/w/b-000000000001", gitDir: "/g/b-000000000001" }).build;
	for (const [i, task] of store.tracker(project, build.id).tasks.entries()) store.tick(project, build.id, task.id, String(i + 1).repeat(40));
	say(H, { said: "merge it" });
	const answer = orders.take(H, { what: "merge", plan: one.id });
	assert.ok(answer.ok);
	assert.deepEqual([answer.order.build, answer.order.merge, answer.order.buildId, answer.order.head], [false, true, build.id, "2".repeat(40)]);
	assert.equal(answer.text, `Lokkit recorded the order to merge “Add search” at ${"2".repeat(40)}. Call merge_build with plan ${one.id} and checked ${"2".repeat(40)}.`);
	assert.deepEqual(notices.at(-1), { id: H, text: "Order: merge “Add search”. From your message: “merge it”" });
	say(H);
	const none = orders.take(H, { what: "merge", plan: draft(P2, "Fix login").id });
	assert.equal(none.ok, false);
	assert.equal(!none.ok && none.error, "“Fix login” has no Build to merge.");
});

test("Orders T7: D9 refuses a 51st open order", (t) => {
	const { project, store, orders, say, draft, read, refused } = fixture(t);
	for (let i = 0; i < 50; i++) {
		const planner = randomUUID();
		store.upsertThread(project, thread(planner, { mode: "plan", startedBy: G }));
		store.takeOrder(project, { conversation: G, build: true, merge: false, plan: draft(planner, `Plan ${i}`).id, said: "build" });
	}
	const one = draft(P1, "Add search");
	say(H);
	refused(orders.take(H, { what: "build", plan: one.id }), "This project already has 50 open orders. Cancel or finish some first.", read());
});

test("Orders T7: a newer order for the same work replaces the open one, which says so", (t) => {
	const { project, store, orders, say, notices, draft } = fixture(t);
	const one = draft(P1, "Add search");
	say(H);
	const first = orders.take(H, { what: "build", plan: one.id });
	say(H, { said: "build it again" });
	const second = orders.take(H, { what: "build", planner: P1 });
	assert.ok(first.ok && second.ok);
	const old = store.snapshot(project).orders!.find((o) => o.id === first.order.id)!;
	assert.deepEqual([old.state, old.reason], ["stopped", "Replaced by a newer order"]);
	assert.deepEqual(notices.slice(1).map((n) => n.text), [
		"Order stopped: Replaced by a newer order. Nothing was built.",
		"Order: build “Add search”. From your message: “build it again”",
	]);
});

test("Orders T7: D7 stops an order its turn never acted on, unless it's in flight; other modes and earlier turns are left alone", (t) => {
	const { orders, say, notices, draft, open, project } = fixture(t);
	const one = draft(P1, "Add search");
	say(H);
	const taken = orders.take(H, { what: "build", plan: one.id });
	assert.ok(taken.ok);
	orders.idle(project, H, "plan");
	assert.equal(open().length, 1, "only a conversation's turn counts");
	assert.equal(orders.fly(taken.order.id), true);
	assert.equal(orders.fly(taken.order.id), false, "a second call at once");
	assert.equal(orders.flying(taken.order.id), true);
	orders.idle(project, H, "home");
	assert.equal(open().length, 1, "in flight, so not undecided");
	orders.landed(taken.order.id);
	orders.idle(project, H, "home");
	assert.equal(open().length, 1, "taken in an earlier turn");
	say(H);
	const next = orders.take(H, { what: "build", plan: one.id });
	assert.ok(next.ok);
	orders.idle(project, G, "home");
	assert.equal(open().length, 1, "another conversation's turn");
	orders.idle(project, H, "home");
	assert.deepEqual(open(), []);
	assert.equal(notices.at(-1)!.text, `Order stopped: ${UNDECIDED}. Nothing was built.`);
});

test("Orders T7: end cancels for the user or stops with a reason; the window's Cancel order cancels once", (t) => {
	const { project, store, orders, say, notices, draft } = fixture(t);
	const one = draft(P1, "Add search");
	const two = draft(P2, "Fix login");
	say(H, { named: [{ kind: "plan", id: one.id }] as OrderMessage["named"] });
	const a = orders.take(H, { what: "build", plan: one.id });
	assert.ok(a.ok);
	const theirs = orders.end(project, G, { plan: one.id, why: "user", reason: "x" });
	assert.equal(!theirs.ok && theirs.error, "This conversation has no open order for that plan or planner.");
	const canceled = orders.end(project, H, { planner: P1, why: "user", reason: "The user changed their mind" });
	assert.ok(canceled.ok);
	assert.deepEqual([canceled.order.state, canceled.order.reason], ["canceled", undefined]);
	assert.equal(notices.at(-1)!.text, CANCELED_NOTICE);
	say(H, { named: [{ kind: "plan", id: two.id }] as OrderMessage["named"] });
	const b = orders.take(H, { what: "build", plan: two.id });
	assert.ok(b.ok);
	const bad = orders.end(project, H, { plan: two.id, why: "problem", reason: "" });
	assert.equal(bad.ok, false, "a stop needs its reason");
	const stopped = orders.end(project, H, { plan: two.id, why: "problem", reason: "The tests fail" });
	assert.ok(stopped.ok);
	assert.deepEqual([stopped.order.state, stopped.order.reason], ["stopped", "The tests fail"]);
	assert.equal(notices.at(-1)!.text, "Order stopped: The tests fail. Nothing was built.");
	say(H, { named: [{ kind: "plan", id: two.id }] as OrderMessage["named"] });
	const c = orders.take(H, { what: "build", plan: two.id });
	assert.ok(c.ok);
	assert.deepEqual(orders.cancel(project, c.order.id), { ok: true });
	assert.equal(store.snapshot(project).orders!.find((o) => o.id === c.order.id)!.state, "canceled");
	assert.deepEqual(notices.at(-1), { id: H, text: CANCELED_NOTICE });
	const count = notices.length;
	assert.deepEqual(orders.cancel(project, c.order.id), { ok: false, error: "That order has already ended." });
	assert.deepEqual(orders.cancel(project, "r-000000000000"), { ok: false, error: "That order is no longer kept." });
	assert.equal(notices.length, count, "nothing posted for a refusal");
});

test("Orders T7: every notice's exact text", () => {
	const said = "ship it";
	const cases: [Parameters<typeof takenNotice>[0], string][] = [
		[{ build: true, merge: false, plan: "p", said }, "Order: build “T”. From your message: “ship it”"],
		[{ build: false, merge: true, plan: "p", head: "c", said }, "Order: merge “T”. From your message: “ship it”"],
		[{ build: false, merge: true, plan: "p", said }, "Order: merge “T” when it's done. From your message: “ship it”"],
		[{ build: true, merge: true, plan: "p", said }, "Order: build “T” and merge it when it's done. From your message: “ship it”"],
		[{ build: true, merge: false, said }, "Order: build this plan when it's saved. From your message: “ship it”"],
		[{ build: true, merge: true, said }, "Order: build this plan when it's saved, then merge it. From your message: “ship it”"],
	];
	for (const [order, text] of cases) assert.equal(takenNotice(order, "T"), text);
	assert.equal(startedNotice("T"), "Build of “T” started on your order.");
	assert.equal(mergedNotice("T", "0123456789abcdef", said), "Merged “T” as 0123456 on your order: “ship it”");
	assert.equal(stoppedNotice({ build: false, merge: true }, "The Build changed", "T"), "Order stopped: The Build changed. Nothing was merged.");
	assert.equal(stoppedNotice({ build: true, merge: false }, "Gone.", "T"), "Order stopped: Gone. Nothing was built.");
	assert.equal(stoppedNotice({ build: true, merge: true }, "Gone", "T"), "Order stopped: Gone. Nothing was merged.");
	assert.equal(stoppedNotice({ build: true, merge: true, buildId: "b" }, "Gone", "T"), "Order stopped: Gone. “T” was built, and nothing was merged.");
	assert.equal(CANCELED_NOTICE, "Order canceled.");
});

test("Orders T9: list gives the conversation's open orders, and those that ended since the user's last message", (t) => {
	const { project, orders, say, draft, later } = fixture(t);
	const one = draft(P1, "Add search");
	const two = draft(P2, "Fix login");
	say(H, { named: [{ kind: "plan", id: one.id }] as OrderMessage["named"] });
	const a = orders.take(H, { what: "build", plan: one.id });
	assert.ok(a.ok);
	orders.cancel(project, a.order.id);
	assert.deepEqual(orders.list(project, H), [], "ended before any message Lokkit heard");
	later();
	orders.messaged(H);
	say(H, { named: [{ kind: "plan", id: two.id }] as OrderMessage["named"] });
	const b = orders.take(H, { what: "build", plan: two.id });
	assert.ok(b.ok);
	assert.deepEqual(orders.list(project, H).map((o) => o.id), [b.order.id]);
	assert.deepEqual(orders.list(project, G), [], "another conversation's");
	orders.end(project, H, { plan: two.id, why: "problem", reason: "Gone" });
	assert.deepEqual(orders.list(project, H).map((o) => [o.id, o.state]), [[b.order.id, "stopped"]], "ended since the message");
});

test("Orders T11: views say checks while the conversation is on a merge, and notifications carry Lokkit's words only", (t) => {
	const { project, store, say, draft } = fixture(t);
	const notified: unknown[] = [];
	const orders = new Orders({
		store, now: () => new Date("2026-12-10T12:00:00Z"), notify: (...args) => void notified.push(args),
		sessions: { orderMessage: () => ({ owner: 1, project, userTurns: 1, named: [], text: "merge it", said: "merge it" }), markOrder: () => {}, live: () => false, postNotice: () => {}, liveSessions: () => [], orderWake: () => false },
	});
	const one = draft(P1, "Add search");
	const build = store.createBuild(project, { id: "b-000000000001", plan: one.id, cli: "claude", baseBranch: "main", baseSha: "a".repeat(40), worktree: "/w/b-000000000001", gitDir: "/g/b-000000000001" }).build;
	for (const [i, task] of store.tracker(project, build.id).tasks.entries()) store.tick(project, build.id, task.id, String(i + 1).repeat(40));
	store.renameThread(project, H, "Ship search");
	say(H);
	const taken = orders.take(H, { what: "merge", plan: one.id });
	assert.ok(taken.ok);
	const phase = () => orders.views(project, store.snapshot(project)).map((v) => v.phase);
	assert.deepEqual(phase(), ["checks"], "in the turn that took it");
	assert.deepEqual(orders.views(project, store.snapshot(project))[0], { id: taken.order.id, phase: "checks", build: false, merge: true, plan: one.id, buildId: build.id, conversation: "Ship search", conversationId: H, said: "merge it" });
	orders.fly(taken.order.id);
	orders.acted(taken.order.id);
	orders.idle(project, H, "home");
	assert.deepEqual(phase(), ["checks"], "its merge still in flight after the turn");
	// The ordered merge lands: the notification says so, with the plan's title and Lokkit's words.
	store.finishMerge(project, build.id, "f".repeat(40));
	orders.changed(project);
	orders.landed(taken.order.id);
	assert.deepEqual(notified, [[project, "Add search", "orderMerged"]]);
	assert.deepEqual(phase(), [], "a done order isn't sent");
	// A stop: the notification never carries the reason.
	const two = draft(P2, "Fix login");
	say(H);
	const next = orders.take(H, { what: "build", plan: two.id });
	assert.ok(next.ok);
	orders.stop(project, next.order.id, "The tests fail in a secret way");
	assert.deepEqual(notified.at(-1), [project, "Fix login", "orderStopped"]);
	assert.deepEqual(orders.views(project, store.snapshot(project)).map((v) => [v.phase, v.reason, v.built]), [["stopped", "The tests fail in a secret way", undefined]]);
});

// ── Orders T15: orders given ahead: what's due, the wake and the phases ──

const PLAN_WAKE = { message: ORDER_PLAN_READY, notice: ORDER_PLAN_NOTICE };
const BUILD_WAKE = { message: ORDER_BUILD_READY, notice: ORDER_BUILD_NOTICE };

test("Orders T15: each due rule: a planner's draft once its turn ends, a named draft at once, a finished Build; nothing in flight, and a paused Build keeps its order", (t) => {
	const f = fixture(t);
	const { project, store, say, live, status, notified, draft, build, finish } = f;
	const phases = () => f.orders.views(project, store.snapshot(project)).map((v) => v.phase);
	// A running planner with no draft: open until it saves and its turn ends.
	live.add(P2);
	status.set(P2, "working");
	say(H, { named: [{ kind: "thread", id: P2 }] as OrderMessage["named"] });
	const ahead = f.orders.take(H, { what: "build", planner: P2 });
	assert.ok(ahead.ok);
	f.orders.idle(project, H, "home");
	assert.deepEqual([phases(), f.open().length], [["open"], 1], "given ahead: its turn's end doesn't stop it");
	const v1 = draft(P2, "Fix login");
	assert.deepEqual(phases(), ["open"], "saved, but the planner's turn hasn't ended");
	status.set(P2, "waiting");
	f.orders.look(project);
	assert.deepEqual(phases(), ["open"], "a question waits");
	status.set(P2, "idle");
	f.orders.look(project);
	assert.deepEqual(phases(), ["waits"], "its turn ended, and the conversation isn't live (D10)");
	assert.deepEqual(notified, [[project, "Fix login", "orderWaits"]]);
	f.orders.look(project);
	assert.equal(notified.length, 1, "said once while it waits");
	live.delete(P2);
	assert.deepEqual(phases(), ["waits"], "a planner that isn't live has ended its turn too");
	// A named draft is due at once.
	say(H, { named: [{ kind: "plan", id: v1.id }] as OrderMessage["named"] });
	const named = f.orders.take(H, { what: "build_and_merge", plan: v1.id });
	assert.ok(named.ok);
	assert.deepEqual(phases(), ["stopped", "checks"], "it replaced the planner's order, and taken in this turn and due, the conversation is on it");
	// A Build: due once it's finished.
	const one = draft(P1, "Add search");
	const running = build(one, "b-000000000001", false);
	say(H, { named: [{ kind: "plan", id: one.id }] as OrderMessage["named"] });
	const merge = f.orders.take(H, { what: "merge", plan: one.id });
	assert.ok(merge.ok);
	const mergePhase = () => f.orders.views(project, store.snapshot(project)).find((v) => v.id === merge.order.id)!.phase;
	f.orders.idle(project, H, "home");
	assert.equal(mergePhase(), "open", "a running Build: open");
	// Paused (no session) and unfinished: the order stays open.
	assert.equal(store.snapshot(project).orders!.find((o) => o.id === merge.order.id)!.state, "open");
	finish(running.id);
	assert.equal(mergePhase(), "waits", "finished: due");
	assert.deepEqual(notified.at(-1), [project, "Add search", "orderWaits"]);
	// Nothing in flight is due.
	f.orders.fly(merge.order.id);
	assert.equal(mergePhase(), "checks");
	live.add(H);
	f.orders.look(project);
	assert.equal(f.wakes.filter((w) => w.message === ORDER_BUILD_READY).length, 0, "in flight: no wake");
});

test("Orders T15: one wake per plan id and per head; next while busy, then a wake at turn end; checks until that turn ends", (t) => {
	const f = fixture(t);
	const { project, store, say, live, status, wakes, draft, build } = f;
	const phase = (id: string) => f.orders.views(project, store.snapshot(project)).find((v) => v.id === id)?.phase;
	live.add(H);
	live.add(P2);
	status.set(H, "working");
	status.set(P2, "working");
	say(H, { named: [{ kind: "thread", id: P2 }] as OrderMessage["named"] });
	const order = f.orders.take(H, { what: "build_and_merge", planner: P2 });
	assert.ok(order.ok);
	status.set(H, "idle");
	f.orders.idle(project, H, "home");
	assert.deepEqual(wakes, [], "nothing due yet");
	draft(P2, "Fix login");
	status.set(P2, "idle");
	f.orders.idle(project, P2, "plan");
	assert.deepEqual(wakes, [{ id: H, ...PLAN_WAKE }], "the planner's turn ended: woken");
	assert.equal(phase(order.order.id), "checks", "woken, and that turn hasn't ended");
	// The conversation takes it on (approve_build answered), so its turn's end doesn't stop it.
	f.orders.acted(order.order.id);
	status.set(H, "idle");
	f.orders.idle(project, H, "home");
	f.orders.idle(project, P2, "plan");
	f.orders.look(project);
	assert.equal(wakes.length, 1, "once per plan id");
	// A new version of the plan is a new plan id: woken again.
	draft(P2, "Fix login, again");
	f.orders.idle(project, P2, "plan");
	assert.deepEqual(wakes.at(-1), { id: H, ...PLAN_WAKE });
	assert.equal(wakes.length, 2);
	f.orders.acted(order.order.id);
	status.set(H, "idle");
	f.orders.idle(project, H, "home");
	// The Build is made from it; finished while the conversation is busy: next, then a wake at its turn's end.
	const v2 = store.snapshot(project).plans.findLast((p) => p.thread === P2)!;
	status.set(H, "working");
	build(v2, "b-000000000002");
	assert.equal(phase(order.order.id), "next", "finished, and the conversation is busy (D11)");
	assert.equal(wakes.length, 2);
	status.set(H, "idle");
	f.orders.idle(project, H, "home");
	assert.deepEqual(wakes.at(-1), { id: H, ...BUILD_WAKE });
	assert.equal(phase(order.order.id), "checks");
	f.orders.acted(order.order.id);
	status.set(H, "idle");
	f.orders.idle(project, H, "home");
	assert.equal(wakes.length, 3, "once per head");
	// A later commit is a new head: woken again.
	store.addFollowUp(project, "b-000000000002", "9".repeat(40));
	assert.deepEqual([wakes.length, wakes.at(-1)], [4, { id: H, ...BUILD_WAKE }]);
});

test("Orders T15: waits turns into checks when the conversation is opened; a restart keeps the order, starts nothing, and wakes once on open", (t) => {
	const f = fixture(t);
	const { project, store, say, live, status, wakes, draft, build } = f;
	const one = draft(P1, "Add search");
	build(one, "b-000000000001", false);
	say(H);
	const order = f.orders.take(H, { what: "merge", plan: one.id });
	assert.ok(order.ok);
	const orders = f.restart();
	f.finish("b-000000000001");
	const phase = () => orders.views(project, store.snapshot(project)).find((v) => v.id === order.order.id)?.phase;
	assert.equal(store.snapshot(project).orders!.find((o) => o.id === order.order.id)!.state, "open", "kept across the restart");
	assert.deepEqual([phase(), wakes], ["waits", []], "nothing starts by itself (D6)");
	// Open conversation resumes it: its agent is ready and idle (Sessions' idle on a resume).
	live.add(H);
	assert.equal(phase(), "next");
	orders.idle(project, H, "home");
	assert.deepEqual(wakes, [{ id: H, ...BUILD_WAKE }]);
	assert.equal(phase(), "checks");
	orders.acted(order.order.id);
	status.set(H, "idle");
	orders.idle(project, H, "home");
	assert.equal(wakes.length, 1, "once");
	// Closed and opened again: its wakes went with its session, so it's woken once more.
	live.delete(H);
	orders.exited(H);
	assert.equal(phase(), "waits");
	live.add(H);
	status.set(H, "idle");
	orders.idle(project, H, "home");
	assert.equal(wakes.length, 2);
});

test("Orders T15: D7 stops a woken order whose turn ends undecided; an order in flight is never stopped", (t) => {
	const f = fixture(t);
	const { project, store, say, live, status, wakes, notices, draft, build } = f;
	const one = draft(P1, "Add search");
	build(one, "b-000000000001", false);
	live.add(H);
	status.set(H, "working");
	say(H);
	const order = f.orders.take(H, { what: "merge", plan: one.id });
	assert.ok(order.ok);
	status.set(H, "idle");
	f.orders.idle(project, H, "home");
	f.finish("b-000000000001");
	assert.deepEqual(wakes, [{ id: H, ...BUILD_WAKE }]);
	// In flight when the woken turn ends: left open.
	f.orders.fly(order.order.id);
	status.set(H, "idle");
	f.orders.idle(project, H, "home");
	assert.equal(f.open().length, 1, "in flight");
	f.orders.landed(order.order.id);
	// Woken again (a new head), and the turn ends without deciding: stopped.
	store.addFollowUp(project, "b-000000000001", "9".repeat(40));
	assert.equal(wakes.length, 2);
	status.set(H, "idle");
	f.orders.idle(project, H, "home");
	assert.deepEqual(f.open(), []);
	assert.equal(notices.at(-1)!.text, `Order stopped: ${UNDECIDED}. Nothing was merged.`);
});

test("Orders T15: README §3.4 through orders.ts: built (no merge) done; merged done; canceled; plan change, needs you, Request changes, Discard, a refusal, a cleared or replaced plan, stop_order and D7 stopped; paused stays open", (t) => {
	const f = fixture(t);
	const { project, store, say, draft, build } = f;
	const state = (id: string) => store.snapshot(project).orders!.find((o) => o.id === id)!;
	const take = (what: "build" | "merge" | "build_and_merge", plan: PlanRecord) => {
		say(H, { named: [{ kind: "plan", id: plan.id }] as OrderMessage["named"] });
		const answer = f.orders.take(H, { what, plan: plan.id });
		assert.ok(answer.ok, JSON.stringify(answer));
		f.orders.acted(answer.order.id);
		return answer.order.id;
	};
	const rows: [string, () => string, string, string?][] = [];
	let n = 0;
	const fresh = (title: string) => draft(n++ % 2 ? P1 : P2, `${title} ${n}`);
	const id = () => `b-${String(++n).padStart(12, "0")}`;
	rows.push(["built, no merge ordered", () => { const p = fresh("a"); const o = take("build", p); build(p, id(), false); return o; }, "done"]);
	rows.push(["merged by the user", () => { const p = fresh("b"); const b = build(p, id()); const o = take("merge", p); store.finishMerge(project, b.id, "f".repeat(40)); return o; }, "done"]);
	rows.push(["canceled by the user", () => { const p = fresh("c"); const o = take("build", p); f.orders.cancel(project, o); return o; }, "canceled"]);
	rows.push(["stop_order, the user took it back", () => { const p = fresh("c2"); const o = take("build", p); f.orders.end(project, H, { plan: p.id, why: "user", reason: "x" }); return o; }, "canceled"]);
	rows.push(["a plan change", () => { const p = fresh("d"); const b = build(p, id(), false); const o = take("merge", p); store.setPlanChange(project, b.id, "Split it", "x"); return o; }, "stopped", "The Build proposes a plan change"]);
	rows.push(["the Build needs the user", () => { const p = fresh("e"); const b = build(p, id(), false); const o = take("merge", p); store.setNeedsUser(project, b.id, "Which?"); return o; }, "stopped", "The Build needs you"]);
	rows.push(["Request changes", () => { const p = fresh("f"); const b = build(p, id()); const o = take("merge", p); store.setPendingChange(project, b.id, "Rename it"); return o; }, "stopped", "You asked for changes"]);
	rows.push(["Discard", () => { const p = fresh("g"); const b = build(p, id(), false); const o = take("merge", p); store.discardBuild(project, b.id); return o; }, "stopped", "You discarded the Build"]);
	rows.push(["a refusal the user must settle", () => { const p = fresh("h"); const o = take("build", p); f.orders.stop(project, o, "Three Builds are already running"); return o; }, "stopped", "Three Builds are already running"]);
	rows.push(["the plan is cleared", () => { const p = fresh("i"); const o = take("build", p); store.clearPlan(project, p.id, "user"); return o; }, "stopped", "The plan was cleared"]);
	rows.push(["stop_order for a problem", () => { const p = fresh("j"); const o = take("build", p); f.orders.end(project, H, { plan: p.id, why: "problem", reason: "It isn't what the user asked for" }); return o; }, "stopped", "It isn't what the user asked for"]);
	rows.push(["paused, unfinished", () => { const p = fresh("k"); build(p, id(), false); return take("merge", p); }, "open"]);
	for (const [what, run, to, reason] of rows) {
		const order = state(run());
		assert.deepEqual([order.state, order.reason], [to, reason], what);
	}
	// The plan it names is replaced: a newer version from the same planner.
	const old = draft(P1, "Replace me");
	const replaced = take("build", old);
	draft(P1, "Replaced");
	assert.deepEqual([state(replaced).state, state(replaced).reason], ["stopped", "The plan was replaced"]);
	// D7: taken in this turn, due, and never acted on.
	const p = draft(P2, "Undecided");
	say(H, { named: [{ kind: "plan", id: p.id }] as OrderMessage["named"] });
	const undecided = f.orders.take(H, { what: "build", plan: p.id });
	assert.ok(undecided.ok);
	f.orders.idle(project, H, "home");
	assert.deepEqual([state(undecided.order.id).state, state(undecided.order.id).reason], ["stopped", UNDECIDED]);
});

test("with a test command an order given ahead gets the wake that leaves the tests to Lokkit; its phase is tests while they run, and any end or a moved commit ends them", (t) => {
	const f = fixture(t);
	const { project, store, live, status, wakes, draft, build } = f;
	const phase = (id: string) => f.orders.views(project, store.snapshot(project)).find((v) => v.id === id)?.phase;
	live.add(H);
	store.setTestCommand(project, "npm test");
	const one = draft(P1, "Add search");
	const made = build(one, "b-000000000001");
	const ahead = () => store.takeOrder(project, { conversation: H, build: false, merge: true, said: "merge when done", plan: one.id, buildId: made.id });
	const first = ahead();
	assert.deepEqual(wakes, [{ id: H, message: ORDER_BUILD_READY_TESTED, notice: ORDER_BUILD_NOTICE }]);
	assert.match(ORDER_BUILD_READY_TESTED, /don't run the tests/);
	assert.doesNotMatch(ORDER_BUILD_READY_TESTED, /and run the project's tests/);
	const head = "2".repeat(40);
	const begin = (id: string) => {
		f.orders.fly(id);
		return f.orders.testing(project, id, made.id, head);
	};
	let signal = begin(first.id);
	assert.equal(phase(first.id), "tests");
	store.addNotes(project, H, [{ type: "decision", text: "another change" }] as never);
	assert.equal(signal.aborted, false, "an unrelated change ends nothing");
	f.orders.tested(project, first.id);
	assert.equal(phase(first.id), "checks", "they passed: on to the merge");
	signal = begin(first.id);
	f.orders.cancel(project, first.id);
	assert.equal(signal.aborted, true, "Cancel order");
	f.orders.landed(first.id);
	const second = ahead();
	signal = begin(second.id);
	const third = ahead();
	assert.equal(signal.aborted, true, "a newer order for the same work");
	signal = begin(third.id);
	store.addFollowUp(project, made.id, "c".repeat(40), "later");
	assert.equal(signal.aborted, true, "the Build moved on");
	f.orders.landed(third.id);
	// The order that holds the Build's commit ("merge it" when it's finished), and a project without a command: the first wake.
	status.set(H, "idle");
	f.restart();
	live.add(H);
	wakes.length = 0;
	store.takeOrder(project, { conversation: H, build: false, merge: true, said: "merge it", plan: one.id, buildId: made.id, head: "c".repeat(40) });
	assert.deepEqual(wakes.map((w) => w.message), [ORDER_BUILD_READY]);
});

// Orders T7 (ADR-0041): taking, naming and ending orders against a real temp store, with Sessions faked:
// the message an order comes from, whether a planner runs, and Lokkit's notices.
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { AHEAD, AMBIGUOUS, CANCELED_NOTICE, mergedNotice, NOT_OWN, Orders, startedNotice, stoppedNotice, takenNotice, UNDECIDED } from "./orders.ts";
import type { OrderMessage } from "./sessions.ts";
import { projectKey, Store, type ThreadRecord } from "./store.ts";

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
	};
	orders = new Orders({ store, sessions, now: () => clock });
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
	return { project, store, orders, say, marked, notices, live, draft, read, refused, open, later };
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

test("Orders T7: every order given ahead is refused until Task 15, and a planner with nothing to build is refused", (t) => {
	const { project, store, orders, say, live, draft, read, refused } = fixture(t);
	const one = draft(P1, "Add search");
	say(H, { named: [{ kind: "plan", id: one.id }] as OrderMessage["named"] });
	const before = read();
	refused(orders.take(H, { what: "build_and_merge", plan: one.id }), AHEAD, before);
	say(H, { named: [{ kind: "thread", id: P2 }] as OrderMessage["named"] });
	refused(orders.take(H, { what: "build", planner: P2 }), "That planner isn't running and has no saved plan, so there's nothing to build.", before);
	live.add(P2);
	refused(orders.take(H, { what: "build", planner: P2 }), AHEAD, before);
	refused(orders.take(H, { what: "build_and_merge", planner: P2 }), AHEAD, before);
	refused(orders.take(H, { what: "merge", planner: P2 }), "A planner has no Build to merge. Name the plan of the Build.", before);
	live.delete(P2);
	// A running Build: merging it when it's done is an order given ahead.
	store.createBuild(project, { id: "b-000000000001", plan: one.id, cli: "claude", baseBranch: "main", baseSha: "a".repeat(40), worktree: "/w/b-000000000001", gitDir: "/g/b-000000000001" });
	say(H);
	const running = read();
	refused(orders.take(H, { what: "merge", plan: one.id }), AHEAD, running);
	refused(orders.take(H, { what: "build", plan: one.id }), "“Add search” isn't a saved draft, so there's nothing to build.", running);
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
		sessions: { orderMessage: () => ({ owner: 1, project, userTurns: 1, named: [], text: "merge it", said: "merge it" }), markOrder: () => {}, live: () => false, postNotice: () => {} },
	});
	const one = draft(P1, "Add search");
	const build = store.createBuild(project, { id: "b-000000000001", plan: one.id, cli: "claude", baseBranch: "main", baseSha: "a".repeat(40), worktree: "/w/b-000000000001", gitDir: "/g/b-000000000001" }).build;
	for (const [i, task] of store.tracker(project, build.id).tasks.entries()) store.tick(project, build.id, task.id, String(i + 1).repeat(40));
	store.renameThread(project, H, "Ship search");
	say(H);
	const taken = orders.take(H, { what: "merge", plan: one.id });
	assert.ok(taken.ok);
	const phase = () => orders.views(store.snapshot(project)).map((v) => v.phase);
	assert.deepEqual(phase(), ["checks"], "in the turn that took it");
	assert.deepEqual(orders.views(store.snapshot(project))[0], { id: taken.order.id, phase: "checks", build: false, merge: true, plan: one.id, buildId: build.id, conversation: "Ship search", conversationId: H, said: "merge it" });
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
	assert.deepEqual(orders.views(store.snapshot(project)).map((v) => [v.phase, v.reason, v.built]), [["stopped", "The tests fail in a secret way", undefined]]);
});

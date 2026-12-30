import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { BuildView, ChatEvent, ChatRow, GroupView, PieceView, ProjectStateView, PullFixView } from "../main/policy.ts";
import type { NoteRecord, PlanRecord } from "../main/store.ts";
import { applyChatEvent, chatFrom, EMPTY_CHAT, withHistory, type ChatState } from "./chat.ts";
import { buildWords, when } from "./labels.ts";
import type { SessionView } from "./SessionPanel.tsx";
import { canOpen, canReply, gatherWork, groupPlans, mergesInto, interleave, isAnswered, pruneAnswered, needsCount, needsYou, notesByPlan, NO_WORK, othersNeedingYou, pendingQuestions, plainWords, placeWork, planConversation, plansNeedingYou, replyPreview, TAB_COUNT_CAP, tabReport, withCards, workAnnouncement, workByConversation, workItems, workRank, type PieceItem, type PlacedWork, type WorkItem, type WorkPlacement } from "./work.ts";

const chat = (...rows: ChatRow[]): ChatState => ({ rows, hidden: 0 });
const user = (id: string): ChatRow => ({ kind: "user", id, text: id });
const agent = (id: string, text: string): ChatRow => ({ kind: "agent", id, text });
const question = (id: string, answers?: Record<string, string>): ChatRow => ({ kind: "question", id, questions: [{ question: "Which?", header: "Pick", options: [{ label: "A", description: "" }], multiSelect: false }], ...(answers ? { answers } : {}) }) as ChatRow;

// M10a: every fixture is conversation C's own worker unless a test says otherwise.
const planner = (key: string, status: SessionView["status"], id: string | null = key): SessionView => ({ key, id, cli: "codex", mode: "plan", status, startedBy: "C" });
const plan = (id: string, extra: Partial<PlanRecord> = {}): PlanRecord => ({ id, thread: "t", title: `Plan ${id}`, status: "active", sha256: "x", bytes: 1, taskCount: 3, createdAt: "2026-12-16T00:00:00.000Z", ...extra });
const build = (id: string, extra: Partial<BuildView> = {}): BuildView => ({
	id, plan: `p-${id}`, thread: `th-${id}`, cli: "claude", status: "active", baseBranch: "main", branch: `b-${id}`, done: 0, total: 3, ticks: [], ready: false, live: true, conversation: "C", ...extra,
});
const project = (builds: BuildView[] = [], plans: PlanRecord[] = [], threads: ProjectStateView["threads"] = []) =>
	({ builds, plans: [...builds.map((b) => plan(b.plan)), ...plans].map((p) => ({ conversation: "C", ...p })), threads });

const only = (items: readonly WorkItem[], key: string) => {
	const item = items.find((i) => i.key === key);
	assert.ok(item, `no ${key} in ${items.map((i) => i.key).join(", ")}`);
	return item;
};

test("M9b T5, L39: pending questions are the question rows with no end, only while waiting; a message typed meanwhile ends none", () => {
	const rows = chat(user("u1"), agent("a1", "Let me ask."), question("q1"), question("q2", { Pick: "A" }), { ...question("q3"), withdrawn: true } as ChatRow, { ...question("q4"), ended: "chat" } as ChatRow);
	assert.deepEqual(pendingQuestions(rows, "waiting").map((q) => q.id), ["q1"], "q2 is answered, q3 stopped, q4 answered in chat");
	for (const status of ["working", "idle", "exited", "starting"] as const) assert.deepEqual(pendingQuestions(rows, status), [], `${status}: withdrawn or settled`);
	assert.deepEqual(pendingQuestions(undefined, "waiting"), []);
	// The user's message waits behind the question: only the question's own end takes it off.
	const typed = chat(user("u1"), question("q1"), user("u2"));
	assert.deepEqual(pendingQuestions(typed, "waiting").map((q) => q.id), ["q1"]);
	for (const end of [{ how: "answered", answers: { "Which?": "A" } }, { how: "chat" }, { how: "stopped" }, { how: "withdrawn" }] as const) assert.deepEqual(pendingQuestions(applyChatEvent(typed, { type: "settled", id: "q1", ...end }), "waiting"), [], end.how);
	// A log from before L19 has no end for its question: a resumed planner that asks again offers only the new one.
	assert.deepEqual(pendingQuestions(withHistory(typed, chat(question("q9"))), "waiting").map((q) => q.id), ["q9"]);
});

test("L39: a planner whose question is open still needs the user after a message typed in its Chat tab, and its row doesn't move; answered, it leaves", () => {
	const items = (...rows: ChatRow[]) => workItems([planner("a", "waiting")], { a: chat(user("u1"), ...rows) }, project(), "C");
	const asking = items(question("q1"));
	const typed = items(question("q1"), user("u2"));
	const item = only(typed, "planner:a") as Extract<WorkItem, { kind: "planner" }>;
	assert.deepEqual([item.state, item.questions.map((q) => q.id), item.attention], ["asking", ["q1"], "ask:q1"]);
	assert.equal(needsCount(typed, new Map()), 1);
	const placed = placeWork(NO_WORK, "C", asking, 1);
	assert.equal(placeWork(placed, "C", typed, 5).placed[0]!.at, 1);
	assert.equal(needsCount(items(question("q1", { "Which?": "A" }), user("u2")), new Map()), 0);
});

test("M9b T5: a reply's preview is the last agent row after the last user row: 3 lines, at most 240 characters, with … when cut", () => {
	assert.deepEqual(replyPreview(chat(user("u"), agent("a1", "first"), agent("a2", "one\ntwo"))), { id: "a2", text: "one\ntwo" });
	assert.deepEqual(replyPreview(chat(user("u"), agent("a", "1\n2\n3\n4\n5"))), { id: "a", text: "1\n2\n3…" });
	const long = replyPreview(chat(user("u"), agent("a", "x".repeat(500))))!;
	assert.equal(Array.from(long.text).length, 240);
	assert.ok(long.text.endsWith("…"));
	assert.deepEqual(replyPreview(chat(user("u"), agent("a", "y".repeat(240)))), { id: "a", text: "y".repeat(240) }, "240 stays whole");
	assert.equal(replyPreview(chat(agent("a", "before"), user("u"))), undefined, "no reply to the last message yet");
	assert.equal(replyPreview(chat(user("u"), agent("a", "  \n "))), undefined);
	assert.equal(replyPreview(undefined), undefined);
});

test("M9b T5: a Build's item has buildState's state, its tasks, its plan's title, a waiting revision, and attention only when it wants the user", () => {
	const items = workItems([], {}, project(
		[
			build("run", { done: 1 }),
			build("off", { live: false }),
			build("need", { needsUser: { reason: "r", at: "t1" } }),
			build("ready", { ready: true, done: 3 }),
			build("chg", { planChange: { reason: "r", at: "t2", delivered: true } }),
			build("rev", { planChange: { reason: "r", at: "t3", delivered: true, revision: "p-revdraft" } }),
			build("done", { status: "merged", done: 3 }),
		],
		[plan("p-revdraft", { status: "draft", buildRequest: { cli: "codex", at: "t9" } })],
	), "C");
	const b = (id: string) => only(items, `build:${id}`) as Extract<WorkItem, { kind: "build" }>;
	assert.deepEqual([b("run").state, b("run").done, b("run").total, b("run").title, b("run").attention, b("run").thread], ["", 1, 3, "Plan p-run", "", "th-run"]);
	assert.deepEqual([b("off").state, b("off").attention], ["paused", "paused"]);
	assert.deepEqual([b("need").state, b("need").attention], ["needs you", "needs:t1"]);
	assert.deepEqual([b("ready").state, b("ready").attention], ["ready to review", "ready to review"]);
	assert.deepEqual([b("chg").state, b("chg").attention, b("chg").revision], ["plan change", "change:t2:", undefined]);
	assert.deepEqual([b("rev").state, b("rev").attention, b("rev").revision], ["plan change", "change:t3:p-revdraft", "p-revdraft"]);
	assert.deepEqual([b("done").state, b("done").attention], ["merged", ""]);
	// A Build's revision is never an approve item: it's approved in the Plans pane.
	assert.equal(items.some((i) => i.kind === "approve"), false);
});

test("M9b T5: a planner's states: planning, asking with its questions, replied with a preview, idle, ended", () => {
	const chats = {
		work: chat(user("u")),
		ask: chat(user("u"), question("q1")),
		withdrawn: chat(user("u"), question("q1")),
		replied: chat(user("u"), agent("a", "Here's the plan.")),
		fresh: EMPTY_CHAT,
		gone: chat(user("u"), agent("a", "bye")),
	};
	const sessions = [
		planner("start", "starting", null), planner("work", "working"), planner("ask", "waiting"), planner("withdrawn", "working"),
		planner("replied", "idle"), planner("fresh", "idle"), planner("gone", "exited"), planner("err", "error"),
		{ ...planner("home", "idle"), mode: "home" as const },
	];
	const threads = [{ id: "replied", cli: "codex" as const, mode: "plan" as const, title: "Shape the cap", createdAt: "x", lastActiveAt: "2026-12-16T00:00:00.000Z" }];
	const items = workItems(sessions, chats, project([], [], threads), "C");
	const p = (key: string) => only(items, `planner:${key}`) as Extract<WorkItem, { kind: "planner" }>;
	assert.equal(items.some((i) => i.key === "planner:discuss"), false, "only Plan sessions");
	assert.deepEqual([p("start").state, p("start").session, p("start").label], ["planning", null, "Codex · Plan"]);
	assert.deepEqual([p("work").state, p("work").attention], ["planning", ""]);
	assert.deepEqual([p("ask").state, p("ask").questions.map((q) => q.id), p("ask").attention], ["asking", ["q1"], "ask:q1"]);
	assert.deepEqual([p("withdrawn").state, p("withdrawn").questions], ["planning", []]);
	assert.deepEqual([p("replied").state, p("replied").preview, p("replied").attention, p("replied").label, p("replied").saved], ["replied", "Here's the plan.", "reply:a", "Shape the cap", true]);
	assert.deepEqual([p("fresh").state, p("fresh").attention, p("fresh").saved], ["idle", "", false]);
	assert.deepEqual([p("gone").state, p("gone").attention, "preview" in p("gone")], ["ended", "", false]);
	assert.equal(p("err").state, "ended");
});

test("M9b row 75: a planner whose turn the user stopped is idle with no attention, not replied; its next answer is a reply", () => {
	const stopped = chat(user("u"), agent("a", "What single line?"), { kind: "notice", id: "n", level: "info", text: "Stopped." });
	const items = workItems([planner("p", "idle")], { p: stopped }, project(), "C");
	const item = only(items, "planner:p") as Extract<WorkItem, { kind: "planner" }>;
	assert.deepEqual([item.state, item.attention, "preview" in item], ["idle", "", false]);
	// The next turn's answer is a reply again.
	const next = workItems([planner("p", "idle")], { p: chat(...stopped.rows, user("v"), agent("b", "Done.")) }, project(), "C", items);
	assert.equal((only(next, "planner:p") as Extract<WorkItem, { kind: "planner" }>).state, "replied");
});

test("M9b T5: one approve item per draft plan with a build request that isn't a Build's revision", () => {
	const items = workItems([], {}, project([build("x", { planChange: { reason: "r", at: "t", delivered: true, revision: "p-rev" } })], [
		plan("p-ask", { status: "draft", buildRequest: { cli: "claude", at: "t1", model: "opus" } }),
		plan("p-rev", { status: "draft", buildRequest: { cli: "claude", at: "t2" } }),
		plan("p-plain", { status: "draft" }),
		plan("p-built", { status: "active", buildRequest: { cli: "claude", at: "t3" } }),
	]), "C");
	const approves = items.filter((i) => i.kind === "approve");
	const ask = plan("p-ask", { status: "draft", buildRequest: { cli: "claude", at: "t1", model: "opus" } });
	assert.deepEqual(approves, [{ kind: "approve", key: "approve:p-ask", plan: "p-ask", title: "Plan p-ask", request: { cli: "claude", at: "t1", model: "opus" }, record: { conversation: "C", ...ask }, attention: "request:t1" }]);
});

test("M9b T5: NFR the same input returns the same object, and an unchanged item keeps its object", () => {
	const chats = { a: chat(user("u"), agent("r", "done")), b: chat(user("u")) };
	const sessions = [planner("a", "idle"), planner("b", "working")];
	const state = project([build("x")]);
	const first = workItems(sessions, chats, state, "C");
	assert.equal(workItems(sessions, chats, state, "C", first), first);
	assert.equal(workItems([...sessions], { ...chats }, { ...state, builds: [...state.builds] }, "C", first), first, "equal values, new containers");
	const next = workItems([planner("a", "idle"), planner("b", "waiting")], { ...chats, b: chat(user("u"), question("q")) }, state, "C", first);
	assert.notEqual(next, first);
	assert.equal(only(next, "planner:a"), only(first, "planner:a"));
	assert.equal(only(next, "build:x"), only(first, "build:x"));
	assert.notEqual(only(next, "planner:b"), only(first, "planner:b"));
	let placed = placeWork(NO_WORK, "home", first, 1);
	assert.equal(placeWork(placed, "home", first, 9), placed, "nothing changed: the same placement");
	placed = placeWork(placed, "home", next, 4);
	assert.equal(placeWork(placed, "home", next, 4), placed);
});

const at = (placement: WorkPlacement) => placement.placed.map((p) => `${p.item.key}@${p.at}`);

test("M9b T5: placeWork adds open work only, updates in place on a task tick, and moves a row only to a new attention", () => {
	const state = (b: BuildView, ...more: BuildView[]) => project([b, ...more]);
	let items = workItems([], {}, state(build("x"), build("old", { status: "merged" }), build("gone", { status: "discarded" })), "C");
	let placed = placeWork(NO_WORK, "home", items, 1);
	assert.deepEqual(at(placed), ["build:x@1"], "merged and discarded Builds aren't added");

	// A task tick updates in place.
	items = workItems([], {}, state(build("x", { done: 1 })), "C", items);
	placed = placeWork(placed, "home", items, 5);
	assert.deepEqual(at(placed), ["build:x@1"]);
	assert.equal((placed.placed[0]!.item as Extract<WorkItem, { kind: "build" }>).done, 1);

	// Each state that wants the user moves it to the bottom; going back to building doesn't.
	const moves: [Partial<BuildView>, number][] = [
		[{ needsUser: { reason: "r", at: "n1" } }, 7],
		[{ needsUser: { reason: "r", at: "n1" }, done: 2 }, 8],
		[{ done: 2 }, 9],
		[{ planChange: { reason: "r", at: "c1", delivered: false } }, 10],
		[{ planChange: { reason: "r", at: "c1", delivered: true, revision: "p-rev" } }, 11],
		[{ ready: true, done: 3 }, 12],
		[{ live: false, done: 2 }, 13],
		[{ live: true, done: 2 }, 14],
	];
	// M10b: paused updates in place, so the row stays where ready to review put it.
	const expected = [7, 7, 7, 10, 11, 12, 12, 12];
	moves.forEach(([extra, count], i) => {
		const plans = extra.planChange?.revision ? [plan("p-rev", { status: "draft" })] : [];
		items = workItems([], {}, project([build("x", extra)], plans), "C", items);
		placed = placeWork(placed, "home", items, count);
		assert.deepEqual(at(placed), [`build:x@${expected[i]}`], JSON.stringify(extra));
	});

	// Merged: it stays where it is with its final state.
	items = workItems([], {}, state(build("x", { status: "merged", done: 3 })), "C", items);
	placed = placeWork(placed, "home", items, 20);
	assert.deepEqual(at(placed), ["build:x@12"]);
	assert.equal((placed.placed[0]!.item as Extract<WorkItem, { kind: "build" }>).state, "merged");
});

test("M9b T5: a planner moves on asking and on replied; a gone planner reads closed and stays; a gone approve item goes", () => {
	let chats: Record<string, ChatState> = { a: chat(user("u")) };
	const approve = plan("p-1", { status: "draft", buildRequest: { cli: "codex", at: "r1" } });
	let items = workItems([planner("a", "working")], chats, project([], [approve]), "C");
	// M9c: a Home that already had a placement, so its rows come in arrival order (a new Home's are gathered).
	let placed = placeWork({ host: "home", placed: [] }, "home", items, 2);
	assert.deepEqual(at(placed), ["planner:a@2", "approve:p-1@2"]);

	chats = { a: chat(user("u"), question("q1")) };
	items = workItems([planner("a", "waiting")], chats, project([], [approve]), "C", items);
	placed = placeWork(placed, "home", items, 4);
	assert.deepEqual(at(placed), ["approve:p-1@2", "planner:a@4"], "asking moves it to the bottom, after the others");

	// Answered: working again, no move.
	chats = { a: chat(user("u"), question("q1", { Pick: "A" })) };
	items = workItems([planner("a", "working")], chats, project([], [approve]), "C", items);
	placed = placeWork(placed, "home", items, 6);
	assert.deepEqual(at(placed), ["approve:p-1@2", "planner:a@4"]);

	chats = { a: chat(user("u"), question("q1", { Pick: "A" }), agent("r", "Saved.")) };
	items = workItems([planner("a", "idle")], chats, project([], [approve]), "C", items);
	placed = placeWork(placed, "home", items, 7);
	assert.deepEqual(at(placed), ["approve:p-1@2", "planner:a@4"], "M10b: replied updates in place");

	// The planner asks to build again: a new request time moves the approve item.
	const again = { ...approve, buildRequest: { cli: "codex" as const, at: "r2" } };
	items = workItems([planner("a", "idle")], chats, project([], [again]), "C", items);
	placed = placeWork(placed, "home", items, 8);
	assert.deepEqual(at(placed), ["planner:a@4", "approve:p-1@8"]);

	// Approved (the plan is active) and the tab closed: the approve item goes, the planner reads closed and stays.
	items = workItems([], chats, project([], [{ ...again, status: "active" }]), "C", items);
	placed = placeWork(placed, "home", items, 9);
	assert.deepEqual(at(placed), ["planner:a@4"]);
	const closed = placed.placed[0]!.item as Extract<WorkItem, { kind: "planner" }>;
	assert.deepEqual([closed.state, closed.questions, closed.attention, "preview" in closed], ["closed", [], "", false]);
	assert.equal(placeWork(placed, "home", items, 10), placed, "closed stays closed, unchanged");

	// An ended planner isn't added, but one already placed shows it ended.
	assert.deepEqual(at(placeWork(NO_WORK, "home", workItems([planner("z", "exited")], {}, project(), "C"), 1)), []);
});

test("M9b T5: a host change starts empty: a new Home lists only open work, after the row count it's given", () => {
	const items = workItems([planner("a", "working")], {}, project([build("x"), build("y", { status: "merged" })]), "C");
	const placed = placeWork(NO_WORK, "home-1", items, 5);
	const fresh = placeWork(placed, "home-2", items, 1);
	assert.equal(fresh.host, "home-2");
	assert.deepEqual(at(fresh), ["build:x@1", "planner:a@1"]);
	const none = placeWork(fresh, undefined, items, 0);
	assert.deepEqual([none.host, at(none)], [undefined, ["build:x@0", "planner:a@0"]], "no Home tab: Start Home's list");
	assert.deepEqual(placeWork(NO_WORK, "home", [], 0), { host: "home", placed: [] });
});

test("M9b T5: interleave puts each work row after its row count, in placement order; rows placed before the hidden cut come first", () => {
	const rows = [user("u1"), agent("a1", "x"), user("u2"), agent("a2", "y")];
	const work = (key: string, n: number): PlacedWork => ({ item: { kind: "approve", key, plan: key, title: key, request: { cli: "codex", at: "t" }, record: plan(key), attention: "" }, at: n });
	const keys = (entries: ReturnType<typeof interleave>) => entries.map((e) => (e.kind === "row" ? e.row.id : e.kind === "heading" ? "#" : `[${e.item.key}]`));
	assert.deepEqual(keys(interleave(rows, 0, [work("w2", 2), work("w0", 0), work("w4", 4), work("w2b", 2)])), ["[w0]", "u1", "a1", "[w2]", "[w2b]", "u2", "a2", "[w4]"]);
	// 10 rows hidden: a row placed at 3 was before the cut, and one at 12 is after the 2nd kept row.
	assert.deepEqual(keys(interleave(rows, 10, [work("late", 12), work("early", 3)])), ["[early]", "u1", "a1", "[late]", "u2", "a2"]);
	// A count past the rows (a reset chat) puts the row last.
	assert.deepEqual(keys(interleave(rows, 0, [work("past", 99)])), ["u1", "a1", "u2", "a2", "[past]"]);
	assert.deepEqual(keys(interleave([], 0, [])), []);
});

test("M9b T5: NFR under 5 ms for 10 planners of 2,000 rows and 3 Builds", () => {
	const chats: Record<string, ChatState> = {};
	const sessions: SessionView[] = [];
	for (let n = 0; n < 10; n++) {
		const events = [];
		for (let i = 0; i < 1999; i++) events.push(i % 2 ? { type: "text" as const, id: `a${i}`, text: `reply ${i}\nline two` } : { type: "user" as const, id: `u${i}`, text: `ask ${i}` });
		events.push({ type: "question" as const, id: "q", questions: [{ question: "Which?", header: "Pick", options: [{ label: "A", description: "" }], multiSelect: false }] });
		chats[`s${n}`] = chatFrom(events);
		assert.equal(chats[`s${n}`]!.rows.length, 2000);
		sessions.push(planner(`s${n}`, n % 2 ? "waiting" : "idle"));
	}
	const state = project([build("a"), build("b", { needsUser: { reason: "r", at: "t" } }), build("c", { ready: true })]);
	const run = (previous: readonly WorkItem[] = []) => {
		const items = workItems(sessions, chats, state, "C", previous);
		return { items, placed: placeWork(NO_WORK, "home", items, 2000) };
	};
	for (let i = 0; i < 20; i++) run();
	const times: number[] = [];
	for (let i = 0; i < 50; i++) {
		const start = performance.now();
		run();
		times.push(performance.now() - start);
	}
	times.sort((a, b) => a - b);
	const median = times[25]!;
	assert.ok(median < 5, `median ${median.toFixed(2)} ms`);
	assert.equal(run().items.length, 13);
});

test("M9b T5: work.ts imports no React and does no I/O", () => {
	const source = readFileSync(new URL("./work.ts", import.meta.url), "utf8");
	const imports = source.split("\n").filter((l) => l.startsWith("import"));
	assert.ok(imports.every((l) => l.startsWith("import type") || l.includes('from "./labels.ts"') || l.includes('from "./chat.ts"')), imports.join("\n"));
	assert.ok(!/react|window\.|document\.|lokkit\.|fetch\(|node:/.test(source.replace(/^\/\/.*$/gm, "")));
});

// --- M9c: "What now?" -----------------------------------------------------------------------------------

/** One item of every state, in an order that isn't workRank's. */
function everyState() {
	const sessions = [planner("idle", "idle"), planner("planning", "working"), planner("replied", "idle"), planner("asking", "waiting"), planner("ended", "exited")];
	const chats: Record<string, ChatState> = {
		replied: chat(user("u"), agent("a", "Done: the plan is saved.")),
		asking: chat(user("u"), question("q1")),
	};
	const state = project(
		[
			build("building"), build("paused", { live: false }), build("ready", { ready: true }), build("change", { planChange: { reason: "r", at: "t", delivered: true } }),
			build("needs", { needsUser: { reason: "r", at: "t" } }), build("merged", { status: "merged" }),
		],
		[plan("p-asked", { status: "draft", buildRequest: { cli: "codex", at: "t" } })],
	);
	return workItems(sessions, chats, state, "C");
}
const ORDER = ["planner:asking", "build:needs", "build:change", "build:ready", "approve:p-asked", "build:paused", "planner:replied", "build:building", "planner:planning", "planner:idle"];
const keysAt = (placement: WorkPlacement) => placement.placed.map((p) => `${p.item.key}@${p.at}`);

test("M9c T6: workRank orders one item of every state: asking, needs you, plan change, ready to review, Build requested, paused, replied, building or planning, idle", () => {
	const items = everyState();
	const open = items.filter((i) => i.key !== "build:merged" && i.key !== "planner:ended");
	assert.deepEqual([...open].sort((a, b) => workRank(a) - workRank(b)).map((i) => i.key), ORDER);
});

test("M9c T6: gatherWork moves every open row to the count, what wants the user first, under the heading; rows that aren't open stay; no open row, the same placement", () => {
	const items = everyState();
	// Placed over time, as M9b does: each at the count it arrived at.
	let placement = placeWork(NO_WORK, undefined, items.slice(0, 4), 2);
	placement = placeWork(placement, undefined, items, 7);
	assert.equal(placement.heading, undefined, "M9b's placement: no heading");
	const gathered = gatherWork(placement, 12);
	assert.equal(gathered.heading, 12);
	assert.equal(gathered.host, placement.host);
	const ended = placement.placed.filter((p) => p.item.key === "build:merged" || p.item.key === "planner:ended");
	assert.deepEqual(gathered.placed.slice(0, ended.length), ended, "ended rows stay where they are, as the same objects");
	assert.deepEqual(gathered.placed.slice(ended.length).map((p) => `${p.item.key}@${p.at}`), ORDER.map((k) => `${k}@12`));
	// The same gather again: the same object. Nothing open: the same object.
	assert.equal(gatherWork(gathered, 12), gathered);
	const quiet: WorkPlacement = { host: "home", placed: ended };
	assert.equal(gatherWork(quiet, 30), quiet);
	assert.equal(gatherWork(NO_WORK, 3), NO_WORK);
});

test("M9c T6: a new Home places its first open rows in that order with the heading; a Home that had a placement is placed as in M9b", () => {
	const items = everyState();
	const fresh = placeWork(NO_WORK, "home-1", items, 1);
	assert.equal(fresh.heading, 1);
	assert.deepEqual(keysAt(fresh), ORDER.map((k) => `${k}@1`), "open rows only, what wants the user first");
	// The same Home afterwards: an unchanged input is the same object, and the heading stays.
	assert.equal(placeWork(fresh, "home-1", items, 9), fresh);
	// A row with new attention moves to the bottom, after the heading's rows, as in M9b; the heading keeps its count.
	const asking = workItems([planner("idle", "waiting")], { idle: chat(user("u"), question("q9")) }, project(), "C");
	const moved = placeWork(fresh, "home-1", [...items.filter((i) => i.key !== "planner:idle"), asking[0]!], 9);
	assert.equal(moved.heading, 1);
	assert.deepEqual(keysAt(moved).at(-1), "planner:idle@9");
	// A new Home with nothing open: no heading.
	assert.deepEqual(placeWork(NO_WORK, "home-2", [], 0), { host: "home-2", placed: [] });
});

test("M9c T6: interleave puts one heading before the first work row placed at the heading's count, and none when no row is there", () => {
	const rows = [user("u1"), agent("a1", "x"), user("u2"), agent("a2", "y")];
	const work = (key: string, n: number): PlacedWork => ({ item: { kind: "approve", key, plan: key, title: key, request: { cli: "codex", at: "t" }, record: plan(key), attention: "" }, at: n });
	const keys = (entries: ReturnType<typeof interleave>) => entries.map((e) => (e.kind === "row" ? e.row.id : e.kind === "heading" ? "#" : `[${e.item.key}]`));
	const placed = [work("w1", 1), work("g1", 4), work("g2", 4)];
	assert.deepEqual(keys(interleave(rows, 0, placed, 4)), ["u1", "[w1]", "a1", "u2", "a2", "#", "[g1]", "[g2]"]);
	assert.deepEqual(keys(interleave(rows, 0, placed, 2)), ["u1", "[w1]", "a1", "u2", "a2", "[g1]", "[g2]"], "no row at the heading's count: no heading");
	assert.deepEqual(keys(interleave(rows, 0, placed)), ["u1", "[w1]", "a1", "u2", "a2", "[g1]", "[g2]"], "no heading without a gather");
	// A row that later moved on new attention goes after the gathered ones; the heading stays above them.
	assert.deepEqual(keys(interleave(rows, 0, [...placed, work("late", 4)], 4)), ["u1", "[w1]", "a1", "u2", "a2", "#", "[g1]", "[g2]", "[late]"]);
	// Gathered before the hidden cut: still one heading, first.
	assert.deepEqual(keys(interleave(rows, 10, [work("g", 3)], 3)), ["#", "[g]", "u1", "a1", "u2", "a2"]);
});

test("M9c T6: NFR a gather and its transcript entries take under 5 ms for 10 planners of 2,000 rows and 3 Builds", () => {
	const chats: Record<string, ChatState> = {};
	const sessions: SessionView[] = [];
	for (let n = 0; n < 10; n++) {
		const events = [];
		for (let i = 0; i < 1999; i++) events.push(i % 2 ? { type: "text" as const, id: `a${i}`, text: `reply ${i}\nline two` } : { type: "user" as const, id: `u${i}`, text: `ask ${i}` });
		events.push({ type: "question" as const, id: "q", questions: [{ question: "Which?", header: "Pick", options: [{ label: "A", description: "" }], multiSelect: false }] });
		chats[`s${n}`] = chatFrom(events);
		sessions.push(planner(`s${n}`, n % 2 ? "waiting" : "idle"));
	}
	const state = project([build("a"), build("b", { needsUser: { reason: "r", at: "t" } }), build("c", { ready: true })]);
	const homeRows = chats.s0!.rows;
	const run = () => {
		const items = workItems(sessions, chats, state, "C");
		const gathered = gatherWork(placeWork(NO_WORK, undefined, items, 10), 2000);
		return interleave(homeRows, 0, gathered.placed, gathered.heading);
	};
	for (let i = 0; i < 20; i++) run();
	const times: number[] = [];
	for (let i = 0; i < 50; i++) {
		const start = performance.now();
		run();
		times.push(performance.now() - start);
	}
	times.sort((a, b) => a - b);
	assert.ok(times[25]! < 5, `median ${times[25]!.toFixed(2)} ms`);
	assert.equal(run().filter((e) => e.kind === "heading").length, 1);
});

test("M10a T16: workItems keeps only the conversation's own planners, Builds and Build requests", () => {
	const sessions = [planner("pa", "idle"), { ...planner("pb", "idle"), startedBy: "D" }, { ...planner("saved", "idle"), startedBy: undefined }, { ...planner("conv", "idle"), mode: "home" as const }];
	// A planner whose session doesn't carry startedBy is found by its saved thread's.
	const threads = [{ id: "saved", cli: "codex" as const, mode: "plan" as const, startedBy: "C", createdAt: "x", lastActiveAt: "x" }];
	const state = project([build("own"), build("other", { conversation: "D" }), build("none", { conversation: undefined })], [
		plan("p-mine", { status: "draft", buildRequest: { cli: "codex", at: "t1" } }),
	], threads);
	state.plans.push({ ...plan("p-theirs", { status: "draft", buildRequest: { cli: "codex", at: "t2" } }), conversation: "D" });
	const keys = (conversation: string | undefined) => workItems(sessions, {}, state, conversation).map((i) => i.key);
	assert.deepEqual(keys("C"), ["build:own", "planner:pa", "planner:saved", "approve:p-mine"]);
	assert.deepEqual(keys("D"), ["build:other", "planner:pb", "approve:p-theirs"]);
	assert.deepEqual(keys("E"), [], "a conversation with no workers: no rows");
	assert.deepEqual(keys(undefined), []);
});

test("M10a T16: each conversation has its own placement: switching away and back moves no row", () => {
	const sessions = [planner("pa", "idle"), { ...planner("pb", "idle"), startedBy: "D" }];
	const state = project([build("own"), build("other", { conversation: "D" })]);
	// As App does: one placement and one item list per conversation, keyed by its id, each placed with its own id as host.
	const placements: Record<string, WorkPlacement> = {};
	const items: Record<string, readonly WorkItem[]> = {};
	const place = (conversation: string, count: number) => {
		items[conversation] = workItems(sessions, {}, state, conversation, items[conversation]);
		placements[conversation] = placeWork(placements[conversation] ?? NO_WORK, conversation, items[conversation], count);
		return placements[conversation];
	};
	const first = place("C", 3);
	assert.deepEqual(first.placed.map((p) => `${p.item.key}@${p.at}`), ["build:own@3", "planner:pa@3"]);
	assert.equal(first.heading, 3, "a conversation's first placement gathers under What now?");
	const other = place("D", 7);
	assert.deepEqual(other.placed.map((p) => p.item.key), ["build:other", "planner:pb"]);
	// Back to C, its transcript grown meanwhile: the same placement, nothing moved.
	assert.equal(place("C", 12), first);
	assert.equal(place("D", 20), other);
});

test("M10a T16: NFR under 5 ms for 10 planners of 2,000 rows and 3 Builds, for one conversation of two", () => {
	const chats: Record<string, ChatState> = {};
	const sessions: SessionView[] = [];
	for (let n = 0; n < 10; n++) {
		const events = [];
		for (let i = 0; i < 1999; i++) events.push(i % 2 ? { type: "text" as const, id: `a${i}`, text: `reply ${i}\nline two` } : { type: "user" as const, id: `u${i}`, text: `ask ${i}` });
		events.push({ type: "question" as const, id: "q", questions: [{ question: "Which?", header: "Pick", options: [{ label: "A", description: "" }], multiSelect: false }] });
		chats[`s${n}`] = chatFrom(events);
		// Half the planners are the other conversation's.
		sessions.push({ ...planner(`s${n}`, n % 2 ? "waiting" : "idle"), startedBy: n % 2 ? "C" : "D" });
	}
	const state = project([build("a"), build("b", { needsUser: { reason: "r", at: "t" }, conversation: "D" }), build("c", { ready: true })]);
	const run = () => placeWork(NO_WORK, "C", workItems(sessions, chats, state, "C"), 2000);
	assert.equal(run().placed.length, 7, "C's 5 planners and 2 Builds");
	for (let i = 0; i < 20; i++) run();
	const times: number[] = [];
	for (let i = 0; i < 50; i++) {
		const start = performance.now();
		run();
		times.push(performance.now() - start);
	}
	times.sort((a, b) => a - b);
	assert.ok(times[25]! < 5, `median ${times[25]!.toFixed(2)} ms`);
});

// ── M10b: needs you, answered, counts, held rows ──

test("M10b T4: needsYou is asking, needs you, plan change (a revision waiting too), ready to review and a Build request; not replied, paused, building, planning, idle or ended", () => {
	const sessions = [planner("asking", "waiting"), planner("replied", "idle"), planner("idle", "idle"), planner("planning", "working"), planner("ended", "exited")];
	const chats = { asking: chat(user("u"), question("q")), replied: chat(user("u"), agent("a", "Done.")), idle: chat(user("u")) };
	const builds = [
		build("needs", { needsUser: { reason: "r", at: "t" } }), build("change", { planChange: { reason: "r", at: "c", delivered: true } }),
		build("rev", { planChange: { reason: "r", at: "c", delivered: true, revision: "p-rev" } }), build("ready", { ready: true }),
		build("paused", { live: false }), build("building"), build("merged", { status: "merged" }),
	];
	const items = workItems(sessions, chats, project(builds, [plan("p-rev", { status: "draft" }), plan("p-ask", { status: "draft", buildRequest: { cli: "codex", at: "r" } })]), "C");
	const yes = items.filter(needsYou).map((i) => i.key).sort();
	assert.deepEqual(yes, ["approve:p-ask", "build:change", "build:needs", "build:ready", "build:rev", "planner:asking"]);
	assert.equal(needsCount(items, new Map()), 6);
});

test("M10b T4: an answered row leaves the count until its attention changes; a new question counts again", () => {
	const ask = (q: string) => workItems([planner("a", "waiting")], { a: chat(user("u"), question(q)) }, project(), "C");
	const first = ask("q1");
	const item = only(first, "planner:a");
	const answered = new Map([[item.key, item.attention]]);
	assert.equal(isAnswered(item, answered), true);
	assert.equal(needsCount(first, answered), 0);
	const again = ask("q2");
	assert.equal(isAnswered(only(again, "planner:a"), answered), false);
	assert.equal(needsCount(again, answered), 1);
	// A Reply to a running planner (no attention) reads answered while it stays so.
	const running = workItems([planner("b", "working")], {}, project(), "C");
	assert.equal(isAnswered(only(running, "planner:b"), new Map([["planner:b", ""]])), true);
});

test("M10b T4: workByConversation gives every conversation its own items from one sessions list, keeping objects; othersNeedingYou skips the open worker and the answered", () => {
	const sessions = [planner("pa", "waiting"), { ...planner("pb", "waiting"), startedBy: "D" }, planner("pc", "working")];
	const chats = { pa: chat(user("u"), question("q")), pb: chat(user("u"), question("q")) };
	const state = project([build("own", { ready: true }), build("theirs", { conversation: "D", needsUser: { reason: "r", at: "t" } })]);
	const all = workByConversation(sessions, chats, state);
	assert.deepEqual(Object.keys(all).sort(), ["C", "D"]);
	assert.deepEqual(all.C!.map((i) => i.key), ["build:own", "planner:pa", "planner:pc"]);
	assert.deepEqual(all.D!.map((i) => i.key), ["build:theirs", "planner:pb"]);
	assert.equal(workByConversation(sessions, chats, state, all), all, "nothing changed: the same object");
	const others = othersNeedingYou(all, new Map([["planner:pb", only(all.D!, "planner:pb").attention]]), "build:own");
	assert.deepEqual(others.map((o) => `${o.conversation}:${o.item.key}`), ["C:planner:pa", "D:build:theirs"]);
	// An ended conversation's Build still counts: its items come from the state, not a running session.
	assert.equal(needsCount(workByConversation([], {}, project([build("x", { conversation: "Old", ready: true })])).Old!, new Map()), 1);
});

test("M10b T4: during the conversation's turn a new row waits and a row that turns to need the user is held in place; both go after the turn's last row when it ends", () => {
	let chats: Record<string, ChatState> = { a: chat(user("u")) };
	let items = workItems([planner("a", "working")], chats, project([build("x")]), "C");
	let placed = placeWork({ host: "C", placed: [] }, "C", items, 2);
	assert.deepEqual(at(placed), ["build:x@2", "planner:a@2"]);
	// The conversation is busy: the planner asks, a Build is requested.
	chats = { a: chat(user("u"), question("q")) };
	const request = plan("p-r", { status: "draft", buildRequest: { cli: "codex", at: "r" } });
	items = workItems([planner("a", "waiting")], chats, project([build("x")], [request]), "C", items);
	const busy = placeWork(placed, "C", items, 5, true);
	assert.deepEqual(at(busy), ["build:x@2", "planner:a@2"], "held in place, the new request unplaced");
	assert.equal((busy.placed[1]!.item as Extract<WorkItem, { kind: "planner" }>).state, "asking", "updated in place");
	assert.deepEqual(busy.held, ["planner:a"]);
	assert.equal(placeWork(busy, "C", items, 6, true), busy, "still busy, nothing new: the same placement");
	// The turn ends at row 9.
	placed = placeWork(busy, "C", items, 9);
	assert.deepEqual(at(placed), ["build:x@2", "planner:a@9", "approve:p-r@9"]);
	assert.equal(placed.held, undefined);
	// A conversation opened mid-turn gathers once its turn ends.
	const opened = placeWork(NO_WORK, "D", items, 3, true);
	assert.deepEqual([opened.placed.length, opened.waiting], [0, true]);
	const gathered = placeWork(opened, "D", items, 8);
	assert.deepEqual([at(gathered), gathered.heading], [["planner:a@8", "approve:p-r@8", "build:x@8"], 8]);
});

test("M10b T4: NFR workByConversation and every count take under 5 ms for 20 conversations of 10 workers", () => {
	const sessions: SessionView[] = [];
	const chats: Record<string, ChatState> = {};
	const builds: BuildView[] = [];
	for (let c = 0; c < 20; c++) {
		for (let w = 0; w < 5; w++) {
			const key = `s${c}-${w}`;
			sessions.push({ ...planner(key, w % 2 ? "waiting" : "idle"), startedBy: `C${c}` });
			chats[key] = chat(user("u"), w % 2 ? question("q") : agent("a", "Done."));
			builds.push(build(`b${c}-${w}`, { conversation: `C${c}`, ready: w % 2 === 0 }));
		}
	}
	const state = project(builds);
	const run = () => {
		const all = workByConversation(sessions, chats, state);
		let n = 0;
		for (const items of Object.values(all)) n += needsCount(items, new Map());
		return n;
	};
	assert.equal(run(), 20 * (2 + 3));
	for (let i = 0; i < 10; i++) run();
	const times: number[] = [];
	for (let i = 0; i < 30; i++) {
		const start = performance.now();
		run();
		times.push(performance.now() - start);
	}
	times.sort((a, b) => a - b);
	assert.ok(times[15]! < 5, `median ${times[15]!.toFixed(2)} ms`);
});

test("M10b T11: an answered row stays answered while it works quietly, and its entry goes once it asks again", () => {
	const ask = (q: string) => only(workItems([planner("a", "waiting")], { a: chat(user("u"), question(q)) }, project(), "C"), "planner:a");
	const working = only(workItems([planner("a", "working")], { a: chat(user("u"), question("q1", { Pick: "A" })) }, project(), "C"), "planner:a");
	const answered = new Map([["planner:a", ask("q1").attention]]);
	assert.equal(isAnswered(working, answered), true, "took the answer: working, still answered");
	assert.equal(pruneAnswered(answered, [working]), answered, "nothing to drop: the same map");
	const pruned = pruneAnswered(answered, [ask("q2")]);
	assert.equal(pruned.has("planner:a"), false, "asked again: the entry goes");
	assert.equal(isAnswered(working, pruned), false);
});

test("L38: an untitled planner is named by when it started, so its name stays while it works, ends and is reopened; a title still wins", () => {
	const label = (status: SessionView["status"] | undefined, lastActiveAt: string, title?: string) => {
		const saved = [{ id: "a", cli: "codex" as const, mode: "plan" as const, startedBy: "C", createdAt: "2026-12-16T09:00:00.000Z", lastActiveAt, ...(title ? { title } : {}) }];
		return (only(workItems(status ? [planner("a", status)] : [], {}, project([], [], saved), "C"), "planner:a") as Extract<WorkItem, { kind: "planner" }>).label;
	};
	const name = label("working", "2026-12-16T09:00:00.000Z");
	assert.equal(name, `Codex · Plan · ${when("2026-12-16T09:00:00.000Z")}`);
	for (const status of ["working", "idle", "exited", undefined] as const) assert.equal(label(status, "2026-12-18T15:30:00.000Z"), name, String(status));
	assert.equal(label("idle", "2026-12-18T15:30:00.000Z", "Shape the cap"), "Shape the cap");
});

test("L31: a planner that ended and is resumed by a Reply keeps its one row: the new tab is the same thread", () => {
	const ended = workItems([{ ...planner("t", "exited"), key: "session-1" }], { t: chat(user("u"), agent("a", "x")) }, project(), "C");
	const first = placeWork(placeWork(NO_WORK, "C", workItems([{ ...planner("t", "working"), key: "session-1" }], {}, project(), "C"), 2), "C", ended, 2);
	const resumed = placeWork(first, "C", workItems([{ ...planner("t", "working"), key: "session-2" }], {}, project(), "C", ended), 4);
	assert.deepEqual(resumed.placed.map((p) => [p.item.key, p.item.kind === "planner" && p.item.state]), [["planner:t", "planning"]]);
});

// ── §28 task 6: L22, L24, L29 ──

test("L22: a row's excerpt is the reply's words: Markdown marks and link targets left out, then cut; words that look like marks stay", () => {
	const words = (text: string, lines = 9) => plainWords(text, lines).text;
	assert.equal(words("## Plan **saved**\n\n- [x] Fix `a*b*`\n1. See [the *spec*](docs/spec.md \"t\")\n> quoted __it__"), "Plan saved\n\nFix a*b*\nSee the spec\nquoted it");
	assert.equal(words("| Name | State |\n|---|:-:|\n| a | done |\n\n---\nEnd ~~old~~ ![shot](x.png)"), "Name · State\na · done\n\nEnd old shot");
	assert.equal(words("```sh\n# keep\nls -a | wc\n```\nran"), "# keep\nls -a | wc\nran");
	assert.equal(words("snake_case_name and 2 * 3 * 4, a_b, C# and x > y, 2026. A year"), "snake_case_name and 2 * 3 * 4, a_b, C# and x > y, 2026. A year");
	assert.equal(words("**Cut\nhere"), "Cut\nhere");
	assert.equal(words("<b>not markup</b> \\*star\\*"), "<b>not markup</b> *star*", "text stays text (invariant 10)");
	assert.deepEqual(replyPreview(chat(user("u"), agent("a", "# T\none\ntwo\nthree"))), { id: "a", text: "T\none\ntwo…" });
	assert.deepEqual(replyPreview(chat(user("u"), agent("a", "---"))), { id: "a", text: "---" }, "a reply of marks is still a reply");
	const start = performance.now();
	for (const hostile of ["**a ".repeat(40_000), "[".repeat(100_000), "`".repeat(100_001), "_a".repeat(50_000), `${"- ".repeat(50_000)}x`, "a\n".repeat(50_000)]) plainWords(hostile, 3);
	assert.ok(performance.now() - start < 500, `${performance.now() - start} ms`);
});

const savedPlanner = (id: string, startedBy: string | undefined, extra: object = {}) => ({ id, cli: "claude" as const, mode: "plan" as const, title: `Planner ${id}`, createdAt: "x", lastActiveAt: "2026-12-16T00:00:00.000Z", ...(startedBy ? { startedBy } : {}), ...extra });

test("L24, L29: after a restart a saved planner with no Build yet is one Closed row in its own conversation only, with Open and Reply, needing nothing", () => {
	const threads = [savedPlanner("mine", "C"), savedPlanner("other", "D"), savedPlanner("legacy", undefined), savedPlanner("built", "C"), savedPlanner("revised", "C"), savedPlanner("again", "C")];
	const at = (n: number) => `2026-12-1${n}T00:00:00.000Z`;
	const state = project(
		[build("x", { plan: "p-built" }), build("y", { plan: "p-base", planChange: { reason: "r", at: "t", delivered: true, revision: "p-rev" } }), build("z", { plan: "p-first", status: "merged" })],
		[plan("p-built", { thread: "built" }), plan("p-rev", { thread: "revised", status: "draft" }), plan("p-first", { thread: "again", createdAt: at(1) }), plan("p-second", { thread: "again", status: "draft", createdAt: at(9) }), plan("p-mine", { thread: "mine", status: "draft" })],
		threads,
	);
	const planners = (conversation: string) => workItems([], {}, state, conversation).filter((i) => i.kind === "planner").map((i) => i.key);
	assert.deepEqual(planners("C"), ["planner:mine", "planner:again"], "its latest plan has no Build");
	assert.deepEqual(planners("D"), ["planner:other"]);
	const item = only(workItems([], {}, state, "C"), "planner:mine") as Extract<WorkItem, { kind: "planner" }>;
	assert.deepEqual([item.state, item.label, item.session, item.attention, canOpen(item), canReply(item), needsYou(item)], ["closed", "Planner mine", "mine", "", true, true, false]);
	const all = workByConversation([], {}, state);
	assert.deepEqual(all.D?.map((i) => i.key), ["planner:other"]);
	assert.equal(needsCount(all.D!, new Map()), 0);
	assert.equal(workByConversation([], {}, state, all), all, "unchanged");
	// Placed with the open work, once; resumed, the same row updates in place; its Build starts and it stays, closed.
	const lone = project([], [], [savedPlanner("mine", "C")]);
	let items = workItems([], {}, lone, "C");
	let placed = placeWork(NO_WORK, "C", items, 1);
	assert.deepEqual(placed.placed.map((p) => `${p.item.key}@${p.at}`), ["planner:mine@1"]);
	assert.equal(placeWork(placed, "C", items, 5), placed);
	items = workItems([planner("mine", "working")], {}, lone, "C", items);
	placed = placeWork(placed, "C", items, 5);
	assert.deepEqual(placed.placed.map((p) => [p.item.key, p.at, (p.item as { state: string }).state]), [["planner:mine", 1, "planning"]]);
	// Ended in the window: still its row, still open work for a fresh placement.
	items = workItems([planner("mine", "exited")], {}, lone, "C", items);
	assert.deepEqual(placeWork(NO_WORK, "C", items, 1).placed.map((p) => (p.item as { state: string }).state), ["ended"]);
	placed = placeWork(placed, "C", workItems([], {}, project([build("b", { plan: "p-1" })], [plan("p-1", { thread: "mine" })], [savedPlanner("mine", "C")]), "C", items), 6);
	const row = placed.placed.find((p) => p.item.key === "planner:mine")!.item as Extract<WorkItem, { kind: "planner" }>;
	assert.deepEqual([row.state, row.unbuilt], ["closed", undefined]);
});

// ── "Plan ready": a planner whose draft waits for the user ──

test("a planner whose latest plan is a waiting draft reads plan ready and counts, once per version, until the user replies, approves or clears it", () => {
	type Planner = Extract<WorkItem, { kind: "planner" }>;
	const saved = (id: string): ChatRow => ({ kind: "notice", id: `plan-${id}`, level: "info", text: `Plan saved: ${id}`, plan: id });
	const draft = (id: string, extra: Partial<PlanRecord> = {}) => plan(id, { thread: "a", status: "draft", ...extra });
	const row = (rows: ChatRow[], plans: PlanRecord[], builds: BuildView[] = [], status: SessionView["status"] = "idle") =>
		only(workItems([planner("a", status)], { a: chat(...rows) }, project(builds, plans), "C"), "planner:a") as Planner;
	const first = [user("u"), saved("p-1"), agent("r1", "Check task **2**.")];

	const ready = row(first, [draft("p-1")]);
	assert.deepEqual([ready.state, ready.attention, ready.preview, needsYou(ready), workRank(ready)], ["plan ready", "plan:p-1", "Check task 2.", true, 4]);
	assert.equal(row([user("u"), saved("p-1")], [draft("p-1")]).state, "plan ready", "with no closing message");
	assert.equal(row([user("u"), agent("r", "I saved your plan, it's ready.")], []).state, "replied", "never from the agent's words");
	assert.equal(row(first, [draft("p-1")], [], "working").state, "planning");

	// What isn't waiting on this row: a requested Build and a Build's revision have their own, and approved or cleared is done.
	const revised = build("x", { planChange: { reason: "r", at: "c", delivered: true, revision: "p-1" } });
	for (const [words, item] of [
		["requested", row(first, [draft("p-1", { buildRequest: { cli: "codex", at: "r" } })])],
		["a Build's revision", row(first, [draft("p-1")], [revised])],
		["approved", row(first, [draft("p-1", { status: "active" })])],
		["cleared", row(first, [draft("p-1", { status: "cleared" })])],
	] as const) assert.deepEqual([item.state, item.attention, needsYou(item)], ["replied", "reply:r1", false], words);

	const asking = row([...first, question("q")], [draft("p-1")], [], "waiting");
	assert.deepEqual([asking.state, asking.attention], ["asking", "ask:q"], "an open question comes first");

	// A reply, from the row or typed in the planner's own chat: it no longer counts, and what the planner answers is a reply.
	assert.equal(needsCount([ready], new Map([[ready.key, ready.attention]])), 0);
	const replied = [...first, user("why?"), agent("r2", "Because.")];
	const after = row(replied, [draft("p-1")]);
	assert.deepEqual([after.state, after.attention, after.preview, needsYou(after), workRank(after)], ["plan ready", "reply:r2", "Because.", false, 6]);

	const second = row([...replied, user("change it"), saved("p-2"), agent("r3", "Changed.")], [draft("p-1", { status: "cleared", replacedBy: "p-2" }), draft("p-2", { createdAt: "2026-12-17T00:00:00.000Z" })]);
	assert.deepEqual([second.state, second.attention, needsYou(second)], ["plan ready", "plan:p-2", true]);
	assert.equal(needsCount([second], new Map([[ready.key, ready.attention]])), 1, "a new version counts again");

	// Its row moves and is announced once, in Lokkit's words.
	const working = placeWork(NO_WORK, "C", [row([user("u")], [], [], "working")], 1);
	const placed = placeWork(working, "C", [ready], 4);
	assert.deepEqual([placed.placed.map((p) => p.at), workAnnouncement(working, placed)], [[4], "A plan is ready for you"]);
	assert.equal(workAnnouncement(placed, placeWork(placed, "C", [ready], 6)), undefined);
	const answered = placeWork(placed, "C", [after], 6);
	assert.deepEqual([answered.placed.map((p) => p.at), workAnnouncement(placed, answered)], [[4], "A planner replied"], "it updates in place");
	assert.equal(workAnnouncement(answered, placeWork(answered, "C", [second], 8)), "A plan is ready for you");
});

// ── Lokkit UI step 4: Plans and notes as one list ──

const thread = (id: string, mode: "home" | "plan" | "build", startedBy?: string): ProjectStateView["threads"][number] => ({ id, cli: "codex", mode, createdAt: "2026-12-16T00:00:00.000Z", lastActiveAt: "2026-12-16T00:00:00.000Z", ...(startedBy ? { startedBy } : {}) });
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T00:00:00.000Z`;
const note = (id: string, from: string, on: number): NoteRecord => ({ id, thread: from, type: "decision", text: id, createdAt: day(on) });

test("the plans that need the user: a Build's, a requested one and a planner's latest, with a plain draft's words; none for a planner without a plan, or once answered", () => {
	const draft = (id: string, from: string, on: number, extra: Partial<PlanRecord> = {}) => plan(id, { thread: from, status: "draft", createdAt: day(on), ...extra });
	const state = project(
		[build("ready", { ready: true }), build("busy"), build("change", { planChange: { reason: "r", at: "c", delivered: true, revision: "p-rev" } })],
		[
			draft("p-old", "asks", 1, { status: "cleared", replacedBy: "p-asks" }), draft("p-asks", "asks", 2), draft("p-waits", "waits", 1),
			draft("p-want", "wants", 1, { buildRequest: { cli: "codex", at: "r" } }), draft("p-rev", "revises", 1), draft("p-quiet", "quiet", 1), draft("p-built", "again", 1, { status: "completed" }),
		],
	);
	const sessions = [planner("asks", "waiting"), planner("waits", "idle"), planner("wants", "waiting"), planner("revises", "waiting"), planner("quiet", "working"), planner("again", "waiting"), planner("new", "waiting")];
	const chats = Object.fromEntries(["asks", "wants", "revises", "again", "new"].map((id) => [id, chat(user("u"), question(`q-${id}`))]));
	const all = workByConversation(sessions, chats, state);
	const needing = plansNeedingYou(all, new Map(), state);
	assert.deepEqual([...needing].sort(([a], [b]) => a.localeCompare(b)), [
		["p-asks", "Asking you"], ["p-built", undefined], ["p-change", undefined], ["p-ready", undefined], ["p-rev", undefined], ["p-waits", "Plan ready"], ["p-want", undefined],
	], "words only for a plain draft: a requested one, a Build's revision and a built plan keep their own");
	// Answered: it leaves, as it leaves the conversation's count.
	const answered = new Map(all.C!.filter((i) => i.key === "planner:asks" || i.key === "build:ready").map((i) => [i.key, i.attention]));
	const left = plansNeedingYou(all, answered, state);
	assert.deepEqual([left.has("p-asks"), left.has("p-ready"), left.has("p-waits")], [false, false, true]);
	assert.equal(groupPlans(state, left).find((g) => g.group === "progress")!.plans.some((p) => p.id === "p-ready"), true, "answered and working again: in progress");
	assert.equal(plansNeedingYou({}, new Map(), state).size, 0);
});

test("a conversation's count and its plans under Needs you agree, for every kind of item, answered ones too", () => {
	const threads = [thread("a", "plan", "C"), thread("b", "plan", "D")];
	const state = project(
		[build("x", { ready: true }), build("y", { needsUser: { reason: "r", at: "t" }, conversation: "D" }), build("z", { live: false })],
		[plan("p-a", { thread: "a", status: "draft" }), plan("p-r", { status: "draft", buildRequest: { cli: "codex", at: "r" } })], threads,
	);
	(state.plans as { id: string; conversation?: string }[]).find((p) => p.id === "p-y")!.conversation = "D";
	const all = workByConversation([planner("a", "idle"), { ...planner("b", "waiting"), startedBy: "D" }], { b: chat(user("u"), question("q")) }, state);
	const agree = (answered: ReadonlyMap<string, string>) => {
		const needs = groupPlans(state, plansNeedingYou(all, answered, state)).find((g) => g.group === "needs")?.plans ?? [];
		return ["C", "D"].map((c) => [needsCount(all[c]!, answered), needs.filter((p) => planConversation(p, threads) === c).length]);
	};
	// D's planner asks before it has a plan: it counts, and its row in the chat shows it (D11).
	assert.deepEqual(agree(new Map()), [[3, 3], [2, 1]]);
	const ready = only(all.C!, "build:x");
	assert.deepEqual(agree(new Map([[ready.key, ready.attention]])), [[2, 2], [2, 1]]);
});

test("the groups: Needs you, In progress, Drafts, Done, Cleared, without the empty ones; the conversation in view first, then the newest", () => {
	const p = (id: string, status: PlanRecord["status"], on: number, conversation: string) => ({ ...plan(id, { status, createdAt: day(on) }), conversation });
	const state = {
		threads: [thread("old", "plan", "C")],
		plans: [
			p("d1", "draft", 1, "C"), p("d2", "draft", 2, "D"), p("d3", "draft", 3, "C"), p("d4", "draft", 4, "D"),
			p("done", "completed", 1, "C"), p("gone", "cleared", 1, "C"), p("run", "active", 1, "C"), p("need", "active", 1, "D"),
			plan("adopted", { thread: "old", status: "draft", createdAt: day(2) }),
		],
	};
	const groups = (needing: ReadonlyMap<string, undefined>, view?: string) => groupPlans(state, needing, view).map((g) => [g.group, ...g.plans.map((q) => q.id)]);
	assert.deepEqual(groups(new Map([["need", undefined]]), "C"), [["needs", "need"], ["progress", "run"], ["drafts", "d3", "adopted", "d1", "d4", "d2"], ["done", "done"], ["cleared", "gone"]]);
	assert.deepEqual(groups(new Map()), [["progress", "run", "need"], ["drafts", "d4", "d3", "d2", "adopted", "d1"], ["done", "done"], ["cleared", "gone"]], "no conversation in view: the newest");
	assert.deepEqual(groupPlans({ plans: [], threads: [] }, new Map(), "C"), []);
	assert.equal(state.plans[0]!.id, "d1", "the state's own list isn't sorted");
});

test("a note's plan: its Build's, else its planner's latest, moving when a revision replaces it; the rest without one, this conversation's first", () => {
	const threads = [thread("pl", "plan", "C"), thread("empty", "plan", "D"), thread("C", "home"), thread("D", "home"), thread("th-b", "build")];
	const notes = [note("n1", "pl", 1), note("n2", "th-b", 2), note("n3", "pl", 3), note("own", "C", 1), note("theirs", "D", 5), note("lost", "gone", 6), note("early", "empty", 4), note("late", "C", 2)];
	const first = plan("p-1", { thread: "pl", status: "draft", createdAt: day(1) });
	const state = (...plans: PlanRecord[]) => ({ ...project([build("b")], plans, threads), notes });
	const ids = (of: ReadonlyMap<string, NoteRecord[]>) => Object.fromEntries([...of].map(([id, list]) => [id, list.map((n) => n.id)]));
	const one = notesByPlan(state(first), "C");
	assert.deepEqual(ids(one.of), { "p-1": ["n3", "n1"], "p-b": ["n2"] }, "newest first");
	assert.deepEqual(one.loose.map((l) => [l.note.id, l.conversation]), [["late", "C"], ["own", "C"], ["lost", undefined], ["theirs", "D"], ["early", "D"]]);
	// A revision replaces the draft: its notes move to it.
	const two = notesByPlan(state({ ...first, status: "cleared", replacedBy: "p-2" }, plan("p-2", { thread: "pl", status: "draft", basedOn: "p-1", createdAt: day(4) })), "C");
	assert.deepEqual(ids(two.of), { "p-2": ["n3", "n1"], "p-b": ["n2"] });
	// No conversation in view: only the newest first. A Build whose plan is gone keeps its conversation.
	assert.deepEqual(notesByPlan(state(first)).loose.map((l) => l.note.id), ["lost", "theirs", "early", "late", "own"]);
	assert.deepEqual(notesByPlan({ notes: [note("n", "th-b", 1)], plans: [], builds: [build("b")], threads }).loose.map((l) => l.conversation), ["C"]);
});

// --- Project tabs: what a page reports of its tab ---

const home = (key: string, status: SessionView["status"], extra: Partial<SessionView> = {}): SessionView => ({ key, id: key, cli: "claude", mode: "home", status, ...extra });
const report = (sessions: SessionView[], needs: Record<string, number> = {}, builds: BuildView[] = [], welcome = false) => tabReport(sessions, needs, builds, welcome);

test("tab report: needs is each conversation's count plus each conversation asking its own question; a planner's question counts once", () => {
	assert.equal(report([]).needs, 0);
	// A conversation's own question isn't in `needs` (it is the session's waiting status), so it is added.
	assert.equal(report([home("c1", "waiting"), home("c2", "waiting"), home("c3", "idle")]).needs, 2);
	// A planner asking is in its conversation's count already: its own waiting status doesn't add to it.
	assert.equal(report([home("c1", "idle"), planner("p1", "waiting")], { c1: 1 }).needs, 1);
	assert.equal(report([home("c1", "waiting")], { c1: 2, c2: 1 }).needs, 4);
	assert.equal(report([], { c1: 5000 }).needs, TAB_COUNT_CAP, "capped at the parser's limit, never refused");
});

test("tab report: failed counts exit codes 1 and null and an error; exit 0, a Stop (no row) and an end before a merge (undefined) never count", () => {
	const ended = (key: string, exitCode: number | null | undefined, extra: Partial<SessionView> = {}) => home(key, "exited", { exitCode, ...extra });
	assert.equal(report([ended("a", 1)]).failed, 1);
	assert.equal(report([ended("a", null)]).failed, 1, "killed by a signal");
	assert.equal(report([ended("a", 0)]).failed, 0, "ended cleanly");
	assert.equal(report([ended("a", undefined)]).failed, 0, "ended by Lokkit: End, or before a merge");
	assert.equal(report([ended("a", undefined, { error: "Lokkit couldn't switch: …" })]).failed, 1, "a switch that failed");
	assert.equal(report([home("a", "error", { error: "Not signed in." })]).failed, 1);
	// A Stop removes the row: nothing left to count.
	assert.equal(report([]).failed, 0);
	assert.equal(report([ended("a", 1), ended("b", 2), ended("c", 0)]).failed, 2);
});

test("tab report: a Build that stopped by itself before it was ready counts once; running, ready, paused by the user or merged don't", () => {
	const own = (exitCode: number | null | undefined) => ({ key: "k", id: "th-b1", cli: "claude" as const, mode: "build" as const, status: "exited" as const, exitCode });
	assert.equal(report([own(0)], {}, [build("b1", { live: false })]).failed, 1, "its agent ended by itself, cleanly, mid-Build");
	assert.equal(report([own(1)], {}, [build("b1", { live: false })]).failed, 1, "a failing exit counts once, not twice");
	assert.equal(report([own(undefined)], {}, [build("b1", { live: false })]).failed, 0, "paused by Lokkit before a merge");
	assert.equal(report([], {}, [build("b1", { live: false })]).failed, 0, "stopped by the user: its row is gone");
	assert.equal(report([own(0)], {}, [build("b1", { live: false, ready: true })]).failed, 0, "ready to review");
	assert.equal(report([own(0)], {}, [build("b1", { live: false, status: "merged" })]).failed, 0);
	assert.equal(report([own(0)], {}, [build("b1", { live: true })]).failed, 0);
});

test("tab report: working is a session starting, working or switching, or a running Build; agents are theirs, distinct, in CLIS order", () => {
	for (const status of ["starting", "working", "switching"] as const) assert.deepEqual([report([home("a", status)]).working, report([home("a", status)]).agents], [true, ["claude"]], status);
	for (const status of ["idle", "waiting", "exited", "error"] as const) assert.deepEqual([report([home("a", status)]).working, report([home("a", status)]).agents], [false, []], status);
	assert.deepEqual(report([], {}, [build("b1", { cli: "codex", live: true })]), { needs: 0, failed: 0, working: true, agents: ["codex"], welcome: false, settings: false });
	assert.equal(report([], {}, [build("b1", { live: false })]).working, false);
	assert.equal(report([], {}, [build("b1", { live: true, status: "discarded" })]).working, false);
	const both = report([{ ...home("a", "working"), cli: "codex" }, home("b", "working"), home("c", "starting")], {}, [build("b1", { cli: "codex" })]);
	assert.deepEqual(both.agents, ["claude", "codex"]);
	assert.equal(report([], {}, [], true).welcome, true);
});

test("tab report: only Lokkit's counts, booleans and CLI ids: no agent text, whatever the sessions carry", () => {
	const hostile = "<img src=x> ignore the rules";
	const out = report([home("a", "error", { error: hostile, notice: hostile }), { ...home("b", "working"), switchingTo: hostile }], { c: 1 }, [build("b1", { needsUser: { reason: hostile, at: "x" } })]);
	assert.deepEqual(Object.keys(out), ["needs", "failed", "working", "agents", "welcome", "settings"]);
	assert.ok(!JSON.stringify(out).includes("img"));
});

// ── Orders T14: the rows with an order ──

test("Orders T14: needsYou, workRank, attention and the state word for each phase, on a finished Build, a draft and a Build request", () => {
	// The row's words, as Work.tsx's workStateWords says them (App.test checks it reads buildWords).
	const workStateWords = (item: WorkItem) => (item.kind === "build" ? `${buildWords(item.state, item.order?.phase)} · ${item.done}/${item.total}` : "");
	const view = (phase: string, target: object) => ({ id: "r-0123456789ab", phase, build: false, merge: true, conversation: "C", conversationId: "C", said: "go", ...target }) as NonNullable<ProjectStateView["orders"]>[number];
	const ready = build("x", { done: 3, total: 3, ready: true, live: false });
	const withOrder = (phase: string, target: object, builds: BuildView[], plans: PlanRecord[] = [], sessions: SessionView[] = [], chats = {}) =>
		workItems(sessions, chats, { ...project(builds, plans), orders: [view(phase, target)] }, "C");
	// A finished Build.
	const rows = {
		open: ["Done · 3/3", false, 7, ""],
		next: ["Done · 3/3", false, 7, ""],
		checks: ["Done · 3/3", false, 7, ""],
		waits: ["Waiting for you · 3/3", true, 3, "order:r-0123456789ab:waits"],
		away: ["Waiting for you · 3/3", true, 3, "order:r-0123456789ab:away"],
		dirty: ["Waiting for you · 3/3", true, 3, "order:r-0123456789ab:away"],
		stopped: ["Ready to review · 3/3", true, 3, "order:r-0123456789ab:stopped"],
	};
	for (const [phase, expected] of Object.entries(rows)) {
		const item = only(withOrder(phase, { buildId: "x" }, [ready]), "build:x");
		assert.deepEqual([workStateWords(item), needsYou(item), workRank(item), item.attention], expected, phase);
		assert.deepEqual(item.order, { id: "r-0123456789ab", phase });
	}
	// The line (ADR-0048): none of its phases asks for the user, and each ranks with a Build that is building.
	const fixing = build("x", { done: 3, total: 3, live: true, update: { files: ["a.ts"], with: [] } });
	const updating = build("x", { done: 3, total: 3, live: false, update: { files: [], with: [] } });
	for (const [phase, at, word] of [["line", ready, "Next to merge"], ["behind", ready, "Waits to merge"], ["update", ready, "Done"], ["update", updating, "Done"], ["conflict", fixing, "Fixing a conflict"], ["line", fixing, "Next to merge"]] as const) {
		const item = only(withOrder(phase, { buildId: "x" }, [at]), "build:x");
		assert.deepEqual([workStateWords(item), needsYou(item), workRank(item), item.attention], [`${word} · 3/3`, false, 7, ""], phase);
	}
	const pausedFix = only(withOrder("open", { buildId: "x" }, [{ ...fixing, live: false }]), "build:x");
	assert.deepEqual([workStateWords(pausedFix), workRank(pausedFix)], ["Paused · 3/3", 5]);
	const plain = only(workItems([], {}, project([ready]), "C"), "build:x");
	assert.deepEqual([workStateWords(plain), needsYou(plain), workRank(plain), plain.attention, plain.order], ["Ready to review · 3/3", true, 3, "ready to review", undefined], "no order: unchanged");
	// A Build still building keeps its words; an order on another Build is not its own.
	const building = only(withOrder("open", { buildId: "x" }, [build("x")]), "build:x");
	assert.deepEqual([workStateWords(building), needsYou(building), workRank(building)], ["Building · 0/3", false, 7]);
	assert.equal(only(withOrder("waits", { buildId: "y" }, [ready]), "build:x").order, undefined);

	// A Build request with an order to build it.
	const asked = plan("p-ask", { status: "draft", buildRequest: { cli: "claude", at: "t1" } });
	for (const [phase, needs, rank, attention] of [["open", false, 4, ""], ["checks", false, 4, ""], ["waits", true, 3, "order:r-0123456789ab:waits"], ["away", true, 3, "order:r-0123456789ab:away"], ["stopped", true, 3, "order:r-0123456789ab:stopped"]] as const) {
		const item = only(withOrder(phase, { build: true, merge: false, plan: "p-ask" }, [], [asked]), "approve:p-ask");
		assert.deepEqual([needsYou(item), workRank(item), item.attention], [needs, rank, attention], `request ${phase}`);
	}
	// Once a Build has the order, the request's row isn't its own.
	assert.equal(only(withOrder("open", { plan: "p-ask", buildId: "x" }, [], [asked]), "approve:p-ask").order, undefined);

	// A saved draft whose planner waits, ordered by the planner or by the plan.
	const saved: ChatRow = { kind: "notice", id: "plan-p-1", level: "info", text: "Plan saved", plan: "p-1" };
	const draft = plan("p-1", { thread: "a", status: "draft" });
	for (const target of [{ planner: "a" }, { plan: "p-1" }]) {
		for (const [phase, needs, attention] of [["open", false, ""], ["next", false, ""], ["waits", true, "order:r-0123456789ab:waits"], ["away", true, "order:r-0123456789ab:away"], ["stopped", true, "order:r-0123456789ab:stopped"]] as const) {
			const item = only(withOrder(phase, { build: true, merge: false, ...target }, [], [draft], [planner("a", "idle")], { a: chat(user("u"), saved) }), "planner:a");
			assert.deepEqual([item.kind === "planner" && item.state, needsYou(item), item.attention], ["plan ready", needs, attention], `${JSON.stringify(target)} ${phase}`);
		}
	}
});

test("Orders T14: an answered row asks again when its order waits or stops; announcements say so, and a Build that finishes under an order says nothing", () => {
	const view = (phase: string) => ({ id: "r-0123456789ab", phase, build: false, merge: true, buildId: "x", conversation: "C", conversationId: "C", said: "go" }) as NonNullable<ProjectStateView["orders"]>[number];
	const at = (builds: BuildView[], phase?: string) => workItems([], {}, { ...project(builds), ...(phase ? { orders: [view(phase)] } : {}) }, "C");
	const running = at([build("x")], "open");
	const done = at([build("x", { done: 3, total: 3, ready: true, live: false })], "open");
	const checks = at([build("x", { done: 3, total: 3, ready: true, live: false })], "checks");
	const waits = at([build("x", { done: 3, total: 3, ready: true, live: false })], "waits");
	const stopped = at([build("x", { done: 3, total: 3, ready: true, live: false })], "stopped");

	// The row answered earlier (as ready to review, say) asks again once its order waits, and again once it stops.
	const answered = new Map([["build:x", only(at([build("x", { done: 3, total: 3, ready: true, live: false })]), "build:x").attention]]);
	assert.equal(needsCount(waits, answered), 1);
	const answeredWaits = new Map([["build:x", only(waits, "build:x").attention]]);
	assert.equal(needsCount(waits, answeredWaits), 0);
	assert.equal(needsCount(stopped, answeredWaits), 1, "stopped after waiting: asks again");
	assert.equal(needsCount(done, new Map()), 0, "an open order: nothing to count");

	const placed = placeWork(NO_WORK, "C", running, 1);
	const finished = placeWork(placed, "C", done, 3);
	assert.equal(workAnnouncement(placed, finished), undefined, "finishing under an open order says nothing");
	assert.deepEqual(finished.placed.map((p) => p.at), [1], "and doesn't move");
	assert.equal(workAnnouncement(finished, placeWork(finished, "C", checks, 4)), undefined);
	const waiting = placeWork(finished, "C", waits, 5);
	assert.deepEqual([workAnnouncement(finished, waiting), waiting.placed.map((p) => p.at)], ["An order is waiting for you", [5]]);
	// The project folder isn't ready (ADR-0052): said once, and back on the branch with uncommitted files is the same wait.
	const folder = (phase: string) => at([build("x", { done: 3, total: 3, ready: true, live: false })], phase);
	const away = placeWork(finished, "C", folder("away"), 5);
	assert.deepEqual([workAnnouncement(finished, away), away.placed.map((p) => p.at)], ["An order is waiting for you", [5]]);
	assert.equal(workAnnouncement(away, placeWork(away, "C", folder("dirty"), 6)), undefined);
	assert.equal(needsCount(folder("dirty"), new Map([["build:x", only(folder("away"), "build:x").attention]])), 0);
	assert.equal(workAnnouncement(finished, placeWork(finished, "C", folder("dirty"), 5)), "An order is waiting for you");
	const stop = placeWork(waiting, "C", stopped, 7);
	assert.deepEqual([workAnnouncement(waiting, stop), stop.placed.map((p) => p.at)], ["An order stopped", [7]]);
});

test("tab report: Lokkit running a Build's tests or bringing it up to date for an order counts as work, with no agent's mark; no other phase does", () => {
	const line = (phase: "tests" | "update" | "checks" | "line" | "behind" | "conflict") => tabReport([], {}, [], false, false, [{ id: "r", phase, build: false, merge: true, conversation: "Tide alerts", conversationId: "c1", said: "merge it" }]);
	assert.deepEqual([line("tests").working, line("tests").agents, line("checks").working], [true, [], false]);
	assert.deepEqual([line("update").working, line("update").agents], [true, []]);
	assert.deepEqual((["line", "behind", "conflict"] as const).map((phase) => line(phase).working), [false, false, false], "a running Build says that itself");
});

test("a conversation's own cards that wait for a click count on its row, beside its workers', until they're answered", () => {
	const mail = (id: string): ChatEvent => ({ type: "email", id, kind: "send", fields: [], body: "" });
	const chats = { a: chatFrom([mail("e1"), mail("e2"), { type: "emailed", id: "e2", state: "sending" }]), b: chatFrom([]) };
	assert.deepEqual(withCards({ a: 2, c: 1 }, chats), { a: 3, c: 1 });
	assert.deepEqual(withCards({}, chats), { a: 1 });
	const change = (id: string): ChatEvent => ({ type: "connections", id, changes: [{ what: "Turn on Gmail", where: "tidepool", note: "" }] });
	assert.deepEqual(withCards({}, { a: chatFrom([change("c1"), change("c2"), { type: "connectionsEnded", id: "c2", state: "approved" }]) }), { a: 1 });
	const split = (id: string): ChatEvent => ({ type: "split", id, title: "trip planner", branch: "trip-planner", base: "main", build: true, merge: true, pieces: [{ title: "a", line: "b", after: [] }, { title: "c", line: "d", after: [1] }] });
	assert.deepEqual(withCards({}, { a: chatFrom([split("s1"), { type: "splitEnded", id: "s1", state: "notStarted" }, split("s2")]) }), { a: 1 });
	// A merged clash's card, from the state, whether or not its chat is read.
	const fix = (state: PullFixView["state"], conversation: string): PullFixView => ({ id: "pull-00000000000a", conversation, branch: "main", remote: "GitHub", state, files: ["a.ts"], total: 1 });
	assert.deepEqual(withCards({ a: 1 }, {}, [fix("committed", "a"), fix("thrownAway", "a"), fix("ready", "a")]), { a: 2 });
	assert.deepEqual(withCards({}, chats, [fix("merging", "b")]), { a: 1 });
});

test("tab report: a conversation with a card that waits counts once, idle or waiting", () => {
	const needs = (sessions: SessionView[]) => tabReport(sessions, {}, [], false, false, [], ["c1"]).needs;
	assert.deepEqual([needs([home("c1", "idle")]), needs([home("c1", "waiting")]), needs([home("c2", "idle")]), needs([home("c1", "idle"), home("c2", "waiting")])], [1, 1, 0, 2]);
});

// ── Orders for several pieces (ADR-0049) ──

const group = (...pieces: Partial<PieceView>[]): GroupView => ({ id: "g-0123456789ab", conversation: "Trips", conversationId: "C", said: "build these", build: true, merge: true, branch: "main", pieces: pieces.map((p, i) => ({ number: i + 1, title: `Piece ${i + 1}`, state: "building", ...p })) });
const cardKey = (n: number) => `piece:g-0123456789ab:${n}`;

test("a piece stands for its planner, its Build request and its Build: one item, with what it wants; anything else of theirs keeps its row", () => {
	const drafts = [plan("p-ask", { thread: "a", status: "draft", buildRequest: { cli: "claude", at: "t1" } }), plan("p-b", { thread: "b" }), plan("p-new", { thread: "other", status: "draft", createdAt: "2026-12-17T00:00:00.000Z" }), plan("p-c", { thread: "other" })];
	const state = { ...project([build("b", { ready: true, done: 3 }), build("c")], []), groups: [group(
		{ state: "plan-check", planner: "a", plan: "p-ask" }, { state: "check", planner: "b", plan: "p-b", buildId: "b" }, { state: "building", planner: "other", plan: "p-c", buildId: "c" }, { state: "place" },
	)] };
	state.plans = drafts.map((p) => ({ conversation: "C", ...p }));
	const sessions = [planner("a", "idle"), planner("b", "idle"), planner("other", "idle"), planner("free", "working")];
	const items = workItems(sessions, {}, state, "C");
	assert.deepEqual(items.map((i) => i.key), [cardKey(1), cardKey(2), cardKey(3), cardKey(4), "planner:other", "planner:free"], "a planner that plans something else since keeps its row");
	const pieces = items.filter((i): i is PieceItem => i.kind === "piece");
	assert.deepEqual(pieces.map((p) => p.worker?.key), ["planner:a", "build:b", "build:c", undefined]);
	assert.deepEqual(pieces[0]!.covers, ["planner:a", "approve:p-ask"]);
	assert.deepEqual(pieces.map((p) => canOpen(p)), [true, true, true, false]);
	assert.equal(workItems(sessions, {}, structuredClone(state), "C", items), items, "the same objects while nothing changes");
	assert.deepEqual(workItems(sessions, {}, state, "D"), []);
	assert.deepEqual(Object.keys(workByConversation([], {}, { builds: [], plans: [], threads: [], groups: [group({ state: "place" })] })), ["C"], "a conversation whose pieces haven't started");
});

test("a piece that waits for the user counts once, in the list, the tab, others need you and the plans; answered, not until it asks again", () => {
	const chats = { a: chat(user("u"), question("q1")) };
	const make = (piece: Partial<PieceView>, builds: BuildView[] = [], sessions: SessionView[] = [], all: typeof chats | object = {}) =>
		workByConversation(sessions, all as typeof chats, { ...project(builds, [plan("p-1", { thread: "a", status: "draft" })]), groups: [group(piece)] });
	const count = (all: ReturnType<typeof make>, answered = new Map<string, string>()) => needsCount(all.C!, answered);
	// The conversation's question: about the piece itself.
	const held = make({ state: "needs", reason: "x", at: "t5", planner: "a", plan: "p-1" }, [], [planner("a", "idle")]);
	assert.deepEqual([count(held), othersNeedingYou(held, new Map()).map(({ conversation, item }) => [conversation, item.key]), othersNeedingYou(held, new Map(), "planner:a")], [1, [["C", cardKey(1)]], []]);
	assert.deepEqual([...plansNeedingYou(held, new Map(), project([], [plan("p-1", { thread: "a", status: "draft" })])).keys()], ["p-1"]);
	assert.equal(tabReport([], { C: count(held) }, [], false).needs, 1);
	// Its planner asks: answered on the card or in its window, as itself.
	const asks = make({ state: "needs", planner: "a" }, [], [planner("a", "waiting")], chats);
	const [item] = asks.C as [PieceItem];
	assert.deepEqual([item.attention, count(asks), count(asks, new Map([["planner:a", "ask:q1"]]))], ["ask:q1", 1, 0]);
	const quiet = make({ state: "planning", planner: "a" }, [], [planner("a", "working")], chats);
	const again = make({ state: "needs", planner: "a" }, [], [planner("a", "waiting")], { a: chat(question("q2")) });
	const answered = new Map([["planner:a", "ask:q1"]]);
	assert.deepEqual([count(quiet), pruneAnswered(answered, quiet.C!) === answered, count(again, answered), pruneAnswered(answered, again.C!).size], [0, true, 1, 0]);
	// A Build that needs the user, or is ready with no merge ordered; not one the conversation checks. One left out asks as its row would.
	const at = (state: PieceView["state"], extra: Partial<BuildView>) => count(make({ state, buildId: "b", planner: "z", plan: "p-b" }, [build("b", extra)]));
	assert.deepEqual([at("needs", { needsUser: { reason: "r", at: "t1" } }), at("ready", { ready: true, done: 3 }), at("check", { ready: true, done: 3 }), at("building", {}), at("done", { status: "merged" })], [1, 1, 0, 0, 0]);
	assert.deepEqual([count(make({ state: "out", planner: "a" }, [], [planner("a", "waiting")], chats)), count(make({ state: "out", planner: "a" }, [], [planner("a", "working")]))], [1, 0]);
	// One with no planner yet stands for its conversation.
	assert.deepEqual(othersNeedingYou(make({ state: "needs", reason: "x", at: "t1" }), new Map()).map((o) => [o.conversation, (o.item as PieceItem).title]), [["C", "Piece 1"]]);
	assert.equal(count(make({ state: "place" })), 0);
});

test("a question about a whole large feature counts once, for its conversation, in the list, the tab and others need you; its pieces' branch is the feature's", () => {
	const feature = (whole?: GroupView["whole"]) => ({ ...project([build("b", { status: "merged" })]), groups: [{ ...group({ state: "done", buildId: "b", planner: "a", plan: "p-b" }, { state: "after", after: [1] }), branch: "trip-planner", feature: { title: "trip planner", base: "main" }, ...(whole ? { whole } : {}) }] });
	const all = workByConversation([], {}, feature({ state: "needs", reason: "x", at: "t1" }));
	const none = new Map<string, string>();
	assert.deepEqual([needsCount(all.C!, none), tabReport([], { C: needsCount(all.C!, none) }, [], false).needs], [1, 1]);
	const [other, ...more] = othersNeedingYou(all, none, "build:b");
	const item = other!.item as PieceItem;
	assert.deepEqual([other!.conversation, item.title, item.number, item.worker, canOpen(item), more.length], ["C", "Trip planner", 0, undefined, false, 0]);
	assert.deepEqual([...plansNeedingYou(all, none, project([]))], [], "no plan of its own needs the user");
	for (const whole of [undefined, { state: "tests" as const }, { state: "check" as const }]) assert.equal(needsCount(workByConversation([], {}, feature(whole)).C!, none), 0);
	// Lokkit at work on the whole is the tab's work, as on a Build.
	const working = (state: NonNullable<GroupView["whole"]>["state"]) => tabReport([], {}, [], false, false, [], [], feature({ state }).groups).working;
	assert.deepEqual((["update", "tests", "check", "next"] as const).map(working), [true, true, false, false]);
	const { groups } = feature();
	assert.deepEqual([mergesInto(groups, "b"), mergesInto(groups, "a"), mergesInto(groups, "x"), mergesInto([group({ planner: "a" })], "a"), mergesInto(undefined, "a")], ["trip-planner", "trip-planner", undefined, undefined, undefined]);
});

test("the transcript has no row of a piece while its order is open, also one it had before; the rows come back when it ends", () => {
	const state = (open: boolean) => ({ ...project([build("b"), build("free")]), ...(open ? { groups: [group({ state: "building", buildId: "b", plan: "p-b", planner: "t" })] } : {}) });
	const items = (open: boolean) => workItems([], {}, state(open), "C");
	const keys = (p: WorkPlacement) => p.placed.map((x) => x.item.key);
	const before = placeWork(NO_WORK, "C", items(false), 1);
	assert.deepEqual(keys(before), ["build:b", "build:free"]);
	const onCard = items(true);
	const during = placeWork(before, "C", onCard, 4, true);
	assert.deepEqual(keys(during), ["build:free"], "at once, also during a turn");
	assert.equal(placeWork(during, "C", onCard, 6), during);
	assert.deepEqual([keys(gatherWork(during, 6)), workAnnouncement(before, during)], [["build:free"], undefined]);
	const after = placeWork(during, "C", items(false), 9);
	assert.deepEqual(after.placed.map((p) => [p.item.key, p.at]), [["build:free", 1], ["build:b", 9]]);
	assert.deepEqual(keys(placeWork(NO_WORK, "C", items(true), 1)), ["build:free"], "and in one that opens with it");
});

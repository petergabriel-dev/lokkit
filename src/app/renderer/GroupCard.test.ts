// ADR-0049 (GroupCard.md): each state's mark, words and line, the head and the folded summary, what a piece asks, the
// order line, what the screen reader hears, and the card's CSS. test/ui/composer/groups.js has focus, typing and layout.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MAX_HOLD_ANSWER, type GroupView, type PieceState, type PieceView } from "../main/policy.ts";
import { iconWords, render as draw } from "./render.ts";
import type { PieceItem, WorkerItem } from "./work.ts";

const { finishedWord, GroupCard, groupNews, groupProgress, groupStates, groupSummary, orderLine, pieceMark, pieceUnder, pieceWords } = await import("./GroupCard.tsx");
const { MAX_ANSWER, ReplyBox } = await import("./Work.tsx");
const render: typeof draw = (component, props) => iconWords(draw(component, props));
const noop = () => {};
const ok = async () => undefined;

const piece = (number: number, state: PieceState, extra: Partial<PieceView> = {}): PieceView => ({ number, title: `Piece ${number}`, state, ...extra });
const group = (pieces: PieceView[], extra: Partial<GroupView> = {}): GroupView => ({ id: "g-0123456789ab", conversation: "Version 2.5", conversationId: "c1", said: "build all <b>three</b>", build: true, merge: true, branch: "main", pieces, ...extra });
const buildItem = (extra: Partial<Extract<WorkerItem, { kind: "build" }>> = {}): WorkerItem => ({ kind: "build", key: "build:b1", build: "b1", thread: "t1", title: "T", state: "", done: 4, total: 6, attention: "", ...extra });
const plannerItem = (extra: Partial<Extract<WorkerItem, { kind: "planner" }>> = {}): WorkerItem => ({ kind: "planner", key: "planner:s1", session: "s1", saved: true, label: "Plan it", state: "planning", questions: [], attention: "", ...extra });
const item = (p: PieceView, worker?: WorkerItem): PieceItem => ({ kind: "piece", key: `piece:g:${p.number}`, group: "g-0123456789ab", number: p.number, title: p.title, state: p.state, covers: [], attention: "", ...(worker ? { worker } : {}) });
const card = (view: GroupView, workers: Record<number, WorkerItem> = {}, folded = false) => render(GroupCard, {
	group: view, items: view.pieces.map((p) => item(p, workers[p.number])), folded, onFold: noop, onOpen: noop, onAnswer: ok, onRetry: ok, onCancel: ok, onGone: noop,
	asks: () => ({ onOpen: noop, onReply: ok, onApproveRevision: noop, onDismiss: noop, onAnswer: noop }),
});
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
/** Each row: its name, its mark, whether it opens, and what is under it. */
const rows = (html: string) => [...html.matchAll(/<li data-piece="(\d+)" data-state="([a-z-]+)">(.*?)<\/li>/g)].map(([, , , body]) => ({
	name: body!.match(/aria-label="([^"]*)"/)![1], mark: body!.match(/class="group-mark" aria-hidden="true">([^<]*)</)![1], opens: body!.includes("[maximize-2]") && !body!.includes('aria-disabled="true"'),
	under: body!.match(/<div class="group-under">(.*)<\/div>$/)?.[1],
}));

test("every state: its mark, its words and the line under it, exactly as GroupCard.md's table says", () => {
	const table: [PieceView, string, string, string?][] = [
		[piece(1, "place"), "1", "Starts when another is done"],
		[piece(1, "planning"), "1", "Planning…"],
		[piece(1, "plan-check"), "loader-circle", "Checking the plan"],
		[piece(1, "building", { done: 4, total: 6 }), "1", "Building · 4/6"],
		[piece(1, "paused"), "1", "Paused", "Open it to go on."],
		[piece(1, "next"), "clock", "Next to merge"],
		[piece(1, "behind"), "clock", "Waits to merge"],
		[piece(1, "update"), "loader-circle", "Bringing it up to date"],
		[piece(1, "conflict", { with: ["Smoother map zoom"], files: ["src/map.ts"] }), "loader-circle", "Fixing a conflict", "With Smoother map zoom, in src/map.ts"],
		[piece(1, "fixing"), "loader-circle", "Fixing it"],
		[piece(1, "check"), "loader-circle", "Being checked"],
		[piece(1, "tests", { with: ["Smoother map zoom"] }), "loader-circle", "Running the tests", "Together with Smoother map zoom, which is already on main"],
		[piece(1, "ready"), "circle-alert", "Ready to review"],
		[piece(1, "needs"), "circle-alert", "Needs you"],
		[piece(1, "done"), "check", "Merged"],
		[piece(1, "out"), "1", "Left out"],
	];
	for (const [view, mark, words, under] of table) {
		const g = group([view, piece(2, "planning")]);
		assert.deepEqual([pieceMark(g, view) ?? `${view.number}`, pieceWords(g, view), pieceUnder(g, view)], [mark, words, under], view.state);
		const row = rows(card(g, { 1: buildItem() }))[0]!;
		assert.deepEqual([row.name, row.mark], [`Piece 1, ${words}`, mark === "1" ? "1" : `[${mark}]`], view.state);
		if (under) assert.equal(row.under, `<p class="group-note">${under}</p>`);
	}
	const g = group([]);
	assert.deepEqual([{}, { with: [], files: ["a.ts"] }, { with: ["A", "B"], files: ["a.ts", "b.ts", "c.ts"] }].map((x) => pieceUnder(g, piece(1, "conflict", x))), [undefined, "In a.ts", "With A and 1 more, in a.ts and 2 more"]);
	assert.deepEqual([[], ["A", "B"], ["A", "B", "C"]].map((x) => pieceUnder(g, piece(1, "tests", { with: x }))), [undefined, "Together with A and B, which are already on main", "Together with A and 2 more, which are already on main"]);
	assert.equal(pieceMark(group([], { waits: true }), piece(1, "plan-check")), "clock", "nobody checks it while the conversation is closed");
	assert.deepEqual([{}, { merge: false }, { build: false, merge: false }].map((x) => finishedWord(group([], x))), ["Merged", "Built", "Planned"]);
});

test("the head counts by what was ordered, without the pieces left out; a piece that hasn't started can't be opened", () => {
	const pieces = [piece(1, "done"), piece(2, "ready", { done: 3, total: 3 }), piece(3, "building", { done: 1, total: 3 }), piece(4, "out"), piece(5, "place")];
	assert.deepEqual([{}, { merge: false }, { build: false, merge: false }].map((x) => groupProgress(group(pieces, x))), ["1 of 4 merged", "2 of 4 built", "1 of 4 planned"]);
	const html = card(group(pieces), { 3: buildItem() });
	assert.match(html, /<div class="group-card" role="group" aria-labelledby="([^"]+)" data-needs="true"><div class="group-head"><span id="\1" class="group-title">5 separate features<\/span><span class="group-progress">1 of 4 merged<\/span><button type="button" aria-expanded="true"/);
	assert.deepEqual(rows(html).map((r) => r.opens), [false, false, true, false, false]);
	assert.equal(html.match(/class="task-bar"/g)?.length, 1, "only the piece that is building");
	assert.match(html, /<span class="visually-hidden" aria-live="polite"><\/span>/, "nothing is said for what was already so");
	assert.doesNotMatch(html, /style=/);
});

test("folded: the head, one summary, every piece that needs the user, and the order line only while none does", () => {
	const pieces = [piece(1, "done"), piece(2, "tests"), piece(3, "building"), piece(4, "building"), piece(5, "planning"), piece(6, "ready"), piece(7, "paused"), piece(8, "place")];
	const folded = card(group(pieces), {}, true);
	assert.equal(groupSummary(group(pieces)), "Piece 2: running the tests · 2 building · 1 planning · 1 to review · 1 paused · 1 waiting");
	assert.match(folded, /<p class="group-summary">Piece 2: running the tests · 2 building[^<]*<\/p>/);
	assert.deepEqual([rows(folded).length, /aria-expanded="false"[^>]*>\[chevron-down\] Show all 8</.test(folded), folded.includes("Cancel order")], [0, true, true]);
	const asks = card(group([...pieces.slice(0, 2), piece(3, "needs", { reason: "It stopped", at: "t" })]), {}, true);
	assert.deepEqual([rows(asks).map((r) => r.name), asks.includes("Cancel order")], [["Piece 3, Needs you"], false]);
	// The one Lokkit is on first; the others of those states are waiting. Nothing to say, no line.
	assert.equal(groupSummary(group([piece(1, "next"), piece(2, "check"), piece(3, "behind"), piece(4, "plan-check")])), "Piece 2: being checked · 3 waiting");
	assert.equal(groupSummary(group([piece(1, "done"), piece(2, "needs"), piece(3, "out")])), "");
	assert.doesNotMatch(card(group([piece(1, "done"), piece(2, "out")]), {}, true), /group-summary/);
});

test("needs you: the conversation's question, a hold's reason with Try again, and what the piece's own planner or Build asks", () => {
	const under = (view: Partial<PieceView>, worker?: WorkerItem) => rows(card(group([piece(1, "needs", view)]), worker ? { 1: worker } : {}))[0]!.under ?? "";
	const asked = under({ at: "t", reason: "Two plans disagree", question: "Which <b>clock</b>?", options: [{ label: "UTC", note: "As the log does" }, { label: "Local" }] });
	assert.match(asked, /<span class="chat-question-text">Which &lt;b&gt;clock&lt;\/b&gt;\?<\/span>/);
	assert.match(asked, /<span class="chat-question-label">UTC<\/span><span class="chat-question-description">As the log does<\/span>/);
	assert.deepEqual([buttons(asked), asked.match(/type="radio"/g)?.length, asked.includes("Two plans disagree")], [["Submit", "Reply in your own words"], 2, false]);
	const open = under({ at: "t", reason: "R", question: "Which clock?" });
	assert.deepEqual([buttons(open), open.includes('<p class="group-why">Which clock?</p>')], [["Reply in your own words"], true]);
	const held = under({ at: "t", reason: "The tests failed" });
	assert.deepEqual([buttons(held), held.includes('<p class="group-why">The tests failed.</p>')], [["Try again", "Reply in your own words"], true]);
	// Its own Build: the reason and Reply; a plan change with its three buttons.
	const stuck = under({}, buildItem({ state: "needs you", reason: "Which <i>colour</i>" }));
	assert.match(stuck, /<p class="group-why">Which &lt;i&gt;colour&lt;\/i&gt;\.<\/p>/);
	assert.deepEqual(buttons(stuck), ["[reply] Reply"]);
	assert.deepEqual(buttons(under({}, buildItem({ state: "plan change", reason: "Wrong", revision: "p2" }))), ["Approve revision…", "Show changes", "Dismiss", "[reply] Reply"]);
	// Its own planner: the question card, or the last lines of a turn that ended without a plan.
	const q = { kind: "question" as const, id: "q1", questions: [{ question: "Which cap?", header: "Cap", options: [{ label: "Three", description: "" }], multiSelect: false }] };
	assert.deepEqual(buttons(under({}, plannerItem({ state: "asking", questions: [q] }))), ["Submit", "Reply in your own words"]);
	const replied = under({}, plannerItem({ state: "replied", preview: "What <b>next</b>?" }));
	assert.match(replied, /<p class="work-preview">What &lt;b&gt;next&lt;\/b&gt;\?<\/p>/);
	assert.deepEqual(buttons(replied), ["[reply] Reply"]);
	assert.doesNotMatch([asked, open, held, stuck, replied].join(""), /<(a|b|i)[ >]/, "plain text only");
	// The user's own words: the limit is the server's.
	assert.equal(MAX_ANSWER, MAX_HOLD_ANSWER);
	const box = render(ReplyBox, { kind: "Piece", title: "Quiet <hours>", onSend: ok, onClose: noop });
	assert.match(box, />Your answer about Quiet &lt;hours&gt;<\/label>/);
	assert.deepEqual(buttons(box), ["Send", "Cancel"]);
});

test("the order line: what was ordered, a closed conversation, a folder that isn't ready, and the message in its title and description", () => {
	const line = (extra: Partial<GroupView>) => {
		const html = card(group([piece(1, "planning"), piece(2, "place")], extra)).match(/<div class="order">.*$/)![0];
		return [html.match(/\[([a-z-]+)\]/)![1], html.match(/class="order-words">([^<]*)</)![1], html.includes('data-attention="true"'), buttons(html)];
	};
	assert.deepEqual(line({}), ["git-merge", "One at a time into main, as each is ready", false, ["Cancel order"]]);
	assert.deepEqual(line({ merge: false }), ["git-merge", "Each one builds when its plan is saved", false, ["Cancel order"]]);
	assert.deepEqual(line({ build: false, merge: false }), ["git-merge", "Each one gets its own plan", false, ["Cancel order"]]);
	assert.deepEqual(line({ folder: "The project is on side, not main" }), ["circle-alert", "The project is on side, not main.", true, ["Try again", "Cancel order"]]);
	assert.deepEqual(line({ folder: "Not looked at", waits: true }), ["clock", "Waits until you open Version 2.5", true, ["Cancel order"]], "a closed conversation comes first");
	const html = card(group([piece(1, "planning")]));
	assert.match(html, /<div class="order-line" title="From your message: “build all &lt;b&gt;three&lt;\/b&gt;”">/);
	assert.match(html, /<span id="([^"]+)" class="visually-hidden">From your message: “build all &lt;b&gt;three&lt;\/b&gt;”<\/span><span class="order-actions"><button type="button" class="button button-quiet" aria-describedby="\1">Cancel order/);
});

// ── One large feature (ADR-0050) ──

const TRIPS = { branch: "trip-planner", feature: { title: "trip <planner>", base: "main" } };

test("a large feature's head and rows: its badge, title and name, what waits for what, and a merged row", () => {
	const pieces = [piece(1, "done"), piece(2, "building", { done: 4, total: 5 }), piece(3, "after", { after: [2] }), piece(4, "after", { after: [2, 3] }), piece(5, "after", { after: [2, 3, 4] }), piece(6, "tests", { with: ["Piece 1"] }), piece(7, "conflict", { with: [], files: ["src/trips/trip.ts"] })];
	const html = card(group(pieces, TRIPS), { 1: buildItem({ state: "merged", done: 6 }) });
	assert.match(html, /^<div class="group-card" role="group" aria-label="Trip &lt;planner&gt;, feature"><div class="group-head"><span class="group-badge">Feature<\/span><span id="[^"]+" class="group-title">Trip &lt;planner&gt;<\/span><span class="group-progress">1 of 7 merged<\/span>/);
	assert.deepEqual(rows(html).map((r) => [r.name, r.mark, r.opens]), [
		["Piece 1, Merged", "[check]", true], ["Piece 2, Building · 4/5", "2", false], ["Piece 3, Starts after 2", "3", false], ["Piece 4, Starts after 2 and 3", "4", false],
		["Piece 5, Starts after 2, 3 and 4", "5", false], ["Piece 6, Running the tests", "[loader-circle]", false], ["Piece 7, Fixing a conflict", "[loader-circle]", false],
	]);
	assert.deepEqual(rows(html).slice(5).map((r) => r.under), ["Together with Piece 1, which is already on trip-planner", "In src/trips/trip.ts"].map((line) => `<p class="group-note">${line}</p>`));
	assert.equal(groupSummary(group(pieces, TRIPS)), "Piece 6: running the tests · 1 building · 4 waiting", "what waits for another piece counts as waiting");
	assert.equal(groupSummary(group([piece(1, "done"), piece(2, "done")], { ...TRIPS, whole: { state: "tests" } })), "");
	assert.doesNotMatch(card(group(pieces)), /group-badge|group-whole|tabindex/, "none of it for separate features");
});

test("a large feature's order line: every row of the table, for four pieces, two and one", () => {
	const line = (whole: GroupView["whole"], kept = 4, extra: Partial<GroupView> = {}) => orderLine(group([...Array.from({ length: kept }, (_, i) => piece(i + 1, "done")), piece(9, "out")], { ...TRIPS, ...(whole ? { whole } : {}), ...extra }));
	assert.deepEqual(line(undefined), ["git-merge", "One at a time into trip-planner, then all of it into main"]);
	assert.deepEqual(line({ state: "needs", reason: "x", at: "t" }), line(undefined));
	assert.deepEqual([line(undefined, 4, { merge: false }), line(undefined, 4, { merge: false, build: false })], [["git-merge", "Each one builds when its plan is saved"], ["git-merge", "Each one gets its own plan"]]);
	const table = { next: ["Next to go into main"], update: ["Bringing in the latest main"], check: ["Version 2.5 is checking all 4 together before main", "Version 2.5 is checking both together before main", "Version 2.5 is checking it before main"],
		tests: ["Lokkit is testing all 4 together before main", "Lokkit is testing both together before main", "Lokkit is testing it before main"], merge: ["Merging all 4 into main", "Merging both into main", "Merging it into main"] };
	for (const [state, words] of Object.entries(table)) assert.deepEqual([4, 2, 1].map((n) => line({ state } as GroupView["whole"], n)), [0, 1, 2].map((i) => [state === "next" ? "clock" : "loader-circle", words[i] ?? words[0]]), state);
	const shown = (extra: Partial<GroupView>) => card(group([piece(1, "done")], { ...TRIPS, whole: { state: "tests" }, ...extra })).match(/<div class="order-line" title="[^"]*" tabindex="-1"(?: data-attention="true")?>\[([a-z-]+)\]<span class="order-words">([^<]*)</)!.slice(1);
	assert.deepEqual([shown({}), shown({ waits: true }), shown({ folder: "Not clean" })], [["loader-circle", "Lokkit is testing it before main"], ["clock", "Waits until you open Version 2.5"], ["circle-alert", "Not clean."]], "a closed conversation, and a folder that isn't ready, come first");
});

test("the whole feature needs the user: under its own heading, open and folded, its question or its reason with Try again", () => {
	const view = (whole: Partial<NonNullable<GroupView["whole"]>>, folded = false) => card(group([piece(1, "done"), piece(2, "done")], { ...TRIPS, whole: { state: "needs", reason: "The tests failed", at: "t", ...whole } }), {}, folded);
	const asked = view({ question: "Which <b>clock</b>?", options: [{ label: "UTC", note: "As the log does" }, { label: "Local" }] });
	assert.match(asked, /data-needs="true"/);
	const own = asked.match(/<div class="group-whole" data-piece="0" data-state="needs">(.*?)<div class="order">/)![1]!;
	assert.match(own, /^<div class="group-row"><span class="group-mark" aria-hidden="true">\[circle-alert\]<\/span><h3 class="group-name">The whole feature<\/h3><span class="group-state">Needs you<\/span><\/div><div class="group-under">/);
	assert.match(own, /Which &lt;b&gt;clock&lt;\/b&gt;\?/);
	assert.deepEqual([buttons(own), own.match(/type="radio"/g)?.length, asked.includes("Cancel order")], [["Submit", "Reply in your own words"], 2, true]);
	const held = view({}, true);
	assert.match(held, /<p class="group-why">The tests failed\.<\/p>/);
	assert.deepEqual([held.includes("Try again"), held.includes("Cancel order"), rows(held).length], [true, false, 0], "folded: it shows, and the order line doesn't");
	assert.doesNotMatch(card(group([piece(1, "done")], { ...TRIPS, whole: { state: "check" } })), /group-whole|data-needs/);
	assert.match(render(ReplyBox, { kind: "Piece", title: "the whole feature", onSend: ok, onClose: noop }), />Your answer about the whole feature<\/label>/);
	// Said once.
	const now = group([piece(1, "done")], { ...TRIPS, whole: { state: "needs", reason: "x", at: "t" } });
	assert.deepEqual([groupNews(now, groupStates(group([piece(1, "done")], { ...TRIPS, whole: { state: "tests" } }))), groupNews(now, groupStates(now))], ["Trip <planner> needs you.", ""]);
});

test("announced once each: a piece merged, or now waits for the user", () => {
	const before = new Map<number, PieceState>([[1, "tests"], [2, "needs"], [3, "building"], [4, "building"]]);
	const now = [piece(1, "done"), piece(2, "needs"), piece(3, "needs"), piece(4, "paused")];
	assert.equal(groupNews(group(now), before), "Piece 1 merged. Piece 3 needs you.");
	assert.equal(groupNews(group(now), new Map(now.map((p) => [p.number, p.state]))), "");
	assert.equal(groupNews(group([piece(1, "done")], { merge: false }), before), "", "built isn't merged");
});

test("the card's CSS: tokens only, the list's own scroll, solid with Reduce transparency and still with reduced motion", () => {
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");
	const own = css.slice(css.indexOf("/* --- GroupCard"), css.indexOf("/* M8c: a proposal card"));
	assert.doesNotMatch(own, /#[0-9a-f]{3,8}\b|rgb|hsl|\d(?:ms|s)\b/i);
	for (const [, size] of own.matchAll(/(\d+)px/g)) assert.ok(Number(size) <= 2, `${size}px is a hairline or a ring`);
	assert.match(own, /\.group-list \{\s*max-height: var\(--size-group-list\);/);
	assert.match(own, /\.group-card\[data-needs\] \{\s*border-color: var\(--attention\);/);
	const solid = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"), css.indexOf("@media (prefers-reduced-motion: reduce)"));
	assert.match(solid, /\.group-card \{\s*background: var\(--surface-solid\);/);
	assert.match(solid, /button\.group-row:is\(:hover, :active\):not\(\[aria-disabled="true"\]\) \{\s*background: var\(--surface-solid-raised\);/);
	const still = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
	assert.match(still, /\.group-head \.icon,[^{]*\{\s*transition: none;/);
	assert.match(still, /\.group-mark > \[data-icon="loader-circle"\],[^{]*\{\s*animation: none;/);
});

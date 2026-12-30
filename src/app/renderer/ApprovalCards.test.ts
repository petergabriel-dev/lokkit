// The two cards about git (ApprovalCards.md "SwitchCard", ADR-0055). The others are in chat.test.ts.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { OpenWork } from "../main/policy.ts";
import { iconWords, render } from "./render.ts";

const { SwitchCard } = await import("./ApprovalCards.tsx");
type Card = Parameters<typeof SwitchCard>[0];

const none = async () => {};
/** Each block's words, one line for each. */
const words = (html: string) => html.replace(/<\/(?:p|li|button|ul|span)>/g, "\n").replace(/<[^>]*>/g, "").replaceAll("&#x27;", "'").replaceAll("&amp;", "&").split("\n").map((line) => line.trim()).filter(Boolean);
const WORK: OpenWork[] = [{ kind: "build", title: "Quiet hours", state: "", done: 2, total: 5 }, { kind: "build", title: "Station search", state: "", done: 4, total: 6, ordered: true }];
const draw = (row: Partial<Card["row"]> = {}, extra: Partial<Card> = {}) =>
	iconWords(render(SwitchCard, { row: { kind: "switch", id: "s", from: "main", to: "map-tiles", isNew: false, work: WORK, along: 3, state: "waiting", ...row }, onAnswer: none, ...extra }));
const INTRO = "These go into main, so they can't merge until you're back on it. Builds that are running keep going.";
const ROWS = ["Quiet hours", "Building · 2/5", "You can review it from any branch.", "Station search", "Building · 4/6", "You asked to merge it when it's done. That waits until you're back."];

test("SwitchCard: it asks with the dialog's words and rows, says what comes along, and has two buttons", () => {
	const html = draw();
	assert.deepEqual(words(html), ["Git", "Switch to map-tiles?", INTRO, ...ROWS, "New plans and Builds start from map-tiles while you're on it. Your 3 uncommitted files come along.", "Switch", "Stay on main"]);
	assert.match(html, /^<section class="approval-card" aria-label="Branch switch to approve" data-waiting="true"><div class="approval-head" tabindex="-1">/);
	assert.match(html, /<ul class="switch-list switch-work" aria-label="Open work"><li>/);
	assert.match(html, /<button type="button" class="button button-primary">Switch<\/button><button type="button" class="button button-quiet">Stay on main<\/button>/);
	assert.doesNotMatch(html, /role="alert"|aria-busy| disabled/);
	assert.deepEqual(words(draw({ isNew: true }))[1], "Create map-tiles and switch to it?");
	assert.equal(words(draw({ along: 0 })).at(-3), "New plans and Builds start from map-tiles while you're on it.");
	assert.equal(words(draw({ along: 1 })).at(-3), "New plans and Builds start from map-tiles while you're on it. Your uncommitted file comes along.");
	const planner = words(draw({ from: null, work: [{ kind: "planner", title: "Harbor map" }] }));
	assert.deepEqual([planner[2], planner.at(-1)], ["These work in the project folder, and its files change when you switch.", "Stay here"]);
});

test("SwitchCard: ended, it says how, with no question, no buttons and nothing about what comes along; without an answer to give it's a record", () => {
	for (const [state, end] of [["switched", "Switched"], ["notSwitched", "Not switched"]] as const) {
		const html = draw({ state }, { error: "Nothing was switched." });
		assert.deepEqual(words(html), ["Git", "Switch to map-tiles", end, INTRO, ...ROWS]);
		assert.doesNotMatch(html, /<button|data-waiting|role="alert"/);
	}
	assert.equal(words(draw({ isNew: true, state: "switched" }))[1], "Create map-tiles and switch to it");
	assert.doesNotMatch(draw({}, { onAnswer: undefined }), /<button|data-waiting/);
});

test("SwitchCard: a click that switched nothing says why under the buttons, which stay", () => {
	const html = draw({}, { error: "Nothing was switched: files on main are in the way of map-tiles." });
	assert.match(html, /Stay on main<\/button><\/div><p class="approval-error" role="alert">Nothing was switched: files on main are in the way of map-tiles\.<\/p><\/section>$/);
	assert.doesNotMatch(html, /aria-disabled/);
});

test("SwitchCard, invariant 10: a branch and a title that hold markup are text", () => {
	const html = draw({ from: "a<b>", to: "<img/src=x>", work: [{ kind: "build", title: "<script>x</script> [a](https://b.c)", state: "", done: 1, total: 2 }] });
	assert.doesNotMatch(html, /<img|<script|<b>|<a /);
	for (const text of ["Switch to &lt;img/src=x&gt;?", "Stay on a&lt;b&gt;", "&lt;script&gt;x&lt;/script&gt; [a](https://b.c)</span>"]) assert.ok(html.includes(text), text);
});

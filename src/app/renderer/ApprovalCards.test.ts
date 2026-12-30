// The two cards about git (ApprovalCards.md "SwitchCard" and "MergeCard", ADR-0055). The others are in chat.test.ts.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { FixFile } from "../main/git.ts";
import type { OpenWork } from "../main/policy.ts";
import { iconWords, render } from "./render.ts";

const { MergeCard, SwitchCard } = await import("./ApprovalCards.tsx");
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

type Merge = Parameters<typeof MergeCard>[0];
const DIFF = "@@ -1,2 +1,1 @@\n-mine\n-theirs\n+both";
const FILES: FixFile[] = [
	{ path: "src/alerts/copy.ts", diff: DIFF }, { path: "a.ts", side: "yours" }, { path: "b.ts", side: "theirs" }, { path: "c.ts", side: "deleted" },
	{ path: "logo.png", word: "binary" }, { path: "empty.txt", word: "empty" }, { path: "big.sql", word: "long" }, { path: "src/help.ts", diff: DIFF, also: true },
];
const merge = (fix: Partial<Merge["fix"]> = {}, extra: Partial<Merge> = {}) => iconWords(render(MergeCard, {
	fix: { id: "pull-00000000000a", conversation: "c", branch: "main", remote: "GitHub", state: "ready", card: "fix-1", files: FILES.slice(0, 7).map((file) => file.path), total: 7, ...fix },
	current: true, files: { ok: true, files: FILES, total: 8 }, onAnswer: () => {}, onRead: () => {}, ...extra,
}));
const LINE = "Both versions are merged. Nothing is on main until you press Commit.";

test("MergeCard: every file with what became of it, the changes closed at first, and two buttons", () => {
	const html = merge();
	assert.deepEqual(words(html), [
		"Git", "Merge main from GitHub", LINE,
		"[pencil]Edit", "src/alerts/copy.ts", "+1", "−2", "[chevron-down]", "[copy] Copy new code",
		"[file]a.ts", "Kept yours", "[file]b.ts", "Took GitHub's", "[file]c.ts", "Deleted", "[file]logo.png", "Binary", "[file]empty.txt", "Empty", "[file]big.sql", "Too long to show",
		"[pencil]Edit", "src/help.ts", "+1", "−2", "[chevron-down]", "[copy] Copy new code", "Also changed", "Commit", "Throw away",
	]);
	assert.match(html, /^<section class="approval-card" aria-label="Merge to commit" data-waiting="true">/);
	assert.match(html, /<ul class="switch-list" aria-label="Merged files"><li><div class="preview" data-open="false">/);
	assert.match(html, /<button type="button" class="button button-primary">Commit<\/button><button type="button" class="button button-quiet">Throw away<\/button>/);
	assert.doesNotMatch(html, /theirs\n|role="alert"|aria-disabled|aria-busy/);
	assert.equal(words(merge({}, { files: { ok: true, files: FILES, total: 56 } })).at(-3), "and 48 more files");
	assert.equal(words(merge({}, { files: { ok: true, files: FILES, total: 9 } })).at(-3), "and 1 more file");
});

test("MergeCard: reading, not read, each click under way, its wait, and an error", () => {
	assert.deepEqual(words(merge({}, { files: undefined })), ["Git", "Merge main from GitHub", LINE, "Reading the files…", "Commit", "Throw away"]);
	const unread = merge({}, { files: { ok: false, error: "x" } });
	assert.deepEqual(words(unread).slice(3), ["Couldn't read the files.", "Try again", "Commit", "Throw away"]);
	assert.match(unread, /role="alert">Couldn/);
	for (const [extra, end] of [[{ pending: "commit" }, "Committing…"], [{ pending: "throwAway", waits: "Commits when x." }, "Throwing away…"], [{ pending: "commit", waits: "Commits when Launch 2.4 stops editing.", error: "old" }, "Commits when Launch 2.4 stops editing."]] as const) {
		const html = merge({}, extra);
		assert.ok(html.includes(`<span class="approval-end" role="status">${end}</span>`), end);
		assert.equal(html.match(/aria-disabled="true"/g)?.length, 2);
		assert.match(html, /aria-busy="true"/);
		assert.doesNotMatch(html, /role="alert"/);
	}
	const refused = merge({}, { error: "main has moved since. Throw this away and pull again.", waits: "Commits when x." });
	assert.match(refused, /Throw away<\/button><\/div><p class="approval-error" role="alert">main has moved since\. Throw this away and pull again\.<\/p><\/section>$/);
	assert.doesNotMatch(refused, /aria-disabled|Commits when/);
});

test("MergeCard: ended or earlier, the names of the files that clashed stay, with no changes and no buttons", () => {
	const names = ["[file]a.ts", "[file]b.ts", "and 3 more files"];
	const few = { files: ["a.ts", "b.ts"], total: 5 };
	for (const [fix, current, end] of [[{ state: "committed" }, true, "Committed"], [{ state: "thrownAway" }, true, "Thrown away"], [{ state: "ready" }, false, "A newer version is below."], [{ state: "committed" }, false, "A newer version is below."]] as const) {
		const html = merge({ ...few, ...fix }, { current, error: "old" });
		assert.deepEqual(words(html), ["Git", "Merge main from GitHub", end, ...names]);
		assert.doesNotMatch(html, /<button|data-waiting|role="alert"/);
	}
	assert.deepEqual(words(merge({ ...few, card: undefined })), ["Git", "Merge main from GitHub", ...names], "a card the state doesn't have yet");
});

test("MergeCard, invariant 10: a branch, a path and changes that hold markup are text", () => {
	const html = merge({ branch: "a<b>", remote: "<i>x</i>" }, { files: { ok: true, files: [{ path: "<img/src=x>", side: "yours" }, { path: "[a](https://b.c)<script>", diff: "@@ -1 +1 @@\n-a\n+<script>x</script>" }], total: 2 } });
	assert.doesNotMatch(html, /<img|<script|<b>|<i>|<a /);
	assert.ok(html.includes(">&lt;img/src=x&gt;</span>") && html.includes(">[a](https://b.c)&lt;script&gt;</span>"));
});

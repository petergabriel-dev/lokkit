import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { OpenWork, SwitchAsk, SwitchResult } from "../main/policy.ts";
import { iconWords, render } from "./render.ts";

const { NO_SWITCH, stepSwitch, SwitchDialog } = await import("./SwitchDialog.tsx");
type View = typeof NO_SWITCH;

const none = () => {};
const PRINT = "a".repeat(64);
const DIFF = "@@ -1 +1 @@\n-Tide is hihg\n+Tide is high";
const draw = (ask: SwitchAsk, extra: { from?: string | null; pending?: boolean; error?: string } = {}) =>
	iconWords(render(SwitchDialog, { ask, from: "main", pending: false, onSwitch: none, onCommit: none, onClose: none, ...extra }));
/** Each block's words, one line for each, icons in brackets. */
const words = (html: string) => html.replace(/<\/(?:h2|p|li|label|button|ul|span)>/g, "\n").replace(/<[^>]*>/g, "").replaceAll("&#x27;", "'").replaceAll("&amp;", "&").split("\n").map((line) => line.trim()).filter(Boolean);
const files = (extra: Partial<Extract<SwitchAsk, { files: unknown }>> = {}): SwitchAsk => ({ to: "harbor-notes", how: "here", files: [{ path: "src/alerts/copy.ts", diff: DIFF }], total: 1, others: 2, print: PRINT, ...extra });
const work = (rows: OpenWork[], extra: { along?: number; committed?: number } = {}): SwitchAsk => ({ to: "map-tiles", how: "here", work: rows, along: 3, ...extra });
const BUILD: OpenWork = { kind: "build", title: "Quiet hours", state: "", done: 2, total: 5 };

test("files that can be committed: the title, the words, the preview row with no result, the field, what comes along, and two buttons", () => {
	const html = draw(files());
	assert.deepEqual(words(html), [
		"Commit before you switch to harbor-notes",
		"harbor-notes has its own version of a file you haven't committed, so switching would overwrite your changes. Nothing has changed yet.",
		"[pencil]Edit", "src/alerts/copy.ts", "+1", "−1", "[chevron-down]", "[copy] Copy new code",
		"Commit message, on main", "Your other 2 uncommitted files don't clash and come along.", "Cancel", "Commit and switch",
	]);
	assert.match(html, /^<dialog class="dialog switch-dialog" aria-labelledby="([^"]+)-title" aria-describedby="\1-words">/);
	assert.match(html, /<h2 id="[^"]+-title" class="dialog-title">/);
	assert.match(html, /<div id="[^"]+-words" class="switch-words"><p>/);
	assert.match(html, /<input type="text" class="dialog-input" maxLength="2000" autoComplete="off" aria-required="true" value=""\/>/);
	assert.match(html, /<button type="button" class="button">Cancel<\/button><button type="submit" class="button button-primary" aria-disabled="true">Commit and switch<\/button>/, "nothing to press without a message");
	assert.doesNotMatch(html, / disabled|role="alert"|\[check\]/);
});

test("several files: how many, at most those sent, and how many more; a file with no changes to show says why", () => {
	const said = words(draw(files({ files: [{ path: "a.png", word: "binary" }, { path: "b.txt", word: "empty" }, { path: "c.sql", word: "long" }, { path: "run.sh" }], total: 62, others: 1 })));
	assert.equal(said[1], "harbor-notes has its own version of 62 files you haven't committed, so switching would overwrite your changes. Nothing has changed yet.");
	assert.deepEqual(said.slice(2, -4), ["[file]a.png", "Binary", "[file]b.txt", "Empty", "[file]c.sql", "Too long to show", "[file]run.sh", "and 58 more"]);
	assert.ok(said.includes("Your other uncommitted file doesn't clash and comes along."));
	assert.doesNotMatch(draw(files({ others: 0 })), /come along|comes along|switch-along/);
});

test("files that can't be committed: why, for each reason, no field, no word about the others, and only Close", () => {
	const kept = (extra: Partial<Extract<SwitchAsk, { files: unknown }>>, from: string | null = "main") => {
		const html = draw({ to: "map-tiles", how: "here", files: [{ path: ".env", kept: "ignored" }], total: 1, others: 2, ...extra }, { from });
		assert.doesNotMatch(html, /<input|<label|switch-along|type="submit"/);
		assert.match(html, /<div class="dialog-actions"><button type="button" class="button">Close<\/button><\/div>/);
		assert.equal(words(html)[0], "Commit before you switch to map-tiles");
		return [...html.match(/class="switch-words">(.*?)<\/div>/)![1]!.matchAll(/<p>(.*?)<\/p>/g)].map((m) => m[1]!.replaceAll("&#x27;", "'"));
	};
	const env = "map-tiles has its own .env, which git ignores here, so switching would overwrite yours. Move or rename it first.";
	const settings = "map-tiles has its own .claude/settings.json, which Lokkit never commits, so switching would overwrite yours. Commit or move it with git first.";
	assert.deepEqual(kept({ ignored: { path: ".env", count: 1 } }), [env]);
	assert.deepEqual(kept({ settings: { path: ".claude/settings.json", count: 1 } }), [settings]);
	assert.deepEqual(kept({ ignored: { path: ".env", count: 1 }, settings: { path: ".claude/settings.json", count: 1 }, total: 3 }), [env, settings]);
	assert.deepEqual(kept({ ignored: { path: ".env", count: 3 }, total: 3 }), ["map-tiles has its own .env and 2 more, which git ignores here, so switching would overwrite yours. Move or rename them first."]);
	const first = "map-tiles has its own version of a file you haven't committed, so switching would overwrite your changes. Nothing has changed yet.";
	const branch = "You're on no branch, so Lokkit can't commit here. Create a branch first.";
	assert.deepEqual(kept({ files: [{ path: "a.txt", diff: DIFF }] }, null), [first, branch]);
	assert.deepEqual(kept({ ignored: { path: ".env", count: 1 }, total: 2 }, null), [first, env, branch]);
	assert.deepEqual(kept({ ignored: { path: ".env", count: 1 } }, null), [env], "a branch wouldn't help there");
});

test("open work: a row for each kind, with its title, its state and its line, and what follows", () => {
	const html = draw(work([
		BUILD, { ...BUILD, title: "Station search", state: "", done: 4, total: 6, ordered: true }, { ...BUILD, title: "Zoom", state: "ready to review", done: 5 }, { ...BUILD, title: "Finished", state: "ready to review", done: 5, ordered: true },
		{ kind: "ordered", title: "Night mode" }, { kind: "ordered", title: "Quiet hours", more: 2, planning: true }, { kind: "feature", title: "trip planner", merged: 1, total: 4 }, { kind: "planner", title: "Harbor map" },
	]));
	const back = "That waits until you're back.", reads = "It reads the project folder, so it sees map-tiles from now on.";
	assert.deepEqual(words(html), [
		"Switch to map-tiles?", "These go into main, so they can't merge until you're back on it. Builds that are running keep going.",
		"Quiet hours", "Building · 2/5", "You can review it from any branch.",
		"Station search", "Building · 4/6", `You asked to merge it when it's done. ${back}`,
		"Zoom", "Ready to review · 5/5", "You can review it from any branch.",
		"Finished", "Done · 5/5", `You asked to merge it when it's done. ${back}`,
		"Night mode", "Not built yet", `You asked to build it. ${back}`,
		"Quiet hours and 2 more", "Planning…", `You asked to build it. ${back} ${reads}`,
		"Trip planner", "1 of 4 merged", "It goes into main once, when you're back.",
		"Harbor map", "Planning…", reads,
		"New plans and Builds start from map-tiles while you're on it. Your 3 uncommitted files come along.", "Stay on main", "Switch",
	]);
	assert.match(html, /^<dialog class="dialog switch-dialog" role="alertdialog" aria-labelledby="([^"]+)-title" aria-describedby="\1-words">/);
	assert.match(html, /<button type="submit" class="button button-primary">Switch<\/button>/);
	assert.doesNotMatch(html, /<input/);
});

test("open work: planners alone, no branch, after a commit, and one or no file that comes along", () => {
	const PLANNER: OpenWork = { kind: "planner", title: "Harbor map" };
	const reads = "These work in the project folder, and its files change when you switch.";
	assert.equal(words(draw(work([PLANNER])))[1], reads);
	const loose = words(draw(work([PLANNER]), { from: null }));
	assert.deepEqual([loose[1], loose.at(-2)], [reads, "Stay here"]);
	assert.match(words(draw(work([BUILD], { committed: 2 })))[1]!, /^Committed on main\. These go into main/);
	assert.ok(words(draw(work([BUILD], { along: 1 }))).includes("New plans and Builds start from map-tiles while you're on it. Your uncommitted file comes along."));
	assert.ok(words(draw(work([BUILD], { along: 0 }))).includes("New plans and Builds start from map-tiles while you're on it."));
});

test("both dialogs: while the request runs the buttons say so and keep the focus; an error is one alert above them", () => {
	for (const ask of [files(), work([BUILD])]) {
		const html = draw(ask, { pending: true });
		assert.match(html, /^<dialog [^>]*aria-busy="true">/);
		assert.match(html, /<button type="button" class="button" aria-disabled="true">[^<]+<\/button><button type="submit" class="button button-primary" aria-disabled="true" aria-busy="true">/);
		assert.doesNotMatch(html, / disabled/);
		assert.match(draw(ask, { error: "Nothing was committed." }), /<p class="error switch-error" role="alert">Nothing was committed\.<\/p><div class="dialog-actions">/);
	}
	assert.match(draw(files(), { pending: true }), /<input [^>]*readOnly=""/);
});

test("rule 10: a branch, a path, a title and git's words that hold markup are text", () => {
	const evil = '<img src=x onerror="boom()">';
	const safe = "&lt;img src=x onerror=&quot;boom()&quot;&gt;";
	const pages = [
		draw(files({ to: evil, files: [{ path: evil, diff: `@@ -0,0 +1 @@\n+${evil}` }, { path: `b${evil}`, word: "binary" }], total: 2 }), { from: evil, error: evil }),
		draw(files({ to: evil, ignored: { path: evil, count: 1 }, print: undefined })), draw({ ...work([{ ...BUILD, title: evil }, { kind: "feature", title: evil, merged: 0, total: 1 }, { kind: "planner", title: evil }, { kind: "ordered", title: evil }]), to: evil }, { from: evil }),
	];
	for (const html of pages) {
		assert.ok(html.includes(safe));
		assert.doesNotMatch(html, /<img/);
	}
});

// --- useSwitch's rules ---

const REQUEST = { to: "map-tiles", how: "here", from: "main" } as const;
const go = (view: View = NO_SWITCH, request: typeof REQUEST | (typeof REQUEST & { yes: true }) = REQUEST) => stepSwitch(view, { type: "go", request });
const answer = (view: View, result: SwitchResult, quiet = false) => stepSwitch(view, { type: "answer", n: view.n, result, quiet });
const ASKS: SwitchResult = { ok: false, ask: work([BUILD]) };

test("useSwitch: one request at a time, and only its own answer counts", () => {
	const first = go();
	assert.deepEqual([first.n, first.pending, first.waits], [1, true, false]);
	assert.equal(go(first), first, "a press while it runs does nothing");
	const waits = stepSwitch(first, { type: "waits" });
	const second = go(waits, { ...REQUEST, yes: true });
	assert.deepEqual([second.n, second.pending, second.waits], [2, true, false], "one that waits gives its place");
	assert.equal(stepSwitch(second, { type: "answer", n: 1, result: { ok: false, error: "Canceled.", canceled: true } }), second);
	assert.deepEqual(answer(second, { ok: true, switched: { along: 0 } }), { n: 2, pending: false, waits: false });
	assert.deepEqual(stepSwitch(NO_SWITCH, { type: "waits" }), NO_SWITCH);
});

test("useSwitch: an answer with files or work opens the dialog, unless the switch waited: then the pane says it, and Try again starts at the first check", () => {
	const asked = answer(go(), ASKS);
	assert.deepEqual(asked.dialog, { ask: work([BUILD]), from: "main" });
	assert.equal(asked.alert, undefined);
	const target = { to: "map-tiles", how: "here" };
	// The server knows that it waited, also when the page hadn't heard yet.
	for (const late of [answer(stepSwitch(go(), { type: "waits" }), ASKS), answer(go(), { ...ASKS, waited: true })]) {
		assert.equal(late.dialog, undefined);
		assert.deepEqual(late.alert, { text: "Nothing was switched: open work goes into main.", target });
	}
	const waited = (ask: SwitchAsk) => answer(go(), { ok: false, ask, error: "Nothing was committed: …", waited: true }).alert!.text;
	assert.equal(waited({ ...files(), to: "map-tiles" }), "Nothing was switched: files on main are in the way of map-tiles.");
	assert.equal(waited(work([BUILD], { committed: 2 })), "Committed 2 files on main. Nothing was switched: open work goes into main.");
	assert.equal(waited(work([{ kind: "planner", title: "x" }])), "Nothing was switched: a planner is at work in the project folder.");
	assert.equal(go(asked).alert, undefined);
});

test("useSwitch: the dialog stays while its button's request runs, closes when that waits, and keeps a refusal", () => {
	const asked = answer(go(), { ok: false, ask: files() });
	const pressed = go({ ...asked, dialog: { ...asked.dialog!, error: "old" } });
	assert.deepEqual([pressed.dialog, pressed.pending], [asked.dialog, true], "the last error goes");
	assert.equal(stepSwitch(pressed, { type: "close" }), pressed, "Escape does nothing while it runs");
	assert.equal(stepSwitch(pressed, { type: "waits" }).dialog, undefined);
	const refused = answer(pressed, { ok: false, error: "A commit message is 1 to 2000 characters, with no control characters but newlines." });
	assert.deepEqual([refused.dialog!.error?.slice(0, 16), refused.alert, refused.pending], ["A commit message", undefined, false]);
	const again = answer(pressed, { ok: false, ask: files({ total: 2 }), error: "Nothing was committed: files changed." });
	assert.deepEqual([again.dialog!.error, "total" in again.dialog!.ask && again.dialog!.ask.total], ["Nothing was committed: files changed.", 2]);
	assert.deepEqual(answer(pressed, ASKS).dialog, { ask: work([BUILD]), from: "main" }, "the commit is followed by the warning");
	assert.deepEqual(stepSwitch(asked, { type: "close" }), { n: 1, pending: false, waits: false });
});

test("useSwitch: a refusal with no dialog is the pane's alert, or the caller's own words; Cancel says nothing; an alert goes with Close and with a new switch", () => {
	const refusal: SwitchResult = { ok: false, error: "Lokkit is switching already." };
	const said = answer(go(), refusal);
	assert.deepEqual(said.alert, { text: "Lokkit is switching already.", target: { to: "map-tiles", how: "here" } });
	assert.equal(answer(go(), refusal, true).alert, undefined);
	assert.equal(answer(stepSwitch(go(), { type: "waits" }), refusal, true).alert!.text, "Lokkit is switching already.", "after a wait the pane says it: the button is long done");
	assert.deepEqual(answer(go(), { ok: false, error: "Canceled.", canceled: true }), { n: 1, pending: false, waits: false });
	assert.equal(go(said).alert, undefined);
	assert.equal(stepSwitch(said, { type: "close" }).alert, undefined);
});

test("the pull's version: its title, words and button; what can't be committed; after a commit; markup is text", () => {
	const pull = (more: object = {}) => iconWords(render(SwitchDialog, { ask: { files: [{ path: "src/alerts/copy.ts", diff: DIFF }], total: 1, others: 2, print: PRINT, remote: "GitHub", ...more }, from: "main", pending: false, onSwitch: none, onCommit: none, onClose: none }));
	const html = pull();
	assert.deepEqual(words(html), [
		"Commit before you pull", "GitHub has its own version of a file you haven't committed, so pulling would overwrite your changes. Nothing has changed yet.",
		"[pencil]Edit", "src/alerts/copy.ts", "+1", "−1", "[chevron-down]", "[copy] Copy new code",
		"Commit message, on main", "Your other 2 uncommitted files don't clash and come along.", "Cancel", "Commit and pull",
	]);
	assert.doesNotMatch(html, /role="alertdialog"|witch to/);
	const said = (more: object) => words(pull({ print: undefined, ...more })).slice(1, -2);
	assert.equal(said({ files: [{ path: ".env", kept: "ignored" }], ignored: { path: ".env", count: 1 } })[0], "GitHub has its own .env, which git ignores here, so pulling would overwrite yours. Move or rename it first.");
	assert.equal(said({ files: [{ path: ".claude/settings.json", kept: "settings" }], settings: { path: ".claude/settings.json", count: 1 } })[0], "GitHub has its own .claude/settings.json, which Lokkit never commits, so pulling would overwrite yours. Commit or move it with git first.");
	assert.equal(words(pull({ print: undefined })).at(-1), "Close");
	assert.deepEqual(words(pull({ committed: 1 })).slice(1, 2), ["Committed on main."]);
	assert.equal(words(pull({ total: 2 }))[1], "GitHub has its own version of 2 files you haven't committed, so pulling would overwrite your changes. Nothing has changed yet.");
	assert.match(pull({ remote: "<b>r</b>" }), /&lt;b&gt;r&lt;\/b&gt; has its own/);
});

import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { GitFile, GitFilesResult } from "../main/policy.ts";
import { iconWords, render } from "./render.ts";

const { FilesPanel, GitPopover, NO_WORK, stepWork, ticksAfter } = await import("./GitPanels.tsx");
type View = typeof NO_WORK;

const none = () => {};
const DIFF = "@@ -1 +1 @@\n-Tide is hihg\n+Tide is high";
/** Each block's words, one line for each, icons in brackets. */
const words = (html: string) => html.replace(/<\/(?:h2|p|li|label|button|ul|span)>/g, "\n").replace(/<[^>]*>/g, "").replaceAll("&#x27;", "'").replaceAll("&amp;", "&").split("\n").map((line) => line.trim()).filter(Boolean);
const file = (path: string, more: Partial<GitFile> = {}): GitFile => ({ path, diff: DIFF, print: path.padEnd(64, "0"), ...more });
type Listed = Extract<GitFilesResult, { ok: true }>;
const listed = (files: GitFile[], more: Partial<Listed> = {}): Listed => ({ ok: true, branch: "main", head: "a".repeat(40), files, total: files.length, ...more });
const FILES = listed([file("docs/alerts.md"), file("src/alerts/copy.ts", { by: ["Tide alerts"] }), file("store/listing.md", { editing: "Launch 2.4" })]);
const panel = (files: GitFilesResult | undefined, more: object = {}) => iconWords(render(FilesPanel, {
	branch: "main", files, remote: "GitHub", ticked: files?.ok ? ticksAfter(undefined, new Set(), files) : new Set<string>(), message: "", onTick: none, onMessage: none, onCommit: none, onRetry: none, ...more,
}));
const boxes = (html: string) => [...html.matchAll(/<input type="checkbox"([^>]*)>/g)].map(([, a]) => [a!.match(/aria-label="Commit ([^"]*)"/)![1], / checked=""/.test(a!), / disabled=""/.test(a!)]);
const buttons = (html: string) => [...html.matchAll(/<button type="(button|submit)" class="button( button-primary)?"([^>]*)>([^<]*)<\/button>/g)].map(([, type, primary, a, text]) => [text, type, ...(primary ? ["primary"] : []), ...[...a!.matchAll(/aria-(\w+)="true"/g)].map((m) => m[1])]);

test("files panel: the title, each file with its checkbox and its changes closed, who changed it, the field and both buttons", () => {
	const html = panel(FILES, { message: "Fix the alert" });
	assert.deepEqual(words(html), [
		"Uncommitted on main",
		"[pencil]Edit", "docs/alerts.md", "+1", "−1", "[chevron-down]", "[copy] Copy new code",
		"[pencil]Edit", "src/alerts/copy.ts", "+1", "−1", "[chevron-down]", "[copy] Copy new code", "Changed by Tide alerts",
		"[pencil]Edit", "store/listing.md", "+1", "−1", "[chevron-down]", "[copy] Copy new code", "Launch 2.4 is editing this. You can commit it when it's done.",
		"Commit message", "Commit and push", "Commit 2 files",
	]);
	assert.deepEqual(boxes(html), [["docs/alerts.md", true, false], ["src/alerts/copy.ts", true, false], ["store/listing.md", false, true]]);
	// Each box is described by the line under its file, and one without a line by nothing.
	const described = [...html.matchAll(/<input type="checkbox"[^>]*>/g)].map(([box]) => box.match(/aria-describedby="([^"]+)"/)?.[1]).map((id) => id && html.match(new RegExp(`<p id="${id}"[^>]*>(.*?)</p>`))![1]!.replaceAll("&#x27;", "'"));
	assert.deepEqual(described, [undefined, "Changed by Tide alerts", "Launch 2.4 is editing this. You can commit it when it's done."]);
	assert.match(html, /<ul class="files-list" aria-label="Uncommitted files"><li/);
	assert.match(html, /<label class="dialog-field" for="([^"]+)">Commit message<\/label><input id="\1" type="text" class="dialog-input" maxLength="2000" autoComplete="off" aria-required="true" data-focus="true" value="Fix the alert"\/>/);
	assert.deepEqual(buttons(html), [["Commit and push", "button"], ["Commit 2 files", "submit", "primary"]], "Enter presses the one that submits");
	assert.doesNotMatch(html, /role="alert"|aria-expanded="true"|\[check\]| style=/);
	assert.doesNotMatch(panel(FILES, { remote: undefined }), /Commit and push/);
});

test("files panel: without a message or a tick nothing can be pressed; one file; more than are listed; settings files", () => {
	assert.deepEqual(buttons(panel(FILES)), [["Commit and push", "button", "disabled"], ["Commit 2 files", "submit", "primary", "disabled"]]);
	assert.deepEqual(buttons(panel(FILES, { message: "  " }))[1], ["Commit 2 files", "submit", "primary", "disabled"]);
	assert.deepEqual(buttons(panel(FILES, { message: "m", ticked: new Set() }))[1], ["Commit", "submit", "primary", "disabled"]);
	assert.deepEqual(buttons(panel(FILES, { message: "m", ticked: new Set(["docs/alerts.md"]) }))[1], ["Commit 1 file", "submit", "primary"]);
	const more = (extra: Partial<Listed>) => words(panel({ ...FILES, ...extra })).filter((line) => /^and|Lokkit never/.test(line));
	assert.deepEqual(more({ total: 51 }), ["and 48 more. Commit these first."]);
	assert.deepEqual(more({ settings: { path: ".claude/settings.json", count: 1 } }), ["Lokkit never commits agent settings files. Commit .claude/settings.json with git."]);
	assert.deepEqual(more({ settings: { path: ".claude/settings.json", count: 3 } }), ["Lokkit never commits agent settings files. Commit .claude/settings.json and 2 more with git."]);
	const by = (names: string[]) => words(panel(listed([file("a", { by: names })]))).find((line) => line.startsWith("Changed"));
	assert.deepEqual([by(["A", "B"]), by(["A", "B", "C"])], ["Changed by A and B", "Changed by A and 2 more"]);
	const why = words(panel(listed([file("a.png", { diff: undefined, word: "binary" }), file("b", { diff: undefined, word: "empty" }), file("c", { diff: undefined, word: "long" })])));
	assert.deepEqual(why.slice(1, 7), ["[file]a.png", "Binary", "[file]b", "Empty", "[file]c", "Too long to show"]);
});

test("files panel: before the first answer, none, not read, while it runs, and a refusal", () => {
	const reading = panel(undefined);
	assert.deepEqual(words(reading), ["Uncommitted on main", "Reading the files…"]);
	assert.match(reading, /<p role="status">Reading the files…<\/p>/);
	assert.deepEqual(words(panel(listed([]))), ["Uncommitted on main", "Nothing to commit."]);
	const settings = panel(listed([], { settings: { path: ".codex/config.toml", count: 1 } }));
	assert.deepEqual(words(settings).slice(1), ["Nothing to commit.", "Lokkit never commits agent settings files. Commit .codex/config.toml with git."]);
	assert.doesNotMatch(settings, /<input|<button/);
	const failed = panel({ ok: false, error: "x" });
	assert.deepEqual([words(failed).slice(1), buttons(failed)], [["Couldn't read the files.", "Try again"], [["Try again", "button"]]]);
	assert.match(failed, /<p role="alert">/);
	const runs = (pending: string) => panel(FILES, { message: "m", pending });
	assert.deepEqual(buttons(runs("commit")), [["Commit and push", "button", "disabled"], ["Commit 2 files", "submit", "primary", "disabled", "busy"]]);
	assert.deepEqual(buttons(runs("push"))[0], ["Commit and push", "button", "disabled", "busy"]);
	assert.match(runs("commit"), /readOnly=""/);
	const refused = panel(FILES, { message: "m", error: "Nothing was committed: files changed since you opened this. Check them, then press Commit again." });
	assert.match(refused, /<p class="error git-panel-error" role="alert">Nothing was committed: [^<]*<\/p><div class="git-panel-actions">/, "above the buttons");
});

test("files panel: a path, a name, a branch, changes and a refusal with markup are text", () => {
	const html = panel(listed([file("<img/src=x>", { by: ["<b>A</b>", "<i>B</i>"], diff: "@@ -1 +1 @@\n-<u>\n+<s>" }), file("b", { editing: "<b>L</b>" })], { settings: { path: "<b>.claude", count: 1 } }), { branch: "<b>main", message: "<b>m", error: "<b>no" });
	assert.doesNotMatch(html, /<img|<b>|<i>|<u>|<s>/);
	for (const text of ["Uncommitted on &lt;b&gt;main", "&lt;img/src=x&gt;", "Changed by &lt;b&gt;A&lt;/b&gt; and &lt;i&gt;B&lt;/i&gt;", "&lt;b&gt;L&lt;/b&gt; is editing", "Commit &lt;b&gt;.claude with git", "&lt;b&gt;no"]) assert.ok(html.includes(text), text);
	assert.doesNotMatch(panel(listed([file("a", { by: ["x\u0000\ny"] })])), /\u0000|x\n/, "a name is one plain line");
});

test("the popover: a dialog named by its title, with nothing in it until it opens", () => {
	const draw = (open: boolean) => render(GitPopover, { id: "x", label: "Uncommitted on main", open, size: "files", onOpen: none, children: "in it" });
	assert.equal(draw(false), '<div id="x" popover="auto" class="git-panel" data-size="files" role="dialog" aria-label="Uncommitted on main" tabindex="-1"></div>');
	assert.match(draw(true), />in it<\/div>$/);
});

test("ticks: all that can be at first; then a file keeps its own only while it holds what was shown", () => {
	const [a, b, c] = [file("a"), file("b"), file("c", { editing: "L" })];
	const first = ticksAfter(undefined, new Set(["gone"]), listed([a, b, c]));
	assert.deepEqual([...first], ["a", "b"]);
	const shown = listed([a, b, c]);
	const next = (ticked: string[], ...files: GitFile[]) => [...ticksAfter(shown, new Set(ticked), listed(files))];
	assert.deepEqual(next(["a", "b"], a, b, c), ["a", "b"], "the same list");
	assert.deepEqual(next(["b"], a, b), ["b"], "unticked stays so");
	assert.deepEqual(next(["a", "b"], { ...a, print: "other" }, b), ["b"], "changed");
	assert.deepEqual(next(["a", "b"], a, b, file("new")), ["a", "b"], "a new one isn't ticked");
	assert.deepEqual(next(["a", "b"], b), ["b"], "gone");
	assert.deepEqual(next(["a", "b"], { ...a, editing: "L" }, b), ["b"], "edited now");
	assert.deepEqual(next(["a", "b"], a, b, file("c")), ["a", "b"], "no longer edited");
	assert.deepEqual([...ticksAfter(listed([]), new Set(), listed([a]))], [], "an empty list was shown");
});

test("the page's git work: one request at a time, and what it comes to with its panel open or closed", () => {
	const asked = { kind: "commit" as const, branch: "main", remote: "GitHub", push: false };
	const steps = (view: View, ...all: Parameters<typeof stepWork>[1][]) => all.reduce(stepWork, view);
	const open = stepWork(NO_WORK, { type: "open", panel: "files" });
	assert.deepEqual(open, { n: 0, open: "files" });
	const runs = stepWork(open, { type: "go", asked });
	assert.deepEqual(runs, { n: 1, open: "files", pending: asked });
	assert.equal(stepWork(runs, { type: "go", asked: { ...asked, push: true } }), runs, "one at a time");
	const answer = (result: Extract<Parameters<typeof stepWork>[1], { type: "answer" }>["result"], n = 1) => ({ type: "answer" as const, n, result });
	const moved = answer({ ok: false, error: "Files changed.", moved: true });
	assert.equal(stepWork(runs, answer({ ok: true, committed: 3 }, 2)), runs, "another request's answer");
	assert.deepEqual(stepWork(runs, moved), { n: 1, open: "files", error: "Files changed." });
	assert.deepEqual(steps(runs, moved, { type: "go", asked }), { n: 2, open: "files", pending: asked }, "its error goes with the next press");
	assert.deepEqual(steps(runs, moved, { type: "closed", panel: "files" }), { n: 1 });
	assert.deepEqual(stepWork(runs, answer({ ok: true, committed: 3 })), { n: 1, said: "Committed 3 files" }, "it closes");

	const waits = stepWork(runs, { type: "waits" });
	assert.deepEqual(waits, { n: 1, pending: asked }, "the panel closes");
	for (const closed of [waits, stepWork(runs, { type: "closed", panel: "files" })]) {
		assert.deepEqual(stepWork(closed, moved), { n: 1, alert: { text: "Files changed.", files: "Show files" } }, "nothing opens");
		assert.deepEqual(stepWork(closed, answer({ ok: false, error: "No room." })), { n: 1, alert: { text: "No room.", files: "Try again" } });
		assert.deepEqual(stepWork(closed, answer({ ok: false, error: "Canceled.", canceled: true })), { n: 1 }, "nothing is said");
		assert.deepEqual(stepWork(closed, answer({ ok: true, committed: 1 })), { n: 1, said: "Committed 1 file" });
	}
	const alert = stepWork(waits, moved);
	assert.deepEqual([stepWork(alert, { type: "clear" }), stepWork(alert, { type: "open", panel: "files" }), stepWork(alert, { type: "go", asked })], [{ n: 1 }, { n: 1, open: "files" }, { n: 2, pending: asked }], "the alert goes");
	assert.equal(stepWork(open, { type: "closed", panel: "sync" }), open, "the other panel's end");
	assert.deepEqual(stepWork(open, { type: "open", panel: "sync" }), { n: 0, open: "sync" });

	// Commit and push.
	const both = steps(open, { type: "go", asked: { ...asked, push: true } });
	const pushed = (push: object) => stepWork(both, answer({ ok: true, committed: 3, push } as never));
	assert.deepEqual(pushed({ ok: true, pushed: 1 }), { n: 1, said: "Committed 3 files. Pushed 1 commit to GitHub" });
	assert.deepEqual(pushed({ ok: false, error: "Canceled.", canceled: true }), { n: 1, said: "Committed 3 files" });
	assert.deepEqual(pushed({ ok: false, error: "GitHub refused the push. Nothing was sent." }).alert, { text: "Committed 3 files on main. GitHub refused the push. Nothing was sent." });
});

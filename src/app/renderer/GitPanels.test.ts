import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { GitCommitsResult, GitFile, GitFilesResult, PullResult, PushResult } from "../main/policy.ts";
import type { SyncPanelProps } from "./GitPanels.tsx";
import { iconWords, render } from "./render.ts";

const { FilesPanel, GitPopover, NO_WORK, stepWork, SyncPanel, ticksAfter, wayOf } = await import("./GitPanels.tsx");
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
	assert.deepEqual(waits, { n: 1, pending: asked, away: true }, "the panel closes");
	for (const closed of [waits, stepWork(runs, { type: "closed", panel: "files" })]) {
		assert.deepEqual(stepWork(closed, moved), { n: 1, alert: { text: "Files changed.", retry: "files" } }, "nothing opens");
		assert.deepEqual(stepWork(closed, answer({ ok: false, error: "No room." })), { n: 1, alert: { text: "No room.", retry: "message" } });
		assert.deepEqual(stepWork(closed, answer({ ok: false, error: "Canceled.", canceled: true })), { n: 1 }, "nothing is said");
		assert.deepEqual(stepWork(closed, answer({ ok: true, committed: 1 })), { n: 1, said: "Committed 1 file" });
	}
	const alert = stepWork(waits, moved);
	assert.deepEqual([stepWork(alert, { type: "clear" }), stepWork(alert, { type: "open", panel: "files" }), stepWork(alert, { type: "go", asked })], [{ n: 1 }, { n: 1, open: "files" }, { n: 2, pending: asked }], "the alert goes");
	assert.equal(stepWork(open, { type: "closed", panel: "sync" }), open, "the other panel's end");
	assert.deepEqual(stepWork(open, { type: "open", panel: "sync", way: "pull" }), { n: 0, open: "sync", way: "pull" });

	// Commit and push.
	const both = steps(open, { type: "go", asked: { ...asked, push: true } });
	const pushed = (push: object) => stepWork(both, answer({ ok: true, committed: 3, push } as never));
	assert.deepEqual(pushed({ ok: true, pushed: 1 }), { n: 1, said: "Committed 3 files. Pushed 1 commit to GitHub" });
	assert.deepEqual(pushed({ ok: false, error: "Canceled.", canceled: true }), { n: 1, said: "Committed 3 files" });
	const no = { ok: false as const, error: "GitHub refused the push. Nothing was sent." };
	assert.deepEqual(pushed(no), { n: 1, open: "sync", way: "push", result: no, committed: 3 }, "the push panel takes the files' place");
	assert.deepEqual(pushed({ ok: false, behind: true }), { n: 1, open: "sync", way: "pull", committed: 3 });
	const closed = (push: object) => steps(both, { type: "waits" }, answer({ ok: true, committed: 3, push } as never)).alert;
	assert.deepEqual([closed(no), closed({ ok: false, behind: true }), closed({ ok: false, cannot: "lfs" })], [
		{ text: "Committed 3 files on main. GitHub refused the push. Nothing was sent.", retry: "push" }, { text: "Committed 3 files on main. Nothing was sent: GitHub has new commits.", retry: "pull" },
		{ text: "Committed 3 files on main. Lokkit can't push this project.", retry: "push" },
	]);
});

const ask = { files: [{ path: "a", diff: DIFF }], total: 1, others: 0, print: "a".repeat(64) };
type Result = Extract<Parameters<typeof stepWork>[1], { type: "answer" }>["result"];
/** The panel on a side, its button pressed, and what came of it; closed: the user closed it meanwhile. */
const came = (kind: "push" | "pull", result: Result, how: "open" | "closed" | "waits" | "reopened" = "open", isNew = false) => {
	const asked = kind === "push" ? { kind, branch: "main", remote: "GitHub", isNew } : { kind, branch: "main", remote: "GitHub", commits: false };
	const runs = [{ type: "open", panel: "sync", way: kind }, { type: "go", asked }, ...(how === "waits" ? [{ type: "waits" }] : how === "open" ? [] : [{ type: "closed", panel: "sync" }]), ...(how === "reopened" ? [{ type: "open", panel: "sync" }] : [])] as Parameters<typeof stepWork>[1][];
	return stepWork(runs.reduce(stepWork, NO_WORK), { type: "answer", n: 1, result });
};

test("a push: what it comes to with its panel open, closed while it ran, and opened again", () => {
	assert.deepEqual([came("push", { ok: true, pushed: 2 }), came("push", { ok: true, pushed: 0 }, "closed", true)], [{ n: 1, said: "Pushed 2 commits to GitHub" }, { n: 1, said: "Pushed main to GitHub" }]);
	const no = { ok: false as const, error: "GitHub refused the push. Nothing was sent.", said: { text: "remote: no" } }, behind = { ok: false as const, behind: true as const };
	for (const how of ["open", "reopened"] as const) {
		assert.deepEqual(came("push", no, how), { n: 1, open: "sync", way: "push", result: no });
		assert.deepEqual(came("push", behind, how), { n: 1, open: "sync", way: "pull" }, "it turns into the pull");
		assert.deepEqual(came("push", { ok: false, error: "Canceled.", canceled: true }, how), { n: 1, open: "sync", way: "push" });
	}
	assert.deepEqual([came("push", no, "closed").alert, came("push", behind, "closed").alert], [{ text: no.error, retry: "push" }, { text: "Nothing was sent: GitHub has new commits.", retry: "pull" }]);
	assert.deepEqual(came("push", { ok: false, error: "Canceled.", canceled: true }, "closed"), { n: 1 });
	const again = stepWork(came("push", no), { type: "go", asked: { kind: "push", branch: "main", remote: "GitHub", isNew: false } });
	assert.equal(again.result, undefined, "Try again takes the refusal away");
	// While a push runs, the panel is the push's, whatever the pane counts now.
	const runs = [{ type: "go", asked: { kind: "push", branch: "main", remote: "GitHub", isNew: false } }, { type: "open", panel: "sync", way: "pull" }] as Parameters<typeof stepWork>[1][];
	assert.equal(runs.reduce(stepWork, NO_WORK).way, "push");
});

test("a pull: a clash, a refusal, and files in the way: a dialog at once, an alert after a wait or with the panel closed", () => {
	assert.deepEqual([came("pull", { ok: true, pulled: 3 }), came("pull", { ok: true, pulled: 1, committed: 2, waited: true }, "waits"), came("pull", { ok: true, pulled: 0 })].map((view) => view.said), ["Pulled 3 commits from GitHub", "Committed 2 files. Pulled 1 commit from GitHub", "Nothing to pull"]);
	const clash = (total: number) => ({ ok: false as const, clash: { files: ["src/alerts/copy.ts", "b", "c", "d"].slice(0, total), total } });
	assert.deepEqual(came("pull", clash(1)), { n: 1, open: "sync", way: "pull", result: clash(1) });
	const after = { ...clash(4), committed: 1 };
	assert.deepEqual([came("pull", clash(1), "closed"), came("pull", after, "waits")], [
		{ n: 1, alert: { text: "Pull stopped. Nothing was changed. You and GitHub both changed src/alerts/copy.ts.", retry: "pull", shows: { result: clash(1) } } },
		{ n: 1, alert: { text: "Committed 1 file on main. Pull stopped. Nothing was changed. You and GitHub both changed src/alerts/copy.ts and 3 more files.", retry: "pull", shows: { result: after, committed: 1 } } },
	]);
	// Show: the panel with that clash, and the alert goes.
	const { alert: waited, ...rest } = came("pull", after, "waits");
	assert.deepEqual(stepWork({ ...rest, alert: waited! }, { type: "open", panel: "sync", way: "pull", shows: waited!.shows! }), { n: 1, open: "sync", way: "pull", result: after, committed: 1 });
	const way = { ok: false as const, ask };
	const dialog = came("pull", way);
	assert.deepEqual(dialog, { n: 1, dialog: { ask, branch: "main", remote: "GitHub" } }, "the panel closes for it");
	for (const how of ["closed", "waits"] as const) assert.deepEqual(came("pull", how === "waits" ? { ...way, waited: true } : way, how), { n: 1, alert: { text: "Nothing was pulled: files on main are in the way.", retry: "again" } }, how);

	// Commit and pull: the dialog stays while it runs, and closes for a wait.
	const go = stepWork(dialog, { type: "go", asked: { kind: "pull", branch: "main", remote: "GitHub", commits: true } });
	assert.deepEqual([go.dialog, stepWork(go, { type: "stay" })], [dialog.dialog, go], "no Close while it runs");
	const then = (result: Result) => stepWork(go, { type: "answer", n: 2, result });
	assert.deepEqual(then({ ok: false, error: "Nothing was changed. No room." }), { n: 2, dialog: { ask, branch: "main", remote: "GitHub", error: "Nothing was changed. No room." } });
	assert.deepEqual(then({ ...way, error: "Files changed." }).dialog?.error, "Files changed.");
	assert.deepEqual(then({ ...clash(1), committed: 1 }).alert, { text: "Committed 1 file on main. Pull stopped. Nothing was changed. You and GitHub both changed src/alerts/copy.ts.", retry: "pull", shows: { result: { ...clash(1), committed: 1 }, committed: 1 } });
	const waits = stepWork(go, { type: "waits" });
	assert.equal(waits.dialog, undefined);
	assert.deepEqual(stepWork(waits, { type: "answer", n: 2, result: { ok: false, error: "No room.", waited: true } }), { n: 2, alert: { text: "No room.", retry: "again" } });
	assert.deepEqual(stepWork(dialog, { type: "stay" }), { n: 1 });
});

test("which side the button at the end is for", () => {
	const git = { branch: "main", head: "a", files: 0, remote: "GitHub", check: {} };
	const ways = [{ ahead: 0, behind: 0 }, { ahead: 2, behind: 0 }, { ahead: 2, behind: 3 }, {}, { remote: undefined }, { branch: null }, { ahead: 2, behind: 3, working: { doing: "push" as const, waits: false } }, { ahead: 0, behind: 0, working: { doing: "commit" as const, waits: false } }].map((more) => wayOf({ ...git, ...more } as Parameters<typeof wayOf>[0]));
	assert.deepEqual(ways, [undefined, "push", "pull", "push", undefined, undefined, "push", undefined]);
});

const LOG = [{ id: "a41c3f8".padEnd(40, "0"), title: "Write the 2.4 changelog" }, { id: "7be90d2".padEnd(40, "0"), title: "Show the town next to each station" }];
type Commits = Extract<GitCommitsResult, { ok: true }>;
const log = (more: Partial<Commits> = {}): Commits => ({ ok: true, branch: "main", head: "a".repeat(40), remote: "origin", commits: LOG, total: 2, ...more });
const sync = (side: "push" | "pull", commits: GitCommitsResult | undefined, more: Partial<SyncPanelProps> = {}) => iconWords(render(SyncPanel, { side, branch: "main", remote: "GitHub", commits, pending: false, onGo: none, onCancel: none, onClose: none, ...more }));

test("the push panel: the commits, a new branch, a hook, and what comes after a commit", () => {
	const html = sync("push", log());
	assert.deepEqual(words(html), ["Push main to GitHub", "a41c3f8Write the 2.4 changelog", "7be90d2Show the town next to each station", "Cancel", "Push 2 commits"]);
	assert.match(html, /<ul class="sync-commits" aria-label="Commits"><li><code>a41c3f8<\/code><span>Write/);
	assert.match(html, /<button type="button" class="button button-quiet">Cancel<\/button><button type="button" class="button button-primary" data-focus="true">Push 2 commits<\/button><\/div><\/div>$/);
	assert.doesNotMatch(html, /role="alert"| style=/);
	assert.deepEqual(words(sync("push", log({ total: 16 }))).slice(3), ["and 14 more", "Cancel", "Push 16 commits"]);
	assert.deepEqual(words(sync("push", log({ isNew: true }), { branch: "tide-chart" })).slice(0, 2), ["Push tide-chart to GitHub", "tide-chart isn't on GitHub yet. This puts it there."]);
	assert.deepEqual(words(sync("push", log({ isNew: true, commits: [], total: 0 }))), ["Push main to GitHub", "main isn't on GitHub yet. This puts it there.", "Cancel", "Push"]);
	assert.ok(words(sync("push", log({ hook: true }))).includes("This project has a check that runs before a push. Lokkit doesn't run it."));
	assert.equal(words(sync("push", log(), { committed: 3 }))[1], "Committed 3 files on main.");
	assert.deepEqual(words(sync("push", log({ commits: [], total: 0 }))), ["Push main to GitHub", "Nothing to push.", "Close"]);
});

test("the pull panel: the commits, those of both sides, and a clash", () => {
	assert.deepEqual(words(sync("pull", log({ ours: 0 }))), ["Pull into main", "New on GitHub", "a41c3f8Write the 2.4 changelog", "7be90d2Show the town next to each station", "Cancel", "Pull 2 commits"]);
	const both = (ours: number) => words(sync("pull", log({ ours }))).at(-3);
	assert.deepEqual([both(2), both(1)], ["You also have 2 commits that GitHub doesn't. Lokkit merges the two. If they clash, nothing changes and you see which files.", "You also have 1 commit that GitHub doesn't. Lokkit merges the two. If they clash, nothing changes and you see which files."]);
	assert.deepEqual(words(sync("pull", log({ commits: [], total: 0 }))), ["Pull into main", "Nothing to pull.", "Close"]);
	const clash = (n: number): PullResult => ({ ok: false, clash: { files: Array.from({ length: n }, (_, i) => `f${i}.ts`), total: n } });
	const onAsk = none;
	const one = sync("pull", log(), { result: clash(1), committed: 3, onAsk });
	assert.deepEqual(words(one), ["Pull into main", "Committed 3 files on main.", "Pull stopped. Nothing was changed.", "You and GitHub both changed f0.ts.", "The conversation can merge the two versions and show you the result before it commits.", "Close", "Ask the conversation"]);
	assert.match(one, /<div class="sync-refused" role="alert">/);
	assert.match(one, /<p id="([^"]+)" class="sync-about">.*<div class="git-panel-actions"><button type="button" class="button button-quiet">Close<\/button><button type="button" class="button button-primary" data-focus="true" aria-describedby="\1">Ask the conversation<\/button><\/div>/);
	// A conversation is at it already: the button stays, off, with why.
	const busy = sync("pull", log(), { result: clash(1), onAsk, asking: true });
	assert.deepEqual(words(busy).slice(-3), ["A conversation is merging this already.", "Close", "Ask the conversation"]);
	assert.match(busy, /data-focus="true" aria-disabled="true" aria-describedby=/);
	// An agent settings file, wherever it is in the list: the user's own to merge, also while a conversation merges.
	for (const asking of [undefined, true] as const) {
		const own = sync("pull", log(), { result: { ok: false, clash: { files: ["a.ts", ".claude/settings.json"], total: 2 } }, onAsk, ...(asking ? { asking } : {}) });
		assert.deepEqual(words(own).slice(-2), ["To merge the two versions yourself, run git pull in Terminal.", "Close"]);
		assert.match(own, /<div class="git-panel-actions"><button type="button" class="button button-quiet" data-focus="true">Close<\/button><\/div>/);
	}
	const many = words(sync("pull", log(), { result: clash(13), onAsk }));
	assert.deepEqual([many[2], many.slice(3, 13), many[13]], ["You and GitHub both changed these files:", Array.from({ length: 10 }, (_, i) => `f${i}.ts`), "and 3 more"]);
	assert.ok(!words(sync("pull", log(), { result: clash(10) })).some((line) => line.startsWith("and")));
});

test("both sides: a refusal with git's words, a sign-in, a branch that moved, what Lokkit can't push, and each other state", () => {
	const refused = (more: object, side: "push" | "pull" = "push", extra: Partial<SyncPanelProps> = {}) => words(sync(side, log(), { result: { ok: false, error: "GitHub refused the push. Nothing was sent.", ...more } as PushResult, ...extra }));
	const said = { text: "git@github.com: Permission denied (publickey).\nfatal: no", signIn: true as const };
	assert.deepEqual(refused({ said }), ["Push main to GitHub", "GitHub refused the push. Nothing was sent.", "Lokkit uses the GitHub sign-in that git has on this Mac. Git said:", "git@github.com: Permission denied (publickey).", "fatal: no", "Close", "Try again"]);
	assert.equal(refused({ said }, "pull", { remote: "upstream" })[2], "Lokkit uses the sign-in that git has on this Mac. Git said:");
	assert.deepEqual(refused({ said: { text: "remote: no" } }).slice(2, 4), ["Git said:", "remote: no"]);
	assert.deepEqual(refused({}), ["Push main to GitHub", "GitHub refused the push. Nothing was sent.", "Close", "Try again"]);
	assert.deepEqual(refused({ error: "main has moved.", moved: true }), ["Push main to GitHub", "main has moved.", "a41c3f8Write the 2.4 changelog", "7be90d2Show the town next to each station", "Cancel", "Push 2 commits"], "above the new commits");

	const cannot = (commits: GitCommitsResult, result?: PushResult) => words(sync("push", commits, result ? { result } : {}));
	const lfs = ["Lokkit can't push this project", "This project keeps large files in Git LFS. Lokkit can't send those yet, so push from Terminal:", "[code]Code", "git push", "[copy] Copy code", "Close"];
	assert.deepEqual([cannot(log({ cannot: "lfs" })), cannot(log(), { ok: false, cannot: "lfs" })], [lfs, lfs]);
	assert.deepEqual(cannot(log({ cannot: "elsewhere", isNew: true })).slice(1, 4), ["git is set up to send main somewhere else, or to more than one place. Lokkit doesn't do that, so push from Terminal:", "[code]Code", "git push -u origin HEAD"]);
	assert.equal(cannot(log({ cannot: "lfs", isNew: true, remote: "up;rm -rf ~" }))[3], "git push");
	assert.doesNotMatch(sync("pull", log({ cannot: "lfs" })), /can&#x27;t push/);

	const reading = sync("push", undefined);
	assert.deepEqual([words(reading), reading.includes("<button")], [["Push main to GitHub", "Reading the commits…"], false]);
	assert.deepEqual(words(sync("pull", { ok: false, error: "x" })), ["Pull into main", "Couldn't read the commits.", "Close", "Try again"]);
	for (const [side, doing] of [["push", "Pushing…"], ["pull", "Pulling…"]] as const) {
		assert.match(sync(side, log(), { pending: true }), new RegExp(`<button type="button" class="button button-quiet">Cancel</button><button type="button" class="button button-primary" data-focus="true" aria-disabled="true" aria-busy="true">${doing}</button>`));
	}
	const hostile = sync("push", log({ commits: [{ id: "a".repeat(40), title: "<img/src=x>" }] }), { branch: "<b>x</b>", remote: "<i>r</i>", result: { ok: false, error: "<u>e</u>", moved: true, said: { text: "<s>w</s>" } } });
	const both = hostile + sync("pull", log(), { result: { ok: false, clash: { files: ["<img/src=y>"], total: 1 } } });
	assert.doesNotMatch(both, /<img|<b>|<i>|<u>|<s>/, "rule 10");
	for (const text of ["&lt;img/src=x&gt;", "Push &lt;b&gt;x", "to &lt;i&gt;r", "&lt;u&gt;e", "&lt;s&gt;w", "&lt;img/src=y&gt;"]) assert.ok(both.includes(text), text);
});

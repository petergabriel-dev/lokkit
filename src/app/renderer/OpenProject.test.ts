import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { RecentProject } from "../main/store.ts";
import { ago } from "./labels.ts";
import { render } from "./render.ts";

const { droppedFolder, FirstRun, OpenProject, PICKING } = await import("./OpenProject.tsx");

const OLD = "2020-12-18T12:00:00.000Z";
const project = (name: string, extra: Partial<RecentProject> = {}): RecentProject => ({
	key: `key-${name}`, name, path: `~/work/${name}`, missing: false, lastActiveAt: OLD, ready: 0,
	conversations: [{ id: `c-${name}`, name: `${name} talk`, lastActiveAt: OLD }], ...extra,
});
const nothing = () => {};
type Props = Parameters<typeof OpenProject>[0];
const draw = (projects: RecentProject[], extra: Partial<Props> & { selected?: string } = {}) => {
	const { selected, ...props } = extra;
	return render(OpenProject, { recents: { projects, ...(selected !== undefined ? { selected } : {}) }, onOpen: nothing, onOpenRecent: nothing, onLocate: nothing, onDrop: nothing, ...props });
};
/** The visible words, tags left out. */
const text = (html: string) => html.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
const buttons = (html: string) => html.match(/<button[^>]*>[\s\S]*?<\/button>/g) ?? [];

test("Recents: the list, the selected project's preview, one primary button and the plain picker", () => {
	const html = draw([project("lokkit", { ready: 1 }), project("storefront")], { selected: "key-storefront" });
	assert.match(html, /<h1>Open a project<\/h1>/);
	assert.match(html, /<ul class="recent-list" aria-label="Recent projects">/);
	const rows = buttons(html).slice(0, 2);
	// The last project's row is selected and is the list's one Tab stop.
	assert.match(rows[0]!, /aria-disabled="false" tabindex="-1" title="lokkit, /);
	assert.match(rows[1]!, /aria-current="true" aria-disabled="false" tabindex="0"/);
	assert.equal(html.split('aria-current="true"').length, 2);
	assert.match(html, /<h2 title="storefront">storefront<\/h2>/);
	assert.match(html, /title="~\/work\/storefront">~\/work\/storefront<\/p>/);
	assert.match(html, /<h3 class="muted">Recent conversations<\/h3>/);
	assert.ok(text(html).includes(`|storefront talk|, |${ago(OLD, new Date())}|`));
	assert.ok(!html.includes("lokkit talk"), "only the selected project's conversations");
	assert.equal(html.split("button-primary").length, 2, "one primary button");
	assert.match(html, /<span class="recent-name">Open storefront<\/span> <span class="hint" aria-hidden="true">↩<\/span>/);
	assert.match(html, /<div class="open-foot"><button type="button" class="button" [^>]*aria-keyshortcuts="Meta\+O">Open Project… <span class="hint" aria-hidden="true">⌘O<\/span>/);
	assert.ok(!html.includes('role="alert"'));
	// With no last project listed, or one that's gone, the first row.
	for (const selected of [undefined, "key-gone"]) assert.match(draw([project("a"), project("b")], selected === undefined ? {} : { selected }), /<h2 title="a">/);
});

test("Recents: the badge counts Builds ready to review in words, and is absent at zero and on a missing project", () => {
	const badge = (ready: number, missing = false) => /<span class="thread-count recent-ready">([^<]*)<\/span>/.exec(draw([project("app", { ready, missing })]))?.[1];
	assert.equal(badge(0), undefined);
	assert.equal(badge(1), "1 Build ready to review");
	assert.equal(badge(2), "2 Builds ready to review");
	assert.equal(badge(2, true), undefined);
});

test("Recents: a project with no conversations, and one with no threads at all", () => {
	const html = draw([project("quiet", { conversations: [] })]);
	assert.match(html, /<p class="muted">No conversations yet\.<\/p>/);
	const { lastActiveAt: _, ...bare } = project("bare", { conversations: [] });
	assert.match(draw([bare]), /title="bare"[^>]*><span class="thread-line"><span class="thread-label">bare<\/span><\/span><\/button>/, "no empty second line");
});

test("Recents: a missing folder says so in the row and the preview, and offers only to locate it", () => {
	const html = draw([project("gone", { missing: true }), project("here")]);
	assert.match(html, /<span class="thread-sub recent-missing"><span class="visually-hidden">, <\/span>Folder not found<\/span>/);
	assert.match(html, /<p class="recent-missing recent-missing-title">Folder not found<\/p><p>It may have been moved, renamed or deleted\. If you moved it, locate it to bring back its conversations, plans and notes\.<\/p>/);
	assert.match(html, /<button type="button" class="button button-primary" aria-disabled="false" aria-label="Locate the folder of gone">Locate Folder…<\/button>/);
	assert.ok(!html.includes("Recent conversations") && !html.includes("gone talk") && !html.includes("↩"));
});

test("Recents: while main opens something every button is aria-disabled, never disabled, and the pressed one says Opening…", () => {
	const list = [project("app"), project("other")];
	for (const [busy, pressed] of [["key-app", "button-primary"], [PICKING, "Meta+O"], ["c-app", "app talk"]] as const) {
		const all = buttons(draw(list, { busy }));
		assert.equal(all.length, 5);
		for (const button of all) assert.match(button, /aria-disabled="true"/);
		assert.ok(!all.some((button) => /\sdisabled/.test(button)), "a disabled button would lose the focus");
		const opening = all.filter((button) => button.includes("Opening…"));
		assert.equal(opening.length, 1, busy);
		assert.ok(opening[0]!.includes(pressed) && opening[0]!.includes('aria-busy="true"'), busy);
		assert.equal(all.filter((button) => button.includes("aria-busy")).length, 1);
	}
	// A pressed conversation keeps its name; its time says Opening…. A busy Locate button is named by its words.
	assert.match(draw(list, { busy: "c-app" }), /<span class="recent-name">app talk<\/span><span class="thread-sub recent-when"><span class="visually-hidden">, <\/span>Opening…<\/span>/);
	assert.ok(!draw([project("gone", { missing: true })], { busy: "key-gone" }).includes("Locate the folder"));
});

test("Recents: the alert sits above the footer, with a title for a refused folder only", () => {
	const refused = draw([project("app")], { alert: { title: "Lokkit can't open “scratch”", text: "It isn't a folder." } });
	assert.match(refused, /<div class="review-refused open-alert" role="alert"><p class="review-refused-title">Lokkit can&#x27;t open “scratch”<\/p><p class="review-refused-line">It isn&#x27;t a folder\.<\/p><\/div><div class="open-foot">/);
	const plain = draw([project("app")], { alert: { text: "Open a project first, then choose its MCP servers." } });
	assert.match(plain, /role="alert"><p class="review-refused-line">Open a project first/);
	assert.ok(!plain.includes("review-refused-title"));
});

test("the open screen: names, paths and titles are plain text, whole in their title, and Lokkit's own copy names no agent", () => {
	const nasty = `<img src=x>\u0007\n${"long name ".repeat(40)}`;
	const html = draw([project("app", { name: nasty, path: `~/${nasty}`, conversations: [{ id: "c", name: nasty, lastActiveAt: "not a date" }] })], { alert: { title: nasty, text: nasty } });
	assert.ok(!html.includes("<img") && !/[\u0000-\u0009\u000B-\u001F\n]/.test(html));
	const whole = `&lt;img src=x&gt;  ${"long name ".repeat(40)}`;
	for (const at of [`<h2 title="${whole}">`, `title="~/${whole}"`, `title="${whole}"><span class="recent-name">`]) assert.ok(html.includes(at), at.slice(0, 40));
	for (const copy of [draw([]), draw([project("a"), project("b", { missing: true })]), draw([project("b", { missing: true })])]) assert.doesNotMatch(copy, /claude|codex|agent|access/i);
	assert.doesNotMatch(readFileSync(new URL("./OpenProject.tsx", import.meta.url), "utf8"), /Claude|Codex|dangerouslySet/);
});

test("the open screen: with nothing saved, Welcome and agents comes first; a message shows First run; saved projects show Recents", () => {
	const setup: Props["setup"] = { agents: {}, logins: {}, onSignIn: nothing, onCancel: nothing, onCheckAgain: nothing, onCopy: async () => true };
	assert.match(draw([], { setup }), /^<main class="setup">/);
	assert.match(draw([], { setup, busy: PICKING }), /^<main class="setup">/, "⌘O's dialog is open: canceled, it stays");
	const refused = draw([], { setup, alert: { title: "Lokkit can't open “scratch”", text: "It isn't a folder." } });
	assert.match(refused, /^<main class="first-run">[\s\S]*role="alert"/);
	for (const extra of [{ setup }, { setup, alert: { text: "x" } }]) assert.match(draw([project("app")], extra), /^<main class="open-project">/);
	const source = readFileSync(new URL("./OpenProject.tsx", import.meta.url), "utf8");
	// It stays past the first screen once a message was shown, or Continue was pressed; neither is stored.
	assert.ok(source.includes('if (props.alert && !welcomed) setWelcomed("message");') && source.includes('onContinue={() => setWelcomed("continued")}'));
	assert.doesNotMatch(readFileSync(new URL("./Agents.tsx", import.meta.url), "utf8"), /dropZone|onDrop/, "a dropped folder does nothing there");
});

test("First run: the folder picture, the title, one line and the primary button; no card and nothing focused", () => {
	const html = draw([]);
	assert.match(html, /^<main class="first-run"><div class="folder" aria-hidden="true">/);
	assert.ok(!html.includes("open-project") && !/autofocus|tabindex|data-lifted|<img|<svg|style=/i.test(html));
	assert.equal(text(html).replace(/^\|/, ""), "Open a project|Choose a folder, or drop one here.|Open Project… |⌘O|", "the picture has no words");
	assert.equal(html.split("<h1>").length, 2);
	assert.equal(buttons(html).length, 1);
	assert.match(html, /<button type="button" class="button button-primary" aria-disabled="false" aria-keyshortcuts="Meta\+O">/);
	// Back to front: the back panel, its tab, the conversation, the Build, the plan, the clear front pane.
	assert.deepEqual([...html.matchAll(/<div class="(?:folder-card )?folder-(\w+)">/g)].map((m) => m[1]), ["back", "tab", "conversation", "build", "plan", "front"]);
});

test("First run: only an arrival from Welcome and agents carries the entrance, and its title takes the focus with no Tab stop", () => {
	const props = { onOpen: nothing, onDrop: nothing, busy: undefined };
	const arriving = render(FirstRun, { ...props, arriving: true });
	assert.match(arriving, /^<main class="first-run" data-arriving="true"><div class="folder" aria-hidden="true">/);
	assert.match(arriving, /<h1 tabindex="-1">Open a project<\/h1>/);
	assert.ok(!arriving.includes("data-lifted"));
	assert.equal(render(FirstRun, props), draw([]), "shown any other way: First run as approved");
	assert.equal(arriving.replace(' data-arriving="true"', "").replace(' tabindex="-1"', ""), draw([]), "and nothing else differs");
	assert.doesNotMatch(draw([], { alert: { text: "x" } }), /data-arriving/, "a message isn't an arrival");
	const source = readFileSync(new URL("./OpenProject.tsx", import.meta.url), "utf8");
	assert.ok(source.includes('arriving={welcomed === "continued"}') && source.includes("if (arriving) title.current?.focus();"));
	assert.doesNotMatch(source, /getBoundingClientRect|offsetTop|\.animate\(/, "no script measures or moves anything");
});

test("First run: opening lifts the cards and says so on the button; an alert sits under it", () => {
	const busy = draw([], { busy: PICKING });
	assert.match(busy, /<main class="first-run" data-lifted="true">/);
	assert.match(busy, /aria-disabled="true" aria-busy="true"[^>]*>Opening…<\/button><\/main>$/);
	assert.match(draw([], { alert: { title: "Lokkit can't open “scratch”", text: "It isn't a folder." } }), /<\/button><div class="review-refused open-alert" role="alert"><p class="review-refused-title">/);
});

test("First run: one dropped item opens, whatever it is; two or none say why not", () => {
	const item = (name: string, directory = true) => ({ file: new File([], name), directory });
	const one = item("app");
	assert.deepEqual(droppedFolder([one]), { file: one.file });
	const file = item("notes.txt", false);
	assert.deepEqual(droppedFolder([file]), { file: file.file }, "main refuses a file, with its reason");
	assert.deepEqual(droppedFolder([one, file]), { error: "Drop one folder at a time." });
	assert.deepEqual(droppedFolder([]), { error: "Drop a folder from Finder." });
	// D5: only First run takes a drop.
	const source = readFileSync(new URL("./OpenProject.tsx", import.meta.url), "utf8");
	assert.equal(source.split("{...dropZone(").length, 2);
	assert.ok(source.indexOf("{...dropZone(") < source.indexOf("function Recents("));
});

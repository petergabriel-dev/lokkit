import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Opening } from "./opening.ts";
import { REFUSED, type ProjectInfo } from "./policy.ts";
import { projectKey, Store } from "./store.ts";
import { Tabs, type Tab } from "./tabs.ts";

// Real folders that aren't temp: checkProject refuses temp folders.
const REPO = realpathSync(fileURLToPath(new URL("../../..", import.meta.url)));
const info = (name: string): ProjectInfo => ({ path: join(REPO, name), name });
const KEY = "0123456789abcdef0123456789abcdef";

interface FakeWindow {
	name: string;
	project: ProjectInfo | null;
	/** Dropped, or its window destroyed. */
	closed?: boolean;
}

/** An Opening over fake tabs and a fake server. `did` records each call that changes something, in order. */
function setup(options: { picks?: (string | undefined)[]; answers?: Record<string, unknown>; confirm?: (window: FakeWindow) => boolean } = {}) {
	const did: string[] = [];
	const window: FakeWindow = { name: "first", project: null };
	const windows: FakeWindow[] = [window];
	const picks = [...(options.picks ?? [])];
	const asked: [string, unknown][] = [];
	const confirmed: string[] = [];
	const opening = new Opening<FakeWindow>({
		tabs: () => windows,
		gone: (w) => w.closed === true,
		focus: (w) => void did.push(`focus ${w.name}`),
		bind: (w, project) => {
			w.project = project;
			did.push(`bind ${w.name} ${project.name}`);
		},
		create: (project) => void did.push(`create ${project.name}`),
		remove: (w) => void did.push(`remove ${w.name}`),
		pickFolder: async () => picks.shift(),
		confirm: async (w, { message, detail }) => {
			confirmed.push(`${message} ${detail}`);
			return options.confirm?.(w) ?? true;
		},
		request: async (method, params) => {
			asked.push([method, params]);
			if (method === "relink:apply") did.push("relink");
			if (!(method in (options.answers ?? {}))) throw new Error(`no answer for ${method}`);
			return options.answers![method];
		},
	});
	return { opening, window, windows, did, asked, confirmed };
}

const saved = (path: string) => ({ "recent:path": { ok: true, path } });

test("opening: the picker, a recent and a drop open a checked folder in the tab that has no project", async () => {
	const ways = [
		() => { const fx = setup({ picks: [info("src").path] }); return [fx, fx.opening.pick(fx.window)] as const; },
		() => { const fx = setup({ answers: saved(info("src").path) }); return [fx, fx.opening.openRecent(fx.window, { key: KEY })] as const; },
		() => { const fx = setup(); return [fx, fx.opening.openDropped(fx.window, { path: info("src").path })] as const; },
	];
	for (const way of ways) {
		const [fx, opened] = way();
		assert.deepEqual(await opened, { status: "opened", project: info("src") });
		assert.deepEqual(fx.did, ["bind first src"]);
	}
	const canceled = setup({ picks: [undefined] });
	assert.deepEqual(await canceled.opening.pick(canceled.window), { status: "canceled" });
	assert.deepEqual(canceled.did, []);
});

test("opening: one tab per project: the tab that has it is selected, and the empty tab it was asked from goes", async () => {
	for (const run of [
		(fx: ReturnType<typeof setup>) => fx.opening.pick(fx.window),
		(fx: ReturnType<typeof setup>) => fx.opening.openRecent(fx.window, { key: KEY }),
		(fx: ReturnType<typeof setup>) => fx.opening.openDropped(fx.window, { path: info("src").path }),
	]) {
		const fx = setup({ picks: [info("src").path], answers: saved(info("src").path) });
		fx.windows.push({ name: "second", project: info("src") });
		assert.deepEqual(await run(fx), { status: "elsewhere" });
		assert.deepEqual(fx.did, ["focus second", "remove first"]);
		assert.equal(fx.window.project, null);
	}
	// From a tab with a project, the picker opens another in a new tab, and the same one where it is.
	const fx = setup({ picks: [info("docs").path, info("src").path] });
	fx.window.project = info("src");
	assert.deepEqual(await fx.opening.pick(fx.window), { status: "elsewhere" });
	assert.deepEqual(await fx.opening.pick(fx.window), { status: "opened", project: info("src") });
	assert.deepEqual(fx.did, ["create docs"]);
});

test("opening, on real tabs: a project open in a tab, a closed one, a new one, and an existing project opened from the empty tab", async () => {
	let views = 100;
	const tabs = new Tabs<number>({ createView: () => views++, contentsId: (view) => view, ownerClosed: () => {}, forget: () => {}, closeSettings: () => {}, closeView: () => {} });
	const opening = new Opening<Tab<number>>({
		tabs: () => tabs.all(),
		gone: (tab) => tabs.get(tab.id) !== tab,
		focus: (tab) => void tabs.select(tab.id),
		bind: (tab, project) => void (tab.project = project),
		create: (project) => void tabs.select(tabs.add(project).id),
		remove: (tab) => void tabs.stop(tab.id),
		pickFolder: async () => undefined,
		confirm: async () => true,
		request: async (_method, params) => ({ ok: true, path: (params as { key: string }).key === KEY ? info("src").path : info("docs").path }),
	});
	const names = () => tabs.strip().map((t) => `${t.id}:${t.project?.name ?? "open a project"}${t === tabs.selected() ? "*" : ""}`);
	const empty = tabs.select(tabs.add(null).id)!;
	// A tab with no project is bound.
	assert.deepEqual(await opening.openRecent(empty, { key: KEY }), { status: "opened", project: info("src") });
	assert.deepEqual(names(), ["1:src*"]);
	// From a project tab, a new project gets a new selected tab.
	assert.deepEqual(await opening.openTop(empty, undefined), { status: "elsewhere" });
	assert.deepEqual(names(), ["1:src", "2:docs*"]);
	// A project open in a tab is selected, and opens nowhere else.
	tabs.select(1);
	assert.deepEqual(await opening.openTop(tabs.get(1)!, undefined), { status: "elsewhere" });
	assert.deepEqual(names(), ["1:src", "2:docs*"]);
	tabs.select(1);
	// A closed one comes back, selected, at the end of the strip.
	tabs.get(2)!.open = false;
	assert.deepEqual(await opening.openTop(tabs.get(1)!, undefined), { status: "elsewhere" });
	assert.deepEqual(names(), ["1:src", "2:docs*"]);
	// An existing project opened from the "Open a project" tab selects its tab, and the empty tab goes.
	const asked = tabs.add(null);
	tabs.select(asked.id);
	assert.deepEqual(names(), ["1:src", "2:docs", "3:open a project*"]);
	assert.deepEqual(await opening.openRecent(asked, { key: KEY }), { status: "elsewhere" });
	assert.deepEqual(names(), ["1:src*", "2:docs"]);
	assert.equal(tabs.get(asked.id), undefined);
	// That tab is gone, so a late answer for it opens nothing.
	assert.deepEqual(await opening.openRecent(asked, { key: KEY }), { status: "canceled" });
	assert.deepEqual(tabs.all().map((t) => t.id), [1, 2]);
});

test("⌘O from a project, on real tabs: the \"Open a project\" tab is selected or made, and its picker opens there; a project already in a tab is selected", async () => {
	let views = 100;
	const tabs = new Tabs<number>({ createView: () => views++, contentsId: (view) => view, ownerClosed: () => {}, forget: () => {}, closeSettings: () => {}, closeView: () => {} });
	const picks: (string | undefined)[] = [];
	const opening = new Opening<Tab<number>>({
		tabs: () => tabs.all(),
		gone: (tab) => tabs.get(tab.id) !== tab,
		focus: (tab) => void tabs.select(tab.id),
		bind: (tab, project) => void (tab.project = project),
		create: (project) => void tabs.select(tabs.add(project).id),
		remove: (tab) => void tabs.stop(tab.id),
		pickFolder: async () => picks.shift(),
		confirm: async () => true,
		request: async () => ({ ok: true, path: info("src").path }),
	});
	const names = () => tabs.strip().map((t) => `${t.project?.name ?? "open a project"}${t === tabs.selected() ? "*" : ""}`);
	tabs.select(tabs.add(info("docs")).id);
	// As main's openFromEmpty: the empty tab, made since there is none, then its page asks project:open, here opening.pick.
	const empty = tabs.add(null);
	tabs.select(empty.id);
	assert.deepEqual(names(), ["docs", "open a project*"]);
	picks.push(info("src").path);
	assert.deepEqual(await opening.pick(empty), { status: "opened", project: info("src") }, "a new project opens in that tab");
	assert.deepEqual(names(), ["docs", "src*"]);
	// Again from src: the empty tab is made again; picking docs selects its tab, and the empty tab goes.
	const again = tabs.add(null);
	assert.equal(tabs.add(null), again, "at most one \"Open a project\" tab: ⌘O twice selects the same one");
	tabs.select(again.id);
	picks.push(info("docs").path);
	assert.deepEqual(await opening.pick(again), { status: "elsewhere" });
	assert.deepEqual(names(), ["docs*", "src"]);
	assert.equal(tabs.get(again.id), undefined);
	// Cancelled: nothing changes, the empty tab stays.
	const third = tabs.add(null);
	tabs.select(third.id);
	assert.deepEqual(await opening.pick(third), { status: "canceled" });
	assert.deepEqual(names(), ["docs", "src", "open a project*"]);
	// main sends the command to that page, at once or after its first report.
	const main = readFileSync(new URL("./main.ts", import.meta.url), "utf8");
	assert.ok(main.includes('const tab = addTab(null);\n\tselectTab(tab);\n\tif (tab.report === QUIET) awaitingOpen.add(tab.id);\n\telse send(tab.id, "menu:command", { type: "open-project" } satisfies MenuCommand);'));
	assert.ok(main.includes('if (awaitingOpen.delete(tab.id)) send(tab.id, "menu:command", { type: "open-project" } satisfies MenuCommand);'));
	assert.ok(main.includes('{ label: "Open Project…", accelerator: "CmdOrCtrl+O", click: openFromEmpty },'));
});

test("open recent from main (the list, File → Open Recent): never into a page that didn't ask: a new tab, or its tab; the empty tab it was asked from goes", async () => {
	let views = 100;
	const tabs = new Tabs<number>({ createView: () => views++, contentsId: (view) => view, ownerClosed: () => {}, forget: () => {}, closeSettings: () => {}, closeView: () => {} });
	const opening = new Opening<Tab<number>>({
		tabs: () => tabs.all(),
		gone: (tab) => tabs.get(tab.id) !== tab,
		focus: (tab) => void tabs.select(tab.id),
		bind: (tab, project) => void (tab.project = project),
		create: (project) => void tabs.select(tabs.add(project).id),
		remove: (tab) => void tabs.stop(tab.id),
		pickFolder: async () => undefined,
		confirm: async () => true,
		request: async (method, params) => method === "recent:list"
			? { ok: true, projects: [{ key: KEY, name: "src", path: "~/src", missing: false }] }
			: { ok: true, path: (params as { key: string }).key === KEY ? info("src").path : info("docs").path },
	});
	const names = () => tabs.strip().map((t) => `${t.project?.name ?? "open a project"}${t === tabs.selected() ? "*" : ""}`);
	assert.deepEqual((await opening.saved()).map((p) => p.key), [KEY]);
	const empty = tabs.add(null);
	tabs.select(empty.id);
	assert.deepEqual(await opening.openSaved(empty, { key: KEY }), { status: "elsewhere" }, "not bound into the open screen");
	assert.deepEqual(names(), ["src*"]);
	assert.equal(tabs.get(empty.id), undefined);
	const other = "fedcba9876543210fedcba9876543210";
	assert.deepEqual(await opening.openSaved(tabs.selected()!, { key: other }), { status: "elsewhere" });
	assert.deepEqual(names(), ["src", "docs*"]);
	assert.deepEqual(await opening.openSaved(tabs.selected()!, { key: KEY }), { status: "elsewhere" });
	assert.deepEqual(names(), ["src*", "docs"], "already in a tab: selected");
	for (const bad of [undefined, { key: "x" }, { key: KEY, path: "/" }]) assert.deepEqual(await opening.openSaved(tabs.selected()!, bad), { status: "error", error: REFUSED });
});

test("opening: a refused folder opens nothing and says its name and reason; a dropped tab opens nothing", async () => {
	const file = join(REPO, "package.json");
	const refused = { status: "error", error: "Lokkit can't open “package.json”: It isn't a folder.", refused: { name: "package.json", reason: "It isn't a folder." } };
	const dropped = setup();
	assert.deepEqual(await dropped.opening.openDropped(dropped.window, { path: file }), refused);
	const recent = setup({ answers: saved(join(REPO, "no-such-folder")) });
	assert.deepEqual(await recent.opening.openRecent(recent.window, { key: KEY }), {
		status: "error", error: "Lokkit can't open “no-such-folder”: It doesn't exist or can't be read.", refused: { name: "no-such-folder", reason: "It doesn't exist or can't be read." },
	});
	const picked = setup({ picks: [file, info("src").path] });
	assert.deepEqual(await picked.opening.pick(picked.window), refused);
	picked.window.closed = true;
	assert.deepEqual(await picked.opening.pick(picked.window), { status: "canceled" });
	for (const fx of [dropped, recent, picked]) assert.deepEqual([fx.did, fx.window.project], [[], null]);
});

test("onboarding: open-top opens the project's repository from its top folder, asked of the server, through the same check", async () => {
	const top = (path: string) => ({ "project:top": { ok: true, path } });
	const web = info("src");
	// A tab with a project keeps it: the top folder gets a new tab, or the one that has it is selected.
	const fresh = setup({ answers: top(REPO) });
	fresh.window.project = web;
	assert.deepEqual(await fresh.opening.openTop(fresh.window, undefined), { status: "elsewhere" });
	assert.deepEqual(fresh.did, [`create ${REPO.split("/").at(-1)}`]);
	assert.deepEqual(fresh.asked, [["project:top", { project: web.path }]]);
	assert.equal(fresh.window.project, web);
	const open = setup({ answers: top(info("docs").path) });
	open.window.project = web;
	open.windows.push({ name: "second", project: info("docs") });
	assert.deepEqual(await open.opening.openTop(open.window, undefined), { status: "elsewhere" });
	assert.deepEqual(open.did, ["focus second"]);
	// A top folder checkProject refuses opens nothing and gives its reason: here "/", which holds the temp folders.
	const root = setup({ answers: top("/") });
	root.window.project = web;
	const refused = await root.opening.openTop(root.window, undefined);
	assert.equal(refused.status, "error");
	assert.match((refused as { refused: { reason: string } }).refused.reason, /^It contains a temporary folder/);
	assert.deepEqual([root.did, root.window.project], [[], web]);
	// No project, or any payload, is refused before the server is asked; the server's own refusal is passed on.
	const none = setup({ answers: top(REPO) });
	assert.deepEqual(await none.opening.openTop(none.window, undefined), { status: "error", error: REFUSED });
	none.window.project = web;
	for (const payload of [{}, null, { path: REPO }, "x"]) assert.deepEqual(await none.opening.openTop(none.window, payload), { status: "error", error: REFUSED });
	assert.deepEqual([none.asked, none.did], [[], []]);
	const gone = setup({ answers: { "project:top": { ok: false, error: "This project isn't inside a repository any more, or it is the top folder now." } } });
	gone.window.project = web;
	assert.deepEqual(await gone.opening.openTop(gone.window, undefined), { status: "error", error: "This project isn't inside a repository any more, or it is the top folder now." });
	assert.deepEqual(gone.did, []);
});

test("opening: a drop with no path says where to drop from; a bad payload is refused before the server is asked", async () => {
	const fx = setup({ answers: { ...saved(info("src").path), "recent:list": { ok: true, projects: [] } } });
	assert.deepEqual(await fx.opening.openDropped(fx.window, { path: "" }), { status: "error", error: "Drop a folder from Finder." });
	const no = { status: "error", error: REFUSED };
	for (const bad of [undefined, null, KEY, {}, { key: KEY, path: "/x" }, { key: KEY, conversation: "c" }, { key: KEY.toUpperCase() }, { key: `${KEY}0` }, { key: "../x" }, { key: 7 }, [KEY]]) {
		assert.deepEqual(await fx.opening.openRecent(fx.window, bad), no, JSON.stringify(bad));
	}
	for (const bad of [undefined, null, "/x", {}, { path: 7 }, { path: null }, { path: info("src").path, key: KEY }, { path: `/${"x".repeat(4096)}` }]) {
		assert.deepEqual(await fx.opening.openDropped(fx.window, bad), no, JSON.stringify(bad)?.slice(0, 60));
	}
	for (const bad of [null, {}, "x"]) assert.deepEqual(await fx.opening.recent(fx.window, bad), { projects: [], error: REFUSED });
	assert.deepEqual([fx.asked, fx.did], [[], []]);
});

test("opening: a tab that already has a project is refused a recent and a drop; its list, for Settings, names its own project", async () => {
	const fx = setup({ answers: { ...saved(info("src").path), "recent:list": { ok: true, projects: [] } } });
	fx.window.project = info("docs");
	assert.deepEqual(await fx.opening.openRecent(fx.window, { key: KEY }), { status: "error", error: REFUSED });
	assert.deepEqual(await fx.opening.openDropped(fx.window, { path: info("src").path }), { status: "error", error: REFUSED });
	assert.deepEqual([fx.asked, fx.did], [[], []]);
	assert.deepEqual(await fx.opening.recent(fx.window, { key: KEY }), { projects: [], error: REFUSED });
	assert.deepEqual(await fx.opening.recent(fx.window, undefined), { projects: [] });
	assert.deepEqual([fx.asked, fx.did], [[["recent:list", { project: info("docs").path }]], []]);
});

test("opening: a key the server doesn't know opens nothing; the list passes through, or says why it can't be read", async () => {
	const unknown = setup({ answers: { "recent:path": { ok: false, error: "Lokkit no longer has that project saved." } } });
	assert.deepEqual(await unknown.opening.openRecent(unknown.window, { key: KEY }), { status: "error", error: "Lokkit no longer has that project saved." });
	assert.deepEqual(unknown.asked, [["recent:path", { key: KEY }]]);
	assert.deepEqual(unknown.did, []);
	const project = { key: KEY, name: "app", path: "~/app", missing: false, ready: 0, conversations: [] };
	const listed = setup({ answers: { "recent:list": { ok: true, projects: [project], selected: KEY } } });
	assert.deepEqual(await listed.opening.recent(listed.window, undefined), { projects: [project], selected: KEY });
	const failed = setup({ answers: { "recent:list": { ok: false, error: "no" } } });
	assert.deepEqual(await failed.opening.recent(failed.window, undefined), { projects: [], error: "no" });
});

const moved = (extra: Record<string, unknown> = {}) => ({ "relink:list": { ok: true, orphans: [{ key: KEY, path: "/old/app", plans: 1, threads: 2, builds: 1 }] }, "relink:apply": { ok: true }, ...extra });

test("locate: pick, check, confirm, move the state, then open, in that order", async () => {
	const fx = setup({ picks: [info("src").path], answers: moved() });
	assert.deepEqual(await fx.opening.locate(fx.window, { key: KEY }), { status: "opened", project: info("src") });
	assert.deepEqual(fx.did, ["relink", "bind first src"]);
	assert.deepEqual(fx.asked, [["relink:list", undefined], ["relink:apply", { key: KEY, project: info("src").path }]]);
	assert.equal(fx.confirmed.length, 1);
	assert.match(fx.confirmed[0]!, /^Move the saved state of \/old\/app into src\? .* 1 unmerged Build can't be resumed or merged after the move/);
	// A folder already open in another tab: its state joins that project there, that tab is selected, and the empty one goes.
	const open = setup({ picks: [info("src").path], answers: moved() });
	open.windows.push({ name: "second", project: info("src") });
	assert.deepEqual(await open.opening.locate(open.window, { key: KEY }), { status: "elsewhere" });
	assert.deepEqual([open.did, open.window.project], [["relink", "focus second", "remove first"], null]);
});

test("locate: Cancel at the picker or the confirmation, or a tab dropped meanwhile, changes nothing", async () => {
	const picker = setup({ picks: [undefined], answers: moved() });
	const confirmation = setup({ picks: [info("src").path], answers: moved(), confirm: () => false });
	const closed = setup({ picks: [info("src").path], answers: moved(), confirm: (w) => (w.closed = true) });
	const taken = setup({ picks: [info("src").path], answers: moved(), confirm: (w) => ((w.project = info("docs")), true) });
	for (const [fx, asks] of [[picker, 0], [confirmation, 1], [closed, 1], [taken, 1]] as const) {
		assert.deepEqual(await fx.opening.locate(fx.window, { key: KEY }), { status: "canceled" });
		assert.equal(fx.confirmed.length, asks);
		assert.deepEqual(fx.did, [], "nothing moved, nothing opened");
	}
});

test("locate: a refused choice, a key that isn't an orphan and a failed re-link open nothing and say why", async () => {
	const refused = setup({ picks: [join(REPO, "package.json")], answers: moved() });
	assert.deepEqual(await refused.opening.locate(refused.window, { key: KEY }), {
		status: "error", error: "Lokkit can't open “package.json”: It isn't a folder.", refused: { name: "package.json", reason: "It isn't a folder." },
	});
	assert.deepEqual([refused.confirmed, refused.did], [[], []]);
	const found = setup({ picks: [info("src").path], answers: moved({ "relink:list": { ok: true, orphans: [] } }) });
	assert.deepEqual(await found.opening.locate(found.window, { key: KEY }), { status: "error", error: "That project's folder isn't missing any more, or Lokkit no longer has it saved." });
	assert.deepEqual([found.confirmed, found.did], [[], []]);
	const unlisted = setup({ picks: [info("src").path], answers: moved({ "relink:list": { ok: false, error: "no list" } }) });
	assert.deepEqual(await unlisted.opening.locate(unlisted.window, { key: KEY }), { status: "error", error: "no list" });
	const failed = setup({ picks: [info("src").path], answers: moved({ "relink:apply": { ok: false, error: "Lokkit can't copy plan p-1 (EACCES)." } }) });
	assert.deepEqual(await failed.opening.locate(failed.window, { key: KEY }), { status: "error", error: "Lokkit can't copy plan p-1 (EACCES)." });
	assert.deepEqual([failed.did, failed.window.project], [["relink"], null], "tried, and nothing opened");
	// A request that throws, as when the server is gone, is an error too.
	const gone = setup({ picks: [info("src").path], answers: { "relink:list": moved()["relink:list"] } });
	assert.deepEqual(await gone.opening.locate(gone.window, { key: KEY }), { status: "error", error: "no answer for relink:apply" });
	assert.equal(gone.window.project, null);
});

test("locate: a bad payload, or a tab with a project, is refused before anything is asked", async () => {
	const fx = setup({ picks: [info("src").path], answers: moved() });
	for (const bad of [undefined, KEY, {}, { key: "x" }, { key: KEY, project: info("src").path }]) assert.deepEqual(await fx.opening.locate(fx.window, bad), { status: "error", error: REFUSED });
	fx.window.project = info("docs");
	assert.deepEqual(await fx.opening.locate(fx.window, { key: KEY }), { status: "error", error: REFUSED });
	assert.deepEqual([fx.asked, fx.confirmed, fx.did], [[], [], []]);
	// File → Re-link Moved Project…: the same confirmation and move, for a tab that has a project.
	const orphan = moved()["relink:list"].orphans[0]!;
	assert.deepEqual(await fx.opening.relink(fx.window, orphan, info("docs")), { ok: true });
	assert.match(fx.confirmed[0]!, /^Move the saved state of \/old\/app into docs\?/);
	assert.deepEqual(fx.asked, [["relink:apply", { key: KEY, project: info("docs").path }]]);
});

test("locate: against a real store, both cancels keep the old state, and a success opens with the old conversations", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "lokkit-locate-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const store = new Store(root);
	const old = "/no/such/lokkit/app";
	const id = "11111111-1111-4111-8111-111111111111";
	store.upsertThread(old, { id, cli: "claude", mode: "home", title: "Auth refactor", createdAt: "2026-12-10T12:00:00.000Z", lastActiveAt: "2026-12-10T12:00:00.000Z" });
	const answers = {
		get "relink:list"() { return { ok: true, orphans: store.orphans() }; },
		get "relink:apply"() { return { ok: true, state: store.relink(projectKey(old), info("src").path) }; },
	};
	const key = { key: projectKey(old) };
	for (const options of [{ picks: [undefined] }, { picks: [info("src").path], confirm: () => false }]) {
		const fx = setup({ ...options, answers });
		assert.deepEqual(await fx.opening.locate(fx.window, key), { status: "canceled" });
		assert.equal(store.snapshot(old).threads.length, 1);
		assert.deepEqual(store.snapshot(info("src").path).threads, []);
	}
	const fx = setup({ picks: [info("src").path], answers });
	assert.deepEqual(await fx.opening.locate(fx.window, key), { status: "opened", project: info("src") });
	assert.deepEqual(store.snapshot(info("src").path).threads.map((x) => x.title), ["Auth refactor"]);
	assert.deepEqual(store.orphans(), []);
	// The key is gone with the old folder, so a second try is refused.
	const again = setup({ picks: [info("src").path], answers });
	assert.equal((await again.opening.locate(again.window, key)).status, "error");
	assert.deepEqual(again.did, []);
});

test("launch: the last project opens the first window, unless there is none, its folder is gone or refused, or the request fails", async (t) => {
	const logged = t.mock.method(console, "error", () => {});
	const last = (answer: unknown) => setup({ answers: { "last:get": answer } }).opening.last();
	assert.deepEqual(await last({ ok: true, path: info("src").path }), info("src"));
	assert.equal(await last({ ok: true }), undefined, "nothing saved");
	assert.equal(await last({ ok: true, path: join(REPO, "no-such-folder") }), undefined, "moved or deleted");
	assert.equal(await last({ ok: true, path: realpathSync(tmpdir()) }), undefined, "refused by checkProject");
	assert.equal(logged.mock.callCount(), 0, "none of these is a failure");
	assert.equal(await last({ ok: false, error: "no store" }), undefined);
	assert.equal(await setup().opening.last(), undefined, "the request itself fails");
	assert.equal(logged.mock.callCount(), 2);
	assert.match(String(logged.mock.calls[0]!.arguments[0]), /couldn't find the last project: no store/);
});

test("launch: a project tab's path is saved as the last project; a failure is logged and goes no further", async (t) => {
	const logged = t.mock.method(console, "error", () => {});
	const fx = setup({ answers: { "last:set": { ok: true } } });
	await fx.opening.remember(info("src"));
	assert.deepEqual(fx.asked, [["last:set", { path: info("src").path }]]);
	assert.equal(logged.mock.callCount(), 0);
	await setup({ answers: { "last:set": { ok: false, error: "disk full" } } }).opening.remember(info("src"));
	await setup().opening.remember(info("src"));
	assert.equal(logged.mock.callCount(), 2);
	// main saves it whenever a tab gets a project, a tab is selected or the window is focused, and reopens it only at start.
	const main = readFileSync(join(REPO, "src/app/main/main.ts"), "utf8");
	const body = (name: string) => main.slice(main.indexOf(`function ${name}(`), main.indexOf("\n}\n", main.indexOf(`function ${name}(`)));
	assert.ok(body("bindProject").includes("remember(project);"));
	// Saving it refreshes File → Open Recent from the server's list.
	assert.ok(body("remember").includes("void opening.remember(project).then(refreshMenu);"));
	assert.ok(body("selectTab").includes("if (!tab.project || quitting) return;\n\tremember(tab.project);"));
	assert.ok(main.includes("if (state?.project && !quitting) remember(state.project);"));
	assert.equal(main.split("opening.last()").length, 2);
	assert.ok(main.indexOf("await startServer()") < main.indexOf("createWindow(await opening.last());"));
	// The Dock icon, a second start and ⌘O with no window still open one, on the "Open a project" tab.
	// The Dock icon and a second start show the hidden window: it exists until Quit, so counting windows can't tell.
	assert.ok(main.includes('app.on("activate", () => {\n\t\t\tconst shown = live();\n\t\t\tif (shown) shown.show();\n\t\t\telse createWindow();\n\t\t});'));
	assert.ok(main.includes("if (shown.isMinimized()) shown.restore();\n\t\t\tshown.show();\n\t\t\tshown.focus();\n\t\t} else if (app.isReady()) {\n\t\t\tcreateWindow();"));
	assert.doesNotMatch(main, /getAllWindows/);
	assert.ok(main.includes("if (!shownWindow()) return createWindow();"), "⌘O with no window makes one");
	assert.ok(body("createWindow").includes("selectTab(addTab(project ?? null));"));
});

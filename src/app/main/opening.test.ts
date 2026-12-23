import { strict as assert } from "node:assert";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Opening } from "./opening.ts";
import { REFUSED, type ProjectInfo } from "./policy.ts";

// Real folders that aren't temp: checkProject refuses temp folders.
const REPO = realpathSync(fileURLToPath(new URL("../../..", import.meta.url)));
const info = (name: string): ProjectInfo => ({ path: join(REPO, name), name });
const KEY = "0123456789abcdef0123456789abcdef";

interface FakeWindow {
	name: string;
	project: ProjectInfo | null;
	closed?: boolean;
}

/** An Opening over fake windows and a fake server. `did` records each call that changes something, in order. */
function setup(options: { picks?: (string | undefined)[]; answers?: Record<string, unknown> } = {}) {
	const did: string[] = [];
	const window: FakeWindow = { name: "first", project: null };
	const windows: FakeWindow[] = [window];
	const picks = [...(options.picks ?? [])];
	const asked: [string, unknown][] = [];
	const opening = new Opening<FakeWindow>({
		windows: () => windows,
		closed: (w) => w.closed === true,
		focus: (w) => void did.push(`focus ${w.name}`),
		bind: (w, project) => {
			w.project = project;
			did.push(`bind ${w.name} ${project.name}`);
		},
		create: (project) => void did.push(`create ${project.name}`),
		pickFolder: async () => picks.shift(),
		request: async (method, params) => {
			asked.push([method, params]);
			if (!(method in (options.answers ?? {}))) throw new Error(`no answer for ${method}`);
			return options.answers![method];
		},
	});
	return { opening, window, windows, did, asked };
}

const saved = (path: string) => ({ "recent:path": { ok: true, path } });

test("opening: the picker, a recent and a drop open a checked folder in the window that has no project", async () => {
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

test("opening: one window per project: another window that has it comes forward, and this one stays as it is", async () => {
	for (const run of [
		(fx: ReturnType<typeof setup>) => fx.opening.pick(fx.window),
		(fx: ReturnType<typeof setup>) => fx.opening.openRecent(fx.window, { key: KEY }),
		(fx: ReturnType<typeof setup>) => fx.opening.openDropped(fx.window, { path: info("src").path }),
	]) {
		const fx = setup({ picks: [info("src").path], answers: saved(info("src").path) });
		fx.windows.push({ name: "second", project: info("src") });
		assert.deepEqual(await run(fx), { status: "elsewhere" });
		assert.deepEqual(fx.did, ["focus second"]);
		assert.equal(fx.window.project, null);
	}
	// From a window with a project, the picker opens another in a new window, and the same one where it is.
	const fx = setup({ picks: [info("docs").path, info("src").path] });
	fx.window.project = info("src");
	assert.deepEqual(await fx.opening.pick(fx.window), { status: "elsewhere" });
	assert.deepEqual(await fx.opening.pick(fx.window), { status: "opened", project: info("src") });
	assert.deepEqual(fx.did, ["create docs"]);
});

test("opening: a refused folder opens nothing and says its name and reason; a closed window opens nothing", async () => {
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

test("opening: a window that already has a project is refused all three", async () => {
	const fx = setup({ answers: { ...saved(info("src").path), "recent:list": { ok: true, projects: [] } } });
	fx.window.project = info("docs");
	assert.deepEqual(await fx.opening.openRecent(fx.window, { key: KEY }), { status: "error", error: REFUSED });
	assert.deepEqual(await fx.opening.openDropped(fx.window, { path: info("src").path }), { status: "error", error: REFUSED });
	assert.deepEqual(await fx.opening.recent(fx.window, undefined), { projects: [], error: REFUSED });
	assert.deepEqual([fx.asked, fx.did], [[], []]);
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

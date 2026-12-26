import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { ProjectInfo } from "./policy.ts";
import { Tabs } from "./tabs.ts";

const project = (name: string): ProjectInfo => ({ path: `/Users/me/${name}`, name });

/** Tabs over fake views: each view is its webContents id, from 100 up; the strip and the overlay are 1 and 2. */
function setup() {
	let next = 100;
	const made: number[] = [];
	const tabs = new Tabs<number>({
		createView: (id) => {
			made.push(id);
			return next++;
		},
		contentsId: (view) => view,
	});
	const strip = () => tabs.strip().map((t) => `${t.project?.name ?? "open a project"}${t === tabs.selected() ? "*" : ""}`);
	return { tabs, made, strip, STRIP: 1, OVERLAY: 2 };
}

test("tabs: ids count from 1 and are never reused after a removal; each tab holds its view, project, open and order", () => {
	const { tabs, made } = setup();
	const a = tabs.add(project("a"));
	const b = tabs.add(project("b"));
	assert.deepEqual([a.id, b.id], [1, 2]);
	assert.deepEqual(a, { id: 1, view: 100, project: project("a"), open: true, order: 1 });
	tabs.remove(b.id);
	tabs.remove(a.id);
	const c = tabs.add(project("c"));
	assert.equal(c.id, 3, "the server refuses a stopped owner for good, so 1 and 2 never come back");
	assert.deepEqual(made, [1, 2, 3]);
});

test("tabs: invariant 10: with two tabs, each sender id finds only its own tab, and the strip's and overlay's ids find none", () => {
	const { tabs, STRIP, OVERLAY } = setup();
	const a = tabs.add(project("a"));
	const b = tabs.add(project("b"));
	assert.equal(tabs.bySender(a.view), a);
	assert.equal(tabs.bySender(b.view), b);
	assert.notEqual(tabs.bySender(a.view), b);
	for (const other of [STRIP, OVERLAY, 0, -1, 999]) assert.equal(tabs.bySender(other), undefined, `id ${other}`);
	// A closed tab's page still reports, so it is still found; a dropped one isn't.
	b.open = false;
	assert.equal(tabs.bySender(b.view), b);
	tabs.remove(b.id);
	assert.equal(tabs.bySender(b.view), undefined);
	assert.equal(tabs.byProject(project("b").path), undefined);
	assert.equal(tabs.byProject(project("a").path), a);
});

test("tabs: the tab without a project is the \"Open a project\" tab, and there is at most one", () => {
	const { tabs, made } = setup();
	const empty = tabs.add(null);
	assert.equal(empty.project, null);
	assert.equal(tabs.add(null), empty);
	tabs.add(project("a"));
	assert.equal(tabs.add(null), empty);
	assert.equal(tabs.all().filter((t) => !t.project).length, 1);
	assert.deepEqual(made, [1, 2]);
});

test("tabs: removing the selected tab selects the one to its right, or else the one to its left; another's removal keeps the selection", () => {
	const { tabs, strip } = setup();
	const [a, b, c] = ["a", "b", "c"].map((name) => tabs.add(project(name)));
	tabs.select(b!.id);
	tabs.remove(b!.id);
	assert.deepEqual(strip(), ["a", "c*"]);
	tabs.remove(c!.id);
	assert.deepEqual(strip(), ["a*"], "no tab to its right: the one to its left");
	const d = tabs.add(project("d"));
	tabs.remove(d.id);
	assert.deepEqual(strip(), ["a*"], "not selected: the selection stays");
	assert.equal(tabs.selected(), a);
	// Order is the strip's, not the list's: a closed tab that comes back is at the end.
	const e = tabs.add(project("e"));
	const f = tabs.add(project("f"));
	e.open = false;
	tabs.select(e.id);
	assert.deepEqual(strip(), ["a", "f", "e*"]);
	tabs.remove(e.id);
	assert.deepEqual(strip(), ["a", "f*"], "the last in the strip: the one to its left");
});

test("tabs: removing the last open tab leaves one \"Open a project\" tab, selected", () => {
	const { tabs, strip } = setup();
	const a = tabs.add(project("a"));
	tabs.select(a.id);
	tabs.remove(a.id);
	assert.deepEqual(strip(), ["open a project*"]);
	const empty = tabs.selected()!;
	assert.equal(empty.id, 2);
	// The "Open a project" tab itself, removed last, is replaced by a new one with a new id.
	tabs.remove(empty.id);
	assert.deepEqual(strip(), ["open a project*"]);
	assert.equal(tabs.selected()!.id, 3);
	// A closed tab alone doesn't count as open: the empty tab is still made.
	const b = tabs.add(project("b"));
	tabs.select(b.id);
	tabs.remove(3);
	assert.deepEqual(strip(), ["b*"]);
	const c = tabs.add(project("c"));
	c.open = false;
	tabs.remove(b.id);
	assert.deepEqual(strip(), ["open a project*"]);
	assert.equal(tabs.get(c.id), c, "the closed tab is kept");
});

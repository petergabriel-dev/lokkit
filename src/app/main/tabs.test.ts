import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { ProjectInfo, TabReport } from "./policy.ts";
import { ANNOUNCE, fromRecent, KeepAwake, QUIET, Tabs } from "./tabs.ts";

const project = (name: string): ProjectInfo => ({ path: `/Users/me/${name}`, name });

/** Tabs over fake views: each view is its webContents id, from 100 up; the strip and the overlay are 1 and 2. */
function setup() {
	let next = 100;
	const made: number[] = [];
	/** The calls that end a tab, in order. */
	const ended: string[] = [];
	/** The tabs told to close Settings, in order. */
	const settings: number[] = [];
	const tabs = new Tabs<number>({
		createView: (id) => {
			made.push(id);
			return next++;
		},
		contentsId: (view) => view,
		ownerClosed: (id, final) => ended.push(`owner:closed ${id} ${final}`),
		forget: (path) => ended.push(`forget ${path}`),
		closeView: (view) => ended.push(`close view ${view}`),
		closeSettings: (id) => settings.push(id),
	});
	const strip = () => tabs.strip().map((t) => `${t.project?.name ?? "open a project"}${t === tabs.selected() ? "*" : ""}`);
	return { tabs, made, ended, settings, strip, STRIP: 1, OVERLAY: 2 };
}

test("tabs: ids count from 1 and are never reused after a removal; each tab holds its view, project, open and order", () => {
	const { tabs, made } = setup();
	const a = tabs.add(project("a"));
	const b = tabs.add(project("b"));
	assert.deepEqual([a.id, b.id], [1, 2]);
	assert.deepEqual(a, { id: 1, view: 100, project: project("a"), open: true, order: 1, report: QUIET, finished: false, unseenError: false, back: false });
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

// --- Tab state rules (D1–D10): the clock is passed in ---

const MIN = 60_000;
const r = (extra: Partial<TabReport> = {}): TabReport => ({ ...QUIET, ...extra });
/** Three projects, a selected; b and c out of view. */
function three() {
	const t = setup();
	const [a, b, c] = ["alpha", "beta", "gamma"].map((name) => t.tabs.add(project(name)));
	t.tabs.select(a!.id);
	return { ...t, a: a!, b: b!, c: c! };
}

test("tab state order: Needs you wins over working, working over Finished; the tab in view, in a shown window, shows nothing", () => {
	const { tabs, a, b } = three();
	tabs.apply(b.id, r({ working: true }), 0);
	assert.equal(tabs.state(b), "working");
	tabs.apply(b.id, r({ working: true, needs: 1 }), 0);
	assert.equal(tabs.state(b), "needs", "needs wins over working");
	tabs.apply(b.id, r({ working: false, needs: 1 }), 0);
	assert.equal(tabs.state(b), "needs");
	tabs.apply(b.id, r({ working: true }), 0);
	tabs.apply(b.id, r(), 0);
	assert.equal(tabs.state(b), "finished");
	tabs.apply(b.id, r({ working: true }), 0);
	assert.equal(tabs.state(b), "working", "working again: the old Finished is gone");
	tabs.apply(b.id, r({ failed: 1, working: true }), 0);
	assert.equal(tabs.state(b), "needs", "an unseen failure is Needs you");
	// In view: nothing, whatever it is doing.
	tabs.apply(a.id, r({ needs: 3, working: true }), 0);
	assert.equal(tabs.state(a), "");
	// In a hidden window, the selected tab is out of view too.
	tabs.setShown(false);
	assert.equal(tabs.state(a), "needs");
	assert.equal(tabs.inView(a), false);
});

test("tab state: Finished is work ending out of view with nothing needing the user; not in view, and not with something waiting", () => {
	const { tabs, a, b, c } = three();
	tabs.apply(b.id, r({ working: true }), 0);
	assert.equal(tabs.apply(b.id, r(), MIN), undefined, "an open tab announces nothing");
	assert.equal(tabs.get(b.id)!.finished, true);
	tabs.apply(c.id, r({ working: true }), 0);
	tabs.apply(c.id, r({ needs: 1 }), 0);
	assert.equal(tabs.state(c), "needs", "ended with a question: Needs you, not Finished");
	tabs.apply(c.id, r(), 0);
	assert.equal(tabs.state(c), "", "answered: nothing, since it didn't finish out of view with nothing waiting");
	tabs.apply(a.id, r({ working: true }), 0);
	tabs.apply(a.id, r(), 0);
	assert.equal(tabs.get(a.id)!.finished, false, "ended in view: the user saw it");
	tabs.setShown(false);
	tabs.apply(a.id, r({ working: true }), 0);
	tabs.apply(a.id, r(), 0);
	assert.equal(tabs.state(a), "finished", "ended while the window was hidden");
});

test("tab state D2: looking clears Finished, by selecting it or showing the window; Needs you stays until it's answered", () => {
	const { tabs, a, b, c } = three();
	tabs.apply(b.id, r({ working: true }), 0);
	tabs.apply(b.id, r(), 0);
	tabs.apply(c.id, r({ needs: 2 }), 0);
	tabs.select(b.id);
	tabs.select(c.id);
	assert.equal(tabs.state(b), "", "looked at: Finished cleared");
	tabs.select(a.id);
	assert.equal(tabs.state(c), "needs", "looked at, not answered");
	tabs.apply(c.id, r(), 0);
	assert.equal(tabs.state(c), "", "answered");
	// Hidden, the selected tab's Finished waits for the window to show.
	tabs.setShown(false);
	tabs.apply(a.id, r({ working: true }), 0);
	tabs.apply(a.id, r(), 0);
	tabs.setShown(true);
	tabs.setShown(false);
	assert.equal(tabs.state(a), "", "showing the window is looking at its selected tab");
	// Selecting while the window is hidden isn't looking.
	tabs.apply(b.id, r({ working: true }), 0);
	tabs.apply(b.id, r(), 0);
	tabs.select(b.id);
	assert.equal(tabs.get(b.id)!.finished, true);
});

test("tab state D8: a failure out of view is Needs you until the user looks; in view, it isn't unseen", () => {
	const { tabs, a, b } = three();
	tabs.apply(b.id, r({ working: true }), 0);
	tabs.apply(b.id, r({ failed: 1 }), 0);
	assert.equal(tabs.state(b), "needs", "not Finished: that would be untrue");
	tabs.apply(b.id, r({ failed: 1 }), 0);
	assert.equal(tabs.state(b), "needs", "the same failure again stays unseen");
	tabs.select(b.id);
	tabs.select(a.id);
	assert.equal(tabs.state(b), "", "looked at: cleared, though the failed row is still there");
	tabs.apply(b.id, r({ failed: 2 }), 0);
	assert.equal(tabs.state(b), "needs", "a new failure");
	tabs.apply(a.id, r({ failed: 1 }), 0);
	assert.equal(tabs.get(a.id)!.unseenError, false, "failed in view: seen");
});

test("tab state D1: a closed tab comes back at the end of the strip, not selected and not focused", () => {
	const { tabs, strip, a, b } = three();
	tabs.apply(b.id, r({ working: true }), 0);
	tabs.close(b.id, 0);
	assert.deepEqual(strip(), ["alpha*", "gamma"]);
	const said = tabs.apply(b.id, r(), MIN);
	assert.deepEqual(strip(), ["alpha*", "gamma", "beta"], "at the end, and alpha keeps the selection");
	assert.equal(tabs.selected(), a);
	assert.equal(said, "beta has finished.");
	assert.equal(tabs.state(b), "finished");
	assert.equal(tabs.takeBack(b), true, "the strip plays its return");
	assert.equal(tabs.takeBack(b), false, "once");
});

test("tab state D3: a tab that needs the user when it closes waits in the list, and doesn't come back for that", () => {
	const { tabs, strip, b } = three();
	tabs.apply(b.id, r({ needs: 2 }), 0);
	assert.deepEqual(tabs.close(b.id, 0), { note: "needs", announce: "beta is closed and still needs you." });
	assert.equal(tabs.apply(b.id, r({ needs: 2 }), 0), undefined, "the same need, reported again");
	assert.equal(tabs.apply(b.id, r({ needs: 1 }), 0), undefined, "one answered elsewhere");
	assert.deepEqual(strip(), ["alpha*", "gamma"]);
	assert.deepEqual(tabs.list([], 0).closed.map((row) => [row.name, row.needs]), [["beta", true]]);
});

test("tab state D7: with several agents, a closed tab comes back when the last one finishes, not the first", () => {
	const { tabs, strip, b } = three();
	tabs.apply(b.id, r({ working: true, agents: ["claude", "codex"] }), 0);
	tabs.close(b.id, 0);
	assert.equal(tabs.apply(b.id, r({ working: true, agents: ["codex"] }), MIN), undefined, "one of two finished");
	assert.deepEqual(strip(), ["alpha*", "gamma"]);
	assert.equal(tabs.apply(b.id, r(), 2 * MIN), "beta has finished.");
	assert.deepEqual(strip(), ["alpha*", "gamma", "beta"]);
});

test("tab state D9: closed needing the user, it comes back for something new, a failure, or when its agents finish", () => {
	const fresh = () => {
		const t = three();
		t.tabs.apply(t.b.id, r({ needs: 1, working: true }), 0);
		t.tabs.close(t.b.id, 0);
		return t;
	};
	let t = fresh();
	assert.equal(t.tabs.apply(t.b.id, r({ needs: 2, working: true }), 0), "beta needs you.", "something new needs them");
	assert.equal(t.tabs.get(t.b.id)!.open, true);
	t = fresh();
	assert.equal(t.tabs.apply(t.b.id, r({ needs: 1 }), 0), "beta needs you.", "its remaining agents finished; it still needs you");
	t = fresh();
	assert.equal(t.tabs.apply(t.b.id, r({ needs: 1, failed: 1, working: true }), 0), "beta needs you.", "an agent failed");
	t = fresh();
	assert.equal(t.tabs.apply(t.b.id, r({ needs: 0, working: true }), 0), undefined, "answered elsewhere: nothing new");
	assert.equal(t.tabs.get(t.b.id)!.open, false);
});

test("tab state D10: closed with nothing running, waiting or unseen, a tab is under Recent and opens as it was left", () => {
	const { tabs, b, c } = three();
	assert.deepEqual(tabs.close(b.id, Date.UTC(2026, 11, 27, 10)), {}, "no note, nothing said");
	const list = tabs.list([], 0);
	assert.deepEqual(list.closed, []);
	assert.deepEqual(list.recent, [{ id: b.id, name: "beta", lastActiveAt: "2026-12-27T10:00:00.000Z" }]);
	// A finished tab, closed, is idle too; an unseen failure isn't.
	tabs.apply(c.id, r({ failed: 1 }), 0);
	assert.deepEqual(tabs.close(c.id, 0), { note: "needs", announce: "gamma is closed and still needs you." });
	// Opening it again is the same tab: its view and page, never a new one.
	const view = tabs.get(b.id)!.view;
	assert.equal(tabs.select(b.id), tabs.get(b.id));
	assert.equal(tabs.get(b.id)!.view, view);
	assert.equal(tabs.get(b.id)!.closedAt, undefined);
	assert.deepEqual(tabs.list([], 0).recent, []);
});

test("tab state: the announcement words are Lokkit's own, one per close and per return", () => {
	assert.equal(ANNOUNCE.closed("tidepool", "working"), "tidepool is closed and still working.");
	assert.equal(ANNOUNCE.closed("tidepool", "needs"), "tidepool is closed and still needs you.");
	assert.equal(ANNOUNCE.back("tidepool", "needs"), "tidepool needs you.");
	assert.equal(ANNOUNCE.back("tidepool", "finished"), "tidepool has finished.");
	const { tabs, b, c } = three();
	tabs.apply(b.id, r({ working: true }), 0);
	assert.deepEqual(tabs.close(b.id, 0), { note: "working", announce: "beta is closed and still working." });
	tabs.apply(c.id, r({ working: true, needs: 1 }), 0);
	assert.equal(tabs.close(c.id, 0).note, "needs", "needs wins over working");
	assert.equal(tabs.close(c.id, 0).announce, undefined, "closing a closed tab says nothing");
	// Closing the selected tab selects the next, as removing does.
	assert.equal(tabs.selected()?.project?.name, "alpha");
	tabs.close(tabs.selected()!.id, 0);
	assert.equal(tabs.selected()?.project, null, "the last open tab closing leaves an \"Open a project\" tab");
});

test("tab list: Closed, not finished in close order; Open in strip order; Recent, idle tabs and recents in no tab, newest first", () => {
	const { tabs, a, b, c } = three();
	const d = tabs.add(project("delta"));
	tabs.apply(c.id, r({ working: true, agents: ["claude", "codex"] }), 10 * MIN);
	tabs.apply(b.id, r({ needs: 1 }), 0);
	tabs.close(c.id, 12 * MIN);
	tabs.close(b.id, 13 * MIN);
	tabs.close(d.id, Date.UTC(2026, 11, 20));
	tabs.apply(a.id, r({ working: true }), 0);
	const recents = [
		{ key: "k-alpha", name: "alpha", path: "/Users/me/alpha", lastActiveAt: "2026-12-26T00:00:00.000Z" },
		{ key: "k-old", name: "old", path: "/Users/me/old", lastActiveAt: "2026-12-01T00:00:00.000Z" },
		{ key: "k-new", name: "new", path: "/Users/me/new", lastActiveAt: "2026-12-25T00:00:00.000Z" },
		{ key: "k-never", name: "never", path: "/Users/me/never" },
	];
	const list = tabs.list(recents, 22 * MIN);
	assert.deepEqual(list.closed, [
		{ id: c.id, name: "gamma", mark: "ring", agents: ["claude", "codex"], needs: false, workingMs: 12 * MIN },
		{ id: b.id, name: "beta", mark: "folder", agents: [], needs: true },
	]);
	assert.deepEqual(list.open, [{ id: a.id, name: "alpha", mark: "ring", state: "", current: true }]);
	assert.deepEqual(list.recent.map((row) => row.name), ["new", "delta", "old", "never"], "alpha is in a tab; dateless last");
	assert.deepEqual(list.recent[1], { id: d.id, name: "delta", lastActiveAt: "2026-12-20T00:00:00.000Z" });
	assert.deepEqual(list.recent[0], { key: "k-new", name: "new", lastActiveAt: "2026-12-25T00:00:00.000Z" }, "the page never names a path");
});

// --- Closing hides; Stop ends (D11) ---

test("close tab: the project is hidden and keeps working: no owner:closed, its view and page kept; the next tab is selected", () => {
	const { tabs, ended, strip, a, b } = three();
	tabs.apply(a.id, r({ working: true }), 0);
	tabs.close(a.id, 0);
	assert.deepEqual(ended, [], "no owner:closed, nothing forgotten, no page closed");
	assert.deepEqual(strip(), ["beta*", "gamma"], "the tab to its right");
	assert.equal(tabs.get(a.id)!.open, false);
	assert.equal(tabs.get(a.id)!.view, 100, "its page kept, for when it comes back");
	assert.equal(tabs.get(a.id)!.report.working, true, "still working");
	assert.equal(tabs.selected(), tabs.get(b.id));
});

test("stop agents and close: owner:closed with final, then forget, then the page closes; the tab is dropped, with no confirmation", () => {
	const { tabs, ended, strip, a, b } = three();
	assert.equal(tabs.stop(a.id), a);
	assert.deepEqual(ended, ["owner:closed 1 true", "forget /Users/me/alpha", "close view 100"]);
	assert.equal(tabs.get(a.id), undefined);
	assert.deepEqual(strip(), ["beta*", "gamma"]);
	// Stop in the list, on a closed tab: the same.
	ended.length = 0;
	tabs.close(b.id, 0);
	tabs.stop(b.id);
	assert.deepEqual(ended, ["owner:closed 2 true", "forget /Users/me/beta", "close view 101"]);
	assert.equal(tabs.stop(b.id), undefined, "gone: nothing again");
	assert.deepEqual(ended.length, 3);
});

test("close other tabs: each other tab is hidden as by Close Tab, with no owner:closed; this one is selected", () => {
	const { tabs, ended, strip, a, b, c } = three();
	tabs.close(a.id, 0);
	tabs.select(b.id);
	tabs.apply(c.id, r({ working: true }), 0);
	const d = tabs.add(project("delta"));
	tabs.closeOthers(c.id, 0);
	assert.deepEqual(strip(), ["gamma*"]);
	assert.deepEqual(ended, []);
	assert.deepEqual([a, b, d].map((t) => tabs.get(t.id)!.open), [false, false, false]);
	assert.deepEqual(tabs.list([], 0).closed, [], "the others were idle: no note, nothing under Closed, not finished");
	assert.deepEqual(tabs.list([], 0).recent.map((row) => row.name).sort(), ["alpha", "beta", "delta"]);
});

test("the \"Open a project\" tab: closing it destroys it; the last open tab closing leaves one; alone, it stays", () => {
	const { tabs, ended, strip, a } = three();
	const empty = tabs.add(null);
	tabs.select(empty.id);
	tabs.close(empty.id, 0);
	assert.deepEqual(ended, [`owner:closed ${empty.id} true`, "close view 103"], "it has nothing to keep");
	assert.equal(tabs.get(empty.id), undefined);
	assert.deepEqual(strip(), ["alpha", "beta", "gamma*"], "the tab to its left");
	// Closing every project tab leaves one "Open a project" tab, selected; the projects stay closed, not stopped.
	ended.length = 0;
	for (const tab of tabs.strip()) tabs.close(tab.id, 0);
	assert.deepEqual(strip(), ["open a project*"]);
	assert.deepEqual(ended, []);
	assert.equal(tabs.get(a.id)!.open, false);
	// Alone, closing it would bring it straight back: it stays.
	const only = tabs.selected()!;
	tabs.close(only.id, 0);
	assert.equal(tabs.get(only.id), only);
	assert.deepEqual(ended, []);
	// With others open, Close Other Tabs from a project destroys it too.
	tabs.select(a.id);
	tabs.closeOthers(a.id, 0);
	assert.equal(tabs.get(only.id), undefined);
	assert.deepEqual(ended, [`owner:closed ${only.id} true`, "close view 104"]);
});

test("clear: as the window is destroyed (Quit), every tab, open or closed, is stopped and dropped", () => {
	const { tabs, ended, b } = three();
	tabs.close(b.id, 0);
	tabs.clear();
	assert.deepEqual(tabs.all(), []);
	assert.equal(tabs.selected(), undefined);
	assert.deepEqual(ended, [
		"owner:closed 1 true", "forget /Users/me/alpha", "close view 100",
		"owner:closed 2 true", "forget /Users/me/beta", "close view 101",
		"owner:closed 3 true", "forget /Users/me/gamma", "close view 102",
	]);
	assert.equal(tabs.add(project("again")).id, 4, "ids never come back");
});

test("tab list with the server's recents: one in an open tab and one in a closed tab are left out; the rest are, with \"~\" expanded and missing folders dropped", () => {
	const { tabs, b } = three();
	tabs.close(b.id, Date.UTC(2026, 11, 27));
	const server = [
		{ key: "k-alpha", name: "alpha", path: "~/alpha", missing: false, lastActiveAt: "2026-12-26T00:00:00.000Z" },
		{ key: "k-beta", name: "beta", path: "~/beta", missing: false, lastActiveAt: "2026-12-26T00:00:00.000Z" },
		{ key: "k-gone", name: "gone", path: "~/gone", missing: true },
		{ key: "k-out", name: "out", path: "/Volumes/work/out", missing: false, lastActiveAt: "2026-12-25T00:00:00.000Z" },
		{ key: "k-home", name: "me", path: "~", missing: false },
	];
	const recents = fromRecent(server, "/Users/me");
	assert.deepEqual(recents.map((r) => r.path), ["/Users/me/alpha", "/Users/me/beta", "/Volumes/work/out", "/Users/me"]);
	assert.deepEqual(tabs.list(recents, 0).recent, [
		{ id: b.id, name: "beta", lastActiveAt: "2026-12-27T00:00:00.000Z" },
		{ key: "k-out", name: "out", lastActiveAt: "2026-12-25T00:00:00.000Z" },
		{ key: "k-home", name: "me" },
	], "alpha is open in a tab; beta is its closed tab, not its saved project again");
});

// --- Settings (ProjectTabs.md, The gear) ---

test("settings: selecting another tab closes Settings in the tab being left, whatever selects it; picking the selected one closes its own", () => {
	const { tabs, settings, a, b, c } = three();
	tabs.select(b.id);
	assert.deepEqual(settings, [], "no Settings open: nothing is sent");
	tabs.apply(b.id, r({ settings: true }), 0);
	tabs.select(b.id);
	assert.deepEqual(settings, [], "selecting the same tab again, as a native dialog does, leaves it open");
	tabs.closeSettings(b);
	assert.deepEqual(settings, [b.id], "a pick of the selected tab closes it");
	tabs.select(a.id);
	assert.deepEqual(settings, [b.id, b.id], "a tab switch");
	// Closing the selected tab leaves it too; a stopped one has no page left to tell.
	tabs.apply(a.id, r({ settings: true }), 0);
	tabs.close(a.id, 0);
	assert.deepEqual(settings, [b.id, b.id, a.id]);
	tabs.select(c.id);
	settings.length = 0;
	tabs.apply(c.id, r({ settings: true }), 0);
	tabs.stop(c.id);
	assert.deepEqual(settings, []);
});

test("settings: a project under Settings is out of view: its tab says what needs the user, and closing Settings is looking at it", () => {
	const { tabs, a } = three();
	tabs.apply(a.id, r({ settings: true, working: true }), 0);
	assert.equal(tabs.inView(a), false);
	assert.equal(tabs.state(a), "working");
	tabs.apply(a.id, r({ settings: true }), 0);
	assert.equal(tabs.state(a), "finished");
	tabs.apply(a.id, r({ settings: true, needs: 1 }), 0);
	assert.equal(tabs.state(a), "needs");
	tabs.setShown(false);
	tabs.setShown(true);
	tabs.apply(a.id, r({ settings: true }), 0);
	assert.equal(tabs.state(a), "finished", "showing the window isn't looking at a covered project");
	tabs.apply(a.id, r(), 0);
	assert.deepEqual([tabs.inView(a), tabs.state(a), a.finished], [true, "", false]);
});

test("Keep the Mac awake: one blocker at most, held only while the switch is on and an agent works in any tab, open or closed", () => {
	const { tabs } = setup();
	const calls: string[] = [];
	let next = 0;
	const awake = new KeepAwake({ start: () => (calls.push(`start ${next}`), next++), stop: (id) => calls.push(`stop ${id}`) });
	let on = true;
	const update = () => awake.update(on && tabs.working());
	const [a, b] = [tabs.add(project("a")), tabs.add(project("b"))];
	const report = (id: number, working: boolean) => {
		tabs.apply(id, { ...QUIET, working, agents: working ? ["codex"] : [] }, 0);
		update();
	};
	update();
	assert.deepEqual(calls, [], "nothing works");
	report(a.id, true);
	report(b.id, true);
	report(a.id, true);
	assert.deepEqual(calls, ["start 0"], "never two; the first blocker's id is 0, and still counts as held");
	tabs.close(b.id, 0);
	report(a.id, false);
	assert.equal(b.open, false);
	assert.deepEqual(calls, ["start 0"], "a closed tab's agent works on");
	report(b.id, false);
	assert.deepEqual(calls, ["start 0", "stop 0"]);
	update();
	assert.deepEqual(calls, ["start 0", "stop 0"], "released once");
	report(a.id, true);
	on = false;
	update();
	assert.deepEqual(calls, ["start 0", "stop 0", "start 1", "stop 1"], "the switch goes off");
	on = true;
	update();
	tabs.crashed(a.id);
	update();
	assert.deepEqual(calls.slice(4), ["start 2", "stop 2"], "a page that crashed can't say its agents ended");
	report(a.id, true);
	tabs.clear();
	update();
	assert.deepEqual(calls.slice(6), ["start 3", "stop 3"]);
});

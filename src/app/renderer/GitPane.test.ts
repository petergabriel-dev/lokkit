import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { BranchView, CheckoutView, GitBranchesResult, GitState } from "../main/policy.ts";
import type { GitPaneProps } from "./GitPane.tsx";
import { iconWords, render } from "./render.ts";

const { AWAY_MS, BranchGroups, BranchList, gitReads, GitPane, READ_MS } = await import("./GitPane.tsx");

const HEAD = "9f1c2ab".padEnd(40, "0");
const MAIN: GitState = { branch: "main", head: HEAD, files: 3, remote: "GitHub", ahead: 0, behind: 0, check: {} };
const none = () => {};
const WORK: GitPaneProps["work"] = { open: undefined, said: undefined, onOpen: none, onCancel: () => undefined, commitsFirst: false, sync: { side: "push", branch: "main", remote: "GitHub", commits: undefined, pending: false, onGo: none, onCancel: none, onClose: none }, files: { branch: "main", files: undefined, ticked: new Set(), message: "", onTick: none, onMessage: none, onCommit: none, onRetry: none } };
const draw = (git: GitState | { unread: true }, more: { checkout?: CheckoutView; alert?: GitPaneProps["alert"]; work?: Partial<GitPaneProps["work"]> } = {}) => iconWords(render(GitPane, { git, onRead: none, onCheck: none, onCancelCheck: none, branches: async () => ({ ok: false as const, error: "" }), onSwitch: none, onCancelSwitch: none, ...more, work: { ...WORK, ...more.work } }));
/** The words of each row, icons in brackets, with the button's other words in its place. */
const rows = (html: string) => [...html.matchAll(/<div class="git-counts"[^>]*>(.*?)<\/div>|<(?:p|button)[^>]*>(.*?)<\/(?:p|button)>/g)].map(([, counts, row]) => (counts ?? row)!.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
/** The two panels, closed. */
const CLOSED = /(?:<div id="[^"]+" popover="auto" class="git-panel" data-size="(?:files|sync)" role="dialog" aria-label="[^"]*" tabindex="-1"><\/div>){2}/;
const second = (git: Partial<GitState>) => rows(draw({ ...MAIN, ...git }))[1];

test("git pane: every variant's first row, and only one with a list is a button", () => {
	const html = draw(MAIN);
	assert.match(html, /^<section class="git-pane" aria-label="Git" tabindex="-1"><button type="button" class="button button-quiet git-branch" popoverTarget="([^"]+)" aria-label="Branch: main" aria-haspopup="dialog" aria-expanded="false">/);
	assert.deepEqual(rows(html), ["[git-branch] main [chevron-down]", "3 uncommitted"]);
	assert.match(html, /<div id="([^"]+)" popover="auto" class="branch-list" role="dialog" aria-label="Branches"><\/div>/, "nothing is read until it opens");
	assert.match(html, new RegExp(`${CLOSED.source}</section>$`));
	assert.equal(html.match(/popoverTarget="([^"]+)"/)![1], html.match(/<div id="([^"]+)" popover="auto" class="branch-list"/)![1]);
	const detached = draw({ ...MAIN, branch: null });
	assert.deepEqual(rows(detached), ["[git-branch] No branch 9f1c2ab [chevron-down]", "3 uncommitted"]);
	assert.doesNotMatch(detached.match(/<button[^>]*>/)![0], /aria-label/, "it reads as its own words");
	for (const [busy, words] of [["merge", "Merge in progress"], ["rebase", "Rebase in progress"], ["cherry-pick", "Cherry-pick in progress"], ["revert", "Revert in progress"]] as const) {
		const html = draw({ ...MAIN, busy, ahead: 2, behind: 3 });
		assert.deepEqual(rows(html), ["[git-branch] main", words]);
		assert.doesNotMatch(html, /<button/);
	}
	assert.deepEqual(rows(draw({ ...MAIN, branch: null, busy: "rebase" })), ["[git-branch] No branch 9f1c2ab", "Rebase in progress"]);
	const first = draw({ branch: "main", head: null, files: 4, remote: "GitHub", check: {} });
	assert.deepEqual([rows(first), first.includes("<button")], [["[git-branch] main", "No commits yet"], false]);
	assert.match(draw({ unread: true }), /<p class="git-unread">Couldn&#x27;t read git here\.<button type="button" class="button button-quiet">Try again<\/button><\/p><\/section>$/, "never an old branch");
});

test("git pane: every second row", () => {
	assert.deepEqual([{ files: 0 }, { files: 1 }, { files: 3 }, { files: 5000 }, { files: 5001 }].map(second), ["Nothing to commit", "1 uncommitted", "3 uncommitted", "5000 uncommitted", "5000+ uncommitted"]);
	assert.equal(second({ behind: 3 }), "3 uncommitted [arrow-down]Pull 3");
	assert.equal(second({ ahead: 2, behind: 3 }), "3 uncommitted [arrow-down]Pull 3", "pull comes first");
	assert.equal(second({ ahead: 2 }), "3 uncommitted [arrow-up]Push 2");
	const { ahead: _, behind: __, ...local } = MAIN;
	assert.deepEqual(rows(draw(local))[1], "3 uncommitted [arrow-up]Push", "the remote doesn't have it");
	assert.deepEqual(rows(draw({ ...local, branch: null }))[1], "3 uncommitted", "no branch");
	assert.deepEqual(rows(draw({ branch: "main", head: HEAD, files: 0 }))[1], "Nothing to commit", "no remote");
	// Each is a button that opens its panel, named in full; on no branch both are text.
	const named = (html: string) => [...html.match(/<div class="git-counts">(.*?)<\/div>/)![1]!.matchAll(/<button type="button" class="([^"]*)" popoverTarget="([^"]+)" aria-label="([^"]*)" aria-haspopup="dialog" aria-expanded="(\w+)">/g)].map(([, looks, target, name, open]) => [looks, html.match(new RegExp(`<div id="${target}" popover="auto" class="git-panel" data-size="(\\w+)"`))![1], name, open]);
	assert.deepEqual(named(draw({ ...MAIN, ahead: 2 })), [["button button-quiet", "files", "3 uncommitted files", "false"], ["button", "sync", "Push 2 commits to GitHub", "false"]]);
	assert.deepEqual(named(draw({ ...MAIN, files: 1, behind: 1 })).map(([, , name]) => name), ["1 uncommitted file", "Pull 1 commit from GitHub"]);
	assert.deepEqual(named(draw({ ...local, branch: "tide-chart", remote: "upstream", files: 0 })).map(([, , name]) => name), ["Push tide-chart to upstream"]);
	assert.deepEqual(named(draw({ ...local, branch: null })), []);
	assert.deepEqual([named(draw(MAIN, { work: { open: "files" } }))[0]![3], named(draw({ ...MAIN, ahead: 2 }, { work: { open: "sync" } }))[1]![3]], ["true", "true"]);
	const counts = draw({ ...MAIN, ahead: 2 });
	assert.ok(counts.includes('<div role="status"></div>'), "a count that changes isn't announced; a switch is");
	assert.doesNotMatch(counts, /aria-live/);
});

test("git pane: a switch that waits, one that runs, and one that didn't happen", () => {
	const wait = (switching: Partial<NonNullable<GitState["switching"]>>, holder?: CheckoutView["holder"]) => {
		const html = draw({ ...MAIN, switching: { to: "map-tiles", isNew: false, commits: false, waits: true, ...switching } }, holder ? { checkout: { holder, waiting: [], merges: [] } } : {});
		assert.match(html, /<button type="button" class="button button-quiet git-branch" popoverTarget=/, "the list still opens");
		assert.doesNotMatch(html, /git-work|git-counts/, "in place of the counts");
		return html.match(/<div role="status"><div class="git-wait"><p>(.*?)<\/p><button type="button" class="button button-quiet">Cancel<\/button><\/div><\/div>/)![1];
	};
	const launch = { thread: "t", name: "Launch 2.4" };
	assert.equal(wait({}, launch), "<strong>Switching to map-tiles</strong> when Launch 2.4 stops editing.");
	assert.equal(wait({ to: "tide-chart", isNew: true }, { lokkit: "merge" }), "<strong>Creating tide-chart</strong> when Lokkit has merged a Build.");
	assert.equal(wait({ to: "harbor-notes", commits: true }, { lokkit: "docs" }), "<strong>Committing, then switching to harbor-notes</strong> when Lokkit has set up the docs.");
	assert.equal(wait({}, { lokkit: "commit" }), "<strong>Switching to map-tiles</strong> when Lokkit has committed.");
	assert.equal(wait({}), "<strong>Switching to map-tiles</strong> when the checkout is free.");
	assert.equal(wait({ to: "<i>x</i>" }, { thread: "t", name: "<b>L</b>" }), "<strong>Switching to &lt;i&gt;x&lt;/i&gt;</strong> when &lt;b&gt;L&lt;/b&gt; stops editing.");
	const runs = draw({ ...MAIN, ahead: 2, switching: { to: "map-tiles", isNew: false, commits: false, waits: false } });
	assert.deepEqual(rows(runs), ["[git-branch] main", "Switching to map-tiles…"]);
	assert.match(runs, /<div role="status"><p class="git-work">/);
	assert.doesNotMatch(runs, /<button/, "the branch is plain text");
	// A merge that began elsewhere doesn't take Cancel away.
	assert.match(draw({ ...MAIN, busy: "merge", switching: { to: "x", isNew: false, commits: false, waits: true } }), />Cancel<\/button>/);

	const text = "Nothing was switched: files on main are in the way of <b>.";
	assert.match(draw(MAIN, { alert: { text, onRetry: none, onClose: none } }), /<div class="git-alert" role="alert"><p>Nothing was switched: files on main are in the way of &lt;b&gt;\.<\/p><button type="button" class="button button-quiet">Try again<\/button><button type="button" class="button button-quiet">Close<\/button><\/div><\/section>$/);
	assert.match(draw(MAIN, { alert: { text, retry: "Show files", onRetry: none, onClose: none } }), />Show files<\/button><button [^>]*>Close</);
	assert.match(draw(MAIN, { alert: { text, retry: "Show", onRetry: none, onClose: none } }), />Show<\/button><button [^>]*>Close</, "a pull that clashed");
	assert.doesNotMatch(draw(MAIN, { alert: { text, onClose: none } }), /Try again/);
	assert.match(draw({ ...MAIN, busy: "merge" }, { alert: { text, onClose: none } }), /git-alert/, "also when there is no list");
});

test("git pane: a commit, a pull or a push that waits, one that runs, and what worked", () => {
	const drawn = (working: NonNullable<GitState["working"]>, holder?: CheckoutView["holder"]) => draw({ ...MAIN, ahead: 2, working }, holder ? { checkout: { holder, waiting: [], merges: [] } } : {});
	const wait = (working: { doing: "commit" | "pull"; count: number }, holder?: CheckoutView["holder"]) => {
		const html = drawn({ ...working, waits: true }, holder);
		assert.doesNotMatch(html, /git-work|git-counts/, "in place of the counts");
		assert.match(html, /<button type="button" class="button button-quiet git-branch" popoverTarget=/, "the list still opens");
		return html.match(/<div role="status"><div class="git-wait"><p>(.*?)<\/p><button type="button" class="button button-quiet">Cancel<\/button><\/div><\/div>/)![1];
	};
	assert.equal(wait({ doing: "commit", count: 3 }, { thread: "t", name: "<b>L" }), "<strong>Committing 3 files</strong> when &lt;b&gt;L stops editing.");
	assert.equal(wait({ doing: "commit", count: 1 }, { lokkit: "pull" }), "<strong>Committing 1 file</strong> when Lokkit has pulled.");
	assert.equal(wait({ doing: "pull", count: 3 }, { lokkit: "merge" }), "<strong>Pulling 3 commits</strong> when Lokkit has merged a Build.");

	assert.match(draw({ ...MAIN, working: { doing: "pull", count: 3, waits: true } }, { work: { commitsFirst: true } }), /<strong>Committing, then pulling<\/strong> when the checkout is free\./);

	const commits = drawn({ doing: "commit", count: 3, waits: false });
	assert.match(commits, /<div role="status"><p class="git-work"><span class="git-running">Committing 3 files…<\/span><\/p><\/div>/);
	assert.doesNotMatch(commits, /git-counts/, "in the row's place");
	for (const [doing, words, name] of [["push", "Pushing…", "Pushing to GitHub"], ["pull", "Pulling…", "Pulling from GitHub"]] as const) {
		const html = drawn({ doing, count: 2, waits: false });
		assert.equal(rows(html)[1], `3 uncommitted [loader-circle]${words}`);
		assert.match(html, new RegExp(`<div role="status"><p class="visually-hidden"><span class="git-running">${words}</span></p></div>`));
		assert.match(html, new RegExp(`aria-label="${name}" aria-haspopup="dialog" aria-expanded="false">\\[loader-circle\\]`), "a button that opens the panel again");
	}
	assert.match(draw(MAIN, { work: { said: "Committed 3 files" } }), /<div role="status"><p class="visually-hidden">Committed 3 files<\/p><\/div>/, "announced, not drawn");
});

test("git pane: a name with markup is text", () => {
	const html = draw({ ...MAIN, branch: "<img/src=x>", remote: "<b>up</b>", ahead: undefined });
	assert.match(html, /aria-label="Branch: &lt;img\/src=x&gt;"/);
	assert.match(html, /<span class="git-name">&lt;img\/src=x&gt;<\/span>/);
	assert.match(html, /aria-label="Push &lt;img\/src=x&gt; to &lt;b&gt;up&lt;\/b&gt;"/);
	assert.doesNotMatch(html, /<img|<b>/);
});

const NOW = new Date(2026, 11, 30, 12);
const day = (n: number) => new Date(2026, 11, 30 - n, 9).toISOString();
const branch = (name: string, days: number, more: Partial<BranchView> = {}): BranchView => ({ name, at: day(days), ...more });
const group = (...rows: BranchView[]) => ({ rows, total: rows.length });
const FOUND = {
	ok: true as const, base: "main",
	recent: group(branch("main", 0, { current: true }), branch("map-tiles", 1, { ahead: 4 }), branch("one", 1, { ahead: 1 }), branch("pricing-page", 3, { ahead: 2, worktree: "~/Projects/tidepool-pricing" }), branch("pieces", 3, { ahead: 2, lokkit: true })),
	remote: group(branch("tide-chart-ios", 1)),
	merged: group(branch("old-header", 1), branch("older", 0)),
};
const groups = (result: GitBranchesResult | undefined, more: object = {}) => iconWords(render(BranchGroups, { query: "", git: MAIN, onSwitch: none, onClose: none, ...(result ? { result } : {}), remote: "GitHub", now: NOW, unfolded: false, onFold: none, onRetry: none, ...more }));
/** Each group's name and its rows, one word for each row's look. */
const listed = (html: string) => html.split('<div class="branch-group">').slice(1).map((part) => [part.match(/<(?:h3|button)[^>]*>(.*?)<\/(?:h3|button)>/)![1]!.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
	...[...part.matchAll(/<li([^>]*)>(.*?)<\/li>/g)].map(([, li, row]) => [li! + (row!.match(/^<button([^>]*)>/)?.[1] ?? ""), row!] as const).map(([attributes, row]) => `${row.replace(/<\/span><span[^>]*>/g, " | ").replace(/<[^>]*>/g, "")}${attributes!.includes("aria-current") ? " (current)" : ""}${attributes!.includes("data-elsewhere") ? " (muted)" : ""}`)]);

test("branch list: the groups, and each row's day, commits and place", () => {
	assert.deepEqual(listed(groups(FOUND)), [
		["Recent", "main | Today[check] (current)", "map-tiles | Yesterday · 4 commits not in main", "one | Yesterday · 1 commit not in main", "pricing-page | Open in another folder: ~/Projects/tidepool-pricing (muted)", "pieces | Lokkit is working on it (muted)"],
		["On GitHub only", "tide-chart-ios | Yesterday"],
		["[chevron-right] Already in main 2"],
	]);
	const html = groups(FOUND, { unfolded: true, remote: "upstream" });
	assert.deepEqual(listed(html).slice(1), [["On upstream only", "tide-chart-ios | Yesterday"], ["[chevron-right] Already in main 2", "old-header | Yesterday", "older | Today"]]);
	assert.match(html, /<li><button type="button" class="branch-row" tabindex="-1" aria-current="true"><span class="branch-words"><span class="branch-name">main</, "a button outside the Tab order");
	assert.match(html, /<li class="branch-row" data-elsewhere="true"><span class="branch-words"><span class="branch-name">pricing-page</, "one open elsewhere stays text");
	assert.doesNotMatch(html, /data-enter/, "without a text, Enter takes nothing");
	assert.match(html, /<button type="button" class="pane-fold" aria-expanded="true">/);
	assert.match(groups(FOUND), /<button type="button" class="pane-fold" aria-expanded="false">/);
	// Each list has its group's name.
	const ids = [...html.matchAll(/<ul aria-labelledby="([^"]+)">/g)].map(([, id]) => html.match(new RegExp(`id="${id}"[^>]*>([^<]*)`))![1]);
	assert.deepEqual(ids, ["Recent", "On upstream only", "Already in main"]);
});

test("branch list: a cut group, an empty one, no match, a failure and the first moment", () => {
	const cut = { rows: FOUND.recent.rows, total: 17 };
	assert.match(groups({ ...FOUND, recent: cut }), /<\/ul><p class="branch-more">and 12 more\. Search to find them\.<\/p>/);
	assert.deepEqual(listed(groups({ ...FOUND, remote: group(), merged: group() })).map(([name]) => name), ["Recent"], "a group with no row isn't drawn");
	// Without a default branch there are no counts and nothing is already in it.
	const { base: _, ...rest } = FOUND;
	assert.deepEqual(listed(groups({ ...rest, recent: group(branch("topic", 0)), merged: group() })), [["Recent", "topic | Today"], ["On GitHub only", "tide-chart-ios | Yesterday"]]);
	const empty = { ok: true as const, recent: group(), remote: group(), merged: group() };
	assert.match(groups(empty, { query: "tide <b>" }), /<div class="branch-note" role="status"><p>No branch matches “tide &lt;b&gt;”\.<\/p><\/div><\/div>$/);
	assert.match(groups({ ok: false, error: "x" }), /role="status"><p>Couldn&#x27;t list the branches\.<\/p><\/div><button type="button" class="button button-quiet branch-retry">Try again<\/button><\/div>$/);
	assert.equal(groups(undefined), '<div class="branch-groups"><div class="branch-note" role="status"></div></div>');
});

test("branch list: the create row, a refused name, and the row that Enter takes", () => {
	const nothing = { ok: true as const, base: "main", recent: group(), remote: group(), merged: group() };
	const create = (git: Partial<GitState>, found: Partial<typeof FOUND> = {}, more: object = {}) => groups({ ...nothing, ...found, create: { name: "tide-chart" } }, { query: "tide chart", git: { ...MAIN, ...git }, ...more });
	const html = create({});
	assert.match(html, /<div class="branch-note" role="status"><\/div><button type="button" class="branch-row branch-create" tabindex="-1" data-enter="true"><span class="branch-words"><span class="branch-name">Create “tide-chart”<\/span><span class="branch-about">From main\. Your uncommitted files come along\.<\/span><\/span>\[plus\]<\/button><\/div>$/, "above the groups, and it isn't an empty search");
	const about = (git: Partial<GitState>) => create(git).match(/branch-about">(.*?)</)![1];
	assert.deepEqual([{ files: 1 }, { files: 0 }, { files: 0, branch: null }, { branch: null }].map(about), ["From main. Your uncommitted file comes along.", "From main.", "From 9f1c2ab.", "From 9f1c2ab. Your uncommitted files come along."]);
	const refused = groups({ ...nothing, create: { refused: "There is already a branch named <b>Tide</b>." } }, { query: "tide" });
	assert.match(refused, /role="status"><p>No branch matches “tide”\.<\/p><\/div><p class="branch-refused" role="alert">There is already a branch named &lt;b&gt;Tide&lt;\/b&gt;\.<\/p><\/div>$/);
	assert.doesNotMatch(refused, /<button/);

	/** The name on the one row that Enter takes. */
	const taken = (html: string) => [...html.matchAll(/data-enter="true"[^>]*><span class="branch-words"><span class="branch-name">(.*?)</g)].map(([, name]) => name);
	const muted = branch("tide-one", 0, { worktree: "~/x" }), other = branch("tide-two", 0, { lokkit: true });
	assert.deepEqual(taken(create({}, { recent: group(muted, branch("tide-three", 1)) })), ["tide-three"], "a match that can be picked goes before a new branch");
	assert.deepEqual(taken(create({}, { recent: group(muted, other) })), ["Create “tide-chart”"]);
	assert.deepEqual(taken(create({}, { recent: group(other), remote: group(branch("tide-ios", 1)) })), ["tide-ios"]);
	const merged = { merged: group(branch("tide-old", 1)) };
	assert.deepEqual([taken(create({}, merged)), taken(create({}, merged, { unfolded: true }))], [["Create “tide-chart”"], ["tide-old"]], "never a row that isn't in sight");
	assert.deepEqual(taken(groups({ ...nothing, recent: group(muted) }, { query: "tide" })), []);
});

test("branch list: a name, a folder and a remote with markup are text", () => {
	const html = groups({ ...FOUND, base: "<i>b</i>", recent: group(branch("<img/src=x>", 0, { ahead: 1 }), branch("x", 0, { worktree: "~/<b>x</b>" })) }, { remote: "<u>r</u>" });
	assert.doesNotMatch(html, /<img|<b>|<i>|<u>/);
	for (const words of ["&lt;img/src=x&gt;", "~/&lt;b&gt;x&lt;/b&gt;", "not in &lt;i&gt;b&lt;/i&gt;", "On &lt;u&gt;r&lt;/u&gt; only"]) assert.ok(html.includes(words), words);
});

test("branch list: the field, and the foot in every state of the check", () => {
	const list = (git: GitState) => render(BranchList, { git, now: NOW, onSwitch: none, onClose: none, onCheck: none, onCancelCheck: none, branches: async () => FOUND });
	assert.match(list(MAIN), /^<div class="branch-content"><div class="branch-find"><input class="dialog-input" type="text" aria-label="Find or create a branch" placeholder="Find or create a branch" maxLength="200" spellCheck="false" autoComplete="off" value=""\/><\/div>/);
	const foot = (check: GitState["check"], remote = "GitHub") => {
		const [, status, age, button] = list({ ...MAIN, remote, check }).match(/<div class="branch-foot"><p><span role="status">(.*?)<\/span>(?: (.*?))?<\/p><button type="button" class="button button-quiet">(.*?)<\/button><\/div><\/div>$/)!;
		return [status, age, button];
	};
	const before = (minutes: number) => ({ at: new Date(NOW.getTime() - minutes * 60_000).toISOString() });
	assert.deepEqual([0.9, -1, 2, 59, 60, 200].map((m) => foot(before(m))[1]), ["just now", "just now", "2 min ago", "59 min ago", "1 h ago", "3 h ago"]);
	assert.deepEqual(foot(before(2)), ["Checked GitHub", "2 min ago", "Check now"], "only the first words are announced");
	assert.deepEqual(foot({}), ["", undefined, "Check now"]);
	assert.deepEqual(foot({ ...before(2), running: true }), ["Checking GitHub…", undefined, "Cancel"]);
	assert.deepEqual(foot({ failed: true, running: true }), ["Checking GitHub…", undefined, "Cancel"]);
	assert.deepEqual(foot({ ...before(2), failed: true }, "upstream"), ["Couldn&#x27;t check upstream", undefined, "Check now"]);
	assert.doesNotMatch(list({ branch: "main", head: HEAD, files: 0 }), /branch-foot/, "no remote, no foot");
});

test("git pane: when the page asks for reads, and for a check nobody pressed for", () => {
	let time = 1_000_000;
	let asked = "";
	const after = (ms: number, here: boolean) => {
		time += ms;
		asked = "";
		reads.look(here);
		return asked;
	};
	const reads = gitReads({ read: () => { asked += "read "; }, check: () => { asked += "check "; } }, () => time);
	reads.open();
	assert.equal(asked, "read check ", "the project opens");
	assert.equal(after(0, true), "");
	assert.equal(after(READ_MS - 1, true), "", "not twice in 15 seconds");
	assert.equal(after(1, true), "read ");
	assert.equal(after(1000, false), "", "it lost the focus, or isn't shown");
	assert.equal(after(READ_MS, false), "");
	assert.equal(after(1000, true), "read ", "back: at once");
	assert.equal(after(1, true), "", "the focus and being shown come together");
	// Away since the first moment, however often it was looked at.
	after(0, false);
	after(8 * 60_000, false);
	assert.equal(after(60_000, true), "read ", "9 minutes");
	after(0, false);
	assert.equal(after(AWAY_MS, true), "read check ", "10 minutes");
	assert.equal(after(READ_MS, true), "read ", "once");
	// Opened behind another window.
	reads.open();
	after(0, false);
	assert.equal(after(AWAY_MS, true), "read check ");
});

test("git pane: its two rows, the ring, and the solid look (GitPane.md)", () => {
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");
	const rule = (selector: string) => css.split(`\n${selector} {`)[1]!.split("}")[0]!;
	assert.match(rule(".git-pane"), /flex: none;[\s\S]*padding: var\(--space-2\);/);
	assert.match(rule(".git-branch"), /min-height: var\(--size-option\);[\s\S]*font: var\(--type-title\);\s*color: var\(--ink\);/);
	assert.match(rule(".git-name"), /overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;/);
	assert.match(rule(".git-work,\n.git-unread"), /min-height: var\(--size-button\);[\s\S]*font: var\(--type-caption\);\s*color: var\(--ink-muted\);/);
	const list = rule(".branch-list,\n.git-panel");
	assert.match(list, /position-anchor: --git-pane;\s*position-area: block-end span-inline-end;[\s\S]*width: var\(--size-pane\);\s*max-height: calc\(100% - 2 \* var\(--space-1\)\);[\s\S]*var\(--glass-fill-modal\)[^;]*var\(--ambient-base\);\s*border: 1px solid var\(--glass-stroke\);\s*border-radius: var\(--radius-lg\);\s*box-shadow: var\(--shadow-modal\);/);
	assert.match(rule(".branch-row[aria-current]"), /background: var\(--float-selected\);/);
	assert.match(css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)")), /\.branch-list,\s*\.git-panel,\s*\.agent-pane,/);
	const own = css.slice(css.indexOf("/* --- GitPane --- */"), css.indexOf("/* --- UsagePanel --- */"));
	assert.deepEqual(own.match(/[^\n]*(transition|animation)[^\n]*/g), ["\tanimation: order-spin var(--duration-spin) linear infinite;", "\ttransition: background-color var(--duration-fade) var(--ease-out);"], "only the loader and a row's hover fill move");
	assert.match(css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)")), /\t\.git-counts \[data-icon="loader-circle"\],[\s\S]*?animation: none;/);
	assert.match(own, /\.git-panel \{\s*width: var\(--size-sync\);[\s\S]*\.git-panel\[data-size="files"\] \{\s*width: var\(--size-files\);/);
	assert.match(own, /\.git-counts > \.button\[aria-expanded="true"\] \{\s*color: var\(--ink\);\s*background: var\(--glass-fill-strong\);/);
	assert.match(css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)")), /\.git-counts > \.button\[aria-expanded="true"\],[^{]*\{\s*background: var\(--surface-solid-raised\);/);
	assert.match(own, /button\.branch-row:is\(:hover, :active, \[data-enter\]\) \{\s*background: var\(--float-hover\);/);
	assert.match(css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)")), /\tbutton\.branch-row,[\s\S]*?transition: none;/);
	assert.match(rule(".git-wait"), /padding: var\(--space-2\) var\(--space-3\);\s*background: var\(--attention-tint\);\s*border: 1px solid var\(--attention\);\s*border-radius: var\(--radius-md\);/);
	assert.match(css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)")), /\.git-wait \{\s*background: linear-gradient\(var\(--attention-tint\), var\(--attention-tint\)\), var\(--surface-solid\);/);
	assert.match(css, /@media \(prefers-reduced-transparency: reduce\) \{\s*\.git-pane,[\s\S]*\.git-branch\[aria-expanded="true"\],[\s\S]*\.agent-picker\[aria-expanded="true"\] \{\s*background: var\(--surface-solid-raised\);/);
});

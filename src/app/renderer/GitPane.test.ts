import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { BranchView, GitBranchesResult, GitState } from "../main/policy.ts";
import { iconWords, render } from "./render.ts";

const { AWAY_MS, BranchGroups, BranchList, gitReads, GitPane, READ_MS } = await import("./GitPane.tsx");

const HEAD = "9f1c2ab".padEnd(40, "0");
const MAIN: GitState = { branch: "main", head: HEAD, files: 3, remote: "GitHub", ahead: 0, behind: 0, check: {} };
const none = () => {};
const draw = (git: GitState | { unread: true }) => iconWords(render(GitPane, { git, onRead: none, onCheck: none, onCancelCheck: none, branches: async () => ({ ok: false as const, error: "" }) }));
/** The words of each row, icons in brackets, with the button's other words in its place. */
const rows = (html: string) => [...html.matchAll(/<(?:p|button)[^>]*>(.*?)<\/(?:p|button)>/g)].map(([, row]) => row!.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
const second = (git: Partial<GitState>) => rows(draw({ ...MAIN, ...git }))[1];

test("git pane: every variant's first row, and only one with a list is a button", () => {
	const html = draw(MAIN);
	assert.match(html, /^<section class="git-pane" aria-label="Git" tabindex="-1"><button type="button" class="button button-quiet git-branch" popoverTarget="([^"]+)" aria-label="Branch: main" aria-haspopup="dialog" aria-expanded="false">/);
	assert.deepEqual(rows(html), ["[git-branch] main [chevron-down]", "3 uncommitted"]);
	assert.match(html, /<div id="([^"]+)" popover="auto" class="branch-list" role="dialog" aria-label="Branches"><\/div><\/section>$/, "nothing is read until it opens");
	assert.equal(html.match(/popoverTarget="([^"]+)"/)![1], html.match(/<div id="([^"]+)"/)![1]);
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
	assert.equal(second({ behind: 3 }), "3 uncommitted [arrow-down] 3 to pull");
	assert.equal(second({ ahead: 2, behind: 3 }), "3 uncommitted [arrow-down] 3 to pull", "pull comes first");
	assert.equal(second({ ahead: 2 }), "3 uncommitted [arrow-up] 2 to push");
	const { ahead: _, behind: __, ...local } = MAIN;
	assert.deepEqual(rows(draw(local))[1], "3 uncommitted Not on GitHub");
	assert.deepEqual(rows(draw({ ...local, remote: "upstream" }))[1], "3 uncommitted Not on upstream");
	assert.deepEqual(rows(draw({ ...local, branch: null }))[1], "3 uncommitted", "no branch");
	assert.deepEqual(rows(draw({ branch: "main", head: HEAD, files: 0 }))[1], "Nothing to commit", "no remote");
	assert.doesNotMatch(draw({ ...MAIN, ahead: 2 }), /role="status"|aria-live/, "a count that changes isn't announced");
});

test("git pane: a name with markup is text", () => {
	const html = draw({ ...MAIN, branch: "<img/src=x>", remote: "<b>up</b>", ahead: undefined });
	assert.match(html, /aria-label="Branch: &lt;img\/src=x&gt;"/);
	assert.match(html, /<span class="git-name">&lt;img\/src=x&gt;<\/span>/);
	assert.match(html, /Not on &lt;b&gt;up&lt;\/b&gt;/);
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
const groups = (result: GitBranchesResult | undefined, more: object = {}) => iconWords(render(BranchGroups, { query: "", ...(result ? { result } : {}), remote: "GitHub", now: NOW, unfolded: false, onFold: none, onRetry: none, ...more }));
/** Each group's name and its rows, one word for each row's look. */
const listed = (html: string) => html.split('<div class="branch-group">').slice(1).map((part) => [part.match(/<(?:h3|button)[^>]*>(.*?)<\/(?:h3|button)>/)![1]!.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
	...[...part.matchAll(/<li([^>]*)>(.*?)<\/li>/g)].map(([, attributes, row]) => `${row!.replace(/<\/span><span[^>]*>/g, " | ").replace(/<[^>]*>/g, "")}${attributes!.includes("aria-current") ? " (current)" : ""}${attributes!.includes("data-elsewhere") ? " (muted)" : ""}`)]);

test("branch list: the groups, and each row's day, commits and place", () => {
	assert.deepEqual(listed(groups(FOUND)), [
		["Recent", "main | Today[check] (current)", "map-tiles | Yesterday · 4 commits not in main", "one | Yesterday · 1 commit not in main", "pricing-page | Open in another folder: ~/Projects/tidepool-pricing (muted)", "pieces | Lokkit is working on it (muted)"],
		["On GitHub only", "tide-chart-ios | Yesterday"],
		["[chevron-right] Already in main 2"],
	]);
	const html = groups(FOUND, { unfolded: true, remote: "upstream" });
	assert.deepEqual(listed(html).slice(1), [["On upstream only", "tide-chart-ios | Yesterday"], ["[chevron-right] Already in main 2", "old-header | Yesterday", "older | Today"]]);
	assert.match(html, /<li class="branch-row" aria-current="true">/);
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

test("branch list: a name, a folder and a remote with markup are text", () => {
	const html = groups({ ...FOUND, base: "<i>b</i>", recent: group(branch("<img/src=x>", 0, { ahead: 1 }), branch("x", 0, { worktree: "~/<b>x</b>" })) }, { remote: "<u>r</u>" });
	assert.doesNotMatch(html, /<img|<b>|<i>|<u>/);
	for (const words of ["&lt;img/src=x&gt;", "~/&lt;b&gt;x&lt;/b&gt;", "not in &lt;i&gt;b&lt;/i&gt;", "On &lt;u&gt;r&lt;/u&gt; only"]) assert.ok(html.includes(words), words);
});

test("branch list: the field, and the foot in every state of the check", () => {
	const list = (git: GitState) => render(BranchList, { git, now: NOW, onCheck: none, onCancelCheck: none, branches: async () => FOUND });
	assert.match(list(MAIN), /^<div class="branch-find"><input class="dialog-input" type="text" aria-label="Find a branch" placeholder="Find a branch" maxLength="200" spellCheck="false" autoComplete="off" value=""\/><\/div>/);
	const foot = (check: GitState["check"], remote = "GitHub") => {
		const [, status, age, button] = list({ ...MAIN, remote, check }).match(/<div class="branch-foot"><p><span role="status">(.*?)<\/span>(?: (.*?))?<\/p><button type="button" class="button button-quiet">(.*?)<\/button><\/div>$/)!;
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
	assert.match(rule(".git-name,\n.git-sync > span"), /overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;/);
	assert.match(rule(".git-work,\n.git-unread"), /min-height: var\(--size-button\);[\s\S]*font: var\(--type-caption\);\s*color: var\(--ink-muted\);/);
	const list = rule(".branch-list");
	assert.match(list, /position-anchor: --git-pane;\s*position-area: block-end span-inline-end;[\s\S]*width: var\(--size-pane\);\s*max-height: calc\(100% - 2 \* var\(--space-1\)\);[\s\S]*var\(--glass-fill-modal\)[^;]*var\(--ambient-base\);\s*border: 1px solid var\(--glass-stroke\);\s*border-radius: var\(--radius-lg\);\s*box-shadow: var\(--shadow-modal\);/);
	assert.match(rule(".branch-row[aria-current]"), /background: var\(--float-selected\);/);
	assert.match(css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)")), /\.branch-list,\s*\.agent-pane,/);
	assert.doesNotMatch(css.slice(css.indexOf("/* --- GitPane --- */"), css.indexOf("/* --- UsagePanel --- */")), /transition|animation|:hover/, "nothing of its own moves, and a row has no hover");
	assert.match(css, /@media \(prefers-reduced-transparency: reduce\) \{\s*\.git-pane,[\s\S]*\.git-branch\[aria-expanded="true"\],\s*\.agent-picker\[aria-expanded="true"\] \{\s*background: var\(--surface-solid-raised\);/);
});

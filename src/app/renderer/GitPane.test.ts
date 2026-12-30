import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { GitState } from "../main/policy.ts";
import { iconWords, render } from "./render.ts";

const { AWAY_MS, gitReads, GitPane, READ_MS } = await import("./GitPane.tsx");

const HEAD = "9f1c2ab".padEnd(40, "0");
const MAIN: GitState = { branch: "main", head: HEAD, files: 3, remote: "GitHub", ahead: 0, behind: 0, check: {} };
const none = () => {};
const draw = (git: GitState | { unread: true }) => iconWords(render(GitPane, { git, onRead: none, onCheck: none, onCancelCheck: none, branches: async () => ({ ok: false as const, error: "" }) }));
/** The words of each row, icons in brackets, with the button's other words in its place. */
const rows = (html: string) => [...html.matchAll(/<(?:p|button)[^>]*>(.*?)<\/(?:p|button)>/g)].map(([, row]) => row!.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
const second = (git: Partial<GitState>) => rows(draw({ ...MAIN, ...git }))[1];

test("git pane: every variant's first row, and only one with a list is a button", () => {
	const html = draw(MAIN);
	assert.match(html, /^<section class="git" aria-label="Git" tabindex="-1"><button type="button" class="button button-quiet git-branch" aria-label="Branch: main" aria-haspopup="dialog" aria-expanded="false">/);
	assert.deepEqual(rows(html), ["[git-branch] main [chevron-down]", "3 uncommitted"]);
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
	assert.match(rule(".git"), /flex: none;[\s\S]*padding: var\(--space-2\);/);
	assert.match(rule(".git-branch"), /min-height: var\(--size-option\);[\s\S]*font: var\(--type-title\);\s*color: var\(--ink\);/);
	assert.match(rule(".git-name,\n.git-sync > span"), /overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;/);
	assert.match(rule(".git-work,\n.git-unread"), /min-height: var\(--size-button\);[\s\S]*font: var\(--type-caption\);\s*color: var\(--ink-muted\);/);
	assert.match(css, /@media \(prefers-reduced-transparency: reduce\) \{\s*\.git,[\s\S]*\.git-branch\[aria-expanded="true"\],\s*\.agent-picker\[aria-expanded="true"\] \{\s*background: var\(--surface-solid-raised\);/);
});

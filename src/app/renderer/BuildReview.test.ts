// Review's update rows (BuildReview.md, "Brought up to date"; ADR-0048): what was changed by hand to fix a conflict, from
// git's real output (`Git.commits` in a temporary repository), and none of it ever left out. The rest is in App.test.ts.
import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import type { ReviewCommit } from "../main/builds.ts";
import { DIFF_CAP, Git } from "../main/git.ts";
import { readCommitDiff } from "./diff.ts";
import { render } from "./render.ts";

const { BuildReview, readReview } = await import("./BuildReview.tsx");
const run = promisify(execFile);
type Files = Record<string, string | null>;

/** A Build that changed `ours`, main that changed `theirs`, and Lokkit's merge of main, in which `fix` was written: read as Review reads it. */
async function update(t: TestContext, before: Files, ours: Files, theirs: Files, fix: Files): Promise<ReviewCommit> {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-review-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const [home, repo] = [join(root, "home"), join(root, "repo")];
	mkdirSync(home);
	mkdirSync(repo);
	writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Test User\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n");
	const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1" };
	const git = async (...args: string[]) => (await run("git", args, { cwd: repo, env })).stdout.trim();
	const commit = async (files: Files, message: string) => {
		for (const [name, text] of Object.entries(files)) text === null ? rmSync(join(repo, name)) : writeFileSync(join(repo, name), text);
		await git("add", "-A");
		await git("commit", "-q", "-m", message);
		return git("rev-parse", "HEAD");
	};
	await git("init", "-q");
	const base = await commit({ ".keep": "", ...before }, "base");
	await git("checkout", "-q", "-b", "build");
	await commit(ours, "task");
	await git("checkout", "-q", "main");
	await commit(theirs, "Theirs, never listed");
	await git("checkout", "-q", "build");
	const clean = await git("merge", "--no-ff", "--no-commit", "main").then(() => true, () => false);
	const sha = await commit(fix, "The agent's own words");
	const commits = await new Git({ PATH: process.env.PATH, HOME: home }).commits({ worktree: repo, gitDir: join(repo, ".git") }, base, new Set(clean ? [] : [sha]));
	assert.deepEqual(commits.map((c) => c.subject), ["task", "The agent's own words"], "none of the other side's commits");
	const { files, diff, truncated, unread } = commits[1]!;
	return { sha, title: commits[1]!.subject, kind: "update", files, diff, truncated, ...(clean ? {} : { conflict: true as const }), ...(unread ? { unread } : {}) };
}

const noop = () => {};
const build = { id: "b1", status: "active" as const, baseBranch: "main", branch: "lokkit/b1", ready: true, done: 1, total: 1 };
const draw = (commits: ReviewCommit[], over: object = {}, review: object = {}) => render(BuildReview, {
	build, title: "Plan", loading: false, onRefresh: noop, onMerge: noop, onRequestChanges: noop, note: "", onNote: noop, asking: false, onAsk: noop,
	review: { head: "a".repeat(40), title: "Plan", baseBranch: "main", branch: "lokkit/b1", baseMoved: false, commits, uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] }, merge: { kind: "ff", regenerate: false, duplicateAdrs: [] }, ...review }, ...over,
});
const LINE = "Only what was changed to fix the conflict. Lines with &lt;&lt;&lt;&lt;&lt;&lt;&lt; and &gt;&gt;&gt;&gt;&gt;&gt;&gt; show where the two sides differed.";
/** The row's title and stats as text, and the right pane after its title. */
const shown = (html: string) => {
	const text = (part: string) => part.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
	const [, title, stats] = html.match(/<span class="review-pick-title">(.*?)<\/span>(<span class="review-pick-stats">.*?)<\/button>/)!;
	return { title, stats: text(stats!), pane: html.slice(html.indexOf('<div class="review-task">')) };
};
const base = { "a.txt": "one\ntwo\nthree\n" };
const line = (text: string) => ({ "a.txt": `one\n${text}\nthree\n` });

test("an update without a conflict: No conflicts, and nothing was changed by hand", async (t) => {
	const { title, stats, pane } = shown(draw([await update(t, base, line("ours"), { "b.txt": "b\n" }, {})]));
	assert.deepEqual([title, stats], ["Brought up to date with main", "No conflicts"]);
	assert.match(pane, /<h3 class="review-task-title">Brought up to date with main<\/h3>/);
	assert.match(pane, /<p class="muted">Nothing was changed by hand\.<\/p>/);
	assert.doesNotMatch(pane, /diff-file|role="alert"|own words/);
});

test("a conflict fixed: the line above it, and what changed against the file git left, its markers as removed lines", async (t) => {
	const commit = await update(t, base, line("ours"), line("theirs"), line("both"));
	const html = draw([commit]);
	const { title, stats, pane } = shown(html);
	assert.deepEqual([title, stats], ["Brought up to date with main", "conflict fixed · 1 file +1 −5"]);
	assert.ok(pane.includes(`<p class="muted">${LINE}</p><section class="diff-file"`), pane);
	assert.match(html, /aria-label="Changes: Brought up to date with main"/);
	const read = readCommitDiff(commit);
	assert.ok("files" in read);
	assert.deepEqual(read.files[0]!.parts.flatMap((p) => (p.kind === "del" ? [p.text.slice(0, 7)] : [])), ["<<<<<<<", "ours", "=======", "theirs", ">>>>>>>"]);
	assert.doesNotMatch(html, /remerge CONFLICT/, "git's own words about the file are a header");
	assert.match(html, /<h3 class="review-list-head">0 finished tasks<\/h3>/, "an update is no task");
});

test("a Build that kept only its own side: the other side's line is there, removed", async (t) => {
	const { stats, pane } = shown(draw([await update(t, base, line("ours"), line("theirs"), line("ours"))]));
	assert.equal(stats, "conflict fixed · 1 file −4");
	assert.match(pane, /data-m="del".*?theirs/s);
});

test("a file one side deleted: gone in the fix, or kept as git left it and so shown raw", async (t) => {
	const gone = shown(draw([await update(t, { ...base, "b.txt": "b\n" }, { "a.txt": null, "b.txt": "ours\n" }, line("theirs"), { "a.txt": null })]));
	assert.equal(gone.stats, "conflict fixed · 1 file −3");
	assert.match(gone.pane, /Deleted/);
	assert.match(gone.pane, /theirs/);
	// Kept as git had it: git lists no file for it, and still says so in the diff. Beside a fixed file, both show.
	const kept = await update(t, { ...base, "b.txt": "b\n" }, { "a.txt": null, "b.txt": "ours\n" }, { ...line("theirs"), "b.txt": "theirs\n" }, { "b.txt": "both\n" });
	assert.deepEqual(kept.files.map((f) => f.path), ["b.txt"]);
	const raw = shown(draw([kept]));
	assert.equal(raw.stats, "conflict fixed · 2 files");
	assert.ok(raw.pane.includes(LINE));
	for (const part of ["remerge CONFLICT (modify/delete): a.txt", "+both"]) assert.ok(raw.pane.includes(part), part);
	const alone = await update(t, base, { "a.txt": null }, line("theirs"), {});
	assert.deepEqual([alone.files, alone.unread], [[], undefined]);
	const only = shown(draw([alone]));
	assert.equal(only.stats, "conflict fixed · 1 file");
	assert.ok(only.pane.includes("remerge CONFLICT (modify/delete): a.txt"));
});

test("a fix whose diff is cut says so, and one cut before a listed file's section is never shown as that file's", async (t) => {
	const big = `${"x".repeat(99)}\n`.repeat(Math.ceil(DIFF_CAP / 100) + 10);
	const commit = await update(t, base, line("ours"), line("theirs"), { ...line("both"), "z.txt": big });
	assert.equal(commit.truncated, true);
	const { stats, pane } = shown(draw([commit]));
	assert.equal(stats, "conflict fixed · 2 files");
	assert.match(pane, /truncated/i);
	const kept = await update(t, { ...base, "b.txt": "b\n" }, { "a.txt": null, "b.txt": "ours\n" }, { ...line("theirs"), "b.txt": "theirs\n" }, { "b.txt": "both\n" });
	const cut = { ...kept, diff: kept.diff.slice(0, kept.diff.indexOf("diff --git a/b.txt")), truncated: true };
	assert.ok("raw" in readCommitDiff(cut), "a.txt's section isn't b.txt's");
});

test("a fix git couldn't show is an error, never no changes, and a refreshed review reads it again", async (t) => {
	const commit = await update(t, base, line("ours"), line("theirs"), line("both"));
	const { title, stats, pane } = shown(draw([{ ...commit, files: [], diff: "", unread: true }]));
	assert.deepEqual([title, stats], ["Brought up to date with main", "conflict fixed"]);
	assert.match(pane, /<p class="error review-error" role="alert">Lokkit couldn(?:'|&#x27;)t read how the conflict was fixed\. Use Refresh changes in “…”\.<\/p>/);
	assert.doesNotMatch(pane, /Nothing was changed|No files changed|diff-file/);
	assert.equal(shown(draw([commit])).stats, "conflict fixed · 1 file +1 −5");
	const read = readReview([commit]).get(commit.sha);
	assert.equal(readReview([commit]).get(commit.sha), read, "and then once");
});

test("while an update waits, Review lists the files that conflict; a correction is the conversation's request, and the user's own stays theirs; all plain text", () => {
	const commits: ReviewCommit[] = [];
	const waiting = draw(commits, { build: { ...build, ready: false } }, { updating: { files: ["src/a.ts", "<b>.ts"] }, merge: { refused: "The Build is being brought up to date with main, and that isn't finished." } });
	assert.match(waiting, /<div class="panel-warning review-warning" role="status">main has moved, and these files conflict\. The Build is fixing them:<ul class="review-files"><li>src\/a\.ts<\/li><li>&lt;b&gt;\.ts<\/li><\/ul><\/div>/);
	assert.doesNotMatch(waiting, /in the worktree|worker-bar/);
	assert.doesNotMatch(draw(commits, { build: { ...build, ready: false } }, { updating: { files: [] } }), /these files conflict/, "Lokkit itself is at it");
	const asked = (by?: "conversation", conversation?: string) => draw(commits, { build: { ...build, ready: false, pendingChange: { note: "Keep <b>main's</b> limit", at: "x", ...(by ? { by } : {}) } }, ...(conversation ? { conversation } : {}) });
	assert.match(asked("conversation", "Trip planner"), /<p class="muted">Trip planner asked for a correction: Keep &lt;b&gt;main(?:'|&#x27;)s&lt;\/b&gt; limit<\/p>/);
	assert.doesNotMatch(asked("conversation", "Trip planner"), /You asked/);
	assert.match(asked("conversation"), /The conversation asked for a correction: /);
	assert.match(asked(undefined, "Trip planner"), /You asked for changes: /);
});

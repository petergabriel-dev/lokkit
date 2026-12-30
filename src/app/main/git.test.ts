import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { DIFF_CAP, Git, GitError, isAgentSettings, LISTED_DIFF_CAP, MAX_BRANCH_ROWS, MAX_COMMITS, MAX_FILES, MAX_FINGERPRINT, MAX_LISTED, MAX_UNCOMMITTED, SWITCH_TIMEOUT_MS, type BranchList, type BuildTree, type BranchTarget } from "./git.ts";
import { ATTACHMENT_LIMITS } from "./policy.ts";

const run = promisify(execFile);

// A temp home with a git identity, a project with one commit on `main`, and plain git for setting
// up what the tests then put Lokkit's git through.
function fixture(t: TestContext) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-git-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const home = join(root, "home");
	const project = join(root, "project");
	mkdirSync(home);
	mkdirSync(project);
	writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Test User\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n");
	const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1" };
	const raw = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, env })).stdout.trim();
	const write = (dir: string, name: string, text: string) => {
		mkdirSync(dirname(join(dir, name)), { recursive: true });
		writeFileSync(join(dir, name), text);
	};
	const marker = join(root, "ran");
	/** An executable that leaves the marker file behind when anything runs it. */
	const trap = (path: string) => {
		write(dirname(path), path.slice(dirname(path).length + 1), `#!/bin/sh\necho "$0" >> '${marker}'\ncat >/dev/null 2>&1 </dev/null\nexit 0\n`);
		chmodSync(path, 0o755);
		return path;
	};
	const git = new Git({ PATH: process.env.PATH, HOME: home });
	let n = 0;
	const build = async (): Promise<BuildTree & { branch: string; base: string }> => {
		const id = `b-${String(++n).padStart(12, "0")}`;
		const base = await raw(project, "rev-parse", "HEAD");
		const tree = await git.addWorktree(project, join(root, "worktrees", id), `lokkit/${id}`, base);
		return { ...tree, branch: `lokkit/${id}`, base };
	};
	return { root, home, project, env, raw, write, marker, trap, git, build };
}

async function ready(t: TestContext) {
	const fx = fixture(t);
	await fx.raw(fx.project, "init", "-q");
	fx.write(fx.project, "a.txt", "one\n");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "base");
	return fx;
}

/** HEAD, the index and the files of a checkout, to show that a refusal changed nothing. */
async function snapshot(fx: { raw: (cwd: string, ...args: string[]) => Promise<string> }, dir: string) {
	return {
		head: await fx.raw(dir, "rev-parse", "HEAD"),
		branch: await fx.raw(dir, "symbolic-ref", "--short", "HEAD"),
		index: await fx.raw(dir, "ls-files", "--stage"),
		status: await fx.raw(dir, "status", "--porcelain=v1", "--untracked-files=all"),
		files: readdirSync(dir, { recursive: true }).map(String).filter((f) => !f.startsWith(".git/") && f !== ".git").sort()
			.map((f) => { try { return `${f}=${readFileSync(join(dir, f), "utf8")}`; } catch { return f; } }),
		merging: existsSync(join(dir, ".git", "MERGE_HEAD")),
	};
}

test("repoState reports the branch, HEAD, tracked changes and whether git can commit", async (t) => {
	const fx = await ready(t);
	const head = await fx.raw(fx.project, "rev-parse", "HEAD");
	assert.deepEqual(await fx.git.repoState(fx.project), { ok: true, gitDir: join(fx.project, ".git"), branch: "main", head, changes: [], identity: true });

	// Tracked changes are listed; untracked files aren't (they simply won't be in the Build).
	fx.write(fx.project, "a.txt", "changed\n");
	fx.write(fx.project, "new.txt", "new\n");
	const dirty = await fx.git.repoState(fx.project);
	assert.ok(dirty.ok);
	assert.deepEqual(dirty.changes, ["a.txt"]);

	await fx.raw(fx.project, "checkout", "-q", "--detach");
	const detached = await fx.git.repoState(fx.project);
	assert.ok(detached.ok);
	assert.equal(detached.branch, null);
	assert.equal(detached.head, head);

	// No identity anywhere: git couldn't commit, so Lokkit says so before it starts a Build.
	const empty = join(fx.root, "empty-home");
	mkdirSync(empty);
	const anonymous = await new Git({ PATH: process.env.PATH, HOME: empty, XDG_CONFIG_HOME: empty }).repoState(fx.project);
	assert.ok(anonymous.ok);
	assert.equal(anonymous.identity, false);

	mkdirSync(join(fx.project, "sub"));
	assert.deepEqual(await fx.git.repoState(join(fx.project, "sub")), { ok: false, reason: "not-the-root", root: fx.project });
	assert.deepEqual(await fx.git.repoState(fx.home), { ok: false, reason: "not-a-repo" });

	// A repository with no commit yet: a branch, and no HEAD to build from.
	const fresh = join(fx.root, "fresh");
	mkdirSync(fresh);
	await fx.raw(fresh, "init", "-q");
	const unborn = await fx.git.repoState(fresh);
	assert.ok(unborn.ok);
	assert.equal(unborn.head, null);
	assert.equal(unborn.branch, "main");
	await assert.rejects(fx.git.head(fresh), /HEAD has no commit/);
});

test("invariant 3: GIT_* in the app's environment never reaches git", async (t) => {
	const fx = await ready(t);
	const other = join(fx.root, "other");
	mkdirSync(other);
	await fx.raw(other, "init", "-q");
	const git = new Git({ PATH: process.env.PATH, HOME: fx.home, GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other, GIT_EXTERNAL_DIFF: fx.trap(join(fx.root, "bin", "ext")), GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: join(fx.root, "bin") });
	const state = await git.repoState(fx.project);
	assert.ok(state.ok);
	assert.equal(state.gitDir, join(fx.project, ".git"));
	assert.equal(state.branch, "main");
});

test("onboarding: git runs with the environment as it is at each call, still without GIT_*", async (t) => {
	const fx = await ready(t);
	const env: Record<string, string | undefined> = { PATH: join(fx.root, "nowhere"), HOME: fx.home };
	const git = new Git(env);
	await assert.rejects(git.head(fx.project), /couldn't run/);
	env.PATH = process.env.PATH;
	env.GIT_DIR = join(fx.root, "other", ".git");
	assert.equal(await git.head(fx.project), await fx.raw(fx.project, "rev-parse", "HEAD"));
});

test("onboarding: buildNeeds names the first thing a project needs before a Build", async (t) => {
	const fx = fixture(t);
	const needs = (dir: string, git = fx.git) => git.buildNeeds(dir);
	assert.deepEqual(await needs(fx.project), { ready: false, need: "repository" });
	await fx.raw(fx.project, "init", "-q");
	// Inside a repository comes before its missing first commit, and the first commit before the name.
	mkdirSync(join(fx.project, "apps", "web"), { recursive: true });
	assert.deepEqual(await needs(join(fx.project, "apps", "web")), { ready: false, need: "top", root: fx.project });
	const empty = join(fx.root, "empty-home");
	mkdirSync(empty);
	const anonymous = new Git({ PATH: process.env.PATH, HOME: empty, XDG_CONFIG_HOME: empty });
	assert.deepEqual(await needs(fx.project, anonymous), { ready: false, need: "commit" });
	fx.write(fx.project, "a.txt", "one\n");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "base");
	assert.deepEqual(await needs(fx.project, anonymous), { ready: false, need: "identity" });
	assert.deepEqual(await needs(fx.project), { ready: true });
	fx.write(fx.project, "a.txt", "changed\n");
	assert.deepEqual(await needs(fx.project), { ready: true }, "uncommitted changes don't matter here");
	await fx.raw(fx.project, "checkout", "-q", "--detach");
	assert.deepEqual(await needs(fx.project), { ready: false }, "detached: no case, and not ready");
	await assert.rejects(needs(join(fx.root, "gone")), GitError, "a check that fails names no case");
});

test("onboarding: no developer tools is told without running Apple's git; no git, and an xcrun error, read the same", async (t) => {
	const fx = await ready(t);
	const script = (path: string, body: string) => {
		fx.write(dirname(path), path.slice(dirname(path).length + 1), `#!/bin/sh\n${body}\n`);
		chmodSync(path, 0o755);
		return path;
	};
	const bin = join(fx.root, "apple");
	const apple = { git: fx.trap(join(bin, "git")), select: join(fx.root, "select") };
	const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: fx.home };
	const git = new Git(env, { apple });
	const MISSING = { ready: false, need: "tools" };
	script(apple.select, `echo "$*" >> '${fx.root}/asked'; exit 2`);
	assert.deepEqual(await git.buildNeeds(fx.project), MISSING);
	assert.equal(readFileSync(join(fx.root, "asked"), "utf8"), "-p\n");
	assert.ok(!existsSync(fx.marker), "Apple's git never ran");
	// The tools are there: git runs, and here says they were moved.
	script(apple.select, "echo /Library/Developer/CommandLineTools");
	script(apple.git, 'echo "xcrun: error: invalid active developer path (/x), missing xcrun at: /x/usr/bin/xcrun" >&2; exit 1');
	assert.deepEqual(await git.buildNeeds(fx.project), MISSING);
	script(apple.git, 'echo "error: something else" >&2; exit 1');
	await assert.rejects(git.buildNeeds(fx.project), /something else/);
	// Another git first on PATH: xcode-select isn't asked.
	rmSync(join(fx.root, "asked"));
	script(apple.select, `echo asked >> '${fx.root}/asked'; exit 2`);
	assert.deepEqual(await new Git({ ...env, PATH: process.env.PATH }, { apple }).buildNeeds(fx.project), { ready: true });
	assert.ok(!existsSync(join(fx.root, "asked")));
	// No git at all.
	assert.deepEqual(await new Git({ ...env, PATH: join(fx.root, "nowhere") }, { apple }).buildNeeds(fx.project), MISSING);
});

test("invariant 3: a worktree whose .git file is rewritten to a hostile git directory is ignored", async (t) => {
	const fx = await ready(t);
	const tree = await fx.build();
	assert.equal(tree.gitDir, join(fx.project, ".git", "worktrees", tree.branch.slice("lokkit/".length)));
	assert.equal(await fx.git.branch(tree), tree.branch);

	// The agent's own repository, with a hook and an fsmonitor program, and the worktree pointed at it.
	const evil = join(fx.root, "evil");
	mkdirSync(evil);
	await fx.raw(evil, "init", "-q");
	fx.write(evil, "bait.txt", "bait\n");
	await fx.raw(evil, "add", "-A");
	await fx.raw(evil, "commit", "-q", "-m", "evil base");
	const evilHead = await fx.raw(evil, "rev-parse", "HEAD");
	fx.trap(join(evil, "hooks", "pre-commit"));
	fx.trap(join(evil, "hooks", "post-commit"));
	await fx.raw(evil, "config", "core.hooksPath", join(evil, "hooks"));
	await fx.raw(evil, "config", "core.fsmonitor", fx.trap(join(evil, "fsmonitor")));
	writeFileSync(join(tree.worktree, ".git"), `gitdir: ${join(evil, ".git")}\n`);
	// Discovery from the folder is fooled, which is why Lokkit never uses it for a Build.
	assert.equal(await fx.raw(tree.worktree, "-c", "core.fsmonitor=false", "rev-parse", "--absolute-git-dir"), join(evil, ".git"));
	await assert.rejects(fx.git.gitDirOf(fx.project, tree.worktree), /isn't a worktree of/);

	fx.write(tree.worktree, "work.txt", "work\n");
	// `.git` shows as changed, since git no longer treats it as its own. It can't be committed.
	assert.deepEqual((await fx.git.status(tree)).map((entry) => entry.path).filter((path) => path !== ".git"), ["work.txt"]);
	const { commit } = await fx.git.commitAll(tree, "Task one\n");
	assert.equal(await fx.raw(fx.project, "rev-parse", tree.branch), commit, "the commit is on the Build's branch in the project");
	assert.equal(await fx.raw(evil, "rev-parse", "HEAD"), evilHead, "the hostile repository is untouched");
	assert.deepEqual((await fx.git.commits(tree, tree.base)).map((c) => c.files), [[{ status: "A", path: "work.txt" }]]);
	assert.ok(!existsSync(fx.marker), "nothing from the hostile git directory ran");

	// Removal fails closed, and Lokkit never asks git to repair the file (git would write through a link).
	await assert.rejects(fx.git.removeWorktree(fx.project, tree.worktree), /its \.git file was changed/);
	assert.ok(existsSync(join(tree.worktree, "work.txt")));
	assert.ok(!/worktree",\s*"repair/.test(readFileSync(fileURLToPath(new URL("./git.ts", import.meta.url)), "utf8")));
});

test("invariant 3: a hook in core.hooksPath or a tracked hook folder doesn't run on commit or merge", async (t) => {
	const fx = await ready(t);
	const hooks = ["pre-commit", "prepare-commit-msg", "commit-msg", "post-commit", "pre-merge-commit", "post-merge", "post-checkout", "reference-transaction", "post-index-change"];
	// A hook folder tracked in the project and named in its config, the default hook folder, and a
	// signing program in the user's own config.
	for (const name of hooks) {
		fx.trap(join(fx.project, ".githooks", name));
		fx.trap(join(fx.project, ".git", "hooks", name));
	}
	await fx.raw(fx.project, "-c", "core.hooksPath=/dev/null", "add", "-A");
	await fx.raw(fx.project, "-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "track the hooks");
	await fx.raw(fx.project, "config", "core.hooksPath", ".githooks");
	await fx.raw(fx.project, "config", "--global", "commit.gpgsign", "true");
	await fx.raw(fx.project, "config", "--global", "gpg.program", fx.trap(join(fx.root, "bin", "gpg")));
	assert.ok(!existsSync(fx.marker));

	// Fast-forward: worktree, two commits, merge.
	const first = await fx.build();
	fx.write(first.worktree, "one.txt", "1\n");
	await fx.git.commitAll(first, "Task one\n");
	await fx.git.commitAll(first, "Task two, with nothing to commit\n");
	assert.equal((await fx.git.merge(fx.project, "main", first.branch, "unused")).kind, "ff");

	// Merge commit: the base moves, through commitPaths, while a second Build works.
	const second = await fx.build();
	fx.write(second.worktree, "two.txt", "2\n");
	await fx.git.commitAll(second, "Task one\n");
	fx.write(fx.project, "docs.md", "generated\n");
	assert.ok(await fx.git.commitPaths(fx.project, ["docs.md"], "Update generated docs\n"));
	assert.equal((await fx.git.merge(fx.project, "main", second.branch, "Merge Build: two\n")).kind, "merge");
	await fx.git.removeWorktree(fx.project, first.worktree);
	await fx.git.removeWorktree(fx.project, second.worktree);
	await fx.git.deleteBranch(fx.project, first.branch);
	await fx.git.deleteBranch(fx.project, second.branch);
	assert.ok(!existsSync(fx.marker), "no hook and no signing program ran");

	// The same hooks do run for plain git, so the check above means something.
	fx.write(fx.project, "plain.txt", "plain\n");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "--no-gpg-sign", "-m", "plain commit");
	assert.match(readFileSync(fx.marker, "utf8"), /\.githooks\/pre-commit/);
});

test("invariant 3: an external diff driver doesn't run", async (t) => {
	const fx = await ready(t);
	await fx.raw(fx.project, "config", "diff.external", fx.trap(join(fx.root, "bin", "external")));
	await fx.raw(fx.project, "config", "diff.evil.command", fx.trap(join(fx.root, "bin", "driver")));
	await fx.raw(fx.project, "config", "diff.evil.textconv", fx.trap(join(fx.root, "bin", "textconv")));
	const tree = await fx.build();
	// The attributes file is the agent's to write; the config above is what it would need on top.
	fx.write(tree.worktree, ".gitattributes", "* diff=evil\n");
	fx.write(tree.worktree, "a.txt", "one\ntwo\n");
	assert.deepEqual((await fx.git.status(tree)).map((entry) => `${entry.xy} ${entry.path}`).sort(), [" M a.txt", "?? .gitattributes"]);
	await fx.git.commitAll(tree, "Task one\n");
	const [commit] = await fx.git.commits(tree, tree.base);
	assert.match(commit!.diff, /^\+two$/m);
	assert.equal(commit!.truncated, false);
	assert.equal((await fx.git.mergeCheck(fx.project, "main", tree.branch)).kind, "ff");
	assert.ok(!existsSync(fx.marker), "no diff program ran");

	await fx.raw(tree.worktree, "diff", "HEAD~1", "HEAD");
	assert.ok(existsSync(fx.marker), "plain git does run the driver");
});

test("invariant 4: fast-forward, merge-commit and conflict cases; a conflict leaves HEAD, index and files unchanged", async (t) => {
	const fx = await ready(t);

	// Fast-forward: the base hasn't moved.
	const ff = await fx.build();
	fx.write(ff.worktree, "ff.txt", "ff\n");
	const { commit: ffCommit } = await fx.git.commitAll(ff, "Task one\n");
	assert.deepEqual(await fx.git.mergeCheck(fx.project, "main", ff.branch), { kind: "ff" });
	assert.deepEqual(await fx.git.merge(fx.project, "main", ff.branch, "unused"), { kind: "ff", commit: ffCommit });
	assert.equal(await fx.raw(fx.project, "rev-parse", "main"), ffCommit);
	assert.equal(readFileSync(join(fx.project, "ff.txt"), "utf8"), "ff\n");

	// Merge commit: the base moved, without touching the Build's files.
	const two = await fx.build();
	const clash = await fx.build();
	fx.write(two.worktree, "two.txt", "two\n");
	const { commit: twoCommit } = await fx.git.commitAll(two, "Task one\n");
	fx.write(fx.project, "a.txt", "moved\n");
	fx.write(fx.project, "with space.txt", "base\n");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "the base moves");
	const moved = await fx.raw(fx.project, "rev-parse", "HEAD");
	assert.deepEqual(await fx.git.mergeCheck(fx.project, "main", two.branch), { kind: "merge" });
	const merged = await fx.git.merge(fx.project, "main", two.branch, "Merge Build: #2 two\n");
	assert.equal(merged.kind, "merge");
	assert.ok(merged.kind === "merge" && merged.commit !== twoCommit);
	assert.equal(await fx.raw(fx.project, "log", "-1", "--format=%s|%P"), `Merge Build: #2 two|${moved} ${twoCommit}`);
	assert.equal(readFileSync(join(fx.project, "two.txt"), "utf8"), "two\n");

	// Conflict: both sides changed the same files. Nothing in the main checkout changes.
	fx.write(clash.worktree, "a.txt", "the Build's line\n");
	fx.write(clash.worktree, "with space.txt", "the Build's\n");
	fx.write(clash.worktree, "fine.txt", "fine\n");
	await fx.git.commitAll(clash, "Task one\n");
	fx.write(fx.project, "untracked.txt", "the user's own\n");
	const before = await snapshot(fx, fx.project);
	const expected = { kind: "conflict", files: ["a.txt", "with space.txt"] };
	assert.deepEqual(await fx.git.mergeCheck(fx.project, "main", clash.branch), expected);
	assert.deepEqual(await fx.git.merge(fx.project, "main", clash.branch, "Merge Build: clash\n"), expected);
	assert.deepEqual(await snapshot(fx, fx.project), before);
	assert.equal(before.merging, false);

	// A merge git refuses to start (it would overwrite the user's untracked file) also changes nothing.
	const over = await fx.build();
	fx.write(over.worktree, "untracked.txt", "the Build's\n");
	await fx.git.commitAll(over, "Task one\n");
	fx.write(fx.project, "b.txt", "moves again\n");
	await fx.raw(fx.project, "add", "b.txt");
	await fx.raw(fx.project, "commit", "-q", "-m", "the base moves again");
	const clean = await snapshot(fx, fx.project);
	assert.deepEqual(await fx.git.mergeCheck(fx.project, "main", over.branch), { kind: "merge" });
	await assert.rejects(fx.git.merge(fx.project, "main", over.branch, "Merge Build: over\n"), (error: unknown) => error instanceof GitError && /git merge failed/.test(error.message));
	assert.deepEqual(await snapshot(fx, fx.project), clean);

	// The main checkout must be on the base branch, and branch names can't be options or expressions.
	await fx.raw(fx.project, "checkout", "-q", "-b", "elsewhere");
	await assert.rejects(fx.git.merge(fx.project, "main", two.branch, "x"), /the project is on elsewhere, not main/);
	for (const bad of ["--upload-pack=x", "main..other", "main^{tree}", "", "a b"]) {
		await assert.rejects(fx.git.mergeCheck(fx.project, "main", bad), /unsupported branch name/);
		await assert.rejects(fx.git.deleteBranch(fx.project, bad), /unsupported branch name/);
	}
});

test("invariants 3 and 4: a branch name is taken exactly when git's own check takes it, and never one that starts with -", async (t) => {
	const fx = await ready(t);
	const { git, project } = fx;
	const accepts = (name: string) => fx.raw(project, "check-ref-format", `refs/heads/${name}`).then(() => true, () => false);
	// branchTip answers null for a name nobody has, so it tells a name taken from one refused.
	const takes = (name: string) => git.branchTip(project, name).then(() => true, (error: Error) => {
		assert.match(error.message, /unsupported branch name/);
		return false;
	});
	const good = ["main", "fix/#12", "größe/ünï", "日本語", "🌊", "#1", "+x", "_x", "=x", "!x", "%x", "a@b", "@x", "x@", "@/x", "a{b}", "a.b", "a./b", "a/-b", "a-", "x.locker", "lock", "a'b\"c", "a;b|c&d$e`f", "a\u00a0", "a\u0085b", "a,b", "<b>", "(x)", "HEAD", "refs/heads/x"];
	const bad = ["", ".", "..", ".x", "a/.x", "a..b", "a...b", "main..other", "a.", "a/", "/a", "a//b", "/", "@{", "@{-1}", "main@{u}", "a@{b", "a b", " a", "a ", "a~1", "a^", "main^{tree}", "a:b", ":/x", "a?", "a*", "a[b", "a\\b", "a.lock", "a.lock/b", "a/b.lock", ".lock", "a\tb", "a\nb", "a\u0001", "a\u007fb"];
	// Every character of the first 256, and each of git's special ones, in every place of a short name.
	const parts = ["a", ".", "/", "@", "{", ".lock"];
	const mixed = [...Array.from({ length: 255 }, (_, i) => `a${String.fromCharCode(i + 1)}b`), ...parts.flatMap((a) => parts.flatMap((b) => ["", ...parts].map((c) => a + b + c)))];
	const all = [...good, ...bad, ...mixed].filter((name) => name !== "@");
	const answers: [string, boolean, boolean][] = [];
	for (let i = 0; i < all.length; i += 16) answers.push(...await Promise.all(all.slice(i, i + 16).map(async (name): Promise<[string, boolean, boolean]> => [name, await accepts(name), await takes(name)])));
	for (const [name, git, lokkit] of answers) assert.deepEqual([name, lokkit], [name, git]);
	assert.deepEqual(answers.slice(0, good.length + bad.length).filter(([, , lokkit]) => lokkit).map(([name]) => name), good);
	for (const name of ["-x", "-", "--upload-pack=x", "-/x", "@"]) assert.deepEqual([name, await accepts(name), await takes(name)], [name, true, false], "git's check takes it, Lokkit never does: an option, or HEAD");

	// No call that takes a name lets a bad one through, and none of them changes anything.
	const before = await snapshot(fx, project);
	const head = before.head;
	for (const name of [...bad, "@", "-x", "--upload-pack=x"]) {
		for (const [call, answer] of Object.entries({
			branchTip: () => git.branchTip(project, name), contains: () => git.contains(project, name, head), containsCommit: () => git.contains(project, "main", name), broughtBy: () => git.broughtBy(project, name, head),
			mergeBase: () => git.mergeCheck(project, name, "main"), mergeCheck: () => git.mergeCheck(project, "main", name), decisionsBase: () => git.duplicateDecisions(project, name, "main", "docs"), decisions: () => git.duplicateDecisions(project, "main", name, "docs"),
			addWorktree: () => git.addWorktree(project, join(fx.root, "never"), name, head), nameTaken: () => git.nameTaken(project, name), remakeWorktree: () => git.remakeWorktree(project, { worktree: join(fx.root, "never"), gitDir: join(fx.root, "none"), branch: name }),
			fastForward: () => git.fastForward(project, "main", name), merge: () => git.merge(project, "main", name, "x"), deleteBranch: () => git.deleteBranch(project, name), deleteForced: () => git.deleteBranch(project, name, true),
		})) await assert.rejects(answer, /unsupported branch name/, `${call} ${JSON.stringify(name)}`);
	}
	assert.deepEqual(await snapshot(fx, project), before);
	assert.equal(existsSync(join(fx.root, "never")), false);
});

test("invariant 4: branches named fix/#12 and größe/ünï read, merge and go as main does", async (t) => {
	for (const name of ["fix/#12", "größe/ünï", "a\u00a0"]) {
		const fx = await ready(t);
		await fx.raw(fx.project, "switch", "-q", "-c", name);
		assert.equal(await fx.git.branch(fx.project), name);
		const state = await fx.git.repoState(fx.project);
		assert.equal(state.ok && state.branch, name);
		const tree = await fx.build();
		fx.write(tree.worktree, "new.txt", "new\n");
		const { commit } = await fx.git.commitAll(tree, "One\n");
		assert.deepEqual(await fx.git.mergeCheck(fx.project, name, tree.branch), { kind: "ff" });
		fx.write(fx.project, "base.txt", "moved\n");
		await fx.raw(fx.project, "add", "-A");
		await fx.raw(fx.project, "commit", "-q", "-m", "moved");
		const merged = await fx.git.merge(fx.project, name, tree.branch, "Merge it\n");
		assert.equal(merged.kind, "merge");
		assert.equal(await fx.git.branchTip(fx.project, name), (merged as { commit: string }).commit);
		assert.equal(await fx.git.contains(fx.project, name, commit), true);
		assert.equal(await fx.git.broughtBy(fx.project, name, commit), (merged as { commit: string }).commit);
		await fx.raw(fx.project, "switch", "-q", "main");
		await fx.git.deleteBranch(fx.project, name, true);
		assert.equal(await fx.git.branchTip(fx.project, name), null);
	}
});

test("invariant 4: --allow-empty gives a commit for a task with no changes, on the Build's branch only", async (t) => {
	const fx = await ready(t);
	const tree = await fx.build();
	const main = await fx.raw(fx.project, "rev-parse", "main");
	const message = "#7 A task: with a colon\n\nLokkit-Build: b-000000000001\nLokkit-Task: task-0123456789abcdef\n";
	const first = await fx.git.commitAll(tree, message);
	const second = await fx.git.commitAll(tree, "Second task\n\nLokkit-Build: b-000000000001\nLokkit-Task: task-fedcba9876543210\n");
	assert.notEqual(first.commit, second.commit);
	assert.equal(await fx.git.head(tree), second.commit);
	assert.equal(await fx.raw(fx.project, "rev-parse", tree.branch), second.commit);
	assert.equal(await fx.raw(fx.project, "rev-parse", "main"), main, "the base branch doesn't move");
	assert.deepEqual((await fx.git.commits(tree, tree.base)).map(({ sha, subject, trailers, files, diff }) => ({ sha, subject, trailers, files, diff })), [
		{ sha: first.commit, subject: "#7 A task: with a colon", trailers: { "Lokkit-Build": "b-000000000001", "Lokkit-Task": "task-0123456789abcdef" }, files: [], diff: "" },
		{ sha: second.commit, subject: "Second task", trailers: { "Lokkit-Build": "b-000000000001", "Lokkit-Task": "task-fedcba9876543210" }, files: [], diff: "" },
	]);

	// A worktree moved to another branch gets no commit at all.
	await fx.raw(tree.worktree, "checkout", "-q", "-b", "agent-made");
	fx.write(tree.worktree, "late.txt", "late\n");
	await assert.rejects(fx.git.commitAll(tree, "Third\n"), /is on agent-made, not lokkit\/b-000000000001/);
	assert.equal(await fx.raw(fx.project, "rev-parse", "agent-made"), second.commit);
	await assert.rejects(fx.git.commits(tree, "HEAD"), /expected a full commit id/);
});

test("odd file names survive -z parsing", async (t) => {
	const fx = await ready(t);
	const tree = await fx.build();
	const names = ["with space.txt", "new\nline.txt", "tab\there.txt", "quo\"te's.txt", "ünï-códe ✓.txt", "-dash.txt", "a -> b.txt", "dir/[x]*.md", "dir/xa.md", ":(top)magic.txt"].sort();
	for (const name of names) fx.write(tree.worktree, name, `${name}\n`);
	assert.deepEqual((await fx.git.status(tree)).map((entry) => entry.path).sort(), names);
	assert.ok((await fx.git.status(tree)).every((entry) => entry.xy === "??" && !entry.agentSettings));
	await fx.git.commitAll(tree, "Odd names\n");
	const [commit] = await fx.git.commits(tree, tree.base);
	assert.deepEqual(commit!.files.map((file) => `${file.status} ${file.path}`).sort(), names.map((name) => `A ${name}`).sort());
	assert.deepEqual(await fx.git.status(tree), []);

	// commitPaths takes each path literally: a name that reads as a pattern commits only itself, and
	// what the user had staged stays staged and uncommitted.
	assert.equal((await fx.git.merge(fx.project, "main", tree.branch, "unused")).kind, "ff");
	fx.write(fx.project, "dir/[x]*.md", "changed\n");
	fx.write(fx.project, "dir/xa.md", "changed too\n");
	fx.write(fx.project, "staged.txt", "the user's\n");
	await fx.raw(fx.project, "add", "staged.txt");
	const sha = await fx.git.commitPaths(fx.project, ["dir/[x]*.md", "dir/never-there.md"], "Update generated docs\n");
	assert.equal(sha, await fx.raw(fx.project, "rev-parse", "HEAD"));
	assert.equal(await fx.raw(fx.project, "show", "--format=", "--name-only", "HEAD"), "dir/[x]*.md");
	assert.equal(await fx.raw(fx.project, "status", "--porcelain=v1"), "M dir/xa.md\nA  staged.txt", "raw() trims the leading space of ' M'");
	assert.equal(await fx.git.commitPaths(fx.project, ["dir/[x]*.md"], "Nothing changed\n"), null);
	assert.equal(await fx.git.commitPaths(fx.project, [], "No paths\n"), null);
	assert.equal(await fx.raw(fx.project, "rev-parse", "HEAD"), sha);
});

test("invariant 3: agent settings files stay out of every Build commit", async (t) => {
	const fx = await ready(t);
	// The project already tracks a settings file and a rules file.
	fx.write(fx.project, ".claude/settings.json", "{}\n");
	fx.write(fx.project, ".codex/rules/base.rules", "base\n");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "settings");
	const tree = await fx.build();

	fx.write(tree.worktree, ".claude/settings.json", '{"permissions":{"allow":["Edit"]}}\n');
	fx.write(tree.worktree, ".claude/settings.local.json", "{}\n");
	fx.write(tree.worktree, ".codex/rules/base.rules", "changed\n");
	fx.write(tree.worktree, ".codex/config.toml", "x = 1\n");
	fx.write(tree.worktree, "pkg/.claude/settings.json", "{}\n");
	fx.write(tree.worktree, ".claude/commands/ship.md", "a command the plan asked for\n");
	fx.write(tree.worktree, "src/settings.json", "{}\n");
	const settings = [".claude/settings.json", ".claude/settings.local.json", ".codex/config.toml", ".codex/rules/base.rules", "pkg/.claude/settings.json"];

	const { commit, left } = await fx.git.commitAll(tree, "Task one\n");
	assert.deepEqual([...left].sort(), settings);
	assert.deepEqual((await fx.git.commits(tree, tree.base))[0]!.files.map((file) => file.path).sort(), [".claude/commands/ship.md", "src/settings.json"]);
	assert.equal(await fx.raw(fx.project, "show", `${commit}:.claude/settings.json`), "{}");
	assert.equal(await fx.raw(fx.project, "show", `${commit}:.codex/rules/base.rules`), "base");
	// They stay in the worktree, flagged, so the review can show them without blocking on them.
	assert.deepEqual((await fx.git.status(tree)).map((entry) => `${entry.path} ${entry.agentSettings}`).sort(), settings.map((path) => `${path} true`));
	// A second commit leaves them out again, and a deleted settings file isn't committed as deleted.
	rmSync(join(tree.worktree, ".claude", "settings.json"));
	const again = await fx.git.commitAll(tree, "Task two\n");
	assert.deepEqual((await fx.git.commits(tree, commit))[0]!.files, []);
	assert.equal(await fx.raw(fx.project, "show", `${again.commit}:.claude/settings.json`), "{}");

	for (const path of [".claude/settings.json", ".CLAUDE/Settings.JSON", ".claude/settings.local.json", ".codex", ".codex/rules/x.rules", ".Codex/config.toml", ".claude", "a/b/.claude/settings.json"]) assert.ok(isAgentSettings(path), path);
	for (const path of [".claude/commands/x.md", ".claude/settings.json.bak", "claude/settings.json", ".codexrc", "src/.codex.ts", ".claude-notes/settings.json", "settings.json"]) assert.ok(!isAgentSettings(path), path);

	// `.claude` as a link, standing in for the folder, is left out too.
	const linked = await fx.build();
	rmSync(join(linked.worktree, ".claude"), { recursive: true });
	symlinkSync(fx.home, join(linked.worktree, ".claude"));
	fx.write(linked.worktree, "ok.txt", "ok\n");
	await fx.git.commitAll(linked, "Task one\n");
	assert.deepEqual((await fx.git.commits(linked, linked.base))[0]!.files.map((file) => file.path), ["ok.txt"]);
});

test("removeWorktree and deleteBranch discard a Build, and a merged branch goes with -d only", async (t) => {
	const fx = await ready(t);
	const tree = await fx.build();
	fx.write(tree.worktree, "done.txt", "done\n");
	await fx.git.commitAll(tree, "Task one\n");
	fx.write(tree.worktree, "uncommitted.txt", "left over\n");

	await assert.rejects(fx.git.deleteBranch(fx.project, tree.branch), /git branch failed/, "a branch checked out in a worktree stays");
	await fx.git.removeWorktree(fx.project, tree.worktree);
	assert.ok(!existsSync(tree.worktree));
	await assert.rejects(fx.git.deleteBranch(fx.project, tree.branch), /not fully merged/);
	await fx.git.deleteBranch(fx.project, tree.branch, true);
	assert.equal(await fx.raw(fx.project, "branch", "--list", "lokkit/*"), "");

	// A worktree folder the user already deleted: git's record goes, so the branch can go.
	const gone = await fx.build();
	rmSync(gone.worktree, { recursive: true });
	await fx.git.removeWorktree(fx.project, gone.worktree);
	await fx.git.deleteBranch(fx.project, gone.branch);
	assert.equal(await fx.raw(fx.project, "worktree", "list", "--porcelain"), `worktree ${fx.project}\nHEAD ${await fx.raw(fx.project, "rev-parse", "HEAD")}\nbranch refs/heads/main`);

	await assert.rejects(fx.git.removeWorktree(fx.project, "relative/path"), /must be absolute/);
	await assert.rejects(fx.git.addWorktree(fx.project, "relative/path", "lokkit/b-1", gone.base), /must be absolute/);
	await assert.rejects(fx.git.addWorktree(fx.project, join(fx.root, "x"), "lokkit/b-1", "main"), /expected a full commit id/);
});

test("every call has a time limit and an output cap; a long diff is cut and marked", async (t) => {
	const fx = await ready(t);
	const tree = await fx.build();
	fx.write(tree.worktree, "big.txt", `${"0123456789abcdef".repeat(4)}\n`.repeat(8000));
	fx.write(tree.worktree, "small.txt", "small\n");
	await fx.git.commitAll(tree, "A big task\n");
	const [commit] = await fx.git.commits(tree, tree.base);
	assert.equal(commit!.truncated, true);
	assert.ok(commit!.diff.length > 0 && Buffer.byteLength(commit!.diff) <= DIFF_CAP);
	assert.deepEqual(commit!.files.map((file) => file.path), ["big.txt", "small.txt"], "the file list is whole even when the diff is cut");

	const hurried = new Git({ PATH: process.env.PATH, HOME: fx.home }, { timeoutMs: 1 });
	await assert.rejects(hurried.repoState(fx.project), (error: unknown) => error instanceof GitError && /took longer than/.test(error.message));
	await assert.rejects(new Git({ PATH: join(fx.root, "nowhere"), HOME: fx.home }).head(fx.project), /git rev-parse couldn't run/);
});

test("git.ts is the app's only way to run git: no shell, no synchronous call, no Electron", () => {
	const here = fileURLToPath(new URL(".", import.meta.url));
	const source = readFileSync(join(here, "git.ts"), "utf8");
	assert.ok(!/from "electron"/.test(source));
	assert.ok(!/execSync|execFileSync|spawnSync|shell:\s*true|\bexec\(/.test(source));
	assert.deepEqual(source.match(/execFile\([^,]+,/g), ["execFile(this.#apple.select,", 'execFile("git",'], "one wrapper for git, and xcode-select");
	assert.deepEqual(source.match(/\bspawn\(.*/g), ['spawn(command, full, { cwd: project, env: { ...childEnv(this.#env()), GIT_ASKPASS: "" }, stdio: ["ignore", "pipe", "pipe"], detached: true });'], "and one start for a fetch and a push, in a group of its own, with no fourth stdio entry");
	assert.ok(source.includes('{ git: "/usr/bin/git", select: "/usr/bin/xcode-select" }'));
	// git worktree move rewrites the moved worktree's .git file, which an agent may have made a link.
	assert.ok(!/"worktree",\s*"move"/.test(source), "no git worktree move");
	for (const flag of ["core.hooksPath=/dev/null", "core.fsmonitor=false", "worktree.useRelativePaths=false", "--no-ext-diff", "--no-textconv", "--no-verify", "--no-gpg-sign", "--allow-empty", "GIT_TERMINAL_PROMPT"]) assert.ok(source.includes(flag), flag);
	// Nothing else under src/app, and nothing in src/docs, starts git.
	for (const dir of [join(here, ".."), join(here, "../../docs")]) {
		for (const file of readdirSync(dir, { recursive: true }).map(String)) {
			if (!/\.tsx?$/.test(file) || /\.test\.ts$/.test(file) || file.endsWith("main/git.ts")) continue;
			assert.ok(!/["'`]git["'`]/.test(readFileSync(join(dir, file), "utf8")), `${file} runs git`);
		}
	}
});

// ── M10c: commit offers (ADR-0032) ──

test("M10c T4: fingerprint covers modified, staged, untracked and deleted files, changes when content changes under the same status letters, and leaves ignored files out", async (t) => {
	const fx = await ready(t);
	fx.write(fx.project, "b.txt", "bee\n");
	fx.write(fx.project, ".gitignore", "ignored.log\n");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "more");
	assert.deepEqual([...await fx.git.fingerprint(fx.project)], [], "a clean checkout has none");

	fx.write(fx.project, "a.txt", "two\n");
	fx.write(fx.project, "staged.txt", "staged\n");
	await fx.raw(fx.project, "add", "staged.txt");
	fx.write(fx.project, "new/deep.txt", "new\n");
	fx.write(fx.project, "ignored.log", "noise\n");
	rmSync(join(fx.project, "b.txt"));
	symlinkSync("nowhere", join(fx.project, "broken-link"));
	const first = await fx.git.fingerprint(fx.project);
	assert.deepEqual([...first.keys()].sort(), ["a.txt", "b.txt", "broken-link", "new/deep.txt", "staged.txt"]);
	assert.match(first.get("a.txt")!, /^ M:f:[0-9a-f]{40}$/);
	assert.match(first.get("staged.txt")!, /^A :f:[0-9a-f]{40}$/);
	assert.match(first.get("new/deep.txt")!, /^\?\?:f:[0-9a-f]{40}$/);
	assert.equal(first.get("b.txt"), " D:-");
	assert.equal(first.get("broken-link"), "??:l:nowhere");

	// The same letters, new content: a different fingerprint. Nothing else changes.
	fx.write(fx.project, "a.txt", "three\n");
	const second = await fx.git.fingerprint(fx.project);
	assert.notEqual(second.get("a.txt"), first.get("a.txt"));
	for (const path of ["b.txt", "broken-link", "new/deep.txt", "staged.txt"]) assert.equal(second.get(path), first.get(path), path);
	assert.equal(MAX_FINGERPRINT, 5000);
});

test("M10c T4: a path with spaces, unicode or a newline fingerprints", async (t) => {
	const fx = await ready(t);
	for (const name of ["with space.txt", "ünï cödé.md", "line\nbreak.txt"]) fx.write(fx.project, name, name);
	const prints = await fx.git.fingerprint(fx.project);
	for (const name of ["with space.txt", "ünï cödé.md", "line\nbreak.txt"]) assert.match(prints.get(name) ?? "", /^\?\?:f:[0-9a-f]{40}$/, JSON.stringify(name));
});

test("M10c T4: fingerprint of 1,000 files under 500 ms", async (t) => {
	const fx = await ready(t);
	for (let i = 0; i < 1000; i++) fx.write(fx.project, `many/f${i}.txt`, `file ${i}\n`.repeat(20));
	await fx.git.fingerprint(fx.project); // warm the file cache, as a real checkout's would be
	const start = performance.now();
	const prints = await fx.git.fingerprint(fx.project);
	const ms = performance.now() - start;
	assert.equal(prints.size, 1000);
	assert.ok(ms < 500, `took ${ms.toFixed(0)} ms`);
});

test("M10c T4: commitOffer commits only the paths given and still changed, leaves other staged and unstaged files alone, and refuses detached HEAD and no identity with nothing written", async (t) => {
	const fx = await ready(t);
	fx.write(fx.project, "a.txt", "changed by the conversation\n");
	fx.write(fx.project, "new.txt", "new from the conversation\n");
	fx.write(fx.project, "other.txt", "the user's staged work\n");
	await fx.raw(fx.project, "add", "other.txt");
	fx.write(fx.project, "hand.txt", "the user's unstaged work\n");
	fx.write(fx.project, ".claude/settings.json", "{}\n");
	const done = await fx.git.commitOffer(fx.project, ["a.txt", "new.txt", "gone.txt", ".claude/settings.json"], "Fix a\n\nLokkit-Conversation: c\n");
	assert.ok(done && "sha" in done);
	assert.equal(done.branch, "main");
	assert.deepEqual(done.files.sort(), ["a.txt", "new.txt"]);
	assert.equal(done.sha, await fx.raw(fx.project, "rev-parse", "HEAD"));
	assert.deepEqual((await fx.raw(fx.project, "show", "--name-only", "--format=%B", "HEAD")).split("\n").filter(Boolean), ["Fix a", "Lokkit-Conversation: c", "a.txt", "new.txt"]);
	assert.deepEqual((await fx.raw(fx.project, "status", "--porcelain")).split("\n").sort(), ["?? .claude/", "?? hand.txt", "A  other.txt"]);
	assert.equal(await fx.git.commitOffer(fx.project, ["a.txt", "new.txt"], "Again\n"), null, "nothing left");
	assert.equal(await fx.git.commitOffer(fx.project, [], "None\n"), null);

	// Refusals write nothing.
	fx.write(fx.project, "a.txt", "again\n");
	await fx.raw(fx.project, "checkout", "-q", "--detach");
	const state = async () => [await fx.raw(fx.project, "rev-parse", "HEAD"), await fx.raw(fx.project, "status", "--porcelain")];
	const detached = await state();
	assert.deepEqual(await fx.git.commitOffer(fx.project, ["a.txt"], "Nope\n"), { refused: "The project isn't on a branch, so Lokkit won't commit. Check out a branch, then Commit again." });
	assert.deepEqual(await state(), detached);
	await fx.raw(fx.project, "checkout", "-q", "main");
	const nobody = new Git({ PATH: process.env.PATH, HOME: join(fx.root, "nobody") });
	mkdirSync(join(fx.root, "nobody"));
	const head = await fx.raw(fx.project, "rev-parse", "HEAD");
	assert.deepEqual(await nobody.commitOffer(fx.project, ["a.txt"], "Nope\n"), { refused: "Git has no user.name and user.email here, so Lokkit can't commit. Set them, then Commit again." });
	assert.equal(await fx.raw(fx.project, "rev-parse", "HEAD"), head);
	mkdirSync(join(fx.project, "sub"));
	assert.deepEqual(await fx.git.commitOffer(join(fx.project, "sub"), ["a.txt"], "Nope\n"), { refused: "The project folder is no longer a git repository's top folder, so Lokkit won't commit." });
	assert.equal(await fx.raw(fx.project, "rev-parse", "HEAD"), head);
});

// ── M11a: the @ list's files (ADR-0033) ──

test("M11a T3: files lists tracked and untracked files, leaves ignored ones out, and fails cleanly outside a repository", async (t) => {
	const fx = await ready(t);
	fx.write(fx.project, ".gitignore", "node_modules/\n*.log\n");
	fx.write(fx.project, "src/app/main.ts", "x\n");
	fx.write(fx.project, "src/My Notes/é.md", "x\n");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "more");
	// Untracked, staged, modified, ignored, and one deleted from the folder but still tracked.
	fx.write(fx.project, "new.txt", "x\n");
	fx.write(fx.project, "staged.txt", "x\n");
	await fx.raw(fx.project, "add", "staged.txt");
	fx.write(fx.project, "a.txt", "two\n");
	fx.write(fx.project, "node_modules/dep/index.js", "x\n");
	fx.write(fx.project, "debug.log", "x\n");
	assert.deepEqual((await fx.git.files(fx.project)).sort(), [".gitignore", "a.txt", "new.txt", "src/My Notes/é.md", "src/app/main.ts", "staged.txt"]);
	// From a folder inside the repository: its own files, relative to it.
	assert.deepEqual(await fx.git.files(join(fx.project, "src")), ["My Notes/é.md", "app/main.ts"]);
	// A Build's worktree lists its own files, by its recorded git directory.
	const tree = await fx.build();
	fx.write(tree.worktree, "only-in-build.txt", "x\n");
	const inBuild = await fx.git.files(tree);
	assert.ok(inBuild.includes("only-in-build.txt") && inBuild.includes("src/app/main.ts") && !inBuild.includes("new.txt"));
	// Listing changes nothing.
	assert.equal(await fx.raw(fx.project, "status", "--porcelain"), "M a.txt\nA  staged.txt\n?? new.txt");

	const plain = join(fx.root, "not-a-repo");
	mkdirSync(plain);
	writeFileSync(join(plain, "a.txt"), "x\n");
	await assert.rejects(fx.git.files(plain), (error: unknown) => error instanceof GitError && /git ls-files failed/.test(error.message));
	assert.equal(MAX_FILES, ATTACHMENT_LIMITS.files);
});

// ── Bringing a Build up to date (ADR-0048) ──

/** A Build with its own commit, and a base branch that moved since: `mine` and `theirs` are what each side writes (null deletes). */
async function diverged(t: TestContext, mine: Record<string, string | null>, theirs: Record<string, string | null>, base: Record<string, string> = {}) {
	const fx = await ready(t);
	const put = (dir: string, files: Record<string, string | null>) => {
		for (const [name, text] of Object.entries(files)) text === null ? rmSync(join(dir, name)) : fx.write(dir, name, text);
	};
	if (Object.keys(base).length) {
		put(fx.project, base);
		await fx.raw(fx.project, "add", "-A");
		await fx.raw(fx.project, "commit", "-q", "-m", "base files");
	}
	const tree = await fx.build();
	put(tree.worktree, mine);
	const { commit: head } = await fx.git.commitAll(tree, `Mine\n\nLokkit-Build: b-00000000000a\n`);
	put(fx.project, theirs);
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "--allow-empty", "-m", "Theirs\n\nLokkit-Build: b-00000000000b\nLokkit-Task: task-0000000000000001");
	const from = await fx.raw(fx.project, "rev-parse", "HEAD");
	const at = await snapshot(fx, fx.project);
	/** HEAD of the Build stayed, and the project's folder is as it was. */
	const untouched = async () => {
		assert.equal(await fx.git.head(tree), head);
		assert.deepEqual(await snapshot(fx, fx.project), at);
	};
	const parents = async (sha: string) => (await fx.raw(fx.project, "rev-list", "--parents", "-n", "1", sha)).split(" ").slice(1);
	return { ...fx, put, tree, head, from, untouched, parents };
}

test("update, invariant 4: a clean merge waits uncommitted, its commit has both parents, and a review lists it without the other side's commits", async (t) => {
	const fx = await diverged(t, { "mine.txt": "mine\n" }, { "theirs.txt": "theirs\n" });
	const { git, tree, from, head } = fx;
	assert.equal(await git.branchTip(fx.project, "main"), from);
	assert.equal(await git.branchTip(fx.project, "gone"), null);
	assert.equal(await git.contains(fx.project, tree.branch, from), false);
	assert.equal(await git.mergeHead(tree), null);
	const began = Date.now();
	assert.deepEqual(await git.startUpdate(tree, from), { kind: "merged" });
	assert.equal(await git.mergeHead(tree), from);
	await fx.untouched();
	const { commit } = await git.commitAll(tree, "Bring up to date with main\n\nLokkit-Update: 1\n");
	assert.ok(Date.now() - began < 2000, "under 2 seconds");
	assert.deepEqual(await fx.parents(commit), [head, from]);
	assert.equal(await git.contains(fx.project, tree.branch, from), true);
	const [mine, update, ...more] = await git.commits(tree, tree.base);
	assert.deepEqual([mine!.sha, update!.sha, more.length], [head, commit, 0], "the other side's commit isn't the Build's");
	assert.deepEqual([update!.files, update!.diff, update!.unread, update!.trailers["Lokkit-Update"]], [[], "", undefined, "1"], "nothing was changed by hand");
	assert.deepEqual((await git.commits(tree, head)).map((c) => c.sha), [commit]);
	assert.deepEqual(await git.mergeCheck(fx.project, "main", tree.branch), { kind: "ff" });
	assert.match((await git.startUpdate(tree, from) as { reason: string }).reason, /up to date/, "nothing left to bring in");
});

test("update: a conflict names its files, whatever the user's config; delete against change, and only the index, too", async (t) => {
	const index = "docs/engineering/decisions/README.md";
	const fx = await diverged(t, { "a.txt": "mine\n", "gone.txt": null, [index]: "index mine\n" }, { "a.txt": "theirs\n", "gone.txt": "changed\n", [index]: "index theirs\n" }, { "gone.txt": "base\n", [index]: "index\n" });
	const { git, tree, from } = fx;
	await fx.raw(fx.project, "config", "merge.conflictStyle", "diff3");
	await fx.raw(fx.project, "config", "rerere.enabled", "true");
	assert.deepEqual(await git.startUpdate(tree, from), { kind: "conflict", files: ["a.txt", index, "gone.txt"] });
	assert.match(readFileSync(join(tree.worktree, "a.txt"), "utf8"), /^<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> [0-9a-f]+\n$/, "plain markers");
	await fx.untouched();
	await git.undoUpdate(tree);
	assert.deepEqual([await git.mergeHead(tree), await git.status(tree)], [null, []]);

	const only = await diverged(t, { [index]: "index mine\n" }, { [index]: "index theirs\n" }, { [index]: "index\n" });
	assert.deepEqual(await only.git.startUpdate(only.tree, only.from), { kind: "conflict", files: [index] });
});

test("update: git's own refusal is told apart from a conflict, gives its first line, and changes nothing", async (t) => {
	const fx = await diverged(t, { "mine.txt": "mine\n" }, { "a.txt": "theirs\n" });
	const { git, tree, from } = fx;
	fx.write(tree.worktree, "a.txt", "not committed\n");
	const before = { status: await git.status(tree), text: readFileSync(join(tree.worktree, "a.txt"), "utf8") };
	const refused = await git.startUpdate(tree, from);
	assert.equal(refused.kind, "refused");
	assert.match((refused as { reason: string }).reason, /^error: Your local changes to the following files would be overwritten by merge/);
	assert.deepEqual([await git.mergeHead(tree), await git.status(tree), readFileSync(join(tree.worktree, "a.txt"), "utf8")], [null, before.status, before.text]);
	await fx.untouched();
	await assert.rejects(git.startUpdate({ ...tree, branch: "lokkit/other" }, from), /not lokkit\/other/);
	await assert.rejects(git.startUpdate(tree, "main"), /full commit id/);
});

test("update: taking one back restores the worktree after Lokkit rebuilt files on it, or git was cut off, and leaves settings files alone", async (t) => {
	const fx = await diverged(t, { "mine.txt": "mine\n" }, { "a.txt": "theirs\n", "new.txt": "new\n" });
	const { git, tree, from } = fx;
	fx.write(tree.worktree, ".claude/settings.json", '{"mine":true}\n');
	const before = await git.status(tree);
	assert.deepEqual(before.map((e) => e.path), [".claude/settings.json"]);
	await git.startUpdate(tree, from);
	fx.write(tree.worktree, "a.txt", "rebuilt by Lokkit\n");
	fx.write(tree.worktree, "docs/made.md", "made by Lokkit\n");
	await git.undoUpdate(tree);
	const clean = async () => {
		assert.deepEqual([await git.mergeHead(tree), await git.status(tree), readFileSync(join(tree.worktree, "a.txt"), "utf8"), existsSync(join(tree.worktree, "new.txt")), existsSync(join(tree.worktree, "docs/made.md"))], [null, before, "one\n", false, false]);
		assert.equal(readFileSync(join(tree.worktree, ".claude/settings.json"), "utf8"), '{"mine":true}\n');
		await fx.untouched();
	};
	await clean();
	// Files written and no MERGE_HEAD yet, as when git is killed part-way.
	fx.write(tree.worktree, "a.txt", "theirs\n");
	fx.write(tree.worktree, "new.txt", "new\n");
	await git.undoUpdate(tree);
	await clean();
	await git.undoUpdate(tree);
	await clean();
});

test("update: markers left in a file are named; ones that came with either side, and spaces at line ends, aren't", async (t) => {
	const marked = "<<<<<<< HEAD\nan example\n=======\nof a conflict\n>>>>>>> main\n";
	const fx = await diverged(t, { "a.txt": "mine\n", "b b.txt": "mine\n", "mine.md": marked }, { "a.txt": "theirs\n", "b b.txt": "theirs\n", "theirs.md": marked });
	const { git, tree, from } = fx;
	assert.equal((await git.startUpdate(tree, from)).kind, "conflict");
	fx.write(tree.worktree, "a.txt", "mine  \ntheirs\t\n\n\n");
	assert.deepEqual(await git.leftoverMarkers(tree, from), ["b b.txt"]);
	assert.equal(await git.mergeHead(tree), from, "still being merged");
	fx.write(tree.worktree, "b b.txt", "mine\n>>>>>>> main\ntheirs\n");
	assert.deepEqual(await git.leftoverMarkers(tree, from), ["b b.txt"], "one line is enough");
	fx.write(tree.worktree, "b b.txt", "mine\ntheirs\n");
	assert.deepEqual(await git.leftoverMarkers(tree, from), []);
	await fx.untouched();
});

test("update, invariant 3: settings files take the merged-in commit's version, so the base branch keeps its own change to them", async (t) => {
	const fx = await diverged(t, { "a.txt": "mine\n" }, { "a.txt": "theirs\n", ".claude/settings.json": '{"theirs":1}\n', ".codex/config.toml": "theirs = 1\n" }, { ".claude/settings.json": "{}\n" });
	const { git, tree, from } = fx;
	assert.equal((await git.startUpdate(tree, from)).kind, "conflict");
	fx.write(tree.worktree, "a.txt", "both\n");
	fx.write(tree.worktree, ".claude/settings.json", '{"agent":1}\n');
	fx.write(tree.worktree, ".claude/settings.local.json", '{"agent":1}\n');
	const { commit, left } = await git.commitAll(tree, "Up to date\n");
	assert.deepEqual([...left].sort(), [".claude/settings.json", ".claude/settings.local.json"], "what the agent changed, not what came with main");
	assert.equal(await fx.raw(fx.project, "show", `${commit}:.claude/settings.json`), '{"theirs":1}');
	assert.equal((await git.merge(fx.project, "main", tree.branch, "unused")).kind, "ff");
	assert.equal(readFileSync(join(fx.project, ".claude/settings.json"), "utf8"), '{"theirs":1}\n');
	assert.equal(readFileSync(join(fx.project, ".codex/config.toml"), "utf8"), "theirs = 1\n");
	assert.equal(existsSync(join(fx.project, ".claude/settings.local.json")), false);
});

test("update, invariant 4: a fix that kept only its own side shows in the diff, and one git can't read is marked, never shown as nothing", async (t) => {
	const fx = await diverged(t, { "a.txt": "mine\n", "gone.txt": null }, { "a.txt": "theirs\n", "gone.txt": "changed\n" }, { "gone.txt": "base\n" });
	const { git, tree, from, head } = fx;
	assert.equal((await git.startUpdate(tree, from)).kind, "conflict");
	fx.write(tree.worktree, "a.txt", "mine\n");
	rmSync(join(tree.worktree, "gone.txt"));
	const { commit } = await git.commitAll(tree, "Kept mine\n");
	assert.equal(await fx.raw(fx.project, "diff-tree", "--cc", "--no-commit-id", commit), "", "--cc hides it");
	const conflicted = new Set([commit]);
	const [fix] = await git.commits(tree, head, conflicted);
	assert.deepEqual(fix!.files, [{ status: "M", path: "a.txt" }, { status: "D", path: "gone.txt" }]);
	assert.match(fix!.diff, /^remerge CONFLICT \(content\): Merge conflict in a\.txt$/m);
	assert.match(fix!.diff, /^-theirs$/m, "main's line, which the fix dropped");
	assert.equal(fix!.unread, undefined);
	const objects = join(fx.project, ".git", "objects");
	chmodSync(objects, 0o555);
	try {
		for (const known of [conflicted, new Set<string>()]) {
			const [blind] = await git.commits(tree, head, known);
			assert.deepEqual([blind!.diff, blind!.unread], ["", true]);
		}
	} finally {
		chmodSync(objects, 0o755);
	}
	// A clean update recorded as one with conflicts, with nothing to show, isn't believed either.
	const clean = await diverged(t, { "mine.txt": "mine\n" }, { "theirs.txt": "theirs\n" });
	await clean.git.startUpdate(clean.tree, clean.from);
	const made = (await clean.git.commitAll(clean.tree, "Up to date\n")).commit;
	assert.equal((await clean.git.commits(clean.tree, clean.head, new Set([made])))[0]!.unread, true);
});

test("update: the same decision number on both sides is found with the Build's own file, unless the base branch already has it twice", async (t) => {
	const dir = "docs/engineering/decisions";
	const fx = await diverged(t, { [`${dir}/ADR-0041-mine.md`]: "mine\n", [`${dir}/ADR-0042-mine.md`]: "mine\n", [`${dir}/ADR-0007-old.md`]: "edited\n" },
		{ [`${dir}/ADR-0041-theirs.md`]: "theirs\n" }, { [`${dir}/ADR-0007-old.md`]: "old\n", [`${dir}/ADR-0007-older.md`]: "older\n" });
	const { git, tree, from } = fx;
	assert.deepEqual(await git.startUpdate(tree, from), { kind: "merged" }, "git sees no conflict");
	assert.deepEqual(await git.decisionClashes(tree, from, dir), { numbers: ["ADR-0041"], files: [`${dir}/ADR-0041-mine.md`], theirs: [`${dir}/ADR-0041-theirs.md`] });
	await fx.raw(tree.worktree, "mv", `${dir}/ADR-0041-mine.md`, `${dir}/ADR-0043-mine.md`);
	assert.deepEqual(await git.decisionClashes(tree, from, dir), { numbers: [], files: [], theirs: [] });
});

test("update: the Builds on the other side come from the trailers of commits that touched the files, hostile names included", async (t) => {
	const names = ["with space.txt", "tab\there.txt", "quo\"te's.txt", "ünï-códe ✓.txt", "-dash.txt", ":(top)magic.txt", "[x]*.md"];
	const all = (text: string) => Object.fromEntries(names.map((name) => [name, `${text}\n`]));
	const fx = await diverged(t, all("mine"), all("theirs"), all("base"));
	const { git, tree, put } = fx;
	put(fx.project, { "other.txt": "x\n", "xa.md": "x\n" });
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "Elsewhere\n\nLokkit-Build: b-00000000000c");
	const from = await fx.raw(fx.project, "rev-parse", "HEAD");
	const started = await git.startUpdate(tree, from);
	assert.deepEqual(started.kind === "conflict" && [...started.files].sort(), [...names].sort());
	assert.deepEqual(await git.otherBuilds(tree, from, names), ["b-00000000000b"]);
	assert.deepEqual(await git.otherBuilds(tree, from, ["[x]*.md"]), ["b-00000000000b"], "a name that reads as a pattern is only itself");
	assert.deepEqual(await git.otherBuilds(tree, from, ["xa.md"]), ["b-00000000000c"]);
	assert.deepEqual(await git.otherBuilds(tree, from, ["never.txt"]), []);
	assert.deepEqual(await git.otherBuilds(tree, from, []), []);
	assert.deepEqual(await git.otherBuilds(tree, from, ["xa.md", names[0]!], fx.from), ["b-00000000000c"], "only what the other side doesn't have");
	assert.deepEqual((await git.leftoverMarkers(tree, from)).sort(), [...names].sort());
});

test("update: ordinary commits read exactly as plain git prints them", async (t) => {
	const fx = await ready(t);
	const tree = await fx.build();
	fx.write(tree.worktree, "a.txt", "one\ntwo\n");
	fx.write(tree.worktree, "bin", "\0\u0001");
	await fx.git.commitAll(tree, "One\n");
	rmSync(join(tree.worktree, "a.txt"));
	symlinkSync("bin", join(tree.worktree, "link"));
	await fx.git.commitAll(tree, "Two\n");
	await fx.git.commitAll(tree, "Empty\n");
	for (const commit of await fx.git.commits(tree, tree.base)) {
		const plain = (await run("git", ["diff-tree", "-p", "-r", "--root", "--no-commit-id", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", commit.sha], { cwd: fx.project, env: fx.env })).stdout;
		assert.equal(commit.diff, plain);
		assert.equal(commit.unread, undefined);
	}
});

// ── A large feature's branch and folder (ADR-0050) ──

test("a feature's branch can have only a name git finds nothing under, and no branch lies below it", async (t) => {
	const { git, project, raw } = await ready(t);
	await raw(project, "branch", "taken");
	await raw(project, "branch", "below/it");
	await raw(project, "tag", "tagged");
	await raw(project, "update-ref", "refs/remotes/origin/far", "HEAD");
	for (const name of ["taken", "tagged", "below", "main", "origin/far", "HEAD"]) assert.equal(await git.nameTaken(project, name), true, name);
	for (const name of ["trip-planner", "take", "belo", "it"]) assert.equal(await git.nameTaken(project, name), false, name);
	await assert.rejects(git.nameTaken(project, "-x"), GitError);
});

test("putAside keeps every change in git's stash, where it can be got back, and leaves agent settings files as they are", async (t) => {
	const fx = await ready(t);
	const { git, project, raw, write } = fx;
	write(project, ".claude/settings.json", "{}\n");
	write(project, "gone.txt", "gone\n");
	write(project, ".gitignore", "ignored.txt\n");
	await raw(project, "add", "-A");
	await raw(project, "commit", "-q", "-m", "more");
	const tree = await git.addWorktree(project, join(fx.root, "worktrees", "g-000000000001"), "trip-planner", await raw(project, "rev-parse", "HEAD"));
	const wt = tree.worktree;
	assert.deepEqual(await git.putAside(tree, "nothing"), []);
	assert.equal(await raw(project, "stash", "list"), "");

	write(wt, "a.txt", "changed\n");
	write(wt, "new dir/né\nw *.txt", "new\n");
	write(wt, "ignored.txt", "stays\n");
	write(wt, ".claude/settings.json", "{\"mine\":1}\n");
	rmSync(join(wt, "gone.txt"));
	// A folder whose .git file was rewritten is still worked in through the recorded git directory.
	writeFileSync(join(wt, ".git"), `gitdir: ${join(fx.root, "elsewhere")}\n`);
	assert.deepEqual((await git.putAside(tree, "Lokkit: aside")).sort(), ["a.txt", "gone.txt", "new dir/né\nw *.txt"]);
	assert.deepEqual([readFileSync(join(wt, "a.txt"), "utf8"), existsSync(join(wt, "gone.txt")), existsSync(join(wt, "new dir/né\nw *.txt"))], ["one\n", true, false]);
	assert.deepEqual([readFileSync(join(wt, ".claude/settings.json"), "utf8"), readFileSync(join(wt, "ignored.txt"), "utf8")], ["{\"mine\":1}\n", "stays\n"]);
	writeFileSync(join(wt, ".git"), `gitdir: ${tree.gitDir}\n`);
	assert.match(await raw(wt, "stash", "list"), /Lokkit: aside/);
	await raw(wt, "stash", "pop", "-q");
	assert.deepEqual([readFileSync(join(wt, "a.txt"), "utf8"), existsSync(join(wt, "gone.txt")), readFileSync(join(wt, "new dir/né\nw *.txt"), "utf8")], ["changed\n", false, "new\n"]);
});

test("putAside takes a merge someone left open there, conflicted files too, and the branch stays where it was", async (t) => {
	const { git, project, raw, write, root } = await ready(t);
	const base = await raw(project, "rev-parse", "HEAD");
	const tree = await git.addWorktree(project, join(root, "worktrees", "g-000000000001"), "trip-planner", base);
	const wt = tree.worktree;
	write(wt, "a.txt", "ours\n");
	await raw(wt, "commit", "-q", "-am", "ours");
	const head = await raw(wt, "rev-parse", "HEAD");
	write(project, "a.txt", "theirs\n");
	write(project, "b.txt", "b\n");
	await raw(project, "add", "-A");
	await raw(project, "commit", "-q", "-m", "theirs");
	await assert.rejects(raw(wt, "merge", "main"));
	assert.deepEqual((await git.putAside(tree, "aside")).sort(), ["a.txt", "b.txt"]);
	assert.deepEqual([await git.mergeHead(tree), await raw(wt, "status", "--porcelain"), await raw(wt, "rev-parse", "HEAD")], [null, "", head]);
	assert.match(await raw(wt, "stash", "show", "-p", "stash@{0}"), /<<<<<<< HEAD/);
	// One with nothing changed is only forgotten.
	await raw(wt, "merge", "-q", "--no-commit", "-s", "ours", "main");
	assert.deepEqual([await git.putAside(tree, "aside"), await git.mergeHead(tree)], [[], null]);
});

test("a feature's deleted folder is made again on its branch with the git directory it had, and a merged branch goes from there", async (t) => {
	const fx = await ready(t);
	const { git, project, raw, write } = fx;
	const path = join(fx.root, "worktrees", "g-000000000001");
	const tree = await git.addWorktree(project, path, "trip-planner", await raw(project, "rev-parse", "HEAD"));
	rmSync(path, { recursive: true });
	await git.remakeWorktree(project, { ...tree, branch: "trip-planner" });
	assert.deepEqual([await git.branch(tree), await raw(path, "status", "--porcelain")], ["trip-planner", ""]);
	rmSync(path, { recursive: true });
	await assert.rejects(git.remakeWorktree(project, { worktree: path, gitDir: join(project, ".git", "worktrees", "other"), branch: "trip-planner" }), /can't be made again as it was/);
	assert.equal(existsSync(path), false, "another git directory is not kept");
	await git.remakeWorktree(project, { ...tree, branch: "trip-planner" });

	// From the feature's folder, git deletes a branch only if the feature's branch contains it, whatever main has.
	const [one, two] = [await fx.build(), await fx.build()];
	for (const [i, build] of [one, two].entries()) {
		write(build.worktree, `${i}.txt`, "x\n");
		await raw(build.worktree, "add", "-A");
		await raw(build.worktree, "commit", "-q", "-m", "work");
	}
	await raw(project, "merge", "-q", two.branch);
	const before = await snapshot(fx, project);
	assert.equal((await git.merge(tree, "trip-planner", one.branch, "Merge")).kind, "ff");
	for (const build of [one, two]) await git.removeWorktree(tree, build.worktree);
	await git.deleteBranch(tree, one.branch);
	await assert.rejects(git.deleteBranch(tree, two.branch), /not fully merged/);
	assert.equal(await raw(project, "branch", "--list", "lokkit/*", "--format=%(refname:short)"), two.branch);
	assert.deepEqual(await snapshot(fx, project), before, "the project folder is untouched");
});

test("a whole feature, invariant 4: its one commit has exactly the feature's files and both parents and moves nothing; what brought a commit in is found after a merge, a fast-forward and later commits", async (t) => {
	const fx = await diverged(t, { "mine.txt": "mine\n" }, { "theirs.txt": "theirs\n" });
	const { git, project, tree, from, head } = fx;
	assert.equal(await git.broughtBy(project, "main", head), undefined);
	assert.deepEqual(await git.startUpdate(tree, from), { kind: "merged" });
	const { commit: feature } = await git.commitAll(tree, "Bring in main");
	const commit = await git.wholeCommit(project, from, feature, "Merge feature: trips\n\nLokkit-Group: g-1\n");
	assert.deepEqual([await fx.parents(commit), await fx.raw(project, "rev-parse", `${commit}^{tree}`), await fx.raw(project, "log", "-1", "--format=%s", commit)], [[from, feature], await fx.raw(project, "rev-parse", `${feature}^{tree}`), "Merge feature: trips"]);
	assert.deepEqual([await git.branchTip(project, "main"), await git.branchTip(project, tree.branch), await fx.raw(project, "status", "--porcelain")], [from, feature, ""]);
	await fx.raw(project, "branch", "ahead", feature);
	await fx.raw(project, "merge", "-q", "--ff-only", commit);
	assert.equal(await git.broughtBy(project, "main", feature), commit);
	assert.equal(await git.broughtBy(project, "main", head), commit, "a commit further back in the feature came in with it");
	await fx.raw(project, "commit", "-q", "--allow-empty", "-m", "later");
	assert.equal(await git.broughtBy(project, "main", feature), commit);
	assert.equal(await git.broughtBy(project, "ahead", feature), feature, "a fast-forward");
	await fx.raw(project, "checkout", "-q", "ahead");
	for (const name of ["one", "two"]) await fx.raw(project, "commit", "-q", "--allow-empty", "-m", name);
	assert.equal(await git.broughtBy(project, "ahead", feature), feature, "with commits after it");
	await assert.rejects(git.wholeCommit(project, "main", feature, "x"));
});

/** Everything a read must leave as it is: HEAD, the index's own bytes, every ref, git's config and every file. */
async function everything(fx: { raw: (cwd: string, ...args: string[]) => Promise<string> }, dir: string) {
	const git = join(dir, ".git");
	return {
		head: readFileSync(join(git, "HEAD"), "utf8"), index: existsSync(join(git, "index")) ? readFileSync(join(git, "index")).toString("base64") : "", config: readFileSync(join(git, "config"), "utf8"),
		refs: await fx.raw(dir, "for-each-ref", "--format=%(refname) %(objectname) %(symref)"), git: readdirSync(git, { recursive: true }).map(String).sort(),
		files: readdirSync(dir, { recursive: true }).map(String).filter((f) => f !== ".git" && !f.startsWith(".git/")).sort().map((f) => { try { return `${f}=${readFileSync(join(dir, f), "utf8")}`; } catch { return f; } }),
	};
}

/** Reads through `read` and checks that it changed nothing. */
async function reading<T>(fx: Awaited<ReturnType<typeof ready>>, read: () => Promise<T>, dir = fx.project): Promise<T> {
	const before = await everything(fx, dir);
	const answer = await read();
	assert.deepEqual(await everything(fx, dir), before, "a read changes nothing");
	return answer;
}

/** `ready` with a bare repository beside it as `origin`, which holds main. */
async function remoted(t: TestContext) {
	const fx = await ready(t);
	const bare = join(fx.root, "origin.git");
	await fx.raw(fx.root, "init", "-q", "--bare", bare);
	await fx.raw(fx.project, "remote", "add", "origin", bare);
	await fx.raw(fx.project, "push", "-q", "-u", "origin", "main");
	let n = 0;
	const commit = async (dir = fx.project, date?: string) => {
		fx.write(dir, `c${++n}.txt`, `${n}\n`);
		await fx.raw(dir, "add", "-A");
		await run("git", ["commit", "-q", "-m", `c${n}`], { cwd: dir, env: { ...fx.env, ...(date ? { GIT_COMMITTER_DATE: date } : {}) } });
	};
	return { ...fx, bare, commit, summary: () => reading(fx, () => fx.git.summary(fx.project)), branches: (query?: string) => reading(fx, () => fx.git.branches(fx.project, query)) };
}

test("summary: the branch, the commit, every uncommitted file but ignored ones and settings, and a branch named fix/#12", async (t) => {
	const fx = await ready(t);
	const { project, raw, git, write } = fx;
	const summary = () => reading(fx, () => git.summary(project));
	const head = await raw(project, "rev-parse", "HEAD");
	assert.deepEqual(await summary(), { branch: "main", head, files: 0 });

	write(project, ".gitignore", "*.log\n");
	write(project, "seen.log", "ignored\n");
	write(project, "a.txt", "edited\n");
	write(project, "sub/new one.txt", "new\n");
	write(project, "sub/line\nbreak", "new\n");
	write(project, "staged.txt", "staged\n");
	await raw(project, "add", "staged.txt");
	write(project, ".claude/settings.json", "{}\n");
	write(project, ".codex/config.toml", "x\n");
	assert.deepEqual(await summary(), { branch: "main", head, files: 5 }, ".gitignore, a.txt, staged.txt and the two new files in sub");

	await raw(project, "switch", "-q", "-c", "fix/#12");
	assert.equal((await summary())?.branch, "fix/#12");
	await raw(project, "switch", "-q", "--detach");
	assert.deepEqual(await summary(), { branch: null, head, files: 5 });
	await raw(project, "switch", "-q", "-c", "(detached)");
	assert.equal((await summary())?.branch, "(detached)", "a real branch of that name");

	// Below the top folder, outside a repository, and before the first commit.
	assert.equal(await git.summary(join(project, "sub")), undefined);
	assert.equal(await git.branches(join(project, "sub")), undefined);
	assert.equal(await git.summary(fx.home), undefined);
	assert.equal(await git.branches(fx.home), undefined);
	const fresh = join(fx.root, "fresh");
	mkdirSync(fresh);
	await raw(fresh, "init", "-q");
	write(fresh, "x", "x");
	assert.deepEqual(await git.summary(fresh), { branch: "main", head: null, files: 1 });
});

test("summary: 5,000 uncommitted files are counted exactly, and a list too long to read says more, never an error", async (t) => {
	const fx = await ready(t);
	for (let i = 0; i < 5000; i++) writeFileSync(join(fx.project, `n${i}`), "");
	assert.equal((await fx.git.summary(fx.project))?.files, 5000);
	const long = "d".repeat(200);
	mkdirSync(join(fx.project, long, long, long, long), { recursive: true });
	for (let i = 0; i < 5000; i++) writeFileSync(join(fx.project, long, long, long, long, `n${i}`), "");
	const summary = await fx.git.summary(fx.project);
	assert.equal(summary?.branch, "main");
	assert.ok(summary!.files > MAX_UNCOMMITTED);
});

test("summary: a merge, rebase, cherry-pick or revert under way, with the branch a rebase moves", async (t) => {
	const fx = await ready(t);
	const { project, raw, write } = fx;
	const summary = async () => { const { branch, busy, files } = (await reading(fx, () => fx.git.summary(project)))!; return { branch, busy, files }; };
	const failing = (...args: string[]) => assert.rejects(raw(project, ...args));
	const save = async (text: string) => { write(project, "a.txt", text); await raw(project, "commit", "-qam", text.trim()); };
	await raw(project, "switch", "-q", "-c", "fix/#12");
	await save("theirs\n");
	await save("theirs again\n");
	await raw(project, "switch", "-q", "main");
	await save("ours\n");

	await failing("merge", "fix/#12");
	assert.deepEqual(await summary(), { branch: "main", busy: "merge", files: 1 }, "a conflicted file counts once");
	await raw(project, "merge", "--abort");
	await failing("cherry-pick", "main..fix/#12");
	assert.deepEqual(await summary(), { branch: "main", busy: "cherry-pick", files: 1 });
	// The pick is committed by hand, and the next one hasn't started.
	write(project, "a.txt", "by hand\n");
	await raw(project, "commit", "-qam", "by hand");
	assert.deepEqual(await summary(), { branch: "main", busy: "cherry-pick", files: 0 });
	await raw(project, "cherry-pick", "--quit");
	await save("once more\n");
	await failing("revert", "--no-edit", "HEAD~1");
	assert.deepEqual(await summary(), { branch: "main", busy: "revert", files: 1 });
	await raw(project, "revert", "--abort");
	await raw(project, "switch", "-q", "fix/#12");
	for (const how of ["--merge", "--apply"]) {
		await failing("rebase", how, "main");
		assert.equal(await fx.git.branch(project), null);
		assert.deepEqual(await summary(), { branch: "fix/#12", busy: "rebase", files: 1 }, how);
		await raw(project, "rebase", "--abort");
	}
	assert.deepEqual(await summary(), { branch: "fix/#12", busy: undefined, files: 0 });
});

test("summary: what there is to push and pull, on the branch's own upstream, else origin, else the only remote", async (t) => {
	const fx = await remoted(t);
	const { project, raw, commit, summary } = fx;
	const counts = async () => { const { ahead, behind, remote } = (await summary())!; return [remote, ahead, behind]; };
	const origin = { name: "origin", word: "origin" };
	assert.deepEqual(await counts(), [origin, 0, 0]);
	await commit();
	await commit();
	assert.deepEqual(await counts(), [origin, 2, 0]);
	await raw(project, "push", "-q");
	await raw(project, "reset", "-q", "--hard", "HEAD~2");
	await commit();
	assert.deepEqual(await counts(), [origin, 1, 2]);

	// Not there yet; there under its own name with no upstream; and an upstream that is a local branch.
	await raw(project, "switch", "-q", "-c", "fix/#12");
	assert.deepEqual(await counts(), [origin, undefined, undefined]);
	await raw(project, "push", "-q", "origin", "fix/#12");
	await commit();
	assert.deepEqual(await counts(), [origin, 1, 0]);
	await raw(project, "switch", "-q", "-c", "local", "--track", "main");
	assert.deepEqual(await counts(), [origin, undefined, undefined], "main here isn't a remote");
	// An upstream whose branch is gone.
	await raw(project, "switch", "-q", "main");
	await raw(project, "update-ref", "-d", "refs/remotes/origin/main");
	assert.deepEqual(await counts(), [origin, undefined, undefined]);

	// Two remotes: the one it follows, under another name there. One that isn't origin, alone. Two and neither is origin.
	const other = join(fx.root, "other.git");
	await raw(fx.root, "init", "-q", "--bare", other);
	await raw(project, "remote", "add", "fork", other);
	assert.deepEqual((await counts())[0], origin);
	await raw(project, "push", "-q", "-u", "fork", "main:theirs");
	await commit();
	assert.deepEqual(await counts(), [{ name: "fork", word: "fork" }, 1, 0]);
	await raw(project, "switch", "-q", "--detach");
	assert.deepEqual(await counts(), [origin, undefined, undefined]);
	await raw(project, "remote", "remove", "origin");
	assert.deepEqual((await counts())[0], { name: "fork", word: "fork" });
	await raw(project, "remote", "rename", "fork", "one");
	await raw(project, "remote", "add", "two", other);
	assert.deepEqual(await counts(), [undefined, undefined, undefined]);
});

test("a remote is called GitHub by its host alone, and its address, which can hold a token, is in no answer", async (t) => {
	const fx = await remoted(t);
	const { project, raw } = fx;
	const secret = "ghp_sEcReT";
	for (const [address, word] of [
		[`https://${secret}@github.com/a/b.git`, "GitHub"], [`https://me:${secret}@GitHub.com:443/a/b`, "GitHub"], ["git@github.com:a/b.git", "GitHub"], ["ssh://git@github.com:22/a/b", "GitHub"], ["github.com:a/b", "GitHub"], ["gh:a/b", "GitHub"],
		[`https://github.com:${secret}@evil.example/a`, "origin"], [`https://${secret}@gitlab.com/github.com/b`, "origin"], ["git@github.com.evil.example:a/b", "origin"], ["/github.com/a", "origin"], ["../github.com:a", "origin"], [`https://notgithub.com/${secret}`, "origin"],
	] as const) {
		await raw(project, "config", "remote.origin.url", address);
		await raw(project, "config", "url.https://github.com/.insteadOf", "gh:");
		const answers = [await fx.summary(), await fx.branches()];
		assert.equal((answers[0] as { remote?: { word: string } }).remote?.word, word, address);
		assert.doesNotMatch(JSON.stringify(answers), new RegExp(secret));
		assert.doesNotMatch(JSON.stringify(answers), /https?:|\.git/);
	}
	// A branch that names an address in place of a remote.
	await raw(project, "config", "branch.main.remote", `https://${secret}@github.com/a/b`);
	const summary = await fx.summary();
	assert.deepEqual([summary?.remote?.name, JSON.stringify(summary).includes(secret)], ["origin", false]);
});

test("branches: the three groups in their order, with counts, other worktrees and without Lokkit's own", async (t) => {
	const fx = await remoted(t);
	const { project, raw, commit } = fx;
	const names = (list: BranchList | undefined) => Object.fromEntries((["recent", "remote", "merged"] as const).map((group) => [group, list![group].rows.map((row) => row.name)]));
	const make = async (name: string, commits: number, date: string) => {
		await raw(project, "switch", "-q", "-c", name, "main");
		for (let i = 0; i < commits; i++) await commit(project, date);
	};
	await make("older", 2, "2026-12-01T10:00:00Z");
	await make("fix/#12", 1, "2026-12-20T10:00:00Z");
	await make("lokkit/b-000000000001", 1, "2026-12-21T10:00:00Z");
	await make("away", 3, "2026-12-10T10:00:00Z");
	await make("gone-in", 0, "");
	for (const name of ["tide", "lokkit/b-000000000002"]) await raw(project, "push", "-q", "origin", `away:refs/heads/${name}`);
	await raw(project, "push", "-q", "origin", "older");
	await raw(project, "switch", "-q", "older");
	const folder = join(fx.root, "other\nfolder");
	await raw(project, "worktree", "add", "-q", folder, "away");

	const list = await fx.branches();
	assert.equal(list?.base, "main");
	assert.deepEqual(names(list), { recent: ["older", "main", "fix/#12", "away"], remote: ["tide"], merged: ["gone-in"] });
	assert.deepEqual(list!.recent.rows.map(({ ahead, current, worktree }) => [ahead, current, worktree]), [[2, true, undefined], [0, undefined, undefined], [1, undefined, undefined], [3, undefined, folder]]);
	assert.equal(list!.recent.rows[2]!.at, "2026-12-20T10:00:00.000Z");
	assert.deepEqual(list!.remote, { rows: [{ name: "tide", at: "2026-12-10T10:00:00.000Z", ahead: 3 }], total: 1 });

	// A search, in any case, never as a pattern or an option.
	assert.deepEqual(names(await fx.branches("  TID ")), { recent: [], remote: ["tide"], merged: [] });
	assert.deepEqual(names(await fx.branches("#1")), { recent: ["fix/#12"], remote: [], merged: [] });
	for (const nothing of ["*", "--all", "lokkit", ".*"]) assert.deepEqual(names(await fx.branches(nothing)), { recent: [], remote: [], merged: [] }, nothing);

	// The default branch is what the remote's HEAD points to, also when it is only there.
	await raw(project, "push", "-q", "origin", "main:trunk");
	await raw(project, "remote", "set-head", "origin", "trunk");
	const trunk = await fx.branches();
	assert.equal(trunk?.base, "trunk");
	assert.deepEqual(names(trunk), { recent: ["older", "fix/#12", "away"], remote: ["trunk", "tide"].sort((a, b) => (a === "trunk" ? -1 : b === "trunk" ? 1 : 0)), merged: ["gone-in", "main"] });
	// Detached, and with no default branch at all: no counts and nothing merged.
	await raw(project, "remote", "set-head", "origin", "--delete");
	await raw(project, "switch", "-q", "--detach");
	await raw(project, "branch", "-m", "main", "plain");
	const none = await fx.branches();
	assert.equal(none?.base, undefined);
	assert.deepEqual(none!.merged, { rows: [], total: 0 });
	assert.equal([...none!.recent.rows, ...none!.remote.rows].some((row) => row.ahead !== undefined || row.current), false);
	await raw(project, "branch", "-m", "plain", "master");
	assert.equal((await fx.branches())?.base, "master");
	// No remote.
	await raw(project, "remote", "remove", "origin");
	assert.deepEqual((await fx.branches())!.remote, { rows: [], total: 0 });
	assert.equal((await fx.summary())!.remote, undefined);
});

test("branches: 500 local and 500 remote ones answer in under a second, 50 rows a group with the total", async (t) => {
	const fx = await remoted(t);
	const { project } = fx;
	const env = fx.env;
	// One commit each, made in one go.
	const input = Array.from({ length: 1000 }, (_, i) => {
		const ref = i < 500 ? `refs/heads/local-${i}` : `refs/remotes/origin/far-${i}`;
		return `commit ${ref}\ncommitter T <t@example.invalid> ${1790000000 + i} +0000\ndata 1\nx\nfrom refs/heads/main^0\nM 100644 inline f${i}\ndata 1\nx\n\n`;
	}).join("");
	const child = run("git", ["fast-import", "--quiet"], { cwd: project, env });
	child.child.stdin!.end(input);
	await child;
	await fx.git.branches(project);
	const from = performance.now();
	const list = await fx.git.branches(project);
	const took = performance.now() - from;
	assert.ok(took < 1000, `took ${Math.round(took)} ms`);
	assert.deepEqual([list!.recent.rows.length, list!.recent.total, list!.remote.rows.length, list!.remote.total], [MAX_BRANCH_ROWS, 501, MAX_BRANCH_ROWS, 500]);
	assert.deepEqual(list!.recent.rows.slice(0, 2).map((row) => row.name), ["main", "local-499"]);
	assert.ok(list!.recent.rows.slice(1).every((row) => row.ahead === 1));
	// With its answer about a typed name, also for a name past the first 50.
	const typing = performance.now();
	const one = await fx.git.branches(project, "local-1");
	assert.ok(performance.now() - typing < 1000);
	assert.deepEqual([one!.recent.rows[0]!.name, one!.recent.rows[1]!.name, one!.recent.total, one!.create], ["local-1", "local-199", 111, undefined]);
	assert.deepEqual((await fx.git.branches(project, "local"))!.create, { name: "local" });
});

for (const packed of [false, true]) test(`branches: whether the typed name can be created, and why not, with ${packed ? "packed" : "loose"} refs`, async (t) => {
	const fx = await remoted(t);
	const { project, raw } = fx;
	for (const name of ["Tide-Chart", "harbor/notes", "a-main", "Größe", "lokkit/b-000000000001"]) await raw(project, "branch", name);
	await raw(project, "push", "-q", "origin", "main:refs/heads/far/away", "main:refs/heads/Map", "main:refs/heads/lokkit/b-000000000002");
	if (packed) await raw(project, "pack-refs", "--all");
	const create = async (typed: string) => (await fx.branches(typed))!.create;
	const can = (name: string) => ({ name }), not = (refused: string) => ({ refused });
	const taken = (name: string) => not(`There is already a branch named ${name}.`);
	const inside = (name: string, mine: string) => not(`There is already a branch named ${name}, so git can't have ${mine} too.`);

	for (const [typed, answer] of [
		["", undefined], ["   ", undefined], ["tide", can("tide")], ["  tide  chart 2 ", can("tide-chart-2")], ["fix/#12", can("fix/#12")], ["größer", can("größer")],
		// A branch's exact name, here or on the remote.
		["main", undefined], [" Tide-Chart ", undefined], ["far/away", undefined], ["harbor/notes", undefined],
		// Only upper and lower case, or how an accent is written, differ.
		["tide chart", taken("Tide-Chart")], ["TIDE-CHART", taken("Tide-Chart")], ["Main", taken("main")], ["map", taken("Map")], ["gro\u0308\u00dfe", taken("Größe")],
		["harbor", inside("harbor/notes", "harbor")], ["Harbor", inside("harbor/notes", "Harbor")], ["main/new", inside("main", "main/new")], ["far", inside("far/away", "far")], ["map/a/b", inside("Map", "map/a/b")],
		...["-x", "a..b", "a/", "/a", "a.lock", "a~1", "a^", "a:b", "a?", "*", "[a", "a\\b", "@", "a@{1}", ".a", "a//b", "HEAD"].map((bad) => [bad, not("That isn't a name git accepts.")] as const),
		...["lokkit", "lokkit/", "lokkit/x", "Lokkit/x", "lokkit/b-000000000001", "lokkit/b-000000000002"].map((own) => [own, not("Lokkit keeps names that start with lokkit/ for itself.")] as const),
		["lokkit-notes", can("lokkit-notes")],
	] as const) assert.deepEqual(await create(typed), answer, JSON.stringify(typed));

	// The branch of exactly that name is the first of its group; without one the order is as before.
	await raw(project, "branch", "notes");
	assert.deepEqual((await fx.branches("notes"))!.merged.rows.map((row) => row.name), ["notes", "harbor/notes"]);
	await raw(project, "switch", "-q", "a-main");
	assert.deepEqual((await fx.branches("main"))!.recent.rows.map((row) => row.name), ["main", "a-main"]);
	assert.deepEqual((await fx.branches("mai"))!.recent.rows.map((row) => row.name), ["a-main", "main"]);

	// git agrees with each name that can be created.
	for (const name of ["tide", "tide-chart-2", "fix/#12", "größer", "lokkit-notes"]) await raw(project, "branch", name);
});

test("summary and branches never run Apple's git without its tools", async (t) => {
	const fx = await ready(t);
	const git = fx.trap(join(fx.root, "apple", "git"));
	const select = join(fx.root, "apple", "xcode-select");
	fx.write(join(fx.root, "apple"), "xcode-select", "#!/bin/sh\nexit 2\n");
	chmodSync(select, 0o755);
	const bare = new Git({ PATH: dirname(git), HOME: fx.home }, { apple: { git, select } });
	assert.deepEqual([await bare.summary(fx.project), await bare.branches(fx.project)], [undefined, undefined]);
	assert.equal(existsSync(fx.marker), false, "Apple's git never ran");
	assert.equal(await new Git({ PATH: join(fx.root, "nowhere"), HOME: fx.home }).summary(fx.project), undefined);
});

// ── The check of a remote (ADR-0051) ──

/** The wrapper's place in these tests: it runs git as it is, and keeps what it was asked to start. */
function wrapping() {
	const started: { bin: string; args: readonly string[] }[] = [];
	return { started, wrap: (bin: string, args: readonly string[]) => { started.push({ bin, args }); return { command: bin, args: [...args] }; } };
}

/** `remoted`, with a Git that may fetch, and `local`: everything but refs/remotes and the objects. */
async function fetching(t: TestContext, options: { fetchTimeoutMs?: number; path?: string } = {}) {
	const fx = await remoted(t);
	const { started, wrap } = wrapping();
	const git = new Git({ PATH: options.path ? `${options.path}:${process.env.PATH}` : process.env.PATH, HOME: fx.home, SSH_ASKPASS: "/never", DISPLAY: ":0" }, { wrap, ...(options.fetchTimeoutMs ? { fetchTimeoutMs: options.fetchTimeoutMs } : {}) });
	const other = join(fx.root, "other");
	await fx.raw(fx.root, "clone", "-q", fx.bare, other);
	const local = async () => {
		const { refs, git: _, ...rest } = await everything(fx, fx.project);
		return { ...rest, refs: refs.split("\n").filter((line) => !line.startsWith("refs/remotes/")), fetched: existsSync(join(fx.project, ".git", "FETCH_HEAD")) };
	};
	const remotes = async () => (await fx.raw(fx.project, "for-each-ref", "--format=%(refname:lstrip=3) %(objectname)", "refs/remotes/origin")).split("\n").filter((line) => line && !line.startsWith("HEAD ")).sort();
	const heads = async () => (await fx.raw(fx.bare, "for-each-ref", "--format=%(refname:lstrip=2) %(objectname)", "refs/heads")).split("\n").filter(Boolean).sort();
	return { ...fx, git, started, other, local, remotes, heads };
}

const running = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (done: () => boolean, what: string) => {
	for (let i = 0; i < 2000; i++) {
		if (done()) return;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	assert.fail(`timed out waiting for ${what}`);
};

test("fetch: new, moved and deleted branches come in, and nothing else in the repository changes", async (t) => {
	const fx = await fetching(t);
	const { project, raw, other, git, remotes, heads, local } = fx;
	await raw(project, "push", "-q", "origin", "main:going");
	await raw(project, "branch", "mine");
	await raw(project, "tag", "local-tag");
	fx.write(project, "a.txt", "uncommitted\n");
	await fx.commit(other);
	await raw(other, "tag", "their-tag");
	await raw(other, "push", "-q", "--tags", "origin", "HEAD:main", "HEAD:fix/#12", ":going");
	for (const [key, value] of [["remote.origin.pruneTags", "true"], ["fetch.pruneTags", "true"], ["remote.origin.tagOpt", "--tags"], ["fetch.recurseSubmodules", "true"]]) await raw(project, "config", key!, value!);
	const before = await local();
	await git.fetch(project, "origin");
	assert.deepEqual(await remotes(), await heads());
	assert.deepEqual((await remotes()).map((line) => line.split(" ")[0]), ["fix/#12", "main"]);
	assert.deepEqual(await local(), before, "branches, tags, HEAD, index, config and files are as they were");
	assert.deepEqual([(await git.summary(project))?.behind, (await git.summary(project))?.ahead], [1, 0]);
	const { bin, args } = fx.started[0]!;
	assert.ok(bin.startsWith("/") && bin.endsWith("/git"), "git's absolute path");
	assert.equal(args.slice(args.indexOf("fetch")).join(" "), "fetch --quiet --prune --no-prune-tags --no-tags --no-auto-maintenance --no-write-fetch-head --recurse-submodules=no -- origin");
	assert.ok(args.includes("core.hooksPath=/dev/null"));
});

test("invariant 2: without the sandbox rule, and for a remote whose settings could write a local branch, fetch refuses before git starts", async (t) => {
	const fx = await fetching(t);
	const { project, raw, git, bare, local } = fx;
	await raw(project, "branch", "unpushed");
	await raw(project, "remote", "add", "mirror", bare);
	await raw(project, "config", "remote.mirror.fetch", "+refs/heads/*:refs/heads/*");
	const before = await local();
	await assert.rejects(new Git({ PATH: process.env.PATH, HOME: fx.home }).fetch(project, "origin"), /needs Lokkit's sandbox rule/);
	const refuses = async (name: string, why: RegExp) => {
		await assert.rejects(git.fetch(project, name), (error: unknown) => error instanceof GitError && why.test(error.message));
		assert.deepEqual(fx.started, [], "git never started");
	};
	await refuses("mirror", /outside refs\/remotes/);
	for (const spec of ["+refs/*:refs/*", "refs/heads/main:refs/heads/main", "refs/heads/main", "refs/tags/*:refs/tags/*", "+refs/heads/*:refs/remotesx/*", ":"]) {
		await raw(project, "config", "remote.mirror.fetch", spec);
		await refuses("mirror", /outside refs\/remotes/);
	}
	// One good setting beside a bad one, and none at all.
	await raw(project, "config", "--add", "remote.origin.fetch", "+refs/heads/x:refs/heads/x");
	await refuses("origin", /outside refs\/remotes/);
	await raw(project, "config", "--unset-all", "remote.origin.fetch");
	await refuses("origin", /outside refs\/remotes/);
	// Settings that write to refs/remotes, but under a name that git takes for a group with the mirror in it.
	await raw(project, "config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
	await raw(project, "config", "remote.mirror.fetch", "+refs/heads/*:refs/heads/*");
	await raw(project, "config", "remotes.origin", "mirror origin");
	await refuses("origin", /also a group's/);
	for (const name of ["nowhere", "", "--upload-pack=x", bare]) await refuses(name, /no such remote/);
	await raw(project, "config", "--unset", "remotes.origin");
	await raw(project, "config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
	assert.deepEqual(await local(), before);
	// Leaving branches out writes nothing.
	await raw(project, "config", "--add", "remote.origin.fetch", "^refs/heads/not-this");
	await git.fetch(project, "origin");
	assert.equal(fx.started.length, 1);
});

test("fetch: SSH gets BatchMode=yes after the user's own arguments, or as plain ssh, and nothing can ask", async (t) => {
	const bin = join(realpathSync(mkdtempSync(join(tmpdir(), "lokkit-ssh-"))), "bin");
	t.after(() => rmSync(dirname(bin), { recursive: true, force: true }));
	const fx = await fetching(t, { path: bin });
	const { project, raw, git, bare, root } = fx;
	const said = join(root, "said");
	/** Stands in for SSH: it keeps its arguments and what could ask, and serves the local repository. No network. */
	const fake = (path: string) => {
		fx.write(dirname(path), path.slice(dirname(path).length + 1), `#!/bin/sh\nfor a in "$@"; do echo "$a"; done > '${said}'\necho "askpass=[$GIT_ASKPASS] prompt=[$GIT_TERMINAL_PROMPT]" >> '${said}'\nexec git upload-pack '${bare}'\n`);
		chmodSync(path, 0o755);
	};
	fake(join(bin, "ssh"));
	fake(join(root, "my ssh"));
	await raw(project, "config", "remote.origin.url", "git@example.invalid:x.git");
	await raw(project, "config", "ssh.variant", "ssh");
	const lines = () => readFileSync(said, "utf8").trim().split("\n");
	await git.fetch(project, "origin");
	assert.deepEqual(lines().slice(0, 2), ["-o", "BatchMode=yes"]);
	assert.equal(lines().at(-1), "askpass=[] prompt=[0]");
	assert.ok(fx.started[0]!.args.includes("credential.interactive=false"));
	await raw(project, "config", "core.sshCommand", `'${join(root, "my ssh")}' -i 'a key'`);
	await git.fetch(project, "origin");
	assert.deepEqual(lines().slice(0, 4), ["-i", "a key", "-o", "BatchMode=yes"]);
});

test("fetch: a failure carries no address, and nothing git said", async (t) => {
	const fx = await fetching(t);
	await fx.raw(fx.project, "config", "remote.origin.url", join(fx.root, "ghp_sEcReT", "gone.git"));
	await assert.rejects(fx.git.fetch(fx.project, "origin"), (error: unknown) => error instanceof GitError && error.message === "git fetch failed: exit 128" && error.stderr === "" && !/sEcReT/.test(JSON.stringify([error, error.stack])));
});

test("fetch: Cancel, the time limit and a fetch that ends each leave no process behind", async (t) => {
	const hang = async (options: { fetchTimeoutMs?: number }) => {
		const fx = await fetching(t, options);
		const pids = join(fx.root, "pids");
		// The other side of a fetch: it starts a helper of its own that ignores a polite end, and never answers.
		fx.write(fx.root, "hang", `#!/bin/sh\n(trap '' TERM HUP; echo $$ > '${pids}.tmp'; while :; do sleep 0.1; done) &\necho $! >> '${pids}'\necho $$ >> '${pids}'\nwait\n`);
		chmodSync(join(fx.root, "hang"), 0o755);
		await fx.raw(fx.project, "config", "remote.origin.uploadpack", `'${join(fx.root, "hang")}'`);
		const read = () => (existsSync(pids) ? readFileSync(pids, "utf8").trim().split("\n").map(Number) : []);
		return { ...fx, read, started: () => until(() => read().length === 2, "the helper") };
	};
	const gone = (pids: number[]) => assert.deepEqual([pids.length, pids.filter(running)], [2, []]);
	await Promise.all([(async () => {
		const fx = await hang({});
		const before = await fx.local();
		const cancel = new AbortController();
		const fetch = assert.rejects(fx.git.fetch(fx.project, "origin", cancel.signal), /was canceled/);
		await fx.started();
		assert.equal(fx.read().every(running), true);
		cancel.abort();
		await fetch;
		gone(fx.read());
		assert.deepEqual(await fx.local(), before);
		await assert.rejects(fx.git.fetch(fx.project, "origin", cancel.signal), /was canceled/, "canceled before it began");
	})(), (async () => {
		const fx = await hang({ fetchTimeoutMs: 5000 });
		const fetch = assert.rejects(fx.git.fetch(fx.project, "origin"), /took longer than 5 seconds/);
		await fx.started();
		await fetch;
		gone(fx.read());
	})(), (async () => {
		// It answers, and leaves a helper behind.
		const fx = await fetching(t);
		const pid = join(fx.root, "pid");
		fx.write(fx.root, "leaves", `#!/bin/sh\nsleep 60 >/dev/null 2>&1 </dev/null &\necho $! > '${pid}'\nexec git-upload-pack "$@"\n`);
		chmodSync(join(fx.root, "leaves"), 0o755);
		await fx.raw(fx.project, "config", "remote.origin.uploadpack", `'${join(fx.root, "leaves")}'`);
		await fx.git.fetch(fx.project, "origin");
		assert.equal(running(Number(readFileSync(pid, "utf8"))), false);
	})()]);
});

// --- a switch of the project folder (ADR-0053) ---

/** Everything a look may not change: every ref, the index's own bytes, HEAD, and every file with its content, mode and time. */
function untouched(dir: string) {
	const git = join(dir, ".git");
	const every = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
		const path = join(folder, entry.name);
		if (path === git) return [];
		const stat = lstatSync(path);
		return entry.isDirectory() ? [path, ...every(path)] : [`${path} ${stat.mode} ${stat.mtimeMs} ${entry.isSymbolicLink() ? readlinkSync(path) : readFileSync(path, "base64")}`];
	});
	const refs = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? refs(join(folder, entry.name)) : [`${entry.name} ${readFileSync(join(folder, entry.name), "utf8")}`]);
	return { files: every(dir), refs: refs(join(git, "refs")), packed: existsSync(join(git, "packed-refs")) && readFileSync(join(git, "packed-refs"), "utf8"), head: readFileSync(join(git, "HEAD"), "utf8"), index: readFileSync(join(git, "index"), "base64") };
}

/** A commit on a new branch `name` off main with these files, null for one it doesn't have. Leaves main checked out. */
async function sideBranch(fx: Awaited<ReturnType<typeof ready>>, name: string, files: Record<string, string | null>): Promise<string> {
	await fx.raw(fx.project, "switch", "-q", "-c", name, "main");
	for (const [path, text] of Object.entries(files)) {
		if (text === null) await fx.raw(fx.project, "rm", "-rqf", "--", path);
		else {
			fx.write(fx.project, path, text);
			await fx.raw(fx.project, "add", "-f", "--", path);
		}
	}
	await fx.raw(fx.project, "commit", "-q", "--allow-empty", "-m", name);
	await fx.raw(fx.project, "switch", "-q", "main");
	return fx.raw(fx.project, "rev-parse", name);
}

/** A branch off main with 10,000 more files, made without writing them to the folder. */
async function manyFiles(fx: Awaited<ReturnType<typeof ready>>, name: string): Promise<void> {
	const files = Array.from({ length: 10_000 }, (_, i) => `M 100644 inline src/part-${i % 200}/file-${i}.txt\ndata ${String(i).length + 1}\n${i}\n`);
	const done = run("git", ["fast-import", "--quiet"], { cwd: fx.project, env: fx.env });
	done.child.stdin!.end(`commit refs/heads/${name}\ncommitter T <t@example.invalid> 1700000000 +0000\ndata 5\nmany\nfrom refs/heads/main^0\n${files.join("")}\n`);
	await done;
}

/** What is in the way, after checking that the look changed nothing. */
async function wayOf(fx: Awaited<ReturnType<typeof ready>>, to: string) {
	const before = untouched(fx.project);
	const found = await fx.git.inTheWay(fx.project, to);
	const changes = await fx.git.changesOf(fx.project, found.files);
	assert.deepEqual(untouched(fx.project), before, "the look changed something");
	return { ...found, changes };
}

test("in the way, invariant 4: edited, staged, new, deleted and ignored files the other branch would touch, also with its own content; the others come along", async (t) => {
	const fx = await ready(t);
	const base = Object.fromEntries(["edited.txt", "same.txt", "staged.txt", "deleted.txt", "gone.txt", "removed-there.txt", "clean.txt", "mine.txt"].map((name) => [name, `${name} base\n`]));
	for (const [name, text] of Object.entries(base)) fx.write(fx.project, name, text);
	fx.write(fx.project, ".gitignore", ".env\n*.log\n");
	symlinkSync("clean.txt", join(fx.project, "link"));
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "files");
	await fx.raw(fx.project, "switch", "-q", "-c", "links");
	rmSync(join(fx.project, "link"));
	symlinkSync("theirs", join(fx.project, "link"));
	await fx.raw(fx.project, "commit", "-qam", "link");
	await fx.raw(fx.project, "switch", "-q", "main");
	const to = await sideBranch(fx, "other", {
		...Object.fromEntries(["edited.txt", "same.txt", "staged.txt", "deleted.txt", "gone.txt", "clean.txt"].map((name) => [name, "theirs\n"])),
		"removed-there.txt": null, "new.txt": "theirs\n", "new-same.txt": "theirs\n", ".env": "THEIRS=1\n", "-dash": "theirs\n", "-": "theirs\n", "line\nbreak.txt": "theirs\n", ".claude/settings.json": "{}\n",
	});
	assert.deepEqual(await wayOf(fx, to), { files: [], others: 0, changes: [] }, "a clean folder has nothing in the way");

	fx.write(fx.project, "edited.txt", "mine\n");
	fx.write(fx.project, "same.txt", "theirs\n");
	fx.write(fx.project, "staged.txt", "theirs\n");
	await fx.raw(fx.project, "add", "staged.txt");
	rmSync(join(fx.project, "deleted.txt"));
	await fx.raw(fx.project, "rm", "-q", "gone.txt");
	fx.write(fx.project, "removed-there.txt", "mine\n");
	for (const name of ["new.txt", "-dash", "-", "line\nbreak.txt"]) fx.write(fx.project, name, "mine\n");
	fx.write(fx.project, "new-same.txt", "theirs\n");
	fx.write(fx.project, ".env", "SECRET=1\n");
	fx.write(fx.project, ".claude/settings.json", "{\"mine\":1}\n");
	// These come along: the other branch has them as main does, or not at all.
	fx.write(fx.project, "mine.txt", "mine\n");
	fx.write(fx.project, "only-here.txt", "mine\n");
	fx.write(fx.project, "debug.log", "ignored, and not theirs\n");
	const { files, others, changes } = await wayOf(fx, to);
	assert.deepEqual(files, [
		"-", "-dash", ".claude/settings.json", ".env", "deleted.txt", "edited.txt", "gone.txt", "line\nbreak.txt", "new-same.txt", "new.txt", "removed-there.txt", "same.txt", "staged.txt",
	].map((path) => ({ path, ...(path === ".env" ? { kept: "ignored" } : path === ".claude/settings.json" ? { kept: "settings" } : {}) })));
	assert.equal(others, 2);

	const by = Object.fromEntries(changes.map((change) => [change.path, change]));
	assert.deepEqual(by["edited.txt"], { path: "edited.txt", diff: "@@ -1 +1 @@\n-edited.txt base\n+mine" });
	assert.deepEqual(by["deleted.txt"], { path: "deleted.txt", diff: "@@ -1 +0,0 @@\n-deleted.txt base" });
	assert.deepEqual(by["staged.txt"], { path: "staged.txt", diff: "@@ -1 +1 @@\n-staged.txt base\n+theirs" });
	for (const path of ["new.txt", "-dash", "-", "line\nbreak.txt"]) assert.deepEqual(by[path], { path, diff: "@@ -0,0 +1 @@\n+mine" }, path);
	assert.ok(!JSON.stringify(changes).includes("SECRET") && !JSON.stringify(changes).includes("{\\\"mine"), "nothing of an ignored or settings file is read");

	// A link: its target counts, never what it points at.
	rmSync(join(fx.project, "link"));
	symlinkSync("mine", join(fx.project, "link"));
	const link = await wayOf(fx, await fx.raw(fx.project, "rev-parse", "links"));
	assert.deepEqual(link.files, [{ path: "link" }]);
	assert.match(link.changes[0]!.diff!, /^-clean\.txt$[^]*^\+mine$/m);
});

test("in the way: a folder where the other branch has a file, and a file or link where it has a folder, each by its own path", async (t) => {
	const fx = await ready(t);
	fx.write(fx.project, ".gitignore", "*.log\n");
	fx.write(fx.project, "docs/kept.md", "base\n");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "docs");
	const file = await sideBranch(fx, "as-file", { docs: null, notes: "a file\n" });
	const folder = await sideBranch(fx, "as-folder", { "place/in/it.txt": "theirs\n", "linked/x.txt": "theirs\n", "locked/x.txt": "theirs\n", "app.log/x.txt": "theirs\n" });
	const asDocs = await (async () => {
		await fx.raw(fx.project, "switch", "-q", "as-file");
		fx.write(fx.project, "docs", "a file\n");
		await fx.raw(fx.project, "add", "-A");
		await fx.raw(fx.project, "commit", "-q", "-m", "docs is a file");
		await fx.raw(fx.project, "switch", "-q", "main");
		return fx.raw(fx.project, "rev-parse", "as-file");
	})();

	for (const name of ["notes/new.txt", "notes/deep/a.log", "docs/new.md", "docs/staged.md", "docs/x.log", "elsewhere.txt"]) fx.write(fx.project, name, "mine\n");
	await fx.raw(fx.project, "add", "docs/staged.md");
	assert.deepEqual((await wayOf(fx, file)).files, [{ path: "notes/deep/a.log", kept: "ignored" }, { path: "notes/new.txt" }]);
	const all = await wayOf(fx, asDocs);
	assert.deepEqual(all.files, [
		{ path: "docs/new.md" }, { path: "docs/staged.md" }, { path: "docs/x.log", kept: "ignored" }, { path: "notes/deep/a.log", kept: "ignored" }, { path: "notes/new.txt" },
	], "a clean committed file in that folder isn't in the way");
	assert.equal(all.others, 1);

	fx.write(fx.project, "place", "mine\n");
	fx.write(fx.project, "app.log", "mine\n");
	mkdirSync(join(fx.root, "outside"));
	fx.write(fx.root, "outside/x.txt", "outside\n");
	symlinkSync(join(fx.root, "outside"), join(fx.project, "linked"));
	mkdirSync(join(fx.project, "locked"));
	assert.deepEqual((await wayOf(fx, folder)).files, [{ path: "app.log", kept: "ignored" }, { path: "linked" }, { path: "place" }], "an empty folder isn't in the way");
});

test("in the way: a committed file replaced by a folder counts with what is in it", async (t) => {
	const fx = await ready(t);
	const to = await sideBranch(fx, "other", { "a.txt": "theirs\n" });
	rmSync(join(fx.project, "a.txt"));
	fx.write(fx.project, "a.txt/inside.txt", "mine\n");
	assert.deepEqual((await wayOf(fx, to)).files, [{ path: "a.txt" }, { path: "a.txt/inside.txt" }]);
});

test("in the way: not a leftover submodule folder, nor a name that differs only in case; an uncommitted one that does is", async (t) => {
	const fx = await ready(t);
	const lib = join(fx.root, "lib");
	mkdirSync(lib);
	await fx.raw(lib, "init", "-q");
	fx.write(lib, "lib.txt", "lib\n");
	await fx.raw(lib, "add", "-A");
	await fx.raw(lib, "commit", "-q", "-m", "lib");
	await fx.raw(fx.project, "switch", "-q", "-c", "with-lib");
	await fx.raw(fx.project, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", lib, "vendor/lib");
	await fx.raw(fx.project, "commit", "-q", "-m", "lib");
	await fx.raw(fx.project, "switch", "-q", "main");
	assert.ok(existsSync(join(fx.project, "vendor/lib/lib.txt")), "git leaves the submodule's folder behind");
	assert.deepEqual((await wayOf(fx, await fx.raw(fx.project, "rev-parse", "with-lib"))).files, []);

	// A disk that keeps both names apart has nothing to show here.
	fx.write(fx.root, "case-Test", "");
	if (!existsSync(join(fx.root, "CASE-test"))) return t.diagnostic("this disk keeps upper and lower case apart");
	fx.write(fx.project, "README.md", "read me\n");
	fx.write(fx.project, "Docs/guide.md", "guide\n");
	await fx.raw(fx.project, "add", "README.md", "Docs");
	await fx.raw(fx.project, "commit", "-q", "-m", "names");
	await fx.raw(fx.project, "switch", "-q", "-c", "lower");
	await fx.raw(fx.project, "mv", "README.md", "Readme.md");
	await fx.raw(fx.project, "mv", "Docs", "docs-now");
	await fx.raw(fx.project, "mv", "docs-now", "docs");
	await fx.raw(fx.project, "commit", "-q", "-m", "lower");
	await fx.raw(fx.project, "switch", "-q", "main");
	const lower = await fx.raw(fx.project, "rev-parse", "lower");
	assert.deepEqual((await wayOf(fx, lower)).files, []);
	// The disk can also spell a committed folder in another way than git does.
	renameSync(join(fx.project, "Docs"), join(fx.project, "between"));
	renameSync(join(fx.project, "between"), join(fx.project, "docs"));
	assert.deepEqual((await wayOf(fx, lower)).files, []);
	fx.write(fx.project, "README.md", "mine\n");
	assert.deepEqual((await wayOf(fx, lower)).files, [{ path: "README.md" }]);
	await fx.raw(fx.project, "checkout", "-q", "--", "README.md");
	// A new file here that only the case tells from the other branch's.
	const upper = await sideBranch(fx, "upper", { "Notes.md": "theirs\n" });
	fx.write(fx.project, "notes.md", "mine\n");
	assert.deepEqual((await wayOf(fx, upper)).files, [{ path: "notes.md" }]);
});

test("in the way: a binary, empty or too long file has a word, a mode alone has nothing, and all diffs together stop at the cap", async (t) => {
	const fx = await ready(t);
	fx.write(fx.project, "run.sh", "#!/bin/sh\n");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "run");
	const half = "0123456789abcde\n".repeat(DIFF_CAP / 16 / 2 - 300);
	const to = await sideBranch(fx, "other", { "binary.bin": "theirs\n", "empty.txt": "theirs\n", "long.txt": "theirs\n", "half-1.txt": "theirs\n", "half-2.txt": "theirs\n", "half-3.txt": "theirs\n", "run.sh": "#!/bin/zsh\n" });
	writeFileSync(join(fx.project, "binary.bin"), Buffer.from([0, 1, 2, 0]));
	fx.write(fx.project, "empty.txt", "");
	fx.write(fx.project, "long.txt", "0123456789abcde\n".repeat(DIFF_CAP / 16 + 1));
	for (const n of [1, 2, 3]) fx.write(fx.project, `half-${n}.txt`, half);
	chmodSync(join(fx.project, "run.sh"), 0o755);
	const { changes } = await wayOf(fx, to);
	assert.deepEqual(changes.map(({ path, word, diff }) => [path, word ?? (diff === undefined ? "nothing" : "diff")]), [
		["binary.bin", "binary"], ["empty.txt", "empty"], ["half-1.txt", "diff"], ["half-2.txt", "long"], ["half-3.txt", "long"], ["long.txt", "long"], ["run.sh", "nothing"],
	]);
	assert.ok(changes.reduce((sum, { diff = "" }) => sum + Buffer.byteLength(diff), 0) <= DIFF_CAP);
});

test("in the way: no hook, filter's textconv or external diff runs, and a commit that isn't a full id is refused", async (t) => {
	const fx = await ready(t);
	const ran = fx.trap(join(fx.root, "bin", "ext"));
	const to = await sideBranch(fx, "other", { "a.txt": "theirs\n", "n.txt": "theirs\n" });
	await fx.raw(fx.project, "config", "diff.external", ran);
	await fx.raw(fx.project, "config", "diff.x.textconv", ran);
	fx.write(fx.project, ".git/info/attributes", "*.txt diff=x\n");
	for (const name of ["a.txt", "n.txt"]) fx.write(fx.project, name, "mine\n");
	assert.equal((await wayOf(fx, to)).changes.filter(({ diff }) => diff).length, 2);
	assert.equal(existsSync(fx.marker), false);
	for (const bad of ["other", "--output=x", to.slice(0, 12), ""]) await assert.rejects(fx.git.inTheWay(fx.project, bad), /full commit id/);
});

test("in the way: 10,000 paths that differ and 5,000 uncommitted files take under 500 ms", async (t) => {
	const fx = await ready(t);
	await manyFiles(fx, "other");
	for (let i = 0; i < 5000; i++) fx.write(fx.project, i < 100 ? `src/part-${i}/file-${i}.txt` : `new/part-${i % 100}/file-${i}.txt`, "mine\n");
	const to = await fx.raw(fx.project, "rev-parse", "other");
	const times: number[] = [];
	for (let i = 0; i < 3; i++) {
		const at = performance.now();
		const { files, others } = await fx.git.inTheWay(fx.project, to);
		times.push(performance.now() - at);
		assert.deepEqual([files.length, others], [100, 4900]);
	}
	t.diagnostic(`${times.map(Math.round).join(", ")} ms`);
	assert.ok(Math.min(...times) < 500, `${times.join(", ")} ms`);
});

// --- the files panel (GitPanels.md) ---

/** What there is to commit, after checking that listing it changed nothing. */
async function listOf(fx: Awaited<ReturnType<typeof ready>>) {
	const before = untouched(fx.project);
	const found = await fx.git.uncommitted(fx.project);
	assert.deepEqual(untouched(fx.project), before, "the list changed something");
	return found!;
}

test("to commit, invariant 4: edited, staged, half staged, new and deleted files with their changes; not ignored ones, settings counted apart, and nothing is changed", async (t) => {
	const fx = await ready(t);
	assert.deepEqual(await listOf(fx), { branch: "main", head: await fx.raw(fx.project, "rev-parse", "HEAD"), files: [], total: 0 });
	for (const name of ["edited.txt", "staged.txt", "half.txt", "deleted.txt", "gone.txt", "out.txt", "folder/x.txt", "clean.txt"]) fx.write(fx.project, name, `${name}\n`);
	fx.write(fx.project, ".gitignore", ".env\n");
	symlinkSync("clean.txt", join(fx.project, "link"));
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "files");
	fx.write(fx.project, "edited.txt", "mine\n");
	fx.write(fx.project, "staged.txt", "mine\n");
	fx.write(fx.project, "half.txt", "half\n");
	await fx.raw(fx.project, "add", "staged.txt", "half.txt");
	fx.write(fx.project, "half.txt", "whole\n");
	rmSync(join(fx.project, "deleted.txt"));
	await fx.raw(fx.project, "rm", "-q", "gone.txt");
	// Out of the index and still here: git lists it twice, and it was only edited.
	await fx.raw(fx.project, "rm", "-q", "--cached", "out.txt");
	fx.write(fx.project, "out.txt", "mine\n");
	// Staged as new and gone again: nothing to commit.
	fx.write(fx.project, "never.txt", "x\n");
	await fx.raw(fx.project, "add", "never.txt");
	rmSync(join(fx.project, "never.txt"));
	rmSync(join(fx.project, "folder"), { recursive: true });
	fx.write(fx.project, "folder", "a file now\n");
	rmSync(join(fx.project, "link"));
	symlinkSync("nowhere", join(fx.project, "link"));
	mkdirSync(join(fx.project, "real"));
	symlinkSync("real", join(fx.project, "to-folder"));
	for (const name of ["new.txt", "-", "-rf", "deep/größe #1.txt", "two\nlines.txt", ".env", ".claude/settings.json", ".codex/config.toml"]) fx.write(fx.project, name, "new\n");
	// A repository of its own is no file.
	mkdirSync(join(fx.project, "inner"));
	await fx.raw(join(fx.project, "inner"), "init", "-q");
	fx.write(fx.project, "inner/i.txt", "i\n");
	await fx.raw(join(fx.project, "inner"), "add", "-A");
	await fx.raw(join(fx.project, "inner"), "commit", "-q", "-m", "inner");

	const { files, total, settings, branch, head } = await listOf(fx);
	assert.deepEqual([branch, head], ["main", await fx.raw(fx.project, "rev-parse", "HEAD")]);
	assert.deepEqual(settings, { path: ".claude/settings.json", count: 2 });
	const one = (from: string, to: string) => `@@ -1 +1 @@\n-${from}\n+${to}`;
	const added = (text: string) => `@@ -0,0 +1 @@\n+${text}`;
	const gone = (text: string) => `@@ -1 +0,0 @@\n-${text}`;
	const end = "\n\\ No newline at end of file";
	assert.deepEqual(Object.fromEntries(files.map(({ path, diff, word }) => [path, word ?? diff])), {
		"-": added("new"), "-rf": added("new"), "deep/größe #1.txt": added("new"), "deleted.txt": gone("deleted.txt"), "edited.txt": one("edited.txt", "mine"), "folder": added("a file now"), "folder/x.txt": gone("folder/x.txt"),
		"gone.txt": gone("gone.txt"), "half.txt": one("half.txt", "whole"), "link": `@@ -1 +1 @@\n-clean.txt${end}\n+nowhere${end}`, "new.txt": added("new"), "out.txt": one("out.txt", "mine"),
		"staged.txt": one("staged.txt", "mine"), "to-folder": `${added("real")}${end}`, "two\nlines.txt": added("new"),
	});
	assert.deepEqual(files.map((file) => file.path), files.map((file) => file.path).sort());
	assert.equal(total, files.length);
	assert.equal((await fx.git.summary(fx.project))!.files, total, "the pane counts the same files");
	// Each print is of that one file as it is now: staging it changes nothing, an edit does.
	for (const { path, print } of files) assert.equal(print, await fx.git.printOf(fx.project, [path]));
	await fx.raw(fx.project, "add", "edited.txt");
	fx.write(fx.project, "new.txt", "edited\n");
	const later = new Map((await listOf(fx)).files.map((file) => [file.path, file.print]));
	assert.deepEqual(files.filter(({ path, print }) => later.get(path) !== print).map((file) => file.path), ["new.txt"]);
});

test("to commit: a binary, empty or too long file has a word, all changes together stop at 1 MiB, and 201 files list 200", async (t) => {
	const fx = await ready(t);
	writeFileSync(join(fx.project, "binary.bin"), Buffer.from([0, 1, 2, 0]));
	fx.write(fx.project, "empty.txt", "");
	fx.write(fx.project, "long.txt", "0123456789abcde\n".repeat(DIFF_CAP / 16 + 1));
	// Five of just under a quarter of the whole: four fit.
	const quarter = "0123456789abcde\n".repeat(Math.floor(DIFF_CAP / 17) - 100);
	for (let i = 1; i <= 5; i++) fx.write(fx.project, `quarter-${i}.txt`, quarter);
	const { files } = await listOf(fx);
	assert.deepEqual(files.map(({ path, word, diff }) => [path, word ?? (diff === undefined ? "nothing" : "diff")]), [
		["binary.bin", "binary"], ["empty.txt", "empty"], ["long.txt", "long"], ["quarter-1.txt", "diff"], ["quarter-2.txt", "diff"], ["quarter-3.txt", "diff"], ["quarter-4.txt", "diff"], ["quarter-5.txt", "long"],
	]);
	assert.ok(files.reduce((sum, { diff = "" }) => sum + Buffer.byteLength(diff), 0) <= LISTED_DIFF_CAP);
	for (let i = files.length; i < MAX_LISTED + 1; i++) fx.write(fx.project, `z-${String(i).padStart(3, "0")}.txt`, "z\n");
	const more = await listOf(fx);
	assert.deepEqual([more.files.length, more.total, more.files.at(-1)!.path], [MAX_LISTED, MAX_LISTED + 1, "z-199.txt"]);
});

test("to commit: no list outside a repository, no file before the first commit, and on no branch the list is still there", async (t) => {
	const fx = await ready(t);
	fx.write(fx.project, "a.txt", "mine\n");
	await fx.raw(fx.project, "checkout", "-q", "--detach");
	assert.deepEqual([(await listOf(fx)).branch, (await listOf(fx)).total], [null, 1]);
	assert.equal(await fx.git.uncommitted(fx.home), undefined);
	const fresh = join(fx.root, "fresh");
	mkdirSync(fresh);
	await fx.raw(fresh, "init", "-q");
	fx.write(fresh, "a.txt", "a\n");
	assert.deepEqual(await fx.git.uncommitted(fresh), { branch: "main", head: null, files: [], total: 0 });
});

test("to commit: 200 rows of 5,000 files under 1.5 seconds", async (t) => {
	const fx = await ready(t);
	for (let i = 0; i < 2500; i++) fx.write(fx.project, `src/part-${i % 50}/file-${i}.txt`, "base\n");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "many");
	for (let i = 0; i < 2500; i++) fx.write(fx.project, `src/part-${i % 50}/file-${i}.txt`, "mine\n");
	for (let i = 0; i < 2500; i++) fx.write(fx.project, `src/part-${i % 50}/new-${i}.txt`, "mine\n");
	const times: number[] = [];
	for (let i = 0; i < 3; i++) {
		const at = performance.now();
		const { files, total } = (await fx.git.uncommitted(fx.project))!;
		times.push(performance.now() - at);
		assert.deepEqual([files.length, total, files.every((file) => file.diff)], [MAX_LISTED, 5000, true]);
	}
	t.diagnostic(`${times.map(Math.round).join(", ")} ms`);
	assert.ok(Math.min(...times) < 1500, `${times.join(", ")} ms`);
});

/** Switches, and checks that a refusal left every ref, the index's entries and every file as they were. */
async function refused(fx: Awaited<ReturnType<typeof ready>>, target: BranchTarget, git = fx.git): Promise<string> {
	return stays(fx, () => git.switchTo(fx.project, target));
}
/** Runs what should be refused, and checks that it left every ref, the index's entries and every file as they were. */
async function stays(fx: Awaited<ReturnType<typeof ready>>, act: () => Promise<{ ok: true } | { ok: false; error: string }>): Promise<string> {
	const look = async () => {
		const { files, refs, packed, head } = untouched(fx.project);
		// The time of a file that was put back is a new one, and so are the index's own bytes.
		return { files: files.map((line) => line.replace(/ [\d.]+ (?=\S*$)/, " ")), refs, packed, head, index: await fx.raw(fx.project, "ls-files", "--stage", "-v"), status: await fx.raw(fx.project, "status", "--porcelain=v1", "--untracked-files=all", "--ignored"), config: readFileSync(join(fx.project, ".git/config"), "utf8") };
	};
	const before = await look();
	const answer = await act();
	assert.ok(!answer.ok, "it went ahead");
	assert.deepEqual(await look(), before, answer.error);
	return answer.error;
}
const onBranch = (fx: Awaited<ReturnType<typeof ready>>) => fx.raw(fx.project, "branch", "--show-current");

test("switch, invariant 4: a clean folder, and one whose edited, staged, new, deleted and ignored files come along byte for byte", async (t) => {
	const fx = await ready(t);
	for (const name of ["edited.txt", "staged.txt", "deleted.txt"]) fx.write(fx.project, name, "base\n");
	fx.write(fx.project, ".gitignore", "*.log\n");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "files");
	const to = await sideBranch(fx, "other", { "a.txt": "theirs\n", "deep/new.txt": "theirs\n" });
	await sideBranch(fx, "fix/#12", { "a.txt": "twelve\n" });
	// A tag of the same name, somewhere else: the branch is meant.
	await fx.raw(fx.project, "tag", "other", "main");
	assert.deepEqual(await fx.git.switchTo(fx.project, { to: "other", how: "here" }), { ok: true });
	assert.deepEqual([await onBranch(fx), await fx.raw(fx.project, "rev-parse", "HEAD"), await fx.raw(fx.project, "status", "--porcelain")], ["other", to, ""]);

	fx.write(fx.project, "edited.txt", "mine\n");
	fx.write(fx.project, "staged.txt", "mine\n");
	await fx.raw(fx.project, "add", "staged.txt");
	rmSync(join(fx.project, "deleted.txt"));
	fx.write(fx.project, "new.txt", "mine\n");
	fx.write(fx.project, "debug.log", "mine\n");
	const status = () => fx.raw(fx.project, "status", "--porcelain", "--ignored");
	const before = await status();
	for (const to of ["fix/#12", "main", "other"]) {
		assert.deepEqual(await fx.git.switchTo(fx.project, { to, how: "here" }), { ok: true });
		assert.equal(await onBranch(fx), to);
		assert.equal(await status(), before);
		for (const name of ["edited.txt", "staged.txt", "new.txt", "debug.log"]) assert.equal(readFileSync(join(fx.project, name), "utf8"), "mine\n");
	}
});

test("switch: a new branch starts at the current commit and follows none, with everything uncommitted; one on the remote only then follows it", async (t) => {
	const fx = await ready(t);
	const remote = join(fx.root, "remote.git");
	await fx.raw(fx.root, "init", "-q", "--bare", remote);
	await fx.raw(fx.project, "remote", "add", "origin", remote);
	const to = await sideBranch(fx, "away", { "a.txt": "theirs\n" });
	await fx.raw(fx.project, "push", "-q", "-u", "origin", "main", "away");
	await fx.raw(fx.project, "branch", "-q", "-D", "away");
	// Even where the user's git would have a new branch follow the one it starts from.
	await fx.raw(fx.project, "config", "branch.autoSetupMerge", "always");
	const head = await fx.raw(fx.project, "rev-parse", "HEAD");
	fx.write(fx.project, "a.txt", "mine\n");
	assert.deepEqual(await fx.git.switchTo(fx.project, { to: "tide-chart", how: "new" }), { ok: true });
	assert.deepEqual([await onBranch(fx), await fx.raw(fx.project, "rev-parse", "HEAD"), await fx.raw(fx.project, "for-each-ref", "--format=%(upstream)", "refs/heads/tide-chart"), readFileSync(join(fx.project, "a.txt"), "utf8")], ["tide-chart", head, "", "mine\n"]);

	assert.match(await refused(fx, { to: "away", how: "remote" }), /^Nothing was switched: a\.txt is in the way\.$/);
	await fx.raw(fx.project, "checkout", "-q", "--", "a.txt");
	assert.equal(await fx.git.switchTip(fx.project, { to: "away", how: "remote" }), to);
	assert.deepEqual(await fx.git.switchTo(fx.project, { to: "away", how: "remote" }), { ok: true });
	assert.deepEqual([await onBranch(fx), await fx.raw(fx.project, "rev-parse", "HEAD"), await fx.raw(fx.project, "rev-parse", "--abbrev-ref", "away@{upstream}")], ["away", to, "origin/away"]);
});

test("switch: refused with nothing changed: a name taken, none of that name, one open in another worktree, one git doesn't take, and an edit git was told to skip", async (t) => {
	const fx = await ready(t);
	await sideBranch(fx, "other", { "a.txt": "theirs\n" });
	await fx.raw(fx.project, "worktree", "add", "-q", join(fx.root, "elsewhere"), "-b", "open-there");
	assert.equal(await refused(fx, { to: "open-there", how: "here" }), "open-there is open in another folder, and git can't have one branch in two.");
	assert.match(await refused(fx, { to: "other", how: "new" }), /^Nothing was switched\. git says: a branch named 'other' already exists/);
	assert.match(await refused(fx, { to: "other/deeper", how: "new" }), /^Nothing was switched\. git says: /);
	assert.equal(await refused(fx, { to: "nowhere", how: "here" }), "There is no branch named nowhere any more.");
	assert.equal(await refused(fx, { to: "nowhere", how: "remote" }), "There is no branch named nowhere any more.");
	for (const to of ["-f", "--detach", "a..b", "@{-1}", "", "a b"]) await assert.rejects(fx.git.switchTo(fx.project, { to, how: "new" }), /unsupported branch name/);
	// git doesn't report this edit, so Lokkit can't see it either. git itself still refuses.
	for (const flag of ["skip-worktree", "assume-unchanged"]) {
		await fx.raw(fx.project, "update-index", `--${flag}`, "a.txt");
		fx.write(fx.project, "a.txt", "mine\n");
		assert.equal(await refused(fx, { to: "other", how: "here" }), "Nothing was switched. git says: Your local changes to the following files would be overwritten by checkout: a.txt", flag);
		await fx.raw(fx.project, "update-index", `--no-${flag}`, "a.txt");
		await fx.raw(fx.project, "checkout", "-q", "--", "a.txt");
	}
	assert.equal(await onBranch(fx), "main");
});

test("switch: away from a commit that no branch or tag has is refused; a new branch there works, and so does leaving a commit that a tag has", async (t) => {
	const fx = await ready(t);
	await sideBranch(fx, "other", { "a.txt": "theirs\n" });
	await fx.raw(fx.project, "switch", "-q", "--detach");
	await fx.raw(fx.project, "commit", "-q", "--allow-empty", "-m", "on no branch");
	const head = await fx.raw(fx.project, "rev-parse", "HEAD");
	assert.equal(await fx.git.stranded(fx.project), head);
	assert.equal(await refused(fx, { to: "other", how: "here" }), `Commit ${head.slice(0, 7)} is on no branch yet. Create a branch here first, then switch.`);
	await fx.raw(fx.project, "tag", "kept");
	assert.equal(await fx.git.stranded(fx.project), undefined);
	assert.deepEqual(await fx.git.switchTo(fx.project, { to: "other", how: "here" }), { ok: true });
	await fx.raw(fx.project, "switch", "-q", "--detach", head);
	await fx.raw(fx.project, "tag", "-d", "kept");
	assert.deepEqual(await fx.git.switchTo(fx.project, { to: "saved", how: "new" }), { ok: true });
	assert.deepEqual([await onBranch(fx), await fx.raw(fx.project, "rev-parse", "HEAD"), await fx.git.stranded(fx.project)], ["saved", head, undefined]);
});

/** A project whose *.big files go through a required filter that passes everything, and a branch that touches files of every kind. */
async function filtered(t: TestContext) {
	const fx = await ready(t);
	fx.write(fx.project, ".gitattributes", "*.big filter=big\n");
	fx.write(fx.project, "m.big", "base\n");
	for (const name of ["changed.txt", "removed.txt", "folder/x.txt", "mine.txt", "staged.txt"]) fx.write(fx.project, name, "base\n");
	await fx.raw(fx.project, "config", "filter.big.required", "true");
	await fx.raw(fx.project, "config", "filter.big.clean", "cat");
	await fx.raw(fx.project, "config", "filter.big.smudge", "cat");
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "-m", "files");
	await sideBranch(fx, "other", { "a.txt": "theirs\n", "added.txt": "theirs\n", "changed.txt": "theirs\n", "deep/er/new.txt": "theirs\n", "kept-empty/new.txt": "theirs\n", "folder": null, "removed.txt": null, "z.big": "theirs\n" });
	fx.write(fx.project, "mine.txt", "mine\n");
	fx.write(fx.project, "staged.txt", "mine\n");
	await fx.raw(fx.project, "add", "staged.txt");
	fx.write(fx.project, "new.txt", "mine\n");
	mkdirSync(join(fx.project, "kept-empty"));
	return fx;
}

test("switch, invariant 4: a required filter that fails stops git part-way, and every file, folder, ref and the index are put back as they were", async (t) => {
	const fx = await filtered(t);
	await fx.raw(fx.project, "config", "filter.big.smudge", "false");
	// Plain git, to show that it does leave files of both branches.
	const copy = join(fx.root, "copy");
	await run("cp", ["-R", fx.project, copy]);
	await assert.rejects(fx.raw(copy, "switch", "-q", "other"));
	assert.equal(await fx.raw(copy, "branch", "--show-current"), "main");
	assert.notEqual(await fx.raw(copy, "status", "--porcelain"), await fx.raw(fx.project, "status", "--porcelain"));

	assert.match(await refused(fx, { to: "other", how: "here" }), /^Nothing was switched\. git says: .*filter/);
	// The same with a branch that git would have made on the way.
	const remote = join(fx.root, "remote.git");
	await fx.raw(fx.root, "init", "-q", "--bare", remote);
	await fx.raw(fx.project, "remote", "add", "origin", remote);
	await fx.raw(fx.project, "push", "-q", "origin", "main", "other");
	await fx.raw(fx.project, "branch", "-q", "-D", "other");
	assert.match(await refused(fx, { to: "other", how: "remote" }), /^Nothing was switched\. git says: .*filter/);
	assert.equal(await fx.git.branchTip(fx.project, "other"), null);
	await fx.raw(fx.project, "config", "filter.big.smudge", "cat");
	assert.deepEqual(await fx.git.switchTo(fx.project, { to: "other", how: "remote" }), { ok: true });
});

test("switch: a put-back that can't work says so and names the files, and never that nothing changed", async (t) => {
	const fx = await filtered(t);
	await fx.raw(fx.project, "stash", "-q", "-u");
	await fx.raw(fx.project, "switch", "-q", "other");
	await fx.raw(fx.project, "rm", "-q", "m.big");
	await fx.raw(fx.project, "commit", "-q", "-m", "without m.big");
	await fx.raw(fx.project, "switch", "-q", "main");
	// git removes m.big first, and then neither branch's big file can be written.
	await fx.raw(fx.project, "config", "filter.big.smudge", "false");
	const answer = await fx.git.switchTo(fx.project, { to: "other", how: "here" });
	assert.ok(!answer.ok);
	assert.match(answer.error, /^git stopped part-way, and Lokkit couldn't put everything back\. Check these files with git status: .*m\.big/);
	assert.doesNotMatch(answer.error, /Nothing was switched/);
	assert.equal(await onBranch(fx), "main");
});

test("switch: git gets a time limit of its own; when it runs out, what was written is put back and no lock stays", async (t) => {
	const fx = await filtered(t);
	await fx.raw(fx.project, "config", "filter.big.smudge", "sleep 5; cat");
	const git = new Git({ PATH: process.env.PATH, HOME: fx.home }, { switchTimeoutMs: 700 });
	assert.equal(await refused(fx, { to: "other", how: "here" }, git), "Nothing was switched. git says: git switch took longer than 0.7 seconds");
	assert.equal(existsSync(join(fx.project, ".git/index.lock")), false);
	assert.equal(SWITCH_TIMEOUT_MS, 600_000);
});

test("switch: git's words reach the page without a path outside the project, and no hook runs", async (t) => {
	const fx = await filtered(t);
	const ran = fx.trap(join(fx.root, "hooks", "post-checkout"));
	await fx.raw(fx.project, "config", "core.hooksPath", dirname(ran));
	await fx.raw(fx.project, "config", "filter.big.smudge", `${fx.root}/no such/program`);
	const error = await refused(fx, { to: "other", how: "here" });
	assert.ok(!error.includes(fx.root), error);
	assert.equal(existsSync(fx.marker), false);
	await fx.raw(fx.project, "config", "filter.big.smudge", "cat");
	assert.deepEqual(await fx.git.switchTo(fx.project, { to: "other", how: "here" }), { ok: true });
	assert.equal(existsSync(fx.marker), false);
});

test("switch: 10,000 files in under 5 seconds", async (t) => {
	const fx = await ready(t);
	await manyFiles(fx, "other");
	const at = performance.now();
	assert.deepEqual(await fx.git.switchTo(fx.project, { to: "other", how: "here" }), { ok: true });
	const there = performance.now();
	assert.equal(readFileSync(join(fx.project, "src/part-199/file-9999.txt"), "utf8"), "9999\n");
	assert.deepEqual(await fx.git.switchTo(fx.project, { to: "main", how: "here" }), { ok: true });
	const back = performance.now();
	t.diagnostic(`${Math.round(there - at)} ms there, ${Math.round(back - there)} ms back`);
	assert.ok(there - at < 5000 && back - there < 5000);
});

// --- a pull (ADR-0054) ---

/** A project on main with a bare repository as its remote, and a second clone that pushes there. */
async function shared(t: TestContext, files: Record<string, string> = {}) {
	const fx = await ready(t);
	for (const [path, text] of Object.entries(files)) fx.write(fx.project, path, text);
	await fx.raw(fx.project, "add", "-A");
	await fx.raw(fx.project, "commit", "-q", "--allow-empty", "-m", "files");
	const remote = join(fx.root, "remote.git"), other = join(fx.root, "other");
	await fx.raw(fx.root, "init", "-q", "--bare", remote);
	await fx.raw(fx.project, "remote", "add", "origin", remote);
	await fx.raw(fx.project, "push", "-q", "-u", "origin", "main");
	await fx.raw(fx.root, "clone", "-q", remote, other);
	/** Someone else's commit on the remote's main, null for a file it deletes, and a check that brings it here. */
	const theirs = async (changes: Record<string, string | null>, title = "theirs") => {
		for (const [path, text] of Object.entries(changes)) {
			if (text === null) await fx.raw(other, "rm", "-rqf", "--", path);
			else {
				fx.write(other, path, text);
				await fx.raw(other, "add", "-f", "--", path);
			}
		}
		await fx.raw(other, "commit", "-q", "--allow-empty", "-m", title);
		await fx.raw(other, "push", "-q", "origin", "main");
		await fx.raw(fx.project, "fetch", "-q", "origin");
		return fx.raw(other, "rev-parse", "HEAD");
	};
	const mine = async (changes: Record<string, string | null>, title = "mine") => {
		for (const [path, text] of Object.entries(changes)) if (text === null) rmSync(join(fx.project, path)); else fx.write(fx.project, path, text);
		await fx.raw(fx.project, "add", "-A", "--", ...Object.keys(changes));
		await fx.raw(fx.project, "commit", "-q", "-m", title);
		return fx.raw(fx.project, "rev-parse", "HEAD");
	};
	/** Works it out, and checks that this changed nothing. */
	const plan = async () => {
		const before = untouched(fx.project);
		const found = await fx.git.pull(fx.project, "main");
		assert.deepEqual(untouched(fx.project), before, "working it out changed something");
		return found;
	};
	const forward = async () => {
		const found = await plan();
		assert.ok(found.kind === "forward", JSON.stringify(found));
		return found;
	};
	return { ...fx, remote, other, theirs, mine, plan, forward };
}

test("pull: nothing new, the remote's commits alone, and no branch on the remote", async (t) => {
	const fx = await shared(t);
	assert.deepEqual(await fx.plan(), { kind: "none" });
	await fx.mine({ "mine.txt": "mine\n" });
	assert.deepEqual(await fx.plan(), { kind: "none" });
	await fx.raw(fx.project, "reset", "-q", "--hard", "HEAD~1");
	const from = await fx.raw(fx.project, "rev-parse", "HEAD");
	await fx.theirs({ "b.txt": "b\n" });
	const commit = await fx.theirs({ "deep/c.txt": "c\n", "a.txt": null });
	const found = await fx.forward();
	assert.deepEqual(found, { kind: "forward", from, commit, behind: 2, ahead: 0 });
	assert.deepEqual(await fx.git.pullTo(fx.project, "main", found), { ok: true });
	assert.equal(await fx.raw(fx.project, "rev-parse", "main"), commit);
	assert.equal(await fx.raw(fx.project, "status", "--porcelain"), "");
	assert.equal(readFileSync(join(fx.project, "deep/c.txt"), "utf8"), "c\n");
	assert.equal(existsSync(join(fx.project, "a.txt")), false);
	await fx.raw(fx.project, "switch", "-q", "-c", "alone");
	assert.deepEqual(await fx.git.pull(fx.project, "alone"), { kind: "none" });
});

test("pull: commits on both sides become one merge commit with both parents, this branch's first, unsigned; until the branch moves nothing shows it", async (t) => {
	const fx = await shared(t);
	await fx.raw(fx.project, "remote", "set-url", "origin", "https://github.com/x/y.git");
	await fx.raw(fx.project, "remote", "set-url", "origin", fx.remote);
	const theirs = await fx.theirs({ "b.txt": "theirs\n" });
	const mine = await fx.mine({ "c.txt": "mine\n" });
	await fx.raw(fx.project, "config", "commit.gpgSign", "true");
	await fx.raw(fx.project, "config", "gpg.program", "/usr/bin/false");
	const found = await fx.forward();
	assert.deepEqual([found.from, found.behind, found.ahead], [mine, 1, 1]);
	assert.deepEqual(await fx.git.pullTo(fx.project, "main", found), { ok: true });
	assert.equal(await fx.raw(fx.project, "log", "-1", "--format=%H %P %s"), `${found.commit} ${mine} ${theirs} Merge main from origin`);
	assert.equal(await fx.raw(fx.project, "status", "--porcelain"), "");
	assert.deepEqual(["b.txt", "c.txt"].map((name) => readFileSync(join(fx.project, name), "utf8")), ["theirs\n", "mine\n"]);
	// On github.com the message says GitHub. Nothing is asked of it: the last check is what counts.
	await fx.theirs({ "d.txt": "theirs\n" });
	await fx.raw(fx.project, "remote", "set-url", "origin", "https://github.com/x/y.git");
	assert.equal(await fx.raw(fx.project, "log", "-1", "--format=%s", (await fx.forward()).commit), "Merge main from GitHub");
});

test("pull, invariant 4: a clash in lines, or a file one side deleted, names the files and changes nothing; unrelated histories and no identity are refused in words", async (t) => {
	const fx = await shared(t, { "gone.txt": "one\n", "lines.txt": "one\n" });
	await fx.theirs({ "lines.txt": "theirs\n", "gone.txt": null, "fine.txt": "theirs\n" });
	await fx.mine({ "lines.txt": "mine\n", "gone.txt": "mine\n" });
	const clash = await fx.plan();
	assert.ok(clash.kind === "conflict");
	assert.deepEqual(clash.files.sort(), ["gone.txt", "lines.txt"]);

	const apart = await shared(t);
	await apart.raw(apart.project, "switch", "-q", "--orphan", "lone");
	apart.write(apart.project, "z.txt", "z\n");
	await apart.raw(apart.project, "add", "-A");
	await apart.raw(apart.project, "commit", "-q", "-m", "lone");
	await apart.raw(apart.project, "branch", "-q", "-M", "lone", "main");
	assert.deepEqual(await apart.plan(), { kind: "refused", error: "git says: refusing to merge unrelated histories" });

	const nobody = await shared(t);
	await nobody.theirs({ "b.txt": "theirs\n" });
	const empty = join(nobody.root, "empty-home");
	mkdirSync(empty);
	const anonymous = new Git({ PATH: process.env.PATH, HOME: empty, XDG_CONFIG_HOME: empty });
	// Moving forward makes no commit, so it needs none.
	assert.equal((await anonymous.pull(nobody.project, "main")).kind, "forward");
	await nobody.mine({ "c.txt": "mine\n" });
	assert.deepEqual(await anonymous.pull(nobody.project, "main"), { kind: "refused", error: "Git has no user.name and user.email here, so Lokkit can't merge the two. Set them, then pull again." });
});

test("pull, invariant 4: edited, staged, new, deleted and ignored files come along byte for byte, with commits on one side and on both", async (t) => {
	for (const both of [false, true]) {
		const fx = await shared(t, { "edited.txt": "base\n", "staged.txt": "base\n", "deleted.txt": "base\n", ".gitignore": ".env\n" });
		await fx.theirs({ "b.txt": "theirs\n", "a.txt": "theirs\n" });
		if (both) await fx.mine({ "c.txt": "mine\n" });
		fx.write(fx.project, "edited.txt", "mine\n");
		fx.write(fx.project, "staged.txt", "mine\n");
		await fx.raw(fx.project, "add", "staged.txt");
		fx.write(fx.project, "staged.txt", "mine, half\n");
		rmSync(join(fx.project, "deleted.txt"));
		for (const name of ["new.txt", ".env"]) fx.write(fx.project, name, "mine\n");
		const status = await fx.raw(fx.project, "status", "--porcelain=v1", "--ignored");
		const staged = await fx.raw(fx.project, "ls-files", "--stage", "staged.txt");
		const found = await fx.forward();
		// Settings of the user's that would stash the files, or leave the branch where it is or in another merge.
		await fx.raw(fx.project, "config", "merge.autoStash", "true");
		await fx.raw(fx.project, "config", "branch.main.mergeOptions", both ? "-s ours" : "--squash");
		assert.deepEqual(await fx.git.pullTo(fx.project, "main", found), { ok: true });
		assert.equal(await fx.raw(fx.project, "rev-parse", "main"), found.commit);
		assert.equal(await fx.raw(fx.project, "status", "--porcelain=v1", "--ignored"), status);
		assert.equal(await fx.raw(fx.project, "ls-files", "--stage", "staged.txt"), staged);
		assert.equal(await fx.raw(fx.project, "stash", "list"), "");
		const text = (name: string) => readFileSync(join(fx.project, name), "utf8");
		assert.deepEqual(["edited.txt", "staged.txt", "new.txt", ".env", "a.txt", "b.txt"].map(text), ["mine\n", "mine, half\n", "mine\n", "mine\n", "theirs\n", "theirs\n"]);
	}
});

test("pull, invariant 4: an edited, staged, new, deleted or ignored file in the way stops it, and everything is as before; so does a branch that moved", async (t) => {
	const base = { "edited.txt": "base\n", "staged.txt": "base\n", "deleted.txt": "base\n", ".gitignore": ".env\n" };
	const change = { "edited.txt": "theirs\n", "staged.txt": "theirs\n", "deleted.txt": "theirs\n", "new.txt": "theirs\n", ".env": "theirs\n" };
	for (const both of [false, true]) {
		const fx = await shared(t, base);
		await fx.theirs(change);
		if (both) await fx.mine({ "c.txt": "mine\n" });
		const found = await fx.forward();
		for (const [path, put] of Object.entries({
			"edited.txt": () => fx.write(fx.project, "edited.txt", "mine\n"),
			"staged.txt": async () => {
				fx.write(fx.project, "staged.txt", "mine\n");
				await fx.raw(fx.project, "add", "staged.txt");
			},
			"deleted.txt": () => rmSync(join(fx.project, "deleted.txt")),
			"new.txt": () => fx.write(fx.project, "new.txt", "mine\n"),
			".env": () => fx.write(fx.project, ".env", "mine\n"),
		})) {
			await put();
			assert.equal(await stays(fx, () => fx.git.pullTo(fx.project, "main", found)), `Nothing was changed: ${path} is in the way.`);
			await fx.raw(fx.project, "reset", "-q", "--hard");
			await fx.raw(fx.project, "clean", "-qfdx");
		}
		await fx.raw(fx.project, "commit", "-q", "--allow-empty", "-m", "meanwhile");
		assert.equal(await stays(fx, () => fx.git.pullTo(fx.project, "main", found)), "Nothing was changed: main has moved meanwhile.");
		await fx.raw(fx.project, "reset", "-q", "--hard", found.from);
		await fx.raw(fx.project, "switch", "-q", "-c", "elsewhere");
		assert.equal(await stays(fx, () => fx.git.pullTo(fx.project, "main", found)), "Nothing was changed: main has moved meanwhile.");
		await assert.rejects(fx.git.pullTo(fx.project, "elsewhere", { from: found.from, commit: "origin/main" }), /full commit id/);
	}
});

test("pull, invariant 4: a required filter that fails, and a time limit, put every file, folder, ref and the index back; a put-back that can't work names the files", async (t) => {
	const files = { ".gitattributes": "*.big filter=big\n", "m.big": "base\n", "changed.txt": "base\n", "removed.txt": "base\n", "folder/x.txt": "base\n", "mine.txt": "base\n" };
	const filtered = async () => {
		const fx = await shared(t, files);
		await fx.raw(fx.project, "config", "filter.big.required", "true");
		await fx.raw(fx.project, "config", "filter.big.clean", "cat");
		await fx.raw(fx.project, "config", "filter.big.smudge", "false");
		return fx;
	};
	const fx = await filtered();
	await fx.theirs({ "added.txt": "theirs\n", "changed.txt": "theirs\n", "deep/er/new.txt": "theirs\n", "kept-empty/new.txt": "theirs\n", "folder": null, "removed.txt": null, "z.big": "theirs\n" });
	await fx.mine({ "c.txt": "mine\n" });
	fx.write(fx.project, "mine.txt", "mine\n");
	fx.write(fx.project, "staged.txt", "mine\n");
	await fx.raw(fx.project, "add", "staged.txt");
	fx.write(fx.project, "new.txt", "mine\n");
	mkdirSync(join(fx.project, "kept-empty"));
	const found = await fx.forward();
	assert.match(await stays(fx, () => fx.git.pullTo(fx.project, "main", found)), /^Nothing was changed\. git says: .*filter/);
	await fx.raw(fx.project, "config", "filter.big.smudge", "sleep 5; cat");
	const hurried = new Git({ PATH: process.env.PATH, HOME: fx.home }, { switchTimeoutMs: 700 });
	assert.equal(await stays(fx, () => hurried.pullTo(fx.project, "main", found)), "Nothing was changed. git says: git merge took longer than 0.7 seconds");
	assert.equal(existsSync(join(fx.project, ".git/index.lock")), false);
	await fx.raw(fx.project, "config", "filter.big.smudge", "cat");
	assert.deepEqual(await fx.git.pullTo(fx.project, "main", found), { ok: true });

	// git removes m.big first, and then neither side's big file can be written.
	const worse = await filtered();
	await worse.theirs({ "m.big": null, "z.big": "theirs\n" });
	const answer = await worse.git.pullTo(worse.project, "main", await worse.forward());
	assert.ok(!answer.ok);
	assert.match(answer.error, /^git stopped part-way, and Lokkit couldn't put everything back\. Check these files with git status: .*m\.big/);
	assert.doesNotMatch(answer.error, /Nothing was changed/);
});

test("pull: no hook runs", async (t) => {
	const fx = await shared(t);
	const ran = fx.trap(join(fx.root, "hooks", "post-merge"));
	await fx.raw(fx.project, "config", "core.hooksPath", dirname(ran));
	await fx.theirs({ "b.txt": "theirs\n" });
	assert.deepEqual(await fx.git.pullTo(fx.project, "main", await fx.forward()), { ok: true });
	assert.equal(existsSync(fx.marker), false);
});

// ── A push, and the words of a check or a push (ADR-0054) ──

/** `fetching`, with a push of `branch` as it is here now, everything the remote has, and a commit of someone else's on its main. */
async function pushing(t: TestContext, options: { fetchTimeoutMs?: number; path?: string } = {}) {
	const fx = await fetching(t, options);
	const remote = async () => (await fx.raw(fx.bare, "for-each-ref", "--format=%(refname) %(objectname)")).split("\n").filter(Boolean).sort();
	const tip = (branch: string, dir = fx.project) => fx.raw(dir, "rev-parse", `refs/heads/${branch}`);
	return {
		...fx, remote, tip,
		push: async (branch: string, signal?: AbortSignal) => fx.git.push(fx.project, "origin", branch, await tip(branch), signal),
		theirs: async () => {
			await fx.raw(fx.other, "pull", "-q", "origin", "main");
			await fx.commit(fx.other);
			await fx.raw(fx.other, "push", "-q", "origin", "HEAD:main");
		},
		/** What the bare repository runs at a push. */
		hook: (name: string, script: string) => {
			fx.write(join(fx.bare, "hooks"), name, `#!/bin/sh\n${script}\n`);
			chmodSync(join(fx.bare, "hooks", name), 0o755);
		},
	};
}

test("push, invariant 4: exactly the given commit goes to the branch of its name, a new one then follows it, and nothing else on the remote moves", async (t) => {
	const fx = await pushing(t);
	const { project, raw, git, commit, remote, tip, push, started } = fx;
	const main = await tip("main");
	for (const [key, value] of [["push.followTags", "true"], ["push.default", "matching"], ["push.gpgSign", "true"], ["remote.origin.push", "+refs/heads/*:refs/heads/*"], ["push.recurseSubmodules", "on-demand"]]) await raw(project, "config", key!, value!);
	await raw(project, "switch", "-q", "-c", "fix/#12", "--no-track");
	await commit();
	const sent = await tip("fix/#12");
	await raw(project, "tag", "-a", "-m", "x", "v1");
	await raw(project, "tag", "fix/#12", main);
	fx.trap(join(project, ".git", "hooks", "pre-push"));
	// Made after the panel was read: it stays here.
	await commit();
	const [head, before] = [await tip("fix/#12"), await fx.local()];
	assert.deepEqual(await git.push(project, "origin", "fix/#12", sent), { kind: "sent" });
	assert.deepEqual(await remote(), [`refs/heads/fix/#12 ${sent}`, `refs/heads/main ${main}`]);
	assert.equal(await raw(project, "for-each-ref", "--format=%(upstream)", "refs/heads/fix/#12"), "refs/remotes/origin/fix/#12");
	const after = await fx.local();
	assert.deepEqual([after.refs, await tip("fix/#12")], [before.refs, head]);
	assert.equal(existsSync(fx.marker), false, "the project's hook never ran");
	const { bin, args } = started[0]!;
	assert.ok(bin.startsWith("/") && bin.endsWith("/git"));
	assert.equal(args.slice(args.indexOf("push")).join(" "), `push --porcelain --no-follow-tags --no-signed --recurse-submodules=check -- origin ${sent}:refs/heads/fix/#12`);
	assert.ok(args.includes("core.hooksPath=/dev/null") && args.includes("credential.interactive=false"));
	// One that is there already, then again with nothing new.
	assert.deepEqual([await push("fix/#12"), await push("fix/#12")], [{ kind: "sent" }, { kind: "sent" }]);
	assert.deepEqual(await remote(), [`refs/heads/fix/#12 ${head}`, `refs/heads/main ${main}`]);
	assert.deepEqual([(await git.summary(project))?.ahead, (await git.summary(project))?.behind], [0, 0]);
	// Deleted there meanwhile, and still followed here.
	await raw(fx.bare, "update-ref", "-d", "refs/heads/fix/#12");
	assert.deepEqual(await push("fix/#12"), { kind: "sent" });
	assert.deepEqual(await remote(), [`refs/heads/fix/#12 ${head}`, `refs/heads/main ${main}`]);
});

test("push: from a clone of one branch, a new branch is sent though it can't follow anything", async (t) => {
	const fx = await pushing(t);
	await fx.raw(fx.project, "config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
	await fx.raw(fx.project, "switch", "-q", "-c", "new");
	await fx.commit();
	assert.deepEqual(await fx.push("new"), { kind: "sent" });
	assert.deepEqual(await fx.remote(), [`refs/heads/main ${await fx.tip("main")}`, `refs/heads/new ${await fx.tip("new")}`]);
	assert.equal(await fx.raw(fx.project, "for-each-ref", "--format=%(upstream)", "refs/heads/new"), "");
});

test("push, invariant 4: behind is said, and never forced, whatever the settings", async (t) => {
	const fx = await pushing(t);
	await fx.theirs();
	await fx.commit();
	await fx.raw(fx.project, "config", "remote.origin.push", "+refs/heads/main:refs/heads/main");
	const before = [await fx.remote(), await fx.local()];
	assert.deepEqual(await fx.push("main"), { kind: "behind" }, "before a check");
	await fx.git.fetch(fx.project, "origin");
	assert.deepEqual(await fx.push("main"), { kind: "behind" }, "after one");
	assert.deepEqual([await fx.remote(), await fx.local()], before);
});

test("push: one the remote refuses says why in the server's words, without an address's secrets or a path", async (t) => {
	const fx = await pushing(t);
	await fx.commit();
	fx.hook("pre-receive", `echo 'error: GH006: Protected branch update failed.' >&2; echo '' >&2; echo '- See https://me:ghp_sEcReT@example.invalid/a/b?token=sEcReT for main' >&2; echo 'at ${fx.root}/sEcReT and git@example.invalid:x' >&2; echo 'one more' >&2; exit 1`);
	const before = [await fx.remote(), await fx.local()];
	assert.deepEqual(await fx.push("main"), { kind: "refused", said: { text: "error: GH006: Protected branch update failed.\n- See https://example.invalid/a/b for main\nat … and example.invalid:x\npre-receive hook declined" } });
	assert.deepEqual([await fx.remote(), await fx.local()], before);
	// More than is read, on one line.
	fx.hook("pre-receive", "i=0; while [ $i -lt 3000 ]; do echo 'a long line of words that nobody needs to read, again and again' >&2; i=$((i+1)); done; exit 1");
	const long = await fx.push("main");
	assert.ok(long.kind === "refused" && long.said.text.split("\n").length === 4 && long.said.text.length <= 500);
	fx.hook("pre-receive", "head -c 4000 /dev/zero | tr '\\0' x >&2; exit 1");
	const wide = await fx.push("main");
	assert.ok(wide.kind === "refused" && wide.said.text.length === 500 && wide.said.text.endsWith("…"));
	assert.deepEqual(await fx.remote(), before[0]);
});

test("push: Cancel and the time limit leave no process, and never say that nothing arrived", async (t) => {
	const hang = async (options: { fetchTimeoutMs?: number }) => {
		const fx = await pushing(t, options);
		const pids = join(fx.root, "pids");
		// The remote has taken the commit when this runs.
		fx.hook("post-receive", `(trap '' TERM HUP; while :; do sleep 0.1; done) &\necho $! >> '${pids}'\necho $$ >> '${pids}'\nwait`);
		await fx.commit();
		const read = () => (existsSync(pids) ? readFileSync(pids, "utf8").trim().split("\n").map(Number) : []);
		return { ...fx, read, started: () => until(() => read().length === 2, "the helper") };
	};
	await Promise.all([(async () => {
		const fx = await hang({});
		const cancel = new AbortController();
		const push = fx.push("main", cancel.signal);
		await fx.started();
		cancel.abort();
		assert.equal((await push).kind, "unknown");
		assert.deepEqual(fx.read().filter(running), []);
		assert.deepEqual(await fx.remote(), [`refs/heads/main ${await fx.tip("main")}`], "it had arrived");
		const count = fx.started.length;
		await assert.rejects(fx.push("main", cancel.signal), /git push was canceled/, "canceled before it began: nothing was sent");
		assert.equal(count, fx.started.length);
	})(), (async () => {
		const fx = await hang({ fetchTimeoutMs: 5000 });
		const push = fx.push("main");
		await fx.started();
		assert.equal((await push).kind, "unknown");
		assert.deepEqual(fx.read().filter(running), []);
	})()]);
});

test("push, invariant 2: without the sandbox rule, to no such remote, to a group's name or not a full commit id, it refuses before git starts", async (t) => {
	const fx = await pushing(t);
	const [before, head] = [await fx.remote(), await fx.tip("main")];
	await assert.rejects(new Git({ PATH: process.env.PATH, HOME: fx.home }).push(fx.project, "origin", "main", head), /git push needs Lokkit's sandbox rule/);
	for (const name of ["nowhere", "", "--mirror", fx.bare]) await assert.rejects(fx.git.push(fx.project, name, "main", head), /no such remote/);
	for (const [branch, commit] of [["main", "main"], ["main", head.slice(0, 12)], ["main", `+${head}`], ["-f", head], ["a:b", head]]) await assert.rejects(fx.git.push(fx.project, "origin", branch!, commit!), GitError);
	await fx.raw(fx.project, "config", "remotes.origin", "origin");
	await assert.rejects(fx.git.push(fx.project, "origin", "main", head), /also a group's/);
	assert.deepEqual([fx.started, await fx.remote()], [[], before]);
});

test("a check or a push that can't sign in says so in git's words, over SSH and HTTPS; a gone remote is told without its place", async (t) => {
	const bin = join(realpathSync(mkdtempSync(join(tmpdir(), "lokkit-ssh-"))), "bin");
	t.after(() => rmSync(dirname(bin), { recursive: true, force: true }));
	const fx = await pushing(t, { path: bin });
	const { project, raw, git } = fx;
	const said = async () => {
		const failed = await git.fetch(project, "origin").then(() => assert.fail("it worked"), (error: GitError) => error);
		assert.doesNotMatch(JSON.stringify([failed, failed.message, failed.stack]), /sEcReT/);
		assert.equal(failed.stderr, "");
		const pushed = await fx.push("main");
		assert.ok(pushed.kind === "unknown");
		assert.deepEqual(pushed.said, failed.said, "both say the same");
		return failed.said;
	};
	const ssh = (line: string) => {
		fx.write(bin, "ssh", `#!/bin/sh\necho '${line}' >&2\nexit 255\n`);
		chmodSync(join(bin, "ssh"), 0o755);
	};
	await raw(project, "config", "ssh.variant", "ssh");
	await raw(project, "config", "remote.origin.url", "sEcReT@example.invalid:x.git");
	ssh("sEcReT@example.invalid: Permission denied (publickey).");
	assert.deepEqual(await said(), { text: "example.invalid: Permission denied (publickey).", signIn: true });
	ssh("ssh: Could not resolve hostname example.invalid: nodename nor servname provided, or not known");
	assert.deepEqual(await said(), { text: "ssh: Could not resolve hostname example.invalid: nodename nor servname provided, or not known" });
	// A server on this Mac that lets nobody in, and no helper that could know a password.
	let status = 401;
	const server = createServer((_, answer) => answer.writeHead(status, status === 401 ? { "WWW-Authenticate": 'Basic realm="x"' } : {}).end());
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => server.close());
	const at = `127.0.0.1:${(server.address() as AddressInfo).port}`;
	await raw(project, "config", "credential.helper", "");
	await raw(project, "config", "remote.origin.url", `http://${at}/x.git`);
	assert.deepEqual(await said(), { text: "unable to get password from user", signIn: true });
	await raw(project, "config", "remote.origin.url", `http://me:sEcReT@${at}/x.git`);
	assert.deepEqual(await said(), { text: `Authentication failed for 'http://${at}/x.git/'`, signIn: true });
	status = 403;
	const refused = await said();
	assert.ok(refused?.signIn && refused.text.includes("403"), JSON.stringify(refused));
	await raw(project, "config", "remote.origin.url", join(fx.root, "sEcReT folder", "gone.git"));
	assert.deepEqual(await said(), { text: "… does not appear to be a git repository" });
});

test("pushable: not with Git LFS, nor where git would send the branch elsewhere or to more places; and whether a hook of the project's own would run", async (t) => {
	const fx = await pushing(t);
	const { project, raw, git } = fx;
	const ask = async (branch = "main") => git.pushable(project, "origin", branch, await fx.tip("main"));
	const within = async (settings: Record<string, string>, branch?: string) => {
		for (const [key, value] of Object.entries(settings)) await raw(project, "config", "--add", key, value);
		const found = await ask(branch);
		for (const [key, value] of Object.entries(settings)) await raw(project, "config", "--unset", "--fixed-value", key, value);
		return found;
	};
	const elsewhere = { cannot: "elsewhere" };
	await raw(project, "config", "submodule.recurse", "true");
	assert.deepEqual(await ask(), {});
	assert.deepEqual(await ask("new"), {}, "a branch that follows nothing");
	assert.deepEqual(await within({ "remote.origin.mirror": "yes" }), elsewhere);
	assert.deepEqual(await within({ "remote.origin.pushurl": fx.bare }), {}, "one address of its own for a push");
	assert.deepEqual(await within({ "remote.origin.url": fx.other }), elsewhere, "two addresses");
	assert.deepEqual(await within({ "remote.pushDefault": "origin" }), {});
	assert.deepEqual(await within({ "remote.pushDefault": "fork" }), elsewhere);
	assert.deepEqual(await within({ "remote.pushDefault": "fork", "branch.main.pushRemote": "origin" }), {});
	assert.deepEqual(await within({ "branch.main.pushRemote": "fork" }), elsewhere);
	assert.deepEqual(await within({ "branch.new.remote": "origin", "branch.new.merge": "refs/heads/main" }, "new"), elsewhere, "it follows main");
	assert.deepEqual(await within({ "branch.new.remote": ".", "branch.new.merge": "refs/heads/new" }, "new"), elsewhere, "it follows one that is here");
	assert.deepEqual(await within({ "branch.new.remote": "origin", "branch.new.merge": "refs/heads/new" }, "new"), {});

	const hook = async (...path: string[]) => {
		fx.write(join(project, ...path.slice(0, -1)), path.at(-1)!, "#!/bin/sh\n");
		const before = await ask();
		chmodSync(join(project, ...path), 0o755);
		return [before, await ask()];
	};
	assert.deepEqual(await hook(".git", "hooks", "pre-push"), [{}, { hook: true }], "only one that can run");
	await raw(project, "config", "core.hooksPath", ".husky/_");
	assert.deepEqual(await hook(".husky", "_", "pre-push"), [{}, {}], "Husky's own file for every hook says nothing");
	assert.deepEqual(await hook(".husky", "pre-push"), [{ hook: true }, { hook: true }], "Husky runs it with sh");
	await raw(project, "config", "core.hooksPath", "~/hooks");
	assert.deepEqual(await ask(), {});
	fx.trap(join(fx.home, "hooks", "pre-push"));
	assert.deepEqual(await ask(), { hook: true });
	assert.equal(existsSync(fx.marker), false, "none ran");

	fx.write(project, "art/deep/.gitattributes", "# *.png filter=lfs\n*.png filter=lfs-not\n");
	await raw(project, "add", "-A");
	await raw(project, "commit", "-q", "-m", "none");
	assert.deepEqual(await ask(), { hook: true });
	fx.write(project, "art/deep/.gitattributes", "*.psd filter=lfs diff=lfs merge=lfs -text\n");
	assert.deepEqual(await ask(), { hook: true }, "only what the commit holds");
	await raw(project, "commit", "-qam", "lfs");
	assert.deepEqual(await ask(), { cannot: "lfs", hook: true });
});

test("arrived: after a check, whether the remote's branch holds a commit, and undefined where a check can't tell", async (t) => {
	const fx = await pushing(t);
	const { project, raw, git } = fx;
	const old = await fx.tip("main");
	await fx.commit();
	const head = await fx.tip("main");
	const ask = (branch = "main", commit = head) => git.arrived(project, "origin", branch, commit);
	assert.deepEqual([await ask(), await ask("main", old), await ask("new")], [false, true, false]);
	await raw(project, "config", "remote.origin.pushurl", fx.other);
	assert.deepEqual([await ask(), await ask("main", old)], [undefined, true]);
	await raw(project, "config", "--unset", "remote.origin.pushurl");
	await raw(project, "config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
	assert.deepEqual([await ask(), await ask("new")], [false, undefined], "a clone of one branch");
	await raw(project, "config", "--add", "remote.origin.fetch", "^refs/heads/main");
	assert.equal(await ask(), undefined);
});

test("the commits to push and to pull: the newest 20 and how many; for a branch the remote doesn't have, those no branch of it has", async (t) => {
	const fx = await pushing(t);
	const { project, raw, git } = fx;
	assert.deepEqual(await git.commitList(project, "main", "push"), { tip: await fx.tip("main"), commits: [], total: 0 });
	for (let i = 0; i < MAX_COMMITS + 3; i++) await raw(project, "commit", "-q", "--allow-empty", "-m", `m ${i}`, "-m", "more");
	await raw(project, "config", "log.showSignature", "true");
	const list = (await git.commitList(project, "main", "push"))!;
	assert.deepEqual([list.tip, list.total, list.commits.length, list.commits[0]!.title, list.commits.at(-1)!.title], [await fx.tip("main"), MAX_COMMITS + 3, MAX_COMMITS, `m ${MAX_COMMITS + 2}`, "m 3"]);
	assert.ok(list.tip.startsWith(list.commits[0]!.id) && list.commits[0]!.id.length >= 7);
	await fx.theirs();
	await git.fetch(project, "origin");
	const [theirs, pull] = [await fx.tip("main", fx.bare), (await git.commitList(project, "main", "pull"))!];
	assert.deepEqual([pull.tip, pull.total, pull.commits.map(({ title }) => title)], [theirs, 1, ["c1"]]);
	await raw(project, "switch", "-q", "--no-track", "-c", "new", "origin/main");
	await raw(project, "commit", "-q", "--allow-empty", "--allow-empty-message", "-m", "");
	assert.deepEqual((await git.commitList(project, "new", "push"))!.commits.map(({ title }) => title), [""]);
	assert.equal(await git.commitList(project, "new", "pull"), undefined);
	await raw(project, "remote", "remove", "origin");
	assert.equal(await git.commitList(project, "main", "push"), undefined);
});

test("push: with 10,000 files, what can be pushed and the list of commits each take under 500 ms", async (t) => {
	const fx = await pushing(t);
	await manyFiles(fx, "many");
	const at = await fx.tip("many");
	const reads = { pushable: () => fx.git.pushable(fx.project, "origin", "many", at), commits: () => fx.git.commitList(fx.project, "many", "push") };
	for (const [name, read] of Object.entries(reads)) {
		const times: number[] = [];
		for (let i = 0; i < 3; i++) {
			const from = performance.now();
			await read();
			times.push(performance.now() - from);
		}
		assert.ok(Math.min(...times) < 500, `${name}: ${times.map(Math.round).join(", ")} ms`);
	}
});

// ── A clashing pull, merged in a folder of its own (ADR-0055) ──

/** `shared`, both sides changed, and a merge of the two started in a folder of its own. Nothing here may change the project folder. */
async function fixing(t: TestContext, base: Record<string, string>, mine: Record<string, string | null>, theirs: Record<string, string | null>) {
	const fx = await shared(t, base);
	const sides = { theirs: await fx.theirs(theirs), ours: await fx.mine(mine) };
	const before = untouched(fx.project);
	const path = join(fx.root, "worktrees", "pull-00000000000a");
	const refs = () => fx.raw(fx.project, "for-each-ref", "refs/heads");
	const branches = await refs();
	/** The project folder, and with `gone` its branches and worktrees too, are as before the merge began. */
	const same = async (gone = false) => {
		const { refs: were, ...folder } = before, { refs: are, ...now } = untouched(fx.project);
		assert.deepEqual(now, folder);
		assert.deepEqual(are.filter((ref) => !/^(pull-0{11}a|elsewhere) /.test(ref)), were);
		const worktrees = join(fx.project, ".git/worktrees");
		if (gone) assert.deepEqual([await refs(), existsSync(path), existsSync(worktrees) ? readdirSync(worktrees) : []], [branches, false, []]);
	};
	const start = () => fx.git.startFix(fx.project, path, sides);
	return { ...fx, sides, path, same, start };
}
async function started(...args: Parameters<typeof fixing>) {
	const fx = await fixing(...args);
	const made = await fx.start();
	assert.ok(made.ok, JSON.stringify(made));
	const { tree } = made, fix = { ...fx.sides, start: made.start, files: made.files };
	const look = async (kept: string[] = []) => {
		const { markers, undecided } = await fx.git.lookAtFix(tree, fix, kept);
		return { markers, undecided };
	};
	/** Looks, commits and lists what the card shows, by path. */
	const commit = async (kept: string[] = []) => {
		const seen = await fx.git.lookAtFix(tree, fix, kept);
		assert.deepEqual([seen.markers, seen.undecided], [[], []]);
		const sha = await fx.git.commitFix(tree, fix, seen, "Merge main from GitHub\n\nLokkit-Conversation: c-1\n");
		return { sha, ...await fx.git.filesOfFix(fx.project, fix, sha) };
	};
	const shows = (sha: string, file: string) => fx.raw(fx.project, "show", `${sha}:${file}`);
	const at = (name: string) => join(tree.worktree, name);
	return { ...fx, tree, fix, look, commit, shows, at };
}
const twenty = (first: string) => `${first}\n${Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n")}\n`;

test("fix, invariant 4: a clash of every kind is git's own half-finished merge in a folder of its own; nothing passes that has a marker or that nobody decided", async (t) => {
	const fx = await started(t,
		{ "a.txt": "base\n", "b b.txt": "base\n", bin: "x\0base", "ours-gone.txt": "base\n", "theirs-gone.txt": "base\n", "ren.txt": twenty("base"), "both.txt": twenty("two"), "clean.txt": "base\n" },
		{ "a.txt": "mine\n", "b b.txt": "mine\n", bin: "x\0mine", "ours-gone.txt": null, "theirs-gone.txt": "mine\n", "ren.txt": null, "moved.txt": twenty("mine"), "both.txt": null, "both-mine.txt": twenty("two"), "mine.md": "mine\n" },
		{ "a.txt": "theirs\n", "b b.txt": "theirs\n", bin: "x\0theirs", "ours-gone.txt": "theirs\n", "theirs-gone.txt": null, "ren.txt": twenty("theirs"), "both.txt": null, "both-theirs.txt": twenty("two"), "clean.txt": "theirs\n" });
	const { tree, fix } = fx;
	await fx.same();
	assert.equal(tree.branch, "lokkit/pull-00000000000a");
	assert.equal(await fx.raw(tree.worktree, "branch", "--show-current"), tree.branch);
	assert.equal(await fx.git.mergeHead(tree), fx.sides.theirs, "half-finished");
	assert.deepEqual([...fix.files].sort(), ["a.txt", "b b.txt", "bin", "both-mine.txt", "both-theirs.txt", "both.txt", "moved.txt", "ours-gone.txt", "theirs-gone.txt"]);
	assert.match(await fx.raw(tree.worktree, "status", "--porcelain"), /^UU a\.txt$/m, "git still says which files clash");
	assert.equal(readFileSync(fx.at("a.txt"), "utf8"), `<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> ${fx.sides.theirs}\n`);
	const quiet = ["bin", "both-mine.txt", "both-theirs.txt", "ours-gone.txt", "theirs-gone.txt"];
	assert.deepEqual(await fx.look(), { markers: ["a.txt", "b b.txt", "moved.txt"], undecided: quiet });
	assert.deepEqual((await fx.look(["a.txt", "bin"])).markers, ["a.txt", "b b.txt", "moved.txt"], "keeping a file is no answer to its markers");
	fx.write(tree.worktree, "a.txt", "both\n");
	fx.write(tree.worktree, "b b.txt", "theirs\n>>>>>>> x\n");
	fx.write(tree.worktree, "moved.txt", twenty("mine and theirs"));
	writeFileSync(fx.at("bin"), "x\0theirs");
	rmSync(fx.at("ours-gone.txt"));
	rmSync(fx.at("both-theirs.txt"));
	assert.deepEqual(await fx.look(["theirs-gone.txt"]), { markers: ["b b.txt"], undecided: ["both-mine.txt"] });
	fx.write(tree.worktree, "b b.txt", "theirs\n");
	fx.write(tree.worktree, "extra.txt", "the agent's\n");
	const { sha, files, total } = await fx.commit(["theirs-gone.txt", "both-mine.txt"]);
	await fx.same();
	const by = new Map(files.map((file) => [file.path, file]));
	assert.equal(total, 10);
	assert.deepEqual(files.map((file) => file.path).at(-1), "extra.txt", "what clashed comes first");
	assert.deepEqual(Object.fromEntries(files.map(({ path, side, also }) => [path, side ?? (also ? "also" : "by hand")])), {
		"a.txt": "by hand", "b b.txt": "theirs", bin: "theirs", "both-mine.txt": "yours", "both-theirs.txt": "deleted", "both.txt": "deleted", "moved.txt": "by hand", "ours-gone.txt": "deleted", "theirs-gone.txt": "yours", "extra.txt": "also",
	});
	assert.match(by.get("a.txt")!.diff!, /^@@ .*\n-<<<<<<< HEAD\n-mine\n-=======\n-theirs\n->>>>>>> [0-9a-f]{40}\n\+both$/);
	assert.equal(by.get("extra.txt")!.diff, "@@ -0,0 +1 @@\n+the agent's");
	assert.equal(by.get("b b.txt")!.diff, undefined, "one side taken whole says so in a word");
	assert.equal(await fx.shows(sha, "clean.txt"), "theirs");
	assert.equal(await fx.raw(fx.project, "log", "-1", "--format=%P%n%B", sha), `${fx.sides.ours} ${fx.sides.theirs}\nMerge main from GitHub\n\nLokkit-Conversation: c-1`);
	assert.equal(await fx.git.branchTip(fx.project, tree.branch), sha);
	assert.equal(await fx.raw(tree.worktree, "status", "--porcelain"), "", "nothing is under way there any more");
	// The user's branch can go there, and what they have uncommitted stays.
	assert.deepEqual(await fx.git.pullTo(fx.project, "main", { from: fx.sides.ours, commit: sha }), { ok: true });
	assert.equal(await fx.raw(fx.project, "rev-parse", "HEAD"), sha);
});

test("fix: a correction after the merge commit is looked at the same way, new markers too, and makes a new commit with the same two parents", async (t) => {
	const marked = "<<<<<<< HEAD\nan example\n=======\nof a conflict\n>>>>>>> main\n";
	const fx = await started(t, { "a.txt": "base\n", "lock.json": "base\n", ".gitattributes": "lock.json -diff\n", ".gitignore": "*.log\n" }, { "a.txt": "mine\n", "lock.json": "mine\n", "docs.md": marked }, { "a.txt": "theirs\n", "lock.json": "theirs\n", "theirs.md": marked });
	const { tree } = fx;
	assert.deepEqual(await fx.look(), { markers: ["a.txt", "lock.json"], undecided: [] }, "not the texts that hold an example of one, but a file git shows no diff of");
	fx.write(tree.worktree, "a.txt", "mine\ntheirs\n");
	fx.write(tree.worktree, "lock.json", `mine\n>>>>>>> ${fx.sides.theirs}\n`);
	assert.deepEqual((await fx.look()).markers, ["lock.json"]);
	fx.write(tree.worktree, "lock.json", "both\n");
	fx.write(tree.worktree, "notes.log", "ignored\n");
	const first = await fx.commit();
	assert.equal(await fx.raw(fx.project, "ls-tree", "-r", "--name-only", first.sha), ".gitattributes\n.gitignore\na.txt\ndocs.md\nlock.json\ntheirs.md", "no ignored file");
	assert.deepEqual(first.files.map(({ path, word }) => [path, word]), [["a.txt", undefined], ["lock.json", "binary"]]);
	fx.write(tree.worktree, "a.txt", "mine\n<<<<<<< HEAD\nx\n=======\n");
	assert.deepEqual(await fx.look(), { markers: ["a.txt"], undecided: [] });
	fx.write(tree.worktree, "a.txt", "better\n");
	const second = await fx.commit();
	assert.notEqual(second.sha, first.sha);
	assert.equal(await fx.raw(fx.project, "log", "-1", "--format=%P", second.sha), `${fx.sides.ours} ${fx.sides.theirs}`);
	assert.equal(await fx.shows(second.sha, "a.txt"), "better");
	// Back to what git left: undecided again, unless it is named.
	fx.write(tree.worktree, "a.txt", "theirs\n");
	assert.equal((await fx.commit()).files[0]!.side, "theirs");
	// The agent made the commit itself: Lokkit's own stands in its place.
	fx.write(tree.worktree, "a.txt", "by the agent\n");
	await fx.raw(tree.worktree, "commit", "-qam", "The agent's");
	const last = await fx.commit();
	assert.equal(await fx.raw(fx.project, "log", "-1", "--format=%P %s", last.sha), `${fx.sides.ours} ${fx.sides.theirs} Merge main from GitHub`);
	// On another branch there, nothing is committed.
	await fx.raw(tree.worktree, "switch", "-q", "-c", "elsewhere");
	await assert.rejects(fx.commit(), /not lokkit\/pull-/);
	await fx.same();
});

test("fix, invariant 4: agent settings files are as git merged them, whatever the agent wrote; what is written after the look isn't committed", async (t) => {
	const json = (a: string, b: string) => `{\n  "a": ${a},\n${Array.from({ length: 8 }, (_, i) => `  "x${i}": 0,\n`).join("")}  "b": ${b}\n}\n`;
	const fx = await started(t, { "a.txt": "base\n", ".claude/settings.json": json("0", "0") }, { "a.txt": "mine\n", ".claude/settings.json": json("1", "0") }, { "a.txt": "theirs\n", ".claude/settings.json": json("0", "2"), ".codex/config.toml": "theirs = 1\n" });
	const { tree, git, fix } = fx;
	fx.write(tree.worktree, "a.txt", "both\n");
	fx.write(tree.worktree, ".claude/settings.json", json("9", "9"));
	fx.write(tree.worktree, ".claude/settings.local.json", "{}\n");
	rmSync(fx.at(".codex/config.toml"));
	const seen = await git.lookAtFix(tree, fix);
	fx.write(tree.worktree, "a.txt", "<<<<<<< later\n");
	const sha = await git.commitFix(tree, fix, seen, "m\n");
	assert.deepEqual([await fx.shows(sha, "a.txt"), await fx.shows(sha, ".claude/settings.json"), await fx.shows(sha, ".codex/config.toml")], ["both", json("1", "2").trim(), "theirs = 1"]);
	assert.doesNotMatch(await fx.raw(fx.project, "ls-tree", "-r", "--name-only", sha), /settings\.local/);
	assert.deepEqual((await git.filesOfFix(fx.project, fix, sha)).files.map((file) => file.path), ["a.txt"]);
	assert.deepEqual((await fx.look()).markers, ["a.txt"]);
	await fx.same();
});

test("fix: refused in words before anything is made: a clash in agent settings, no identity, and histories with nothing in common", async (t) => {
	const settings = await fixing(t, { ".claude/settings.json": "base\n" }, { ".claude/settings.json": "mine\n" }, { ".claude/settings.json": "theirs\n" });
	assert.deepEqual(await settings.start(), { ok: false, error: "Both versions changed .claude/settings.json, and Lokkit never merges agent settings files. To merge the two versions yourself, run git pull in Terminal." });
	const nobody = await fixing(t, { "a.txt": "base\n" }, { "a.txt": "mine\n" }, { "a.txt": "theirs\n" });
	writeFileSync(join(nobody.home, ".gitconfig"), "[user]\n\tuseConfigOnly = true\n");
	assert.deepEqual(await nobody.start(), { ok: false, error: "Git has no user.name and user.email here, so Lokkit can't merge the two. Set them, then pull again." });
	const strangers = await fixing(t, { "a.txt": "base\n" }, { "a.txt": "mine\n" }, { "a.txt": "theirs\n" });
	const alone = await strangers.raw(strangers.project, "commit-tree", `${strangers.sides.theirs}^{tree}`, "-m", "alone");
	strangers.sides.theirs = alone;
	assert.deepEqual(await strangers.start(), { ok: false, error: "git says: refusing to merge unrelated histories" });
	const clean = await fixing(t, {}, { "b.txt": "mine\n" }, { "c.txt": "theirs\n" });
	assert.match((await clean.start() as { error: string }).error, /don't clash any more/);
	for (const fx of [settings, nobody, strangers, clean]) {
		assert.equal(existsSync(join(fx.project, ".git/worktrees")), false, "nothing was made");
		await fx.same();
		assert.equal(existsSync(fx.path), false);
	}
	await assert.rejects(clean.git.dropFix(clean.project, clean.other), /isn't the folder of a merge/);
	assert.ok(existsSync(clean.other));
	// What stands there already is nobody's to delete.
	nobody.write(nobody.path, "keep.txt", "keep\n");
	writeFileSync(join(nobody.home, ".gitconfig"), "[user]\n\tname = T\n\temail = t@example.invalid\n");
	await assert.rejects(nobody.start(), /is there already/);
	assert.ok(existsSync(join(nobody.path, "keep.txt")));
});

test("fix: a start that is cut off, or goes otherwise than worked out, leaves no folder and no branch; signing, hooks and the user's own merge settings change nothing", async (t) => {
	const fx = await fixing(t, { "a.txt": "base\n" }, { "a.txt": "mine\n" }, { "a.txt": "theirs\n" });
	const real = (await run("which", ["git"])).stdout.trim();
	const shim = async (does: string) => {
		const bin = join(fx.root, `bin-${does.length}`);
		fx.write(bin, "git", `#!/bin/sh\ncase " $* " in ${does} esac\nexec '${real}' "$@"\n`);
		chmodSync(join(bin, "git"), 0o755);
		return new Git({ PATH: `${bin}:${process.env.PATH}`, HOME: fx.home }).startFix(fx.project, fx.path, fx.sides);
	};
	assert.match((await shim(`*" merge "*--no-commit*) echo "fatal: no" >&2; exit 128;;`) as { error: string }).error, /^git says: /);
	await fx.same(true);
	assert.deepEqual(await shim(`*" merge "*--no-commit*) '${real}' "$@"; echo other > a.txt; exit 1;;`), { ok: false, error: "git started the merge in another way than Lokkit worked out." });
	await fx.same(true);
	await assert.rejects(shim(`*" worktree add "*) '${real}' "$@"; exit 1;;`));
	await fx.same(true);
	// Lokkit itself ended in the middle: whatever is there goes, and once more changes nothing.
	const add = () => fx.raw(fx.project, "worktree", "add", "-q", "-b", "lokkit/pull-00000000000a", fx.path, fx.sides.ours);
	await add();
	await fx.raw(fx.project, "worktree", "lock", "--reason", "initializing", fx.path);
	await fx.git.dropFix(fx.project, fx.path);
	await fx.same(true);
	await add();
	rmSync(fx.path, { recursive: true });
	await fx.git.dropFix(fx.project, fx.path);
	await fx.same(true);
	await add();
	writeFileSync(join(fx.path, ".git"), "gitdir: /nowhere\n");
	symlinkSync(fx.project, join(fx.path, "link"));
	for (let i = 0; i < 2; i++) await fx.git.dropFix(fx.project, fx.path);
	await fx.same(true);
	// The user's own config.
	const hooks = join(fx.root, "hooks");
	for (const name of ["pre-commit", "post-checkout", "pre-merge-commit", "post-merge", "commit-msg", "reference-transaction"]) fx.trap(join(hooks, name));
	writeFileSync(join(fx.home, ".gitconfig"), `[user]\n\tname = T\n\temail = t@example.invalid\n[commit]\n\tgpgSign = true\n[gpg]\n\tprogram = ${fx.trap(join(fx.root, "gpg"))}\n[core]\n\thooksPath = ${hooks}\n[merge]\n\tconflictStyle = diff3\n[rerere]\n\tenabled = true\n`);
	const made = await fx.start();
	assert.ok(made.ok, JSON.stringify(made));
	const fix = { ...fx.sides, ...made };
	assert.doesNotMatch(readFileSync(join(fx.path, "a.txt"), "utf8"), /\|\|\|\|/);
	fx.write(fx.path, "a.txt", "both\n");
	const sha = await fx.git.commitFix(made.tree, fix, await fx.git.lookAtFix(made.tree, fix), "m\n");
	assert.doesNotMatch(await fx.raw(fx.project, "cat-file", "-p", sha), /gpgsig/);
	assert.equal(existsSync(fx.marker), false);
	await fx.git.dropFix(fx.project, fx.path);
	await fx.same(true);
});

test("fix: 200 of 230 files are read in under a second, and what is too long to show says so", async (t) => {
	const all = (text: string) => Object.fromEntries(Array.from({ length: 230 }, (_, i) => [`f${String(i).padStart(3, "0")}.txt`, `${text}\n`]));
	const fx = await started(t, all("base"), all("mine"), all("theirs"));
	for (const path of fx.fix.files) fx.write(fx.tree.worktree, path, "both\n");
	fx.write(fx.tree.worktree, "f000.txt", "x".repeat(DIFF_CAP + 1));
	const seen = await fx.git.lookAtFix(fx.tree, fx.fix);
	const sha = await fx.git.commitFix(fx.tree, fx.fix, seen, "m\n");
	const from = performance.now();
	const { files, total } = await fx.git.filesOfFix(fx.project, fx.fix, sha);
	const took = performance.now() - from;
	assert.deepEqual([files.length, total, files[0]!.word, files.slice(1).every((file) => file.diff !== undefined)], [MAX_LISTED, 230, "long", true]);
	assert.ok(took < 1000, `${took} ms`);
});

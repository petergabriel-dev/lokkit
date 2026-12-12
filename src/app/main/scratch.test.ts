import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Git } from "./git.ts";
import { worktreesRoot } from "./policy.ts";
import { Scratches } from "./scratch.ts";
import { projectKey } from "./store.ts";

const run = promisify(execFile);
const THREAD = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const THIRD = "33333333-3333-4333-8333-333333333333";

// A temp home with a git identity, a project with one commit, and Scratches whose root sits in that home.
async function fixture(t: TestContext, options: { setup?: string; setupTimeoutMs?: number; commit?: boolean } = {}) {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-scratch-")));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const home = join(base, "home");
	const project = join(base, "work", "app");
	mkdirSync(home, { recursive: true });
	mkdirSync(project, { recursive: true });
	writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Test User\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n");
	const env = { PATH: process.env.PATH, HOME: home };
	const raw = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, env: { ...env, GIT_CONFIG_NOSYSTEM: "1" } })).stdout.trim();
	await raw(project, "init", "-q");
	writeFileSync(join(project, "a.txt"), "one\n");
	if (options.commit !== false) {
		await raw(project, "add", "-A");
		await raw(project, "commit", "-q", "-m", "base");
	}
	const git = new Git(env);
	const root = worktreesRoot(home);
	const scratches = new Scratches({ git, env, root, setupCommand: () => options.setup, ...(options.setupTimeoutMs ? { setupTimeoutMs: options.setupTimeoutMs } : {}) });
	const worktrees = async () => (await git.worktreePaths(project)).slice(1);
	const ready = async (thread = THREAD, fresh = false) => {
		assert.deepEqual(scratches.request(project, thread, fresh), { status: "preparing" });
		await scratches.settled(project, thread);
		return scratches.request(project, thread);
	};
	return { base, home, project, env, raw, git, root, scratches, worktrees, ready, key: projectKey(project) };
}

test("a first request prepares a detached worktree at HEAD and moves it to the final path", async (t) => {
	const fx = await fixture(t);
	const { path, staging } = fx.scratches.paths(fx.project, THREAD);
	assert.equal(path, join(fx.root, fx.key, `s-${THREAD}`));
	assert.equal(staging, join(fx.root, fx.key, "staging", `s-${THREAD}`));
	const before = await fx.raw(fx.project, "status", "--porcelain");
	const branches = await fx.raw(fx.project, "branch", "--list");

	assert.deepEqual(fx.scratches.request(fx.project, THREAD), { status: "preparing" });
	assert.deepEqual(fx.scratches.request(fx.project, THREAD), { status: "preparing" }, "one preparation at a time");
	await fx.scratches.settled(fx.project, THREAD);
	const head = await fx.raw(fx.project, "rev-parse", "HEAD");
	assert.deepEqual(fx.scratches.request(fx.project, THREAD), { status: "ready", path, head });
	assert.deepEqual(await fx.worktrees(), [path]);
	assert.equal(await fx.raw(path, "rev-parse", "HEAD"), head);
	assert.equal(readFileSync(join(path, "a.txt"), "utf8"), "one\n");
	assert.ok(!existsSync(staging));
	assert.equal(await fx.raw(fx.project, "status", "--porcelain"), before, "the main checkout is unchanged");
	assert.equal(await fx.raw(fx.project, "branch", "--list"), branches, "no branch made");
});

test("invariant 2: the setup command runs only in staging, before the move", async (t) => {
	// It logs where it ran, and every final scratch path that exists while it runs.
	const fx = await fixture(t, { setup: 'echo "$PWD|$LOKKIT_WORKTREE|$LOKKIT_PROJECT" > "$HOME/SETUP_LOG"; for f in "$HOME"/.lokkit/worktrees/*/s-*; do test -e "$f" && echo "EXISTS $f" >> "$HOME/SETUP_LOG"; done; echo built > built.txt' });
	const { path, staging } = fx.scratches.paths(fx.project, THREAD);
	const answer = await fx.ready();
	assert.equal(readFileSync(join(fx.home, "SETUP_LOG"), "utf8"), `${staging}|${staging}|${fx.project}\n`, "it ran in staging, which LOKKIT_WORKTREE names, and the final path didn't exist yet");
	assert.ok(answer.status === "ready");
	assert.deepEqual(answer.setup, { exit: 0, timedOut: false, tail: "" });
	assert.equal(readFileSync(join(path, "built.txt"), "utf8"), "built\n", "what setup made moved with the worktree");
});

test("a failed or slow setup command still gives a ready scratch, with the result recorded", async (t) => {
	const failing = await fixture(t, { setup: "echo nope; exit 3" });
	const one = await failing.ready();
	assert.ok(one.status === "ready");
	assert.deepEqual(one.setup, { exit: 3, timedOut: false, tail: "nope\n" });

	const slow = await fixture(t, { setup: "sleep 5", setupTimeoutMs: 200 });
	const two = await slow.ready();
	assert.ok(two.status === "ready");
	assert.equal(two.setup?.timedOut, true);
	assert.ok(existsSync(two.path));
});

test("a project that isn't a git repository with a commit fails with the reason, and makes nothing", async (t) => {
	const fx = await fixture(t, { commit: false });
	const answer = await fx.ready();
	assert.deepEqual(answer, { status: "failed", error: `Lokkit can't make a scratch worktree: ${fx.project} isn't a git repository with a commit.` });
	assert.ok(!existsSync(join(fx.root, fx.key, `s-${THREAD}`)));

	const plain = join(fx.base, "plain");
	mkdirSync(plain);
	const scratches = new Scratches({ git: fx.git, env: fx.env, root: fx.root, setupCommand: () => undefined });
	scratches.request(plain, THREAD);
	await scratches.settled(plain, THREAD);
	assert.equal(scratches.request(plain, THREAD).status, "failed", "the failure is answered once");
	assert.equal(scratches.request(plain, THREAD).status, "preparing", "then the next call tries again");
	await scratches.settled(plain, THREAD);
});

test("a planted folder at the final path is refused and left alone", async (t) => {
	const fx = await fixture(t, { setup: `touch "$HOME/SETUP_RAN"` });
	const { path, staging } = fx.scratches.paths(fx.project, THREAD);
	mkdirSync(path, { recursive: true });
	writeFileSync(join(path, ".git"), "gitdir: /somewhere/else\n");
	writeFileSync(join(path, "mine.txt"), "planted\n");

	const answer = await fx.ready();
	assert.equal(answer.status, "failed");
	assert.ok(answer.status === "failed" && answer.error.includes(path) && /didn't make\. Ask the user to delete it\./.test(answer.error), JSON.stringify(answer));
	assert.equal(readFileSync(join(path, "mine.txt"), "utf8"), "planted\n");
	assert.equal(readFileSync(join(path, ".git"), "utf8"), "gitdir: /somewhere/else\n");
	assert.ok(!existsSync(staging));
	assert.ok(!existsSync(join(fx.home, "SETUP_RAN")), "nothing ran");
	assert.deepEqual(await fx.worktrees(), []);
});

test("a folder planted while setup runs makes the move fail, and the planted folder is left alone", async (t) => {
	const fx = await fixture(t);
	const { path } = fx.scratches.paths(fx.project, THREAD);
	// The setup command stands in for an agent that plants the folder between Lokkit's check and the move.
	const scratches = new Scratches({ git: fx.git, env: fx.env, root: fx.root, setupCommand: () => `mkdir '${path}' && echo planted > '${path}/mine.txt'` });
	scratches.request(fx.project, THREAD);
	await scratches.settled(fx.project, THREAD);
	const answer = scratches.request(fx.project, THREAD);
	assert.ok(answer.status === "failed" && /something is already there/.test(answer.error), JSON.stringify(answer));
	assert.deepEqual(readdirSync(path), ["mine.txt"]);
	assert.deepEqual(await fx.worktrees(), [], "the staged worktree was removed");
});

test("fresh on a ready scratch throws it away and prepares a new one from the current HEAD", async (t) => {
	const fx = await fixture(t);
	const first = await fx.ready();
	assert.ok(first.status === "ready");
	writeFileSync(join(first.path, "junk.txt"), "junk\n");
	writeFileSync(join(fx.project, "b.txt"), "two\n");
	await fx.raw(fx.project, "add", "b.txt");
	await fx.raw(fx.project, "commit", "-q", "-m", "second");

	const second = await fx.ready(THREAD, true);
	assert.ok(second.status === "ready");
	assert.equal(second.path, first.path);
	assert.equal(second.head, await fx.raw(fx.project, "rev-parse", "HEAD"));
	assert.notEqual(second.head, first.head);
	assert.ok(!existsSync(join(second.path, "junk.txt")));
	assert.ok(existsSync(join(second.path, "b.txt")));
	assert.deepEqual(await fx.worktrees(), [second.path]);
});

test("remove during preparation leaves nothing", async (t) => {
	const fx = await fixture(t, { setup: "sleep 1" });
	const { path, staging } = fx.scratches.paths(fx.project, THREAD);
	assert.deepEqual(fx.scratches.request(fx.project, THREAD), { status: "preparing" });
	await new Promise((resolve) => setTimeout(resolve, 300));
	await fx.scratches.remove(fx.project, THREAD);
	assert.ok(!existsSync(path));
	assert.ok(!existsSync(staging));
	assert.deepEqual(await fx.worktrees(), []);
	assert.deepEqual(fx.scratches.request(fx.project, THREAD), { status: "preparing" }, "a later request starts again");
	await fx.scratches.settled(fx.project, THREAD);
	await fx.scratches.remove(fx.project, THREAD);
	assert.deepEqual(await fx.worktrees(), []);
});

test("remove of a ready scratch goes through git; remove of none does nothing", async (t) => {
	const fx = await fixture(t);
	const answer = await fx.ready();
	assert.ok(answer.status === "ready");
	writeFileSync(join(answer.path, "work.txt"), "uncommitted\n");
	await fx.scratches.remove(fx.project, THREAD);
	assert.ok(!existsSync(answer.path));
	assert.deepEqual(await fx.worktrees(), []);
	await fx.scratches.remove(fx.project, OTHER);
});

test("sweep never removes a Build worktree", async (t) => {
	const fx = await fixture(t);
	const head = await fx.raw(fx.project, "rev-parse", "HEAD");
	const folder = join(fx.root, fx.key);
	const build = (await fx.git.addWorktree(fx.project, join(folder, "b-000000000001"), "lokkit/b-000000000001", head)).worktree;
	const kept = (await fx.ready(THREAD)).status === "ready" ? fx.scratches.paths(fx.project, THREAD).path : "";
	// Left by a crash: a scratch and a staging worktree this process doesn't know.
	const left = join(folder, `s-${OTHER}`);
	const leftStaging = join(folder, "staging", `s-${THIRD}`);
	for (const path of [left, leftStaging]) await fx.raw(fx.project, "worktree", "add", "-q", "--detach", path);
	// Another project's scratch folder name under a different key, and a stray folder git doesn't know.
	const stray = join(folder, `s-${"4".repeat(8)}-4444-4444-8444-${"4".repeat(12)}`);
	mkdirSync(stray);

	const swept = await fx.scratches.sweep(fx.project, [THREAD]);
	assert.deepEqual(swept, { removed: [left, leftStaging], failed: [] });
	assert.deepEqual((await fx.worktrees()).sort(), [build, kept].sort());
	assert.ok(existsSync(build) && existsSync(kept) && existsSync(stray));
	assert.equal(await fx.raw(fx.project, "branch", "--list", "--format=%(refname:short)", "lokkit/*"), "lokkit/b-000000000001", "the Build's branch stays");

	// Without the thread kept, its scratch goes too; the Build's worktree still stays.
	assert.deepEqual(await fx.scratches.sweep(fx.project, []), { removed: [kept], failed: [] });
	assert.deepEqual(await fx.worktrees(), [build]);
});

test("row 68: the empty staging folder is gone after a ready preparation and after sweep", async (t) => {
	const fx = await fixture(t);
	const staging = join(fx.root, fx.key, "staging");
	assert.equal((await fx.ready()).status, "ready");
	assert.ok(!existsSync(staging), "removed after a ready preparation");
	assert.ok(existsSync(join(fx.root, fx.key)), "the project's folder stays");

	// A staging worktree left by a crash: sweep removes it through git, then the empty folder.
	await fx.raw(fx.project, "worktree", "add", "-q", "--detach", join(staging, `s-${OTHER}`));
	assert.deepEqual((await fx.scratches.sweep(fx.project, [THREAD])).failed, []);
	assert.ok(!existsSync(staging), "removed after sweep");
	// Sweeping again, with no staging folder, is no error.
	assert.deepEqual(await fx.scratches.sweep(fx.project, [THREAD]), { removed: [], failed: [] });
});

test("row 68: staging stays while another preparation runs, and a staging folder holding a file is kept", async (t) => {
	// Each preparation's setup waits for its own go file.
	const fx = await fixture(t, { setup: 'while [ ! -f "$HOME/go-$(basename "$PWD")" ]; do sleep 0.05; done' });
	const staging = join(fx.root, fx.key, "staging");
	assert.deepEqual(fx.scratches.request(fx.project, THREAD), { status: "preparing" });
	assert.deepEqual(fx.scratches.request(fx.project, OTHER), { status: "preparing" });
	writeFileSync(join(fx.home, `go-s-${THREAD}`), "");
	await fx.scratches.settled(fx.project, THREAD);
	assert.equal(fx.scratches.request(fx.project, THREAD).status, "ready");
	assert.ok(existsSync(staging), "kept while the other preparation runs");
	writeFileSync(join(fx.home, `go-s-${OTHER}`), "");
	await fx.scratches.settled(fx.project, OTHER);
	assert.ok(!existsSync(staging), "removed once none runs");

	// Something in staging that isn't Lokkit's: the plain rmdir leaves it, with no error.
	mkdirSync(staging);
	writeFileSync(join(staging, "keep.txt"), "mine\n");
	writeFileSync(join(fx.home, `go-s-${THIRD}`), "");
	assert.equal((await fx.ready(THIRD)).status, "ready");
	assert.equal(readFileSync(join(staging, "keep.txt"), "utf8"), "mine\n");
});

test("scratch.ts removes only through git and imports no Electron", () => {
	const source = readFileSync(join(fileURLToPath(new URL(".", import.meta.url)), "scratch.ts"), "utf8");
	assert.ok(!/from "electron"/.test(source));
	assert.ok(!/\brm\(|rmSync|rmdirSync|unlink|recursive:\s*true\s*,\s*force/.test(source), "no deleting files directly");
	// Row 68: only a plain rmdir of an empty folder, with no options object.
	const calls = source.split("\n").filter((line) => /\brmdir\(/.test(line));
	assert.equal(calls.length, 1, calls.join("\n"));
	for (const line of calls) assert.doesNotMatch(line.split(".catch(")[0]!, /\{|recursive/, line);
	assert.ok(!/child_process/.test(source), "git and the setup command run elsewhere");
});

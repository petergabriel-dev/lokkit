import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Builds, SETUP_TAIL_BYTES } from "./builds.ts";
import { Git } from "./git.ts";
import { worktreesRoot } from "./policy.ts";
import { projectKey, Store } from "./store.ts";

const run = promisify(execFile);
const THREAD = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const plan = (body = "do it") => `# Plan ${body}\n\n## Section 1 — Non-Functional Requirements\nx\n## Section 2 — Success Metrics\nx\n## Section 3 — Risks and Assumptions\nx\n## Section 4 — Tasks\n- [ ] ${body}\n- [ ] then more\n## Section 5 — Definition of Done\nx\n`;

// A temp home, a git project with one commit on `main`, fake CLIs, a store with a Codex thread and
// its saved plan, and Builds whose worktrees root sits in the temp home (so the temp check is off).
async function fixture(t: TestContext, options: { init?: boolean; setupTimeoutMs?: number } = {}) {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-builds-")));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const home = join(base, "home");
	const project = join(base, "work", "app");
	const bin = join(base, "bin");
	for (const dir of [home, project, bin]) mkdirSync(dir, { recursive: true });
	writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Test User\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n");
	for (const cli of ["claude", "codex"]) {
		writeFileSync(join(bin, cli), "#!/bin/sh\nexit 0\n");
		chmodSync(join(bin, cli), 0o755);
	}
	const env: Record<string, string | undefined> = { PATH: process.env.PATH, HOME: home, LOKKIT_CLAUDE_BIN: join(bin, "claude"), LOKKIT_CODEX_BIN: join(bin, "codex") };
	const raw = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1" } })).stdout.trim();
	if (options.init !== false) {
		await raw(project, "init", "-q");
		writeFileSync(join(project, "a.txt"), "one\n");
		await raw(project, "add", "-A");
		await raw(project, "commit", "-q", "-m", "base");
	}
	const store = new Store(join(base, "data"), { now: () => new Date("2026-12-11T12:00:00Z") });
	store.upsertThread(project, { id: THREAD, cli: "codex", mode: "plan", createdAt: "2026-12-11T12:00:00.000Z", lastActiveAt: "2026-12-11T12:00:00.000Z" });
	const saved = store.savePlan(project, THREAD, plan()).plan;
	const root = worktreesRoot(home);
	const git = new Git(env);
	const builds = new Builds({ store, git, env, root, temps: [], ...(options.setupTimeoutMs ? { setupTimeoutMs: options.setupTimeoutMs } : {}) });
	const branches = async () => (await raw(project, "branch", "--list", "lokkit/*", "--format=%(refname:short)")).split("\n").filter(Boolean);
	/** Nothing of a Build exists: no worktree folder, no branch, no record, and the plan is still a draft. */
	const untouched = async (planId = saved.id) => {
		assert.deepEqual(existsSync(join(root, projectKey(project))) ? readdirSync(join(root, projectKey(project))) : [], []);
		if (existsSync(join(project, ".git"))) assert.deepEqual(await branches(), []);
		assert.deepEqual(store.snapshot(project).builds, []);
		assert.equal(store.snapshot(project).plans.find((p) => p.id === planId)!.status, "draft");
	};
	return { base, home, project, bin, env, raw, store, saved, root, git, builds, branches, untouched };
}

const refused = async (result: Promise<{ ok: boolean; error?: string }>, pattern: RegExp) => {
	const value = await result;
	assert.equal(value.ok, false, "expected a refusal");
	assert.match(value.error!, pattern);
};

test("invariant 1: each refusal, from preflight and from start, leaves no worktree, branch or Build", async (t) => {
	const fx = await fixture(t);
	const { builds, project, saved, store, raw } = fx;
	const both = async (planId: string, pattern: RegExp, check = planId) => {
		await refused(builds.preflight(project, planId), pattern);
		await refused(builds.start(project, planId), pattern);
		if (store.snapshot(project).plans.some((p) => p.id === check && p.status === "draft")) await fx.untouched(check);
	};

	await both("p-000000000000", /no plan/);
	// The plan: not a draft, or with nothing to build.
	const cleared = store.savePlan(project, OTHER, plan("cleared")).plan;
	store.clearPlan(project, cleared.id, "user");
	await both(cleared.id, /is cleared; only a draft can be built/, saved.id);
	// A plan whose thread Lokkit doesn't know, with no request naming an agent.
	const unknown = store.savePlan(project, OTHER, plan("no agent named")).plan;
	await both(unknown.id, /doesn't know which agent should build/);

	// The CLI's binary is missing.
	const missing = new Builds({ store, git: fx.git, env: { ...fx.env, LOKKIT_CODEX_BIN: join(fx.bin, "nowhere") }, root: fx.root, temps: [] });
	await refused(missing.preflight(project, saved.id), /LOKKIT_CODEX_BIN points to .*nowhere, which isn't an executable file/);
	await refused(missing.start(project, saved.id), /isn't an executable file/);
	await fx.untouched();

	// No git identity.
	const empty = join(fx.base, "empty-home");
	mkdirSync(empty);
	const anonymousEnv = { ...fx.env, HOME: empty, XDG_CONFIG_HOME: empty };
	const anonymous = new Builds({ store, git: new Git(anonymousEnv), env: anonymousEnv, root: fx.root, temps: [] });
	await refused(anonymous.preflight(project, saved.id), /no user\.name and user\.email/);
	await refused(anonymous.start(project, saved.id), /no user\.name and user\.email/);
	await fx.untouched();

	// A Build id that isn't one, or is taken.
	await refused(builds.start(project, saved.id, "../../escape"), /That Build id can't be used/);
	await refused(builds.start(project, saved.id, "b-12"), /That Build id can't be used/);
	await fx.untouched();

	// Detached HEAD.
	await raw(project, "checkout", "-q", "--detach");
	await both(saved.id, /isn't on a branch \(detached HEAD\)/);
	await raw(project, "checkout", "-q", "main");

	// The project folder is inside a repository, not its top.
	const inner = join(project, "packages", "inner");
	mkdirSync(inner, { recursive: true });
	store.upsertThread(inner, { id: THREAD, cli: "codex", mode: "plan", createdAt: "x", lastActiveAt: "x" });
	const innerPlan = store.savePlan(inner, THREAD, plan()).plan;
	await refused(builds.preflight(inner, innerPlan.id), /inside a git repository, not at its top/);
	await refused(builds.start(inner, innerPlan.id), /inside a git repository, not at its top/);
	assert.deepEqual(store.snapshot(inner).builds, []);
	assert.equal(existsSync(join(fx.root, projectKey(inner))), false);
	await fx.untouched();

	// An active plan can't be built a second time.
	const started = await builds.start(project, saved.id);
	assert.ok(started.ok);
	await refused(builds.start(project, saved.id), /is active; only a draft can be built/);
	await refused(builds.start(project, unknown.id, started.build.id), /doesn't know which agent/);
	assert.deepEqual(await fx.branches(), [started.build.branch]);
});

test("invariant 1: a project that isn't a git repository, or has no commit, is refused", async (t) => {
	const fx = await fixture(t, { init: false });
	await refused(fx.builds.preflight(fx.project, fx.saved.id), /isn't a git repository/);
	await refused(fx.builds.start(fx.project, fx.saved.id), /isn't a git repository/);
	await fx.untouched();
	await fx.raw(fx.project, "init", "-q");
	await refused(fx.builds.preflight(fx.project, fx.saved.id), /has no commit yet/);
	await refused(fx.builds.start(fx.project, fx.saved.id), /has no commit yet/);
	await fx.untouched();
});

test("preflight reports what the confirmation shows and changes nothing", async (t) => {
	const fx = await fixture(t);
	const { builds, project, saved, store } = fx;
	const head = await fx.raw(project, "rev-parse", "HEAD");
	writeFileSync(join(project, "a.txt"), "changed, not committed\n");
	writeFileSync(join(project, "untracked.txt"), "new\n");
	const first = await builds.preflight(project, saved.id);
	assert.ok(first.ok);
	assert.match(first.preflight.build, /^b-[0-9a-f]{12}$/);
	assert.deepEqual(first.preflight, {
		plan: { id: saved.id, title: "Plan do it", taskCount: 2 }, cli: "codex", build: first.preflight.build, baseBranch: "main", baseSha: head,
		worktree: join(fx.root, projectKey(project), first.preflight.build), uncommitted: ["a.txt"],
	});
	// The planner's request names the agent, and the project's setup command is shown.
	store.requestBuild(project, { thread: THREAD }, saved.id, "claude");
	store.setSetupCommand(project, "npm ci");
	const second = await builds.preflight(project, saved.id);
	assert.ok(second.ok);
	assert.equal(second.preflight.cli, "claude");
	assert.equal(second.preflight.setupCommand, "npm ci");
	assert.equal(existsSync(fx.root), false, "no folder is made");
	assert.deepEqual(store.snapshot(project).builds, []);
	assert.deepEqual(await fx.branches(), []);
});

test("invariant 3: a started Build has a worktree on lokkit/<id> at the base commit, under Lokkit's worktrees only", async (t) => {
	const fx = await fixture(t);
	const { builds, project, saved, store, raw } = fx;
	const head = await raw(project, "rev-parse", "HEAD");
	writeFileSync(join(project, "a.txt"), "uncommitted in the project\n");
	const pre = await builds.preflight(project, saved.id);
	assert.ok(pre.ok);
	const result = await builds.start(project, saved.id, pre.preflight.build);
	assert.ok(result.ok, JSON.stringify(result));
	const { build, thread } = result;

	assert.equal(build.id, pre.preflight.build, "the Build the confirmation showed");
	assert.equal(build.worktree, join(fx.root, projectKey(project), build.id));
	assert.deepEqual({ ...build, thread: "", id: "", worktree: "", gitDir: "", branch: "" }, {
		id: "", plan: saved.id, thread: "", cli: "codex", status: "active", baseBranch: "main", baseSha: head, branch: "", worktree: "", gitDir: "",
		createdAt: "2026-12-11T12:00:00.000Z", ticks: [], followUps: [],
	});
	assert.equal(build.branch, `lokkit/${build.id}`);
	assert.equal(build.gitDir, join(project, ".git", "worktrees", build.id));
	assert.deepEqual([thread.id, thread.mode, thread.build, thread.cli], [build.thread, "build", build.id, "codex"]);
	assert.equal(store.snapshot(project).plans[0]!.status, "active");

	// On disk: the worktree, on its branch, at the base commit, without the project's uncommitted change.
	assert.equal(await raw(build.worktree, "symbolic-ref", "--short", "HEAD"), `lokkit/${build.id}`);
	assert.equal(await raw(build.worktree, "rev-parse", "HEAD"), head);
	assert.equal(readFileSync(join(build.worktree, "a.txt"), "utf8"), "one\n");
	assert.equal(await raw(project, "symbolic-ref", "--short", "HEAD"), "main", "the main checkout stays on its branch");
	assert.equal(readFileSync(join(project, "a.txt"), "utf8"), "uncommitted in the project\n");
	for (const dir of [join(fx.home, ".lokkit"), fx.root, join(fx.root, projectKey(project))]) assert.equal(statSync(dir).mode & 0o777, 0o700, dir);
	assert.equal(build.setup, undefined, "no setup command, no setup result");

	// A second plan builds beside it, in its own folder.
	const next = store.savePlan(project, THREAD, plan("another")).plan;
	const second = await builds.start(project, next.id);
	assert.ok(second.ok);
	assert.deepEqual(readdirSync(join(fx.root, projectKey(project))).sort(), [build.id, second.build.id].sort());
});

test("a failure before the Build is recorded removes the worktree and branch it made", async (t) => {
	const fx = await fixture(t);
	const { builds, project, saved, store } = fx;
	// Two approvals of one plan at once: one Build, and the other call cleans up after itself.
	const results = await Promise.all([builds.start(project, saved.id), builds.start(project, saved.id)]);
	const won = results.filter((r) => r.ok);
	const lost = results.filter((r) => !r.ok);
	assert.equal(won.length, 1);
	// Both passed the checks and made a worktree; the store let one record its Build.
	assert.match((lost[0] as { error: string }).error, /already has a Build/);
	assert.ok(won[0]!.ok);
	const { build } = won[0]!;
	assert.deepEqual(readdirSync(join(fx.root, projectKey(project))), [build.id]);
	assert.deepEqual(await fx.branches(), [build.branch]);
	assert.deepEqual(store.snapshot(project).builds.map((b) => b.id), [build.id]);
	assert.equal((await fx.raw(project, "worktree", "list", "--porcelain")).split("\n").filter((line) => line.startsWith("worktree ")).length, 2);

	// The worktrees folder for this project is a link to somewhere else: nothing is left there or recorded.
	const other = await fixture(t);
	const elsewhere = join(other.base, "elsewhere");
	mkdirSync(elsewhere);
	mkdirSync(other.root, { recursive: true });
	symlinkSync(elsewhere, join(other.root, projectKey(other.project)));
	await refused(other.builds.start(other.project, other.saved.id), /isn't one of Lokkit's own|isn't where Lokkit keeps/);
	assert.deepEqual(readdirSync(elsewhere), []);
	assert.deepEqual(await other.branches(), []);
	assert.deepEqual(other.store.snapshot(other.project).builds, []);
	assert.equal(other.store.snapshot(other.project).plans[0]!.status, "draft");
});

test("a failing and a timed-out setup command still give a Build with setup recorded", async (t) => {
	const fx = await fixture(t, { setupTimeoutMs: 3000 });
	const { builds, project, saved, store } = fx;

	// It runs in the worktree, with the two variables, stdin closed, and Electron's variables removed.
	const probe = 'printf "%s|%s|%s|" "$PWD" "$LOKKIT_PROJECT" "$LOKKIT_WORKTREE"; if read line; then echo "stdin open"; else echo "stdin closed"; fi; echo "to stderr" >&2; touch made-by-setup; exit 3';
	store.setSetupCommand(project, probe);
	const failing = await builds.start(project, saved.id);
	assert.ok(failing.ok, JSON.stringify(failing));
	const wt = failing.build.worktree;
	assert.deepEqual({ ...failing.build.setup, tail: "" }, { exit: 3, timedOut: false, tail: "" });
	assert.match(failing.build.setup!.tail, new RegExp(`^${wt}\\|${project}\\|${wt}\\|stdin closed\n`));
	assert.match(failing.build.setup!.tail, /to stderr/);
	assert.ok(existsSync(join(wt, "made-by-setup")));
	assert.equal(failing.build.status, "active", "a failed setup doesn't stop the Build");
	assert.deepEqual(store.snapshot(project).builds[0]!.setup, failing.build.setup);

	// Past the time limit: the whole process group is ended, and the Build still starts.
	const pidFile = join(fx.base, "setup.pid");
	store.setSetupCommand(project, `echo started; echo $$ > '${pidFile}'; sleep 600 & sleep 600`);
	const slowPlan = store.savePlan(project, THREAD, plan("slow")).plan;
	const before = Date.now();
	const slow = await builds.start(project, slowPlan.id);
	assert.ok(slow.ok, JSON.stringify(slow));
	assert.ok(Date.now() - before < 15_000);
	assert.deepEqual(slow.build.setup, { exit: null, timedOut: true, tail: "started\n" });
	const group = Number(readFileSync(pidFile, "utf8"));
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.throws(() => process.kill(-group, 0), /ESRCH/, "nothing of the setup command's group is left running");

	// A process left in the background doesn't hold the Build up once the shell has ended.
	store.setSetupCommand(project, "sleep 600 & echo done");
	const backgroundPlan = store.savePlan(project, THREAD, plan("background")).plan;
	const started = Date.now();
	const background = await builds.start(project, backgroundPlan.id);
	assert.ok(background.ok);
	assert.ok(Date.now() - started < 2500, "it didn't wait for the time limit");
	assert.deepEqual(background.build.setup, { exit: 0, timedOut: false, tail: "done\n" });

	// Only the last 4 KiB of output is kept.
	store.setSetupCommand(project, "i=0; while [ $i -lt 300 ]; do echo \"line $i 0123456789abcdef0123456789abcdef\"; i=$((i+1)); done; echo END");
	const noisyPlan = store.savePlan(project, THREAD, plan("noisy")).plan;
	const noisy = await builds.start(project, noisyPlan.id);
	assert.ok(noisy.ok);
	assert.equal(noisy.build.setup!.exit, 0);
	assert.equal(Buffer.byteLength(noisy.build.setup!.tail), SETUP_TAIL_BYTES);
	assert.ok(noisy.build.setup!.tail.endsWith("line 299 0123456789abcdef0123456789abcdef\nEND\n"));
});

test("invariant 3: discard removes worktree and branch and returns the plan to draft", async (t) => {
	const fx = await fixture(t);
	const { builds, project, saved, store } = fx;
	const started = await builds.start(project, saved.id);
	assert.ok(started.ok);
	const { build } = started;
	writeFileSync(join(build.worktree, "half-done.txt"), "uncommitted work\n");
	writeFileSync(join(build.worktree, "a.txt"), "changed\n");

	await refused(builds.discard(project, "b-999999999999"), /no Build/);
	await refused(builds.discard(project, "../x"), /no Build/);
	const done = await builds.discard(project, build.id);
	assert.ok(done.ok, JSON.stringify(done));
	assert.equal(done.build.status, "discarded");
	assert.equal(existsSync(build.worktree), false);
	assert.deepEqual(await fx.branches(), []);
	assert.equal(store.snapshot(project).plans[0]!.status, "draft");
	assert.equal(await fx.raw(project, "status", "--porcelain"), "", "the main checkout is untouched");
	await refused(builds.discard(project, build.id), /is discarded, so there's nothing to discard/);

	// The plan can be built again; this time the user had already deleted the folder and the branch.
	const again = await builds.start(project, saved.id);
	assert.ok(again.ok);
	rmSync(again.build.worktree, { recursive: true });
	await fx.raw(project, "worktree", "prune");
	await fx.raw(project, "branch", "-D", again.build.branch);
	const gone = await builds.discard(project, again.build.id);
	assert.ok(gone.ok, JSON.stringify(gone));
	assert.deepEqual(store.snapshot(project).builds.map((b) => b.status), ["discarded", "discarded"]);
	assert.equal(store.snapshot(project).plans[0]!.status, "draft");
});

test("invariant 3: a recorded path outside the root is never removed", async (t) => {
	const fx = await fixture(t);
	const { builds, project, saved, store } = fx;
	const started = await builds.start(project, saved.id);
	assert.ok(started.ok);
	const { build } = started;
	const statePath = join(fx.base, "data", projectKey(project), "state.json");
	const good = readFileSync(statePath, "utf8");
	const record = (worktree: string) => {
		const state = JSON.parse(good);
		state.builds[0].worktree = worktree;
		writeFileSync(statePath, JSON.stringify(state));
	};

	// A real git worktree of this project somewhere else, with work in it.
	const precious = join(fx.base, "precious");
	await fx.raw(project, "worktree", "add", "-q", "-b", "mine", precious);
	writeFileSync(join(precious, "work.txt"), "the user's own\n");
	// Another project's Build folder, and this Build's id under a root that isn't Lokkit's.
	const sibling = join(fx.root, "0".repeat(32), build.id);
	mkdirSync(sibling, { recursive: true });
	writeFileSync(join(sibling, "keep.txt"), "another project's\n");
	const lookalike = join(fx.base, "not-lokkit", projectKey(project), build.id);
	mkdirSync(lookalike, { recursive: true });

	for (const path of [precious, fx.home, project, sibling, lookalike, join(fx.root, projectKey(project)), join(build.worktree, "..", "..", "..", "..", "work", "app"), "/"]) {
		record(path);
		await refused(builds.discard(project, build.id), /won't remove .*: it isn't this Build's folder under Lokkit's worktrees/);
		assert.equal(store.snapshot(project).builds[0]!.status, "active", path);
	}
	// A path that doesn't exist, outside the root, isn't acted on either.
	record(join(fx.base, "missing", projectKey(project), build.id));
	await refused(builds.discard(project, build.id), /won't remove/);

	assert.equal(readFileSync(join(precious, "work.txt"), "utf8"), "the user's own\n");
	assert.equal(readFileSync(join(sibling, "keep.txt"), "utf8"), "another project's\n");
	assert.ok(existsSync(lookalike) && existsSync(join(project, "a.txt")) && existsSync(build.worktree));
	assert.deepEqual((await fx.raw(project, "branch", "--format=%(refname:short)")).split("\n").sort(), [build.branch, "main", "mine"].sort());

	// The Build's own folder swapped for a link to somewhere else: refused, and the target stays.
	writeFileSync(statePath, good);
	const moved = join(fx.base, "moved-aside");
	await fx.raw(project, "worktree", "move", build.worktree, moved);
	symlinkSync(precious, build.worktree);
	await refused(builds.discard(project, build.id), /isn't one of Lokkit's own|won't remove/);
	assert.equal(readFileSync(join(precious, "work.txt"), "utf8"), "the user's own\n");
	assert.equal(store.snapshot(project).builds[0]!.status, "active");
});

test("invariant 1: builds.ts has no Electron, deletes nothing itself, and no MCP tool reaches start or discard", () => {
	const here = fileURLToPath(new URL(".", import.meta.url));
	const source = readFileSync(join(here, "builds.ts"), "utf8");
	assert.ok(!/from "electron"/.test(source));
	assert.ok(!/execSync|execFileSync|spawnSync|shell:\s*true/.test(source));
	assert.ok(!/\brm(Sync)?\(|\brmdir|\bunlink/.test(source), "worktrees are removed through git only");
	for (const file of ["tools.ts", "channel.ts"]) {
		assert.ok(!/\.(start|discard|preflight)\(|new Builds\(/.test(readFileSync(join(here, file), "utf8")), `${file} reaches a Build's start or discard`);
	}
});

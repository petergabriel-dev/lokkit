import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { applyInit, check as checkDocs, planInit, update as updateDocs } from "../../docs/docs.ts";
import { ALL_DONE, Builds, MAX_PREFLIGHT_NAMES, SETUP_TAIL_BYTES, UNCOMMITTED_REFUSAL } from "./builds.ts";
import { DIFF_CAP, Git } from "./git.ts";
import { BUILD_CAP_REASON, worktreesRoot } from "./policy.ts";
import { PLAN_CHANGE_WAITING, projectKey, Store } from "./store.ts";

const run = promisify(execFile);
const THREAD = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const plan = (body = "do it") => `# Plan ${body}\n\n## Section 1 — Non-Functional Requirements\nx\n## Section 2 — Success Metrics\nx\n## Section 3 — Risks and Assumptions\nx\n## Section 4 — Tasks\n- [ ] ${body}\n- [ ] then more\n## Section 5 — Definition of Done\nx\n`;

// A temp home, a git project with one commit on `main`, fake CLIs, a store with a Codex thread and
// its saved plan, and Builds whose worktrees root sits in the temp home (so the temp check is off).
async function fixture(t: TestContext, options: { init?: boolean; setupTimeoutMs?: number; testTimeoutMs?: number; docs?: boolean; firstTask?: string; reviewDiffCap?: number } = {}) {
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
		if (options.docs) await applyInit(project, await planInit(project));
		await raw(project, "add", "-A");
		await raw(project, "commit", "-q", "-m", "base");
	}
	const store = new Store(join(base, "data"), { now: () => new Date("2026-12-11T12:00:00Z") });
	store.upsertThread(project, { id: THREAD, cli: "codex", mode: "plan", createdAt: "2026-12-11T12:00:00.000Z", lastActiveAt: "2026-12-11T12:00:00.000Z" });
	const saved = store.savePlan(project, THREAD, plan(options.firstTask)).plan;
	const root = worktreesRoot(home);
	const git = new Git(env);
	const builds = new Builds({ store, git, env, root, temps: [], ...(options.setupTimeoutMs ? { setupTimeoutMs: options.setupTimeoutMs } : {}), ...(options.testTimeoutMs ? { testTimeoutMs: options.testTimeoutMs } : {}), ...(options.reviewDiffCap ? { reviewDiffCap: options.reviewDiffCap } : {}) });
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
	assert.equal(lost.length, 1, "the other is refused, by the store or by git, whichever it met first");
	assert.ok(won[0]!.ok);
	const { build } = won[0]!;
	assert.deepEqual(readdirSync(join(fx.root, projectKey(project))), [build.id]);
	assert.deepEqual(await fx.branches(), [build.branch]);
	assert.deepEqual(store.snapshot(project).builds.map((b) => b.id), [build.id]);
	assert.equal((await fx.raw(project, "worktree", "list", "--porcelain")).split("\n").filter((line) => line.startsWith("worktree ")).length, 2);

	// The record can't be written (here the setup command locks the state folder): the worktree and branch go.
	const failing = await fixture(t);
	const stateDir = join(failing.base, "data", projectKey(failing.project));
	failing.store.setSetupCommand(failing.project, `touch ran-in-worktree && chmod 500 '${stateDir}'`);
	try {
		await refused(failing.builds.start(failing.project, failing.saved.id), /can't save this project's state/);
	} finally {
		chmodSync(stateDir, 0o700);
	}
	await failing.untouched();
	assert.equal((await failing.raw(failing.project, "worktree", "list", "--porcelain")).split("\n").filter((line) => line.startsWith("worktree ")).length, 1);

	// A folder already at the Build's path isn't this call's, so it's refused and left alone.
	const taken = await fixture(t);
	const pre = await taken.builds.preflight(taken.project, taken.saved.id);
	assert.ok(pre.ok);
	mkdirSync(pre.preflight.worktree, { recursive: true });
	writeFileSync(join(pre.preflight.worktree, "someone-elses.txt"), "keep\n");
	await refused(taken.builds.start(taken.project, taken.saved.id, pre.preflight.build), /already exists/);
	assert.equal(readFileSync(join(pre.preflight.worktree, "someone-elses.txt"), "utf8"), "keep\n");
	assert.deepEqual(taken.store.snapshot(taken.project).builds, []);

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

	// Only the last 4 KiB of output is kept. A 4th open Build would pass the cap (M6), so the first goes.
	assert.ok((await builds.discard(project, failing.build.id)).ok);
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
		assert.ok(!/\.(start|discard|preflight|merge|mergePreflight|requestChanges|review|finishMerge|createBuild|discardBuild|switchPlan|switchBuildPlan|dismissPlanChange|clearPlanChange|planChangeDelivered|markPlanChangeDelivered)\(|new Builds\(/.test(readFileSync(join(here, file), "utf8")), `${file} reaches a Build's start, merge, discard or plan switch`);
	}
	// Invariant 4: one call merges into the base branch, and one commits on it afterwards, both inside Builds.merge.
	assert.equal(source.match(/git\.merge\(/g)?.length, 1);
	assert.equal(source.match(/git\.commitPaths\(/g)?.length, 1);
	// Its second exception: docs setup's one commit on the user's branch, in actions.ts, after the user's confirmation (M4b).
	for (const file of readdirSync(here).filter((name) => /\.ts$/.test(name) && !/\.test\.ts$/.test(name) && name !== "builds.ts" && name !== "git.ts")) {
		const text = readFileSync(join(here, file), "utf8");
		const allowed = file === "actions.ts" ? text.replace("await git.commitPaths(project, paths, ", "") : text;
		assert.ok(!/\.(commitPaths|commitAll|mergeCheck)\(|git\.merge\(/.test(allowed), `${file} commits or merges`);
	}
	const actions = readFileSync(join(here, "actions.ts"), "utf8");
	const commit = actions.indexOf("await git.commitPaths(project, paths, ");
	const body = actions.slice(actions.indexOf("\tinitDocs(owner: number, project: string)"), actions.indexOf("\n\t}\n", actions.indexOf("\tinitDocs(owner")));
	assert.ok(commit > 0 && body.includes("await git.commitPaths(project, paths, "), "the commit is docs setup's own");
	assert.ok(body.indexOf("if (!await confirm(owner, docsInitConfirmation(") < body.indexOf("await git.commitPaths(") && body.includes("return CANCELED;"), "after the confirmation");
});

// ── Done signals ──

/** A started Build, its two tasks, and what's on its branch. */
async function building(t: TestContext, options: Parameters<typeof fixture>[1] = {}) {
	const fx = await fixture(t, options);
	const started = await fx.builds.start(fx.project, fx.saved.id);
	assert.ok(started.ok, JSON.stringify(started));
	const { build } = started;
	const [first, second] = fx.store.tracker(fx.project, build.id).tasks;
	const wt = build.worktree;
	/** The Build's commits after its base, oldest first: subject and full message. */
	const log = async () => (await fx.raw(fx.project, "log", "--reverse", "--format=%H%x1f%B%x1e", `${build.baseSha}..${build.branch}`)).split("\x1e").map((entry) => entry.trim()).filter(Boolean)
		.map((entry) => ({ sha: entry.split("\x1f")[0]!, message: entry.split("\x1f")[1]!.trim() }));
	const files = async (commit: string) => (await fx.raw(fx.project, "show", "--format=", "--name-only", commit)).split("\n").filter(Boolean).sort();
	const ticks = () => fx.store.snapshot(fx.project).builds.find((b) => b.id === build.id)!.ticks.map((tick) => tick.commit);
	const statePath = join(fx.base, "data", projectKey(fx.project), "state.json");
	return { ...fx, build, first: first!, second: second!, wt, log, files, ticks, statePath };
}

test("invariant 4: task_done commits the worktree on the Build's branch, ticks the task, and names the next", async (t) => {
	const fx = await building(t, { firstTask: "Add the `socket` guard,   with a title that runs on well past seventy-two characters to be cut" });
	const { builds, project, build, first, second, wt } = fx;
	const main = await fx.raw(project, "rev-parse", "main");
	writeFileSync(join(wt, "guard.ts"), "export const guard = true;\n");
	writeFileSync(join(wt, "a.txt"), "changed\n");
	builds.needsUser(project, build.id, "Which socket?");

	const done = await builds.taskDone(project, build.id, first.id, "  Added the guard\nand its test.  ");
	assert.ok(done.ok, JSON.stringify(done));
	assert.deepEqual({ ...done, commit: "" }, { ok: true, commit: "", repeated: false, ready: false, left: [], next: { id: second.id, title: "then more" }, message: `Committed. The next task is ${second.id}: then more` });
	assert.equal(await fx.raw(project, "rev-parse", build.branch), done.commit);
	assert.equal(await fx.raw(project, "rev-parse", `${done.commit}^`), build.baseSha);
	assert.equal(await fx.raw(project, "rev-parse", "main"), main, "the base branch doesn't move");
	assert.deepEqual(await fx.files(done.commit), ["a.txt", "guard.ts"]);
	// One line, runs of spaces made one, cut at 72 characters.
	const subject = "Add the `socket` guard, with a title that runs on well past seventy-two characters to be cut".slice(0, 72).trim();
	assert.equal(subject, "Add the `socket` guard, with a title that runs on well past seventy-two");
	assert.deepEqual(await fx.log(), [{ sha: done.commit, message: `${subject}\n\nAdded the guard and its test.\n\nLokkit-Build: ${build.id}\nLokkit-Task: ${first.id}` }]);
	assert.equal(await fx.raw(project, "log", "-1", "--format=%an <%ae>", done.commit), "Test User <test@example.invalid>");
	assert.deepEqual(fx.ticks(), [done.commit]);
	assert.equal(fx.store.snapshot(project).builds[0]!.needsUser, undefined, "the agent moved on, so it no longer waits");
	assert.equal(await fx.raw(wt, "status", "--porcelain"), "");

	// The last task: the Build is ready for review.
	const last = await builds.taskDone(project, build.id, second.id);
	assert.ok(last.ok);
	assert.deepEqual([last.ready, last.next, last.message], [true, undefined, ALL_DONE]);
	assert.equal(fx.store.snapshot(project).plans[0]!.status, "active", "nothing is merged or completed by a done signal");
});

test("invariant 1: wrong and made-up task ids are refused and nothing is committed", async (t) => {
	const fx = await building(t);
	const { builds, project, build, first, second, wt } = fx;
	writeFileSync(join(wt, "work.txt"), "work\n");
	const refusedAndUnchanged = async (result: Promise<{ ok: boolean; error?: string }>, pattern: RegExp) => {
		await refused(result, pattern);
		assert.deepEqual(await fx.log(), []);
		assert.deepEqual(fx.ticks(), []);
		assert.equal(await fx.raw(wt, "status", "--porcelain"), "?? work.txt", "the work is still there, unstaged");
	};
	const current = new RegExp(`so nothing was committed\\. The current task is ${first.id}: do it`);
	await refusedAndUnchanged(builds.taskDone(project, build.id, second.id), new RegExp(`"${second.id}" isn't the next task, ${current.source}`));
	await refusedAndUnchanged(builds.taskDone(project, build.id, "task-0000000000000000"), new RegExp(`isn't a task in this plan, ${current.source}`));
	for (const made of ["1", "", "do it", first.id.toUpperCase(), `${first.id} `, 7, null, undefined, { id: first.id }]) {
		await refusedAndUnchanged(builds.taskDone(project, build.id, made as string), current);
	}
	await refusedAndUnchanged(builds.taskDone(project, "b-999999999999", first.id), /no Build/);
	await refusedAndUnchanged(builds.taskDone(project, "../x", first.id), /no Build/);
	await refusedAndUnchanged(builds.changesDone(project, build.id), new RegExp(`isn't finished.*The current task is ${first.id}: do it`));

	// Once every task is committed there's no task left to signal.
	assert.ok((await builds.taskDone(project, build.id, first.id)).ok);
	assert.ok((await builds.taskDone(project, build.id, second.id)).ok);
	await refused(builds.taskDone(project, build.id, "task-0000000000000000"), /Every task in this Build is already committed/);
	assert.equal((await fx.log()).length, 2);
});

test("a repeated signal returns the same commit", async (t) => {
	const fx = await building(t);
	const { builds, project, build, first, second, wt } = fx;
	writeFileSync(join(wt, "one.txt"), "1\n");
	const done = await builds.taskDone(project, build.id, first.id);
	assert.ok(done.ok);
	writeFileSync(join(wt, "two.txt"), "work on the next task, not yet done\n");
	for (let i = 0; i < 3; i++) {
		const again = await builds.taskDone(project, build.id, first.id, "a different summary");
		assert.ok(again.ok);
		assert.deepEqual([again.commit, again.repeated, again.next?.id], [done.commit, true, second.id]);
	}
	assert.deepEqual((await fx.log()).map((c) => c.sha), [done.commit]);
	assert.deepEqual(fx.ticks(), [done.commit]);
	assert.equal(await fx.raw(wt, "status", "--porcelain"), "?? two.txt", "a repeat commits nothing of the next task");
});

test("invariant 5: two overlapping signals give one commit each, in order", async (t) => {
	const fx = await building(t);
	const { builds, project, build, first, second, wt } = fx;
	writeFileSync(join(wt, "one.txt"), "1\n");
	// Sent together, as a session and its sub-agent might: the second waits for the first.
	const [a, dup, b, early] = await Promise.all([
		builds.taskDone(project, build.id, first.id), builds.taskDone(project, build.id, first.id), builds.taskDone(project, build.id, second.id), builds.taskDone(project, build.id, second.id),
	]);
	assert.ok(a.ok && dup.ok && b.ok && early.ok, JSON.stringify([a, dup, b, early]));
	assert.deepEqual([a.repeated, dup.repeated, b.repeated, early.repeated], [false, true, false, true]);
	assert.equal(dup.commit, a.commit);
	assert.equal(early.commit, b.commit);
	assert.notEqual(a.commit, b.commit);
	assert.deepEqual((await fx.log()).map((c) => c.sha), [a.commit, b.commit], "one commit each, the first task's first");
	assert.equal(await fx.raw(project, "rev-parse", `${b.commit}^`), a.commit);
	assert.deepEqual(fx.ticks(), [a.commit, b.commit]);
	assert.deepEqual(await fx.files(a.commit), ["one.txt"]);

	// Out of order at the same moment: the later task is refused, the current one commits.
	const other = await building(t);
	const [late, now] = await Promise.all([other.builds.taskDone(other.project, other.build.id, other.second.id), other.builds.taskDone(other.project, other.build.id, other.first.id)]);
	assert.equal(late.ok, false);
	assert.ok(now.ok);
	assert.equal((await other.log()).length, 1);
});

test("invariant 4: a branch moved outside Lokkit refuses", async (t) => {
	const fx = await building(t);
	const { builds, project, build, first, second, wt } = fx;
	const done = await builds.taskDone(project, build.id, first.id);
	assert.ok(done.ok);
	const moved = /branch was changed outside Lokkit.*Lokkit commits nothing on top of that/;
	const gitIn = (...args: string[]) => fx.raw(wt, "-c", "commit.gpgsign=false", ...args);

	// A commit someone else made on the Build's branch.
	writeFileSync(join(wt, "by-hand.txt"), "by hand\n");
	await gitIn("add", "-A");
	await gitIn("commit", "-q", "-m", "a commit made by hand");
	const byHand = await gitIn("rev-parse", "HEAD");
	writeFileSync(join(wt, "task-two.txt"), "2\n");
	await refused(builds.taskDone(project, build.id, second.id), moved);
	await refused(builds.changesDone(project, build.id), moved);
	assert.equal(await gitIn("rev-parse", "HEAD"), byHand, "nothing was committed on top");
	assert.deepEqual(fx.ticks(), [done.commit]);
	assert.equal(await gitIn("status", "--porcelain"), "?? task-two.txt");

	// A hand-made commit that carries Lokkit's trailers for another task or another Build isn't taken as Lokkit's.
	for (const trailers of [`Lokkit-Build: ${build.id}\nLokkit-Task: ${first.id}`, `Lokkit-Build: b-999999999999\nLokkit-Task: ${second.id}`, `Lokkit-Task: ${second.id}`]) {
		await gitIn("reset", "-q", "--soft", done.commit);
		await gitIn("commit", "-q", "-m", `forged\n\n${trailers}`);
		await refused(builds.taskDone(project, build.id, second.id), moved);
		assert.deepEqual(fx.ticks(), [done.commit]);
	}
	// Two commits on top, even with the right trailers on the last, and a branch moved back.
	await gitIn("reset", "-q", "--soft", byHand);
	await gitIn("commit", "-q", "--allow-empty", "-m", `second on top\n\nLokkit-Build: ${build.id}\nLokkit-Task: ${second.id}`);
	await refused(builds.taskDone(project, build.id, second.id), moved);
	await gitIn("reset", "-q", "--soft", build.baseSha);
	await refused(builds.taskDone(project, build.id, second.id), moved);
	assert.deepEqual(fx.ticks(), [done.commit]);

	// Back where Lokkit left it, the Build goes on.
	await gitIn("reset", "-q", "--soft", done.commit);
	const resumed = await builds.taskDone(project, build.id, second.id);
	assert.ok(resumed.ok, JSON.stringify(resumed));
	assert.equal(await fx.raw(project, "rev-parse", `${resumed.commit}^`), done.commit);
});

test("crash repair: a commit Lokkit made but didn't record is ticked first, never made twice", async (t) => {
	const fx = await building(t);
	const { builds, project, build, first, second, wt, statePath } = fx;
	writeFileSync(join(wt, "one.txt"), "1\n");
	const done = await builds.taskDone(project, build.id, first.id);
	assert.ok(done.ok);
	// The app stopped after the commit and before the tick: the state has no tick for it.
	const forget = (field: "ticks" | "followUps") => {
		const state = JSON.parse(readFileSync(statePath, "utf8"));
		state.builds[0][field].pop();
		writeFileSync(statePath, JSON.stringify(state));
	};
	forget("ticks");
	assert.deepEqual(fx.ticks(), []);

	// The agent, resumed, signals the same task again.
	writeFileSync(join(wt, "two.txt"), "started on the next task\n");
	const again = await builds.taskDone(project, build.id, first.id);
	assert.ok(again.ok, JSON.stringify(again));
	assert.deepEqual([again.commit, again.repeated, again.next?.id], [done.commit, true, second.id]);
	assert.deepEqual(fx.ticks(), [done.commit]);
	assert.deepEqual((await fx.log()).map((c) => c.sha), [done.commit], "no second commit for the task");

	// Or it signals the next task: the lost tick is recorded first, then the next task is committed.
	forget("ticks");
	const next = await builds.taskDone(project, build.id, second.id);
	assert.ok(next.ok, JSON.stringify(next));
	assert.deepEqual(fx.ticks(), [done.commit, next.commit]);
	assert.deepEqual(await fx.files(next.commit), ["two.txt"]);
	assert.equal(next.ready, true);

	// The same for a follow-up commit.
	writeFileSync(join(wt, "fix.txt"), "fix\n");
	const change = await builds.changesDone(project, build.id, "Fixed it");
	assert.ok(change.ok && change.committed);
	forget("followUps");
	const after = await builds.changesDone(project, build.id);
	assert.ok(after.ok, JSON.stringify(after));
	assert.equal(after.committed, false);
	assert.deepEqual(fx.store.snapshot(project).builds[0]!.followUps.map((f) => [f.commit, f.summary]), [[change.commit, "Fixed it"]]);
	assert.equal((await fx.log()).length, 3);
});

test("generated docs files are in the task's commit", async (t) => {
	const fx = await building(t, { docs: true });
	const { builds, project, build, first, second, wt } = fx;
	const index = "docs/engineering/decisions/README.md";
	const before = readFileSync(join(wt, index), "utf8");
	const adr = "docs/engineering/decisions/ADR-0001-first.md";
	writeFileSync(join(wt, adr), "---\nid: ADR-0001\ntitle: The first decision\nstatus: Active\ndate: 2026-12-11\nreadWhen: always\n---\n\n# ADR-0001\n");
	const done = await builds.taskDone(project, build.id, first.id);
	assert.ok(done.ok, JSON.stringify(done));
	assert.deepEqual(await fx.files(done.commit), [adr, index]);
	const after = await fx.raw(project, "show", `${done.commit}:${index}`);
	assert.notEqual(`${after}\n`, before);
	assert.match(after, /ADR-0001/);
	assert.equal(await fx.raw(wt, "status", "--porcelain"), "");

	// A docs folder turned into a link that leads out of the worktree: refused, nothing written there, nothing committed.
	const outside = join(fx.base, "outside");
	mkdirSync(outside);
	rmSync(join(wt, "docs/engineering/decisions"), { recursive: true });
	symlinkSync(outside, join(wt, "docs/engineering/decisions"));
	await refused(builds.taskDone(project, build.id, second.id), /couldn't update the generated docs.*EOUTSIDE.*Nothing was committed/);
	assert.deepEqual(readdirSync(outside), []);
	assert.deepEqual(fx.ticks(), [done.commit]);
	assert.equal((await fx.log()).length, 1);
});

test("an empty task still gets a commit, and agent settings files stay out of it", async (t) => {
	const fx = await building(t);
	const { builds, project, build, first, second, wt } = fx;
	const empty = await builds.taskDone(project, build.id, first.id);
	assert.ok(empty.ok, JSON.stringify(empty));
	assert.deepEqual(await fx.files(empty.commit), []);
	assert.notEqual(empty.commit, build.baseSha);
	assert.deepEqual(fx.ticks(), [empty.commit]);

	// User decision of 2026-12-10 (checklist 10.1, BF2).
	mkdirSync(join(wt, ".claude"));
	writeFileSync(join(wt, ".claude", "settings.json"), '{"permissions":{"allow":["Edit"]}}\n');
	mkdirSync(join(wt, ".codex", "rules"), { recursive: true });
	writeFileSync(join(wt, ".codex", "rules", "x.rules"), "x\n");
	writeFileSync(join(wt, "real.txt"), "real work\n");
	const done = await builds.taskDone(project, build.id, second.id);
	assert.ok(done.ok);
	assert.deepEqual([...done.left].sort(), [".claude/settings.json", ".codex/rules/x.rules"]);
	assert.deepEqual(await fx.files(done.commit), ["real.txt"]);
	// With only settings files changed, changes_done has nothing to commit.
	const change = await builds.changesDone(project, build.id);
	assert.ok(change.ok);
	assert.deepEqual([change.committed, [...change.left].sort()], [false, [".claude/settings.json", ".codex/rules/x.rules"]]);
	assert.equal((await fx.log()).length, 2);
});

test("changes_done waits for every task, commits a follow-up when there are changes, and clears the change request either way", async (t) => {
	const fx = await building(t);
	const { builds, project, build, first, second, wt, store } = fx;
	await builds.taskDone(project, build.id, first.id);
	await refused(builds.changesDone(project, build.id, "too early"), /isn't finished/);
	const last = await builds.taskDone(project, build.id, second.id);
	assert.ok(last.ok);

	// The user asks for changes: the Build isn't ready until the agent signals them done.
	store.setPendingChange(project, build.id, "Rename it.");
	const repeat = await builds.taskDone(project, build.id, second.id);
	assert.ok(repeat.ok);
	assert.deepEqual([repeat.ready, repeat.message], [false, "Every task is committed. The user's change request is still open: call get_build."]);
	writeFileSync(join(wt, "renamed.txt"), "renamed\n");
	builds.needsUser(project, build.id, "Rename to what?");
	const changed = await builds.changesDone(project, build.id, "Renamed it,\nas asked");
	assert.ok(changed.ok, JSON.stringify(changed));
	assert.deepEqual({ ...changed, commit: "" }, { ok: true, committed: true, commit: "", left: [], message: "Committed your changes. Tell the user the Build is ready for review in Lokkit." });
	assert.equal(await fx.raw(project, "rev-parse", `${changed.commit}^`), last.commit);
	assert.equal((await fx.log()).at(-1)!.message, `Renamed it, as asked\n\nLokkit-Build: ${build.id}\nLokkit-Change: 1`);
	const recorded = store.snapshot(project).builds[0]!;
	assert.deepEqual(recorded.followUps.map((f) => [f.commit, f.summary]), [[changed.commit, "Renamed it, as asked"]]);
	assert.deepEqual([recorded.pendingChange, recorded.needsUser], [undefined, undefined]);
	assert.equal(store.tracker(project, build.id).ready, true);

	// Nothing changed: no commit, and the request is cleared all the same.
	store.setPendingChange(project, build.id, "Never mind.");
	const nothing = await builds.changesDone(project, build.id);
	assert.ok(nothing.ok);
	assert.deepEqual([nothing.committed, nothing.commit, nothing.message], [false, undefined, "Nothing had changed, so there's no new commit. Tell the user the Build is ready for review in Lokkit."]);
	assert.equal(store.snapshot(project).builds[0]!.pendingChange, undefined);
	assert.equal((await fx.log()).length, 3);
	// A second follow-up, with no summary.
	writeFileSync(join(wt, "more.txt"), "more\n");
	const more = await builds.changesDone(project, build.id);
	assert.ok(more.ok && more.committed);
	assert.equal((await fx.log()).at(-1)!.message, `Changes after review\n\nLokkit-Build: ${build.id}\nLokkit-Change: 2`);
});

test("needs_user stores a reason of 1 to 200 characters, user_replied clears it, and a finished Build takes no signal", async (t) => {
	const fx = await building(t);
	const { builds, project, build, first, store } = fx;
	for (const bad of ["", "  ", "x".repeat(201), 5, null]) await refused(Promise.resolve(builds.needsUser(project, build.id, bad as string)), /A reason is one line of 1 to 200 characters/);
	await refused(Promise.resolve(builds.needsUser(project, "b-999999999999", "x")), /no Build/);
	const waiting = builds.needsUser(project, build.id, "The plan names a table\nthat doesn't exist.");
	assert.ok(waiting.ok);
	assert.equal(store.snapshot(project).builds[0]!.needsUser!.reason, "The plan names a table that doesn't exist.");
	assert.equal((await fx.log()).length, 0, "it commits nothing");
	assert.ok(builds.userReplied(project, build.id).ok);
	assert.equal(store.snapshot(project).builds[0]!.needsUser, undefined);
	assert.ok(builds.userReplied(project, build.id).ok, "clearing twice is fine");

	const done = await builds.taskDone(project, build.id, first.id);
	assert.ok(done.ok);
	const discarded = await builds.discard(project, build.id);
	assert.ok(discarded.ok);
	await refused(builds.taskDone(project, build.id, fx.second.id), /is discarded; there's nothing left to do in it/);
	await refused(builds.changesDone(project, build.id), /is discarded/);
	await refused(Promise.resolve(builds.needsUser(project, build.id, "x")), /is discarded/);
	const repeat = await builds.taskDone(project, build.id, first.id);
	assert.ok(repeat.ok && repeat.repeated && repeat.commit === done.commit);
});

// ── Review and merge ──

/** A Build with both tasks committed: ready for review. */
async function ready(t: TestContext, options: Parameters<typeof fixture>[1] = {}) {
	const fx = await building(t, options);
	writeFileSync(join(fx.wt, "one.txt"), "1\n");
	const a = await fx.builds.taskDone(fx.project, fx.build.id, fx.first.id);
	writeFileSync(join(fx.wt, "two.txt"), "2\n");
	const b = await fx.builds.taskDone(fx.project, fx.build.id, fx.second.id);
	assert.ok(a.ok && b.ok);
	/** HEAD, branch, index and files of the main checkout, and what exists of the Build. */
	const snapshot = async () => ({
		head: await fx.raw(fx.project, "rev-parse", "HEAD"),
		on: await fx.raw(fx.project, "rev-parse", "--abbrev-ref", "HEAD"),
		index: await fx.raw(fx.project, "ls-files", "--stage"),
		status: await fx.raw(fx.project, "status", "--porcelain=v1", "--untracked-files=all"),
		files: readdirSync(fx.project, { recursive: true }).map(String).filter((f) => f !== ".git" && !f.startsWith(".git/")).sort()
			.map((f) => (statSync(join(fx.project, f)).isFile() ? `${f}=${readFileSync(join(fx.project, f), "utf8")}` : f)),
		merging: existsSync(join(fx.project, ".git", "MERGE_HEAD")),
		branches: await fx.raw(fx.project, "branch", "--format=%(refname:short) %(objectname)"),
		build: fx.store.snapshot(fx.project).builds.find((x) => x.id === fx.build.id)!.status,
		plan: fx.store.snapshot(fx.project).plans.find((x) => x.id === fx.saved.id)!.status,
		worktree: existsSync(fx.wt),
	});
	return { ...fx, a: a.commit, b: b.commit, snapshot };
}

test("review shows the branch as it is: commits with files and diffs, what's uncommitted, docs findings, setup, and how it would merge", async (t) => {
	const fx = await ready(t, { docs: true });
	const { builds, project, build, wt, store } = fx;
	store.setPendingChange(project, build.id, "Add a note.");
	writeFileSync(join(wt, "note.txt"), "a note\n");
	const change = await builds.changesDone(project, build.id, "Added the note");
	assert.ok(change.ok && change.committed);
	store.setSetup(project, build.id, { exit: 1, timedOut: false, tail: "npm ERR!" });

	const result = await builds.review(project, build.id);
	assert.ok(result.ok, JSON.stringify(result));
	const { review } = result;
	assert.deepEqual({ ...review, commits: [] }, {
		head: change.commit, title: "Plan do it", baseBranch: "main", branch: build.branch, baseMoved: false, commits: [], uncommitted: [], leftOut: [],
		docs: { errors: [], warnings: [] }, setup: { exit: 1, timedOut: false, tail: "npm ERR!" }, merge: { kind: "ff", regenerate: false, duplicateAdrs: [] },
	});
	assert.deepEqual(review.commits.map(({ sha, title, kind, files, truncated }) => ({ sha, title, kind, files, truncated })), [
		{ sha: fx.a, title: "do it", kind: "task", files: [{ status: "A", path: "one.txt" }], truncated: false },
		{ sha: fx.b, title: "then more", kind: "task", files: [{ status: "A", path: "two.txt" }], truncated: false },
		{ sha: change.commit, title: "Added the note", kind: "changes", files: [{ status: "A", path: "note.txt" }], truncated: false },
	]);
	assert.match(review.commits[0]!.diff, /^\+1$/m);
	assert.match(review.commits[2]!.diff, /^\+a note$/m);

	// Uncommitted work, a settings file Lokkit leaves out, and a docs problem, all in the worktree.
	writeFileSync(join(wt, "stray.txt"), "left behind\n");
	mkdirSync(join(wt, ".claude"));
	writeFileSync(join(wt, ".claude", "settings.local.json"), "{}\n");
	writeFileSync(join(wt, "docs/engineering/decisions/ADR-0001-first.md"), "---\nid: ADR-0001\n---\n");
	const second = await builds.review(project, build.id);
	assert.ok(second.ok);
	assert.deepEqual(second.review.uncommitted.sort(), ["docs/engineering/decisions/ADR-0001-first.md", "stray.txt"]);
	assert.deepEqual(second.review.leftOut, [".claude/settings.local.json"]);
	assert.ok(second.review.docs.errors.some((finding) => finding.path === "docs/engineering/decisions/README.md" && /Stale/.test(finding.message)));
	assert.ok(second.review.docs.errors.some((finding) => finding.path.endsWith("ADR-0001-first.md")));
	assert.deepEqual(second.review.merge, { refused: "The Build's worktree has changes that aren't committed. Ask the agent to finish them (Request changes), or discard the Build.", files: second.review.uncommitted });

	// A Build still in progress can be read, and says why it can't merge yet. A project without Lokkit's docs has no docs findings.
	const early = await building(t);
	writeFileSync(join(early.wt, "one.txt"), "1\n");
	await early.builds.taskDone(early.project, early.build.id, early.first.id);
	const partial = await early.builds.review(early.project, early.build.id);
	assert.ok(partial.ok);
	assert.equal(partial.review.commits.length, 1);
	assert.deepEqual(partial.review.docs, { errors: [], warnings: [] });
	assert.deepEqual(partial.review.merge, { refused: 'The Build isn\'t finished: its next task is "then more".' });
	await early.builds.discard(early.project, early.build.id);
	await refused(early.builds.review(early.project, early.build.id), /is discarded, so there's nothing to review/);
	await refused(early.builds.review(early.project, "b-999999999999"), /no Build/);
});

test("the diff cap marks truncated", async (t) => {
	const fx = await building(t, { reviewDiffCap: 2000 });
	const { builds, project, build, first, second, wt } = fx;
	// One commit past git.ts's cap for a single diff, then one small commit.
	writeFileSync(join(wt, "big.txt"), `${"0123456789abcdef".repeat(4)}\n`.repeat(Math.ceil((DIFF_CAP * 2) / 65)));
	await builds.taskDone(project, build.id, first.id);
	writeFileSync(join(wt, "small.txt"), "small\n");
	await builds.taskDone(project, build.id, second.id);
	const result = await builds.review(project, build.id);
	assert.ok(result.ok);
	const [big, small] = result.review.commits;
	assert.deepEqual([big!.truncated, big!.diff, big!.files], [true, "", [{ status: "A", path: "big.txt" }]], "past the review's whole cap, the diff is left out and the files still listed");
	assert.equal(small!.truncated, false);
	assert.match(small!.diff, /^\+small$/m);
	assert.deepEqual(result.review.merge, { kind: "ff", regenerate: false, duplicateAdrs: [] });

	// With room in the review, git's own cap cuts the one diff and marks it.
	const roomy = await building(t);
	writeFileSync(join(roomy.wt, "big.txt"), `${"0123456789abcdef".repeat(4)}\n`.repeat(Math.ceil((DIFF_CAP * 2) / 65)));
	await roomy.builds.taskDone(roomy.project, roomy.build.id, roomy.first.id);
	const cut = await roomy.builds.review(roomy.project, roomy.build.id);
	assert.ok(cut.ok);
	assert.equal(cut.review.commits[0]!.truncated, true);
	assert.ok(cut.review.commits[0]!.diff.length > 0 && Buffer.byteLength(cut.review.commits[0]!.diff) <= DIFF_CAP);
});

test("requestChanges needs a ready Build and a note, and holds the merge until the agent signals the changes done", async (t) => {
	const fx = await ready(t);
	const { builds, project, build, wt, store } = fx;
	for (const bad of ["", "   ", "x".repeat(2001), 5]) await refused(builds.requestChanges(project, build.id, bad as string), /change request is 1 to 2000 characters/);
	const asked = await builds.requestChanges(project, build.id, "Rename two.txt to second.txt.");
	assert.ok(asked.ok);
	assert.equal(asked.build.pendingChange!.note, "Rename two.txt to second.txt.");
	await refused(builds.requestChanges(project, build.id, "And another thing."), /has a change request its agent hasn't finished/);
	const held = await builds.review(project, build.id);
	assert.ok(held.ok);
	assert.deepEqual(held.review.merge, { refused: "The Build has a change request its agent hasn't finished." });
	await refused(builds.merge(project, build.id, held.review.head), /change request its agent hasn't finished/);

	writeFileSync(join(wt, "second.txt"), "2\n");
	rmSync(join(wt, "two.txt"));
	assert.ok((await builds.changesDone(project, build.id, "Renamed it")).ok);
	assert.equal(store.tracker(project, build.id).ready, true);

	// A Build that isn't finished takes no change request.
	const early = await building(t);
	await refused(early.builds.requestChanges(early.project, early.build.id, "x"), /isn't finished: its next task is "do it"/);
	await refused(early.builds.requestChanges(early.project, "b-999999999999", "x"), /no Build/);
});

test("invariant 4: each refusal leaves the main checkout's HEAD, index and files unchanged", async (t) => {
	const fx = await ready(t);
	const { builds, project, build, wt, store, raw } = fx;
	writeFileSync(join(project, "untracked.txt"), "the user's own\n");
	const reviewed = fx.b;
	/** `folder`: what an order would wait for, said of every refusal that is only about the folder (ADR-0052). */
	const refusedBoth = async (pattern: RegExp, files?: string[], head = reviewed, folder?: { reason: string; branch?: true }) => {
		const before = await fx.snapshot();
		for (const call of [builds.mergePreflight(project, build.id, head), builds.merge(project, build.id, head)]) {
			const result = await call;
			assert.equal(result.ok, false, "expected a refusal");
			assert.match((result as { error: string }).error, pattern);
			assert.deepEqual(result.files, files);
			assert.deepEqual("folder" in result ? result.folder : undefined, folder);
		}
		assert.deepEqual(await fx.snapshot(), before);
		assert.deepEqual([before.build, before.plan, before.worktree, before.merging], ["active", "active", true, false]);
	};

	// No review, or not this Build.
	for (const head of ["", "HEAD", "abc1234", reviewed.toUpperCase(), `${reviewed}0`]) await refusedBoth(/Review the Build before merging it/, undefined, head);
	await refused(builds.merge(project, build.id, undefined as never), /Review the Build before merging it/);
	await refused(builds.mergePreflight(project, build.id, null as never), /Review the Build before merging it/);
	const before = await fx.snapshot();
	await refused(builds.merge(project, "b-999999999999", reviewed), /no Build/);
	assert.deepEqual(await fx.snapshot(), before);

	// The worktree has uncommitted changes.
	writeFileSync(join(wt, "stray.txt"), "not committed\n");
	writeFileSync(join(wt, "one.txt"), "changed after the commit\n");
	await refusedBoth(/worktree has changes that aren't committed/, ["one.txt", "stray.txt"]);
	rmSync(join(wt, "stray.txt"));
	await raw(wt, "checkout", "-q", "--", "one.txt");

	// The main checkout has uncommitted tracked changes, or is on another branch.
	writeFileSync(join(project, "a.txt"), "the user is mid-edit\n");
	// M10c T8: Lokkit's own refusal, flagged so the review lists the open commit offers; no "Code conversation".
	await refusedBoth(/^Merge refused\. Nothing was changed\. The checkout has changes that aren't committed\. Commit them here or in each conversation, or with git, then merge again\.$/, ["a.txt"], reviewed, { reason: "The project folder has changes that aren't committed. Commit them, then try again." });
	for (const result of [await builds.mergePreflight(project, build.id, reviewed), await builds.merge(project, build.id, reviewed)]) assert.equal((result as { uncommitted?: true }).uncommitted, true);
	assert.equal((await builds.mergePreflight(project, build.id, "")).ok === false && "uncommitted" in (await builds.mergePreflight(project, build.id, "")), false, "only that refusal is flagged");
	await raw(project, "checkout", "-q", "--", "a.txt");
	await raw(project, "checkout", "-q", "-b", "elsewhere");
	await refusedBoth(/project is on elsewhere, not main\. Check out main, then merge/, undefined, reviewed, { reason: "The project is on elsewhere, not main. Check out main, then try again.", branch: true });
	await raw(project, "checkout", "-q", "--detach");
	await refusedBoth(/project is on no branch, not main/, undefined, reviewed, { reason: "The project is on no branch, not main. Check out main, then try again.", branch: true });
	await raw(project, "checkout", "-q", "main");
	await raw(project, "branch", "-q", "-D", "elsewhere");

	// The merge would conflict: the base changed a file the Build also added.
	writeFileSync(join(project, "one.txt"), "the base's own one.txt\n");
	await raw(project, "add", "one.txt");
	await raw(project, "commit", "-q", "-m", "the base adds one.txt too");
	await refusedBoth(/conflicts with main, so Lokkit won't merge it\. Nothing was changed/, ["one.txt"]);
	const conflicted = await builds.review(project, build.id);
	assert.ok(conflicted.ok);
	assert.equal(conflicted.review.baseMoved, true);
	assert.deepEqual(conflicted.review.merge, { refused: (conflicted.review.merge as { refused: string }).refused, files: ["one.txt"] });
	await raw(project, "reset", "-q", "--hard", "HEAD~1");

	// The Build's branch was changed outside Lokkit.
	await raw(wt, "commit", "-q", "--allow-empty", "-m", "by hand");
	const byHand = await raw(wt, "rev-parse", "HEAD");
	await refusedBoth(/branch was changed outside Lokkit, so Lokkit won't merge it/);
	await refusedBoth(/branch was changed outside Lokkit/, undefined, byHand);
	await raw(wt, "reset", "-q", "--soft", reviewed);

	// A change request is open, or a task is left.
	store.setPendingChange(project, build.id, "One more thing.");
	await refusedBoth(/change request its agent hasn't finished/);
	store.clearPendingChange(project, build.id);
	const early = await building(t);
	const main = await early.raw(early.project, "rev-parse", "main");
	await refused(early.builds.merge(early.project, early.build.id, early.build.baseSha), /isn't finished: its next task is "do it"/);
	assert.equal(await early.raw(early.project, "rev-parse", "main"), main);

	// After all of that, the same Build still merges.
	const merged = await builds.merge(project, build.id, reviewed);
	assert.ok(merged.ok, JSON.stringify(merged));
});

test("invariant 4: a commit added after the review is refused", async (t) => {
	const fx = await ready(t);
	const { builds, project, build, wt, store } = fx;
	const seen = await builds.review(project, build.id);
	assert.ok(seen.ok);
	assert.equal(seen.review.head, fx.b);
	// After the user read it, they asked for a change and the agent made one.
	store.setPendingChange(project, build.id, "One more thing.");
	writeFileSync(join(wt, "late.txt"), "not reviewed\n");
	const late = await builds.changesDone(project, build.id);
	assert.ok(late.ok && late.committed);

	const before = await fx.snapshot();
	for (const call of [builds.mergePreflight(project, build.id, seen.review.head), builds.merge(project, build.id, seen.review.head)]) {
		await refused(call, /The Build changed after you reviewed it\. Review it again, then merge/);
	}
	assert.deepEqual(await fx.snapshot(), before);
	assert.equal(existsSync(join(project, "late.txt")), false);

	// Reviewed again, it merges, with the late commit.
	const again = await builds.review(project, build.id);
	assert.ok(again.ok);
	assert.equal(again.review.head, late.commit);
	const merged = await builds.merge(project, build.id, again.review.head);
	assert.ok(merged.ok, JSON.stringify(merged));
	assert.equal(readFileSync(join(project, "late.txt"), "utf8"), "not reviewed\n");
});

test("invariant 4: fast-forward and merge-commit results", async (t) => {
	// Fast-forward: the base hasn't moved.
	const ff = await ready(t);
	writeFileSync(join(ff.project, "untracked.txt"), "the user's own\n");
	mkdirSync(join(ff.wt, ".claude"));
	writeFileSync(join(ff.wt, ".claude", "settings.json"), "{}\n");
	const pre = await ff.builds.mergePreflight(ff.project, ff.build.id, ff.b);
	assert.deepEqual(pre, { ok: true, preflight: { title: "Plan do it", baseBranch: "main", commits: 2, kind: "ff", head: ff.b, regenerate: false, duplicateAdrs: [] } });
	assert.equal(await ff.raw(ff.project, "rev-parse", "main"), ff.build.baseSha, "the preflight merges nothing");
	const merged = await ff.builds.merge(ff.project, ff.build.id, ff.b);
	assert.ok(merged.ok, JSON.stringify(merged));
	assert.deepEqual([merged.kind, merged.commit, merged.warnings], ["ff", ff.b, []]);
	assert.equal(await ff.raw(ff.project, "rev-parse", "main"), ff.b);
	assert.deepEqual([readFileSync(join(ff.project, "one.txt"), "utf8"), readFileSync(join(ff.project, "two.txt"), "utf8")], ["1\n", "2\n"]);
	assert.equal(await ff.raw(ff.project, "status", "--porcelain"), "?? untracked.txt");
	assert.equal(existsSync(join(ff.project, ".claude")), false, "the settings file Lokkit left out isn't in the project");
	// The Build is merged, its plan completed, and its worktree and branch are gone.
	assert.deepEqual([merged.build.status, merged.build.mergeCommit, merged.build.mergedAt], ["merged", ff.b, "2026-12-11T12:00:00.000Z"]);
	assert.equal(ff.store.snapshot(ff.project).plans[0]!.status, "completed");
	assert.equal(existsSync(ff.wt), false);
	assert.deepEqual(await ff.branches(), []);
	assert.equal((await ff.raw(ff.project, "worktree", "list", "--porcelain")).split("\n").filter((entry) => entry.startsWith("worktree ")).length, 1);
	// It's done once.
	await refused(ff.builds.merge(ff.project, ff.build.id, ff.b), /is merged, so there's nothing to merge/);
	await refused(ff.builds.discard(ff.project, ff.build.id), /is merged, so there's nothing to discard/);
	await refused(ff.builds.requestChanges(ff.project, ff.build.id, "x"), /is merged/);

	// Merge commit: the base moved, without touching the Build's files.
	const mc = await ready(t);
	writeFileSync(join(mc.project, "base.txt"), "moved\n");
	await mc.raw(mc.project, "add", "base.txt");
	await mc.raw(mc.project, "commit", "-q", "-m", "the base moves");
	const moved = await mc.raw(mc.project, "rev-parse", "HEAD");
	const seen = await mc.builds.review(mc.project, mc.build.id);
	assert.ok(seen.ok);
	assert.deepEqual([seen.review.baseMoved, seen.review.merge], [true, { kind: "merge", regenerate: false, duplicateAdrs: [] }]);
	const preMerge = await mc.builds.mergePreflight(mc.project, mc.build.id, mc.b);
	assert.ok(preMerge.ok);
	assert.equal(preMerge.preflight.kind, "merge");
	const result = await mc.builds.merge(mc.project, mc.build.id, mc.b);
	assert.ok(result.ok, JSON.stringify(result));
	assert.deepEqual([result.kind, result.warnings], ["merge", []]);
	assert.equal(await mc.raw(mc.project, "log", "-1", "--format=%s|%P", result.commit), `Merge Build: Plan do it|${moved} ${mc.b}`);
	assert.equal(await mc.raw(mc.project, "rev-parse", "main"), result.commit);
	assert.deepEqual(["one.txt", "two.txt", "base.txt"].map((file) => existsSync(join(mc.project, file))), [true, true, true]);
	assert.equal(result.build.mergeCommit, result.commit);
	assert.equal(existsSync(mc.wt), false);
	assert.deepEqual(await mc.branches(), []);
});

test("invariant 4: a Build starts from, commits beside and merges into a branch named fix/#12", async (t) => {
	const fx = await fixture(t);
	const { builds, project, raw, saved } = fx;
	await raw(project, "switch", "-q", "-c", "fix/#12");
	const main = await raw(project, "rev-parse", "main");
	const started = await builds.start(project, saved.id);
	assert.ok(started.ok, JSON.stringify(started));
	const { build } = started;
	assert.equal(build.baseBranch, "fix/#12");
	for (const [i, { id }] of fx.store.tracker(project, build.id).tasks.entries()) {
		writeFileSync(join(build.worktree, `${i}.txt`), `${i}\n`);
		assert.ok((await builds.taskDone(project, build.id, id)).ok);
	}
	const head = await raw(build.worktree, "rev-parse", "HEAD");
	// The base moves, so the merge is a commit of its own.
	writeFileSync(join(project, "base.txt"), "moved\n");
	await raw(project, "add", "base.txt");
	await raw(project, "commit", "-q", "-m", "the base moves");
	const seen = await builds.review(project, build.id);
	assert.ok(seen.ok);
	assert.deepEqual([seen.review.baseBranch, seen.review.merge], ["fix/#12", { kind: "merge", regenerate: false, duplicateAdrs: [] }]);
	const merged = await builds.merge(project, build.id, head);
	assert.ok(merged.ok, JSON.stringify(merged));
	assert.equal(await raw(project, "rev-parse", "refs/heads/fix/#12"), merged.commit);
	assert.equal(await raw(project, "rev-parse", "main"), main, "main didn't move");
	assert.deepEqual([existsSync(join(project, "0.txt")), existsSync(build.worktree), await fx.branches()], [true, false, []]);
});

test("the post-merge docs commit touches only generated files", async (t) => {
	const fx = await ready(t, { docs: true });
	const { builds, project, build, raw } = fx;
	// Meanwhile the base gained an ADR whose index entry was never generated.
	const adr = "docs/engineering/decisions/ADR-0001-first.md";
	writeFileSync(join(project, adr), "---\nid: ADR-0001\ntitle: The first decision\nstatus: Active\ndate: 2026-12-11\nreadWhen: always\n---\n\n# ADR-0001\n");
	await raw(project, "add", adr);
	await raw(project, "commit", "-q", "-m", "an ADR, index not rebuilt");
	writeFileSync(join(project, "untracked.txt"), "the user's own\n");

	const merged = await builds.merge(project, build.id, fx.b);
	assert.ok(merged.ok, JSON.stringify(merged));
	assert.deepEqual([merged.kind, merged.warnings], ["merge", []]);
	// Two commits on the base: the merge, then the docs commit, which holds the index alone.
	assert.equal(await raw(project, "rev-parse", "HEAD~1"), merged.commit);
	assert.equal(await raw(project, "show", "--format=%s", "--name-only", "HEAD"), "Update generated docs after merging Plan do it\n\ndocs/engineering/decisions/README.md");
	assert.match(readFileSync(join(project, "docs/engineering/decisions/README.md"), "utf8"), /ADR-0001/);
	assert.equal(await raw(project, "status", "--porcelain"), "?? untracked.txt");
	assert.equal(merged.build.mergeCommit, merged.commit);

	// With nothing to regenerate, the merge is the last commit.
	const plain = await ready(t, { docs: true });
	const done = await plain.builds.merge(plain.project, plain.build.id, plain.b);
	assert.ok(done.ok);
	assert.equal(await plain.raw(plain.project, "rev-parse", "HEAD"), done.commit);
});

// ── Plan changes (ADR-0018) ──

const revised = (...tasks: string[]) => `# Plan revised\n\n## Section 1 — Non-Functional Requirements\nx\n## Section 2 — Success Metrics\nx\n## Section 3 — Risks and Assumptions\nx\n## Section 4 — Tasks\n${tasks.map((title) => `- [ ] ${title}`).join("\n")}\n## Section 5 — Definition of Done\nx\n`;

/** A Build with its first task committed and a plan change proposed. */
async function proposing(t: TestContext) {
	const fx = await building(t);
	assert.ok((await fx.builds.taskDone(fx.project, fx.build.id, fx.first.id)).ok);
	const proposed = await fx.builds.proposePlanChange(fx.project, fx.build.id, "The second task can't be done as written.", "Split it in two.");
	assert.ok(proposed.ok, JSON.stringify(proposed));
	return fx;
}

test("a proposal is taken only from an active Build with none waiting, and done signals wait for the user's decision", async (t) => {
	const fx = await proposing(t);
	const { builds, project, build, second, wt } = fx;
	assert.deepEqual(fx.store.snapshot(project).builds[0]!.planChange, { reason: "The second task can't be done as written.", proposal: "Split it in two.", at: "2026-12-11T12:00:00.000Z" });
	await refused(builds.proposePlanChange(project, build.id, "Again.", "Again."), new RegExp(PLAN_CHANGE_WAITING));
	await refused(builds.proposePlanChange(project, build.id, "", "x"), /A reason is one line/);

	writeFileSync(join(wt, "more.ts"), "export {};\n");
	const commits = (await fx.log()).length;
	for (const signal of [builds.taskDone(project, build.id, second.id), builds.changesDone(project, build.id)]) {
		const answer = await signal;
		assert.deepEqual(answer, { ok: false, error: PLAN_CHANGE_WAITING });
	}
	assert.equal((await fx.log()).length, commits, "nothing committed");
	assert.match(await fx.raw(wt, "status", "--porcelain"), /more\.ts/);
	// A repeat of a task already committed still gives its commit back.
	assert.equal((await builds.taskDone(project, build.id, fx.first.id)).ok, true);
	await refused(builds.requestChanges(project, build.id, "x"), new RegExp(PLAN_CHANGE_WAITING));

	// Delivered, or not: recorded on the change.
	assert.equal(builds.planChangeDelivered(project, build.id, "The planner's conversation is gone.").ok, true);
	assert.equal(fx.store.snapshot(project).builds[0]!.planChange!.error, "The planner's conversation is gone.");
	assert.ok(builds.planChangeDelivered(project, build.id).ok);
	assert.equal(fx.store.snapshot(project).builds[0]!.planChange!.error, undefined);

	// Dismissed: the Build carries on with its plan.
	assert.ok((await builds.dismissPlanChange(project, build.id)).ok);
	await refused(builds.dismissPlanChange(project, build.id), /no plan change waiting/);
	assert.equal(builds.planChangeDelivered(project, build.id).ok, false);
	const done = await builds.taskDone(project, build.id, second.id);
	assert.ok(done.ok && done.ready);

	assert.ok((await builds.discard(project, build.id)).ok);
	await refused(builds.proposePlanChange(project, build.id, "Late.", "Late."), /is discarded/);
});

test("the revision preflight names the tasks kept, added and removed, at most 20 each, or the refusal", async (t) => {
	const fx = await proposing(t);
	const { builds, project, build, saved } = fx;
	const preflight = (id: string) => builds.revisionPreflight(project, build.id, id);
	assert.match((preflight(saved.id) as { error: string }).error, /hasn't saved a revision/);
	// A revision that drops the finished task is never saved, so it can't be offered.
	assert.throws(() => fx.store.savePlan(project, THREAD, revised("then more", "another"), saved.id), /must start with the Build's finished tasks/);

	const added = Array.from({ length: 25 }, (_, i) => `new task ${i + 1}`);
	const revision = fx.store.savePlan(project, THREAD, revised("do it", ...added), saved.id).plan;
	const answer = preflight(revision.id);
	assert.ok(answer.ok, JSON.stringify(answer));
	assert.deepEqual(answer.preflight, {
		buildId: build.id, from: { id: saved.id, title: "Plan do it" }, to: { id: revision.id, title: "Plan revised" }, done: 1,
		kept: { count: 1, titles: ["do it"] }, added: { count: 25, titles: added.slice(0, MAX_PREFLIGHT_NAMES) }, removed: { count: 1, titles: ["then more"] },
	});
	assert.match((preflight(saved.id) as { error: string }).error, /isn't the revision waiting/);
	assert.match((builds.revisionPreflight(project, "b-999999999999", revision.id) as { error: string }).error, /no Build/);
	assert.equal(fx.store.snapshot(project).builds[0]!.plan, saved.id, "a preflight changes nothing");
});

test("switchPlan runs in the Build's queue, and changes nothing when the preflight refuses or differs from what the user saw", async (t) => {
	const fx = await proposing(t);
	const { builds, project, build, saved, first } = fx;
	const revision = fx.store.savePlan(project, THREAD, revised("do it", "split one", "split two"), saved.id).plan;
	const seen = builds.revisionPreflight(project, build.id, revision.id);
	assert.ok(seen.ok);
	const before = JSON.stringify(fx.store.snapshot(project));

	await refused(builds.switchPlan(project, build.id, saved.id), /isn't the revision waiting/);
	await refused(builds.switchPlan(project, build.id, revision.id, { ...seen.preflight, added: { count: 1, titles: ["split one"] } }), /changed after you looked at it/);
	assert.equal(JSON.stringify(fx.store.snapshot(project)), before, "refusals change nothing");

	// Queued behind a dismissal asked first, the switch finds no change waiting.
	const [dismissed, late] = await Promise.all([builds.dismissPlanChange(project, build.id), builds.switchPlan(project, build.id, revision.id, seen.preflight)]);
	assert.ok(dismissed.ok);
	assert.match((late as { error: string }).error, /no plan change waiting/);
	assert.equal(fx.store.snapshot(project).builds[0]!.plan, saved.id);

	// Proposed again, and the same revision saved again: it's linked, and the switch goes through.
	assert.ok((await builds.proposePlanChange(project, build.id, "Still wrong.", "Split it.")).ok);
	const again = fx.store.savePlan(project, THREAD, revised("do it", "split one", "split two"), saved.id);
	assert.equal(again.saved, false, "the same text is the same plan");
	const relinked = fx.store.savePlan(project, THREAD, revised("do it", "split one", "split two", "check"), saved.id).plan;
	const ok = builds.revisionPreflight(project, build.id, relinked.id);
	assert.ok(ok.ok);
	const switched = await builds.switchPlan(project, build.id, relinked.id, ok.preflight);
	assert.ok(switched.ok, JSON.stringify(switched));
	assert.equal(switched.build.plan, relinked.id);
	const tracker = fx.store.tracker(project, build.id);
	assert.deepEqual(tracker.tasks.map((task) => [task.title, task.done]), [["do it", true], ["split one", false], ["split two", false], ["check", false]]);
	assert.equal(tracker.tasks[0]!.id, first.id);
	const next = await builds.taskDone(project, build.id, tracker.next!.id);
	assert.ok(next.ok, JSON.stringify(next));
	assert.equal(next.next!.title, "split two");
	assert.equal(fx.store.snapshot(project).plans.find((p) => p.id === saved.id)!.status, "cleared");
});

test("invariant 1: builds.ts's switch is reachable only from the confirmed action", () => {
	const here = fileURLToPath(new URL(".", import.meta.url));
	const sources = readdirSync(here).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
	// The store's switch is reached through Builds only; Builds' switch from the confirmed action only.
	assert.deepEqual(sources.filter((name) => /\.switchBuildPlan\(/.test(readFileSync(join(here, name), "utf8"))), ["builds.ts"]);
	const callers = sources.filter((name) => /\.switchPlan\(/.test(readFileSync(join(here, name), "utf8")));
	assert.ok(callers.every((name) => name === "actions.ts"), `switchPlan is called from ${callers.join(", ")}`);
	if (callers.length) {
		const actions = readFileSync(join(here, "actions.ts"), "utf8");
		const call = actions.indexOf("builds.switchPlan(");
		assert.equal(actions.split("builds.switchPlan(").length, 2, "once");
		assert.ok(actions.lastIndexOf("if (!await confirm(", call) > 0, "after the user's confirmation");
	}
	// No agent's tool reaches it, nor the dismissal or delivery, anywhere in the MCP server either.
	for (const dir of [here, join(here, "../../mcp")]) {
		for (const name of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && /tools|channel|server/.test(f))) {
			assert.doesNotMatch(readFileSync(join(dir, name), "utf8"), /switchPlan|switchBuildPlan|dismissPlanChange|clearPlanChange|planChangeDelivered|revisionPreflight/, name);
		}
	}
});

// ── Merging two Builds that each add a decision record (row 56; ADR-0009) ──

const adrText = (id: string, title: string) => `---\nid: ${id}\ntitle: ${title}\nstatus: Active\ndate: 2026-12-11\nreadWhen: testing\n---\n\n# ${id}: ${title}\n`;
const DECISIONS_DIR = "docs/engineering/decisions";

/**
 * Two Builds of two plans from the same base, each with both tasks committed. `first` and `second`
 * write into each Build's worktree before its first task; `later` into the second's before its last.
 * The first is merged (a fast-forward), so the second's base has moved.
 */
async function twoBuilds(t: TestContext, first: (wt: string) => void, second: (wt: string) => void, later?: (wt: string) => void) {
	const fx = await fixture(t, { docs: true });
	fx.store.upsertThread(fx.project, { id: OTHER, cli: "codex", mode: "plan", createdAt: "2026-12-11T12:00:00.000Z", lastActiveAt: "2026-12-11T12:00:00.000Z" });
	const other = fx.store.savePlan(fx.project, OTHER, plan("other")).plan;
	const made = [];
	for (const [i, planId] of [fx.saved.id, other.id].entries()) {
		const started = await fx.builds.start(fx.project, planId);
		assert.ok(started.ok, JSON.stringify(started));
		const { build } = started;
		const [one, two] = fx.store.tracker(fx.project, build.id).tasks;
		(i === 0 ? first : second)(build.worktree);
		assert.ok((await fx.builds.taskDone(fx.project, build.id, one!.id)).ok);
		if (i === 1) later?.(build.worktree);
		writeFileSync(join(build.worktree, `done-${i}.txt`), "x\n");
		const done = await fx.builds.taskDone(fx.project, build.id, two!.id);
		assert.ok(done.ok, JSON.stringify(done));
		made.push({ build, head: done.commit });
	}
	const [a, b] = made as [(typeof made)[number], (typeof made)[number]];
	const merged = await fx.builds.merge(fx.project, a.build.id, a.head);
	assert.ok(merged.ok, JSON.stringify(merged));
	/** HEAD, the index, the files git sees, a merge in progress, and the index's text. */
	const checkout = async () => ({
		head: await fx.raw(fx.project, "rev-parse", "HEAD"),
		index: await fx.raw(fx.project, "ls-files", "--stage"),
		status: await fx.raw(fx.project, "status", "--porcelain=v1", "--untracked-files=all"),
		merging: existsSync(join(fx.project, ".git", "MERGE_HEAD")),
		text: readFileSync(join(fx.project, DECISIONS_DIR, "README.md"), "utf8"),
	});
	return { ...fx, a, b, checkout };
}

test("two Builds that each add a decision record both merge", async (t) => {
	const fx = await twoBuilds(t,
		(wt) => writeFileSync(join(wt, DECISIONS_DIR, "ADR-0001-first.md"), adrText("ADR-0001", "First")),
		(wt) => writeFileSync(join(wt, DECISIONS_DIR, "ADR-0002-second.md"), adrText("ADR-0002", "Second")));
	const { builds, project, b } = fx;
	const index = `${DECISIONS_DIR}/README.md`;
	assert.deepEqual(await fx.git.mergeCheck(project, "main", b.build.branch), { kind: "conflict", files: [index] }, "git alone would refuse");

	const review = await builds.review(project, b.build.id);
	assert.ok(review.ok);
	assert.deepEqual(review.review.merge, { kind: "merge", regenerate: true, duplicateAdrs: [] });
	const pre = await builds.mergePreflight(project, b.build.id, b.head);
	assert.ok(pre.ok);
	assert.deepEqual([pre.preflight.kind, pre.preflight.regenerate], ["merge", true]);

	// A decision file git doesn't track would be read into the rebuilt index: refused until it's gone.
	writeFileSync(join(project, DECISIONS_DIR, "ADR-0009-draft.md"), adrText("ADR-0009", "Draft"));
	const stray = await builds.mergePreflight(project, b.build.id, b.head);
	assert.ok(!stray.ok);
	assert.match(stray.error, /files git doesn't track/);
	assert.deepEqual(stray.files, [`${DECISIONS_DIR}/ADR-0009-draft.md`]);
	rmSync(join(project, DECISIONS_DIR, "ADR-0009-draft.md"));

	const before = await fx.raw(project, "rev-parse", "HEAD");
	const merged = await builds.merge(project, b.build.id, b.head);
	assert.ok(merged.ok, JSON.stringify(merged));
	assert.deepEqual([merged.kind, merged.warnings], ["merge", []]);
	assert.equal(await fx.raw(project, "log", "-1", "--format=%P", merged.commit), `${before} ${b.head}`);
	assert.equal(await fx.raw(project, "log", "-1", "--format=%s", merged.commit), "Merge Build: Plan other");
	// The index lists both records, as the docs module renders it, and nothing is left over.
	const text = readFileSync(join(project, index), "utf8");
	assert.match(text, /\| ADR-0001 \| Active \| First \|/);
	assert.match(text, /\| ADR-0002 \| Active \| Second \|/);
	assert.doesNotMatch(text, /<<<<<<<|>>>>>>>/);
	assert.equal(await fx.raw(project, "status", "--porcelain=v1", "--untracked-files=all"), "");
	assert.deepEqual((await checkDocs(project)).errors, []);
	assert.equal(await fx.raw(project, "show", `${merged.commit}:${index}`), text.trimEnd(), "the rebuilt index is in the merge commit");
});

test("the same decision number twice is a warning, not a refusal", async (t) => {
	const fx = await twoBuilds(t,
		(wt) => writeFileSync(join(wt, DECISIONS_DIR, "ADR-0001-first.md"), adrText("ADR-0001", "First")),
		(wt) => writeFileSync(join(wt, DECISIONS_DIR, "ADR-0001-other.md"), adrText("ADR-0001", "Other")));
	const { builds, project, b } = fx;
	const pre = await builds.mergePreflight(project, b.build.id, b.head);
	assert.ok(pre.ok, JSON.stringify(pre));
	assert.deepEqual([pre.preflight.regenerate, pre.preflight.duplicateAdrs], [true, ["ADR-0001"]]);
	const merged = await builds.merge(project, b.build.id, b.head);
	assert.ok(merged.ok, JSON.stringify(merged));
	assert.deepEqual(readdirSync(join(project, DECISIONS_DIR)).filter((f) => f.startsWith("ADR-0001")).sort(), ["ADR-0001-first.md", "ADR-0001-other.md"]);
	// docs check names the duplicate for the user to fix; the merge didn't refuse over it.
	assert.match(JSON.stringify((await checkDocs(project)).errors), /Duplicate id ADR-0001/);
});

test("a conflict in the index and another file refuses and changes nothing", async (t) => {
	const fx = await twoBuilds(t,
		(wt) => {
			writeFileSync(join(wt, DECISIONS_DIR, "ADR-0001-first.md"), adrText("ADR-0001", "First"));
			writeFileSync(join(wt, "a.txt"), "first\n");
		},
		(wt) => {
			writeFileSync(join(wt, DECISIONS_DIR, "ADR-0002-second.md"), adrText("ADR-0002", "Second"));
			writeFileSync(join(wt, "a.txt"), "second\n");
		});
	const { builds, project, b } = fx;
	const before = await fx.checkout();
	const review = await builds.review(project, b.build.id);
	assert.ok(review.ok);
	assert.deepEqual(review.review.merge, { refused: review.review.merge && "refused" in review.review.merge ? review.review.merge.refused : "", files: [`${DECISIONS_DIR}/README.md`, "a.txt"].sort() });
	for (const call of [builds.mergePreflight(project, b.build.id, b.head), builds.merge(project, b.build.id, b.head)]) {
		const answer = await call;
		assert.ok(!answer.ok);
		assert.match(answer.error, /conflicts with main/);
		assert.deepEqual(answer.files?.sort(), ["a.txt", `${DECISIONS_DIR}/README.md`].sort());
	}
	assert.deepEqual(await fx.checkout(), before);
	assert.equal(fx.store.snapshot(project).builds.find((x) => x.id === b.build.id)!.status, "active");
});

test("a failed rebuild aborts the merge", async (t) => {
	// The second Build's last task breaks the docs manifest, so the rebuild in the main checkout fails mid-merge.
	const fx = await twoBuilds(t,
		(wt) => writeFileSync(join(wt, DECISIONS_DIR, "ADR-0001-first.md"), adrText("ADR-0001", "First")),
		(wt) => writeFileSync(join(wt, DECISIONS_DIR, "ADR-0002-second.md"), adrText("ADR-0002", "Second")),
		(wt) => writeFileSync(join(wt, "docs/engineering/manifest.json"), "{ not json\n"));
	const { builds, project, b } = fx;
	const pre = await builds.mergePreflight(project, b.build.id, b.head);
	assert.ok(pre.ok && pre.preflight.regenerate, JSON.stringify(pre));
	const before = await fx.checkout();
	const merged = await builds.merge(project, b.build.id, b.head);
	assert.ok(!merged.ok);
	assert.match(merged.error, /couldn't rebuild the decisions index: docs\/engineering\/manifest\.json: Invalid JSON/);
	assert.deepEqual(await fx.checkout(), before, "HEAD, index and files as they were, and no merge in progress");
	assert.equal(fx.store.snapshot(project).builds.find((x) => x.id === b.build.id)!.status, "active", "the Build is still there to fix or discard");
});

// ── Notifications (ADR-0019): each event once, from its seam, after the write ──

test("notify: needs you, ready to review and a plan change each post one event after the store write; refusals and repeats post none", async (t) => {
	const fx = await fixture(t);
	const events: string[] = [];
	const builds = new Builds({ store: fx.store, git: fx.git, env: fx.env, root: fx.root, temps: [], onBuildEvent: (project, build, kind) => {
		assert.equal(project, fx.project);
		const record = fx.store.snapshot(project).builds.find((b) => b.id === build)!;
		// The write came first: the event reads what it reports.
		events.push(`${kind} ${kind === "needsUser" ? record.needsUser?.reason : kind === "planChange" ? record.planChange?.reason : fx.store.tracker(project, build).ready}`);
	} });
	const started = await builds.start(fx.project, fx.saved.id);
	assert.ok(started.ok);
	const { build } = started;
	const [first, second] = fx.store.tracker(fx.project, build.id).tasks;
	assert.deepEqual(events, [], "starting posts nothing");

	await refused(Promise.resolve(builds.needsUser(fx.project, build.id, "")), /A reason is one line/);
	assert.ok(builds.needsUser(fx.project, build.id, "Which socket?").ok);
	assert.deepEqual(events, ["needsUser Which socket?"]);

	assert.ok((await builds.taskDone(fx.project, build.id, first!.id)).ok);
	const againFirst = await builds.taskDone(fx.project, build.id, first!.id);
	assert.ok(againFirst.ok && againFirst.repeated);
	assert.equal(events.length, 1, "a task that isn't the last posts nothing, nor does a repeat");
	assert.ok((await builds.taskDone(fx.project, build.id, second!.id)).ok);
	assert.deepEqual(events.slice(1), ["ready true"]);
	const againSecond = await builds.taskDone(fx.project, build.id, second!.id);
	assert.ok(againSecond.ok && againSecond.repeated);
	assert.equal(events.length, 2, "a repeated last signal posts nothing");

	// changes_done that leaves nothing open: ready to review again.
	fx.store.setPendingChange(fx.project, build.id, "Rename it.");
	assert.ok((await builds.changesDone(fx.project, build.id, "Renamed")).ok);
	assert.deepEqual(events.slice(2), ["ready true"]);

	const proposed = await builds.proposePlanChange(fx.project, build.id, "The plan is wrong.", "Fix it.");
	assert.ok(proposed.ok);
	await refused(builds.proposePlanChange(fx.project, build.id, "Again.", "Again."), new RegExp(PLAN_CHANGE_WAITING));
	await refused(builds.changesDone(fx.project, build.id), new RegExp(PLAN_CHANGE_WAITING));
	assert.deepEqual(events.slice(3), ["planChange The plan is wrong."]);
});

test("notify: a throwing event hook is logged and never fails or changes the Build", async (t) => {
	const fx = await fixture(t);
	const errors: string[] = [];
	t.mock.method(console, "error", (text: string) => errors.push(text));
	const builds = new Builds({ store: fx.store, git: fx.git, env: fx.env, root: fx.root, temps: [], onBuildEvent: () => { throw new Error("no banner"); } });
	const started = await builds.start(fx.project, fx.saved.id);
	assert.ok(started.ok);
	const { build } = started;
	const [first, second] = fx.store.tracker(fx.project, build.id).tasks;
	assert.ok(builds.needsUser(fx.project, build.id, "Which?").ok);
	assert.ok((await builds.taskDone(fx.project, build.id, first!.id)).ok);
	const last = await builds.taskDone(fx.project, build.id, second!.id);
	assert.ok(last.ok && last.ready);
	assert.equal(fx.store.snapshot(fx.project).builds[0]!.ticks.length, 2);
	assert.equal(errors.filter((e) => /a Build event failed: no banner/.test(e)).length, 2);
});

test("a piece's Build starts only from its order's branch, and a refusal that only has to wait says so; one without a branch is refused as before", async (t) => {
	const { builds, project, saved, store, raw } = await fixture(t);
	assert.equal(await builds.folder(project, "main"), undefined);
	writeFileSync(join(project, "a.txt"), "mine\n");
	assert.deepEqual(await builds.folder(project, "main"), { reason: "The project folder has changes that aren't committed. Commit them, then try again." });
	assert.ok((await builds.preflight(project, saved.id, { branch: "main" })).ok, "a Build starts from the last commit");
	await raw(project, "checkout", "-q", "--", "a.txt");
	await raw(project, "checkout", "-q", "-b", "side");
	const folder = { reason: "The project is on side, not main. Check out main, then try again.", branch: true };
	assert.deepEqual(await builds.folder(project, "main"), folder);
	for (const call of [builds.preflight(project, saved.id, { branch: "main" }), builds.start(project, saved.id, undefined, { branch: "main" })]) {
		assert.deepEqual(await call, { ok: false, error: folder.reason, folder });
	}
	assert.deepEqual(store.snapshot(project).builds, []);
	await raw(project, "checkout", "-q", "main");
	for (const body of ["one", "two", "three"]) {
		assert.equal(builds.full(project), false);
		assert.ok((await builds.start(project, store.savePlan(project, THREAD, plan(body)).plan.id, undefined, { branch: "main" })).ok);
	}
	assert.equal(builds.full(project), true);
	const more = store.savePlan(project, THREAD, plan("four")).plan.id;
	assert.deepEqual(await builds.preflight(project, more, { branch: "main" }), { ok: false, error: BUILD_CAP_REASON, full: true });
	assert.deepEqual(await builds.preflight(project, more), { ok: false, error: BUILD_CAP_REASON });
	rmSync(join(project, ".git"), { recursive: true });
	assert.equal((await builds.folder(project, "main"))!.branch, true);
});

// ── The cap (M6): at most MAX_OPEN_BUILDS open Builds per project ──

/** The fixture with `n` more drafts, each from its own Codex thread. */
async function drafts(t: TestContext, n: number) {
	const fx = await fixture(t);
	const plans = [fx.saved.id];
	for (let i = 0; i < n; i++) {
		const thread = `33333333-3333-4333-8333-33333333333${i}`;
		fx.store.upsertThread(fx.project, { id: thread, cli: "codex", mode: "plan", createdAt: "2026-12-11T12:00:00.000Z", lastActiveAt: "2026-12-11T12:00:00.000Z" });
		plans.push(fx.store.savePlan(fx.project, thread, plan(`draft ${i}`)).plan.id);
	}
	const folders = () => readdirSync(join(fx.root, projectKey(fx.project))).filter((name) => name.startsWith("b-")).sort();
	return { ...fx, plans, folders };
}

test("the cap: 2 open Builds start a 3rd; 3 open (one paused, one ready to review) refuse a 4th from preflight and start, making nothing", async (t) => {
	const fx = await drafts(t, 4);
	const { builds, project, store, plans } = fx;
	const ids: string[] = [];
	for (const planId of plans.slice(0, 3)) {
		const started = await builds.start(project, planId);
		assert.ok(started.ok, JSON.stringify(started));
		ids.push(started.build.id);
	}
	// One ready to review; the others have no session, so they read paused.
	for (const task of store.tracker(project, ids[0]!).tasks) assert.ok((await builds.taskDone(project, ids[0]!, task.id)).ok);
	assert.equal(store.tracker(project, ids[0]!).ready, true);

	const before = { folders: fx.folders(), branches: await fx.branches(), builds: store.snapshot(project).builds.length };
	const reason = new RegExp(`^${BUILD_CAP_REASON.replace(/\./g, "\\.")}$`);
	assert.equal(BUILD_CAP_REASON, "3 Builds of this project are open. Merge or discard one, then start this Build.");
	await refused(builds.preflight(project, plans[3]!), reason);
	await refused(builds.start(project, plans[3]!), reason);
	assert.deepEqual({ folders: fx.folders(), branches: await fx.branches(), builds: store.snapshot(project).builds.length }, before, "no worktree, branch or record");
	assert.equal(store.snapshot(project).plans.find((p) => p.id === plans[3])!.status, "draft");

	// Merged and discarded Builds don't count: each lifts the cap at once.
	assert.ok((await builds.discard(project, ids[1]!)).ok);
	const fourth = await builds.start(project, plans[3]!);
	assert.ok(fourth.ok, JSON.stringify(fourth));
	await refused(builds.preflight(project, plans[4]!), reason);
	store.finishMerge(project, ids[2]!, "a".repeat(40));
	assert.ok((await builds.preflight(project, plans[4]!)).ok);
});

test("the cap: start checks again after the confirmation, and two concurrent starts at 2 open give exactly one success", async (t) => {
	const fx = await drafts(t, 4);
	const { builds, project, store, plans } = fx;
	for (const planId of plans.slice(0, 2)) assert.ok((await builds.start(project, planId)).ok);
	// Both confirmations were shown at 2 open.
	assert.ok((await builds.preflight(project, plans[2]!)).ok);
	assert.ok((await builds.preflight(project, plans[3]!)).ok);
	const results = await Promise.all([builds.start(project, plans[2]!), builds.start(project, plans[3]!)]);
	assert.deepEqual(results.map((r) => r.ok).sort(), [false, true]);
	const loser = results.find((r) => !r.ok) as { ok: false; error: string };
	assert.equal(loser.error, BUILD_CAP_REASON);
	assert.equal(store.snapshot(project).builds.filter((b) => b.status === "active").length, 3);
	assert.equal(fx.folders().length, 3, "the refused start made no worktree");
	assert.equal((await fx.branches()).length, 3, "nor a branch");
	// A refused start held no place: after a discard, one more starts.
	assert.ok((await builds.discard(project, store.snapshot(project).builds[0]!.id)).ok);
	assert.ok((await builds.start(project, plans[4]!)).ok);
});

test("M8b: the preflight names a model and effort from the agent's saved list; start records them; a model outside it leaves nothing", async (t) => {
	const fx = await fixture(t);
	const { builds, project, saved, store } = fx;
	const cli = (await builds.preflight(project, saved.id) as { ok: true; preflight: { cli: "claude" | "codex" } }).preflight.cli;
	store.setModels(cli, [{ id: "m-1", label: "Model One", efforts: ["low"] }]);
	await refused(builds.preflight(project, saved.id, { model: "m-2" }), /isn't in .*'s list/);
	await refused(builds.start(project, saved.id, undefined, { model: "m-1", effort: "max" }), /doesn't offer that effort/);
	await fx.untouched(saved.id);
	const pre = await builds.preflight(project, saved.id, { model: "m-1", effort: "low" });
	assert.ok(pre.ok, JSON.stringify(pre));
	assert.deepEqual([pre.preflight.model, pre.preflight.effort], [{ id: "m-1", label: "Model One" }, "low"]);
	const started = await builds.start(project, saved.id, pre.preflight.build, { model: "m-1", effort: "low" });
	assert.ok(started.ok, JSON.stringify(started));
	assert.deepEqual([started.build.model, started.build.effort], ["m-1", "low"]);
	assert.deepEqual(store.snapshot(project).builds[0]!.model, "m-1");
});

test("M9b T2: the preflight builds with the agent chosen beside Approve Build, checks its own list, and start records it", async (t) => {
	const fx = await fixture(t);
	const { builds, project, saved, store } = fx;
	const requested = (await builds.preflight(project, saved.id) as { ok: true; preflight: { cli: "claude" | "codex" } }).preflight.cli;
	const other = requested === "claude" ? "codex" : "claude";
	store.setModels(requested, [{ id: "m-req", label: "Requested's", efforts: [] }]);
	store.setModels(other, [{ id: "m-other", label: "Other's", efforts: ["high"] }]);
	// The chosen agent replaces the planner's, and its list, not the planner agent's, checks the model.
	const chosen = await builds.preflight(project, saved.id, { cli: other });
	assert.ok(chosen.ok, JSON.stringify(chosen));
	assert.equal(chosen.preflight.cli, other);
	await refused(builds.preflight(project, saved.id, { cli: other, model: "m-req" }), /isn't in .*'s list/);
	await refused(builds.start(project, saved.id, undefined, { cli: other, model: "m-req" }), /isn't in .*'s list/);
	await fx.untouched(saved.id);
	const pre = await builds.preflight(project, saved.id, { cli: other, model: "m-other", effort: "high" });
	assert.ok(pre.ok, JSON.stringify(pre));
	const started = await builds.start(project, saved.id, pre.preflight.build, { cli: other, model: "m-other", effort: "high" });
	assert.ok(started.ok, JSON.stringify(started));
	assert.equal(started.build.cli, other);
	assert.equal(store.snapshot(project).builds[0]!.cli, other);
});

// ── Orders (ADR-0042): "unverified" is kept ──

test("Orders T5: a summary that starts with unverified: (any case) adds the Lokkit-Unverified trailer and marks the tick or follow-up; a later verified commit keeps the mark", async (t) => {
	const fx = await building(t);
	const { builds, project, build, first, second, wt, git } = fx;
	const tree = { worktree: build.worktree, gitDir: build.gitDir };
	writeFileSync(join(wt, "one.txt"), "one\n");
	const marked = await builds.taskDone(project, build.id, first.id, "  UNVERIFIED: the browser check can't start here ");
	assert.ok(marked.ok, JSON.stringify(marked));
	writeFileSync(join(wt, "two.txt"), "two\n");
	const plain = await builds.taskDone(project, build.id, second.id, "Checked it; not unverified: really");
	assert.ok(plain.ok, JSON.stringify(plain));
	const commits = await git.commits(tree, build.baseSha);
	assert.deepEqual(commits.map((c) => c.trailers), [
		{ "Lokkit-Build": build.id, "Lokkit-Unverified": "yes", "Lokkit-Task": first.id },
		{ "Lokkit-Build": build.id, "Lokkit-Task": second.id },
	]);
	const messages = (await fx.log()).map((entry) => entry.message);
	assert.equal(messages[0], `do it\n\nUNVERIFIED: the browser check can't start here\n\nLokkit-Build: ${build.id}\nLokkit-Unverified: yes\nLokkit-Task: ${first.id}`, "the subject and body rules are unchanged");
	let saved = fx.store.snapshot(project).builds[0]!;
	assert.deepEqual(saved.ticks.map((tick) => tick.unverified), [true, undefined], "the later verified tick keeps the earlier mark");

	writeFileSync(join(wt, "fix.txt"), "fix\n");
	const change = await builds.changesDone(project, build.id, "unverified:no tests for this");
	assert.ok(change.ok && change.committed, JSON.stringify(change));
	writeFileSync(join(wt, "fix2.txt"), "fix\n");
	const after = await builds.changesDone(project, build.id, "Fixed the rest");
	assert.ok(after.ok && after.committed);
	saved = fx.store.snapshot(project).builds[0]!;
	assert.deepEqual(saved.followUps.map((f) => f.unverified), [true, undefined]);
	assert.deepEqual(saved.ticks.map((tick) => tick.unverified), [true, undefined]);
	assert.deepEqual((await git.commits(tree, build.baseSha)).slice(2).map((c) => c.trailers["Lokkit-Unverified"]), ["yes", undefined]);
});

// ── The test command, before a merge ordered ahead (rules 4 and 5) ──

/** Whether a process of the group is left. macOS says EPERM for one that ended and waits to be reaped. */
const groupLeft = (pid: number) => {
	try {
		process.kill(-pid, 0);
		return true;
	} catch {
		return false;
	}
};

test("the test command runs in a finished Build's worktree at its commit: exit 0 passes; an exit code, the time limit and a command that can't start each fail with their reason and the output's end", async (t) => {
	const fx = await building(t, { testTimeoutMs: 3000 });
	const { builds, project, store, git, build, wt, first, second } = fx;
	const never = new AbortController().signal;
	const run = (command: string, head: string, by = builds) => by.runTests(project, build.id, head, command, never);
	writeFileSync(join(wt, "one.txt"), "one\n");
	const one = await builds.taskDone(project, build.id, first.id);
	assert.ok(one.ok);
	const ran = join(fx.base, "ran");
	const early = await run(`touch '${ran}'`, one.commit);
	assert.equal(early.how, "failed");
	assert.match(early.how === "failed" ? early.reason : "", /isn't finished/);
	const done = await builds.taskDone(project, build.id, second.id);
	assert.ok(done.ok);
	const head = done.commit;
	assert.deepEqual(await run(`touch '${ran}'`, one.commit === head ? "0".repeat(40) : one.commit), { how: "failed", reason: "The Build changed after it was checked.", tail: "" });
	assert.ok(!existsSync(ran), "neither ran the command");

	assert.deepEqual(await run(`test -f one.txt && printf "%s" "$PWD" > '${ran}'`, head), { how: "passed" });
	assert.equal(readFileSync(ran, "utf8"), wt);
	assert.deepEqual(await run("echo out; echo err >&2; exit 3", head), { how: "failed", reason: "The test command failed (exit 3)", tail: "out\nerr\n" });
	assert.deepEqual(await run("kill -KILL $$", head), { how: "failed", reason: "The test command failed (exit 137)", tail: "" }, "ended by a signal: it ran, so not \"couldn't run\"");
	const noisy = await run("i=0; while [ $i -lt 300 ]; do echo \"line $i 0123456789abcdef0123456789abcdef\"; i=$((i+1)); done; exit 1", head);
	assert.ok(noisy.how === "failed" && Buffer.byteLength(noisy.tail) === SETUP_TAIL_BYTES);
	const pidFile = join(fx.base, "slow.pid");
	assert.deepEqual(await run(`echo started; echo $$ > '${pidFile}'; sleep 600 & sleep 600`, head), { how: "failed", reason: "The test command took longer than 10 minutes", tail: "started\n" });
	assert.equal(groupLeft(Number(readFileSync(pidFile, "utf8"))), false);
	// Too large an environment: the shell itself can't start.
	const huge = new Builds({ store, git, env: { ...fx.env, HUGE: "x".repeat(3 * 1024 * 1024) }, root: fx.root, temps: [] });
	const cant = await run("true", head, huge);
	assert.ok(cant.how === "failed");
	assert.equal(cant.reason, "Lokkit couldn't run the test command");
	assert.match(cant.tail, /^Lokkit couldn't run the test command: /);
	assert.equal(store.snapshot(project).builds[0]!.status, "active");
});

test("a test run ends with its whole process group before a signal, Request changes, Merge, Discard or quitting goes on, and Review opens meanwhile", async (t) => {
	const fx = await building(t);
	const { builds, project, git, build, wt, first, second } = fx;
	writeFileSync(join(wt, "one.txt"), "one\n");
	assert.ok((await builds.taskDone(project, build.id, first.id)).ok);
	const done = await builds.taskDone(project, build.id, second.id);
	assert.ok(done.ok);
	let head = done.commit;
	const pidFile = join(fx.base, "tests.pid");
	// Two in the group, and one that ignores a polite end.
	const command = `trap '' TERM HUP INT; echo $$ > '${pidFile}.new'; mv '${pidFile}.new' '${pidFile}'; sleep 600 & sleep 600`;
	const begin = async (signal = new AbortController().signal, by = builds) => {
		rmSync(pidFile, { force: true });
		const run = by.runTests(project, build.id, head, command, signal);
		for (let i = 0; i < 1000 && !existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 5));
		const pid = Number(readFileSync(pidFile, "utf8"));
		assert.ok(pid > 1 && groupLeft(pid), "the tests run");
		return { run, pid };
	};
	/** What git's writes on the worktree found: whether the group was still there. */
	const found: boolean[] = [];
	let pid = 0;
	for (const name of ["merge", "removeWorktree"] as const) {
		const real = git[name].bind(git) as (...args: unknown[]) => Promise<unknown>;
		(git as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
			found.push(groupLeft(pid));
			return real(...args);
		};
	}

	const stop = new AbortController();
	let begun = await begin(stop.signal);
	assert.ok((await builds.review(project, build.id)).ok, "Review doesn't wait for the tests");
	assert.ok((await builds.mergePreflight(project, build.id, head)).ok);
	assert.ok(groupLeft(begun.pid), "and reading ends nothing");
	stop.abort();
	assert.deepEqual(await begun.run, { how: "stopped" });
	assert.equal(groupLeft(begun.pid), false);
	assert.deepEqual(await builds.runTests(project, build.id, head, `touch '${join(fx.base, "late")}'`, stop.signal), { how: "stopped" });
	assert.ok(!existsSync(join(fx.base, "late")), "an ended order runs nothing");

	begun = await begin();
	assert.ok((await builds.requestChanges(project, build.id, "Rename it")).ok);
	assert.equal(groupLeft(begun.pid), false, "gone before the agent opens again");
	assert.deepEqual(await begun.run, { how: "stopped" });
	writeFileSync(join(wt, "two.txt"), "two\n");
	const changed = await builds.changesDone(project, build.id, "Renamed");
	assert.ok(changed.ok && changed.committed, JSON.stringify(changed));
	head = await fx.raw(wt, "rev-parse", "HEAD");

	// Quitting: the runs end, and nothing starts after it.
	const quits = new Builds({ store: fx.store, git, env: fx.env, root: fx.root, temps: [] });
	begun = await begin(undefined, quits);
	await quits.closeTests();
	assert.equal(groupLeft(begun.pid), false);
	assert.deepEqual(await begun.run, { how: "quit" });
	assert.deepEqual(await quits.runTests(project, build.id, head, `touch '${join(fx.base, "late")}'`, new AbortController().signal), { how: "quit" });
	assert.ok(!existsSync(join(fx.base, "late")));
	assert.deepEqual(found, []);

	begun = await begin();
	pid = begun.pid;
	const merged = await builds.merge(project, build.id, head);
	assert.ok(merged.ok, JSON.stringify(merged));
	assert.deepEqual(await begun.run, { how: "stopped" });
	assert.deepEqual(found, [false, false], "gone before the merge and before the worktree went");
});

test("Discard ends a test run and its whole process group before it removes the worktree", async (t) => {
	const fx = await building(t);
	const { builds, project, git, build, wt, first, second } = fx;
	writeFileSync(join(wt, "one.txt"), "one\n");
	assert.ok((await builds.taskDone(project, build.id, first.id)).ok);
	const done = await builds.taskDone(project, build.id, second.id);
	assert.ok(done.ok);
	const pidFile = join(fx.base, "tests.pid");
	const run = builds.runTests(project, build.id, done.commit, `echo $$ > '${pidFile}.new'; mv '${pidFile}.new' '${pidFile}'; sleep 600 & sleep 600`, new AbortController().signal);
	for (let i = 0; i < 1000 && !existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 5));
	const pid = Number(readFileSync(pidFile, "utf8"));
	assert.ok(groupLeft(pid));
	const remove = git.removeWorktree.bind(git);
	let left: boolean | undefined;
	git.removeWorktree = (...args) => {
		left = groupLeft(pid);
		return remove(...args);
	};
	assert.ok((await builds.discard(project, build.id)).ok);
	assert.equal(left, false);
	assert.deepEqual(await run, { how: "stopped" });
	assert.ok(!existsSync(wt));
});

// ── Bringing a Build up to date (ADR-0048) ──

const never = () => new AbortController().signal;
const put = (dir: string, files: Record<string, string>) => {
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(join(dir, path, ".."), { recursive: true });
		writeFileSync(join(dir, path), text);
	}
};

/** A finished Build whose first task wrote `mine`, and a commit on `main` since, from another Build, that wrote `theirs`. */
async function behind(t: TestContext, mine: Record<string, string>, theirs: Record<string, string>, options: Parameters<typeof fixture>[1] = {}) {
	const fx = await building(t, options);
	const { builds, build, project, store, wt } = fx;
	put(wt, mine);
	assert.ok((await builds.taskDone(project, build.id, fx.first.id)).ok);
	const done = await builds.taskDone(project, build.id, fx.second.id);
	assert.ok(done.ok, JSON.stringify(done));
	const advance = async (files: Record<string, string>, by = "b-0123456789ab") => {
		put(project, files);
		await fx.raw(project, "add", "-A");
		await fx.raw(project, "commit", "-q", "--allow-empty", "-m", `theirs\n\nLokkit-Build: ${by}`);
		return fx.raw(project, "rev-parse", "HEAD");
	};
	const from = await advance(theirs);
	const record = () => store.snapshot(project).builds.find((b) => b.id === build.id)!;
	const parents = async (commit: string) => (await fx.raw(wt, "rev-list", "--parents", "-n", "1", commit)).split(" ").slice(1);
	const update = (signal = never()) => builds.update(project, build.id, signal);
	const headOf = () => fx.raw(wt, "rev-parse", "HEAD");
	const treeOf = async () => ({ worktree: wt, gitDir: record().gitDir, branch: build.branch });
	/** The worktree has nothing of an update: no merge, no change, no record. */
	const clean = async (head: string) => {
		assert.equal(await headOf(), head);
		assert.equal(await fx.raw(wt, "status", "--porcelain"), "");
		assert.equal(await fx.git.mergeHead(await treeOf()), null);
		assert.equal(record().pendingUpdate, undefined);
	};
	return { ...fx, head: done.commit, from, advance, record, parents, update, headOf, treeOf, clean };
}
const CLASH = [{ "a.txt": "mine\n" }, { "a.txt": "theirs\n" }] as const;

test("update: a Build brought up to date without a conflict gets one merge commit of Lokkit's, reads as Lokkit's own, and merges as a fast-forward", async (t) => {
	const fx = await behind(t, { "mine.txt": "mine\n" }, { "theirs.txt": "theirs\n" });
	const { builds, project, build, wt } = fx;
	// The project's folder is somewhere else, with work in it: the update doesn't care.
	await fx.raw(project, "checkout", "-q", "-b", "elsewhere");
	writeFileSync(join(project, "a.txt"), "being edited\n");
	const result = await fx.update();
	assert.ok(result.how === "current", JSON.stringify(result));
	assert.deepEqual(await fx.parents(result.head), [fx.head, fx.from]);
	assert.equal(await fx.raw(wt, "log", "-1", "--format=%B"), `Bring up to date with main\n\nLokkit-Build: ${build.id}\nLokkit-Update: 1`);
	assert.deepEqual(fx.record().followUps, [{ commit: result.head, summary: "Bring up to date with main", at: "2026-12-11T12:00:00.000Z", update: { from: fx.from, files: [], with: [] } }]);
	await fx.clean(result.head);
	assert.equal(readFileSync(join(wt, "theirs.txt"), "utf8"), "theirs\n");
	assert.equal(readFileSync(join(project, "a.txt"), "utf8"), "being edited\n");
	assert.equal(await fx.raw(project, "rev-parse", "main"), fx.from);

	assert.deepEqual(await fx.update(), result, "nothing to do the second time");
	assert.equal(fx.record().followUps.length, 1);
	await fx.raw(project, "checkout", "-q", "-f", "main");
	const reviewed = await builds.review(project, build.id);
	assert.ok(reviewed.ok, JSON.stringify(reviewed));
	const { commits, uncommitted, updating, merge, baseMoved } = reviewed.review;
	assert.deepEqual(commits.map(({ kind, title }) => [kind, title]), [["task", "do it"], ["task", "then more"], ["update", "Bring up to date with main"]], "and none of main's own commits");
	assert.deepEqual([commits[2]!.diff, commits[2]!.files, commits[2]!.conflict, commits[2]!.unread], ["", [], undefined, undefined]);
	assert.deepEqual([uncommitted, updating, merge, baseMoved], [[], undefined, { kind: "ff", regenerate: false, duplicateAdrs: [] }, false]);
	const merged = await builds.merge(project, build.id, result.head);
	assert.ok(merged.ok && merged.kind === "ff", JSON.stringify(merged));
	assert.equal(readFileSync(join(project, "mine.txt"), "utf8") + readFileSync(join(project, "theirs.txt"), "utf8"), "mine\ntheirs\n");
});

test("update: a conflict is recorded with its files and the Builds on the other side, and the Build's own fix is committed as the merge", async (t) => {
	const fx = await behind(t, { ...CLASH[0], "mine.txt": "mine\n" }, { ...CLASH[1], "theirs.txt": "theirs\n" });
	const { builds, project, build, wt } = fx;
	assert.deepEqual(await fx.update(), { how: "conflict" });
	assert.deepEqual(fx.record().pendingUpdate, { from: fx.from, files: ["a.txt"], with: ["b-0123456789ab"], at: "2026-12-11T12:00:00.000Z" });
	assert.equal(await fx.headOf(), fx.head);
	assert.equal(await fx.git.mergeHead(await fx.treeOf()), fx.from);

	const during = await builds.review(project, build.id);
	assert.ok(during.ok, JSON.stringify(during));
	assert.deepEqual([during.review.uncommitted, during.review.updating], [[], { files: ["a.txt"] }], "conflicting, not uncommitted");
	assert.match((during.review.merge as { refused: string }).refused, /being brought up to date with main/);
	await refused(builds.mergePreflight(project, build.id, fx.head), /being brought up to date with main/);
	await refused(builds.requestChanges(project, build.id, "More"), /being brought up to date with main/);
	await refused(builds.taskDone(project, build.id, "task-0123456789abcdef"), /already committed/);

	writeFileSync(join(wt, "a.txt"), "half\n");
	assert.deepEqual(await fx.update(), { how: "conflict" }, "the agent's work stays as it is, across a restart too");
	assert.equal(readFileSync(join(wt, "a.txt"), "utf8"), "half\n");

	writeFileSync(join(wt, "a.txt"), "both\n");
	const done = await builds.changesDone(project, build.id, "Kept both lines");
	assert.ok(done.ok && done.commit, JSON.stringify(done));
	assert.match(done.message, /up to date with main\. Lokkit carries on/);
	assert.deepEqual(await fx.parents(done.commit), [fx.head, fx.from]);
	assert.equal(await fx.raw(wt, "log", "-1", "--format=%B"), `Bring up to date with main\n\nKept both lines\n\nLokkit-Build: ${build.id}\nLokkit-Update: 1`);
	assert.deepEqual(fx.record().followUps.map(({ commit, summary, update }) => ({ commit, summary, update })), [{ commit: done.commit, summary: "Kept both lines", update: { from: fx.from, files: ["a.txt"], with: ["b-0123456789ab"] } }]);
	await fx.clean(done.commit);
	assert.deepEqual(await fx.update(), { how: "current", head: done.commit });
	const after = await builds.review(project, build.id);
	assert.ok(after.ok);
	const shown = after.review.commits.at(-1)!;
	assert.deepEqual([shown.kind, shown.conflict, shown.files.map((f) => f.path)], ["update", true, ["a.txt"]]);
	assert.match(shown.diff, /^\+both$/m);
	assert.ok((await builds.merge(project, build.id, done.commit)).ok);
});

test("update: changes_done names files with conflict markers left and commits nothing, and spaces at a line end don't count", async (t) => {
	const fx = await behind(t, { "a.txt": "mine\n", "b.txt": "mine\n" }, { "a.txt": "theirs\n", "b.txt": "theirs\n" });
	const { builds, project, build, wt } = fx;
	assert.deepEqual(await fx.update(), { how: "conflict" });
	writeFileSync(join(wt, "a.txt"), "both  \n");
	await refused(builds.changesDone(project, build.id), /^Conflict markers are left in b\.txt, so nothing was committed/);
	assert.equal(await fx.headOf(), fx.head);
	assert.deepEqual(fx.record().pendingUpdate?.files, ["a.txt", "b.txt"]);
	writeFileSync(join(wt, "b.txt"), "both\n");
	assert.ok((await builds.changesDone(project, build.id)).ok);
	assert.equal(await fx.raw(wt, "show", "HEAD:a.txt"), "both");
	assert.equal(fx.record().followUps[0]!.summary, "Bring up to date with main");
});

test("update: a fix whose merge is gone is never committed with one parent: Lokkit starts the merge again and says so", async (t) => {
	const fx = await behind(t, ...CLASH);
	const { builds, project, build, wt } = fx;
	assert.deepEqual(await fx.update(), { how: "conflict" });
	await fx.raw(wt, "merge", "--abort");
	await refused(builds.changesDone(project, build.id), /was gone, so Lokkit started it again and committed nothing/);
	assert.equal(await fx.headOf(), fx.head);
	assert.equal(await fx.git.mergeHead(await fx.treeOf()), fx.from);
	await fx.raw(wt, "merge", "--abort");
	writeFileSync(join(wt, "a.txt"), "mine and more\n");
	await refused(builds.changesDone(project, build.id), /git can't start it again, so nothing was committed: .*a\.txt|git can't start it again/);
	assert.equal(await fx.headOf(), fx.head);
	assert.equal(readFileSync(join(wt, "a.txt"), "utf8"), "mine and more\n", "and the agent's file is left alone");
	await fx.raw(wt, "checkout", "--", "a.txt");
	// Another merge than the one Lokkit started.
	await fx.raw(wt, "merge", "--no-commit", "--no-ff", await fx.raw(project, "commit-tree", "HEAD^{tree}", "-p", build.baseSha, "-m", "other")).catch(() => {});
	await refused(builds.changesDone(project, build.id), /Another merge is in progress/);
	assert.equal(await fx.headOf(), fx.head);
	assert.equal(fx.record().followUps.length, 0);
});

test("update: a conflict only in the decisions index is rebuilt by Lokkit; a number both sides used goes to the Build", async (t) => {
	const fx = await behind(t, { [`${DECISIONS_DIR}/ADR-0001-mine.md`]: adrText("ADR-0001", "Mine") }, {}, { docs: true });
	const { builds, project, build, wt } = fx;
	const index = () => readFileSync(join(wt, DECISIONS_DIR, "README.md"), "utf8");
	const add = async (id: string, title: string) => {
		const file = { [`${DECISIONS_DIR}/${id}-${title.toLowerCase()}.md`]: adrText(id, title) };
		put(project, file);
		await updateDocs(project);
		return fx.advance(file);
	};
	await add("ADR-0002", "Theirs");
	const result = await fx.update();
	assert.ok(result.how === "current", JSON.stringify(result));
	assert.match(index(), /Mine[\s\S]*Theirs/);
	assert.deepEqual([fx.record().followUps[0]!.update!.files, (await checkDocs(wt)).errors], [[], []]);

	await add("ADR-0003", "Again");
	put(wt, { [`${DECISIONS_DIR}/ADR-0003-own.md`]: adrText("ADR-0003", "Own") });
	fx.store.setPendingChange(project, build.id, "Add a record");
	assert.ok((await builds.changesDone(project, build.id, "Own record")).ok);
	assert.deepEqual(await fx.update(), { how: "conflict" });
	const own = `${DECISIONS_DIR}/ADR-0003-own.md`;
	assert.deepEqual(fx.record().pendingUpdate, { from: await fx.raw(project, "rev-parse", "main"), files: [own], numbers: ["ADR-0003"], with: ["b-0123456789ab"], at: "2026-12-11T12:00:00.000Z" });
	await refused(builds.changesDone(project, build.id), /^ADR-0003 would be used twice, so nothing was committed\. .*ADR-0003-own\.md/);
	rmSync(join(wt, own));
	put(wt, { [`${DECISIONS_DIR}/ADR-0004-own.md`]: adrText("ADR-0004", "Own") });
	const done = await builds.changesDone(project, build.id, "Renumbered");
	assert.ok(done.ok && done.commit, JSON.stringify(done));
	assert.deepEqual((await checkDocs(wt)).errors, []);
	assert.equal((await fx.parents(done.commit)).length, 2);
	assert.match(index(), /Again[\s\S]*Own/);
});

test("update: quitting between each save and its git command loses nothing and records each commit once", async (t) => {
	const body = (id: string) => `Bring up to date with main\n\nLokkit-Build: ${id}\nLokkit-Update: 1\n`;
	/** What Lokkit had done when it quit, then what the next start makes of it. */
	const quitAfter = async (files: readonly [Record<string, string>, Record<string, string>], steps: "saved" | "merged" | "committed") => {
		const fx = await behind(t, ...files);
		fx.store.startUpdate(fx.project, fx.build.id, fx.from);
		if (steps !== "saved") await fx.git.startUpdate(await fx.treeOf(), fx.from);
		const commit = steps === "committed" ? (await fx.git.commitAll(await fx.treeOf(), body(fx.build.id))).commit : undefined;
		return { fx, commit, result: await fx.update() };
	};
	const apart = [{ "mine.txt": "mine\n" }, { "theirs.txt": "theirs\n" }] as const;
	for (const steps of ["saved", "merged", "committed"] as const) {
		const { fx, commit, result } = await quitAfter(apart, steps);
		assert.ok(result.how === "current", `${steps}: ${JSON.stringify(result)}`);
		if (commit) assert.equal(result.head, commit, "recorded, never made again");
		assert.deepEqual(await fx.parents(result.head), [fx.head, fx.from], steps);
		assert.deepEqual(fx.record().followUps.map((f) => [f.commit, f.update?.from]), [[result.head, fx.from]], steps);
		await fx.clean(result.head);
	}
	for (const steps of ["saved", "merged"] as const) {
		const { fx, result } = await quitAfter(CLASH, steps);
		assert.deepEqual(result, { how: "conflict" }, steps);
		assert.deepEqual(fx.record().pendingUpdate?.files, ["a.txt"]);
		// Quit again, once the fix was committed and not recorded.
		writeFileSync(join(fx.wt, "a.txt"), "both\n");
		const { commit } = await fx.git.commitAll(await fx.treeOf(), body(fx.build.id));
		assert.deepEqual(await fx.update(), { how: "current", head: commit });
		assert.deepEqual(fx.record().followUps.map((f) => [f.commit, f.update?.files]), [[commit, ["a.txt"]]]);
		await fx.clean(commit);
	}
});

test("invariant 4: an update stops, and changes nothing, when the branch moved outside Lokkit, work isn't committed, or a merge Lokkit didn't start is there", async (t) => {
	const fx = await behind(t, { "mine.txt": "mine\n" }, { "theirs.txt": "theirs\n" });
	const { builds, project, build, wt } = fx;
	const stops = async (pattern: RegExp) => {
		const result = await fx.update();
		assert.ok(result.how === "failed", JSON.stringify(result));
		assert.match(result.reason, pattern);
		assert.ok(result.reason.length <= 200);
		assert.deepEqual([fx.record().pendingUpdate, fx.record().followUps], [undefined, []]);
	};
	writeFileSync(join(wt, "loose.txt"), "x\n");
	await stops(/^The Build has changes that aren't committed: loose\.txt$/);
	rmSync(join(wt, "loose.txt"));
	await fx.raw(wt, "merge", "--no-commit", "--no-ff", fx.from);
	await stops(/^A merge that Lokkit didn't start is in progress/);
	await fx.raw(wt, "merge", "--abort");
	// An unrecorded merge commit that only claims to be the update isn't taken for it.
	await fx.raw(wt, "commit", "-q", "--allow-empty", "-m", `Bring up to date with main\n\nLokkit-Build: ${build.id}\nLokkit-Update: 1`);
	await stops(/changed outside Lokkit/);
	const forged = await fx.headOf();
	await fx.raw(wt, "reset", "-q", "--hard", fx.head);
	fx.store.startUpdate(project, build.id, fx.from);
	await fx.raw(wt, "reset", "-q", "--hard", forged);
	const one = await fx.update();
	assert.ok(one.how === "failed" && /changed outside Lokkit/.test(one.reason), "one parent, even while an update waits");
	await fx.raw(wt, "reset", "-q", "--hard", fx.head);
	fx.store.clearUpdate(project, build.id);
	await fx.raw(project, "checkout", "-q", "-b", "other");
	await fx.raw(project, "branch", "-q", "-D", "main");
	await stops(/^There's no branch main any more$/);
	const unfinished = await building(t);
	const early = await unfinished.builds.update(unfinished.project, unfinished.build.id, never());
	assert.ok(early.how === "failed" && /isn't finished/.test(early.reason));
});

test("update: git's refusal, too many files and a failed rebuild each take the update back and give one line", async (t) => {
	// A settings file the agent changed and main changed too: git won't overwrite it.
	const settings = ".claude/settings.json";
	const local = await behind(t, { [settings]: "{\"mine\":1}\n" }, { [settings]: "{\"theirs\":1}\n" });
	const result = await local.update();
	assert.ok(result.how === "failed", JSON.stringify(result));
	assert.match(result.reason, /^git couldn't bring the Build up to date: error: /);
	assert.equal(readFileSync(join(local.wt, settings), "utf8"), "{\"mine\":1}\n");
	assert.equal(local.record().pendingUpdate, undefined);
	assert.equal(await local.headOf(), local.head);

	const names = Array.from({ length: 501 }, (_, i) => `f/${i}.txt`);
	const all = (text: string) => Object.fromEntries(names.map((name) => [name, text]));
	const many = await behind(t, all("mine\n"), all("theirs\n"));
	const stopped = await many.update();
	assert.deepEqual(stopped, { how: "failed", reason: "501 files conflict with main, more than Lokkit hands to a Build" });
	await many.clean(many.head);

	const newline = await behind(t, { "a\nb.txt": "mine\n" }, { "a\nb.txt": "theirs\n" });
	const odd = await newline.update();
	assert.ok(odd.how === "failed" && /can't record this conflict/.test(odd.reason), JSON.stringify(odd));
	await newline.clean(newline.head);

	const index = `${DECISIONS_DIR}/README.md`;
	const docs = await behind(t, { [`${DECISIONS_DIR}/ADR-0001-mine.md`]: adrText("ADR-0001", "Mine") }, { [index]: "changed on main\n", "docs/engineering/manifest.json": "not JSON\n" }, { docs: true });
	const broken = await docs.update();
	assert.ok(broken.how === "failed" && /^Lokkit couldn't rebuild the decisions index: docs\/engineering\/manifest\.json/.test(broken.reason), JSON.stringify(broken));
	await docs.clean(docs.head);
});

test("invariant 3: settings files changed on main arrive with the update, and the agent's own changes to them stay out", async (t) => {
	const fx = await behind(t, { "a.txt": "mine\n" }, { "a.txt": "theirs\n", ".claude/settings.json": "{\"theirs\":1}\n", ".codex/config.toml": "theirs = 1\n" });
	const { builds, project, build, wt } = fx;
	assert.deepEqual(await fx.update(), { how: "conflict" });
	put(wt, { "a.txt": "both\n", ".claude/settings.json": "{\"agent\":1}\n" });
	const done = await builds.changesDone(project, build.id, "Both");
	assert.ok(done.ok && done.commit, JSON.stringify(done));
	assert.deepEqual(done.left, [".claude/settings.json"]);
	assert.equal(await fx.raw(wt, "show", "HEAD:.claude/settings.json"), "{\"theirs\":1}");
	assert.equal(await fx.raw(wt, "show", "HEAD:.codex/config.toml"), "theirs = 1");
});

test("update: the setup command runs after an update that changed files, not when nothing changed; a failure is recorded and a changed file stops it", async (t) => {
	const fx = await behind(t, { "mine.txt": "mine\n" }, { "theirs.txt": "theirs\n" }, { setupTimeoutMs: 1000 });
	const { project, store, base, build, wt } = fx;
	const count = join(base, "ran");
	const ran = () => (existsSync(count) ? readFileSync(count, "utf8").length : 0);
	store.setSetupCommand(project, `printf x >> '${count}'; echo oops; exit 3`);
	const first = await fx.update();
	assert.ok(first.how === "current", JSON.stringify(first));
	assert.equal(ran(), 1);
	assert.deepEqual(fx.record().setup, { exit: 3, timedOut: false, tail: "oops\n" }, "a failure is shown, and stops nothing");
	assert.equal(fx.record().followUps[0]!.update!.setupDue, undefined);
	assert.deepEqual(await fx.update(), first);
	await fx.advance({});
	assert.equal((await fx.update()).how, "current");
	assert.deepEqual([ran(), fx.record().followUps.length], [1, 2], "main moved with no change to any file");

	store.setSetupCommand(project, "sleep 600");
	await fx.advance({ "theirs.txt": "again\n" });
	assert.equal((await fx.update()).how, "current");
	assert.deepEqual(fx.record().setup, { exit: null, timedOut: true, tail: "" });

	store.setSetupCommand(project, "echo changed > theirs.txt; echo new > made.txt");
	await fx.advance({ "theirs.txt": "once more\n" });
	assert.deepEqual(await fx.update(), { how: "failed", reason: "The setup command changed files in the Build: theirs.txt, made.txt" });
	await fx.raw(wt, "checkout", "--", ".");
	rmSync(join(wt, "made.txt"));

	// The project has no setup command any more, and one was still due.
	const from = await fx.advance({ "theirs.txt": "last\n" });
	store.startUpdate(project, build.id, from);
	await fx.git.startUpdate(await fx.treeOf(), from);
	await fx.git.commitAll(await fx.treeOf(), `x\n\nLokkit-Build: ${build.id}\nLokkit-Update: ${fx.record().followUps.length + 1}\n`);
	assert.ok((await fx.builds.review(project, build.id)).ok);
	assert.equal(fx.record().followUps.at(-1)!.update!.setupDue, true, "due after a restart, whoever records the commit");
	store.setSetupCommand(project, "");
	assert.equal((await fx.update()).how, "current");
	assert.equal(fx.record().followUps.at(-1)!.update!.setupDue, undefined);
});

test("update: a setup command that hangs ends with its group on Cancel order, Request changes, Merge, Discard and quitting, and stays due", async (t) => {
	const fx = await behind(t, { "mine.txt": "mine\n" }, { "theirs.txt": "theirs\n" });
	const { builds, store, project, build, wt, base } = fx;
	const pidFile = join(base, "setup.pid");
	store.setSetupCommand(project, `trap '' TERM HUP INT; echo $$ > '${pidFile}.new'; mv '${pidFile}.new' '${pidFile}'; sleep 600 & sleep 600`);
	const begin = async (signal = never(), by = builds) => {
		rmSync(pidFile, { force: true });
		const run = by.update(project, build.id, signal);
		for (let i = 0; i < 1000 && !existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 5));
		const pid = Number(readFileSync(pidFile, "utf8"));
		assert.ok(pid > 1 && groupLeft(pid));
		return { run, pid };
	};
	const due = () => fx.record().followUps.some((f) => f.update?.setupDue === true);

	const cancel = new AbortController();
	let begun = await begin(cancel.signal);
	assert.ok((await builds.review(project, build.id)).ok, "Review doesn't wait for it");
	cancel.abort();
	assert.deepEqual(await begun.run, { how: "stopped" });
	assert.equal(groupLeft(begun.pid), false);
	assert.ok(due());
	assert.equal(fx.record().setup, undefined);

	const quits = new Builds({ store, git: fx.git, env: fx.env, root: fx.root, temps: [] });
	begun = await begin(undefined, quits);
	await quits.closeTests();
	assert.equal(groupLeft(begun.pid), false);
	assert.deepEqual(await begun.run, { how: "quit" });
	assert.ok(due(), "so the next start repeats it");
	assert.deepEqual(await quits.update(project, build.id, never()), { how: "quit" });

	begun = await begin();
	assert.ok((await builds.requestChanges(project, build.id, "Rename it")).ok);
	assert.equal(groupLeft(begun.pid), false);
	assert.deepEqual(await begun.run, { how: "stopped" });
	assert.ok((await builds.changesDone(project, build.id, "Renamed")).ok);

	begun = await begin();
	const tests = await builds.runTests(project, build.id, await fx.headOf(), "exit 0", never());
	assert.deepEqual([tests, groupLeft(begun.pid), await begun.run], [{ how: "passed" }, false, { how: "stopped" }], "one command at a time in a worktree");

	begun = await begin();
	const merged = await builds.merge(project, build.id, await fx.headOf());
	assert.ok(merged.ok, JSON.stringify(merged));
	assert.equal(groupLeft(begun.pid), false);
	assert.deepEqual(await begun.run, { how: "stopped" });
	assert.ok(!existsSync(wt));
});

test("update: Cancel order before the commit takes the update back; Discard in the middle of a conflict removes the Build", async (t) => {
	const fx = await behind(t, { "mine.txt": "mine\n" }, { "theirs.txt": "theirs\n" });
	const { builds, project, build, git } = fx;
	assert.deepEqual(await fx.update(AbortSignal.abort()), { how: "stopped" });
	const cancel = new AbortController();
	const start = git.startUpdate.bind(git);
	git.startUpdate = async (...args) => {
		const started = await start(...args);
		cancel.abort();
		return started;
	};
	assert.deepEqual(await fx.update(cancel.signal), { how: "stopped" });
	await fx.clean(fx.head);
	assert.deepEqual(fx.record().followUps, []);

	git.startUpdate = start;
	put(project, { "mine.txt": "theirs\n" });
	await fx.raw(project, "add", "-A");
	await fx.raw(project, "commit", "-q", "-m", "clash");
	assert.deepEqual(await fx.update(), { how: "conflict" });
	assert.deepEqual(fx.record().pendingUpdate?.with, [], "no Build known on the other side");
	assert.ok((await builds.discard(project, build.id)).ok);
	assert.ok(!existsSync(fx.wt));
	assert.deepEqual([await fx.branches(), fx.record().status, fx.record().pendingUpdate], [[], "discarded", undefined]);
	assert.equal((await fx.update()).how, "failed");
});

test("invariant 4: a merge only forward refuses a branch that moved, with or without a conflict, even between its check and git's merge", async (t) => {
	const fx = await behind(t, { "mine.txt": "mine\n" }, { "theirs.txt": "theirs\n" });
	const { builds, project, build, git } = fx;
	assert.equal(await builds.upToDate(project, build.id), false);
	assert.equal(await builds.upToDate(project, "b-00000000dead"), false);
	for (const answer of [await builds.mergePreflight(project, build.id, fx.head, true), await builds.merge(project, build.id, fx.head, true)]) {
		assert.deepEqual(answer, { ok: false, error: "main has moved since this Build was brought up to date with it.", moved: true });
	}
	assert.equal(await fx.raw(project, "rev-parse", "main"), fx.from);
	const updated = await fx.update();
	assert.ok(updated.how === "current");
	assert.equal(await builds.upToDate(project, build.id), true);
	const shown = await builds.mergePreflight(project, build.id, updated.head, true);
	assert.ok(shown.ok && shown.preflight.kind === "ff");
	// Someone commits to main right after Lokkit's last check: git's own fast-forward refuses.
	const check = git.mergeCheck.bind(git);
	git.mergeCheck = async (...args) => {
		const result = await check(...args);
		await fx.advance({ "late.txt": "late\n" });
		return result;
	};
	assert.deepEqual(await builds.merge(project, build.id, updated.head, true), { ok: false, error: "main has moved since this Build was brought up to date with it.", moved: true });
	git.mergeCheck = check;
	assert.equal(await fx.raw(project, "log", "-1", "--format=%s", "main"), "theirs");
	assert.equal(fx.record().status, "active");
	const last = await fx.update();
	assert.ok(last.how === "current");
	const merged = await builds.merge(project, build.id, last.head, true);
	assert.ok(merged.ok && merged.kind === "ff" && merged.commit === last.head, JSON.stringify(merged));
	assert.equal(await fx.raw(project, "rev-parse", "main"), last.head);
});

// ── A large feature's own branch and folder (ADR-0050) ──

const HOME = "44444444-4444-4444-8444-444444444440";

/** A feature of three pieces on trip-planner, recorded, while the project folder is on another branch with work in it. */
async function featuring(t: TestContext, options: Parameters<typeof fixture>[1] = {}) {
	const fx = await fixture(t, options);
	const { builds, project, store, raw } = fx;
	const at = "2026-12-11T12:00:00.000Z";
	store.upsertThread(project, { id: HOME, cli: "codex", mode: "home", createdAt: at, lastActiveAt: at });
	const made = await builds.makeFeature(project, "trip-planner");
	assert.ok(made.ok, JSON.stringify(made));
	const { id, baseBranch, feature } = made.made;
	store.takeGroup(project, { id, baseBranch, conversation: HOME, said: "build it", build: true, merge: true, feature: { title: "trip planner", ...feature }, pieces: [1, 2, 3].map((n) => ({ title: `Piece ${n}`, line: "x" })) });
	await raw(project, "checkout", "-q", "-b", "elsewhere");
	put(project, { "a.txt": "being edited\n", "mine.txt": "not in git\n" });
	const mine = async () => [await raw(project, "status", "--porcelain=v1", "-b"), await raw(project, "reflog", "--format=%H %gs"), await raw(project, "rev-parse", "main"), readFileSync(join(project, "a.txt"), "utf8"), readFileSync(join(project, "mine.txt"), "utf8")];
	const now = () => store.snapshot(project).groups!.find((g) => g.id === id)!.feature!;
	const tip = () => raw(project, "rev-parse", "trip-planner");
	/** Piece `n`'s draft, by its own planner. */
	const planned = (n: number) => {
		const thread = `33333333-3333-4333-8333-33333333333${n}`;
		store.startPiece(project, id, n, { id: thread, cli: "codex", mode: "plan", startedBy: HOME, createdAt: at, lastActiveAt: at });
		return store.savePlan(project, thread, plan(`piece ${n}`)).plan.id;
	};
	const finish = async (build: { id: string; worktree: string }, files: Record<string, string>) => {
		put(build.worktree, files);
		let head = "";
		for (const { id: task } of store.tracker(project, build.id).tasks) {
			const done = await builds.taskDone(project, build.id, task);
			assert.ok(done.ok, JSON.stringify(done));
			head = done.commit;
		}
		return head;
	};
	const started = async (n: number, choice: Parameters<Builds["start"]>[3] = { branch: "trip-planner" }) => {
		const result = await builds.start(project, planned(n), undefined, choice);
		assert.ok(result.ok, JSON.stringify(result));
		return result.build;
	};
	/** Piece `n`'s Build with both tasks committed, and where it stands. */
	const piece = async (n: number, files: Record<string, string> = { [`${n}.txt`]: "x\n" }) => {
		const build = await started(n);
		return { build, head: await finish(build, files) };
	};
	return { ...fx, id, feature, folder: feature.worktree, mine, now, tip, planned, started, finish, piece, main: feature.baseSha };
}
const mergedOk = async (merge: ReturnType<Builds["merge"]>) => {
	const result = await merge;
	assert.ok(result.ok, JSON.stringify(result));
	assert.deepEqual(result.warnings, []);
	return result;
};
const FOREIGN = (head: string) => `trip-planner has commits that Lokkit didn't make. Lokkit goes on once it is back at ${head.slice(0, 7)}.`;

test("makeFeature gives a branch and a folder at the project's commit; every refusal makes nothing, and a failure removes only what it made", async (t) => {
	const fx = await fixture(t);
	const { builds, project, raw, root, env, store } = fx;
	const head = await raw(project, "rev-parse", "HEAD");
	const all = async () => [await raw(project, "for-each-ref"), await raw(project, "worktree", "list"), existsSync(join(root, projectKey(project))) ? readdirSync(join(root, projectKey(project))) : []];
	await raw(project, "branch", "taken");
	await raw(project, "branch", "below/it");
	await raw(project, "tag", "tagged");
	const before = await all();
	const both = async (name: string, pattern: RegExp, on = builds) => {
		await refused(on.featurePreflight(project, name), pattern);
		await refused(on.makeFeature(project, name), pattern);
		assert.deepEqual(await all(), before, name);
	};
	for (const name of ["", "Trip", "1trip", "-x", "a b", "a/b", "a.b", "trïp", "x".repeat(41), "trip\n"]) await both(name, /has a name of 1 to 40 letters/);
	for (const name of ["taken", "below", "tagged", "main"]) await both(name, /git already has something called/);
	// git has the last word, and what was there stays.
	const late = new Git(env);
	late.nameTaken = async () => false;
	await refused(new Builds({ store, git: late, env, root, temps: [] }).makeFeature(project, "taken"), /git can't make the branch taken/);
	assert.deepEqual((await all()).slice(0, 2), before.slice(0, 2));
	// Cut off after git made both.
	const cut = new Git(env);
	cut.addWorktree = async (...args) => {
		await Git.prototype.addWorktree.apply(new Git(env), args);
		throw new Error("cut off");
	};
	await refused(new Builds({ store, git: cut, env, root, temps: [] }).makeFeature(project, "trip-planner"), /cut off/);
	assert.deepEqual(await all(), [...before.slice(0, 2), []]);
	await raw(project, "checkout", "-q", "--detach");
	await refused(builds.makeFeature(project, "trip-planner"), /isn't on a branch/);
	await raw(project, "checkout", "-q", "main");

	writeFileSync(join(project, "a.txt"), "being edited\n");
	assert.deepEqual(await builds.featurePreflight(project, "trip-planner"), { ok: true, baseBranch: "main" });
	const result = await builds.makeFeature(project, "trip-planner");
	assert.ok(result.ok, JSON.stringify(result));
	const { id, baseBranch, feature } = result.made;
	assert.match(id, /^g-[0-9a-f]{12}$/);
	assert.deepEqual([baseBranch, feature], ["main", { branch: "trip-planner", baseSha: head, worktree: join(root, projectKey(project), id), gitDir: join(project, ".git", "worktrees", id) }]);
	assert.deepEqual([await raw(feature.worktree, "symbolic-ref", "--short", "HEAD"), await raw(feature.worktree, "rev-parse", "HEAD"), readFileSync(join(feature.worktree, "a.txt"), "utf8")], ["trip-planner", head, "one\n"]);
	assert.equal(readFileSync(join(project, "a.txt"), "utf8"), "being edited\n");
	await builds.unmakeFeature(project, { ...result.made, feature: { ...feature, worktree: project } });
	assert.ok(existsSync(feature.worktree) && existsSync(project), "only its own folder");
	await builds.unmakeFeature(project, result.made);
	assert.deepEqual(await all(), [...before.slice(0, 2), []]);
});

test("invariant 4: pieces are built, brought up to date and merged on the feature's branch while the project folder is dirty and on another branch", async (t) => {
	const fx = await featuring(t);
	const { builds, project, raw, folder } = fx;
	const before = await fx.mine();
	assert.equal(await builds.folder(project, "trip-planner"), undefined);
	const [one, two, three] = [await fx.piece(1), await fx.piece(2), await fx.piece(3, { "1.txt": "clash\n" })];
	assert.deepEqual([one.build.baseBranch, one.build.baseSha], ["trip-planner", fx.main]);

	const first = await mergedOk(builds.merge(project, one.build.id, one.head, true));
	assert.deepEqual([first.kind, first.commit, fx.now().head, await fx.tip(), first.putAside], ["ff", one.head, one.head, one.head, undefined]);
	assert.deepEqual([existsSync(one.build.worktree), await fx.branches()], [false, [two.build.branch, three.build.branch].sort()], "its folder and branch are gone");
	assert.equal(readFileSync(join(folder, "1.txt"), "utf8"), "x\n");

	// The branch moved: an order first brings the piece up to date with it, and never with main.
	const moved = await builds.merge(project, two.build.id, two.head, true);
	assert.ok(!moved.ok && moved.moved, JSON.stringify(moved));
	const updated = await builds.update(project, two.build.id, never());
	assert.ok(updated.how === "current", JSON.stringify(updated));
	assert.equal(await raw(project, "log", "-1", "--format=%s", updated.head), "Bring up to date with trip-planner");
	assert.equal((await mergedOk(builds.merge(project, two.build.id, updated.head, true))).kind, "ff");
	assert.equal(fx.now().head, updated.head);

	const review = await builds.review(project, three.build.id);
	assert.ok(review.ok && "refused" in review.review.merge && review.review.baseMoved, JSON.stringify(review));
	const clash = await builds.merge(project, three.build.id, three.head);
	assert.deepEqual([clash.ok, clash.files, await fx.tip()], [false, ["1.txt"], updated.head]);
	assert.deepEqual(await fx.mine(), before, "the project folder is as it was");
});

test("a piece starts from where the feature's branch is, whatever the project folder has checked out, and merges as a merge commit there", async (t) => {
	const fx = await featuring(t);
	const { builds, project, raw } = fx;
	await raw(project, "checkout", "-q", "-f", "--detach");
	const [one, two] = [await fx.piece(1), await fx.piece(2)];
	const project0 = await raw(project, "rev-parse", "HEAD");
	await mergedOk(builds.merge(project, one.build.id, one.head));
	const pre = await builds.mergePreflight(project, two.build.id, two.head);
	assert.deepEqual(pre.ok && [pre.preflight.baseBranch, pre.preflight.kind], ["trip-planner", "merge"]);
	const merged = await mergedOk(builds.merge(project, two.build.id, two.head));
	assert.equal(await raw(project, "log", "-1", "--format=%P", merged.commit), `${one.head} ${two.head}`);
	// The user's own Approve Build: no order's branch, and nothing uncommitted to warn of.
	const third = await builds.preflight(project, fx.planned(3));
	assert.deepEqual(third.ok && [third.preflight.baseBranch, third.preflight.baseSha, third.preflight.uncommitted], ["trip-planner", merged.commit, []]);
	assert.deepEqual([await raw(project, "rev-parse", "HEAD"), await raw(project, "rev-parse", "main")], [project0, fx.main]);
});

test("invariant 5: two merges at once into one feature go one after the other, and a start or a look meanwhile sees no foreign commit", async (t) => {
	const fx = await featuring(t);
	const { builds, project, raw } = fx;
	const [one, two] = [await fx.piece(1), await fx.piece(2)];
	const last = fx.planned(3);
	const looks: unknown[] = [];
	let going = true;
	const looking = (async () => {
		while (going) looks.push(await builds.folder(project, "trip-planner"));
	})();
	const [a, b, c] = await Promise.all([mergedOk(builds.merge(project, one.build.id, one.head)), mergedOk(builds.merge(project, two.build.id, two.head)), builds.start(project, last, undefined, { branch: "trip-planner" })]);
	going = false;
	await looking;
	assert.ok(looks.length > 1 && looks.every((look) => look === undefined), JSON.stringify(looks));
	assert.ok(c.ok, JSON.stringify(c));
	assert.deepEqual([a.kind, b.kind].sort(), ["ff", "merge"]);
	assert.equal(await fx.tip(), fx.now().head);
	for (const head of [one.head, two.head]) await raw(project, "merge-base", "--is-ancestor", head, "trip-planner");
	assert.equal(await raw(fx.folder, "status", "--porcelain"), "");
});

test("invariant 5: files someone changed in the feature's folder are put aside before a merge, named, and can be got back", async (t) => {
	const fx = await featuring(t);
	const { builds, project, raw, folder } = fx;
	const one = await fx.piece(1, { "a.txt": "piece\n", ".claude/settings.json": "{}\n" });
	put(folder, { "a.txt": "someone's\n", "new.txt": "new\n", ".claude/settings.local.json": "{}\n" });
	assert.equal(await builds.folder(project, "trip-planner"), undefined, "changed files don't stop it");
	const pre = await builds.mergePreflight(project, one.build.id, one.head, true);
	assert.ok(pre.ok, JSON.stringify(pre));
	assert.equal(readFileSync(join(folder, "a.txt"), "utf8"), "someone's\n", "looking changes nothing");
	const merged = await mergedOk(builds.merge(project, one.build.id, one.head, true));
	assert.deepEqual(merged.putAside?.sort(), ["a.txt", "new.txt"]);
	assert.deepEqual([readFileSync(join(folder, "a.txt"), "utf8"), existsSync(join(folder, "new.txt")), existsSync(join(folder, ".claude/settings.local.json"))], ["piece\n", false, true]);
	assert.match(await raw(project, "stash", "list"), /Lokkit: changed in the folder of trip-planner/);
	assert.equal(await raw(project, "show", "stash@{0}:a.txt"), "someone's");
	assert.equal(await raw(project, "show", "stash@{0}^3:new.txt"), "new");
});

test("invariant 5: a commit Lokkit didn't make on the feature's branch stops everything there until it's gone", async (t) => {
	const fx = await featuring(t);
	const { builds, project, raw, folder } = fx;
	const [one, two] = [await fx.piece(1), await fx.piece(2)];
	await mergedOk(builds.merge(project, one.build.id, one.head));
	const draft = fx.planned(3);
	const stops = async (reason: string) => {
		const tip = await raw(project, "rev-parse", "--verify", "--quiet", "refs/heads/trip-planner").catch(() => "");
		const trouble = { reason, branch: true };
		assert.deepEqual(await builds.folder(project, "trip-planner"), trouble);
		assert.deepEqual(await builds.start(project, draft, undefined, { branch: "trip-planner" }), { ok: false, error: reason, folder: trouble });
		assert.deepEqual(await builds.preflight(project, draft), { ok: false, error: reason });
		assert.deepEqual(await builds.merge(project, two.build.id, two.head, true), { ok: false, error: reason, folder: trouble });
		assert.deepEqual(await builds.merge(project, two.build.id, two.head), { ok: false, error: reason, folder: trouble });
		const update = await builds.update(project, two.build.id, never());
		assert.ok("reason" in update && update.reason.includes(reason), JSON.stringify(update));
		assert.equal(await raw(project, "rev-parse", "--verify", "--quiet", "refs/heads/trip-planner").catch(() => ""), tip);
		assert.equal(fx.now().head, one.head);
	};
	put(folder, { "theirs.txt": "x\n" });
	await raw(folder, "add", "-A");
	await raw(folder, "commit", "-q", "-m", "someone's");
	await stops(FOREIGN(one.head));
	await raw(folder, "reset", "-q", "--hard", fx.main);
	await stops(FOREIGN(one.head));
	await raw(folder, "checkout", "-q", "-b", "other");
	await stops("The folder of trip-planner is on other. Lokkit goes on once trip-planner is checked out there again.");
	await raw(folder, "branch", "-q", "-D", "trip-planner");
	rmSync(folder, { recursive: true });
	await stops(`The branch trip-planner is gone. Lokkit goes on once it is back at ${one.head.slice(0, 7)}.`);
	await raw(project, "worktree", "prune");
	await raw(project, "branch", "trip-planner", one.head);
	assert.equal(await builds.folder(project, "trip-planner"), undefined);
	await mergedOk(builds.merge(project, two.build.id, two.head));
});

test("a feature's deleted folder is made again from its branch at the next merge; a recorded folder that isn't its own is never used", async (t) => {
	const fx = await featuring(t);
	const { builds, project, raw, folder, store } = fx;
	const [one, two] = [await fx.piece(1), await fx.piece(2)];
	await mergedOk(builds.merge(project, one.build.id, one.head));
	rmSync(folder, { recursive: true });
	assert.equal(await builds.folder(project, "trip-planner"), undefined);
	assert.ok((await fx.started(3)).baseSha === one.head, "a piece starts without the folder");
	assert.equal(existsSync(folder), false);
	await mergedOk(builds.merge(project, two.build.id, two.head));
	assert.deepEqual([await raw(folder, "symbolic-ref", "--short", "HEAD"), readdirSync(folder).sort()], ["trip-planner", [".git", "1.txt", "2.txt", "a.txt"]]);

	const wrong = store.snapshot(project);
	wrong.groups![0]!.feature!.worktree = join(folder, "..", "g-ffffffffffff");
	const elsewhere = new Builds({ store: Object.create(store, { snapshot: { value: () => wrong } }) as Store, git: fx.git, env: fx.env, root: fx.root, temps: [] });
	await assert.rejects(elsewhere.folder(project, "trip-planner"), /isn't this feature's folder/);
});

test("the planner of a feature's piece gets the feature's folder, made again if it's gone; any other planner none", async (t) => {
	const fx = await featuring(t);
	const { builds, project, raw, folder, id, store } = fx;
	const one = await fx.piece(1);
	const planner = store.snapshot(project).groups![0]!.pieces[0]!.planner!;
	assert.deepEqual(await builds.plannerFolder(project, planner), { id, worktree: folder });
	assert.deepEqual([await builds.plannerFolder(project, THREAD), await builds.plannerFolder(project, OTHER)], [undefined, undefined]);
	await mergedOk(builds.merge(project, one.build.id, one.head));
	rmSync(folder, { recursive: true });
	assert.deepEqual(await Promise.all([builds.plannerFolder(project, planner), builds.featureFolder(project, id)]), Array(2).fill({ id, worktree: folder }));
	assert.deepEqual([await raw(folder, "rev-parse", "HEAD"), existsSync(join(folder, "1.txt"))], [one.head, true]);
	await assert.rejects(builds.featureFolder(project, "g-000000000000"), /has no folder any more/);
});

for (const forward of [true, false]) for (const docs of [true, false]) {
	test(`invariant 5: a quit between git's merge and its record is recorded by the next merge, never made twice (${forward ? "ordered" : "the user's"}, ${docs ? "with" : "without"} a docs commit)`, async (t) => {
		const fx = await featuring(t, { docs });
		const { builds, project, store, raw } = fx;
		const cutOff = async (id: string, head: string) => {
			const finish = store.finishMerge;
			store.finishMerge = () => { throw new Error("quit"); };
			await refused(builds.merge(project, id, head, forward), /couldn't record that: quit/);
			store.finishMerge = finish;
		};
		const both = [await fx.piece(1), await fx.piece(2)];
		if (docs) {
			// Docs that are out of date on the branch itself make the merge end with a commit of Lokkit's own.
			const update = fx.git.commitPaths.bind(fx.git);
			fx.git.commitPaths = (where, paths, message) => {
				writeFileSync(join(fx.folder, "generated.txt"), `${message.length}\n`);
				return update(where, [...paths, "generated.txt"], message);
			};
		}
		for (const [i, { build, head: done }] of both.entries()) {
			let head = done;
			if (forward && i === 1) {
				const updated = await builds.update(project, build.id, never());
				assert.ok(updated.how === "current", JSON.stringify(updated));
				head = updated.head;
			}
			const before = fx.now().head;
			await cutOff(build.id, head);
			assert.equal(fx.now().head, before);
			const tip = await fx.tip();
			assert.notEqual(tip, before);
			assert.equal(await builds.folder(project, "trip-planner"), undefined, "Lokkit's own commits aren't foreign");
			await raw(fx.folder, "commit", "-q", "--allow-empty", "-m", "someone's");
			assert.equal((await builds.folder(project, "trip-planner"))?.reason, FOREIGN(before), "one on top of them is");
			await raw(fx.folder, "reset", "-q", "--hard", tip);
			const again = await mergedOk(builds.merge(project, build.id, head, forward));
			assert.equal(await raw(project, "rev-parse", "trip-planner^{/Merge Build}").catch(() => "none"), await raw(project, "rev-parse", `${tip}^{/Merge Build}`).catch(() => "none"), "no second merge commit");
			assert.deepEqual([again.commit, fx.now().head, await fx.tip()], [again.commit, again.commit, again.commit]);
			assert.equal(existsSync(build.worktree), false);
		}
		assert.equal(await raw(project, "rev-parse", "main"), fx.main);
	});
}

test("two pieces that each add a decision record merge in the feature's folder, where a stray record is put aside and never read", async (t) => {
	const fx = await featuring(t, { docs: true });
	const { builds, project, raw, folder } = fx;
	const index = `${DECISIONS_DIR}/README.md`;
	const one = await fx.piece(1, { [`${DECISIONS_DIR}/ADR-0001-first.md`]: adrText("ADR-0001", "First") });
	const two = await fx.piece(2, { [`${DECISIONS_DIR}/ADR-0002-second.md`]: adrText("ADR-0002", "Second") });
	const three = await fx.piece(3, { [`${DECISIONS_DIR}/ADR-0003-third.md`]: adrText("ADR-0003", "Third") });
	await mergedOk(builds.merge(project, one.build.id, one.head));
	const stray = `${DECISIONS_DIR}/ADR-0009-draft.md`;
	for (const dir of [project, folder]) put(dir, { [stray]: adrText("ADR-0009", "Draft") });
	const merged = await mergedOk(builds.merge(project, two.build.id, two.head));
	assert.deepEqual([merged.kind, merged.putAside], ["merge", [stray]]);
	const text = readFileSync(join(folder, index), "utf8");
	assert.match(text, /ADR-0001[^]*ADR-0002/);
	assert.doesNotMatch(text, /ADR-0009|<<<<<<</);
	assert.deepEqual([(await checkDocs(folder)).errors, await raw(folder, "status", "--porcelain"), await fx.tip()], [[], "", fx.now().head]);

	// One git ignores isn't put aside: a merge that would read it is refused, and nothing moved.
	const ours = `${DECISIONS_DIR}/ADR-0004-ours.md`;
	put(project, { ".git/info/exclude": "ADR-0004*\n" });
	put(folder, { [ours]: adrText("ADR-0004", "Ours") });
	const kept = await builds.merge(project, three.build.id, three.head);
	assert.deepEqual([kept.ok, kept.files, await fx.tip()], [false, [ours], merged.commit]);
	rmSync(join(folder, ours));
	assert.equal((await mergedOk(builds.merge(project, three.build.id, three.head))).kind, "merge");
});

/** A feature whose pieces can be merged, and main moving on by the user's own commits, made outside the project folder. */
async function withMain(t: TestContext, options: Parameters<typeof featuring>[1] = {}) {
	const fx = await featuring(t, options);
	const { project, raw, builds, store, id } = fx;
	const hand = join(fx.base, "by-hand");
	await raw(project, "worktree", "add", "-q", hand, "main");
	const advance = async (files: Record<string, string>) => {
		put(hand, files);
		await raw(hand, "add", "-A", "-f");
		await raw(hand, "commit", "-q", "-m", "by hand");
		return raw(project, "rev-parse", "main");
	};
	/** Piece `n` is in the feature, by its own merge. */
	const land = async (n: number, files?: Record<string, string>) => {
		const { build, head } = await fx.piece(n, files);
		await mergedOk(builds.merge(project, build.id, head));
		return build;
	};
	const bring = (last = true, on: Builds = builds) => on.bringIn(project, id, last, never());
	const record = (build: { id: string }) => store.snapshot(project).builds.find((b) => b.id === build.id)!;
	const orderOf = (build: { id: string }) => store.snapshot(project).orders!.find((o) => o.buildId === build.id)!;
	const parents = (sha: string) => raw(project, "log", "-1", "--format=%P", sha);
	const file = (path: string, at = "trip-planner") => raw(project, "show", `${at}:${path}`);
	/** The feature's branch and folder, for "nothing changed". */
	const stands = async () => [await fx.tip(), await raw(fx.folder, "status", "--porcelain"), await raw(fx.folder, "stash", "list"), fx.now().head, fx.now().pending];
	/** Lokkit is gone just before or just after the `nth` call of this git method: the call never answers, and nothing after it runs. */
	const dying = (at: string, when: "before" | "after", nth = 1) => {
		const died = Promise.withResolvers<void>();
		const git = new Proxy(fx.git, {
			get(real, name) {
				const value = Reflect.get(real, name, real) as unknown;
				if (typeof value !== "function") return value;
				return (...args: unknown[]) => {
					const call = () => (value as (...a: unknown[]) => unknown).apply(real, args);
					if (name !== at || --nth !== 0) return call();
					const gone = () => {
						died.resolve();
						return new Promise(() => {});
					};
					return when === "before" ? gone() : Promise.resolve(call()).then(gone);
				};
			},
		});
		return { on: new Builds({ store, git, env: fx.env, root: fx.root, temps: [] }), died: died.promise };
	};
	return { ...fx, advance, land, bring, record, orderOf, parents, file, stands, dying };
}

test("invariant 4: main comes into a feature as one merge commit of Lokkit's in the feature's folder; main, the project folder and main's agent settings stay as they are", async (t) => {
	const fx = await withMain(t);
	const { raw, project } = fx;
	const one = await fx.land(1);
	const before = await fx.mine();
	assert.deepEqual(await fx.bring(false), { how: "current", head: fx.now().head }, "main hasn't moved");
	for (const last of [false, true]) {
		const from = await fx.advance({ [`main-${last}.txt`]: "m\n", ".claude/settings.json": `{"by":"main ${last}"}\n` });
		const head = fx.now().head;
		const brought = await fx.bring(last);
		assert.ok(brought.how === "current", JSON.stringify(brought));
		assert.deepEqual([await fx.tip(), fx.now().head, fx.now().pending, await fx.parents(brought.head)], [brought.head, brought.head, undefined, `${head} ${from}`]);
		assert.equal(await raw(project, "log", "-1", "--format=%s|%(trailers:only,unfold,separator=%x2C)", brought.head), `Bring up to date with main|Lokkit-Group: ${fx.id},Lokkit-Update: ${from}`);
		assert.deepEqual([await fx.file(`main-${last}.txt`), await fx.file("1.txt"), await fx.file(".claude/settings.json")], ["m", "x", `{"by":"main ${last}"}`]);
		assert.equal(await raw(project, "rev-parse", "main"), from);
		assert.deepEqual(await fx.bring(last), { how: "current", head: brought.head }, "once");
	}
	assert.equal(await raw(fx.folder, "status", "--porcelain"), "");
	const [after0, , , ...after] = await fx.mine();
	assert.deepEqual([after0, ...after], [before[0], ...before.slice(3)]);
	assert.equal(fx.record(one).status, "merged");
	// The next piece starts with main's work in it.
	const { build } = await fx.piece(2);
	assert.equal(build.baseSha, fx.now().head);
});

test("before a piece's turn, main that conflicts, uses the same decision number or needs the index rebuilt stays out, and nothing changes; at the end the index alone is rebuilt", async (t) => {
	const adr = (n: number, slug: string) => ({ [`${DECISIONS_DIR}/ADR-000${n}-${slug}.md`]: adrText(`ADR-000${n}`, slug) });
	const apart = async (fx: Awaited<ReturnType<typeof withMain>>) => {
		const was = [...await fx.stands(), await fx.raw(fx.folder, "reflog", "--format=%H %gs")];
		assert.deepEqual(await fx.bring(false), { how: "apart" });
		assert.deepEqual([...await fx.stands(), await fx.raw(fx.folder, "reflog", "--format=%H %gs")], was);
	};
	await Promise.all([
		(async () => {
			const fx = await withMain(t);
			await fx.land(1, { "a.txt": "piece\n" });
			await fx.advance({ "a.txt": "main\n" });
			await apart(fx);
		})(),
		(async () => {
			const fx = await withMain(t, { docs: true });
			await fx.land(1, adr(1, "piece"));
			await fx.advance(adr(1, "main"));
			await apart(fx);
			const brought = await fx.bring();
			assert.ok(brought.how === "conflict", JSON.stringify(brought));
			const { pendingUpdate } = fx.record({ id: brought.build });
			assert.deepEqual([pendingUpdate!.numbers, pendingUpdate!.files], [["ADR-0001"], [`${DECISIONS_DIR}/ADR-0001-piece.md`]], "the piece's own record gets another number");
		})(),
		(async () => {
			const fx = await withMain(t, { docs: true });
			await fx.land(1, adr(1, "piece"));
			// By hand, with its index written as Lokkit writes it.
			const hand = join(fx.base, "by-hand");
			put(hand, adr(2, "main"));
			await updateDocs(hand);
			await fx.advance({});
			await apart(fx);
			const brought = await fx.bring();
			assert.ok(brought.how === "current", JSON.stringify(brought));
			const index = await fx.file(`${DECISIONS_DIR}/README.md`);
			assert.match(index, /ADR-0001[^]*ADR-0002/);
			assert.doesNotMatch(index, /<<<<<<</);
			assert.deepEqual([(await checkDocs(fx.folder)).errors, (await fx.stands())[1]], [[], ""]);
		})(),
	]);
});

test("a conflict once every piece is in: the piece that last changed the file is open again from the feature's branch, also with three Builds at work", async (t) => {
	const fx = await withMain(t);
	const { builds, project, raw, store } = fx;
	store.setSetupCommand(project, "echo made > setup.log; echo setup.log >> \"$(git rev-parse --git-common-dir)/info/exclude\"");
	const one = await fx.land(1, { "a.txt": "piece\n", "1.txt": "x\n" });
	const two = await fx.land(2, { "a.txt": "two\n" });
	const three = await fx.land(3);
	const from = await fx.advance({ "a.txt": "main\n", "main.txt": "m\n" });
	// Three other Builds take every place.
	for (let i = 0; i < 3; i++) {
		const thread = `55555555-5555-4555-8555-55555555555${i}`;
		store.upsertThread(project, { id: thread, cli: "codex", mode: "plan", createdAt: "x", lastActiveAt: "x" });
		const made = await builds.start(project, store.savePlan(project, thread, plan(`other ${i}`)).plan.id);
		assert.ok(made.ok, JSON.stringify(made));
	}
	const head = fx.now().head;
	assert.deepEqual(await fx.bring(), { how: "conflict", build: two.id });
	const open = fx.record(two);
	assert.deepEqual([open.status, open.pendingUpdate!.files, open.pendingUpdate!.from, open.pendingUpdate!.branch, open.setup?.exit], ["active", ["a.txt"], from, "main", 0]);
	assert.deepEqual([fx.orderOf(two).state, store.snapshot(project).plans.find((p) => p.id === two.plan)!.status], ["open", "completed"]);
	assert.deepEqual([fx.record(one).status, fx.record(three).status, await fx.tip(), fx.now().pending, await raw(fx.folder, "status", "--porcelain")], ["merged", "merged", head, undefined, ""], "nothing is left in the feature's folder");
	assert.equal(await raw(two.worktree, "rev-parse", "HEAD"), head);
	assert.match(readFileSync(join(two.worktree, "a.txt"), "utf8"), /<<<<<<<[^]*two[^]*main/);
	assert.equal(readFileSync(join(two.worktree, "setup.log"), "utf8"), "made\n");
});

test("the fix of a piece that is open again: refused with markers, then one commit with main in it; Review and the merge count only that, and main is in", async (t) => {
	const fx = await withMain(t);
	const { builds, project, raw } = fx;
	const one = await fx.land(1, { "a.txt": "piece\n", "1.txt": "x\n" });
	await fx.land(2);
	const from = await fx.advance({ "a.txt": "main\n", "main.txt": "m\n", ".claude/settings.json": "{\"by\":\"main\"}\n" });
	const head = fx.now().head;
	assert.deepEqual(await fx.bring(), { how: "conflict", build: one.id });
	await refused(builds.changesDone(project, one.id, "Kept both"), /Conflict markers are left in a\.txt/);
	await refused(builds.merge(project, one.id, head, true), /./);
	put(one.worktree, { "a.txt": "piece\nmain\n" });
	const done = await builds.changesDone(project, one.id, "Kept both");
	assert.ok(done.ok && done.committed, JSON.stringify(done));
	assert.match(done.message, /up to date with main\./);
	assert.deepEqual([await fx.parents(done.commit!), await raw(project, "log", "-1", "--format=%s", done.commit!)], [`${head} ${from}`, "Bring up to date with main"]);
	const review = await builds.review(project, one.id);
	assert.ok(review.ok, JSON.stringify(review));
	assert.deepEqual(review.review.commits.map((c) => [c.sha, c.kind, c.conflict, c.files.map((f) => f.path)]), [[done.commit, "update", true, ["a.txt"]]]);
	const pre = await builds.mergePreflight(project, one.id, done.commit!, true);
	assert.ok(pre.ok && pre.preflight.commits === 1 && pre.preflight.kind === "ff", JSON.stringify(pre));
	const merged = await mergedOk(builds.merge(project, one.id, done.commit!, true));
	assert.equal(merged.commit, done.commit);
	assert.deepEqual(await fx.bring(), { how: "current", head: done.commit });
	assert.deepEqual([await fx.file("a.txt"), await fx.file("main.txt"), await fx.file("1.txt"), await fx.file(".claude/settings.json"), await raw(project, "rev-parse", "main")], ["piece\nmain", "m", "x", "{\"by\":\"main\"}", from]);
	assert.deepEqual([fx.record(one).status, fx.orderOf(one).state, existsSync(one.worktree), await fx.branches()], ["merged", "done", false, []]);
});

test("a discarded fix leaves the piece merged as it was; a conflict no piece touched goes to the one merged last; a feature or a main that isn't there is said", async (t) => {
	const fx = await withMain(t);
	const { builds, project, store, raw, git } = fx;
	const one = await fx.land(1, { "a.txt": "piece\n" });
	const two = await fx.land(2);
	await fx.advance({ "a.txt": "main\n" });
	const head = fx.now().head;
	const none = new Proxy(git, { get: (real, name) => { const value = Reflect.get(real, name, real); return name === "otherBuilds" ? async () => [] : typeof value === "function" ? value.bind(real) : value; } });
	assert.deepEqual(await fx.bring(true, new Builds({ store, git: none, env: fx.env, root: fx.root, temps: [] })), { how: "conflict", build: two.id });
	assert.ok((await builds.discard(project, two.id)).ok);
	assert.deepEqual([fx.record(two).status, existsSync(two.worktree), await fx.branches(), await fx.tip()], ["merged", false, [], head]);
	assert.match(store.snapshot(project).groups![0]!.hold!.reason, /^You discarded the fix/);
	assert.deepEqual(await fx.bring(), { how: "conflict", build: one.id });
	assert.ok((await builds.discard(project, one.id)).ok);

	await raw(project, "branch", "-m", "main", "trunk");
	assert.deepEqual(await fx.bring(), { how: "failed", reason: "There's no branch main any more" });
	await raw(project, "branch", "-m", "trunk", "main");
	await raw(fx.folder, "commit", "-q", "--allow-empty", "-m", "someone's");
	assert.deepEqual(await fx.bring(), { how: "folder", folder: { reason: FOREIGN(head), branch: true } });
	await raw(fx.folder, "reset", "-q", "--hard", head);
	store.cancelGroup(project, fx.id);
	assert.deepEqual(await fx.bring(), { how: "stopped" });
});

test("opening a piece again ends with its order or with Lokkit during the setup command, and a setup command that changes files stops it: nothing is left", async (t) => {
	const fx = await withMain(t);
	const { builds, project, store, id } = fx;
	const one = await fx.land(1, { "a.txt": "piece\n" });
	await fx.advance({ "a.txt": "main\n" });
	const nothing = async () => assert.deepEqual([fx.record(one), existsSync(one.worktree), await fx.branches(), fx.now().pending], [was, false, [], undefined]);
	const was = fx.record(one);
	store.setSetupCommand(project, "touch started; sleep 30");
	const during = async (on: Builds, signal: AbortSignal, end: () => unknown) => {
		const brought = on.bringIn(project, id, true, signal);
		for (const until = Date.now() + 5000; Date.now() < until && !existsSync(join(one.worktree, "started"));) await new Promise((r) => setTimeout(r, 10));
		await end();
		return brought;
	};
	const stop = new AbortController();
	assert.deepEqual(await during(builds, stop.signal, () => stop.abort()), { how: "stopped" });
	await nothing();
	const quits = new Builds({ store, git: fx.git, env: fx.env, root: fx.root, temps: [] });
	assert.deepEqual(await during(quits, never(), () => quits.closeTests()), { how: "quit" });
	await nothing();
	store.setSetupCommand(project, "echo x >> 1.txt; echo y > a.txt");
	assert.deepEqual(await fx.bring(), { how: "failed", reason: "The setup command changed files in the Build: a.txt, 1.txt" });
	await nothing();
	store.setSetupCommand(project, "exit 3");
	assert.deepEqual(await fx.bring(), { how: "conflict", build: one.id });
	assert.equal(fx.record(one).setup!.exit, 3, "one that fails is shown in Review, as at a start");
});

test("a quit at each step of bringing main in: what was committed is recorded, the rest is undone and begun again, and main comes in once", async (t) => {
	await Promise.all((["startUpdate", "commitAll", "decisionClashes"] as const).flatMap((at) => (["before", "after"] as const).map(async (when) => {
		const fx = await withMain(t);
		await fx.land(1);
		const from = await fx.advance({ "main.txt": "m\n" });
		const head = fx.now().head;
		const { on, died } = fx.dying(at, when);
		void fx.bring(true, on);
		await died;
		assert.equal(fx.now().pending, from, `${at} ${when}: saved before git runs`);
		assert.equal(await fx.builds.folder(fx.project, "trip-planner"), undefined, `${at} ${when}: Lokkit's own commit isn't foreign`);
		const again = await fx.bring();
		assert.ok(again.how === "current" && again.putAside === undefined, `${at} ${when}: ${JSON.stringify(again)}`);
		assert.deepEqual([await fx.stands(), await fx.parents(again.head)], [[again.head, "", "", again.head, undefined], `${head} ${from}`]);
		assert.equal(await fx.raw(fx.project, "rev-list", "--count", "--merges", "trip-planner"), "1");
	})));
});

test("a quit at each step of opening a piece again leaves it merged until it is saved; begun again, it is open once with nothing left over", async (t) => {
	await Promise.all(([["addWorktree", 1], ["startUpdate", 2], ["decisionClashes", 2], ["otherBuilds", 2]] as const).flatMap(([at, nth]) => (["before", "after"] as const).map(async (when) => {
		const fx = await withMain(t);
		const one = await fx.land(1, { "a.txt": "piece\n" });
		await fx.advance({ "a.txt": "main\n" });
		const was = fx.record(one);
		const { on, died } = fx.dying(at, when, nth);
		void fx.bring(true, on);
		await died;
		assert.deepEqual([fx.record(one), fx.now().pending], [was, undefined], `${at} ${when}`);
		assert.deepEqual(await fx.bring(), { how: "conflict", build: one.id }, `${at} ${when}`);
		assert.deepEqual([fx.record(one).pendingUpdate!.files, await fx.branches(), await fx.stands()], [["a.txt"], [one.branch], [fx.now().head, "", "", fx.now().head, undefined]]);
		assert.equal(await fx.raw(one.worktree, "rev-parse", "MERGE_HEAD"), fx.record(one).pendingUpdate!.from);
	})));
});

/** Every piece is in, main moved on meanwhile and came in, and the project folder is on main and clean: the whole can be merged. */
async function wholeReady(t: TestContext, options: Parameters<typeof featuring>[1] = {}) {
	const fx = await withMain(t, options);
	const { project, raw, store, id } = fx;
	for (const n of [1, 2, 3]) await fx.land(n);
	const base = await fx.advance({ "main.txt": "m\n" });
	const brought = await fx.bring();
	assert.ok(brought.how === "current", JSON.stringify(brought));
	await raw(project, "worktree", "remove", "--force", join(fx.base, "by-hand"));
	rmSync(join(project, "mine.txt"));
	await raw(project, "checkout", "-q", "-f", "main");
	const group = () => store.snapshot(project).groups!.find((g) => g.id === id)!;
	const firsts = async () => (await raw(project, "log", "--first-parent", "--format=%H", "main")).split("\n");
	const clean = async () => assert.deepEqual([await raw(project, "status", "--porcelain"), await raw(project, "rev-parse", "HEAD")], ["", await raw(project, "rev-parse", "main")]);
	return { ...fx, base, head: brought.head, group, firsts, clean };
}

test("invariant 4: a whole feature is one merge commit on main, with the feature's files and both parents; reverting it gives the old tree back, and its folder and branch go", async (t) => {
	const fx = await wholeReady(t);
	const { builds, project, raw, id, head, base } = fx;
	const before = await fx.firsts();
	assert.deepEqual(await builds.wholePreflight(project, id, head), { ok: true });
	const merged = await builds.mergeWhole(project, id, head);
	assert.ok(merged.ok, JSON.stringify(merged));
	const { commit } = merged;
	assert.deepEqual(await fx.firsts(), [commit, ...before], "one new commit on main");
	assert.deepEqual([await fx.parents(commit), await raw(project, "rev-parse", `${commit}^{tree}`)], [`${base} ${head}`, await raw(project, "rev-parse", `${head}^{tree}`)]);
	assert.equal(await raw(project, "log", "-1", "--format=%B", commit), `Merge feature: trip planner\n\nLokkit-Group: ${id}`);
	assert.deepEqual([fx.group().state, fx.group().feature!.mergeCommit, readFileSync(join(project, "2.txt"), "utf8")], ["done", commit, "x\n"]);
	await fx.clean();
	assert.deepEqual([await builds.mergeWhole(project, id, head), await builds.landWhole(project, id)], [{ ok: false, error: "The feature's order ended or waits, so nothing was merged." }, undefined], "never twice");
	assert.deepEqual(await builds.removeWhole(project, id), []);
	assert.deepEqual([existsSync(fx.folder), await raw(project, "for-each-ref", "--format=%(refname:short)", "refs/heads/trip-planner")], [false, ""]);
	await raw(project, "revert", "-m", "1", "--no-edit", commit);
	assert.equal(await raw(project, "rev-parse", "main^{tree}"), await raw(project, "rev-parse", `${base}^{tree}`));
});

test("a whole feature merges only at the checked commit, into a main that is in it, in a project folder that is ready; every refusal changes nothing", async (t) => {
	const fx = await wholeReady(t);
	const { builds, project, raw, id, head, store } = fx;
	const all = async () => [await raw(project, "for-each-ref"), await raw(project, "status", "--porcelain"), await raw(project, "stash", "list"), JSON.stringify(fx.group())];
	const refuses = async (expected: object, on: string = head) => {
		const before = await all();
		assert.deepEqual([await builds.wholePreflight(project, id, on), await builds.mergeWhole(project, id, on)], [expected, expected]);
		assert.deepEqual(await all(), before);
	};
	await refuses({ ok: false, error: "The feature changed after it was checked." }, fx.main);
	put(project, { "a.txt": "mid-edit\n" });
	await refuses({ ok: false, error: UNCOMMITTED_REFUSAL, wait: { branch: "main", folder: { reason: "The project folder has changes that aren't committed. Commit them, then try again." } } });
	await raw(project, "checkout", "-q", "--", "a.txt");
	await raw(project, "checkout", "-q", "elsewhere");
	await refuses({ ok: false, error: "The project is on elsewhere, not main. Check out main, then merge.", wait: { branch: "main", folder: { reason: "The project is on elsewhere, not main. Check out main, then try again.", branch: true } } });
	await raw(project, "checkout", "-q", "main");
	await raw(fx.folder, "commit", "-q", "--allow-empty", "-m", "someone's");
	await refuses({ ok: false, error: FOREIGN(head), wait: { branch: "trip-planner", folder: { reason: FOREIGN(head), branch: true } } });
	await raw(fx.folder, "reset", "-q", "--hard", head);
	store.holdFeature(project, id, { reason: "The tests failed" });
	await refuses({ ok: false, error: "The feature's order ended or waits, so nothing was merged." });
	store.clearFeatureHold(project, id);
	await raw(project, "commit", "-q", "--allow-empty", "-m", "moved");
	await refuses({ ok: false, error: "main has moved since this Build was brought up to date with it.", moved: true });

	// It moves after Lokkit's last look: git's own fast-forward refuses. And the order ends there.
	await raw(project, "reset", "-q", "--hard", "HEAD^");
	const late = (step: () => unknown) => new Builds({ store, env: fx.env, root: fx.root, temps: [], git: new Proxy(fx.git, { get: (real, name) => {
		const value = Reflect.get(real, name, real) as unknown;
		if (typeof value !== "function") return value;
		return async (...args: unknown[]) => {
			const made = await (value as (...a: unknown[]) => unknown).apply(real, args);
			if (name === "wholeCommit") await step();
			return made;
		};
	} }) });
	assert.deepEqual(await late(() => raw(project, "commit", "-q", "--allow-empty", "-m", "moved")).mergeWhole(project, id, head), { ok: false, error: "main has moved since this Build was brought up to date with it.", moved: true });
	await raw(project, "reset", "-q", "--hard", "HEAD^");
	const tip = await raw(project, "rev-parse", "main");
	assert.deepEqual(await late(() => store.cancelGroup(project, id)).mergeWhole(project, id, head), { ok: false, error: "The feature's order ended or waits, so nothing was merged." });
	assert.equal(await raw(project, "rev-parse", "main"), tip);
});

test("a feature that main already contains is recorded at the commit that brought it in, and never merged again: after a crash, the user's own merge, and a fast-forward", async (t) => {
	await Promise.all((["crash", "merge", "forward"] as const).map(async (how) => {
		const fx = await wholeReady(t);
		const { builds, project, raw, store, id, head } = fx;
		assert.equal(await builds.landWhole(project, id), undefined, "not in yet");
		if (how === "crash") {
			const finish = store.finishFeature;
			store.finishFeature = () => { throw new Error("the disk is full"); };
			const lost = await builds.mergeWhole(project, id, head);
			assert.match(lost.ok ? "" : lost.error, /^The feature was merged into main as [0-9a-f]{10}, but Lokkit couldn't record that: the disk is full$/);
			store.finishFeature = finish;
		} else await raw(project, "merge", "-q", ...(how === "merge" ? ["--no-ff", "--no-edit"] : ["--ff-only"]), "trip-planner");
		const at = await raw(project, "rev-parse", "main");
		await raw(project, "commit", "-q", "--allow-empty", "-m", "more");
		const now = await fx.firsts();
		assert.equal(await builds.landWhole(project, id), at, how);
		assert.deepEqual([fx.group().state, fx.group().feature!.mergeCommit, await fx.firsts()], ["done", at, now]);
		if (how === "forward") assert.equal(at, head);
		assert.deepEqual(await builds.removeWhole(project, id), []);
	}));
});

test("the setup and test commands run in the feature's folder at the checked commit; what they leave in tracked and new files is undone, what git ignores stays, and a quit or the order's end stops them", async (t) => {
	const fx = await wholeReady(t);
	const { builds, project, raw, store, id, head } = fx;
	const run = (command: string, on = builds, signal = never(), at = head) => on.runWhole(project, id, at, command, "test command", signal);
	writeFileSync(join(fx.folder, "..", "..", "outside"), "");
	await raw(project, "config", "core.excludesFile", join(fx.root, "ignored"));
	writeFileSync(join(fx.root, "ignored"), "node_modules\n");
	const standing = () => fx.stands();
	const before = await standing();
	assert.deepEqual(await run("echo changed > a.txt; rm 1.txt; mkdir -p new/deep node_modules; echo x > new/deep/file; echo y > node_modules/pkg; test \"$PWD\" = \"$LOKKIT_WORKTREE\""), { how: "passed" });
	assert.deepEqual([await standing(), existsSync(join(fx.folder, "new/deep/file")), readFileSync(join(fx.folder, "node_modules/pkg"), "utf8")], [before, false, "y\n"]);
	assert.deepEqual(await run("echo oops; echo x > new.txt; exit 3"), { how: "failed", reason: "The test command failed (exit 3)", tail: "oops\n" });
	assert.deepEqual(await builds.runWhole(project, id, head, "exit 4", "setup command", never()), { how: "failed", reason: "The setup command failed (exit 4)", tail: "" });
	assert.deepEqual(await run("true", builds, never(), fx.main), { how: "failed", reason: "The feature changed after it was checked", tail: "" });
	assert.deepEqual(await standing(), before);
	// What someone else left there is put aside before, never undone.
	put(fx.folder, { "theirs.txt": "keep\n" });
	assert.deepEqual(await run("test ! -e theirs.txt"), { how: "passed", putAside: ["theirs.txt"] });
	assert.equal(await raw(project, "show", "stash@{0}^3:theirs.txt"), "keep");
	await raw(project, "stash", "drop", "-q");

	const during = async (on: Builds, signal: AbortSignal, end: () => unknown) => {
		rmSync(join(fx.folder, "node_modules"), { recursive: true });
		const running = run("mkdir node_modules; echo x > new.txt; sleep 30", on, signal);
		for (const until = Date.now() + 5000; Date.now() < until && !existsSync(join(fx.folder, "new.txt"));) await new Promise((r) => setTimeout(r, 10));
		await end();
		return running;
	};
	const stop = new AbortController();
	assert.deepEqual(await during(builds, stop.signal, () => stop.abort()), { how: "stopped" });
	const quits = new Builds({ store, git: fx.git, env: fx.env, root: fx.root, temps: [] });
	assert.deepEqual(await during(quits, never(), () => quits.closeTests()), { how: "quit" });
	assert.deepEqual(await standing(), before);
	await raw(fx.folder, "commit", "-q", "--allow-empty", "-m", "someone's");
	assert.deepEqual(await run("true"), { how: "folder", branch: "trip-planner", folder: { reason: FOREIGN(head), branch: true } });
	store.cancelGroup(project, id);
	assert.deepEqual(await run("true"), { how: "stopped" });
});

test("a merged feature's folder or branch that can't be removed is named, and the merge stands; one that isn't merged is never removed", async (t) => {
	const fx = await wholeReady(t);
	const { builds, project, raw, id, head } = fx;
	assert.deepEqual(await builds.removeWhole(project, id), []);
	assert.ok(existsSync(fx.folder), "nothing is removed before the merge");
	const merged = await builds.mergeWhole(project, id, head);
	assert.ok(merged.ok, JSON.stringify(merged));
	writeFileSync(join(fx.folder, ".git"), "gitdir: /nowhere\n");
	const left = await builds.removeWhole(project, id);
	assert.equal(left.length, 2, JSON.stringify(left));
	assert.match(left[0]!, /^its folder \(Lokkit can't remove .*: its \.git file was changed\./);
	assert.match(left[1]!, /^its branch trip-planner \(/);
	assert.deepEqual([existsSync(fx.folder), await raw(project, "rev-parse", "main"), fx.group().state], [true, merged.commit, "done"]);
});

test("a merged piece is opened again to correct what a note says: its agent's note, one commit at the feature's head, and merged back; a quit or an ended order leaves it merged", async (t) => {
	const fx = await wholeReady(t);
	const { builds, project, store, id, head } = fx;
	const one = store.snapshot(project).builds.find((b) => b.baseBranch === "trip-planner")!;
	store.answerFeature(project, (store.holdFeature(project, id, { reason: "The tests failed" }), id), "Fix it");
	assert.deepEqual(await builds.reopen(project, one.id, "Use UTC"), { how: "open" });
	assert.deepEqual([fx.record(one).status, fx.record(one).pendingChange!.note, fx.record(one).pendingUpdate, await fx.raw(one.worktree, "rev-parse", "HEAD")], ["active", "Use UTC", undefined, head]);
	assert.deepEqual(await builds.reopen(project, one.id, "Again"), { how: "stopped" }, "once");
	assert.equal(fx.group().hold!.answer, "Fix it", "still there for another piece");
	put(one.worktree, { "1.txt": "utc\n" });
	const done = await builds.changesDone(project, one.id, "UTC");
	assert.ok(done.ok, JSON.stringify(done));
	const merged = await mergedOk(builds.merge(project, one.id, done.commit!, true));
	assert.deepEqual([await fx.parents(merged.commit), fx.now().head, fx.group().hold], [head, merged.commit, undefined], "the answer is used up");
	const quits = new Builds({ store, git: fx.git, env: fx.env, root: fx.root, temps: [] });
	await quits.closeTests();
	assert.deepEqual([await quits.reopen(project, one.id, "x"), fx.record(one).status, existsSync(one.worktree)], [{ how: "quit" }, "merged", false]);
	store.cancelGroup(project, id);
	assert.deepEqual([await builds.reopen(project, one.id, "x"), fx.record(one).status, existsSync(one.worktree)], [{ how: "stopped" }, "merged", false]);
});

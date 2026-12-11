import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { applyInit, planInit } from "../../docs/docs.ts";
import { BuildActions } from "./actions.ts";
import { Builds } from "./builds.ts";
import { Git } from "./git.ts";
import { worktreesRoot, type Confirmation, type SessionResult } from "./policy.ts";
import type { BuildTarget } from "./sessions.ts";
import { projectKey, Store } from "./store.ts";

const run = promisify(execFile);
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const plan = (title = "Build it") => `# ${title}\n\n## Section 1 — NFRs\nx\n## Section 2 — Metrics\nx\n## Section 3 — Risks\nx\n## Section 4 — Tasks\n- [ ] first task\n- [ ] second task\n## Section 5 — Done\nx\n`;
const SESSION: SessionResult = { ok: true, session: { id: A, cli: "codex", mode: "build", version: null, expectedVersion: "0" } };
const CANCELED = { ok: false, error: "Canceled.", canceled: true };

/** A git project with a saved plan, real Builds and a store, fake sessions, and a scripted confirmation. */
async function fixture(t: TestContext) {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-actions-")));
	t.after(() => rmSync(base, { recursive: true, force: true }));
	const home = join(base, "home");
	const project = join(base, "app");
	const bin = join(base, "cli");
	mkdirSync(home);
	mkdirSync(project);
	writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Test User\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n");
	writeFileSync(bin, "#!/bin/sh\nexit 0\n");
	chmodSync(bin, 0o755);
	const env = { PATH: process.env.PATH, HOME: home, LOKKIT_CODEX_BIN: bin, LOKKIT_CLAUDE_BIN: bin };
	const raw = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1" } })).stdout.trim();
	await raw(project, "init", "-q");
	await applyInit(project, await planInit(project));
	writeFileSync(join(project, "tracked.txt"), "1\n");
	await raw(project, "add", "-A");
	await raw(project, "commit", "-q", "-m", "base");
	const root = worktreesRoot(home);
	const store = new Store(join(base, "state"));
	for (const id of [A, B]) store.upsertThread(project, { id, cli: "codex", mode: "plan", createdAt: "2026-12-11T00:00:00.000Z", lastActiveAt: "x" });
	const saved = store.savePlan(project, A, plan()).plan;

	// Every call that matters, in order.
	const log: string[] = [];
	const real = new Builds({ store, git: new Git(env), env, root, temps: [] });
	const builds = new Proxy(real, {
		get(target, name) {
			const value = Reflect.get(target, name) as unknown;
			if (typeof value !== "function") return value;
			return (...args: unknown[]) => {
				log.push(`builds.${String(name)}`);
				return (value as (...a: unknown[]) => unknown).apply(target, args);
			};
		},
	});
	const save = store.setSetupCommand.bind(store);
	store.setSetupCommand = (...args) => {
		log.push("store.setSetupCommand");
		return save(...args);
	};
	const calls: { name: string; args: unknown[] }[] = [];
	const state = { session: SESSION as SessionResult, answers: [] as (boolean | Error)[], during: undefined as (() => unknown) | undefined };
	const session = (name: string) => async (...args: unknown[]) => {
		log.push(`sessions.${name}`);
		calls.push({ name, args });
		return state.session;
	};
	const shown: Confirmation[] = [];
	const actions = new BuildActions({
		store, builds,
		sessions: { startBuild: session("startBuild"), resumeBuild: session("resumeBuild"), requestChanges: session("requestChanges"), endBuild: async (thread) => void (log.push("sessions.endBuild"), calls.push({ name: "endBuild", args: [thread] })) },
		confirm: async (owner, confirmation) => {
			log.push("confirm");
			shown.push(confirmation);
			assert.equal(owner, 7);
			await state.during?.();
			state.during = undefined;
			const answer = state.answers.shift() ?? false;
			if (answer instanceof Error) throw answer;
			return answer;
		},
	});
	/** Approves `planId` with the confirm button, and returns the started Build. */
	const start = async (planId = saved.id) => {
		state.answers.push(true);
		const result = await actions.approve(7, project, { planId, cols: 100, rows: 30 });
		assert.ok(result.ok, JSON.stringify(result));
		return store.snapshot(project).builds.find((b) => b.id === result.build)!;
	};
	/** Commits every task of a Build, as its agent's done signals would. */
	const finish = async (buildId: string) => {
		const { tasks, build } = store.tracker(project, buildId);
		for (const [index, task] of tasks.entries()) {
			writeFileSync(join(build.worktree, `task-${index}.txt`), "x\n");
			const done = await real.taskDone(project, buildId, task.id);
			assert.ok(done.ok, JSON.stringify(done));
		}
		return raw(project, "rev-parse", build.branch);
	};
	const count = (name: string) => log.filter((entry) => entry === name).length;
	return { base, home, project, root, store, real, actions, saved, log, calls, shown, state, raw, start, finish, count };
}

test("invariant 1: without the confirm button nothing starts, merges, discards or saves the setup command", async (t) => {
	const { project, root, store, actions, saved, log, calls, state, raw, start, finish, count } = await fixture(t);
	const guarded = ["builds.start", "builds.merge", "builds.discard", "store.setSetupCommand"];
	const reached = () => guarded.map(count);

	// Cancel, a closed dialog, and a dialog that fails: nothing starts.
	assert.deepEqual(await actions.approve(7, project, { planId: saved.id, cols: 80, rows: 24 }), CANCELED);
	state.answers.push(new Error("no window"));
	const failed = await actions.approve(7, project, { planId: saved.id, cols: 80, rows: 24 });
	assert.ok(!failed.ok && /couldn't do that: no window/.test(failed.error) && !("canceled" in failed), JSON.stringify(failed));
	assert.deepEqual(await actions.setSetupCommand(7, project, "npm ci"), CANCELED);
	assert.deepEqual([reached(), calls, store.snapshot(project).builds, store.snapshot(project).setupCommand, existsSync(root), await raw(project, "branch", "--list", "lokkit/*")],
		[[0, 0, 0, 0], [], [], undefined, false, ""]);
	assert.equal(store.snapshot(project).plans[0]!.status, "draft");

	// A ready Build: Cancel at Merge and at Discard leaves it, its session and the base branch alone.
	const build = await start();
	const head = await finish(build.id);
	const before = await raw(project, "rev-parse", "main");
	calls.length = 0;
	assert.deepEqual(await actions.merge(7, project, { buildId: build.id, head }), CANCELED);
	assert.deepEqual(await actions.discard(7, project, build.id), CANCELED);
	assert.deepEqual([reached(), calls, await raw(project, "rev-parse", "main"), existsSync(build.worktree), store.snapshot(project).builds[0]!.status], [[1, 0, 0, 0], [], before, true, "active"]);

	// With the confirm button, each is reached once, after its dialog, and the session ends before git is touched.
	log.length = 0;
	state.answers.push(true);
	const merged = await actions.merge(7, project, { buildId: build.id, head });
	assert.deepEqual(merged, { ok: true, kind: "ff", commit: head, warnings: [] });
	assert.deepEqual(log, ["builds.mergePreflight", "confirm", "sessions.endBuild", "builds.merge"]);
	assert.deepEqual(calls, [{ name: "endBuild", args: [build.thread] }]);
	assert.equal(await raw(project, "rev-parse", "main"), head);

	const other = await start(store.savePlan(project, B, plan("Second plan")).plan.id);
	log.length = 0;
	calls.length = 0;
	state.answers.push(true);
	assert.deepEqual(await actions.discard(7, project, other.id), { ok: true });
	assert.deepEqual(log, ["confirm", "sessions.endBuild", "builds.discard"]);
	assert.deepEqual(calls, [{ name: "endBuild", args: [other.thread] }]);
	assert.deepEqual([existsSync(other.worktree), store.snapshot(project).builds.map((b) => b.status)], [false, ["merged", "discarded"]]);

	log.length = 0;
	state.answers.push(true);
	assert.deepEqual(await actions.setSetupCommand(7, project, "  npm ci  "), { ok: true, setupCommand: "npm ci" });
	assert.deepEqual(log, ["confirm", "store.setSetupCommand"]);
});

test("approve shows what will start, and starts exactly that", async (t) => {
	const { project, root, store, actions, saved, calls, shown, state, raw, count } = await fixture(t);
	store.setSetupCommand(project, "npm ci --ignore-scripts");
	writeFileSync(join(project, "tracked.txt"), "2\n");
	state.answers.push(true);
	const result = await actions.approve(7, project, { planId: saved.id, cols: 100, rows: 30 });
	assert.ok(result.ok, JSON.stringify(result));
	const build = store.snapshot(project).builds[0]!;
	assert.deepEqual(result, { ok: true, build: build.id, session: SESSION });

	const { message, detail, confirm } = shown[0]!;
	assert.equal(message, "Start a Build of “Build it”?");
	assert.equal(confirm, "Start Build");
	assert.equal(build.worktree, join(root, projectKey(project), build.id));
	assert.deepEqual(detail.split("\n\n"), [
		"2 tasks, built by Codex.",
		"Base branch: main",
		`Worktree: ${build.worktree}`,
		"Setup command, which Lokkit runs in the worktree outside any sandbox before the agent starts:\nnpm ci --ignore-scripts",
		"1 file has uncommitted changes in the project. They won't be in the Build:\ntracked.txt",
		"The agent works through the tasks without stopping, and Lokkit commits each one on a branch of its own. Nothing reaches main until you review the Build and merge it.",
	]);
	// The session gets the Build from the store's own records, in the confirming window, at its size.
	const target: BuildTarget = { id: build.id, thread: build.thread, cli: "codex", worktree: build.worktree, otherWorktrees: [], createdAt: store.snapshot(project).threads.find((x) => x.id === build.thread)!.createdAt };
	assert.deepEqual(calls, [{ name: "startBuild", args: [7, project, target, "start", 100, 30] }]);
	assert.deepEqual([build.baseBranch, build.cli, build.setup?.exit !== undefined], ["main", "codex", true]);

	// Whatever changes while the dialog is open, the user's yes was to something else: nothing starts.
	const next = store.savePlan(project, B, plan("Second plan")).plan;
	const started = count("builds.start");
	for (const [during, error] of [
		[() => store.requestBuild(project, { thread: B }, next.id, "claude"), /project changed while the confirmation was open/],
		[() => raw(project, "checkout", "-q", "-b", "side"), /project changed while the confirmation was open/],
		[() => raw(project, "commit", "-q", "--allow-empty", "-m", "moved"), /project changed while the confirmation was open/],
		[() => store.setSetupCommand(project, "make setup"), /project changed while the confirmation was open/],
		[() => store.clearPlan(project, next.id, "user"), /cleared|draft/],
	] as const) {
		state.during = during;
		state.answers.push(true);
		const refused = await actions.approve(7, project, { planId: next.id, cols: 80, rows: 24 });
		assert.ok(!refused.ok && error.test(refused.error), JSON.stringify(refused));
	}
	assert.deepEqual([count("builds.start"), calls.length, store.snapshot(project).builds.length], [started, 1, 1]);

	// A Build whose session can't launch is still started: the answer carries why, and Resume tries again.
	store.restorePlan(project, next.id, "user");
	state.session = { ok: false, error: "Lokkit won't start Codex while x.rules holds rules." };
	state.answers.push(true);
	const paused = await actions.approve(7, project, { planId: next.id, cols: 80, rows: 24 });
	assert.ok(paused.ok && !paused.session.ok && store.snapshot(project).builds.length === 2, JSON.stringify(paused));

	// A plan that isn't this project's, or can't be built, is refused before any dialog.
	const dialogs = shown.length;
	for (const planId of ["p-000000000000", saved.id]) {
		const refused = await actions.approve(7, project, { planId, cols: 80, rows: 24 });
		assert.ok(!refused.ok && !("canceled" in refused), JSON.stringify(refused));
	}
	assert.equal(shown.length, dialogs);
});

test("resume, review and request changes reach only this project's active Builds", async (t) => {
	const { base, project, store, actions, calls, shown, state, start, finish, count } = await fixture(t);
	const build = await start();
	const second = await start(store.savePlan(project, B, plan("Second plan")).plan.id);
	calls.length = 0;

	// Resume passes the thread's saved conversation and the other active Builds' worktrees.
	const conversation = "33333333-3333-4333-8333-333333333333";
	const thread = store.snapshot(project).threads.find((x) => x.id === build.thread)!;
	store.upsertThread(project, { ...thread, codexThreadId: conversation });
	assert.deepEqual(await actions.resume(7, project, { buildId: build.id, cols: 90, rows: 20 }), SESSION);
	const target: BuildTarget = { id: build.id, thread: build.thread, cli: "codex", worktree: build.worktree, otherWorktrees: [second.worktree], createdAt: thread.createdAt, codexThreadId: conversation };
	assert.deepEqual(calls, [{ name: "resumeBuild", args: [7, project, target, "resume", 90, 20] }]);

	// Request changes needs a ready Build and a note; then the session is relaunched, and a later Resume carries the changes message.
	const unready = await actions.requestChanges(7, project, { buildId: build.id, note: "Rename it.", cols: 80, rows: 24 });
	assert.ok(!unready.ok && /isn't finished/.test(unready.error), JSON.stringify(unready));
	const head = await finish(build.id);
	const empty = await actions.requestChanges(7, project, { buildId: build.id, note: "  ", cols: 80, rows: 24 });
	assert.ok(!empty.ok && /A change request is 1 to 2000 characters/.test(empty.error), JSON.stringify(empty));
	assert.equal(count("sessions.requestChanges"), 0);
	const review = await actions.review(project, build.id);
	assert.ok(review.ok && review.review.head === head && review.review.commits.length === 2 && "kind" in review.review.merge, JSON.stringify(review));
	calls.length = 0;
	assert.deepEqual(await actions.requestChanges(7, project, { buildId: build.id, note: "Rename it.", cols: 80, rows: 24 }), { ok: true, session: SESSION });
	assert.deepEqual(calls, [{ name: "requestChanges", args: [7, project, target, 80, 24] }]);
	assert.equal(store.snapshot(project).builds[0]!.pendingChange!.note, "Rename it.");
	await actions.resume(7, project, { buildId: build.id, cols: 80, rows: 24 });
	assert.deepEqual(calls.at(-1), { name: "resumeBuild", args: [7, project, target, "changes", 80, 24] });
	// A Build with a change request waiting can't be merged: no dialog.
	const waiting = await actions.merge(7, project, { buildId: build.id, head });
	assert.ok(!waiting.ok && shown.length === 2, JSON.stringify(waiting));

	// Another project's window can't reach this Build by its id, and no dialog opens for it.
	const elsewhere = join(base, "elsewhere");
	mkdirSync(elsewhere);
	const sessionsBefore = calls.length;
	for (const refused of [
		await actions.resume(7, elsewhere, { buildId: build.id, cols: 80, rows: 24 }),
		await actions.review(elsewhere, build.id),
		await actions.requestChanges(7, elsewhere, { buildId: build.id, note: "x", cols: 80, rows: 24 }),
		await actions.merge(7, elsewhere, { buildId: build.id, head }),
		await actions.discard(7, elsewhere, build.id),
	]) assert.ok(!refused.ok && /no Build|isn't a git repository|not a git/i.test(refused.error), JSON.stringify(refused));
	assert.deepEqual([shown.length, calls.length, store.snapshot(project).builds.map((b) => b.status)], [2, sessionsBefore, ["active", "active"]]);

	// A discarded Build has no session to open, and nothing left to discard.
	state.answers.push(true);
	assert.deepEqual(await actions.discard(7, project, second.id), { ok: true });
	const gone = await actions.resume(7, project, { buildId: second.id, cols: 80, rows: 24 });
	assert.deepEqual(gone, { ok: false, error: `Build ${second.id} is discarded, so it has no session to open.` });
	assert.deepEqual(await actions.discard(7, project, second.id), { ok: false, error: `Build ${second.id} is discarded, so there's nothing to discard.` });
});

test("merge, discard and setup-command confirmations say what will happen, and a refusal shows no dialog", async (t) => {
	const { project, store, actions, shown, state, raw, start, finish, count } = await fixture(t);
	const build = await start();
	shown.length = 0;
	// Not ready, or not the commit that was reviewed: refused with no dialog.
	const early = await actions.merge(7, project, { buildId: build.id, head: build.baseSha });
	assert.ok(!early.ok && /isn't finished/.test(early.error), JSON.stringify(early));
	const head = await finish(build.id);
	const stale = await actions.merge(7, project, { buildId: build.id, head: build.baseSha });
	assert.ok(!stale.ok && /changed after you reviewed it/.test(stale.error), JSON.stringify(stale));
	assert.equal(shown.length, 0);

	// Fast-forward, then the same Build once the base branch has moved.
	await actions.merge(7, project, { buildId: build.id, head });
	assert.deepEqual(shown.at(-1), {
		message: "Merge “Build it” into main?",
		detail: "2 commits. Fast-forward.\n\nThe Build's session ends first. After the merge, Lokkit removes the Build's worktree and branch.",
		confirm: "Merge",
	});
	writeFileSync(join(project, "other.txt"), "x\n");
	await raw(project, "add", "other.txt");
	await raw(project, "commit", "-q", "-m", "moved");
	// A commit that reaches the Build while the dialog is open: the merge is of the reviewed commit or nothing.
	state.during = async () => {
		writeFileSync(join(build.worktree, "late.txt"), "x\n");
		await raw(build.worktree, "add", "late.txt");
		await raw(build.worktree, "commit", "-q", "-m", "late");
	};
	state.answers.push(true);
	const moved = await actions.merge(7, project, { buildId: build.id, head });
	assert.match(shown.at(-1)!.detail, /^2 commits\. The base branch has moved: Lokkit will make a merge commit\./);
	assert.ok(!moved.ok && count("builds.merge") === 1 && store.snapshot(project).builds[0]!.status === "active", JSON.stringify(moved));
	assert.equal((await raw(project, "log", "-1", "--format=%s", "main")), "moved");

	await actions.discard(7, project, build.id);
	assert.deepEqual(shown.at(-1), {
		message: "Discard the Build of “Build it”?",
		detail: "Lokkit deletes its 2 commits, its worktree with anything uncommitted in it, and its branch. The plan becomes a draft again. This can't be undone.",
		confirm: "Discard Build",
	});

	// The setup command: the exact line that would be saved; nothing to ask when nothing changes or it can't be saved.
	shown.length = 0;
	for (const bad of ["a\nb", "x".repeat(2001), "a\u0000b"]) {
		assert.deepEqual(await actions.setSetupCommand(7, project, bad), { ok: false, error: "A setup command is one line of at most 2000 characters." });
	}
	assert.deepEqual(await actions.setSetupCommand(7, project, "   "), { ok: true });
	assert.equal(shown.length, 0);
	state.answers.push(true);
	assert.deepEqual(await actions.setSetupCommand(7, project, " npm ci && npm run build "), { ok: true, setupCommand: "npm ci && npm run build" });
	assert.deepEqual(shown.at(-1), {
		message: "Save this setup command?",
		detail: "npm ci && npm run build\n\nLokkit runs it in every new Build worktree, outside any sandbox, before the agent starts.",
		confirm: "Save",
	});
	assert.deepEqual(await actions.setSetupCommand(7, project, "npm ci && npm run build"), { ok: true, setupCommand: "npm ci && npm run build" });
	assert.equal(shown.length, 1);
	assert.deepEqual(await actions.setSetupCommand(7, project, ""), CANCELED);
	assert.deepEqual(shown.at(-1), { message: "Remove the setup command?", detail: "New Builds will start without one.", confirm: "Remove" });
	assert.equal(store.snapshot(project).setupCommand, "npm ci && npm run build");
	state.answers.push(true);
	assert.deepEqual(await actions.setSetupCommand(7, project, ""), { ok: true });
	assert.equal(store.snapshot(project).setupCommand, undefined);
});

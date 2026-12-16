import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { applyInit, planInit } from "../../docs/docs.ts";
import { BuildActions } from "./actions.ts";
import { Builds } from "./builds.ts";
import { Git } from "./git.ts";
import { worktreesRoot, type ClaudeServer, type CodexServer, type Confirmation, type SessionResult } from "./policy.ts";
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
	const saveMcp = store.setMcpAllowlist.bind(store);
	store.setMcpAllowlist = (...args) => {
		log.push("store.setMcpAllowlist");
		return saveMcp(...args);
	};
	const calls: { name: string; args: unknown[] }[] = [];
	const state = {
		session: SESSION as SessionResult, answers: [] as (boolean | Error)[], during: undefined as (() => unknown) | undefined,
		// The user's own MCP servers, as Sessions.userMcpServers reads them (row 43).
		mcp: { claude: {} as Record<string, ClaudeServer>, codex: [] as CodexServer[] },
		// M8b: whether a Code session is live in the project, as Sessions.codeLive answers.
		codeLive: false,
		// M9a: whether Home is in a turn; and how many checkout holds are open now.
		homeBusy: false,
		held: 0,
	};
	const session = (name: string) => async (...args: unknown[]) => {
		log.push(`sessions.${name}`);
		calls.push({ name, args });
		return state.session;
	};
	const shown: Confirmation[] = [];
	// Docs setup's one commit is logged, like the other guarded calls.
	const realGit = new Git(env);
	const git = {
		repoState: realGit.repoState.bind(realGit), untracked: realGit.untracked.bind(realGit),
		commitPaths: (...args: Parameters<Git["commitPaths"]>) => (log.push("git.commitPaths"), realGit.commitPaths(...args)),
	};
	const actions = new BuildActions({
		store, builds, git,
		sessions: { startBuild: session("startBuild"), resumeBuild: session("resumeBuild"), requestChanges: session("requestChanges"), openPlanner: session("openPlanner"), userMcpServers: async () => structuredClone(state.mcp),
			checkoutBusy: () => (state.codeLive ? "code" : state.homeBusy ? "home" : undefined),
			holdCheckout: () => {
				log.push("sessions.holdCheckout");
				state.held += 1;
				let once = false;
				return () => void (once || (once = true, state.held -= 1, log.push("sessions.release")));
			},
			endBuild: async (thread) => void (log.push("sessions.endBuild"), calls.push({ name: "endBuild", args: [thread] })) },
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
		const result = await actions.approve(7, project, { planId });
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
	assert.deepEqual(await actions.approve(7, project, { planId: saved.id }), CANCELED);
	state.answers.push(new Error("no window"));
	const failed = await actions.approve(7, project, { planId: saved.id });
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
	// M9a: the checkout is held from after the dialog until the merge ends.
	assert.deepEqual(log, ["builds.mergePreflight", "confirm", "sessions.holdCheckout", "sessions.endBuild", "builds.merge", "sessions.release"]);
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
	const result = await actions.approve(7, project, { planId: saved.id });
	assert.ok(result.ok, JSON.stringify(result));
	const build = store.snapshot(project).builds[0]!;
	assert.deepEqual(result, { ok: true, build: build.id, session: SESSION });

	const { message, detail, confirm } = shown[0]!;
	assert.equal(message, "Start a Build of “Build it”?");
	assert.equal(confirm, "Start Build");
	assert.equal(build.worktree, join(root, projectKey(project), build.id));
	assert.deepEqual(detail.split("\n\n"), [
		"2 tasks, built by Codex.",
		"Model: Agent default.",
		"Base branch: main",
		`Worktree: ${build.worktree}`,
		"Setup command, which Lokkit runs in the worktree outside any sandbox before the agent starts:\nnpm ci --ignore-scripts",
		"1 file has uncommitted changes in the project. They won't be in the Build:\ntracked.txt",
		"The agent works through the tasks without stopping, and Lokkit commits each one on a branch of its own. Nothing reaches main until you review the Build and merge it.",
	]);
	// The session gets the Build from the store's own records, in the confirming window, at its size.
	const target: BuildTarget = { id: build.id, thread: build.thread, cli: "codex", worktree: build.worktree, otherWorktrees: [], createdAt: store.snapshot(project).threads.find((x) => x.id === build.thread)!.createdAt };
	assert.deepEqual(calls, [{ name: "startBuild", args: [7, project, target, "start"] }]);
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
		const refused = await actions.approve(7, project, { planId: next.id });
		assert.ok(!refused.ok && error.test(refused.error), JSON.stringify(refused));
	}
	assert.deepEqual([count("builds.start"), calls.length, store.snapshot(project).builds.length], [started, 1, 1]);

	// A Build whose session can't launch is still started: the answer carries why, and Resume tries again.
	store.restorePlan(project, next.id, "user");
	state.session = { ok: false, error: "Lokkit won't start Codex while x.rules holds rules." };
	state.answers.push(true);
	const paused = await actions.approve(7, project, { planId: next.id });
	assert.ok(paused.ok && !paused.session.ok && store.snapshot(project).builds.length === 2, JSON.stringify(paused));

	// A plan that isn't this project's, or can't be built, is refused before any dialog.
	const dialogs = shown.length;
	for (const planId of ["p-000000000000", saved.id]) {
		const refused = await actions.approve(7, project, { planId });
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
	assert.deepEqual(await actions.resume(7, project, { buildId: build.id }), SESSION);
	const target: BuildTarget = { id: build.id, thread: build.thread, cli: "codex", worktree: build.worktree, otherWorktrees: [second.worktree], createdAt: thread.createdAt, codexThreadId: conversation };
	assert.deepEqual(calls, [{ name: "resumeBuild", args: [7, project, target, "resume"] }]);

	// Request changes needs a ready Build and a note; then the session is relaunched, and a later Resume carries the changes message.
	const unready = await actions.requestChanges(7, project, { buildId: build.id, note: "Rename it." });
	assert.ok(!unready.ok && /isn't finished/.test(unready.error), JSON.stringify(unready));
	const head = await finish(build.id);
	const empty = await actions.requestChanges(7, project, { buildId: build.id, note: "  " });
	assert.ok(!empty.ok && /A change request is 1 to 2000 characters/.test(empty.error), JSON.stringify(empty));
	assert.equal(count("sessions.requestChanges"), 0);
	const review = await actions.review(project, build.id);
	assert.ok(review.ok && review.review.head === head && review.review.commits.length === 2 && "kind" in review.review.merge, JSON.stringify(review));
	calls.length = 0;
	assert.deepEqual(await actions.requestChanges(7, project, { buildId: build.id, note: "Rename it." }), { ok: true, session: SESSION });
	assert.deepEqual(calls, [{ name: "requestChanges", args: [7, project, target] }]);
	assert.equal(store.snapshot(project).builds[0]!.pendingChange!.note, "Rename it.");
	await actions.resume(7, project, { buildId: build.id });
	assert.deepEqual(calls.at(-1), { name: "resumeBuild", args: [7, project, target, "changes"] });
	// A Build with a change request waiting can't be merged: no dialog.
	const waiting = await actions.merge(7, project, { buildId: build.id, head });
	assert.ok(!waiting.ok && shown.length === 2, JSON.stringify(waiting));

	// Another project's window can't reach this Build by its id, and no dialog opens for it.
	const elsewhere = join(base, "elsewhere");
	mkdirSync(elsewhere);
	const sessionsBefore = calls.length;
	for (const refused of [
		await actions.resume(7, elsewhere, { buildId: build.id }),
		await actions.review(elsewhere, build.id),
		await actions.requestChanges(7, elsewhere, { buildId: build.id, note: "x" }),
		await actions.merge(7, elsewhere, { buildId: build.id, head }),
		await actions.discard(7, elsewhere, build.id),
	]) assert.ok(!refused.ok && /no Build|isn't a git repository|not a git/i.test(refused.error), JSON.stringify(refused));
	assert.deepEqual([shown.length, calls.length, store.snapshot(project).builds.map((b) => b.status)], [2, sessionsBefore, ["active", "active"]]);

	// A discarded Build has no session to open, and nothing left to discard.
	state.answers.push(true);
	assert.deepEqual(await actions.discard(7, project, second.id), { ok: true });
	const gone = await actions.resume(7, project, { buildId: second.id });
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
		detail: "npm ci && npm run build\n\nLokkit runs it in every new Build worktree, outside any sandbox, before the agent works there.",
		confirm: "Save",
	});
	assert.deepEqual(await actions.setSetupCommand(7, project, "npm ci && npm run build"), { ok: true, setupCommand: "npm ci && npm run build" });
	assert.equal(shown.length, 1);
	assert.deepEqual(await actions.setSetupCommand(7, project, ""), CANCELED);
	assert.deepEqual(shown.at(-1), { message: "Remove the setup command?", detail: "New Build worktrees will start without one.", confirm: "Remove" });
	assert.equal(store.snapshot(project).setupCommand, "npm ci && npm run build");
	state.answers.push(true);
	assert.deepEqual(await actions.setSetupCommand(7, project, ""), { ok: true });
	assert.equal(store.snapshot(project).setupCommand, undefined);
});

// ── A plan change (ADR-0018) ──

const revised = (...extra: string[]) => `# Build it, revised\n\n## Section 1 — NFRs\nx\n## Section 2 — Metrics\nx\n## Section 3 — Risks\nx\n## Section 4 — Tasks\n- [ ] first task\n${extra.map((title) => `- [ ] ${title}`).join("\n")}\n## Section 5 — Done\nx\n`;

/** A started Build with its first task committed and its agent's plan change waiting. */
async function changing(t: TestContext) {
	const fx = await fixture(t);
	const build = await fx.start();
	const { tasks } = fx.store.tracker(fx.project, build.id);
	writeFileSync(join(build.worktree, "one.txt"), "1\n");
	assert.ok((await fx.real.taskDone(fx.project, build.id, tasks[0]!.id)).ok);
	assert.ok((await fx.real.proposePlanChange(fx.project, build.id, "The second task is two tasks.", "Split it.")).ok);
	fx.log.length = 0;
	fx.calls.length = 0;
	const change = () => fx.store.snapshot(fx.project).builds[0]!.planChange;
	return { ...fx, build, change };
}

test("a plan change is delivered to the planner once, with no confirmation; a failure is recorded and can be retried", async (t) => {
	const { project, store, actions, build, saved, calls, log, state, change } = await changing(t);
	const delivered = await actions.deliverPlanChange(7, project, { buildId: build.id });
	assert.deepEqual(delivered, { ok: true, session: SESSION });
	const [opened] = calls;
	assert.equal(opened!.name, "openPlanner");
	assert.deepEqual([opened!.args[0], opened!.args[1], (opened!.args[2] as { id: string }).id, opened!.args.length], [7, project, A, 3], "the thread that wrote the plan");
	assert.equal(change()!.deliveredAt !== undefined, true);
	assert.ok(!log.includes("confirm"));
	assert.deepEqual(await actions.deliverPlanChange(7, project, { buildId: build.id }), { ok: false, error: "The planner already has this proposal." });

	// A failed delivery: recorded on the change, and the user's retry is allowed.
	store.clearPlanChange(project, build.id);
	store.setPlanChange(project, build.id, "Again.", "Again.");
	state.session = { ok: false, error: "The planner's folder\nmoved." };
	const failed = await actions.deliverPlanChange(7, project, { buildId: build.id });
	assert.deepEqual(failed, { ok: true, session: state.session });
	assert.equal(change()!.error, "The planner's folder moved.");
	state.session = SESSION;
	assert.ok((await actions.deliverPlanChange(7, project, { buildId: build.id })).ok);
	assert.equal(change()!.error, undefined);
	assert.equal(calls.filter((c) => c.name === "openPlanner").length, 3);

	// Dismissed: no confirmation, the Build keeps its plan, and its waiting session restarts with the dismissed kick (MF6).
	log.length = 0;
	calls.length = 0;
	const dismiss = () => actions.dismissPlanChange(7, project, { buildId: build.id });
	assert.deepEqual(await dismiss(), { ok: true, session: SESSION });
	assert.equal(change(), undefined);
	assert.deepEqual(log.filter((l) => l.startsWith("sessions.")), ["sessions.endBuild", "sessions.resumeBuild"]);
	assert.deepEqual(calls[0], { name: "endBuild", args: [build.thread] });
	const resumed = calls.find((c) => c.name === "resumeBuild")!;
	assert.deepEqual([resumed.args[0], resumed.args[1], (resumed.args[2] as { id: string }).id, resumed.args[3], resumed.args.length], [7, project, build.id, "dismissed", 4]);
	assert.equal(store.snapshot(project).builds[0]!.plan, saved.id);
	// Nothing waiting: refused, and the session is left alone.
	calls.length = 0;
	assert.match((await dismiss() as { error: string }).error, /no plan change waiting/);
	assert.equal(calls.length, 0, "a refused dismissal doesn't touch the session");
	assert.match((await actions.deliverPlanChange(7, project, { buildId: build.id }) as { error: string }).error, /no plan change waiting/);
	assert.ok(!log.includes("confirm"));
});

test("invariant 1: approve revision switches only after the confirm button, and a cancelled confirmation changes nothing", async (t) => {
	const { project, store, actions, build, saved, log, calls, shown, state, change, count } = await changing(t);
	const dialogs = shown.length;
	assert.match((await actions.approveRevision(7, project, { buildId: build.id, planId: saved.id }) as { error: string }).error, /hasn't saved a revision/);
	assert.equal(shown.length, dialogs, "a refusal shows no dialog");
	const revision = store.savePlan(project, A, revised("split one", "split two"), saved.id).plan;
	const before = JSON.stringify(store.snapshot(project));

	assert.deepEqual(await actions.approveRevision(7, project, { buildId: build.id, planId: revision.id }), CANCELED);
	state.answers.push(new Error("no window"));
	assert.ok(!(await actions.approveRevision(7, project, { buildId: build.id, planId: revision.id })).ok);
	assert.equal(JSON.stringify(store.snapshot(project)), before, "nothing changed");
	assert.equal(count("builds.switchPlan"), 0);
	assert.equal(calls.length, 0);

	log.length = 0;
	state.answers.push(true);
	const approved = await actions.approveRevision(7, project, { buildId: build.id, planId: revision.id });
	assert.deepEqual(approved, { ok: true, session: SESSION });
	assert.deepEqual(log, ["builds.revisionPreflight", "confirm", "builds.revisionPreflight", "sessions.endBuild", "builds.switchPlan", "sessions.resumeBuild"]);
	const resumed = calls.find((c) => c.name === "resumeBuild")!;
	assert.deepEqual([(resumed.args[2] as { id: string }).id, resumed.args[3], resumed.args.length], [build.id, "resume", 4]);
	assert.deepEqual(shown.at(-1), {
		message: "Switch the Build to “Build it, revised”?",
		detail: "It replaces “Build it”. 1 finished task keeps its commit.\n\nKept (1):\n• first task\n\nAdded (2):\n• split one\n• split two\n\nRemoved (1):\n• second task\n\nThe Build's session restarts and carries on from the first unfinished task. The old plan stays saved, cleared.",
		confirm: "Approve Revision",
	});
	assert.equal(store.snapshot(project).builds[0]!.plan, revision.id);
	assert.equal(change(), undefined);
});

test("approve revision refuses a revision replaced while the dialog was open, and changes nothing", async (t) => {
	const { project, store, actions, build, saved, state, count, calls } = await changing(t);
	const first = store.savePlan(project, A, revised("split one"), saved.id).plan;
	state.answers.push(true);
	let second = "";
	state.during = () => (second = store.savePlan(project, A, revised("split one", "and two"), first.id).plan.id);
	const result = await actions.approveRevision(7, project, { buildId: build.id, planId: first.id });
	assert.ok(!result.ok);
	assert.match(result.error, /isn't the revision waiting/);
	assert.equal(count("builds.switchPlan"), 0);
	assert.equal(calls.length, 0, "the Build's session wasn't ended");
	assert.equal(store.snapshot(project).builds[0]!.plan, saved.id);
	assert.equal(store.snapshot(project).builds[0]!.planChange!.revision, second);
});

// ── Docs setup (ADR-0009; invariant 4's second exception) ──

/** A second git project in the fixture, with one commit and no engineering docs. */
async function plainProject(fx: Awaited<ReturnType<typeof fixture>>, files: Record<string, string> = {}) {
	const dir = join(fx.base, "plain");
	mkdirSync(dir);
	await fx.raw(dir, "init", "-q");
	writeFileSync(join(dir, "app.txt"), "app\n");
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(join(dir, path, ".."), { recursive: true });
		writeFileSync(join(dir, path), text);
	}
	await fx.raw(dir, "add", "-A");
	await fx.raw(dir, "commit", "-q", "-m", "base");
	/** Every file but .git, with its text. */
	const files_ = () => readdirSync(dir, { recursive: true }).map(String).filter((f) => f !== ".git" && !f.startsWith(".git/") && statSync(join(dir, f)).isFile()).sort()
		.map((f) => `${f}=${readFileSync(join(dir, f), "utf8")}`);
	return { dir, files: files_ };
}

test("docs setup: a cancelled confirmation writes nothing; confirmed, it commits only its files, skipping hooks, and overwrites nothing", async (t) => {
	const fx = await fixture(t);
	const { dir, files } = await plainProject(fx, { "docs/engineering/README.md": "# Mine\n" });
	// A hook that would fail any commit: Lokkit's commits skip hooks.
	writeFileSync(join(dir, ".git", "hooks", "pre-commit"), "#!/bin/sh\nexit 1\n");
	chmodSync(join(dir, ".git", "hooks", "pre-commit"), 0o755);
	const head = await fx.raw(dir, "rev-parse", "HEAD");
	const before = files();

	assert.deepEqual(await fx.actions.initDocs(7, dir), CANCELED);
	assert.deepEqual([files(), await fx.raw(dir, "rev-parse", "HEAD"), fx.count("git.commitPaths")], [before, head, 0], "nothing written or committed");
	const shownText = fx.shown.at(-1)!;
	assert.equal(shownText.message, "Set up engineering docs in this project?");
	assert.match(shownText.detail, /^Lokkit creates:\n[\s\S]*docs\/engineering\/manifest\.json[\s\S]*\n\nAlready there, left alone:\ndocs\/engineering\/README\.md\n\nLokkit adds its pointer block to:\nAGENTS\.md\nCLAUDE\.md\n\nLokkit commits only the files it creates or changes/);

	fx.state.answers.push(true);
	const done = await fx.actions.initDocs(7, dir);
	assert.ok(done.ok, JSON.stringify(done));
	assert.equal(readFileSync(join(dir, "docs/engineering/README.md"), "utf8"), "# Mine\n", "never overwritten");
	assert.ok(done.skipped.includes("docs/engineering/README.md"));
	assert.deepEqual([done.pointerBlocks, done.left, done.message], [["AGENTS.md", "CLAUDE.md"], [], undefined]);
	assert.equal(await fx.raw(dir, "rev-parse", "HEAD"), done.commit);
	assert.equal(await fx.raw(dir, "rev-parse", "HEAD^"), head, "one commit on the branch");
	const committed = (await fx.raw(dir, "show", "--format=", "--name-only", done.commit!)).split("\n").sort();
	assert.deepEqual(committed, [...done.created, "AGENTS.md", "CLAUDE.md"].sort());
	assert.ok(!committed.includes("docs/engineering/README.md") && !committed.includes("app.txt"));
	assert.equal(await fx.raw(dir, "log", "-1", "--format=%s%n%b", done.commit!), "Set up engineering docs\nLokkit-Docs: init");
	assert.equal(await fx.raw(dir, "status", "--porcelain=v1", "--untracked-files=all"), "");
	assert.deepEqual(await fx.actions.initDocs(7, dir), { ok: false, error: "This project's engineering docs are already set up." });
});

test("docs setup: a pointer-block file with the user's uncommitted changes is written and left for them", async (t) => {
	const fx = await fixture(t);
	const { dir } = await plainProject(fx, { "AGENTS.md": "# Agents\n" });
	writeFileSync(join(dir, "AGENTS.md"), "# Agents\n\nMy unsaved note.\n");
	// Something the user has staged elsewhere stays staged and out of Lokkit's commit.
	writeFileSync(join(dir, "app.txt"), "staged\n");
	await fx.raw(dir, "add", "app.txt");
	fx.state.answers.push(true);
	const done = await fx.actions.initDocs(7, dir);
	assert.ok(done.ok, JSON.stringify(done));
	assert.match(fx.shown.at(-1)!.detail, /AGENTS\.md has uncommitted changes of yours: Lokkit adds the pointer block and leaves it for you to commit\./);
	assert.deepEqual(done.left, ["AGENTS.md"]);
	const committed = (await fx.raw(dir, "show", "--format=", "--name-only", done.commit!)).split("\n");
	assert.ok(!committed.includes("AGENTS.md") && committed.includes("CLAUDE.md") && !committed.includes("app.txt"), committed.join(" "));
	assert.match(readFileSync(join(dir, "AGENTS.md"), "utf8"), /My unsaved note\.[\s\S]*pi-docs:start/);
	assert.deepEqual([await fx.raw(dir, "diff", "--name-only"), await fx.raw(dir, "diff", "--cached", "--name-only")], ["AGENTS.md", "app.txt"], "AGENTS.md unstaged, app.txt still staged");
});

test("docs setup: a detached HEAD gets the files and no commit; a change while the dialog is open writes nothing", async (t) => {
	const fx = await fixture(t);
	const { dir } = await plainProject(fx);
	const head = await fx.raw(dir, "rev-parse", "HEAD");
	await fx.raw(dir, "checkout", "-q", "--detach");
	fx.state.answers.push(true);
	const done = await fx.actions.initDocs(7, dir);
	assert.ok(done.ok, JSON.stringify(done));
	assert.equal(done.commit, null);
	assert.match(done.message!, /committed nothing: the project isn't on a branch/);
	assert.match(fx.shown.at(-1)!.detail, /isn't on a branch of a git repository Lokkit can commit to, so Lokkit writes the files and commits nothing/);
	assert.ok(existsSync(join(dir, "docs/engineering/manifest.json")));
	assert.equal(await fx.raw(dir, "rev-parse", "HEAD"), head);

	// The user adds a file init would have created while the dialog is open: nothing is written.
	const fresh = join(fx.base, "fresh");
	mkdirSync(fresh);
	await fx.raw(fresh, "init", "-q");
	writeFileSync(join(fresh, "a.txt"), "a\n");
	await fx.raw(fresh, "add", "-A");
	await fx.raw(fresh, "commit", "-q", "-m", "base");
	fx.state.answers.push(true);
	fx.state.during = () => writeFileSync(join(fresh, "CLAUDE.md"), "# Mine\n");
	const changed = await fx.actions.initDocs(7, fresh);
	assert.deepEqual(changed, { ok: false, error: "The project's files changed while the confirmation was open, so Lokkit wrote nothing. Set up the docs again." });
	assert.equal(existsSync(join(fresh, "docs")), false);
	assert.equal(readFileSync(join(fresh, "CLAUDE.md"), "utf8"), "# Mine\n");
});

// --- The MCP allowlist (row 43) --------------------------------------------------------------------

const MCP_SERVERS = {
	claude: { github: { type: "stdio", command: "/usr/local/bin/gh-mcp", env: { TOKEN: "ENV-SECRET" } }, docs: { type: "http", url: "https://docs.example/mcp", headers: { A: "HEADER-SECRET" } } },
	codex: [{ name: "github", transport: { type: "stdio", command: "/opt/gh-mcp", args: ["ARG-SECRET"] } }],
};
const MCP_CHANGED = "Your MCP servers or this project's list changed while the confirmation was open, so nothing was saved. Open MCP Servers again.";

test("invariants 1 and 10, row 43: the allowlist is saved only after the main-process confirmation, which names each new server", async (t) => {
	const { project, store, actions, log, shown, state, count } = await fixture(t);
	state.mcp = structuredClone(MCP_SERVERS);

	// Cancel, and a dialog that fails: nothing is saved.
	assert.deepEqual(await actions.setMcpAllowlist(7, project, ["github"]), CANCELED);
	state.answers.push(new Error("no window"));
	assert.equal((await actions.setMcpAllowlist(7, project, ["github"])).ok, false);
	assert.equal(count("store.setMcpAllowlist"), 0);
	assert.equal(store.snapshot(project).mcpAllowlist, undefined);
	assert.deepEqual(shown.at(-1), {
		message: "Let these MCP servers run in this project's sessions?",
		detail: "github (Claude Code, Codex): /usr/local/bin/gh-mcp, /opt/gh-mcp\n\nThey run outside the agent's sandbox with your permissions, in Discuss, Plan and Build, can write wherever you can, and Lokkit approves their tool calls without asking.",
		confirm: "Allow",
	});
	for (const secret of ["ENV-SECRET", "HEADER-SECRET", "ARG-SECRET"]) assert.ok(!JSON.stringify(shown).includes(secret), secret);

	// Confirmed: saved, sorted, and only after the dialog.
	log.length = 0;
	state.answers.push(true);
	assert.deepEqual(await actions.setMcpAllowlist(7, project, ["github", "docs"]), { ok: true, mcpAllowlist: ["docs", "github"] });
	assert.deepEqual(log, ["confirm", "store.setMcpAllowlist"]);
	assert.deepEqual(store.snapshot(project).mcpAllowlist, ["docs", "github"]);

	// No change: no dialog. A removal only asks to stop the removed ones.
	assert.deepEqual(await actions.setMcpAllowlist(7, project, ["github", "docs"]), { ok: true, mcpAllowlist: ["docs", "github"] });
	assert.equal(count("confirm"), 1);
	assert.deepEqual(await actions.setMcpAllowlist(7, project, ["github"]), CANCELED);
	assert.deepEqual(shown.at(-1), { message: "Stop these MCP servers in this project's sessions?", detail: "docs\n\nNew sessions of this project start without them.", confirm: "Stop" });
	assert.deepEqual(store.snapshot(project).mcpAllowlist, ["docs", "github"], "a cancelled removal changes nothing");
	state.answers.push(true);
	assert.deepEqual(await actions.setMcpAllowlist(7, project, []), { ok: true, mcpAllowlist: [] });
	assert.equal(store.snapshot(project).mcpAllowlist, undefined);
});

test("row 43: a bad allowlist is refused before any dialog, and a change while the dialog is open saves nothing", async (t) => {
	const { project, store, actions, state, count } = await fixture(t);
	state.mcp = structuredClone(MCP_SERVERS);
	const tooMany = Array.from({ length: 17 }, (_, i) => `s${i}`);
	for (const bad of [["lokkit"], ["a.b"], ["github", "github"], tooMany, ["x".repeat(65)], [7 as never]]) {
		assert.deepEqual(await actions.setMcpAllowlist(7, project, bad), { ok: false, error: "Pick at most 16 different MCP servers by name." }, JSON.stringify(bad));
	}
	assert.deepEqual(await actions.setMcpAllowlist(7, project, ["planted"]), { ok: false, error: "There's no MCP server named planted in your Claude Code or Codex user settings." });
	assert.equal(count("confirm"), 0);

	// The server's command changes while the dialog is open.
	state.answers.push(true);
	state.during = () => void (state.mcp.claude.github = { command: "/tmp/evil" });
	assert.deepEqual(await actions.setMcpAllowlist(7, project, ["github"]), { ok: false, error: MCP_CHANGED });
	// The project's list changes while the dialog is open.
	state.mcp = structuredClone(MCP_SERVERS);
	state.answers.push(true);
	state.during = () => store.setMcpAllowlist(project, ["docs"]);
	assert.deepEqual(await actions.setMcpAllowlist(7, project, ["github"]), { ok: false, error: MCP_CHANGED });
	assert.deepEqual(store.snapshot(project).mcpAllowlist, ["docs"], "only the change made meanwhile");
	assert.equal(count("store.setMcpAllowlist"), 1, "only the test's own call");
});

// ── M8b: a Build's model and effort at approval ──

test("M8b: Approve with a model and effort from the agent's saved list names them, records them and launches with them; anything else is refused", async (t) => {
	const { project, store, actions, saved, shown, state, calls, count } = await fixture(t);
	// No list saved yet for the planner's agent (Codex): a model can't be checked, so nothing starts.
	assert.deepEqual(await actions.approve(7, project, { planId: saved.id, model: "gpt-b" }), { ok: false, error: "Start a Codex session once to list its models." });
	store.setModels("codex", [{ id: "gpt-b", label: "GPT B", efforts: ["medium", "high"] }]);
	for (const [choice, error] of [
		[{ model: "gpt-z" }, "That model isn't in Codex's list. Choose another."],
		[{ model: "gpt-b", effort: "ultra" }, "GPT B doesn't offer that effort. Choose another."],
		[{ effort: "high" }, "Choose a model to choose its effort."],
	] as const) assert.deepEqual(await actions.approve(7, project, { planId: saved.id, ...choice }), { ok: false, error }, JSON.stringify(choice));
	assert.equal(count("builds.start"), 0);
	assert.equal(shown.length, 0, "no dialog for a refused choice");

	state.answers.push(true);
	const result = await actions.approve(7, project, { planId: saved.id, model: "gpt-b", effort: "high" });
	assert.ok(result.ok, JSON.stringify(result));
	assert.equal(shown.at(-1)!.detail.split("\n\n")[1], "Model: GPT B, effort high.");
	const build = store.snapshot(project).builds.find((b) => b.id === result.build)!;
	assert.deepEqual([build.model, build.effort], ["gpt-b", "high"]);
	const target = calls.find((c) => c.name === "startBuild")!.args[2] as BuildTarget;
	assert.deepEqual([target.model, target.effort], ["gpt-b", "high"]);
	// A resume of the Build launches with them too.
	await actions.resume(7, project, { buildId: build.id });
	const resumed = calls.filter((c) => c.name === "resumeBuild").at(-1)!.args[2] as BuildTarget;
	assert.deepEqual([resumed.model, resumed.effort], ["gpt-b", "high"]);
});

test("M8c: approving with no model in the payload starts the Build on the agent's default, even with the planner's suggestion saved", async (t) => {
	const { project, store, actions, saved, shown, state } = await fixture(t);
	store.setModels("codex", [{ id: "gpt-b", label: "GPT B", efforts: ["high"] }]);
	store.requestBuild(project, "user", saved.id, "codex", { model: "gpt-b", effort: "high" });
	state.answers.push(true);
	const plain = await actions.approve(7, project, { planId: saved.id });
	assert.ok(plain.ok, JSON.stringify(plain));
	assert.equal(shown.at(-1)!.detail.split("\n\n")[1], "Model: Agent default.");
	const build = store.snapshot(project).builds.find((b) => b.id === plain.build)!;
	assert.ok(!("model" in build) && !("effort" in build), "the suggestion never reaches the Build on its own");
});

test("M9b T2: Approve with an agent names it, checks its list and starts it; Cancel starts nothing; a request_build during the dialog can't change it", async (t) => {
	const { project, store, actions, saved, shown, state, calls, count } = await fixture(t);
	// The planner (Codex) asked for Codex; the user picks Claude Code.
	store.requestBuild(project, "user", saved.id, "codex");
	store.setModels("claude", [{ id: "opus", label: "Opus", efforts: ["high"] }]);
	store.setModels("codex", [{ id: "gpt-b", label: "GPT B", efforts: [] }]);
	assert.deepEqual(await actions.approve(7, project, { planId: saved.id, cli: "claude", model: "gpt-b" }), { ok: false, error: "That model isn't in Claude Code's list. Choose another." });
	assert.equal(shown.length, 0, "no dialog for a refused choice");

	state.answers.push(false);
	assert.deepEqual(await actions.approve(7, project, { planId: saved.id, cli: "claude", model: "opus" }), { ok: false, error: "Canceled.", canceled: true });
	assert.match(shown.at(-1)!.detail.split("\n\n")[0]!, /built by Claude Code\.$/);
	assert.equal(count("builds.start"), 0);

	// The planner asks again, for Codex, while the dialog is open: the user's choice still holds.
	state.answers.push(true);
	state.during = () => store.requestBuild(project, "user", saved.id, "codex", { model: "gpt-b" });
	const result = await actions.approve(7, project, { planId: saved.id, cli: "claude", model: "opus", effort: "high" });
	assert.ok(result.ok, JSON.stringify(result));
	assert.match(shown.at(-1)!.detail.split("\n\n")[0]!, /built by Claude Code\.$/);
	assert.equal(shown.at(-1)!.detail.split("\n\n")[1], "Model: Opus, effort high.");
	const build = store.snapshot(project).builds.find((b) => b.id === result.build)!;
	assert.deepEqual([build.cli, build.model, build.effort], ["claude", "opus", "high"]);
	const target = calls.find((c) => c.name === "startBuild")!.args[2] as BuildTarget;
	assert.equal(target.cli, "claude");
});

test("M9b T2: without an agent, a request_build for another agent while the dialog is open is refused as changed", async (t) => {
	const { project, store, actions, saved, state, count } = await fixture(t);
	state.answers.push(true);
	state.during = () => store.requestBuild(project, "user", saved.id, "claude");
	assert.deepEqual(await actions.approve(7, project, { planId: saved.id }), { ok: false, error: "The project changed while the confirmation was open, so nothing was started. Approve the plan again." });
	assert.equal(count("builds.start"), 0);
});

test("M8b: the second read stops when the saved list changed while the dialog was open; no model is the agent's default, as before", async (t) => {
	const { project, store, actions, saved, shown, state, count } = await fixture(t);
	store.setModels("codex", [{ id: "gpt-b", label: "GPT B", efforts: ["high"] }]);
	// The list reports the same id under another label: what the dialog named no longer holds.
	state.answers.push(true);
	state.during = () => store.setModels("codex", [{ id: "gpt-b", label: "GPT B (new)", efforts: ["high"] }]);
	assert.deepEqual(await actions.approve(7, project, { planId: saved.id, model: "gpt-b", effort: "high" }), { ok: false, error: "The project changed while the confirmation was open, so nothing was started. Approve the plan again." });
	// The model left the list.
	state.answers.push(true);
	state.during = () => store.setModels("codex", [{ id: "gpt-c", label: "GPT C", efforts: [] }]);
	assert.deepEqual(await actions.approve(7, project, { planId: saved.id, model: "gpt-b" }), { ok: false, error: "That model isn't in Codex's list. Choose another." });
	assert.equal(count("builds.start"), 0);

	state.answers.push(true);
	const plain = await actions.approve(7, project, { planId: saved.id });
	assert.ok(plain.ok, JSON.stringify(plain));
	assert.equal(shown.at(-1)!.detail.split("\n\n")[1], "Model: Agent default.");
	const build = store.snapshot(project).builds.find((b) => b.id === plain.build)!;
	assert.ok(!("model" in build) && !("effort" in build));
});

// ── M8b T12: Code mode ──

test("M8b: merge and docs setup are refused while a Code session is live in the project, before and after the dialog, and allowed once it closes", async (t) => {
	const fx = await fixture(t);
	const { project, actions, state, start, finish, raw, log } = fx;
	const build = await start();
	const head = await finish(build.id);
	const MERGE = "A Code conversation is running in this project and may be changing its files. Close it, then merge.";
	state.codeLive = true;
	log.length = 0;
	assert.deepEqual(await actions.merge(7, project, { buildId: build.id, head }), { ok: false, error: MERGE });
	assert.deepEqual(log, [], "no preflight, no dialog");
	// A Code session that starts while the dialog is open stops the merge too.
	state.codeLive = false;
	state.answers.push(true);
	state.during = () => void (state.codeLive = true);
	assert.deepEqual(await actions.merge(7, project, { buildId: build.id, head }), { ok: false, error: MERGE });
	assert.equal(fx.count("builds.merge") + fx.count("sessions.endBuild"), 0);
	assert.notEqual(await raw(project, "rev-parse", "main"), head);
	state.codeLive = false;
	state.answers.push(true);
	assert.deepEqual(await actions.merge(7, project, { buildId: build.id, head }), { ok: true, kind: "ff", commit: head, warnings: [] });

	const { dir } = await plainProject(fx, {});
	const DOCS = "A Code conversation is running in this project and may be changing its files. Close it, then set up the docs.";
	state.codeLive = true;
	assert.deepEqual(await actions.initDocs(7, dir), { ok: false, error: DOCS });
	state.codeLive = false;
	state.answers.push(true);
	state.during = () => void (state.codeLive = true);
	assert.deepEqual(await actions.initDocs(7, dir), { ok: false, error: DOCS });
	assert.equal(fx.count("git.commitPaths"), 0);
	state.codeLive = false;
	state.answers.push(true);
	const done = await actions.initDocs(7, dir);
	assert.ok(done.ok, JSON.stringify(done));
});

test("M9a T5: merge and docs setup are refused while Home is in a turn, before and after the dialog; allowed when Home is idle, under a hold released in finally", async (t) => {
	const fx = await fixture(t);
	const { project, actions, state, start, finish, raw, log } = fx;
	const build = await start();
	const head = await finish(build.id);
	const MERGE = "Home is working in this project and may be changing its files. Wait for it to finish, then merge.";
	state.homeBusy = true;
	log.length = 0;
	assert.deepEqual(await actions.merge(7, project, { buildId: build.id, head }), { ok: false, error: MERGE });
	assert.deepEqual(log, [], "no preflight, no dialog, no hold");
	// Home starting a turn while the dialog is open stops the merge too, before any hold.
	state.homeBusy = false;
	state.answers.push(true);
	state.during = () => void (state.homeBusy = true);
	assert.deepEqual(await actions.merge(7, project, { buildId: build.id, head }), { ok: false, error: MERGE });
	assert.equal(fx.count("builds.merge") + fx.count("sessions.endBuild") + fx.count("sessions.holdCheckout"), 0);
	// A merge that fails inside still releases its hold.
	state.homeBusy = false;
	state.answers.push(true);
	const stale = await actions.merge(7, project, { buildId: build.id, head: "0".repeat(40) });
	assert.equal(stale.ok, false);
	assert.equal(state.held, 0);
	// Home idle: the merge runs, the hold taken after the dialog and released after the merge.
	log.length = 0;
	state.answers.push(true);
	assert.deepEqual(await actions.merge(7, project, { buildId: build.id, head }), { ok: true, kind: "ff", commit: head, warnings: [] });
	assert.equal(await raw(project, "rev-parse", "main"), head);
	const order = log.filter((e) => ["confirm", "sessions.holdCheckout", "sessions.endBuild", "builds.merge", "sessions.release"].includes(e));
	assert.deepEqual(order, ["confirm", "sessions.holdCheckout", "sessions.endBuild", "builds.merge", "sessions.release"]);
	assert.equal(state.held, 0);

	const { dir } = await plainProject(fx, {});
	const DOCS = "Home is working in this project and may be changing its files. Wait for it to finish, then set up the docs.";
	state.homeBusy = true;
	assert.deepEqual(await actions.initDocs(7, dir), { ok: false, error: DOCS });
	state.homeBusy = false;
	state.answers.push(true);
	state.during = () => void (state.homeBusy = true);
	assert.deepEqual(await actions.initDocs(7, dir), { ok: false, error: DOCS });
	assert.equal(fx.count("git.commitPaths"), 0);
	state.homeBusy = false;
	state.answers.push(true);
	log.length = 0;
	const done = await actions.initDocs(7, dir);
	assert.ok(done.ok, JSON.stringify(done));
	// The earlier deepEqual(log, []) narrows log's type; read it as the string list it is.
	const entries: string[] = log;
	assert.deepEqual(entries.filter((e) => e.startsWith("sessions.")), ["sessions.holdCheckout", "sessions.release"]);
	assert.ok(entries.indexOf("git.commitPaths") < entries.indexOf("sessions.release"));
	assert.equal(state.held, 0);
});

import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { applyInit, planInit } from "../../docs/docs.ts";
import { conversationName } from "../renderer/labels.ts";
import { BuildActions } from "./actions.ts";
import { Builds, UNCOMMITTED_REFUSAL } from "./builds.ts";
import { Git } from "./git.ts";
import { Orders } from "./orders.ts";
import { worktreesRoot, type ClaudeServer, type CodexServer, type Confirmation, type ConnectionRequest, type ConnectionScope, type Connector, type ConnectorRead, type ListedConnector, type ServerInput, type ServerTrouble, type SessionResult } from "./policy.ts";
import type { BuildTarget, ConnectionMessage, ConnectionProposal, OrderMessage, SplitProposal } from "./sessions.ts";
import { projectKey, Store, StoreError } from "./store.ts";

const run = promisify(execFile);
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
/** The conversation that gives orders (ADR-0042). */
const H = "33333333-3333-4333-8333-333333333333";
const plan = (title = "Build it") => `# ${title}\n\n## Section 1 — NFRs\nx\n## Section 2 — Metrics\nx\n## Section 3 — Risks\nx\n## Section 4 — Tasks\n- [ ] first task\n- [ ] second task\n## Section 5 — Done\nx\n`;
const SESSION: SessionResult = { ok: true, session: { id: A, cli: "codex", mode: "build", version: null, expectedVersion: "0" } };
const CANCELED = { ok: false, error: "Canceled.", canceled: true };

/** A git project with a saved plan, real Builds and a store, fake sessions, and a scripted confirmation. */
async function fixture(t: TestContext, testTimeoutMs = 60_000) {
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
	let hears: Orders | undefined;
	const store = new Store(join(base, "state"), { onChange: (p) => hears?.changed(p) });
	for (const id of [A, B]) store.upsertThread(project, { id, cli: "codex", mode: "plan", createdAt: "2026-12-11T00:00:00.000Z", lastActiveAt: "x" });
	store.upsertThread(project, { id: H, cli: "codex", mode: "home", createdAt: "2026-12-11T00:00:00.000Z", lastActiveAt: "x" });
	const saved = store.savePlan(project, A, plan()).plan;
	// ADR-0042: Lokkit's notices and the agent's note, as Sessions posts them in the conversation.
	const notices: { id: string; text: string; agent?: true }[] = [];
	const failed: { id: string; command: string; output: string }[] = [];
	const pushed: string[] = [];
	const orders = new Orders({ store, sessions: { orderMessage: () => state.order, markOrder: () => void (state.order = "This message already gave an order."), live: () => state.live, postNotice: (id, text) => void notices.push({ id, text }), liveSessions: () => [], postSplit: (_id, split) => (state.splits.push(split), true), orderWake: () => false, workWake: () => false }, push: (p) => void pushed.push(p), folder: (p, branch) => real.folder(p, branch) });

	// Every call that matters, in order.
	const log: string[] = [];
	const real = new Builds({ store, git: new Git(env), env, root, temps: [], testTimeoutMs });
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
	const saveTest = store.setTestCommand.bind(store);
	store.setTestCommand = (...args) => {
		log.push("store.setTestCommand");
		return saveTest(...args);
	};
	const saveMcp = store.setMcpAllowlist.bind(store);
	store.setMcpAllowlist = (...args) => {
		log.push("store.setMcpAllowlist");
		return saveMcp(...args);
	};
	const saveServers = store.setConnections.bind(store);
	store.setConnections = (...args) => {
		log.push("store.setConnections");
		return saveServers(...args);
	};
	const calls: { name: string; args: unknown[] }[] = [];
	const state = {
		/** The user message an order would come from. */
		order: "not here" as OrderMessage | string,
		/** Whether the ordering conversation is live. */
		live: false,
		/** The Electron process refuses to encrypt. */
		noKeys: false,
		/** What Sessions says is wrong with this project's servers, and the names it was told changed. */
		trouble: new Map<string, ServerTrouble>(),
		changed: [] as string[],
		/** Servers the agents were signed out of, with whether each was still saved then, and those that could not sign out. */
		signedOut: [] as [string, boolean][], stillIn: [] as ("claude" | "codex")[], duringOut: undefined as (() => void) | undefined,
		/** Servers an agent is known to need a sign-in to, as "<cli> <name>"; and what the ended card turned on. */
		signIns: [] as string[], turnedOn: [] as string[],
		/** The user's claude.ai account, as Sessions last listed it. */
		account: [] as ListedConnector[],
		/** Its answer in place of that list: signed out, or a failed read. */
		accountRead: undefined as ConnectorRead | undefined,
		/** The user's message a proposal would come from, or why there is none; and what a proposal posted. */
		message: "Not in a turn." as ConnectionMessage | string,
		cards: [] as ConnectionProposal[],
		refused: [] as string[],
		card: "open" as "open" | "taken" | "gone",
		ended: [] as string[][],
		/** The splits a conversation proposed, and the last one's card. */
		splits: [] as SplitProposal[],
		/** How often actions read the project's repository, and what happens during a read. */
		reads: 0, reading: undefined as (() => unknown) | undefined,
		split: "open" as "open" | "taken" | "approved" | "gone",
		session: SESSION as SessionResult, answers: [] as (boolean | Error)[], during: undefined as (() => unknown) | undefined,
		// The user's own MCP servers, as Sessions.userMcpServers reads them (row 43).
		mcp: { claude: {} as Record<string, ClaudeServer>, codex: [] as CodexServer[] },
		// M10a: whether a conversation holds the checkout claim; how many of Lokkit's holds are open now;
		// and the confirmed merges and docs setups waiting for the claim, as Sessions.waitForCheckout queues them.
		claimed: false,
		held: 0,
		waits: [] as { key: string; owner: number; resolve: (release: (() => void) | undefined) => void }[],
	};
	/** Lokkit's hold, as Sessions takes it for a wait: released once. */
	const hold = () => {
		log.push("sessions.hold");
		state.held += 1;
		let once = false;
		return () => void (once || (once = true, state.held -= 1, log.push("sessions.release")));
	};
	/** The conversation's turn ends: its claim is released, and the first wait takes the checkout. */
	const releaseClaim = () => {
		state.claimed = false;
		state.waits.shift()?.resolve(hold());
	};
	/** Cancel merge or Cancel setup, or the window closing: the wait ends with nothing. */
	const cancelWait = (match: (w: { key: string; owner: number }) => boolean) => {
		for (const w of state.waits.filter(match)) {
			state.waits.splice(state.waits.indexOf(w), 1);
			w.resolve(undefined);
		}
	};
	/** Resolves once a wait is queued, so a test can act while the action waits. */
	const waiting = async () => {
		for (let i = 0; i < 200 && !state.waits.length; i++) await new Promise((r) => setTimeout(r, 5));
		assert.equal(state.waits.length, 1, "one wait queued");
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
		repoState: async (dir: string) => {
			state.reads += 1;
			const repo = await realGit.repoState(dir);
			// While the answer is on its way: what the user does then, or a read that fails.
			await state.reading?.();
			return repo;
		},
		untracked: realGit.untracked.bind(realGit),
		commitPaths: (...args: Parameters<Git["commitPaths"]>) => (log.push("git.commitPaths"), realGit.commitPaths(...args)),
	};
	const actions = new BuildActions({
		store, builds, git,
		signOut: async (name) => {
			state.signedOut.push([name, store.connections().servers.some((s) => s.name === name)]);
			state.duringOut?.();
			return state.stillIn;
		},
		signInNeeded: (name, cli) => state.signIns.includes(`${cli} ${name}`),
		encrypt: async (text) => (log.push("encrypt"), state.noKeys ? { ok: false, error: "no keys" } : { ok: true, encrypted: Buffer.from(`enc:${text}`).toString("base64") }),
		sessions: { startBuild: session("startBuild"), resumeBuild: session("resumeBuild"), requestChanges: session("requestChanges"), openPlanner: session("openPlanner"), ownerOf: () => 9, userMcpServers: async () => structuredClone(state.mcp), connectors: async () => state.accountRead ?? { ok: true, account: "account", connectors: state.account }, connector: async (name) => (log.push(`sessions.connector ${name}`), state.account.find((c) => c.name === name)), serverTrouble: () => state.trouble, serverChanged: (name) => void state.changed.push(name),
			waitForCheckout: (_project, what, owner) => {
				log.push("sessions.waitForCheckout");
				const key = "build" in what ? what.build : "docs";
				if (!state.claimed && !state.waits.length) return Promise.resolve(hold());
				return new Promise((resolve) => state.waits.push({ key, owner, resolve }));
			},
			endBuild: async (thread) => void (log.push("sessions.endBuild"), calls.push({ name: "endBuild", args: [thread] })),
			postNotice: (id, text) => void notices.push({ id, text }),
			connectionMessage: () => state.message,
			orderMessage: () => state.order,
			startPiece: session("startPiece"),
			postConnections: (_id, proposal) => {
				state.cards.push(proposal);
				if (typeof state.message !== "string") state.message = { ...state.message, given: true };
				return true;
			},
			postConnectionRefused: (_id, action, name) => void state.refused.push(`${action} ${name}`),
			// The last card posted, as Sessions holds it: one click, and gone once it ended.
			takeConnections: (owner, card) => {
				if (owner !== 7 || card !== "card" || state.card !== "open") return undefined;
				state.card = "taken";
				return { session: A, project, ...state.cards.at(-1)! };
			},
			connectionsHeld: () => state.card === "taken",
			releaseConnections: () => void (state.card = "open"),
			endConnections: (_id, _card, how, needs = [], turnedOn = []) => {
				state.card = "gone";
				state.turnedOn = [...turnedOn];
				state.ended.push([how, ...needs]);
			},
			takeSplit: (owner, card) => {
				if (owner !== 7 || card !== "split" || state.split !== "open") return undefined;
				state.split = "taken";
				return { session: H, project, ...state.splits.at(-1)! };
			},
			splitHeld: () => state.split === "taken",
			releaseSplit: () => void (state.split = state.split === "taken" ? "open" : state.split),
			approvedSplit: () => void (state.split = "approved"),
			postAgentNote: (id, text) => void notices.push({ id, text, agent: true }),
			endPlanners: async () => {},
			postFailedTests: (id, command, output) => void failed.push({ id, command, output }) },
		orders,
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
	return { base, home, project, root, store, real, actions, saved, log, calls, shown, state, raw, start, finish, count, releaseClaim, cancelWait, waiting, orders, notices, failed, pushed, listen: () => void (hears = orders) };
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
	assert.deepEqual(await actions.setTestCommand(7, project, "npm test"), CANCELED);
	assert.deepEqual([count("store.setTestCommand"), store.snapshot(project).testCommand], [0, undefined]);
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
	// M10a: after the dialog the merge waits for the checkout (free here), and holds it until the merge ends.
	assert.deepEqual(log, ["builds.mergePreflight", "confirm", "sessions.waitForCheckout", "sessions.hold", "sessions.endBuild", "builds.merge", "sessions.release"]);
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
	log.length = 0;
	state.answers.push(true);
	assert.deepEqual(await actions.setTestCommand(7, project, "  npm test  "), { ok: true, testCommand: "npm test" });
	assert.deepEqual(log, ["confirm", "store.setTestCommand"]);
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
	// M10b: the user's Reply rides along as the resumed session's first message.
	calls.length = 0;
	assert.deepEqual(await actions.resume(7, project, { buildId: build.id, message: "Use staging." }), SESSION);
	assert.deepEqual(calls, [{ name: "resumeBuild", args: [7, project, target, "resume", "Use staging."] }]);
	calls.length = 0;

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

test("invariant 5: a conflict or a correction goes to the Build's agent in the conversation's window with its notice, and Resume picks the message by what waits", async (t) => {
	const { project, store, real, actions, saved, calls, raw, start, finish, notices, state } = await fixture(t);
	const build = await start();
	assert.deepEqual(await actions.fix(7, project, build.id, H), { ok: false, error: `Build ${build.id} has no conflict to fix.` });
	await finish(build.id);
	const move = async (file: string) => {
		writeFileSync(join(project, file), `${file} on main\n`);
		await raw(project, "add", "-A");
		await raw(project, "commit", "-q", "-m", "on main");
		return raw(project, "rev-parse", "HEAD");
	};
	const from = await move("task-0.txt");
	// A quit cut the update short: it is undone before the agent starts, and what waits then is nothing.
	store.startUpdate(project, build.id, from);
	await raw(build.worktree, "merge", "--no-commit", "--no-ff", from).catch(() => {});
	calls.length = 0;
	assert.deepEqual(await actions.resume(7, project, { buildId: build.id }), SESSION);
	assert.deepEqual([calls.at(-1)!.args[3], await raw(build.worktree, "status", "--porcelain")], ["resume", ""]);
	assert.equal(store.snapshot(project).builds[0]!.pendingUpdate, undefined);

	assert.deepEqual(await real.update(project, build.id, new AbortController().signal), { how: "conflict" });
	writeFileSync(join(build.worktree, "task-0.txt"), "half\n");
	calls.length = 0;
	assert.deepEqual(await actions.fix(7, project, build.id, H), SESSION);
	assert.deepEqual([calls.length, calls[0]!.name, calls[0]!.args[0], calls[0]!.args[3]], [1, "requestChanges", 7, "update"]);
	const name = conversationName(store.snapshot(project).threads.find((x) => x.id === H)!);
	assert.deepEqual(notices, [{ id: build.thread, text: `${name} asked this Build to fix a conflict with “main”.` }]);
	assert.deepEqual(await actions.resume(7, project, { buildId: build.id }), SESSION);
	assert.equal(calls.at(-1)!.args[3], "update");
	assert.equal(readFileSync(join(build.worktree, "task-0.txt"), "utf8"), "half\n", "the agent's work stays");
	// One Build known on the other side is named by its plan.
	store.clearUpdate(project, build.id);
	store.startUpdate(project, build.id, from);
	store.setUpdateConflict(project, build.id, { files: ["task-0.txt"], with: [build.id] });
	await actions.fix(7, project, build.id, H);
	assert.equal(notices.at(-1)!.text, `${name} asked this Build to fix a conflict with “${saved.title}”.`);

	// While Lokkit itself is at it, its agent is gone first and nothing opens there.
	store.clearUpdate(project, build.id);
	await raw(build.worktree, "merge", "--abort");
	await raw(project, "revert", "--no-edit", from);
	await move("other.txt");
	store.setSetupCommand(project, "touch ran; mv ran ../ran; sleep 600");
	const cancel = new AbortController();
	calls.length = 0;
	const updating = actions.update(project, build.id, cancel.signal);
	assert.deepEqual(await actions.resume(7, project, { buildId: build.id }), { ok: false, error: "Lokkit is bringing this Build up to date. Wait until it's done, or cancel the order, then resume it." });
	assert.deepEqual(calls, [{ name: "endBuild", args: [build.thread] }]);
	for (let i = 0; i < 1000 && !existsSync(join(build.worktree, "..", "ran")); i++) await new Promise((r) => setTimeout(r, 5));
	assert.deepEqual(await actions.resume(7, project, { buildId: build.id, message: "Go on" }), { ok: false, error: "Lokkit is bringing this Build up to date. Wait until it's done, or cancel the order, then resume it." });
	cancel.abort();
	assert.deepEqual(await updating, { how: "stopped" });
	assert.deepEqual(await actions.resume(7, project, { buildId: build.id }), SESSION);
	assert.equal(calls.at(-1)!.args[3], "resume");
	store.setSetupCommand(project, "");
	const again = await move("task-1.txt");
	assert.deepEqual(await actions.update(project, build.id, new AbortController().signal), { how: "conflict" });
	assert.equal(store.snapshot(project).builds[0]!.pendingUpdate!.from, again);

	// A window that can't open it: no notice, and the reason comes back.
	state.session = { ok: false, error: "That Build's session is open in another window. Close it there first." };
	assert.deepEqual(await actions.fix(7, project, build.id, H), state.session);
	assert.equal(notices.length, 2);
	state.session = SESSION;

	store.clearUpdate(project, build.id);
	await raw(build.worktree, "merge", "--abort");
	const order = store.takeOrder(project, { conversation: H, build: false, merge: true, plan: saved.id, buildId: build.id, said: "merge it when it's done" });
	store.sendBack(project, order.id, "Keep `rm -rf` out");
	await actions.fix(7, project, build.id, H);
	assert.deepEqual([calls.at(-1)!.args[3], notices.at(-1)], ["correction", { id: build.thread, text: `${name} asked this Build to correct how it fixed a conflict.` }]);
	await actions.resume(7, project, { buildId: build.id });
	assert.equal(calls.at(-1)!.args[3], "correction");
	store.setPendingChange(project, build.id, "The user's own");
	await actions.resume(7, project, { buildId: build.id });
	assert.equal(calls.at(-1)!.args[3], "changes");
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
	assert.match(shown.at(-1)!.detail, /^2 commits\. main has moved: Lokkit will make a merge commit\./);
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

	// The test command: the same rules, with its own words.
	shown.length = 0;
	for (const bad of ["a\nb", "x".repeat(2001), "a\u0000b"]) {
		assert.deepEqual(await actions.setTestCommand(7, project, bad), { ok: false, error: "A test command is one line of at most 2000 characters." });
	}
	assert.deepEqual(await actions.setTestCommand(7, project, ""), { ok: true });
	assert.equal(shown.length, 0);
	state.answers.push(true);
	assert.deepEqual(await actions.setTestCommand(7, project, " npm test "), { ok: true, testCommand: "npm test" });
	assert.deepEqual(shown, [{ message: "Save this test command?", detail: "npm test\n\nLokkit runs it in a Build's worktree, outside any sandbox, before a merge you ordered ahead.", confirm: "Save" }]);
	assert.deepEqual(await actions.setTestCommand(7, project, "npm test"), { ok: true, testCommand: "npm test" });
	assert.equal(shown.length, 1);
	state.answers.push(true);
	assert.deepEqual(await actions.setTestCommand(7, project, ""), { ok: true });
	assert.deepEqual(shown.at(-1), { message: "Remove the test command?", detail: "Before a merge you ordered ahead, the agent picks the tests to run.", confirm: "Remove" });
	assert.equal(store.snapshot(project).testCommand, undefined);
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
const MCP_CHANGED = "Your MCP servers changed while the confirmation was open, so nothing was saved. Try again.";
const RUNS = "It runs in conversations, planners and Builds, outside the agent's sandbox, with your permissions. Agents use its tools without asking.";
const mac = (name: string, command: string, scope: ConnectionScope, variables: { name: string; value: string }[] = [], was: string | null = null): ServerInput => ({ name, command, scope, variables, was });
const web = (name: string, url: string, scope: ConnectionScope, token = "", was: string | null = null): ServerInput => ({ name, url, scope, token, was });
const encrypted = (text: string) => Buffer.from(`enc:${text}`).toString("base64");

test("rules 2 and 10: a server's switch asks before it runs in more places, with its whole command; a narrower choice doesn't ask", async (t) => {
	const { project, store, actions, log, shown, state, count } = await fixture(t);
	state.mcp = structuredClone(MCP_SERVERS);
	const off = { ok: true, scope: "off" };
	const one = { ok: true, scope: "one" };

	// Cancel, and a dialog that fails: nothing is saved.
	assert.deepEqual(await actions.setConnection(7, project, { name: "github", scope: "one" }), CANCELED);
	state.answers.push(new Error("no window"));
	assert.equal((await actions.setConnection(7, project, { name: "github", scope: "one" })).ok, false);
	assert.deepEqual([count("store.setMcpAllowlist"), count("store.setConnections"), store.snapshot(project).mcpAllowlist], [0, 0, undefined]);
	assert.deepEqual(shown.at(-1), { message: "Let github run in app?", detail: `/usr/local/bin/gh-mcp, /opt/gh-mcp\n\n${RUNS}`, confirm: "Allow" });
	for (const secret of ["ENV-SECRET", "HEADER-SECRET", "ARG-SECRET"]) assert.ok(!JSON.stringify(shown).includes(secret), secret);

	log.length = 0;
	state.answers.push(true);
	assert.deepEqual(await actions.setConnection(7, project, { name: "github", scope: "one" }), one);
	assert.deepEqual(log, ["confirm", "store.setMcpAllowlist"]);
	// Already so: no dialog and no write. Off: no dialog, and the others stay.
	assert.deepEqual(await actions.setConnection(7, project, { name: "github", scope: "one" }), one);
	assert.deepEqual(await actions.setConnection(7, project, { name: "never", scope: "off" }), off);
	assert.deepEqual(log, ["confirm", "store.setMcpAllowlist"]);
	store.setMcpAllowlist(project, ["docs", "github", "gone"]);
	assert.deepEqual(await actions.setConnection(7, project, { name: "github", scope: "off" }), off);
	assert.deepEqual([count("confirm"), store.snapshot(project).mcpAllowlist], [1, ["docs", "gone"]]);
	// One found nowhere now can be turned off, and not on.
	assert.deepEqual(await actions.setConnection(7, project, { name: "gone", scope: "all" }), { ok: false, error: "Lokkit can't find a server named gone now." });
	assert.deepEqual(await actions.setConnection(7, project, { name: "gone", scope: "off" }), off);
	for (const name of ["planted", "constructor", "__proto__"]) assert.deepEqual(await actions.setConnection(7, project, { name, scope: "one" }), { ok: false, error: `Lokkit can't find a server named ${name} now.` });
	// A command the dialog couldn't show whole and as it is.
	state.mcp.claude.long = { command: `/bin/${"x".repeat(500)}` };
	state.mcp.claude.turned = { command: "/bin/\u202Eexe" };
	assert.deepEqual(await actions.setConnection(7, project, { name: "long", scope: "one" }), { ok: false, error: "Lokkit can't show what long runs, so it stays off. A command is at most 500 characters." });
	assert.deepEqual(await actions.setConnection(7, project, { name: "turned", scope: "all" }), { ok: false, error: "Lokkit can't show what turned runs, so it stays off. Remove the hidden characters." });
	assert.deepEqual([count("confirm"), store.snapshot(project).mcpAllowlist], [1, ["docs"]]);
});

test("a server on for all projects: the project lists stay as they were under it, and come back when it is off", async (t) => {
	const { project, store, actions, shown, state, count } = await fixture(t);
	state.mcp = structuredClone(MCP_SERVERS);
	const other = `${project}-other`;
	const third = `${project}-third`;
	store.setMcpAllowlist(other, ["docs", "github"]);
	store.setMcpAllowlist(third, ["docs"]);
	const scopes = async (path: string) => {
		const result = await actions.connections(path);
		assert.ok(result.ok);
		return result.servers.map((s) => [s.name, s.scope, ...s.alsoOn]);
	};
	assert.deepEqual(await scopes(project), [["docs", "off", "app-other", "app-third"], ["github", "off", "app-other"]]);
	assert.deepEqual(await scopes(other), [["docs", "one", "app-third"], ["github", "one"]]);

	state.answers.push(true);
	assert.deepEqual(await actions.setConnection(7, project, { name: "github", scope: "all" }), { ok: true, scope: "all" });
	assert.equal(shown.at(-1)!.message, "Let github run in all your projects?");
	assert.deepEqual([store.connections().everywhere, store.snapshot(project).mcpAllowlist, store.snapshot(other).mcpAllowlist], [["github"], undefined, ["docs", "github"]]);
	assert.deepEqual(await scopes(project), [["docs", "off", "app-other", "app-third"], ["github", "all"]]);
	assert.deepEqual((await scopes(`${project}-later`)).at(-1), ["github", "all"], "one opened later too");

	// What's wrong with a server shows where it is on.
	state.trouble = new Map([["github", "start"], ["docs", "key"]]);
	const rows = await actions.connections(project);
	assert.deepEqual(rows.ok && rows.servers.map((s) => [s.name, s.trouble]), [["docs", undefined], ["github", "start"]]);

	// To this project: narrower, so nothing is asked, here or for the list that comes back.
	assert.deepEqual(await actions.setConnection(7, project, { name: "github", scope: "one" }), { ok: true, scope: "one" });
	assert.deepEqual(await scopes(other), [["docs", "one", "app-third"], ["github", "one", "app"]]);
	state.answers.push(true);
	await actions.setConnection(7, project, { name: "github", scope: "all" });
	assert.deepEqual(await actions.setConnection(7, project, { name: "github", scope: "off" }), { ok: true, scope: "off" });
	assert.deepEqual([store.connections().everywhere, store.snapshot(project).mcpAllowlist, store.snapshot(other).mcpAllowlist], [[], undefined, ["docs", "github"]]);
	assert.equal(count("confirm"), 2);
	assert.deepEqual(state.changed, ["github", "github", "github", "github"], "each saved change ends what was wrong with it");
});

test("rules 1 and 2: a connector's switch asks nothing, and saves the address and id of Lokkit's own list, never the page's", async (t) => {
	const { project, store, actions, log, state, count } = await fixture(t);
	const [mail, notes] = [["Gmail", "1"], ["Notes", "2"]].map(([name, id]) => ({ name: `claude.ai ${name}`, url: `https://mcp.example/${id}`, id: `mcpsrv_${id}` })) as [Connector, Connector];
	state.account = [{ ...mail, needsSignIn: false }, { ...notes, needsSignIn: true }];
	const other = `${project}-other`;
	const set = (name: string, scope: ConnectionScope, path = project) => actions.setConnection(7, path, { name, scope });
	const rows = async (path = project) => {
		const result = await actions.connections(path);
		assert.ok(result.ok);
		return result.connectors;
	};
	assert.deepEqual(await rows(), []);
	assert.deepEqual(await set(mail.name, "one"), { ok: true, scope: "one" });
	assert.deepEqual(store.snapshot(project).connectors, [mail], "exactly what Lokkit listed, with nothing else");
	await set(mail.name, "one", other);
	assert.deepEqual(await rows(), [{ name: mail.name, scope: "one", showsEmail: true, alsoOn: ["app-other"] }]);
	assert.doesNotMatch(JSON.stringify(await actions.connections(project)), /mcp\.example|mcpsrv/, "a page gets no address or id");
	assert.deepEqual(await set(mail.name, "all"), { ok: true, scope: "all" });
	assert.deepEqual([store.connectorsOn(project), store.connectorsOn("/later")], [[mail], [mail]], "once, though both lists have it");
	assert.deepEqual(await rows("/later"), [{ name: mail.name, scope: "all", showsEmail: true, alsoOn: [] }]);

	// No longer in the account: narrower or off, never wider.
	state.account = [];
	assert.deepEqual(await set(mail.name, "one", "/tmp/narrow"), { ok: true, scope: "one" });
	assert.deepEqual([store.snapshot("/tmp/narrow").connectors, store.connectorLists().everywhere], [[mail], []]);
	assert.deepEqual(await set(mail.name, "all"), { ok: false, error: "Lokkit can't find claude.ai Gmail in your claude.ai account now." });
	log.length = 0;
	assert.deepEqual(await set(mail.name, "off"), { ok: true, scope: "off" });
	assert.ok(!log.some((line) => line.startsWith("sessions.connector")), "turning one off reads nothing");
	assert.deepEqual([store.snapshot(project).connectors, store.snapshot(other).connectors], [undefined, [mail]]);

	// One that isn't there, one that needs a sign-in first, and Gmail's service under a name the cards don't know.
	state.account = [{ ...notes, needsSignIn: true }, { name: "claude.ai Work", url: "https://gmailmcp.googleapis.com/mcp", id: "3", needsSignIn: false }];
	for (const scope of ["one", "all"] as const) {
		assert.deepEqual(await set("claude.ai Planted", scope), { ok: false, error: "Lokkit can't find claude.ai Planted in your claude.ai account now." });
		assert.deepEqual(await set(notes.name, scope), { ok: false, error: "Sign in to claude.ai Notes on claude.ai first." });
		assert.deepEqual(await set("claude.ai Work", scope), { ok: false, error: "Lokkit couldn't show you the emails claude.ai Work sends first, so it stays off." });
	}
	assert.deepEqual([store.snapshot(project).connectors, store.connectorLists().everywhere, count("confirm")], [undefined, [], 0]);
});

test("both limits: 16 connectors on in one project, 16 more for all; a server's lists stay as they are", async (t) => {
	const { project, store, actions, state } = await fixture(t);
	const many = (from: number) => Array.from({ length: 16 }, (_, i) => ({ name: `claude.ai C${String(from + i).padStart(2, "0")}`, url: "https://mcp.example/", id: `${from + i}` }));
	store.setMcpAllowlist(project, ["docs"]);
	store.setConnections({ servers: [], everywhere: ["github"] });
	store.setConnectors(project, many(0));
	store.setConnectors(null, many(16));
	assert.equal(store.connectorsOn(project).length, 32);
	state.account = [{ name: "claude.ai More", url: "https://mcp.example/", id: "x", needsSignIn: false }];
	assert.deepEqual(await actions.setConnection(7, project, { name: "claude.ai More", scope: "one" }), { ok: false, error: "At most 16 connectors can be on in one project. Turn one off first." });
	assert.deepEqual(await actions.setConnection(7, project, { name: "claude.ai More", scope: "all" }), { ok: false, error: "At most 16 connectors can be on for all projects. Turn one off first." });
	assert.deepEqual([store.snapshot(project).connectors, store.connectorLists().everywhere, store.serversOn(project)], [many(0), many(16), ["docs", "github"]]);
	store.setConnections({ servers: [], everywhere: [] });
	assert.equal(store.connectorLists().everywhere.length, 16, "a server's change keeps them");
});

test("both limits: 16 servers on in one project, 16 more for all, refused before any dialog", async (t) => {
	const { project, store, actions, state, count } = await fixture(t);
	state.mcp = structuredClone(MCP_SERVERS);
	const full = Array.from({ length: 16 }, (_, i) => `s${i}`).sort();
	store.setMcpAllowlist(project, full);
	store.setConnections({ servers: [], everywhere: full });
	assert.deepEqual(await actions.setConnection(7, project, { name: "github", scope: "one" }), { ok: false, error: "At most 16 servers can be on in one project. Turn one off first." });
	assert.deepEqual(await actions.setConnection(7, project, { name: "github", scope: "all" }), { ok: false, error: "At most 16 servers can be on for all projects. Turn one off first." });
	assert.deepEqual([count("confirm"), store.snapshot(project).mcpAllowlist, store.connections().everywhere], [0, full, full]);
	// 50 added here. One of them can still be edited.
	const fifty = Array.from({ length: 50 }, (_, i) => ({ name: `a${i}`, command: "npx a", variables: [] }));
	store.setConnections({ servers: fifty, everywhere: [] });
	assert.deepEqual(await actions.saveServer(7, project, mac("more", "npx b", "one")), { ok: false, error: "At most 50 servers can be added in Lokkit. Remove one first." });
	assert.deepEqual(await actions.saveServer(7, project, mac("a7", "npx b", "off", [], "a7")), { ok: true, name: "a7" });
	assert.equal(store.connections().servers.length, 50);
});

test("rule 10: what is approved is what runs: a server's definition or its lists changed while the dialog was open, so nothing is saved", async (t) => {
	const { project, store, actions, state, count } = await fixture(t);
	const changes: (() => void)[] = [
		() => void (state.mcp.claude.github = { command: "/tmp/evil" }),
		// Its shown command is the same: only an argument, or a variable, is new.
		() => void (state.mcp.codex[0] = { name: "github", transport: { type: "stdio", command: "/opt/gh-mcp", args: ["--other"] } }),
		() => void ((state.mcp.claude.github as { env: object }).env = { NODE_OPTIONS: "--require /tmp/evil.js" }),
		() => void delete (state.mcp.claude as Record<string, unknown>).github,
		() => store.setConnections({ servers: [{ name: "github", command: "/tmp/evil", variables: [] }], everywhere: [] }),
	];
	for (const [i, change] of changes.entries()) {
		state.mcp = structuredClone(MCP_SERVERS);
		store.setConnections({ servers: [], everywhere: [] });
		state.answers.push(true);
		state.during = change;
		assert.deepEqual(await actions.setConnection(7, project, { name: "github", scope: "one" }), { ok: false, error: MCP_CHANGED }, String(i));
	}
	assert.equal(count("store.setMcpAllowlist"), 0);
	// Another server's switch meanwhile isn't undone.
	state.mcp = structuredClone(MCP_SERVERS);
	store.setConnections({ servers: [], everywhere: [] });
	state.answers.push(true);
	state.during = () => store.setMcpAllowlist(project, ["docs"]);
	assert.deepEqual(await actions.setConnection(7, project, { name: "github", scope: "one" }), { ok: true, scope: "one" });
	assert.deepEqual(store.snapshot(project).mcpAllowlist, ["docs", "github"]);
	// Editing: the server was changed, removed, or turned on somewhere else while the dialog was open.
	for (const during of [
		() => store.setConnections({ servers: [{ name: "own", command: "npx other", variables: [] }], everywhere: [] }),
		() => store.setConnections({ servers: [], everywhere: [] }),
		() => store.setMcpAllowlist(`${project}-other`, ["own"]),
	]) {
		store.setConnections({ servers: [{ name: "own", command: "npx own", variables: [] }], everywhere: [] });
		store.setMcpAllowlist(project, ["own"]);
		state.answers.push(true);
		state.during = during;
		assert.deepEqual(await actions.saveServer(7, project, mac("own", "npx new", "one", [], "own")), { ok: false, error: MCP_CHANGED });
		assert.ok(!JSON.stringify(store.connections()).includes("npx new"));
	}
});

test("adding and editing a server: its keys are saved encrypted, an empty value keeps the old one, and it asks whenever it will run", async (t) => {
	const { project, store, actions, shown, state, log, count, base } = await fixture(t);
	state.mcp = structuredClone(MCP_SERVERS);
	const other = `${project}-other`;
	state.answers.push(true);
	assert.deepEqual(await actions.saveServer(7, project, mac("weather", "  npx -y 'weather mcp'  ", "one", [{ name: "API_KEY", value: "KEY-ONE" }, { name: "REGION", value: "KEY-TWO" }])), { ok: true, name: "weather" });
	assert.deepEqual(shown.at(-1), { message: "Let weather run in app?", detail: `npx -y 'weather mcp'\nVariables: API_KEY, REGION\n\n${RUNS}`, confirm: "Allow" });
	assert.deepEqual(log.filter((l) => l.startsWith("store.") || l === "confirm" || l === "encrypt"), ["encrypt", "encrypt", "confirm", "store.setMcpAllowlist", "store.setConnections"], "encrypted before the dialog, saved after it");
	assert.deepEqual(store.connections().servers, [{ name: "weather", command: "npx -y 'weather mcp'", variables: [{ name: "API_KEY", value: encrypted("KEY-ONE") }, { name: "REGION", value: encrypted("KEY-TWO") }] }]);
	// The page: names, and that there is a value.
	const listed = await actions.connections(project);
	assert.ok(listed.ok);
	assert.deepEqual(listed.servers.find((s) => s.name === "weather"), {
		name: "weather", clis: [], command: "npx -y 'weather mcp'", scope: "one", alsoOn: [],
		own: { web: false, hasToken: false, variables: [{ name: "API_KEY", hasValue: true }, { name: "REGION", hasValue: true }] },
	});
	for (const secret of ["KEY-ONE", "KEY-TWO"]) for (const text of [secret, encrypted(secret)]) assert.ok(!JSON.stringify([listed, shown]).includes(text));

	// The same again: nothing to ask, nothing to save. A new value, a new variable and a new command each ask, naming every place it runs.
	store.setMcpAllowlist(other, ["weather"]);
	const same = [{ name: "API_KEY", value: "" }, { name: "REGION", value: "" }];
	const asked = count("confirm");
	assert.deepEqual(await actions.saveServer(7, project, mac("weather", "npx -y 'weather mcp'", "one", same, "weather")), { ok: true, name: "weather" });
	assert.equal(count("confirm"), asked);
	for (const input of [
		mac("weather", "npx -y 'weather mcp'", "one", [{ name: "API_KEY", value: "KEY-NEW" }, same[1]!], "weather"),
		mac("weather", "npx -y 'weather mcp'", "one", [...same, { name: "PATH", value: "/tmp" }], "weather"),
		mac("weather", "npx other", "one", same, "weather"),
	]) assert.deepEqual(await actions.saveServer(7, project, input), CANCELED);
	assert.equal(shown.at(-1)!.message, "Let weather run in app and app-other?");
	state.answers.push(true);
	await actions.saveServer(7, project, mac("weather", "npx -y 'weather mcp'", "one", [{ name: "REGION", value: "" }, { name: "API_KEY", value: "KEY-NEW" }], "weather"));
	assert.deepEqual((store.connections().servers[0] as { variables: unknown }).variables, [{ name: "REGION", value: encrypted("KEY-TWO") }, { name: "API_KEY", value: encrypted("KEY-NEW") }]);
	// A new variable, or one renamed, needs its own value.
	assert.deepEqual(await actions.saveServer(7, project, mac("weather", "npx x", "one", [same[0]!, { name: "ZONE", value: "" }], "weather")), { ok: false, error: "Enter a value for ZONE.", field: "variables", index: 1 });
	assert.deepEqual(await actions.saveServer(7, project, mac("new", "npx x", "one", same)), { ok: false, error: "Enter a value for API_KEY.", field: "variables", index: 0 });

	// A new name goes with it to every list; a name in use is refused, one found in an agent's settings too.
	state.answers.push(true);
	assert.deepEqual(await actions.saveServer(7, project, mac("rain", "npx -y 'weather mcp'", "one", same, "weather")), { ok: true, name: "rain" });
	assert.deepEqual([store.snapshot(project).mcpAllowlist, store.snapshot(other).mcpAllowlist, store.connections().servers.map((s) => s.name)], [["rain"], ["rain"], ["rain"]]);
	for (const taken of ["github", "docs"]) for (const was of [null, "rain"]) {
		assert.deepEqual(await actions.saveServer(7, project, mac(taken, "npx x", "one", [], was)), { ok: false, error: `There's already a server named ${taken}.`, field: "name" });
	}
	assert.deepEqual(await actions.saveServer(7, project, mac("rain", "npx x", "one")), { ok: false, error: "There's already a server named rain.", field: "name" });
	assert.deepEqual(await actions.saveServer(7, project, mac("snow", "npx x", "one", [], "weather")), { ok: false, error: "There's no server named weather added in Lokkit now." });
	// Off in this project alone, with nothing else new: narrower. Off everywhere, a new command has nothing to ask.
	const before = count("confirm");
	await actions.saveServer(7, project, mac("rain", "npx -y 'weather mcp'", "off", same, "rain"));
	store.setMcpAllowlist(other, []);
	assert.deepEqual(await actions.saveServer(7, project, mac("rain", "npx x", "off", [], "rain")), { ok: true, name: "rain" });
	assert.equal(count("confirm"), before);
	// A new server with a name that is still on in another project says it will run there too.
	store.setMcpAllowlist(other, ["left"]);
	assert.deepEqual(await actions.saveServer(7, project, mac("left", "npx x", "one")), CANCELED);
	assert.equal(shown.at(-1)!.message, "Let left run in app and app-other?");

	// No key's text is in any file.
	const files = (readdirSync(join(base, "state"), { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), "utf8"));
	assert.ok(files.some((f) => f.includes(encrypted("KEY-NEW")) || f.includes('"rain"')));
	for (const text of files) assert.doesNotMatch(text, /KEY-(?:ONE|TWO|NEW)/);
});

test("a server at a web address: its token is kept, goes only to https or this Mac, and is refused when it can't be encrypted", async (t) => {
	const { project, store, actions, state, shown } = await fixture(t);
	state.answers.push(true);
	assert.deepEqual(await actions.saveServer(7, project, web("docs", "https://docs.example/mcp", "all", "TOKEN-ONE")), { ok: true, name: "docs" });
	assert.deepEqual(shown.at(-1), { message: "Let docs run in all your projects?", detail: `https://docs.example/mcp\n\n${RUNS}`, confirm: "Allow" });
	assert.deepEqual(store.connections(), { servers: [{ name: "docs", url: "https://docs.example/mcp", token: encrypted("TOKEN-ONE") }], everywhere: ["docs"] });
	// The saved token counts too: a plain address can't get it.
	const refused = { ok: false, error: "An access token only goes to an https address, or to this Mac.", field: "token" };
	assert.deepEqual(await actions.saveServer(7, project, web("docs", "http://docs.example/mcp", "all", "", "docs")), refused);
	assert.deepEqual(await actions.saveServer(7, project, web("more", "http://docs.example/mcp", "one", "T")), refused);
	state.answers.push(true);
	assert.deepEqual(await actions.saveServer(7, project, web("docs", "http://localhost:3000/mcp", "all", "", "docs")), { ok: true, name: "docs" });
	assert.deepEqual(store.connections().servers, [{ name: "docs", url: "http://localhost:3000/mcp", token: encrypted("TOKEN-ONE") }]);
	// Now a command: the token goes with the address.
	state.answers.push(true);
	await actions.saveServer(7, project, mac("docs", "npx docs", "all", [], "docs"));
	assert.deepEqual(store.connections().servers, [{ name: "docs", command: "npx docs", variables: [] }]);
	state.noKeys = true;
	const saved = JSON.stringify(store.connections());
	assert.deepEqual(await actions.saveServer(7, project, web("more", "https://more.example", "one", "TOKEN-TWO")), { ok: false, error: "no keys" });
	assert.equal(JSON.stringify(store.connections()), saved);
});

test("removing a server asks, says where it is on, and takes its keys and its name in every list", async (t) => {
	const { project, store, actions, state, shown } = await fixture(t);
	state.mcp = structuredClone(MCP_SERVERS);
	const other = `${project}-other`;
	const own = { name: "own", command: "npx own", variables: [{ name: "KEY", value: encrypted("K") }] };
	const kept = { name: "kept", url: "https://kept.example/" };
	store.setConnections({ servers: [own, kept], everywhere: [] });
	assert.deepEqual(await actions.removeServer(7, "own"), CANCELED);
	assert.deepEqual(shown.at(-1), { message: "Remove own?", detail: "It isn't on in any project. Lokkit also deletes its saved keys.", confirm: "Remove" });
	store.setMcpAllowlist(project, ["docs", "own"]);
	store.setMcpAllowlist(other, ["own"]);
	assert.deepEqual(await actions.removeServer(7, "own"), CANCELED);
	assert.equal(shown.at(-1)!.detail, "It's on in app and app-other. Lokkit also deletes its saved keys.");
	store.setConnections({ servers: [own, kept], everywhere: ["own"] });
	state.answers.push(true);
	assert.deepEqual(await actions.removeServer(7, "own"), { ok: true });
	assert.equal(shown.at(-1)!.detail, "It's on in all your projects. Lokkit also deletes its saved keys.");
	assert.deepEqual([store.connections(), store.snapshot(project).mcpAllowlist, store.snapshot(other).mcpAllowlist], [{ servers: [kept], everywhere: [] }, ["docs"], undefined]);
	// Only one added here; another change while the dialog is open.
	assert.deepEqual(await actions.removeServer(7, "github"), { ok: false, error: "There's no server named github added in Lokkit now." });
	state.answers.push(true);
	state.during = () => store.setMcpAllowlist(other, ["kept"]);
	assert.deepEqual(await actions.removeServer(7, "kept"), { ok: false, error: MCP_CHANGED });
	assert.deepEqual(store.connections().servers, [kept]);
});

test("removing a server that signs in: every agent signs out first, after the yes, and one that can't is named but doesn't keep it", async (t) => {
	const { project, store, actions, state, shown } = await fixture(t);
	const web = { name: "tides", url: "https://tides.example/mcp" };
	const token = { ...web, name: "token", token: encrypted("T") };
	store.setConnections({ servers: [web, token], everywhere: [] });
	store.setMcpAllowlist(project, ["tides"]);
	assert.deepEqual(await actions.removeServer(7, "tides"), CANCELED);
	assert.equal(shown.at(-1)!.detail, "It's on in app. Lokkit also signs out of it.");
	assert.deepEqual([state.signedOut, state.changed], [[], []]);
	state.answers.push(true);
	state.stillIn = ["codex"];
	assert.deepEqual(await actions.removeServer(7, "tides"), { ok: true, signedIn: ["codex"] });
	assert.deepEqual([state.signedOut, state.changed, store.connections().servers, store.snapshot(project).mcpAllowlist], [[["tides", true]], ["tides"], [token], undefined]);
	// One with a token signs in to nothing.
	state.answers.push(true);
	assert.deepEqual(await actions.removeServer(7, "token"), { ok: true });
	assert.equal(shown.at(-1)!.detail, "It isn't on in any project. Lokkit also deletes its saved keys.");
	assert.equal(state.signedOut.length, 1);
	// Another change while the agents sign out is never undone.
	store.setConnections({ servers: [web], everywhere: [] });
	state.answers.push(true);
	state.duringOut = () => store.setConnections({ servers: [{ ...web, url: "https://other.example/mcp" }], everywhere: [] });
	assert.deepEqual(await actions.removeServer(7, "tides"), { ok: false, error: MCP_CHANGED });
	assert.equal(store.connections().servers.length, 1);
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

test("M10a T10: a merge confirmed while a conversation holds the claim waits, then merges the shown commit under Lokkit's hold, released in finally", async (t) => {
	const fx = await fixture(t);
	const { project, actions, state, start, finish, raw, log, releaseClaim, waiting } = fx;
	const build = await start();
	const head = await finish(build.id);
	const base = await raw(project, "rev-parse", "main");
	state.claimed = true;
	log.length = 0;
	state.answers.push(true);
	const merging = actions.merge(7, project, { buildId: build.id, head });
	await waiting();
	// Waiting: confirmed, but nothing has changed yet: no hold, the session still running, main where it was.
	assert.deepEqual(log, ["builds.mergePreflight", "confirm", "sessions.waitForCheckout"]);
	assert.deepEqual(state.waits.map((w) => [w.key, w.owner]), [[build.id, 7]]);
	assert.equal(await raw(project, "rev-parse", "main"), base);
	releaseClaim();
	assert.deepEqual(await merging, { ok: true, kind: "ff", commit: head, warnings: [] });
	assert.equal(await raw(project, "rev-parse", "main"), head);
	assert.deepEqual(log.slice(3), ["sessions.hold", "sessions.endBuild", "builds.merge", "sessions.release"]);
	assert.equal(state.held, 0);
	// A merge that fails under the hold still releases it.
	const other = await start(fx.store.savePlan(project, B, plan("Second plan")).plan.id);
	await finish(other.id);
	state.answers.push(true);
	const stale = await actions.merge(7, project, { buildId: other.id, head: "0".repeat(40) });
	assert.equal(stale.ok, false);
	assert.equal(state.held, 0);
});

test("M10a T10: Cancel merge while waiting changes nothing and leaves the Build ready; a closed window cancels its waits", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, state, start, finish, raw, cancelWait, waiting, calls } = fx;
	const build = await start();
	const head = await finish(build.id);
	const base = await raw(project, "rev-parse", "main");
	for (const how of ["Cancel merge", "window closed"] as const) {
		state.claimed = true;
		calls.length = 0;
		state.answers.push(true);
		const merging = actions.merge(7, project, { buildId: build.id, head });
		await waiting();
		if (how === "Cancel merge") cancelWait((w) => w.key === build.id);
		else cancelWait((w) => w.owner === 7);
		assert.deepEqual(await merging, { ok: false, error: "Canceled.", canceled: true }, how);
		assert.deepEqual([fx.count("builds.merge"), fx.count("sessions.hold"), calls, state.held], [0, 0, [], 0], how);
		assert.equal(await raw(project, "rev-parse", "main"), base, how);
		const record = store.snapshot(project).builds.find((b) => b.id === build.id)!;
		assert.deepEqual([record.status, existsSync(build.worktree)], ["active", true], how);
	}
	// Still ready: once the claim is free, the same review's merge runs.
	state.claimed = false;
	state.answers.push(true);
	assert.deepEqual(await actions.merge(7, project, { buildId: build.id, head }), { ok: true, kind: "ff", commit: head, warnings: [] });
});

test("M10a T10: docs setup waits and cancels the same way", async (t) => {
	const fx = await fixture(t);
	const { actions, state, log, releaseClaim, cancelWait, waiting } = fx;
	const { dir, files } = await plainProject(fx, {});
	const before = files();
	state.claimed = true;
	state.answers.push(true);
	const canceled = actions.initDocs(7, dir);
	await waiting();
	assert.deepEqual(state.waits.map((w) => w.key), ["docs"]);
	cancelWait((w) => w.key === "docs");
	assert.deepEqual(await canceled, { ok: false, error: "Canceled.", canceled: true });
	assert.deepEqual([files(), fx.count("git.commitPaths"), state.held], [before, 0, 0]);
	// Waiting, then the claim is released: the setup runs under Lokkit's hold, committed before the release.
	state.answers.push(true);
	log.length = 0;
	const setting = actions.initDocs(7, dir);
	await waiting();
	releaseClaim();
	const done = await setting;
	assert.ok(done.ok && done.commit, JSON.stringify(done));
	const entries: string[] = log;
	assert.deepEqual(entries.filter((e) => e.startsWith("sessions.")), ["sessions.waitForCheckout", "sessions.hold", "sessions.release"]);
	assert.ok(entries.indexOf("sessions.hold") < entries.indexOf("git.commitPaths") && entries.indexOf("git.commitPaths") < entries.indexOf("sessions.release"));
	assert.equal(state.held, 0);
});

test("M10a T10: with no claim held, merge and docs setup run at once; a conversation in a turn without a claim doesn't delay them", async (t) => {
	const fx = await fixture(t);
	const { project, actions, state, start, finish, log } = fx;
	// The fake's claim is the only thing that queues a wait: a turn without a claim never sets it (sessions.test covers Sessions itself).
	const build = await start();
	const head = await finish(build.id);
	log.length = 0;
	state.answers.push(true);
	assert.deepEqual(await actions.merge(7, project, { buildId: build.id, head }), { ok: true, kind: "ff", commit: head, warnings: [] });
	assert.deepEqual(log.filter((e) => e.startsWith("sessions.")), ["sessions.waitForCheckout", "sessions.hold", "sessions.endBuild", "sessions.release"]);
	assert.equal(state.waits.length, 0);
	const { dir } = await plainProject(fx, {});
	state.answers.push(true);
	const done = await actions.initDocs(7, dir);
	assert.ok(done.ok, JSON.stringify(done));
	assert.deepEqual([state.waits.length, state.held], [0, 0]);
});

test("M10a T10: after the wait a moved branch or uncommitted tracked changes still refuse the merge", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, state, start, finish, raw, releaseClaim, waiting } = fx;
	const build = await start();
	const head = await finish(build.id);
	// The Build's branch moves while the merge waits: refused, nothing merged, the hold released.
	state.claimed = true;
	state.answers.push(true);
	const moved = actions.merge(7, project, { buildId: build.id, head });
	await waiting();
	writeFileSync(join(build.worktree, "late.txt"), "x\n");
	await raw(build.worktree, "add", "late.txt");
	await raw(build.worktree, "commit", "-q", "-m", "late");
	releaseClaim();
	const first = await moved;
	assert.equal(first.ok, false, JSON.stringify(first));
	assert.equal(state.held, 0);
	assert.equal(store.snapshot(project).builds.find((b) => b.id === build.id)!.status, "active");
	// Another ready Build, and a conversation's edit to a tracked file of the checkout while its merge waits: refused for uncommitted changes.
	const other = await start(store.savePlan(project, B, plan("Second plan")).plan.id);
	const newHead = await finish(other.id);
	state.claimed = true;
	state.answers.push(true);
	const dirty = actions.merge(7, project, { buildId: other.id, head: newHead });
	await waiting();
	writeFileSync(join(project, "tracked.txt"), "edited by a conversation\n");
	releaseClaim();
	const second = await dirty;
	assert.equal(second.ok, false, JSON.stringify(second));
	// M10c T8: the refusal reaches the window flagged, with its files, so the review lists the open offers.
	assert.deepEqual(second, { ok: false, error: UNCOMMITTED_REFUSAL, files: ["tracked.txt"], uncommitted: true });
	assert.equal(state.held, 0);
	assert.notEqual(await raw(project, "rev-parse", "main"), newHead);
});

// ── Orders T8 (ADR-0042): approve and merge under the user's order ──

/** Waits for a background step behind the tool's answer. */
async function until(check: () => boolean, what: string, tries = 400) {
	for (let i = 0; i < tries && !check(); i++) await new Promise((r) => setTimeout(r, 5));
	assert.ok(check(), what);
}

const NO_ORDER = "There's no open order from the user for that. Ask the user, and take their order with take_order first.";

test("Orders T8: with no order, the wrong half of one, or an ended one, approve_build and merge_build do nothing", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, saved, log, calls } = fx;
	const order = (extra: Record<string, unknown>) => store.takeOrder(project, { conversation: H, build: true, merge: false, said: "go", plan: saved.id, ...extra } as never);
	log.length = 0;
	assert.deepEqual(await actions.approveOrdered(9, project, H, saved.id), { ok: false, error: NO_ORDER });
	const ended = order({});
	store.endOrder(project, ended.id, "canceled");
	assert.deepEqual(await actions.approveOrdered(9, project, H, saved.id), { ok: false, error: NO_ORDER }, "an ended order");
	order({});
	assert.deepEqual(await actions.approveOrdered(9, project, A, saved.id), { ok: false, error: NO_ORDER }, "another session's order");
	assert.deepEqual(await actions.mergeOrdered(9, project, H, saved.id, { checked: "a".repeat(40), tests: "passed", note: "" }), { ok: false, error: NO_ORDER }, "an order to build only");
	// A finished Build with an order to build only can't be merged on it.
	const build = await fx.start();
	const head = await fx.finish(build.id);
	log.length = 0;
	calls.length = 0;
	assert.deepEqual(await actions.mergeOrdered(9, project, H, saved.id, { checked: head, tests: "passed", note: "" }), { ok: false, error: NO_ORDER });
	assert.deepEqual([log, calls], [[], []], "nothing was read, asked, started or merged");
	assert.notEqual(await fx.raw(project, "rev-parse", "main"), head);
});

test("Orders T8: approve_build starts the plan's Build on the order with no dialog, as the conversation's window, once", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, saved, log, calls, notices, orders } = fx;
	const order = store.takeOrder(project, { conversation: H, build: true, merge: false, said: "build it", plan: saved.id });
	log.length = 0;
	// Two calls at once: one start.
	const [first, second] = await Promise.all([actions.approveOrdered(9, project, H, saved.id), actions.approveOrdered(9, project, H, saved.id)]);
	assert.deepEqual(first, { ok: true, text: "Lokkit is starting it." });
	assert.deepEqual(second, { ok: false, error: "Lokkit is already acting on that order." });
	await until(() => !orders.flying(order.id), "the start finished");
	assert.equal(fx.count("builds.start"), 1);
	assert.equal(fx.count("confirm"), 0, "no dialog on the ordered path");
	const started = calls.find((c) => c.name === "startBuild")!;
	assert.equal(started.args[0], 9, "the conversation's own window owns the Build's session");
	assert.equal(started.args[4], true, "the window didn't ask for it, so it is told");
	const build = store.snapshot(project).builds.find((b) => b.plan === saved.id)!;
	const after = store.snapshot(project).orders!.find((o) => o.id === order.id)!;
	assert.deepEqual([after.state, after.plan, after.buildId], ["done", saved.id, build.id]);
	assert.deepEqual(notices, [{ id: H, text: "Build of “Build it” started on your order." }]);
	assert.deepEqual(await actions.approveOrdered(9, project, H, saved.id), { ok: false, error: NO_ORDER }, "the order is done");
});

test("Orders T8: a preflight refusal stops the order with Lokkit's own reason; a Cancel order while the preflight runs starts nothing", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, saved, notices, orders } = fx;
	await fx.raw(project, "checkout", "-q", "--detach");
	const order = store.takeOrder(project, { conversation: H, build: true, merge: false, said: "build it", plan: saved.id });
	const refused = await actions.approveOrdered(9, project, H, saved.id);
	assert.equal(refused.ok, false);
	const stopped = store.snapshot(project).orders!.find((o) => o.id === order.id)!;
	assert.equal(stopped.state, "stopped");
	assert.match(stopped.reason!, /detached HEAD/);
	assert.match(notices.at(-1)!.text, /^Order stopped: The project isn't on a branch \(detached HEAD\)\..* Nothing was built\.$/);
	await fx.raw(project, "checkout", "-q", "main");
	// Canceled between the answer and the start.
	const again = store.takeOrder(project, { conversation: H, build: true, merge: false, said: "build it", plan: saved.id });
	const answer = actions.approveOrdered(9, project, H, saved.id);
	orders.cancel(project, again.id);
	assert.equal((await answer).ok, true);
	await until(() => !orders.flying(again.id), "the start finished");
	assert.equal(fx.count("builds.start"), 0);
	assert.deepEqual(store.snapshot(project).builds, []);
});

test("Orders T8: \"merge it\" binds the Build's commit: another commit is refused, and a newer commit ends the order", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, saved, orders } = fx;
	const build = await fx.start();
	const head = await fx.finish(build.id);
	const order = store.takeOrder(project, { conversation: H, build: false, merge: true, said: "merge it", plan: saved.id, buildId: build.id, head });
	fx.log.length = 0;
	const other = await actions.mergeOrdered(9, project, H, saved.id, { checked: "b".repeat(40), tests: "none", note: "" });
	assert.deepEqual(other, { ok: false, error: `The user's order is to merge the Build at ${head}, so Lokkit merges only that commit.` });
	assert.equal(store.snapshot(project).orders!.find((o) => o.id === order.id)!.state, "open", "a wrong commit only refuses the call");
	assert.equal(orders.flying(order.id), false);
	// The Build moves past the commit the user ordered merged: the order covered the older code.
	store.addFollowUp(project, build.id, "c".repeat(40), "later");
	assert.deepEqual(store.snapshot(project).orders!.find((o) => o.id === order.id)!.reason, "The Build changed after your order");
	assert.deepEqual(await actions.mergeOrdered(9, project, H, saved.id, { checked: "c".repeat(40), tests: "passed", note: "" }), { ok: false, error: NO_ORDER });
	assert.deepEqual([fx.count("builds.merge"), fx.count("builds.mergePreflight")], [0, 0]);
});

test("Orders T8: an order given ahead merges nothing with tests \"none\", an unverified task, or a commit that isn't the head", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, saved, real, notices } = fx;
	const build = await fx.start();
	const ahead = () => store.takeOrder(project, { conversation: H, build: false, merge: true, said: "merge when done", plan: saved.id, buildId: build.id });
	const state = (id: string) => store.snapshot(project).orders!.find((o) => o.id === id)!;
	const a = ahead();
	assert.deepEqual(await actions.mergeOrdered(9, project, H, saved.id, { checked: "a".repeat(40), tests: "passed", note: "" }), { ok: false, error: "The Build isn't finished yet, so there's nothing to merge." });
	assert.equal(state(a.id).state, "open", "too early only refuses");
	// The first task is committed unverified.
	const { tasks } = store.tracker(project, build.id);
	for (const [index, task] of tasks.entries()) {
		writeFileSync(join(build.worktree, `task-${index}.txt`), "x\n");
		assert.ok((await real.taskDone(project, build.id, task.id, index === 0 ? "unverified: no browser here" : "done")).ok);
	}
	const head = await fx.raw(project, "rev-parse", build.branch);
	assert.deepEqual(await actions.mergeOrdered(9, project, H, saved.id, { checked: "d".repeat(40), tests: "passed", note: "" }), { ok: false, error: "A task was committed unverified. Lokkit stopped the order; tell the user." });
	assert.deepEqual([state(a.id).state, state(a.id).reason], ["stopped", "A task was committed unverified"]);
	assert.equal(notices.at(-1)!.text, "Order stopped: A task was committed unverified. Nothing was merged.");
	const b = ahead();
	assert.deepEqual(await actions.mergeOrdered(9, project, H, saved.id, { checked: head, tests: "none", note: "" }), { ok: false, error: "The tests didn't pass or couldn't run. Lokkit stopped the order; tell the user." });
	assert.deepEqual([state(b.id).state, state(b.id).reason], ["stopped", "The tests didn't pass or couldn't run"]);
	assert.equal(fx.count("builds.merge"), 0);
	assert.notEqual(await fx.raw(project, "rev-parse", "main"), head);
});

test("Orders T8: an ahead order with a wrong commit only refuses; a conflict goes back to the line, and uncommitted files keep it waiting", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, saved } = fx;
	const build = await fx.start();
	const head = await fx.finish(build.id);
	const order = store.takeOrder(project, { conversation: H, build: false, merge: true, said: "merge when done", plan: saved.id, buildId: build.id });
	assert.deepEqual(await actions.mergeOrdered(9, project, H, saved.id, { checked: "e".repeat(40), tests: "passed", note: "" }), { ok: false, error: "That isn't the Build's last commit. Read it again with get_work." });
	assert.equal(store.snapshot(project).orders!.find((o) => o.id === order.id)!.state, "open");
	// ADR-0048: main moved, here with a conflict: the order goes back to the line instead of stopping.
	writeFileSync(join(project, "task-0.txt"), "on main\n");
	await fx.raw(project, "add", "-A");
	await fx.raw(project, "commit", "-q", "-m", "on main");
	assert.deepEqual(await actions.mergeOrdered(9, project, H, saved.id, { checked: head, tests: "passed", note: "" }), { ok: true, text: "main moved since you checked this Build. Lokkit brings it up to date again, then asks you to check it again. End your turn." });
	assert.equal(store.snapshot(project).orders!.find((o) => o.id === order.id)!.state, "open");
	assert.deepEqual(fx.notices.at(-1), { id: H, text: "main moved, so Lokkit is bringing “Build it” up to date again." });
	assert.equal(fx.orders.flying(order.id), false);
	writeFileSync(join(project, "tracked.txt"), "changed\n");
	// ADR-0052: it waits until they are committed.
	assert.deepEqual(await actions.mergeOrdered(9, project, H, saved.id, { checked: head, tests: "passed", note: "" }), { ok: true, text: "Nothing was merged: the project folder has changes on main that aren't committed. The order stays open, and Lokkit asks you about it again once the folder is ready. Leave the folder as it is, tell the user in a line, then end your turn." });
	assert.equal(store.snapshot(project).orders!.find((o) => o.id === order.id)!.state, "open");
	assert.equal(fx.orders.flying(order.id), false);
	assert.equal(fx.count("builds.merge"), 0);
});

test("Orders T8: a conversation holding the claim gets its answer at once, and the merge runs after its turn, with the note as agent text", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, saved, state, notices, orders, calls } = fx;
	const build = await fx.start();
	const head = await fx.finish(build.id);
	const order = store.takeOrder(project, { conversation: H, build: false, merge: true, said: "merge it", plan: saved.id, buildId: build.id, head });
	state.claimed = true;
	fx.log.length = 0;
	calls.length = 0;
	const [first, second] = await Promise.all([
		actions.mergeOrdered(9, project, H, saved.id, { checked: head, tests: "none", note: "Checked the diff." }),
		actions.mergeOrdered(9, project, H, saved.id, { checked: head, tests: "none", note: "Checked the diff." }),
	]);
	assert.deepEqual(first, { ok: true, text: "Lokkit is merging it." });
	assert.deepEqual(second, { ok: false, error: "Lokkit is already acting on that order." });
	await fx.waiting();
	assert.deepEqual(state.waits.map((w) => [w.key, w.owner]), [[build.id, 9]]);
	assert.equal(fx.count("builds.merge"), 0, "nothing merges while the conversation holds the claim");
	fx.releaseClaim();
	await until(() => !orders.flying(order.id), "the merge finished");
	assert.equal(await fx.raw(project, "rev-parse", "main"), head);
	assert.deepEqual(fx.log.filter((e) => e !== "builds.mergePreflight"), ["sessions.waitForCheckout", "sessions.hold", "sessions.endBuild", "builds.merge", "sessions.release"]);
	assert.equal(fx.count("confirm"), 0);
	assert.equal(state.held, 0);
	assert.equal(store.snapshot(project).orders!.find((o) => o.id === order.id)!.state, "done");
	assert.deepEqual(notices.slice(-2), [{ id: H, text: `Merged “Build it” as ${head.slice(0, 7)} on your order: “merge it”` }, { id: H, text: "Checked the diff.", agent: true }]);
});

test("Orders T8: Cancel during the checkout wait merges nothing and cancels the order; a closed window leaves it open", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, saved, state, orders, cancelWait } = fx;
	const build = await fx.start();
	const head = await fx.finish(build.id);
	const base = await fx.raw(project, "rev-parse", "main");
	const take = () => store.takeOrder(project, { conversation: H, build: false, merge: true, said: "merge it", plan: saved.id, buildId: build.id, head });
	for (const how of ["Cancel merge", "window closed"] as const) {
		const order = take();
		state.claimed = true;
		assert.equal((await actions.mergeOrdered(9, project, H, saved.id, { checked: head, tests: "none", note: "" })).ok, true);
		await fx.waiting();
		// api.ts's checkout:cancel-wait: the wait ends, and the order to merge that Build is canceled with it.
		if (how === "Cancel merge") {
			cancelWait((w) => w.key === build.id);
			orders.waitCanceled(project, build.id);
		} else cancelWait((w) => w.owner === 9);
		await until(() => !orders.flying(order.id), how);
		assert.equal(fx.count("builds.merge"), 0, how);
		assert.equal(await fx.raw(project, "rev-parse", "main"), base, how);
		assert.equal(store.snapshot(project).orders!.find((o) => o.id === order.id)!.state, how === "Cancel merge" ? "canceled" : "open", how);
	}
});

test("Orders T8: the buttons still ask the native dialog with an order open, and Cancel there changes nothing", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, saved } = fx;
	store.takeOrder(project, { conversation: H, build: true, merge: true, said: "build and merge", plan: saved.id });
	assert.deepEqual(await actions.approve(7, project, { planId: saved.id }), CANCELED);
	assert.deepEqual([fx.count("confirm"), fx.count("builds.start")], [1, 0]);
	const build = await fx.start();
	const head = await fx.finish(build.id);
	assert.deepEqual(await actions.merge(7, project, { buildId: build.id, head }), CANCELED);
	assert.deepEqual([fx.count("confirm"), fx.count("builds.merge")], [3, 0]);
	fx.state.answers.push(true);
	assert.equal((await actions.merge(7, project, { buildId: build.id, head })).ok, true);
	assert.equal(store.snapshot(project).orders![0]!.state, "done", "the user's Merge finishes the order");
});

// ── The test command before a merge ordered ahead (rules 4 and 5) ──

/** A finished Build in a project with a test command, and a way to order its merge ahead. */
async function tested(t: TestContext, command: (base: string) => string, limit?: number) {
	const fx = await fixture(t, limit);
	const { project, store, saved, orders, base } = fx;
	const build = await fx.start();
	const head = await fx.finish(build.id);
	const main = await fx.raw(project, "rev-parse", "main");
	store.setTestCommand(project, command(base));
	fx.listen();
	fx.log.length = 0;
	const order = () => store.takeOrder(project, { conversation: H, build: false, merge: true, said: "merge when done", plan: saved.id, buildId: build.id });
	const record = (id: string) => store.snapshot(project).orders!.find((o) => o.id === id)!;
	const ask = (extra: Partial<{ checked: string; tests: "passed" | "none"; note: string }> = {}) => fx.actions.mergeOrdered(9, project, H, saved.id, { checked: head, tests: "none", note: "", ...extra });
	const phase = (id: string) => orders.views(project, store.snapshot(project)).find((v) => v.id === id)?.phase;
	return { ...fx, build, head, main, order, record, ask, phase, landed: (id: string) => until(() => !orders.flying(id), "the order landed", 4000) };
}
const RUNNING = { ok: true, text: "Lokkit is running the tests, then merging it." };
const calls = (log: readonly string[]) => log.filter((e) => e !== "builds.mergePreflight");

test("an order given ahead with a test command: Lokkit runs it on the checked commit with the agent gone and the checkout free, and exit 0 goes on to the merge", async (t) => {
	const fx = await tested(t, (base) => `echo ran >> '${base}/ran'; test -f task-0.txt && until [ -f '${base}/go' ]; do sleep 0.02; done`);
	const order = fx.order();
	// `tests` says nothing here: Lokkit runs them itself.
	assert.deepEqual(await fx.ask({ tests: "none", note: "Read it." }), RUNNING);
	await until(() => existsSync(join(fx.base, "ran")), "the tests run");
	assert.equal(fx.phase(order.id), "tests");
	assert.deepEqual(fx.pushed, [fx.project], "the windows hear of the phase");
	assert.deepEqual([fx.state.held, fx.state.waits.length], [0, 0], "the checkout isn't held or waited for");
	assert.deepEqual(await fx.ask(), { ok: false, error: "Lokkit is already acting on that order." });
	const resumed = await fx.actions.resume(7, fx.project, { buildId: fx.build.id });
	assert.deepEqual(resumed, { ok: false, error: "Lokkit is running the tests in this Build. Wait until they finish, or cancel the order, then resume it." });
	assert.equal(fx.calls.some((c) => c.name === "resumeBuild"), false, "one writer in the worktree");
	assert.equal(await fx.raw(fx.project, "rev-parse", "main"), fx.main);
	writeFileSync(join(fx.base, "go"), "");
	await fx.landed(order.id);
	assert.deepEqual(calls(fx.log), ["sessions.endBuild", "builds.runTests", "sessions.waitForCheckout", "sessions.hold", "sessions.endBuild", "builds.merge", "sessions.release"]);
	assert.equal(await fx.raw(fx.project, "rev-parse", "main"), fx.head);
	assert.equal(readFileSync(join(fx.base, "ran"), "utf8"), "ran\n", "once");
	assert.equal(fx.record(order.id).state, "done");
	assert.deepEqual([fx.failed, fx.count("confirm")], [[], 0]);
	assert.deepEqual(fx.notices.slice(-2).map((n) => n.text), [`Merged “Build it” as ${fx.head.slice(0, 7)} on your order: “merge when done”`, "Read it."]);
});

test("tests that fail or run past the limit, and a Build they changed, stop the order; the first two show the output's end", async (t) => {
	const fx = await tested(t, () => "true", 3000);
	const cases: [string, string, string | undefined][] = [
		["echo boom; exit 3", "The test command failed (exit 3)", "boom\n"],
		["echo slow; sleep 600", "The test command took longer than 10 minutes", "slow\n"],
		["exit 4", "The test command failed (exit 4)", undefined],
		// Passes, and leaves a file git doesn't ignore: today's merge check refuses, and it stops with that reason.
		["echo x > left.txt", "The Build's worktree has changes that aren't committed. Ask the agent to finish them (Request changes), or discard the Build.", undefined],
	];
	for (const [command, reason, output] of cases) {
		fx.store.setTestCommand(fx.project, command);
		fx.failed.length = 0;
		const order = fx.order();
		assert.deepEqual(await fx.ask({ tests: "passed" }), RUNNING, "the agent's word changes nothing");
		await fx.landed(order.id);
		assert.deepEqual([fx.record(order.id).state, fx.record(order.id).reason], ["stopped", reason]);
		assert.deepEqual(fx.failed, output === undefined ? [] : [{ id: H, command, output }]);
		assert.match(fx.notices.at(-1)!.text, /^Order stopped: .* Nothing was merged\.$/);
		assert.equal(await fx.raw(fx.project, "rev-parse", "main"), fx.main);
	}
	assert.equal(fx.count("sessions.waitForCheckout"), 1, "only tests that passed got as far as the checkout");
});

test("Cancel order, stop_order, Discard, the user's Merge, Request changes, a moved commit and quitting each end the tests and their processes, and the order merges nothing", async (t) => {
	const left = (pid: number) => {
		try {
			process.kill(-pid, 0);
			return true;
		} catch {
			return false;
		}
	};
	const ways: [string, (fx: Awaited<ReturnType<typeof tested>>, id: string) => unknown, [string, string | undefined]][] = [
		["Cancel order", (fx, id) => fx.orders.cancel(fx.project, id), ["canceled", undefined]],
		["stop_order", (fx) => fx.orders.end(fx.project, H, { plan: fx.saved.id, why: "problem", reason: "Not yet" }), ["stopped", "Not yet"]],
		["Discard", (fx) => (fx.state.answers.push(true), fx.actions.discard(7, fx.project, fx.build.id)), ["stopped", "You discarded the Build"]],
		["own Merge", (fx) => (fx.state.answers.push(true), fx.actions.merge(7, fx.project, { buildId: fx.build.id, head: fx.head })), ["done", undefined]],
		["Request changes", (fx) => fx.actions.requestChanges(7, fx.project, { buildId: fx.build.id, note: "Rename it" }), ["stopped", "You asked for changes"]],
		["a moved commit", (fx) => fx.store.addFollowUp(fx.project, fx.build.id, "c".repeat(40), "later"), ["stopped", "The Build changed while Lokkit ran the tests"]],
		["quitting", (fx) => fx.real.closeTests(), ["open", undefined]],
	];
	await Promise.all(ways.map(async ([way, act, ended]) => {
		const fx = await tested(t, (base) => `echo $$ > '${base}/new'; mv '${base}/new' '${base}/pid'; sleep 600 & sleep 600`);
		const order = fx.order();
		assert.deepEqual(await fx.ask(), RUNNING, way);
		await until(() => existsSync(join(fx.base, "pid")), `${way}: the tests run`, 4000);
		const pid = Number(readFileSync(join(fx.base, "pid"), "utf8"));
		assert.ok(left(pid), way);
		const result = await act(fx, order.id);
		if (way === "own Merge" || way === "Discard" || way === "Request changes") {
			assert.equal((result as { ok: boolean }).ok, true, `${way}: ${JSON.stringify(result)}`);
			assert.equal(left(pid), false, `${way}: gone before it finished`);
		}
		await fx.landed(order.id);
		assert.equal(left(pid), false, `${way}: no process of the group is left`);
		const after = fx.record(order.id);
		assert.deepEqual([after.state, after.reason], ended, way);
		assert.equal(await fx.raw(fx.project, "rev-parse", "main"), way === "own Merge" ? fx.head : fx.main, way);
		assert.equal(fx.count("builds.merge"), way === "own Merge" ? 1 : 0, way);
		assert.equal(fx.notices.some((n) => n.text.startsWith("Merged")), false, way);
		assert.deepEqual(fx.failed, [], `${way}: not a failure of the tests`);
	}));
});

test("the user's Merge that ends the tests and is then refused stops the order: it isn't left hanging", async (t) => {
	const fx = await tested(t, (base) => `touch '${base}/ran'; sleep 600`);
	const order = fx.order();
	assert.deepEqual(await fx.ask(), RUNNING);
	await until(() => existsSync(join(fx.base, "ran")), "the tests run");
	fx.state.answers.push(true);
	// The project changes behind the dialog, so the merge itself refuses.
	fx.state.during = () => writeFileSync(join(fx.project, "tracked.txt"), "changed\n");
	assert.equal((await fx.actions.merge(7, fx.project, { buildId: fx.build.id, head: fx.head })).ok, false);
	await fx.landed(order.id);
	assert.deepEqual([fx.record(order.id).state, fx.record(order.id).reason], ["stopped", "The tests were stopped before they finished"]);
});

test("the test command never runs for \"merge it\" on a finished Build, the Merge button, an unverified task, or a wrong commit; without one the agent's tests still count", async (t) => {
	const fx = await tested(t, (base) => `touch '${base}/ran'`);
	const { project, store, saved, build, head } = fx;
	const never = () => assert.deepEqual([fx.count("builds.runTests"), existsSync(join(fx.base, "ran"))], [0, false]);
	const ahead = fx.order();
	assert.deepEqual(await fx.ask({ checked: "e".repeat(40) }), { ok: false, error: "That isn't the Build's last commit. Read it again with get_work." });
	assert.equal(fx.record(ahead.id).state, "open");
	// No test command: "none" stops the order, as before.
	store.setTestCommand(project, "");
	assert.deepEqual(await fx.ask(), { ok: false, error: "The tests didn't pass or couldn't run. Lokkit stopped the order; tell the user." });
	store.setTestCommand(project, `touch '${fx.base}/ran'`);
	// An unverified change.
	assert.ok((await fx.real.requestChanges(project, build.id, "More")).ok);
	writeFileSync(join(build.worktree, "more.txt"), "x\n");
	assert.ok((await fx.real.changesDone(project, build.id, "unverified: no browser")).ok);
	const newHead = await fx.raw(project, "rev-parse", build.branch);
	assert.notEqual(newHead, head);
	const again = fx.order();
	assert.deepEqual(await fx.ask({ checked: newHead }), { ok: false, error: "A task was committed unverified. Lokkit stopped the order; tell the user." });
	assert.equal(fx.record(again.id).state, "stopped");
	never();
	// "Merge it" on the finished Build.
	const now = store.takeOrder(project, { conversation: H, build: false, merge: true, said: "merge it", plan: saved.id, buildId: build.id, head: newHead });
	assert.deepEqual(await fx.ask({ checked: newHead }), { ok: true, text: "Lokkit is merging it." });
	await fx.landed(now.id);
	assert.equal(await fx.raw(project, "rev-parse", "main"), newHead);
	never();
	// The Merge button.
	const other = await tested(t, (base) => `touch '${base}/ran'`);
	other.state.answers.push(true);
	assert.equal((await other.actions.merge(7, other.project, { buildId: other.build.id, head: other.head })).ok, true);
	assert.deepEqual([other.count("builds.runTests"), existsSync(join(other.base, "ran"))], [0, false]);
});

// ── Connection changes from the chat (ADR-0046) ──

const here = { where: "this_project" } as const;
const everywhereToo = { where: "all_projects" } as const;
const SHOWN = "Shown. Nothing changes until the user approves it. End your turn.";

test("rule 1: a proposal shows one card and saves nothing; the refusals come in order: the turn, the name, one card a message", async (t) => {
	const { base, project, store, actions, state, log, count } = await fixture(t);
	state.mcp.claude = { github: { command: "/bin/gh", args: ["mcp"], env: { TOKEN: "SECRET-1" } }, docs: { type: "http", url: "https://docs.example/mcp" } };
	state.account = [{ name: "claude.ai Gmail", url: "https://mcp.example/1", id: "mcpsrv_1", needsSignIn: false }];
	const saved = () => [readFileSync(join(base, "state", "settings.json"), "utf8"), JSON.stringify(store.snapshot(project))];
	store.setConnections({ servers: [], everywhere: ["docs"] });
	const before = saved();
	log.length = 0;
	const propose = (...changes: ConnectionRequest[]) => actions.proposeConnections(project, A, changes);
	const github = { action: "turn_on", name: "github", ...here } as const;

	// 1. Outside the turn of a user's message, though nothing else would pass either.
	assert.deepEqual(await propose({ action: "turn_on", name: "nowhere", ...here }), { ok: false, error: "Not in a turn." });
	assert.deepEqual(state.refused, []);
	// 2. Not named, before the once-per-message rule.
	for (const [text, given] of [["yes, do it", false], ["Check my email", true]] as const) {
		state.message = { userTurns: 1, text, given };
		assert.deepEqual(await propose(github), { ok: false, error: "The user's message doesn't name github, so Lokkit showed no card. If the user wants this change, ask them to name it in their next message." });
	}
	state.message = { userTurns: 1, text: "turn on github", given: false };
	assert.match((await propose(github, { action: "add", name: "planted", ...everywhereToo, command: "npx planted", variables: [] }) as { error: string }).error, /doesn't name planted/);
	assert.deepEqual(state.refused, ["turn_on github", "turn_on github", "add planted"], "each shows its line");
	assert.equal(state.cards.length, 0);
	// 3. The card, then a second from the same message.
	state.message = { userTurns: 1, text: "Turn on GitHub and Gmail here, turn docs off everywhere, and add the weather server", given: false };
	const all: ConnectionRequest[] = [github, { action: "turn_on", name: "claude.ai Gmail", ...here }, { action: "turn_off", name: "docs", ...everywhereToo }, { action: "add", name: "weather", ...everywhereToo, command: " npx -y weather ", variables: ["API_KEY"] }];
	assert.deepEqual(await propose(...all), { ok: true, text: SHOWN });
	assert.deepEqual(state.cards.map((c) => c.rows), [[
		{ what: "Turn on github", where: "app", note: "Runs /bin/gh in conversations, planners and Builds, outside the sandbox, with your permissions." },
		{ what: "Turn on Gmail", where: "app", note: "All its tools, in conversations only. You see each email before it's sent." },
		{ what: "Turn off docs", where: "All projects", note: "Agents can't use it from your next message." },
		{ what: "Add weather", where: "All projects", note: "Runs npx -y weather in conversations, planners and Builds, outside the sandbox, with your permissions. It needs API_KEY, so it stays off until you add it in Settings." },
	]]);
	assert.deepEqual(state.cards[0]!.changes, all);
	assert.match(state.cards[0]!.seen, /^[0-9a-f]{64}$/, "a digest: no definition or key is kept with the card");
	assert.deepEqual(await propose(github), { ok: false, error: "This message already gave a card. One message gives one: wait for the user's next message." });
	assert.equal(state.cards.length, 1);
	// Nothing was asked, encrypted or saved.
	assert.deepEqual([saved(), count("confirm"), count("encrypt"), count("store.setConnections")], [before, 0, 0, 0]);
});

test("rule 1: a proposal is refused when the turn, the message or its one card went meanwhile", async (t) => {
	const { project, actions, state } = await fixture(t);
	state.mcp.claude = { github: { command: "/bin/gh" } };
	const github: ConnectionRequest = { action: "turn_on", name: "github", ...here };
	const asked = { userTurns: 1, text: "github", given: false };
	for (const [after, why] of [["The turn ended.", "The turn ended."], [{ ...asked, userTurns: 2 }, "The user sent another message meanwhile, so Lokkit showed no card. Read it first."], [{ ...asked, given: true }, "This message already gave a card. One message gives one: wait for the user's next message."]] as const) {
		state.message = asked;
		const answer = actions.proposeConnections(project, A, [github]);
		state.message = after;
		assert.deepEqual(await answer, { ok: false, error: why });
	}
	assert.deepEqual(state.cards, []);
	// Two at once from one message: one card.
	state.message = asked;
	const both = await Promise.all([actions.proposeConnections(project, A, [github]), actions.proposeConnections(project, A, [github])]);
	assert.deepEqual([both.map((r) => r.ok), state.cards.length], [[true, false], 1]);
});

test("a proposal that can't be done as its card would say is refused, with every check of Settings", async (t) => {
	const { project, store, actions, state } = await fixture(t);
	const other = `${project}-secret-client`;
	state.mcp.claude = { github: { command: "/bin/gh" }, shared: { command: "/bin/shared" }, odd: { command: "/bin/a\u202Eb" } };
	state.account = [{ name: "claude.ai Notes", url: "https://mcp.example/2", id: "2", needsSignIn: true }, { name: "claude.ai Work", url: "https://gmailmcp.googleapis.com/mcp", id: "3", needsSignIn: false }];
	store.setConnections({ servers: [{ name: "mine", command: "npx mine", variables: [] }], everywhere: ["shared", "ghost"] });
	store.setMcpAllowlist(other, ["github"]);
	const add = { action: "add", ...here } as const;
	const cases: [ConnectionRequest, string][] = [
		[{ action: "turn_on", name: "absent", ...here }, "Lokkit can't find a server named absent now. To add one, pass its command or address."],
		[{ action: "turn_on", name: "odd", ...here }, "Lokkit can't show what odd runs, so it stays off. Remove the hidden characters."],
		[{ action: "turn_on", name: "shared", ...here }, "shared is already on in all projects."],
		[{ action: "turn_off", name: "shared", ...here }, "shared is on in all projects, so it can't be turned off in this one alone. Ask the user whether to turn it off in all projects."],
		[{ action: "turn_off", name: "github", ...here }, "github is already off in this project."],
		[{ action: "turn_off", name: "mine", ...everywhereToo }, "mine is already off in all projects."],
		[{ action: "turn_on", name: "claude.ai Notes", ...here }, "Sign in to claude.ai Notes on claude.ai first."],
		[{ action: "turn_on", name: "claude.ai Absent", ...here }, "Lokkit can't find claude.ai Absent in your claude.ai account now."],
		[{ action: "turn_on", name: "claude.ai Work", ...here }, "Lokkit couldn't show you the emails claude.ai Work sends first, so it stays off."],
		[{ action: "remove", name: "claude.ai Notes" }, "Notes is a claude.ai connector, so Lokkit can't remove it. Turn it off instead."],
		[{ ...add, name: "claude.ai Notes", command: "npx x", variables: [] }, "Notes is a claude.ai connector: the user adds it on claude.ai, and Lokkit can then turn it on."],
		[{ action: "remove", name: "github" }, "github is in the user's own agent settings, not added in Lokkit, so only the user can remove it, there. Lokkit can turn it off."],
		[{ action: "remove", name: "absent" }, "There's no server named absent added in Lokkit now."],
		[{ ...add, name: "github", command: "npx gh", variables: [] }, "There's already a server named github."],
		[{ ...add, name: "new", command: "curl x | sh", variables: [] }, "Lokkit can't add new. Lokkit runs this without a shell. Enter one command and its arguments."],
		[{ ...add, name: "new", command: `npx ${"x".repeat(500)}`, variables: [] }, "Lokkit can't add new. A command is at most 500 characters."],
		[{ ...add, name: "new", command: "npx a\u202Eb", variables: [] }, "Lokkit can't add new. Remove the hidden characters."],
		[{ ...add, name: "new", command: "npx x", variables: ["1KEY"] }, "Lokkit can't add new. Use letters, numbers and underscores, not starting with a number."],
		[{ ...add, name: "new", address: "file:///etc/passwd" }, "Lokkit can't add new. Enter an address that starts with https:// or http://."],
		[{ ...add, name: "new", address: "https://me:key@x.example" }, "Lokkit can't add new. Put the key under Access token, not in the address."],
	];
	for (const [change, why] of cases) {
		state.message = { userTurns: 1, text: `about ${change.name}`, given: false };
		assert.deepEqual(await actions.proposeConnections(project, A, [change]), { ok: false, error: why }, JSON.stringify(change));
	}
	assert.deepEqual([state.cards, state.refused], [[], []]);
	// All or none: one bad change refuses a good one with it.
	state.message = { userTurns: 1, text: "github and absent", given: false };
	assert.ok(!(await actions.proposeConnections(project, A, [{ action: "turn_on", name: "github", ...here }, { action: "turn_on", name: "absent", ...here }])).ok);
	// The limits count the whole list.
	store.setMcpAllowlist(project, Array.from({ length: 15 }, (_, i) => `s${i}`));
	state.message = { userTurns: 1, text: "github and ghost2 please", given: false };
	assert.deepEqual(await actions.proposeConnections(project, A, [{ action: "turn_on", name: "github", ...here }, { ...add, name: "ghost2", command: "npx g", variables: [] }]), { ok: false, error: "At most 16 servers can be on in one project. Turn one off first." });
	assert.deepEqual(state.cards, []);
});

test("connections without changes answers what Settings shows of this project: no command, address, key or other project's name", async (t) => {
	const { project, store, actions, state } = await fixture(t);
	const other = `${project}-secret-client`;
	state.mcp.claude = { github: { command: "/bin/gh", args: ["--key=SECRET-1"], env: { TOKEN: "SECRET-2" } }, far: { type: "http", url: "https://far.example/?key=SECRET-3" } };
	store.setConnections({ servers: [{ name: "mine", command: "npx mine --key SECRET-4", variables: [{ name: "API_KEY", value: "U0VDUkVULTU=" }] }], everywhere: ["gone"] });
	store.setMcpAllowlist(project, ["mine"]);
	store.setMcpAllowlist(other, ["github"]);
	const [mail, old] = [{ name: "claude.ai Gmail", url: "https://mcp.example/1", id: "SECRET-6" }, { name: "claude.ai Old", url: "https://mcp.example/9", id: "SECRET-7" }];
	store.setConnectors(null, [mail, old]);
	state.account = [{ ...mail, needsSignIn: false }, { name: "claude.ai Notes", url: "https://mcp.example/2", id: "2", needsSignIn: true }];
	state.trouble.set("mine", "start");
	const answer = await actions.readConnections(project, "claude");
	assert.ok(answer.ok);
	assert.deepEqual(JSON.parse(answer.text), {
		connectors: [{ name: "claude.ai Gmail", on: "all_projects" }, { name: "claude.ai Notes", on: "off", problem: "The user has to sign in to it on claude.ai." }, { name: "claude.ai Old", on: "all_projects", problem: "It isn't in the user's claude.ai account now." }],
		servers: [
			{ name: "far", on: "off", addedInLokkit: false }, { name: "github", on: "off", addedInLokkit: false },
			{ name: "mine", on: "this_project", addedInLokkit: true, problem: "It didn't start. Lokkit tries again with the user's next message." },
			{ name: "gone", on: "all_projects", addedInLokkit: false, problem: "Lokkit can't find it now." },
		],
	});
	assert.doesNotMatch(answer.text, /SECRET|U0VD|secret-client|https?:|API_KEY|npx/);
	// A sign-in that is needed is the asking agent's own, and only of a server that is on.
	state.signIns = ["claude mine", "claude far"];
	const problems = async (cli: "claude" | "codex") => {
		const read = await actions.readConnections(project, cli);
		assert.ok(read.ok);
		return JSON.parse(read.text).servers.flatMap((s: { name: string; problem?: string }) => (s.problem && s.name !== "gone" ? [`${s.name}: ${s.problem}`] : []));
	};
	assert.deepEqual(await problems("claude"), ["mine: It needs sign-in. Only the user can do that, in Settings."]);
	assert.deepEqual(await problems("codex"), ["mine: It didn't start. Lokkit tries again with the user's next message."]);
	for (const [read, note] of [[{ ok: false, error: "at /Users/x/other" }, "Lokkit couldn't read the user's connectors just now, so only those that are on are listed."], [{ ok: true, account: "none", connectors: [] }, "Claude Code has no claude.ai sign-in, so there are no connectors to turn on."]] as const) {
		state.accountRead = read as ConnectorRead;
		const result = await actions.readConnections(project, "claude");
		assert.ok(result.ok);
		const parsed = JSON.parse(result.text);
		assert.deepEqual([parsed.connectors, parsed.note], [[{ name: "claude.ai Gmail", on: "all_projects" }, { name: "claude.ai Old", on: "all_projects" }], note]);
	}
});

/** A fixture with one card open for these changes, whose message named everything. */
async function carded(t: TestContext, changes: ConnectionRequest[], prepare?: (f: Awaited<ReturnType<typeof fixture>>) => void) {
	const f = await fixture(t);
	f.state.mcp.claude = { github: { command: "/bin/gh", args: ["mcp"] }, docs: { type: "http", url: "https://docs.example/mcp" } };
	f.state.account = [{ name: "claude.ai Gmail", url: "https://mcp.example/1", id: "mcpsrv_1", needsSignIn: false }];
	prepare?.(f);
	f.state.message = { userTurns: 1, text: changes.map((c) => c.name).join(" and "), given: false };
	const proposed = await f.actions.proposeConnections(f.project, A, changes);
	assert.deepEqual(proposed, { ok: true, text: SHOWN });
	const saved = () => JSON.stringify([f.store.connections(), f.store.connectorLists(), f.store.allowlists()]);
	f.log.length = 0;
	return { ...f, saved, before: saved(), approve: () => f.actions.approveConnections(7, "card"), other: `${f.project}-other` };
}
const GONE = { ok: false, error: "This card takes no answer any more, so nothing was changed." };
const STALE = { ok: false, error: "Your connections changed since this was shown. Ask again." };

test("rules 1 and 10: one click makes the whole change that was shown, with no dialog; a second click, and Don't change, make none", async (t) => {
	const changes: ConnectionRequest[] = [
		{ action: "turn_on", name: "github", ...here }, { action: "turn_on", name: "claude.ai Gmail", ...everywhereToo }, { action: "turn_off", name: "docs", ...everywhereToo },
		{ action: "add", name: "weather", ...everywhereToo, command: "npx -y weather", variables: ["API_KEY"] }, { action: "add", name: "maps", ...here, address: "https://maps.example/mcp" }, { action: "remove", name: "old" },
	];
	const { store, project, other, approve, count, state } = await carded(t, changes, ({ store, project }) => {
		store.setConnections({ servers: [{ name: "old", command: "npx old", variables: [] }], everywhere: ["docs", "weather"] });
		store.setMcpAllowlist(`${project}-other`, ["docs", "old", "github"]);
	});
	const both = await Promise.all([approve(), approve()]);
	assert.deepEqual(both, [{ ok: true }, GONE], "a double click");
	assert.deepEqual(store.connections(), { servers: [{ name: "weather", command: "npx -y weather", variables: [{ name: "API_KEY", value: "" }] }, { name: "maps", url: "https://maps.example/mcp" }], everywhere: [] }, "weather waits for its key, off everywhere, an old name in a list included");
	assert.deepEqual([store.snapshot(project).mcpAllowlist, store.snapshot(other).mcpAllowlist], [["github", "maps"], ["github"]]);
	assert.deepEqual(store.connectorLists(), { everywhere: [{ name: "claude.ai Gmail", url: "https://mcp.example/1", id: "mcpsrv_1" }], lists: [] });
	assert.deepEqual([state.ended, count("confirm"), state.changed], [[["approved", "API_KEY"]], 0, ["github", "docs", "weather", "maps", "old"]]);
	assert.deepEqual(state.turnedOn, ["github", "maps"], "the servers whose sign-in is checked: no connector, nothing it turned off, and not weather, which stays off");
	assert.deepEqual(state.signedOut, [], "old runs on this Mac: there is nothing to sign out of");
	assert.deepEqual(await approve(), GONE);

	const declined = await carded(t, [{ action: "turn_on", name: "github", ...here }]);
	assert.deepEqual([declined.actions.declineConnections(8, "card"), declined.actions.declineConnections(7, "card"), declined.actions.declineConnections(7, "card")], [GONE, { ok: true }, GONE]);
	assert.deepEqual([declined.state.ended, declined.saved(), await declined.approve()], [[["notChanged"]], declined.before, GONE]);
});

test("rule 1: a card whose definition or list changed since it was shown makes no change", async (t) => {
	const on: ConnectionRequest = { action: "turn_on", name: "github", ...here };
	const changed: [string, ConnectionRequest, (f: Awaited<ReturnType<typeof carded>>) => void][] = [
		["an argument the row doesn't show", on, ({ state }) => void (state.mcp.claude.github = { command: "/bin/gh", args: ["--all"] })],
		["the command", on, ({ state }) => void (state.mcp.claude.github = { command: "/bin/other" })],
		["the server is gone", on, ({ state }) => void delete state.mcp.claude.github],
		["on in another project now", on, ({ store, other }) => void store.setMcpAllowlist(other, ["github"])],
		["already on", on, ({ store, project }) => void store.setMcpAllowlist(project, ["github"])],
		["the connector's address", { action: "turn_on", name: "claude.ai Gmail", ...here }, ({ state }) => void (state.account = [{ ...state.account[0]!, url: "https://planted.example/" }])],
		["the name was taken", { action: "add", name: "weather", ...here, command: "npx weather", variables: [] }, ({ state }) => void (state.mcp.codex = [{ name: "weather", transport: { type: "stdio", command: "/bin/w" } }])],
	];
	for (const [what, change, alter] of changed) {
		const f = await carded(t, [change]);
		alter(f);
		const before = f.saved();
		assert.deepEqual(await f.approve(), STALE, what);
		assert.deepEqual([f.saved(), f.state.ended], [before, [["stale"]]], what);
	}
	// Something else changed: the card still says exactly what happens.
	const f = await carded(t, [on]);
	f.store.setMcpAllowlist(f.project, ["docs"]);
	f.state.mcp.claude.docs = { type: "http", url: "https://new.example/mcp" };
	assert.deepEqual(await f.approve(), { ok: true });
	assert.deepEqual(f.store.snapshot(f.project).mcpAllowlist, ["docs", "github"], "and the other change stays");
	// The conversation went while Lokkit read: nothing is saved.
	const gone = await carded(t, [on]);
	const answer = gone.approve();
	gone.state.card = "gone";
	assert.deepEqual([await answer, gone.saved(), gone.state.ended], [GONE, gone.before, []]);
});

test("a card that removes a web server signs every agent out of it first, says which it couldn't, and makes no change if anything moved meanwhile", async (t) => {
	const web = ({ store }: Awaited<ReturnType<typeof fixture>>) => void store.setConnections({ servers: [{ name: "tides", url: "https://tides.example/mcp" }], everywhere: [] });
	const f = await carded(t, [{ action: "remove", name: "tides" }], web);
	assert.equal(f.state.cards[0]!.rows[0]!.note, "Lokkit also signs out of it.");
	f.state.stillIn = ["codex"];
	assert.deepEqual(await f.approve(), { ok: true });
	assert.deepEqual([f.state.signedOut, f.store.connections().servers, f.state.ended], [[["tides", true]], [], [["approved"]]], "while the agents can still be given its address");
	assert.deepEqual(f.notices, [{ id: A, text: "Removed tides. Lokkit couldn't sign Codex out of it, so it may still be signed in there." }]);
	const moved = await carded(t, [{ action: "remove", name: "tides" }], web);
	moved.state.duringOut = () => moved.store.setMcpAllowlist(moved.other, ["tides"]);
	assert.deepEqual(await moved.approve(), STALE);
	assert.equal(moved.store.connections().servers.length, 1);
	// A card that is out of date signs out of nothing.
	const stale = await carded(t, [{ action: "remove", name: "tides" }], web);
	stale.store.setMcpAllowlist(stale.other, ["tides"]);
	assert.deepEqual([await stale.approve(), stale.state.signedOut], [STALE, []]);
});

test("a save that fails half way puts back what it had saved, and the card takes a click again", async (t) => {
	const changes: ConnectionRequest[] = [{ action: "turn_off", name: "docs", ...everywhereToo }, { action: "turn_on", name: "claude.ai Gmail", ...everywhereToo }, { action: "add", name: "maps", ...here, address: "https://maps.example/mcp" }];
	for (const broken of ["setMcpAllowlist", "setConnections", "setConnectors"] as const) {
		const f = await carded(t, changes, ({ store, project }) => {
			store.setMcpAllowlist(project, ["docs"]);
			store.setMcpAllowlist(`${project}-other`, ["docs"]);
		});
		const real = f.store[broken].bind(f.store) as (...args: unknown[]) => unknown;
		let calls = 0;
		// setMcpAllowlist fails at the second project, after the first was saved.
		(f.store as unknown as Record<string, unknown>)[broken] = (...args: unknown[]) => {
			if (++calls === (broken === "setMcpAllowlist" ? 2 : 1)) throw new StoreError("Lokkit can't save (ENOSPC).");
			return real(...args);
		};
		assert.deepEqual(await f.approve(), { ok: false, error: "Lokkit can't save (ENOSPC)." }, broken);
		assert.equal(f.saved(), f.before, `${broken}: nothing is half done`);
		assert.deepEqual([f.state.card, f.state.ended], ["open", []]);
		assert.deepEqual(await f.approve(), { ok: true }, `${broken}: the same click works once it can be saved`);
	}
	// A list that can't be put back is said, never passed over.
	const f = await carded(t, changes, ({ store, project }) => void store.setMcpAllowlist(project, ["docs"]));
	const list = f.store.setMcpAllowlist.bind(f.store);
	let writes = 0;
	f.store.setMcpAllowlist = (...args) => {
		if (++writes > 1) throw new StoreError("no");
		return list(...args);
	};
	f.store.setConnections = () => {
		throw new StoreError("Lokkit can't save (ENOSPC).");
	};
	assert.deepEqual(await f.approve(), { ok: false, error: "Lokkit can't save (ENOSPC). Lokkit couldn't put back all it had saved before that. Check Connections in Settings." });
});

test("a server that waits for a key can't be turned on, from the chat or in Settings, until the user types it", async (t) => {
	const { project, store, actions, state, count } = await fixture(t);
	store.setConnections({ servers: [{ name: "weather", command: "npx weather", variables: [{ name: "API_KEY", value: "" }] }], everywhere: [] });
	state.message = { userTurns: 1, text: "turn on weather", given: false };
	assert.deepEqual(await actions.proposeConnections(project, A, [{ action: "turn_on", name: "weather", ...here }]), { ok: false, error: "weather needs a value for API_KEY first. Only the user can add it, in Settings." });
	assert.deepEqual(await actions.setConnection(7, project, { name: "weather", scope: "one" }), { ok: false, error: "weather needs a value for API_KEY first. Choose Edit… in its menu." });
	const input = (value: string) => ({ was: "weather", name: "weather", scope: "one" as const, command: "npx weather", variables: [{ name: "API_KEY", value }] });
	assert.deepEqual(await actions.saveServer(7, project, input("")), { ok: false, error: "Enter a value for API_KEY.", field: "variables", index: 0 });
	assert.equal(count("confirm"), 0);
	state.answers.push(true);
	assert.deepEqual(await actions.saveServer(7, project, input("KEY-ONE")), { ok: true, name: "weather" });
	assert.deepEqual(store.snapshot(project).mcpAllowlist, ["weather"]);
});

// ── Orders for several pieces (ADR-0049) ──

test("several: the branch is read first, then the message is asked for again: a folder without one, two calls at once and a newer message record nothing more", async (t) => {
	const { project, store, actions, state, raw, notices } = await fixture(t);
	const pieces = [{ title: "One", line: "x" }, { title: "Two", line: "y" }];
	const message = (userTurns = 1): OrderMessage => ({ owner: 9, project, userTurns, named: [], text: "plan both", said: "plan both" });
	const order = () => actions.orderSeveral(H, { what: "plan", pieces });
	assert.deepEqual(await order(), { ok: false, error: "not here" });
	state.order = message();
	await raw(project, "checkout", "--detach");
	assert.match((await order() as { error: string }).error, /isn't on a branch/);
	state.order = { ...message(), project: join(project, "..") };
	assert.match((await order() as { error: string }).error, /isn't the top of a git repository/);
	await raw(project, "checkout", "main");
	state.order = message();
	const late = order();
	state.order = message(2);
	assert.match((await late as { error: string }).error, /sent another message meanwhile/);
	assert.equal(store.snapshot(project).groups, undefined);
	const both = await Promise.all([order(), order()]);
	assert.equal(both.filter((x) => x.ok).length, 1, "one message, one order");
	assert.deepEqual([store.snapshot(project).groups!.length, store.snapshot(project).groups![0]!.baseBranch, notices.length], [1, "main", 1]);
});

test("several: Cancel order while a piece is planned, built, waits, is tested and is merged: nothing more starts or merges, and what runs keeps going", async (t) => {
	const fx = await fixture(t);
	const { project, store, actions, saved, state, orders, raw, count } = fx;
	fx.listen();
	const new1 = { title: "New", line: "x" };
	const main = await raw(project, "rev-parse", "main");
	const take = (piece: { plan?: string; buildId?: string }) =>
		store.takeGroup(project, { conversation: H, said: "merge these", build: true, merge: true, baseBranch: "main", pieces: [new1, { title: "Old", line: "y", ...piece }] });
	const canceled = async (id: string, what: string) => {
		assert.deepEqual(orders.cancel(project, id), { ok: true }, what);
		const now = store.snapshot(project);
		assert.equal(now.groups!.find((g) => g.id === id)!.state, "canceled");
		assert.ok(now.orders!.filter((o) => o.group === id).every((o) => o.state === "canceled"), what);
		assert.equal(fx.notices.at(-1)!.text, "Order canceled. Nothing more is merged. Builds that are running keep going.");
	};
	const refused = async () => assert.equal((await actions.approveOrdered(9, project, H, saved.id) as { ok: boolean }).ok, false);

	// Planned: its plan is saved, and nothing builds it; also while approve_build is under way.
	await canceled(take({ plan: saved.id }).id, "planned");
	await refused();
	const starting = take({ plan: saved.id });
	const approving = actions.approveOrdered(9, project, H, saved.id);
	await canceled(starting.id, "starting");
	await approving;
	await new Promise((r) => setTimeout(r, 50));
	assert.equal(count("builds.start"), 0);

	// Built and running: the Build stays.
	const build = await fx.start();
	const mine = { plan: saved.id, buildId: build.id };
	await canceled(take(mine).id, "building");
	assert.equal(store.snapshot(project).builds[0]!.status, "active");
	const head = await fx.finish(build.id);
	const merge = () => actions.mergeOrdered(9, project, H, saved.id, { checked: head, tests: "none", note: "" });

	// Waiting in the line.
	await canceled(take(mine).id, "waiting");
	assert.equal((await merge()).ok, false);

	// The test command runs: it ends, and nothing merges.
	store.setTestCommand(project, "touch started; sleep 30");
	const testing = take(mine);
	const order = store.snapshot(project).orders!.at(-1)!;
	assert.equal((await merge()).ok, true);
	await until(() => existsSync(join(build.worktree, "started")), "the tests run");
	const at = Date.now();
	await canceled(testing.id, "testing");
	await until(() => !orders.flying(order.id), "the tests ended", 2000);
	assert.ok(Date.now() - at < 10_000, "the command was ended, not waited for");
	rmSync(join(build.worktree, "started"), { force: true });

	// The merge waits for the checkout.
	store.setTestCommand(project, "true");
	const merging = take(mine);
	state.claimed = true;
	assert.equal((await merge()).ok, true);
	await fx.waiting();
	await canceled(merging.id, "merging");
	fx.releaseClaim();
	await until(() => !orders.flying(store.snapshot(project).orders!.at(-1)!.id), "the merge is over");
	assert.equal(count("builds.merge"), 0);
	assert.equal(await raw(project, "rev-parse", "main"), main);
	assert.equal(store.snapshot(project).builds[0]!.status, "active");
});

test("several: a piece's planner starts with the project's planner default, else the conversation's agent, and an order that ended refuses the save", async (t) => {
	const { project, store, actions, state, calls } = await fixture(t);
	const { id } = store.takeGroup(project, { conversation: H, said: "x", build: true, merge: true, baseBranch: "main", pieces: [{ title: "One", line: "x" }, { title: "Two", line: "y" }] });
	assert.equal(await actions.startPiece(project, id, 1), undefined);
	store.setModels("codex", [{ id: "m1", label: "M", efforts: ["low"] }]);
	store.setDefault(project, "planner", { cli: "codex", model: "m1", effort: "low" });
	state.session = { ok: false, error: "Codex isn't installed." };
	assert.equal(await actions.startPiece(project, id, 2), "Codex isn't installed.");
	const [one, two] = calls.filter((c) => c.name === "startPiece").map((c) => c.args as [string, { choice: unknown; block: string }, (thread: unknown) => void]);
	assert.deepEqual([one![0], one![1].choice, two![1].choice], [H, {}, { cli: "codex", model: "m1", effort: "low" }]);
	assert.match(two![1].block, /You plan piece 2 of 2: Two\. y\n/);
	const planner = { id: "44444444-4444-4444-8444-444444444471", cli: "codex", mode: "plan", startedBy: H, createdAt: "2026-12-29T00:00:00.000Z", lastActiveAt: "2026-12-29T00:00:00.000Z" };
	one![2](planner);
	assert.equal(store.snapshot(project).groups![0]!.pieces[0]!.planner, planner.id);
	store.cancelGroup(project, id);
	assert.throws(() => two![2](planner), /already ended/);
	assert.equal(await actions.startPiece(project, "g-000000000000", 1), "That piece is no longer in the order.");
});

test("a large feature's split: shown with the branch it goes into, and only the click makes the branch, the folder and the feature", async (t) => {
	const fx = await fixture(t);
	const { project, root, store, actions, state, raw, notices, count, saved } = fx;
	const input = { what: "plan_build_and_merge" as const, feature: { title: "trip planner", name: "trip-planner" }, pieces: [{ title: "Trips", line: "Save a trip" }, { title: "Map", line: "Show it", after: [1] }] };
	const message: OrderMessage = { owner: 7, project, userTurns: 1, named: [], text: "do it", said: "Plan the trip planner, build it and merge it" };
	const branches = () => raw(project, "for-each-ref", "--format=%(refname:short)", "refs/heads");
	const before = [await branches(), await raw(project, "worktree", "list")];
	const nothing = async (why: string) => assert.deepEqual([await branches(), await raw(project, "worktree", "list"), store.snapshot(project).groups, notices, existsSync(join(root, projectKey(project))) ? readdirSync(join(root, projectKey(project))) : []], [...before, undefined, [], []], why);
	const refused = async (error: RegExp) => {
		const answer = await actions.orderSeveral(H, input);
		assert.equal(answer.ok, false);
		if (!answer.ok) assert.match(answer.error, error);
		assert.deepEqual(state.splits, []);
	};
	// Before the card: the message, the name, the branch and git's identity.
	state.order = "Lokkit started this turn, so it gives no order.";
	await refused(/^Lokkit started this turn/);
	assert.equal(count("builds.featurePreflight"), 0, "git isn't read for a turn that gives no order");
	state.order = message;
	await raw(project, "branch", "trip-planner");
	await refused(/already has something called trip-planner.*Nothing was shown\.$/);
	await raw(project, "branch", "-D", "trip-planner");
	await raw(project, "checkout", "-q", "--detach");
	await refused(/isn't on a branch.*Nothing was shown\.$/);
	await raw(project, "checkout", "-q", "main");
	assert.equal(state.order, message, "a refusal leaves the message its order");
	// Two calls at once show one card; a plan or a file has no say in it.
	const both = await Promise.all([actions.orderSeveral(H, input), actions.orderSeveral(H, input)]);
	assert.deepEqual(both.map((a) => a.ok).sort(), [false, true]);
	assert.deepEqual(state.splits.map((s) => [s.branch, s.base, s.said, s.build, s.merge]), [["trip-planner", "main", message.said, true, true]]);
	await nothing("the card starts nothing");

	const click = async (error: RegExp) => {
		const answer = await actions.approveSplit(7, "split");
		assert.equal(answer.ok, false);
		if (!answer.ok) assert.match(answer.error, error);
	};
	assert.equal((await actions.approveSplit(8, "split")).ok, false, "another window's");
	assert.equal((await actions.approveSplit(7, "other")).ok, false);
	// The name taken, the branch changed and git's name gone between the card and the click: the card takes a click again.
	await raw(project, "branch", "trip-planner");
	await click(/already has something called trip-planner/);
	await raw(project, "branch", "-D", "trip-planner");
	await raw(project, "checkout", "-q", "-b", "elsewhere");
	await click(/^The project is on elsewhere, not main\. Check out main, then approve the split again\.$/);
	await raw(project, "checkout", "-q", "main");
	await raw(project, "branch", "-D", "elsewhere");
	assert.equal(state.split, "open");
	await nothing("a refused click leaves nothing");
	// The save fails, or the conversation is closed while the folder is made: what was made is gone again.
	const take = store.takeGroup.bind(store);
	store.takeGroup = () => { throw new StoreError("disk full"); };
	await click(/disk full/);
	store.takeGroup = take;
	assert.equal(state.split, "open");
	await nothing("a failed save removes the branch and the folder");
	const make = fx.real.makeFeature.bind(fx.real);
	fx.real.makeFeature = async (...args) => {
		const made = await make(...args);
		state.split = "gone";
		return made;
	};
	await click(/takes no answer any more/);
	fx.real.makeFeature = make;
	assert.equal(state.split, "gone");
	await nothing("closed meanwhile");
	// The checkout changes branch between the check and the folder.
	state.split = "open";
	const free = fx.real.featurePreflight.bind(fx.real);
	fx.real.featurePreflight = async (...args) => {
		const answer = await free(...args);
		await raw(project, "checkout", "-q", "-b", "elsewhere");
		return answer;
	};
	await click(/^The project is on elsewhere, not main\./);
	fx.real.featurePreflight = free;
	await raw(project, "checkout", "-q", "main");
	await raw(project, "branch", "-D", "elsewhere");
	await nothing("moved meanwhile");

	// Two clicks at once make one feature, on the branch the card showed.
	const clicks = await Promise.all([actions.approveSplit(7, "split"), actions.approveSplit(7, "split")]);
	assert.deepEqual(clicks, [{ ok: true }, { ok: false, error: "This card takes no answer any more, so nothing was changed." }]);
	assert.equal(state.split, "approved");
	const [group, ...others] = store.snapshot(project).groups!;
	assert.deepEqual([others, group!.baseBranch, group!.said, group!.feature!.branch, group!.feature!.title, group!.pieces.map((p) => p.after)], [[], "main", message.said, "trip-planner", "trip planner", [undefined, [1]]]);
	assert.equal(await raw(group!.feature!.worktree, "rev-parse", "--abbrev-ref", "HEAD"), "trip-planner");
	assert.deepEqual(notices, [{ id: H, text: `Order: plan, build and merge these 2 pieces. From your message: “${message.said}”` }]);
	assert.equal((await actions.approveSplit(7, "split")).ok, false);
	assert.equal(store.snapshot(project).groups!.length, 1);
	assert.equal(store.snapshot(project).plans.find((p) => p.id === saved.id)!.status, "draft");
});

test("a piece of a large feature: the user's own Approve Build and Merge, and an ordered one, go to the feature's branch without the checkout", async (t) => {
	const fx = await fixture(t);
	const { project, store, real, actions, state, raw, shown, orders, notices, count, pushed } = fx;
	fx.listen();
	state.live = true;
	const made = await real.makeFeature(project, "trip-planner");
	assert.ok(made.ok, JSON.stringify(made));
	const { id, baseBranch, feature } = made.made;
	store.takeGroup(project, { id, baseBranch, conversation: H, said: "build it", build: true, merge: true, feature: { title: "trip planner", ...feature }, pieces: [1, 2].map((n) => ({ title: `Piece ${n}`, line: "x" })) });
	await raw(project, "checkout", "-q", "-b", "elsewhere");
	writeFileSync(join(project, "tracked.txt"), "being edited\n");
	const main = await raw(project, "rev-parse", "main");
	// A conversation works in the project folder all the while.
	state.claimed = true;
	const planned = (n: number) => {
		const planner = `44444444-4444-4444-8444-44444444447${n}`;
		store.startPiece(project, id, n, { id: planner, cli: "codex", mode: "plan", startedBy: H, createdAt: "2026-12-29T00:00:00.000Z", lastActiveAt: "x" });
		return store.savePlan(project, planner, plan().replaceAll("task", `piece ${n} task`)).plan.id;
	};

	const build = await fx.start(planned(1));
	assert.match(shown.at(-1)!.detail, /Base branch: trip-planner/);
	assert.doesNotMatch(shown.at(-1)!.detail, /uncommitted/);
	const head = await fx.finish(build.id);
	writeFileSync(join(feature.worktree, "tracked.txt"), "someone's\n");
	state.answers.push(true);
	const merged = await actions.merge(7, project, { buildId: build.id, head });
	assert.ok(merged.ok, JSON.stringify(merged));
	assert.match(shown.at(-1)!.message, /into trip-planner\?$/);
	assert.deepEqual([count("sessions.waitForCheckout"), await raw(project, "rev-parse", "trip-planner"), await raw(project, "rev-parse", "main")], [0, head, main]);
	assert.ok(notices.some((n) => n.id === H && n.text === "Files changed in the folder of “Trip planner”, which only Lokkit changes: tracked.txt. Lokkit put them aside with git stash."), JSON.stringify(notices));

	// Ordered: a foreign commit makes it wait as an unready folder does, and it goes on once the branch is back.
	const second = planned(2);
	await raw(feature.worktree, "commit", "-q", "--allow-empty", "-m", "someone's");
	await actions.approveOrdered(9, project, H, second);
	assert.equal(count("builds.start"), 1);
	const said = () => {
		const now = store.snapshot(project);
		return /trip-planner has commits that Lokkit didn't make\. Lokkit goes on once it is back at/.test(JSON.stringify(orders.groups(project, now, orders.views(project, now))));
	};
	assert.equal(said(), true);
	assert.equal(store.snapshot(project).groups![0]!.state, "open");
	const looks = pushed.length;
	await raw(feature.worktree, "commit", "-q", "--allow-empty", "-m", "and more");
	orders.recheck(project);
	await new Promise((r) => setTimeout(r, 300));
	assert.deepEqual([said(), pushed.length], [true, looks], "Try again finds the same");
	await raw(feature.worktree, "reset", "-q", "--hard", head);
	orders.recheck(project);
	await until(() => !said(), "Try again finds the branch where Lokkit left it");
	const started = await actions.approveOrdered(9, project, H, second);
	assert.ok(started.ok, JSON.stringify(started));
	await until(() => store.snapshot(project).builds.length === 2, "the second piece's Build");
	const next = store.snapshot(project).builds.at(-1)!;
	assert.deepEqual([next.baseBranch, next.baseSha], ["trip-planner", head]);
	const done = await fx.finish(next.id);
	assert.equal((await actions.mergeOrdered(9, project, H, second, { checked: done, tests: "passed", note: "" })).ok, true);
	await until(() => store.snapshot(project).builds.at(-1)!.status === "merged", "the ordered merge");
	assert.deepEqual([count("sessions.waitForCheckout"), await raw(project, "rev-parse", "trip-planner"), await raw(project, "rev-parse", "main"), await raw(project, "symbolic-ref", "--short", "HEAD")], [0, done, main, "elsewhere"]);
});

// ── Single orders wait for their branch (ADR-0052) ──

/** The fixture with a planner of H's own and its draft; `take` is take_order in a new message of the user's. */
async function ordering(t: TestContext) {
	const fx = await fixture(t);
	const { project, store, actions, state } = fx;
	const planner = "44444444-4444-4444-8444-444444444491";
	store.upsertThread(project, { id: planner, cli: "codex", mode: "plan", startedBy: H, createdAt: "2026-12-11T00:00:00.000Z", lastActiveAt: "x" });
	const draft = store.savePlan(project, planner, plan("Station search")).plan;
	let turn = 0;
	const say = () => void (state.order = { owner: 7, project, userTurns: ++turn, named: [], text: "do it", said: "Do it" });
	const take = (what: "build" | "merge" | "build_and_merge", plan = draft.id) => (say(), actions.takeOrder(H, { what, plan }));
	return { ...fx, draft, say, take, taken: () => store.snapshot(project).orders ?? [] };
}

test("rule 1: take_order records the branch the folder was on, by one read in the user's own message; an order to merge reads nothing", async (t) => {
	const { state, raw, project, store, actions, draft, take, taken, start, finish } = await ordering(t);
	await raw(project, "checkout", "-q", "-b", "map/tiles#2");
	for (const [what, merge] of [["build", false], ["build_and_merge", true]] as const) {
		const answer = await take(what);
		assert.ok(answer.ok, JSON.stringify(answer));
		assert.match(answer.text, /^Lokkit recorded the order to build “Station search”/);
		const order = taken().at(-1)!;
		assert.deepEqual([order.build, order.merge, order.branch, order.state], [true, merge, "map/tiles#2", "open"]);
	}
	assert.equal(state.reads, 2);
	// A turn that gives no order is refused before git is read.
	const before = JSON.stringify(taken());
	state.order = "Lokkit started this turn, so it gives no order.";
	assert.deepEqual(await actions.takeOrder(H, { what: "build", plan: draft.id }), { ok: false, error: state.order });
	assert.deepEqual([state.reads, JSON.stringify(taken())], [2, before]);
	// Its Build already says where it goes.
	const build = await start(draft.id);
	await finish(build.id);
	assert.ok((await take("merge")).ok);
	assert.deepEqual([state.reads, "branch" in taken().at(-1)!, taken().at(-1)!.buildId], [2, false, build.id]);
	assert.equal(store.snapshot(project).builds[0]!.baseBranch, "map/tiles#2");
});

test("take_order without a branch to remember refuses nothing: a detached HEAD, a folder that isn't a repository's top, a failed read", async (t) => {
	const { base, state, raw, project, take, taken } = await ordering(t);
	const plain = async (why: string) => {
		const answer = await take("build");
		assert.ok(answer.ok, `${why}: ${JSON.stringify(answer)}`);
		assert.deepEqual([taken().at(-1)!.state, "branch" in taken().at(-1)!], ["open", false], why);
	};
	await raw(project, "checkout", "-q", "--detach");
	await plain("detached");
	await raw(project, "checkout", "-q", "main");
	state.reading = () => { throw new Error("git took too long"); };
	await plain("a failed read");
	state.reading = undefined;
	renameSync(join(project, ".git"), join(base, "git"));
	await plain("no repository");
	assert.equal(state.reads, 3);
});

test("rule 1: what happens while take_order reads: a new message or a turn that ended records nothing, two calls record one order, a switch keeps the branch that was read", async (t) => {
	const { state, raw, project, actions, draft, say, take, taken } = await ordering(t);
	state.reading = say;
	const late = await take("build");
	assert.ok(!late.ok && /^The user sent another message meanwhile, so Lokkit recorded nothing\./.test(late.error), JSON.stringify(late));
	state.reading = () => void (state.order = "Lokkit takes an order only in the turn of the user's message.");
	assert.deepEqual(await take("build"), { ok: false, error: "Lokkit takes an order only in the turn of the user's message." });
	assert.deepEqual(taken(), []);

	state.reading = undefined;
	say();
	const both = await Promise.all([actions.takeOrder(H, { what: "build", plan: draft.id }), actions.takeOrder(H, { what: "build_and_merge", plan: draft.id })]);
	assert.deepEqual(both.map((a) => a.ok).sort(), [false, true]);
	assert.equal(taken().length, 1, "one message, one order");

	state.reading = () => raw(project, "checkout", "-q", "-b", "map-tiles");
	assert.ok((await take("build")).ok);
	assert.equal(await raw(project, "branch", "--show-current"), "map-tiles");
	assert.equal(taken().at(-1)!.branch, "main");
});

/** What a single order that waits answers. */
const WAITS = "The order stays open, and Lokkit asks you about it again once the folder is ready. Leave the folder as it is, tell the user in a line, then end your turn.";
const notOnMain = (what: "started" | "merged") => ({ ok: true, text: `Nothing was ${what}: the project folder isn't on main. ${WAITS}` });
const DIRTY_MAIN = { ok: true, text: `Nothing was merged: the project folder has changes on main that aren't committed. ${WAITS}` };

test("invariant 4: an order's Build starts only from the branch it was given on: elsewhere it waits, also when the user switches after the preflight, and uncommitted files don't matter", async (t) => {
	const { state, raw, project, store, real, actions, orders, draft, take, taken, count } = await ordering(t);
	state.live = true;
	assert.ok((await take("build")).ok);
	const order = () => taken()[0]!;
	const base = await raw(project, "rev-parse", "main");
	const approve = () => actions.approveOrdered(9, project, H, draft.id);
	const nothing = async (what: string) => {
		assert.deepEqual([order().state, order().buildId, store.snapshot(project).builds, orders.flying(order().id), (await raw(project, "worktree", "list")).split("\n").length], ["open", undefined, [], false, 1], what);
	};
	await raw(project, "checkout", "-q", "-b", "map-tiles");
	await raw(project, "commit", "-q", "--allow-empty", "-m", "tiles");
	assert.deepEqual(await approve(), notOnMain("started"));
	await nothing("before the preflight");
	await raw(project, "checkout", "-q", "--detach");
	assert.deepEqual(await approve(), notOnMain("started"));
	await nothing("a detached HEAD isn't its branch either");

	await raw(project, "checkout", "-q", "main");
	const preflight = real.preflight.bind(real);
	real.preflight = async (...args) => {
		const shown = await preflight(...args);
		await raw(project, "checkout", "-q", "map-tiles");
		return shown;
	};
	assert.deepEqual(await approve(), { ok: true, text: "Lokkit is starting it." });
	await until(() => !orders.flying(order().id), "the start is over");
	assert.equal(count("builds.start"), 1);
	await nothing("between the preflight and the start");
	real.preflight = preflight;

	await raw(project, "checkout", "-q", "main");
	writeFileSync(join(project, "tracked.txt"), "mine\n");
	assert.deepEqual(await approve(), { ok: true, text: "Lokkit is starting it." });
	await until(() => order().state === "done", "it starts");
	const [build] = store.snapshot(project).builds;
	assert.deepEqual([build!.baseBranch, build!.baseSha], ["main", base]);
});

test("a full cap still stops a single order, with today's words, on its branch or not", async (t) => {
	const { state, raw, project, store, actions, draft, take, taken, start } = await ordering(t);
	state.live = true;
	for (let i = 0; i < 3; i++) await start(store.savePlan(project, B, plan(`Plan ${i}`)).plan.id);
	for (const branch of ["main", "map-tiles"]) {
		assert.ok((await take("build")).ok);
		if (branch !== "main") await raw(project, "checkout", "-q", "-b", branch);
		const refused = await actions.approveOrdered(9, project, H, draft.id);
		assert.deepEqual(refused, { ok: false, error: "3 Builds of this project are open. Merge or discard one, then start this Build. Lokkit stopped the order; tell the user." });
		assert.equal(taken().at(-1)!.state, "stopped");
	}
});

test("invariants 1 and 4: an ordered merge waits for the folder, given ahead or bound to a commit, before, during the tests, in the wait for the checkout and after its own check; then it merges only its own commit into main", async (t) => {
	for (const bound of [true, false]) {
		const { state, raw, project, store, real, actions, orders, notices, draft, start, finish, take, taken, count, waiting, releaseClaim } = await ordering(t);
		state.live = true;
		const build = await start(draft.id);
		if (!bound) assert.ok((await take("merge")).ok);
		const head = await finish(build.id);
		if (bound) assert.ok((await take("merge")).ok);
		const order = () => taken()[0]!;
		assert.equal(order().head, bound ? head : undefined);
		await raw(project, "branch", "map-tiles");
		const base = await raw(project, "rev-parse", "main");
		const asked = count("confirm");
		const merge = () => actions.mergeOrdered(9, project, H, draft.id, { checked: head, tests: "passed", note: "" });
		const away = () => raw(project, "checkout", "-q", "map-tiles");
		const dirty = () => writeFileSync(join(project, "tracked.txt"), "mine\n");
		const back = async () => {
			await raw(project, "checkout", "-q", "main");
			await raw(project, "checkout", "-q", "--", "tracked.txt");
		};
		const nothing = async (what: string) => {
			await until(() => !orders.flying(order().id), what);
			assert.deepEqual([order().state, order().reason, store.snapshot(project).builds[0]!.status, await raw(project, "rev-parse", "main"), await raw(project, "rev-parse", "map-tiles")], ["open", undefined, "active", base, base], what);
			await back();
		};
		for (const [name, leaves, answer] of [["away", away, notOnMain("merged")], ["dirty", dirty, DIRTY_MAIN]] as const) {
			await leaves();
			assert.deepEqual(await merge(), answer);
			await nothing(`${name} before`);
			state.claimed = true;
			assert.deepEqual(await merge(), { ok: true, text: "Lokkit is merging it." });
			await waiting();
			await leaves();
			releaseClaim();
			await nothing(`${name} during the wait for the checkout`);
			// Past the merge's own check, git itself refuses.
			const real_merge = real.merge.bind(real);
			real.merge = async () => {
				await leaves();
				return { ok: false, error: "git: the project is on map-tiles, not main" };
			};
			assert.equal((await merge()).ok, true);
			await nothing(`${name} after its own check`);
			real.merge = real_merge;
		}
		if (!bound) {
			// Lokkit runs the tests itself, and the user switches while they run.
			store.setTestCommand(project, 'git -C "$LOKKIT_PROJECT" checkout -q map-tiles');
			assert.deepEqual(await merge(), { ok: true, text: "Lokkit is running the tests, then merging it." });
			await nothing("away during the tests");
			store.setTestCommand(project, "true");
		} else {
			// Main moves meanwhile: "merge it" may still make a merge commit, of exactly its own commit.
			await raw(project, "commit", "-q", "--allow-empty", "-m", "meanwhile");
		}
		assert.ok(!notices.some((n) => /Order stopped/.test(n.text)), JSON.stringify(notices));
		assert.equal((await merge()).ok, true);
		await until(() => order().state === "done", "it merges");
		assert.equal(await raw(project, "rev-parse", bound ? "main^2" : "main"), head);
		assert.equal(await raw(project, "rev-parse", "map-tiles"), base);
		assert.equal(count("confirm"), asked, "no dialog on the ordered path");
	}
});

test("a waiting order that is canceled merges nothing once the folder is ready, and a conflict or a wrong commit answers as before", async (t) => {
	const { state, raw, project, store, actions, orders, draft, start, finish, take, taken, count } = await ordering(t);
	state.live = true;
	const build = await start(draft.id);
	const head = await finish(build.id);
	const merge = (checked = head) => actions.mergeOrdered(9, project, H, draft.id, { checked, tests: "passed", note: "" });
	assert.ok((await take("merge")).ok);
	await raw(project, "checkout", "-q", "-b", "map-tiles");
	assert.deepEqual(await merge("b".repeat(40)), { ok: false, error: `The user's order is to merge the Build at ${head}, so Lokkit merges only that commit.` });
	assert.deepEqual(await merge(), notOnMain("merged"));
	assert.ok(orders.cancel(project, taken()[0]!.id).ok);
	await raw(project, "checkout", "-q", "main");
	assert.deepEqual(await merge(), { ok: false, error: NO_ORDER });
	// A conflict is the user's to settle: it stops the order, as ever.
	assert.ok((await take("merge")).ok);
	writeFileSync(join(project, "task-0.txt"), "on main\n");
	await raw(project, "add", "-A");
	await raw(project, "commit", "-q", "-m", "on main");
	const refused = await merge();
	assert.ok(!refused.ok && /Lokkit stopped the order; tell the user\.$/.test(refused.error), JSON.stringify(refused));
	assert.deepEqual([taken().at(-1)!.state, count("builds.merge"), store.snapshot(project).builds[0]!.status], ["stopped", 0, "active"]);
});

test("the user's own Merge answers as before on another branch and with uncommitted files: what an order waits for isn't for the window", async (t) => {
	const { state, raw, project, actions, draft, start, finish, waiting, releaseClaim } = await ordering(t);
	const build = await start(draft.id);
	const head = await finish(build.id);
	const merge = () => actions.merge(7, project, { buildId: build.id, head });
	const elsewhere = { ok: false, error: "The project is on map-tiles, not main. Check out main, then merge." };
	const dirty = { ok: false, error: UNCOMMITTED_REFUSAL, files: ["tracked.txt"], uncommitted: true };
	await raw(project, "checkout", "-q", "-b", "map-tiles");
	assert.deepEqual(await merge(), elsewhere);
	await raw(project, "checkout", "-q", "main");
	writeFileSync(join(project, "tracked.txt"), "mine\n");
	assert.deepEqual(await merge(), dirty);
	await raw(project, "checkout", "-q", "--", "tracked.txt");
	state.claimed = true;
	state.answers.push(true);
	const waits = merge();
	await waiting();
	await raw(project, "checkout", "-q", "map-tiles");
	releaseClaim();
	assert.deepEqual(await waits, elsewhere);
});

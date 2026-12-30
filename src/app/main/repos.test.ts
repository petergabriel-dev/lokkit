import { strict as assert } from "node:assert";
import { test } from "node:test";
import { GitError, type RepoSummary } from "./git.ts";
import { CHECK_FLOOR_MS, Repos } from "./repos.ts";

const P = "/project";
const MAIN: RepoSummary = { branch: "main", head: "a".repeat(40), files: 0, remote: { name: "origin", word: "GitHub" }, ahead: 0, behind: 0 };
const START = Date.parse("2026-12-30T10:00:00Z");

/** Repos over a fake git: each read and fetch waits for `finish`, unless `auto`. */
function fixture({ auto = true } = {}) {
	const calls = { recheck: 0, reconcile: 0, pushed: 0, reads: 0, atOnce: 0, most: 0, fetched: [] as string[] };
	const world = { summary: MAIN as RepoSummary | undefined | Error, held: false, now: START, fetch: "ok" as "ok" | "fails" | "says" | "hangs", auto };
	const waiting: (() => void)[] = [];
	const repos = new Repos({
		git: {
			summary: async () => {
				calls.reads++;
				calls.most = Math.max(calls.most, ++calls.atOnce);
				const { summary } = world;
				if (!world.auto) await new Promise<void>((resolve) => waiting.push(resolve));
				calls.atOnce--;
				if (summary instanceof Error) throw summary;
				return summary;
			},
			fetch: async (_project, remote, signal) => {
				calls.fetched.push(remote);
				if (world.fetch === "fails") throw new Error("https://token@github.com");
				if (world.fetch === "says") throw new GitError("git fetch failed: exit 128", 128, "", { text: "Permission denied (publickey).", signIn: true });
				if (world.fetch === "hangs") await new Promise((_, reject) => signal!.addEventListener("abort", () => reject(new Error("canceled")), { once: true }));
			},
		},
		held: () => world.held,
		changed: () => { calls.pushed++; },
		orders: { recheck: () => { calls.recheck++; } },
		offers: { reconcile: async () => { calls.reconcile++; } },
		now: () => world.now,
	});
	return { repos, calls, world, finish: () => waiting.shift()?.() };
}
const settled = () => new Promise((resolve) => setImmediate(resolve));

test("reads: those asked for while one runs are one more after it, never two at once", async () => {
	const { repos, calls, finish } = fixture({ auto: false });
	assert.equal(repos.knows(P), false);
	const first = repos.read(P);
	assert.equal(repos.knows(P), true);
	let later = 0;
	const others = [repos.read(P), repos.read(P), repos.read(P)].map((read) => read.then(() => { later++; }));
	finish();
	await first;
	await settled();
	assert.deepEqual([calls.reads, later], [2, 0], "they wait for a read that began after they asked");
	// And one asked for during the second is a third.
	const third = repos.read(P);
	finish();
	await Promise.all(others);
	await settled();
	finish();
	await third;
	assert.deepEqual([calls.reads, calls.most], [3, 1]);
	// Another project's read doesn't wait for this one's.
	void repos.read(P);
	void repos.read("/other");
	assert.equal(calls.reads, 5);
});

test("reads: the state is sent only when it changed; orders and offers hear of another branch, commit or number of files, once each, and never of the first read", async () => {
	const { repos, calls, world } = fixture();
	const seen = async (summary: RepoSummary | undefined | Error) => {
		const before = { ...calls };
		world.summary = summary;
		await repos.read(P);
		return [calls.pushed - before.pushed, calls.recheck - before.recheck, calls.reconcile - before.reconcile];
	};
	assert.equal(repos.view(P), undefined);
	assert.deepEqual(await seen(MAIN), [1, 0, 0]);
	assert.deepEqual(repos.view(P), { branch: "main", head: MAIN.head, files: 0, ahead: 0, behind: 0, remote: "GitHub", check: {} });
	assert.deepEqual(await seen({ ...MAIN }), [0, 0, 0]);
	assert.deepEqual(await seen({ ...MAIN, branch: "fix/#12" }), [1, 1, 1]);
	assert.deepEqual(await seen({ ...MAIN, branch: "fix/#12", head: "b".repeat(40) }), [1, 1, 1]);
	assert.deepEqual(await seen({ ...MAIN, branch: "fix/#12", head: "b".repeat(40), files: 2 }), [1, 1, 1]);
	assert.deepEqual(await seen({ ...MAIN, branch: "fix/#12", head: "b".repeat(40), files: 2, ahead: 3, busy: "merge" }), [1, 0, 0], "neither goes by these");

	// A read that failed holds no old branch. The next one that works is compared with the last that did.
	assert.deepEqual(await seen(new Error("no")), [1, 0, 0]);
	assert.deepEqual(repos.view(P), { unread: true });
	assert.deepEqual(await seen(new Error("no")), [0, 0, 0]);
	assert.deepEqual(await seen({ ...MAIN, branch: "fix/#12", head: "b".repeat(40), files: 2 }), [1, 0, 0]);
	assert.deepEqual(await seen(new Error("no")), [1, 0, 0]);
	assert.deepEqual(await seen(MAIN), [1, 1, 1]);
	// No longer a repository: no pane. A folder without one from the start sends nothing.
	assert.deepEqual(await seen(undefined), [1, 1, 1]);
	assert.equal(repos.view(P), undefined);
	const bare = fixture();
	bare.world.summary = undefined;
	await bare.repos.read(P);
	assert.deepEqual([bare.repos.view(P), bare.calls.pushed], [undefined, 0]);
	const broken = fixture();
	broken.world.summary = new Error("no");
	await broken.repos.read(P);
	assert.deepEqual(broken.repos.view(P), { unread: true });
});

test("reads: while Lokkit holds the folder none runs, and one it took hold during is dropped", async () => {
	const { repos, calls, world, finish } = fixture({ auto: false });
	world.held = true;
	await repos.read(P);
	assert.deepEqual([calls.reads, repos.view(P), repos.knows(P)], [0, undefined, true]);
	world.held = false;
	const read = repos.read(P);
	world.held = true;
	finish();
	await read;
	assert.deepEqual([calls.reads, repos.view(P), calls.pushed], [1, undefined, 0]);
	world.held = false;
	world.auto = true;
	await repos.read(P);
	assert.equal(calls.pushed, 1);
});

test("checks: two at once are one, its end reads the folder again, and the page sees it run and when it ended", async () => {
	const { repos, calls, world } = fixture();
	const checking = Promise.all([repos.check(P, false), repos.check(P, true)]);
	await settled();
	assert.deepEqual(repos.view(P), { branch: "main", head: MAIN.head, files: 0, ahead: 0, behind: 0, remote: "GitHub", check: { at: "2026-12-30T10:00:00.000Z" } });
	await checking;
	assert.deepEqual([calls.fetched, calls.reads], [["origin"], 2], "the remote's own name, and a read before and after");

	world.fetch = "hangs";
	world.now += CHECK_FLOOR_MS;
	const first = repos.check(P, false);
	await settled();
	assert.deepEqual((repos.view(P) as { check: unknown }).check, { at: "2026-12-30T10:00:00.000Z", running: true });
	const second = repos.check(P, true);
	await settled();
	assert.equal(calls.fetched.length, 2);
	// Canceled: failed, with the time and the counts it had.
	world.summary = { ...MAIN, behind: 4 };
	repos.cancel(P);
	await Promise.all([first, second]);
	assert.deepEqual(repos.view(P), { branch: "main", head: MAIN.head, files: 0, ahead: 0, behind: 4, remote: "GitHub", check: { at: "2026-12-30T10:00:00.000Z", failed: true } });
	repos.cancel(P);
	repos.cancel("/nowhere");
});

test("checks: one nobody asked for is skipped within a minute of the last and after a failure; one asked for never is", async () => {
	const { repos, calls, world } = fixture();
	const checked = async (asked: boolean) => {
		const before = calls.fetched.length;
		await repos.check(P, asked);
		return calls.fetched.length - before;
	};
	assert.equal(await checked(false), 1);
	world.now += CHECK_FLOOR_MS - 1;
	assert.equal(await checked(false), 0);
	assert.equal(await checked(true), 1);
	world.now += CHECK_FLOOR_MS;
	assert.equal(await checked(false), 1);

	world.now += CHECK_FLOOR_MS;
	world.fetch = "fails";
	assert.equal(await checked(false), 1);
	assert.deepEqual((repos.view(P) as { check: unknown }).check, { at: "2026-12-30T10:01:59.999Z", failed: true });
	assert.doesNotMatch(JSON.stringify(repos.view(P)), /token/);
	world.now += 100 * CHECK_FLOOR_MS;
	assert.equal(await checked(false), 0, "until the user asks");
	world.fetch = "ok";
	assert.equal(await checked(true), 1);
	world.now += CHECK_FLOOR_MS;
	assert.equal(await checked(false), 1);

	// Another branch follows another remote, which hasn't been checked.
	world.summary = { ...MAIN, branch: "theirs", remote: { name: "fork", word: "fork" } };
	await repos.read(P);
	assert.deepEqual((repos.view(P) as { check: unknown }).check, {});
	assert.equal(await checked(false), 1);
	assert.equal(calls.fetched.at(-1), "fork");
	// No remote, and no pane: nothing to check.
	const { remote: _, ...alone } = MAIN;
	for (const summary of [alone, undefined]) {
		world.summary = summary;
		await repos.read(P);
		assert.equal(await checked(true), 0);
		assert.equal((repos.view(P) as { check?: unknown } | undefined)?.check, undefined);
	}
});

test("close ends every check, and nothing is read, checked or sent after it", async () => {
	const { repos, calls, world } = fixture();
	world.fetch = "hangs";
	const checks = [repos.check(P, true), repos.check("/other", true)];
	await settled();
	const before = { ...calls };
	await repos.close();
	await Promise.all(checks);
	await repos.read(P);
	await repos.check(P, true);
	assert.deepEqual(calls, before);
	await repos.close();
});

test("reads: one that Lokkit's own change began and ended under isn't used, and the next one is", async () => {
	const { repos, calls, world, finish } = fixture({ auto: false });
	const first = repos.read(P);
	finish();
	await first;
	const pushed = calls.pushed;
	// It looks while main is out. Then Lokkit takes the folder, switches it and lets go before that look ends.
	void repos.read(P);
	world.held = true;
	void repos.read(P);
	world.summary = { ...MAIN, branch: "map-tiles" };
	world.held = false;
	const after = repos.read(P);
	finish();
	await settled();
	assert.deepEqual([calls.pushed, calls.recheck, (repos.view(P) as { branch: string }).branch], [pushed, 0, "main"], "nothing is sent of the old look");
	finish();
	await after;
	assert.deepEqual([calls.pushed, calls.recheck, (repos.view(P) as { branch: string }).branch], [pushed + 1, 1, "map-tiles"]);
});

test("a check answers whether it worked, git's words when it failed, or that it was canceled; two that ask at once get the same answer", async () => {
	const { repos, calls, world } = fixture();
	assert.deepEqual(await repos.check(P, true), { ok: true });
	assert.equal(await repos.check(P, false), undefined, "one that nobody asked for, too soon");
	world.fetch = "says";
	const said = { ok: false, said: { text: "Permission denied (publickey).", signIn: true } };
	assert.deepEqual(await Promise.all([repos.check(P, true), repos.check(P, true)]), [said, said]);
	assert.doesNotMatch(JSON.stringify(repos.view(P)), /denied/, "the pane isn't told the words");
	world.fetch = "fails";
	assert.deepEqual(await repos.check(P, true), { ok: false });
	world.fetch = "hangs";
	const both = Promise.all([repos.check(P, true), repos.check(P, true)]);
	await settled();
	repos.cancel(P);
	assert.deepEqual(await both, [{ ok: false, canceled: true }, { ok: false, canceled: true }]);
	assert.equal(calls.fetched.length, 4);
	// One that began before now can't say what the remote has now.
	const old = repos.check(P, true), fresh = repos.check(P, true, true);
	await settled();
	assert.equal(calls.fetched.length, 5);
	world.fetch = "ok";
	repos.cancel(P);
	assert.deepEqual([await old, await fresh, calls.fetched.length], [{ ok: false, canceled: true }, { ok: true }, 6]);
	const { remote: _, ...none } = MAIN;
	world.summary = none;
	await repos.read(P);
	assert.equal(await repos.check(P, true), undefined, "no remote");
});

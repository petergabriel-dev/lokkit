// A clashing pull that a conversation merges (ADR-0055), from the tool's call to the click and across a restart: real repositories
// with a bare one as the remote, a real store, and GitActions as the app has it. Sessions is faked: its hold, its turns and its cards.
import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { FIX_CUT_OFF, Fixes, NO_FIX } from "./fixes.ts";
import { Git } from "./git.ts";
import { GitActions, type GitAct } from "./gitActions.ts";
import { Repos } from "./repos.ts";
import { projectKey, Store, type ThreadRecord } from "./store.ts";

const run = promisify(execFile);
const H = "11111111-1111-4111-8111-111111111111";
const P = "22222222-2222-4222-8222-222222222222";
const AT = "2026-12-30T00:00:00.000Z";
const CLOSED = { ok: false, error: "This card takes no answer any more, so nothing was changed." };
const cardOf = (n: number) => `fix-${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;

async function until(check: () => boolean): Promise<void> {
	for (let i = 0; i < 1000 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
	assert.ok(check(), "timed out");
}

/** A project whose main and whose remote both changed a.txt and bin, with a new file on each side. */
async function clashing(t: TestContext, more: { mine?: Record<string, string>; theirs?: Record<string, string>; base?: Record<string, string> } = {}) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-fixes-")));
	t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
	const [home, project, bare, other, worktrees] = ["home", "project", "origin.git", "other", "worktrees"].map((name) => join(root, name)) as [string, string, string, string, string];
	mkdirSync(home);
	mkdirSync(project);
	writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Test User\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n");
	const at = async (cwd: string, ...args: string[]) => (await run("git", args, { cwd, env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1" } })).stdout.trim();
	const raw = (...args: string[]) => at(project, ...args);
	const put = (dir: string, files: Record<string, string>) => {
		for (const [name, text] of Object.entries(files)) {
			mkdirSync(dirname(join(dir, name)), { recursive: true });
			writeFileSync(join(dir, name), text);
		}
	};
	const commits = async (dir: string, files: Record<string, string>, title: string) => {
		put(dir, files);
		await at(dir, "add", "-A");
		await at(dir, "commit", "-qm", title);
		return at(dir, "rev-parse", "HEAD");
	};
	await raw("init", "-q");
	await commits(project, { "a.txt": "base\n", "c.txt": "base\n", bin: "x\0base", ".gitignore": "*.log\n", ...more.base }, "base");
	await at(root, "init", "-q", "--bare", bare);
	await raw("remote", "add", "origin", bare);
	await raw("push", "-q", "-u", "origin", "main");
	await at(root, "clone", "-q", bare, other);
	const theirs = async (files: Record<string, string>) => {
		const sha = await commits(other, files, "theirs");
		await at(other, "push", "-q", "origin", "main");
		return sha;
	};
	const sides = { theirs: await theirs({ "a.txt": "theirs\n", bin: "x\0theirs", "theirs.txt": "theirs\n", ...more.theirs }), ours: await commits(project, { "a.txt": "mine\n", bin: "x\0mine", "mine.txt": "mine\n", ...more.mine }, "mine") };
	// The first check of the remote moves its refs, which is no change of the project.
	await raw("fetch", "-q", "origin");

	const git = new Git({ PATH: process.env.PATH, HOME: home }, { wrap: (bin, args) => ({ command: bin, args: [...args] }) });
	const chat: { events: string[]; live: Map<string, "working" | "idle">; closed: Set<string>; cards: number } = { events: [], live: new Map([[H, "working"], [P, "idle"]]), closed: new Set(), cards: 0 };
	const lock: { holder?: { thread: string; name: string }; wait?: (release: (() => void) | undefined) => void } = {};
	/** Everything the app makes at its start, on what is on the disk. `dies`: after that many calls to the store, to git and to the chat, none does anything any more. */
	const app = (dies = Infinity) => {
		let calls = 0;
		const mortal = <T extends object>(what: T, names: readonly string[]): T => new Proxy(what, { get: (target, name) => {
			const value = Reflect.get(target, name) as unknown;
			if (typeof value !== "function") return value;
			return (...args: unknown[]) => {
				if (calls >= dies) throw new Error("Lokkit is gone");
				if (!names.includes(String(name))) return (value as (...a: unknown[]) => unknown).apply(target, args);
				calls += 1;
				return (value as (...a: unknown[]) => unknown).apply(target, args);
			};
		} });
		const store = new Store(join(root, "data"));
		for (const id of [H, P]) if (!store.snapshot(project).threads.some((one) => one.id === id)) store.upsertThread(project, { id, cli: "claude", mode: "home", createdAt: AT, lastActiveAt: AT, title: id === H ? "Copy" : "Launch 2.4" } as ThreadRecord);
		const sessions = {
			liveSessions: () => [...chat.live].map(([thread, status]) => ({ thread, cli: "claude" as const, mode: "home" as const, status })),
			live: (id: string) => !chat.closed.has(id),
			postFix: (id: string, fix: string) => {
				if (chat.closed.has(id) || calls >= dies) return undefined;
				calls += 1;
				const card = cardOf(++chat.cards);
				chat.events.push(`card ${fix}`);
				store.appendConversation(project, id, { type: "pullFix", id: card, fix });
				return card;
			},
			onBranch: () => {}, holdFor: () => () => {}, postSwitch: () => false, takeSwitch: () => undefined, releaseSwitch: () => {}, endSwitch: () => {},
			takeGit: () => ({ owner: 1, project, userTurns: 1, said: "Merge it", giveBack: () => void chat.events.push("given back") }),
			postNotice: (_id: string, text: string) => void chat.events.push(text),
			checkout: () => lock.holder ? { holder: lock.holder } : {},
			waitForCheckout: () => new Promise<(() => void) | undefined>((resolve) => lock.holder ? void (lock.wait = resolve) : resolve(() => {})),
			cancelWait: () => {
				lock.wait?.(undefined);
				return lock.wait !== undefined;
			},
		};
		const steps = mortal(git, ["startFix", "lookAtFix", "commitFix", "dropFix", "pullTo"]), saved = mortal(store, ["addFix", "changeFix", "forgetFix"]);
		const fixes = new Fixes({ store: saved, git: steps, sessions, root: worktrees, temps: [] });
		const repos = new Repos({ git, held: () => false, changed: () => {}, orders: { recheck: () => {} }, offers: { reconcile: async () => {} } });
		const actions = new GitActions({ store: saved, git: steps, repos, fixes, changed: () => {}, sessions, offers: { whose: async () => ({ changed: new Map() }), moved: async (_project, _id, move) => move() } });
		return { store, fixes, actions, calls: () => calls };
	};
	const files = () => readdirSync(project, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory() && !`${e.parentPath}/`.includes("/.git/")).map((e) => {
		const path = join(e.parentPath, e.name);
		return `${path} ${lstatSync(path).mode} ${readFileSync(path, "base64")}`;
	}).sort();
	const folder = async () => ({ head: await raw("rev-parse", "HEAD"), on: await raw("branch", "--show-current"), index: await raw("ls-files", "--stage"), status: await raw("status", "--porcelain", "--ignored"), files: files() });
	/** What there is of merges: git's worktrees, their branches, and folders on the disk. */
	const left = async () => {
		const place = join(worktrees, projectKey(project));
		return { worktrees: (await raw("worktree", "list", "--porcelain")).split("\n").filter((line) => line.startsWith("worktree ")).length - 1, branches: (await raw("for-each-ref", "--format=%(refname:short)", "refs/heads")).split("\n").filter((name) => name !== "main" && name !== "other"), folders: existsSync(place) ? readdirSync(place) : [] };
	};
	const NOTHING = { worktrees: 0, branches: [], folders: [] };
	let now = app();
	const act = (value: GitAct, id = H, late = false) => now.actions.act(id, project, value, () => late);
	const fix = () => act({ action: "pull", fix: true });
	const current = () => now.store.snapshot(project).fixes?.find((one) => one.state === "merging" || one.state === "ready")!;
	const write = (texts: Record<string, string>) => put(current().worktree!, texts);
	const click = (yes = true, card = current()?.card ?? cardOf(1)) => now.actions.answer(1, project, card, yes);
	/** Ends Lokkit without a word, and starts it again on the disk. */
	const restart = async (dies?: number) => {
		now = app(dies);
		await now.fixes.opened(project);
	};
	return { root, home, project, bare, other, worktrees, sides, at, raw, put, theirs, chat, lock, folder, left, NOTHING, act, fix, current, write, click, restart, app: () => now, state: () => now.store.snapshot(project).fixes ?? [], merges: () => raw("log", "--merges", "--format=%H %P %s", "main") };
}
/** `clashing`, merged by its conversation: its card waits. */
async function ready(t: TestContext, more?: Parameters<typeof clashing>[1]) {
	const fx = await clashing(t, more);
	const before = await fx.folder();
	const made = await fx.fix();
	assert.ok(made.ok, JSON.stringify(made));
	fx.write({ "a.txt": "both\n" });
	const done = await fx.act({ action: "fixed", kept: ["bin"] });
	assert.ok(done.ok, JSON.stringify(done));
	return { ...fx, before, made };
}
const no = (answer: { ok: boolean; error?: string }): string => {
	assert.equal(answer.ok, false, JSON.stringify(answer));
	return answer.error!;
};

test("fix, invariants 1, 4 and 5: from the call to the click: the project folder changes only at Commit, to exactly the commit of the newest card, and nothing is left behind", async (t) => {
	const fx = await clashing(t);
	fx.put(fx.project, { "c.txt": "uncommitted\n", "new.txt": "new\n", "x.log": "ignored\n" });
	await fx.raw("add", "new.txt");
	const before = await fx.folder();
	const plain = await fx.act({ action: "pull" });
	assert.match(no(plain), /^Nothing was changed: the user and origin both changed a\.txt and bin\.$/);
	const made = await fx.fix();
	assert.ok(made.ok, JSON.stringify(made));
	const { worktree, id } = fx.current();
	assert.equal(worktree, join(fx.worktrees, projectKey(fx.project), id));
	assert.match(made.text, new RegExp(`${worktree}\nBoth sides changed these files: a\\.txt, bin\nEdit only these files, only in that folder`));
	assert.deepEqual([fx.state().length, fx.current().state, fx.current().files, await fx.left()], [1, "merging", ["a.txt", "bin"], { worktrees: 1, branches: [`lokkit/${id}`], folders: [id] }]);
	assert.deepEqual(fx.chat.events, ["given back"], "only the pull without a fix, and no line");
	assert.deepEqual(await fx.folder(), before);
	// The read names it, with its folder for this conversation alone.
	const read = async (conversation: string) => JSON.parse(((await fx.app().actions.look(conversation, fx.project)) as { text: string }).text.split("\n\nNames")[0]!).mergingTheTwoVersions;
	assert.deepEqual([await read(H), await read(P)], [{ by: "this conversation", state: "not finished", folder: worktree, files: ["a.txt", "bin"] }, { by: "Copy", state: "not finished" }]);

	assert.match(no(await fx.act({ action: "fixed", kept: [] })), /^Not finished, and nothing was changed on main\. a\.txt still has conflict markers\. Nobody has decided about bin: /);
	fx.write({ "a.txt": "both\n" });
	assert.match(no(await fx.act({ action: "fixed", kept: [] })), /^Not finished.*main\. Nobody has decided about bin: git left it with no marker/);
	assert.match(no(await fx.act({ action: "fixed", kept: ["mine.txt"] })), /mine\.txt isn't one of the files that clash/);
	assert.equal(no(await fx.act({ action: "fixed", kept: ["bin"] }, P)), NO_FIX, "another conversation's");
	assert.deepEqual([await fx.folder(), fx.state()[0]!.state, fx.chat.cards], [before, "merging", 0]);
	const done = await fx.act({ action: "fixed", kept: ["bin"] });
	assert.ok(done.ok && done.text.startsWith("The user sees a card"), JSON.stringify(done));
	const first = fx.current();
	assert.deepEqual([first.state, first.card, fx.chat.events.at(-1)], ["ready", cardOf(1), `card ${id}`], "a card, and no line beside it");
	const shown = await fx.app().fixes.files(fx.project, cardOf(1));
	assert.ok(shown.ok && shown.total === 2 && shown.files[0]!.diff && shown.files[1]!.side === "yours", JSON.stringify(shown));

	// A correction: the earlier card is over, whatever is on the disk meanwhile.
	fx.write({ "a.txt": "<<<<<<< again\n" });
	assert.match(no(await fx.act({ action: "fixed", kept: ["bin"] })), /a\.txt still has/);
	assert.deepEqual(fx.current(), first, "still the card of the commit that passed");
	fx.write({ "a.txt": "better\n", "extra.txt": "extra\n" });
	assert.ok((await fx.act({ action: "fixed", kept: ["bin"] })).ok);
	fx.write({ "a.txt": "written after\n" });
	const second = fx.current();
	assert.deepEqual([second.card, second.commit === first.commit, await fx.click(true, cardOf(1)), await fx.click(false, cardOf(1)), await fx.click(true, "fix-x")], [cardOf(2), false, CLOSED, CLOSED, CLOSED]);
	assert.equal((await fx.app().fixes.files(fx.project, cardOf(1))).ok, false);
	assert.deepEqual(await fx.folder(), before);

	const clicks = await Promise.all([fx.click(), fx.click(), fx.click(false)]);
	assert.deepEqual(clicks, [{ ok: true }, CLOSED, CLOSED]);
	assert.equal(await fx.merges(), `${second.commit} ${fx.sides.ours} ${fx.sides.theirs} Merge main from origin`);
	assert.deepEqual(["a.txt", "c.txt", "theirs.txt", "mine.txt", "extra.txt", "new.txt"].map((name) => readFileSync(join(fx.project, name), "utf8")), ["better\n", "uncommitted\n", "theirs\n", "mine\n", "extra\n", "new\n"]);
	assert.equal(await fx.raw("status", "--porcelain"), "M c.txt\nA  new.txt", "what was staged and what wasn't stay so");
	assert.deepEqual(await fx.left(), fx.NOTHING);
	assert.deepEqual(fx.state().map(({ at: _, ...rest }) => rest), [{ id, conversation: H, branch: "main", remote: "origin", ...fx.sides, state: "committed", files: ["a.txt", "bin"], total: 2, commit: second.commit, card: cardOf(2) }]);
	assert.deepEqual([await fx.click(true, cardOf(2)), no(await fx.act({ action: "fixed", kept: [] }))], [CLOSED, NO_FIX]);
	// The remote takes it as a normal push.
	assert.ok((await fx.act({ action: "push" })).ok);
});

test("fix: Throw away, a closed conversation, a refusal and Stop leave the project, the worktrees and the branches as they were", async (t) => {
	const thrown = await ready(t);
	assert.deepEqual([await thrown.click(false), await thrown.click(false)], [{ ok: true }, CLOSED]);
	assert.deepEqual([await thrown.folder(), await thrown.left(), thrown.state()[0]!.state], [thrown.before, thrown.NOTHING, "thrownAway"]);
	assert.ok((await thrown.fix()).ok, "it can be asked for again");
	// Closed while it isn't finished.
	thrown.app().fixes.closed(P);
	assert.equal(thrown.current().state, "merging", "another conversation's end is nothing to it");
	thrown.app().fixes.closed(H);
	await until(() => thrown.state().length === 1);
	assert.deepEqual([await thrown.folder(), await thrown.left(), thrown.state()[0]!.state], [thrown.before, thrown.NOTHING, "thrownAway"], "one that never had a card is forgotten");
	// Closed while Lokkit still makes the folder.
	const making = thrown.fix();
	await until(() => thrown.app().fixes.current(thrown.project) !== undefined);
	thrown.chat.closed.add(H);
	thrown.app().fixes.closed(H);
	assert.match(no(await making), /the conversation closed/);
	assert.deepEqual([await thrown.folder(), await thrown.left(), thrown.state().length], [thrown.before, thrown.NOTHING, 1]);
	thrown.chat.closed.clear();
	// Stopped then.
	const stopping = thrown.fix();
	await until(() => thrown.app().fixes.current(thrown.project) !== undefined);
	thrown.app().actions.halt(H, "turn");
	assert.equal(no(await stopping), "Canceled. Nothing was changed.");
	assert.deepEqual([await thrown.folder(), await thrown.left(), thrown.state().length], [thrown.before, thrown.NOTHING, 1]);
	// Closed when it is finished: the card waits on.
	const waits = await ready(t);
	waits.app().fixes.closed(H);
	assert.equal(waits.current().state, "ready");
	assert.deepEqual(await waits.click(), { ok: true });
	// A save that fails, on a full disk or so, never leaves a card that takes no click.
	const full = await ready(t), { store } = full.app(), save = store.changeFix;
	for (const yes of [false, true]) {
		store.changeFix = () => { throw new Error("full"); };
		await assert.rejects(full.click(yes), /full/);
		store.changeFix = save;
		assert.equal(full.current().state, "ready");
	}
	assert.deepEqual([await full.click(), await full.left(), full.state()[0]!.state], [{ ok: true }, full.NOTHING, "committed"], "the branch has it already");
	// Refused before anything is made.
	const settings = await clashing(t, { mine: { ".claude/settings.json": "1" }, theirs: { ".claude/settings.json": "2" } });
	const before = await settings.folder();
	assert.match(no(await settings.fix()), /^Nothing was changed\. Both versions changed \.claude\/settings\.json, .*git pull in Terminal\.$/);
	assert.deepEqual([await settings.folder(), await settings.left(), settings.state()], [before, settings.NOTHING, []]);
});

test("fix: without a clash it pulls as usual; files in the way are named and nothing is made", async (t) => {
	const fx = await clashing(t);
	fx.put(fx.project, { "a.txt": "uncommitted\n", "theirs.txt": "untracked\n" });
	const before = await fx.folder();
	assert.match(no(await fx.fix()), /^Nothing was changed: a\.txt and theirs\.txt are in the way\./);
	assert.deepEqual([await fx.folder(), await fx.left(), fx.state()], [before, fx.NOTHING, []]);
	await fx.raw("checkout", "-q", "--", "a.txt");
	rmSync(join(fx.project, "theirs.txt"));
	await fx.raw("reset", "-q", "--hard", "HEAD~1");
	assert.deepEqual(await fx.fix(), { ok: true, text: "Pulled 1 commit from origin into main." });
	assert.deepEqual([await fx.left(), fx.state()], [fx.NOTHING, []]);
});

test("fix: one at a time: a finished one is kept, one at work is kept while its conversation is in a turn, and one nobody works on goes first", async (t) => {
	const fx = await clashing(t);
	assert.ok((await fx.fix()).ok);
	const first = fx.current();
	fx.chat.live.set(P, "working");
	assert.equal(no(await fx.act({ action: "pull", fix: true }, P)), "Nothing was changed: Copy is merging the two versions already.");
	assert.equal(fx.current().id, first.id);
	// Its own conversation starts over.
	assert.ok((await fx.fix()).ok);
	const second = fx.current();
	assert.notEqual(second.id, first.id);
	assert.deepEqual((await fx.left()).folders, [second.id]);
	fx.chat.live.set(H, "idle");
	assert.ok((await fx.act({ action: "pull", fix: true }, P)).ok);
	assert.deepEqual([fx.current().conversation, (await fx.left()).folders], [P, [fx.current().id]]);
	fx.write({ "a.txt": "both\n" });
	assert.ok((await fx.act({ action: "fixed", kept: ["bin"] }, P)).ok);
	const third = fx.current();
	for (const [who, name] of [[H, "Launch 2.4"], [P, "this conversation"]] as const) assert.equal(no(await fx.act({ action: "pull", fix: true }, who)), `Nothing was changed: the merge that ${name} made waits for the user's click on its card. They commit it or throw it away first.`);
	assert.deepEqual(fx.current(), third);
	// Two calls at once make one.
	assert.deepEqual(await fx.click(false), { ok: true });
	const both = await Promise.all([fx.act({ action: "pull", fix: true }, H), fx.app().fixes.start(P, fx.project, { branch: "main", remote: "origin", ...fx.sides })]);
	assert.equal(both.filter((answer) => answer.ok).length, 1, JSON.stringify(both));
	assert.equal((await fx.left()).folders.length, 1);
});

test("fix, invariants 4 and 5: a click that can't be carried out moves nothing and says what helps; the card takes a click again", async (t) => {
	const fx = await ready(t);
	const refused = async (words: string) => {
		const before = [await fx.folder(), fx.current()];
		assert.equal(no(await fx.click()), words);
		assert.deepEqual([await fx.folder(), fx.current()], before);
	};
	await fx.raw("branch", "other");
	await fx.raw("switch", "-q", "other");
	await refused("Switch back to main first.");
	await fx.raw("switch", "-q", "main");
	fx.put(fx.project, { "a.txt": "uncommitted\n" });
	await refused("Commit a.txt first. This merge has its own version of it.");
	fx.put(fx.project, { "theirs.txt": "untracked\n" });
	await refused("Commit a.txt and 1 more file first. This merge has its own versions of them.");
	await fx.raw("checkout", "-q", "--", "a.txt");
	writeFileSync(join(fx.project, ".git/info/exclude"), "theirs.txt\n");
	await refused("Move or rename theirs.txt first. This merge has its own version of it.");
	rmSync(join(fx.project, "theirs.txt"));
	// It waits for the checkout as any pull does, and the wait can be canceled.
	fx.lock.holder = { thread: P, name: "Launch 2.4" };
	const waits = fx.click();
	await until(() => fx.lock.wait !== undefined);
	assert.deepEqual(fx.app().actions.view(fx.project), { doing: "pull", count: 1, waits: true });
	assert.equal(no(await fx.act({ action: "fixed", kept: ["bin"] })), "The user has just answered the card, so nothing was changed. End your turn.");
	assert.deepEqual(await fx.click(false), CLOSED, "one click at a time");
	fx.app().actions.cancel(fx.project);
	assert.equal(no(await waits), "Canceled. Nothing was changed.");
	// A file that got in the way during the wait is found under the hold.
	fx.lock.wait = undefined;
	const again = fx.click();
	await until(() => fx.lock.wait !== undefined);
	fx.put(fx.project, { "a.txt": "edited meanwhile\n" });
	(fx.lock.wait as unknown as (release: () => void) => void)(() => {});
	assert.equal(no(await again), "Commit a.txt first. This merge has its own version of it.");
	delete fx.lock.holder;
	// main moved: only Throw away helps.
	await fx.raw("commit", "-qam", "Mine again");
	await refused("main has moved since. Throw this away and pull again.");
	const before = await fx.folder();
	assert.deepEqual(await fx.click(false), { ok: true });
	assert.deepEqual([await fx.folder(), await fx.left()], [before, fx.NOTHING]);
	// The user brought it in themselves.
	const own = await ready(t);
	await own.raw("merge", "-q", "--ff-only", own.current().commit!);
	assert.deepEqual([await own.click(), own.state()[0]!.state, await own.left()], [{ ok: true }, "committed", own.NOTHING]);
});

test("fix: a restart keeps a finished one and its card, throws an unfinished one away with a line, and settles one whose commit is in the branch", async (t) => {
	const fx = await ready(t);
	const waiting = fx.current();
	await fx.restart();
	assert.deepEqual([fx.current(), (await fx.left()).folders], [waiting, [waiting.id]]);
	assert.ok((await fx.app().fixes.files(fx.project, waiting.card!)).ok);
	assert.deepEqual(await fx.click(), { ok: true });
	assert.deepEqual([(await fx.merges()).split(" ")[0], await fx.left()], [waiting.commit, fx.NOTHING]);

	const half = await clashing(t);
	const before = await half.folder();
	assert.ok((await half.fix()).ok);
	half.app().fixes.quit();
	half.app().fixes.closed(H);
	await half.restart();
	assert.deepEqual([half.state(), await half.folder(), await half.left()], [[], before, half.NOTHING]);
	const said = () => half.app().store.readConversation(half.project, H).flatMap((e) => e.type === "notice" ? [e.text] : []);
	assert.deepEqual(said(), [FIX_CUT_OFF]);
	await half.restart();
	assert.equal(said().length, 1, "said once");

	const moved = await ready(t);
	await moved.raw("merge", "-q", "--ff-only", moved.current().commit!);
	await moved.restart();
	assert.deepEqual([moved.state()[0]!.state, await moved.left()], ["committed", moved.NOTHING]);
});

test("fix, README's test 8: Lokkit gone after any saved step or git's: the user's branch has nothing or the whole merge, and nothing is left but a card that waits", async (t) => {
	/** Runs everything, and answers whether Lokkit lived through it. */
	const all = async (fx: Awaited<ReturnType<typeof clashing>>) => {
		if (!(await fx.fix().catch(() => ({ ok: false }))).ok) return false;
		fx.write({ "a.txt": "both\n" });
		if (!(await fx.act({ action: "fixed", kept: ["bin"] }).catch(() => ({ ok: false }))).ok) return false;
		return (await fx.click().catch(() => ({ ok: false }))).ok;
	};
	const after = async (dies: number) => {
		const fx = await clashing(t);
		const before = await fx.folder();
		await fx.restart(dies);
		await all(fx);
		const over = fx.app().calls() < dies;
		await fx.restart();
		const waits = fx.app().fixes.current(fx.project);
		const now = await fx.folder();
		if (waits) {
			assert.deepEqual([waits.state, now], ["ready", before], `after ${dies}`);
			assert.deepEqual(await fx.click(dies % 2 === 0), { ok: true }, `after ${dies}`);
		} else if (now.head === before.head) assert.deepEqual(now, before, `after ${dies}`);
		else assert.match(await fx.merges(), new RegExp(`^[0-9a-f]{40} ${fx.sides.ours} ${fx.sides.theirs} Merge main from origin$`), `after ${dies}`);
		assert.deepEqual(await fx.left(), fx.NOTHING, `after ${dies}`);
		assert.ok(fx.state().every((fix) => fix.worktree === undefined && (fix.state === "committed" || fix.state === "thrownAway")), `after ${dies}`);
		assert.ok((await fx.raw("fsck", "--no-dangling")) === "", `after ${dies}`);
		return { over, state: waits?.state ?? (now.head === before.head ? "nothing" : "merged") };
	};
	const seen: string[] = [];
	for (let first = 0, over = false; !over; first += 4) {
		const some = await Promise.all([0, 1, 2, 3].map((n) => after(first + n)));
		seen.push(...some.map((one) => one.state));
		over = some.some((one) => one.over);
		assert.ok(first < 40, "it never ends");
	}
	assert.deepEqual([...new Set(seen)], ["nothing", "ready", "merged"], "each way it can end was seen, in this order");
});

test("fix, invariant 2: only its own folder is worked in or removed, whatever stands at its place", async (t) => {
	const fx = await clashing(t);
	assert.ok((await fx.fix()).ok);
	const { worktree } = fx.current();
	const aside = join(fx.root, "aside");
	renameSync(worktree!, aside);
	symlinkSync(fx.other, worktree!);
	t.mock.method(console, "error", () => {});
	assert.match(no(await fx.act({ action: "fixed", kept: ["bin"] })), /^Not finished: Lokkit couldn't read /);
	fx.app().fixes.closed(H);
	await until(() => fx.app().fixes.current(fx.project) === undefined);
	await new Promise((r) => setTimeout(r, 50));
	assert.ok(existsSync(join(fx.other, "a.txt")) && lstatSync(worktree!).isSymbolicLink(), "nothing there was touched");
	assert.equal(fx.state()[0]!.worktree, worktree, "tried again when the project opens");
	rmSync(worktree!);
	await fx.restart();
	assert.deepEqual([await fx.left(), fx.state()], [fx.NOTHING, []]);
	assert.ok(existsSync(join(aside, "a.txt")));
});

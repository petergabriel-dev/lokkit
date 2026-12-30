// M10c (ADR-0032): commit offers against real git and a real store, with Sessions faked: its wait for
// the checkout, its notices and whether a conversation holds its claim.
import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { Git } from "./git.ts";
import { changedFiles, noOfferNotice, OFFER_CHANGED, Offers } from "./offers.ts";
import type { CheckoutWait } from "./policy.ts";
import { Store, StoreError } from "./store.ts";

const run = promisify(execFile);
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

async function fixture(t: TestContext) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-offers-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const home = join(root, "home");
	const project = join(root, "project");
	mkdirSync(home);
	mkdirSync(project);
	writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Test User\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n");
	const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1" };
	const raw = async (...args: string[]) => (await run("git", args, { cwd: project, env })).stdout.trim();
	const write = (name: string, text: string) => {
		mkdirSync(dirname(join(project, name)), { recursive: true });
		writeFileSync(join(project, name), text);
	};
	await raw("init", "-q");
	for (const name of ["a.txt", "b.txt", "shared.md", "before.txt"]) write(name, `${name}\n`);
	await raw("add", "-A");
	await raw("commit", "-q", "-m", "base");
	const store = new Store(join(root, "data"));
	const thread = (id: string) => ({ id, cli: "claude" as const, mode: "home" as const, createdAt: "2026-12-20T00:00:00.000Z", lastActiveAt: "2026-12-20T00:00:00.000Z" });
	store.upsertThread(project, thread(A));
	store.upsertThread(project, thread(B));
	const notices: { id: string; text: string }[] = [];
	const held = new Set<string>();
	const waits: { what: CheckoutWait; resolve: (release: (() => void) | undefined) => void }[] = [];
	const log: string[] = [];
	const sessions = {
		holds: (id: string) => held.has(id),
		checkout: () => { const [thread] = held; return thread ? { holder: { thread, name: thread } } : {}; },
		notice: (id: string, text: string) => void notices.push({ id, text }),
		waitForCheckout: (_project: string, what: CheckoutWait) => new Promise<(() => void) | undefined>((resolve) => waits.push({ what, resolve })),
	};
	/** Answers the oldest wait with a hold that logs its release. */
	const grant = async () => {
		await until(() => waits.length > 0);
		waits.shift()!.resolve(() => log.push("released"));
	};
	const git = new Git({ PATH: process.env.PATH, HOME: home });
	const offers = new Offers({ store, git, sessions });
	/** The app restarted: a new Offers on the same saved state, with nothing in memory. */
	const restarted = () => new Offers({ store, git, sessions });
	const saved = (id: string) => store.snapshot(project).offers!.find((o) => o.id === id);
	/** One Commit click, with the checkout given to it. */
	const commit = async (id: string, message = "m", by = offers) => {
		const pending = by.commit(1, project, id, message);
		await grant();
		return pending;
	};
	/** A claim's turn: fresh claim, then the edits, then its end. */
	const claim = async (id: string) => {
		held.add(id);
		await offers.claimed(project, id);
	};
	const release = async (id: string) => {
		held.delete(id);
		await offers.released(project, id);
	};
	return { project, raw, write, git, sessions, store, restarted, saved, commit, offers, notices, held, waits, grant, log, claim, release };
}

async function until(check: () => boolean): Promise<void> {
	for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
	assert.ok(check(), "timed out");
}

test("M10c T5: the snapshot is taken before claim_checkout answers; a file changed during the claim is a candidate, a file only dirty before is not, a file cleaned is not", async (t) => {
	const fx = await fixture(t);
	fx.write("before.txt", "the user's change, before the claim\n");
	fx.write("b.txt", "dirty before, committed during the claim\n");
	await fx.claim(A); // resolves only once the checkout is fingerprinted
	fx.write("a.txt", "the conversation's change\n");
	fx.write("new/file.ts", "a new file\n");
	await fx.raw("commit", "-q", "-m", "by hand", "--", "b.txt");
	const { offer: made, dropped } = await fx.offers.offer(fx.project, A, ["a.txt", "new/file.ts", "before.txt", "b.txt", "../out", ".claude/settings.json"], "  Fix a and add a file  ");
	const offer = made!;
	assert.deepEqual(offer.files, ["a.txt", "new/file.ts"]);
	assert.equal(offer.message, "Fix a and add a file");
	assert.deepEqual(dropped.map((d) => d.path), ["before.txt", "b.txt", "../out", ".claude/settings.json"]);
	assert.match(dropped[0].reason, /didn't change during your claim/);
	assert.match(dropped[2].reason, /isn't a path inside the project/);
	assert.match(dropped[3].reason, /agent settings/);

	// A file changed before the claim and again during it counts: its content differs.
	fx.write("before.txt", "and changed again during the claim\n");
	assert.deepEqual((await fx.offers.offer(fx.project, A, ["before.txt"], "m")).offer!.files, ["before.txt"]);
	// Nothing left: refused, nothing saved.
	const kept = fx.store.snapshot(fx.project).offers!.length;
	await assert.rejects(fx.offers.offer(fx.project, A, ["b.txt"], "m"), StoreError);
	await assert.rejects(fx.offers.offer(fx.project, A, ["a.txt"], ""), /commit message is 1 to/);
	assert.equal(fx.store.snapshot(fx.project).offers!.length, kept);
	// Pure diff rule.
	assert.deepEqual([...changedFiles(new Map([["x", "1"], ["y", "1"]]), new Map([["x", "1"], ["y", "2"], ["z", "1"]]))], [["y", "2"], ["z", "1"]]);
});

test("M10c T5: release with changes and no offer posts the notice once; with an offer, none", async (t) => {
	const fx = await fixture(t);
	await fx.claim(A);
	fx.write("a.txt", "changed\n");
	await fx.release(A);
	assert.deepEqual(fx.notices, [{ id: A, text: "Changed with no commit offer: a.txt. Ask for one, or commit them with git." }]);
	await fx.release(A);
	assert.equal(fx.notices.length, 1, "once");

	await fx.claim(B);
	fx.write("b.txt", "changed\n");
	await fx.offers.offer(fx.project, B, ["b.txt"], "B");
	await fx.release(B);
	assert.equal(fx.notices.length, 1, "no notice after an offer");

	await fx.claim(A);
	await fx.release(A);
	assert.equal(fx.notices.length, 1, "no notice when nothing changed");
	assert.equal(noOfferNotice(Array.from({ length: 12 }, (_, i) => `f${i}`)), "Changed with no commit offer: f0, f1, f2, f3, f4, f5, f6, f7, f8, f9 and 2 more. Ask for one, or commit them with git.");
});

test("M10c T5: a late offer uses the last claim's changes, still uncommitted with the same fingerprint; a newer claim replaces them", async (t) => {
	const fx = await fixture(t);
	await assert.rejects(fx.offers.offer(fx.project, A, ["a.txt"], "m"), /no change of yours to offer/);
	await fx.claim(A);
	fx.write("a.txt", "A's edit\n");
	fx.write("b.txt", "A's other edit\n");
	await fx.release(A);
	// Later, with no claim: a.txt is as A left it; b.txt was changed again by someone else.
	fx.write("b.txt", "someone else's edit\n");
	const late = await fx.offers.offer(fx.project, A, ["a.txt", "b.txt"], "Late offer");
	assert.deepEqual(late.offer!.files, ["a.txt"]);
	assert.match(late.dropped[0].reason, /isn't as your last claim left it/);
	// A newer claim with no change replaces the last claim's record.
	await fx.claim(A);
	await fx.release(A);
	await assert.rejects(fx.offers.offer(fx.project, A, ["a.txt"], "m"), StoreError);
});

test("M10c T5: commit waits for a held claim, commits under the hold, releases in finally, and Cancel leaves the offer unchanged", async (t) => {
	const fx = await fixture(t);
	await fx.claim(A);
	fx.write("a.txt", "A's edit\n");
	const offer = (await fx.offers.offer(fx.project, A, ["a.txt"], "Agent's message")).offer!;
	await fx.release(A);
	const head = await fx.raw("rev-parse", "HEAD");

	// Cancel: nothing committed, the offer as it was.
	const canceled = fx.offers.commit(1, fx.project, offer.id, "Edited message");
	await until(() => fx.waits.length === 1);
	assert.deepEqual(fx.waits[0].what, { offer: offer.id });
	fx.waits.shift()!.resolve(undefined);
	assert.deepEqual(await canceled, { ok: false, error: "Canceled.", canceled: true });
	assert.equal(await fx.raw("rev-parse", "HEAD"), head);
	assert.equal(fx.store.snapshot(fx.project).offers![0].state, "offered");

	// Waits until the hold comes, then commits the edited message with the trailer, and releases.
	const committing = fx.offers.commit(1, fx.project, offer.id, "Edited message");
	await until(() => fx.waits.length === 1);
	assert.equal(await fx.raw("rev-parse", "HEAD"), head, "nothing before the hold");
	await fx.grant();
	const done = await committing;
	assert.ok(done.ok);
	assert.equal(done.offer.state, "committed");
	assert.equal(done.offer.commit!.branch, "main");
	assert.equal(done.offer.commit!.sha, await fx.raw("rev-parse", "HEAD"));
	assert.equal(await fx.raw("log", "-1", "--format=%B"), `Edited message\n\nLokkit-Conversation: ${A}`);
	assert.deepEqual(fx.log, ["released"]);

	// A settled offer is refused before any wait; a refusal under the hold still releases.
	assert.deepEqual(await fx.offers.commit(1, fx.project, offer.id, "again"), { ok: false, error: "That offer is already committed." });
	await fx.claim(B);
	fx.write("b.txt", "B's edit\n");
	const second = (await fx.offers.offer(fx.project, B, ["b.txt"], "B")).offer!;
	await fx.raw("checkout", "-q", "--detach");
	const refused = fx.offers.commit(1, fx.project, second.id, "B");
	await fx.grant();
	assert.deepEqual(await refused, { ok: false, error: "The project isn't on a branch, so Lokkit won't commit. Check out a branch, then Commit again." });
	assert.deepEqual(fx.log, ["released", "released"]);
	assert.equal(fx.store.snapshot(fx.project).offers!.find((o) => o.id === second.id)!.state, "offered");
	assert.equal(fx.waits.length, 0);
});

test("M10c T5: the shared-file rule: the first commit takes the file and the other offer records it; an offer with nothing left records empty", async (t) => {
	const fx = await fixture(t);
	await fx.claim(A);
	fx.write("shared.md", "A's line\n");
	fx.write("a.txt", "A's edit\n");
	const first = (await fx.offers.offer(fx.project, A, ["shared.md", "a.txt"], "A")).offer!;
	await fx.release(A);
	await fx.claim(B);
	fx.write("shared.md", "A's line\nB's line\n");
	fx.write("b.txt", "B's edit\n");
	const second = (await fx.offers.offer(fx.project, B, ["shared.md", "b.txt"], "B")).offer!;
	await fx.release(B);
	fx.store.upsertThread(fx.project, { ...fx.store.snapshot(fx.project).threads[0]!, id: C });
	await fx.claim(C);
	fx.write("shared.md", "A's line\nB's line\nC's line\n");
	const third = (await fx.offers.offer(fx.project, C, ["shared.md"], "C only shared")).offer!;
	await fx.release(C);
	assert.deepEqual(fx.saved(first.id)!.changed, ["shared.md"], "A's and B's say it changed since");

	// L25: A's offer isn't for what B and C wrote, so its first Commit asks for a look, and the next one is for that.
	assert.deepEqual(await fx.commit(first.id, "A"), { ok: false, error: OFFER_CHANGED });

	const one = fx.offers.commit(1, fx.project, first.id, "A");
	await fx.grant();
	const a = await one;
	assert.ok(a.ok);
	assert.deepEqual(a.offer.commit!.files.sort(), ["a.txt", "shared.md"]);
	const offers = fx.store.snapshot(fx.project).offers!;
	assert.deepEqual(offers.find((o) => o.id === second.id)!.taken, [{ path: "shared.md", offer: first.id, sha: a.offer.commit!.sha }]);

	const two = fx.offers.commit(1, fx.project, second.id, "B");
	await fx.grant();
	const b = await two;
	assert.ok(b.ok);
	assert.deepEqual(b.offer.commit!.files, ["b.txt"], "only what no other commit took");

	assert.equal(fx.saved(third.id)!.state, "empty", "its only file went in with A's commit: no dead Commit (L25)");
	assert.deepEqual(await fx.offers.commit(1, fx.project, third.id, "C only shared"), { ok: false, error: "That offer has nothing left to commit." });
	assert.equal(await fx.raw("status", "--porcelain"), "");
});

// ── L25: one actionable offer per file (Chat.md, "CommitOfferCard") ──

test("L25: a repeat updates the conversation's open offer, a partial overlap offers only the new files, and no open offer gains a file", async (t) => {
	const fx = await fixture(t);
	await fx.claim(A);
	fx.write("a.txt", "one\n");
	fx.write("b.txt", "one\n");
	const first = (await fx.offers.offer(fx.project, A, ["a.txt", "b.txt"], "Both")).offer!;
	await fx.release(A);

	// Exactly again, unchanged, late: the same offer, and nothing else.
	const exact = await fx.offers.offer(fx.project, A, ["a.txt", "b.txt"], "Both, reworded");
	assert.equal(exact.offer, undefined);
	assert.deepEqual(exact.again.map((a) => [a.offer.id, a.files]), [[first.id, ["a.txt", "b.txt"]]]);
	assert.deepEqual([fx.saved(first.id)!.message, fx.saved(first.id)!.at], ["Both, reworded", first.at]);
	fx.store.declineOffer(fx.project, first.id);

	// One of its files changed again, and a new one: the first is updated, the second gets its own offer.
	await fx.claim(A);
	fx.write("a.txt", "two\n");
	fx.write("new.txt", "new\n");
	const part = await fx.offers.offer(fx.project, A, ["a.txt", "new.txt"], "A again and a new file");
	await fx.release(A);
	assert.deepEqual(part.offer!.files, ["new.txt"]);
	assert.deepEqual(part.again.map((a) => [a.offer.id, a.files]), [[first.id, ["a.txt"]]]);
	const kept = fx.saved(first.id)!;
	assert.deepEqual([kept.files, kept.message, kept.state, kept.changed], [["a.txt", "b.txt"], "Both, reworded", "declined", undefined], "its other file, message and Not now stay");
	assert.equal(fx.store.snapshot(fx.project).offers!.length, 2);

	// It commits what was last offered, and only its own files, as its own conversation.
	const done = await fx.commit(first.id, "The user's words");
	assert.ok(done.ok, JSON.stringify(done));
	assert.deepEqual(done.offer.commit!.files.sort(), ["a.txt", "b.txt"]);
	assert.equal(await fx.raw("show", "HEAD:a.txt"), "two");
	assert.equal(await fx.raw("log", "-1", "--format=%B"), `The user's words\n\nLokkit-Conversation: ${A}`);
	assert.equal(await fx.raw("status", "--porcelain"), "?? new.txt");
});

test("L25: two conversations keep their own offers of one file, after a restart too", async (t) => {
	const fx = await fixture(t);
	await fx.claim(A);
	fx.write("shared.md", "A\n");
	const a = (await fx.offers.offer(fx.project, A, ["shared.md"], "A's")).offer!;
	await fx.release(A);
	await fx.claim(B);
	fx.write("shared.md", "A and B\n");
	const saved = await fx.offers.offer(fx.project, B, ["shared.md"], "B's");
	await fx.release(B);
	assert.deepEqual(saved.again, [], "another conversation's offer is never updated");
	assert.deepEqual([fx.saved(a.id)!.message, fx.saved(a.id)!.changed, fx.saved(saved.offer!.id)!.changed], ["A's", ["shared.md"], undefined]);

	const again = fx.restarted();
	assert.deepEqual(await fx.commit(a.id, "A's", again), { ok: false, error: OFFER_CHANGED });
	const done = await fx.commit(saved.offer!.id, "B's", again);
	assert.ok(done.ok);
	assert.equal(await fx.raw("log", "-1", "--format=%B"), `B's\n\nLokkit-Conversation: ${B}`);
	assert.deepEqual([fx.saved(a.id)!.state, fx.saved(a.id)!.taken.map((x) => x.offer)], ["empty", [saved.offer!.id]]);
});

test("L25: a file committed with git or put back is retired for good, at open, at a claim and under Commit; staging is no change", async (t) => {
	const fx = await fixture(t);
	await fx.claim(A);
	for (const name of ["a.txt", "b.txt", "shared.md"]) fx.write(name, "edit\n");
	const all = (await fx.offers.offer(fx.project, A, ["a.txt", "b.txt", "shared.md"], "All")).offer!;
	await fx.offers.reconcile(fx.project);
	await fx.release(A);
	await fx.raw("add", "b.txt");
	await fx.raw("commit", "-q", "-m", "by hand", "--", "a.txt");
	await fx.restarted().reconcile(fx.project);
	assert.deepEqual([fx.saved(all.id)!.clean, fx.saved(all.id)!.changed, fx.saved(all.id)!.state], [["a.txt"], undefined, "offered"]);

	// Edited again: the retired file doesn't come back into the old offer; it gets its own.
	await fx.claim(A);
	fx.write("a.txt", "later edit\n");
	const next = await fx.offers.offer(fx.project, A, ["a.txt"], "Later");
	await fx.release(A);
	assert.deepEqual([next.offer!.files, next.again], [["a.txt"], []]);

	// Put back, found only by the click: the rest goes in, and an offer with nothing left settles with no commit.
	await fx.raw("checkout", "-q", "HEAD", "--", "b.txt");
	const done = await fx.commit(all.id);
	assert.ok(done.ok);
	assert.deepEqual([done.offer.commit!.files, done.offer.clean], [["shared.md"], ["a.txt", "b.txt"]]);
	const head = await fx.raw("rev-parse", "HEAD");
	await fx.raw("checkout", "-q", "HEAD", "--", "a.txt");
	const empty = await fx.commit(next.offer!.id);
	assert.ok(empty.ok);
	assert.deepEqual([empty.offer.state, await fx.raw("rev-parse", "HEAD")], ["empty", head]);
	const before = JSON.stringify(fx.store.snapshot(fx.project));
	await fx.offers.reconcile(fx.project);
	assert.equal(JSON.stringify(fx.store.snapshot(fx.project)), before);
});

test("L25: a change while Commit waits, even one offered again, commits nothing; the next Commit is for what was there then; one from before this counts as changed", async (t) => {
	const fx = await fixture(t);
	await fx.claim(A);
	fx.write("a.txt", "one\n");
	fx.write("b.txt", "one\n");
	const { id } = (await fx.offers.offer(fx.project, A, ["a.txt", "b.txt"], "m")).offer!;
	const head = await fx.raw("rev-parse", "HEAD");

	const waiting = fx.offers.commit(1, fx.project, id, "m");
	await until(() => fx.waits.length === 1);
	fx.write("a.txt", "two\n");
	await fx.offers.offer(fx.project, A, ["a.txt"], "m again");
	await fx.release(A);
	await fx.grant();
	assert.deepEqual(await waiting, { ok: false, error: OFFER_CHANGED }, "the click was for the contents before");

	// Changed by hand: refused, looked at, changed once more: refused again. Nothing is committed in part.
	fx.write("b.txt", "by hand\n");
	assert.deepEqual(await fx.commit(id), { ok: false, error: OFFER_CHANGED });
	assert.deepEqual(fx.saved(id)!.changed, ["b.txt"]);
	fx.write("b.txt", "by hand, again\n");
	assert.deepEqual(await fx.commit(id), { ok: false, error: OFFER_CHANGED });
	assert.equal(await fx.raw("rev-parse", "HEAD"), head);
	assert.equal((await fx.commit(id)).ok, true);
	assert.deepEqual([await fx.raw("show", "HEAD:a.txt"), await fx.raw("show", "HEAD:b.txt")], ["two", "by hand, again"]);
	assert.equal(fx.log.length, 4, "every hold is released");

	// An offer saved before contents were.
	fx.write("shared.md", "old offer\n");
	const old = fx.store.addOffer(fx.project, A, ["shared.md"], "Old").offer!;
	await fx.offers.reconcile(fx.project);
	assert.equal(fx.saved(old.id)!.changed, undefined);
	assert.deepEqual(await fx.commit(old.id), { ok: false, error: OFFER_CHANGED });
	await fx.offers.reconcile(fx.project);
	assert.deepEqual(fx.saved(old.id)!.changed, ["shared.md"]);
	assert.equal((await fx.commit(old.id)).ok, true);
});

test("L25: a double click makes one commit; a file that became a folder is never committed for its offer; an offer isn't checked while the checkout is held", async (t) => {
	const fx = await fixture(t);
	await fx.claim(A);
	fx.write("a.txt", "edit\n");
	fx.write("b.txt", "edit\n");
	const a = (await fx.offers.offer(fx.project, A, ["a.txt"], "a")).offer!;
	const b = (await fx.offers.offer(fx.project, A, ["b.txt"], "b")).offer!;
	// Mid-turn the agent puts it back for a moment: nothing is retired.
	await fx.raw("stash", "-q");
	await fx.offers.reconcile(fx.project);
	await fx.raw("stash", "pop", "-q");
	await fx.release(A);
	assert.equal(fx.saved(a.id)!.clean, undefined);

	const clicks = [fx.offers.commit(1, fx.project, a.id, "a"), fx.offers.commit(1, fx.project, a.id, "a")];
	await fx.grant();
	const [one, two] = await Promise.all(clicks);
	assert.ok(one!.ok);
	assert.deepEqual(two, one);
	assert.equal(await fx.raw("rev-list", "--count", "HEAD"), "2");

	rmSync(join(fx.project, "b.txt"));
	fx.write("b.txt/inside.txt", "never offered\n");
	assert.deepEqual(await fx.commit(b.id), { ok: false, error: OFFER_CHANGED });
	assert.deepEqual(await fx.commit(b.id), { ok: false, error: "One of these files is a folder now, so Lokkit won't commit it. Commit it with git." });
	assert.equal(await fx.raw("rev-list", "--count", "HEAD"), "2");
});

test("whose, the files panel: an open offer and a last claim name their conversations, an edit since names nobody, and a restart keeps only the offers", async (t) => {
	const fx = await fixture(t);
	const who = async (paths: string[], by = fx.offers) => Object.fromEntries((await by.whose(fx.project, paths)).changed);
	fx.write("before.txt", "by hand\n");
	await fx.claim(A);
	for (const name of ["a.txt", "b.txt", "shared.md", "new.txt"]) fx.write(name, "A's\n");
	await fx.offers.offer(fx.project, A, ["a.txt", "shared.md"], "m");
	await fx.release(A);
	await fx.claim(B);
	fx.write("shared.md", "B's\n");
	rmSync(join(fx.project, "new.txt"));
	await fx.release(B);
	const all = ["a.txt", "b.txt", "before.txt", "shared.md"];
	// shared.md is in A's offer, and as B left it. before.txt was edited by hand: nobody is named.
	assert.deepEqual(await who(all), { "a.txt": [A], "b.txt": [A], "shared.md": [A, B] });
	// Staging isn't an edit.
	await fx.raw("add", "b.txt");
	assert.deepEqual((await who(all))["b.txt"], [A]);
	// Edited since: not as the claim left it any more. An open offer still has its file.
	fx.write("b.txt", "by hand\n");
	fx.write("a.txt", "by hand\n");
	assert.deepEqual(await who(all), { "a.txt": [A], "shared.md": [A, B] });
	// A file that was offered and is left out by a commit isn't the offer's any more.
	const offer = fx.store.snapshot(fx.project).offers![0]!;
	assert.deepEqual(await who(all, fx.restarted()), { "a.txt": [A], "shared.md": [A] });
	await fx.raw("commit", "-qm", "by hand", "--", "a.txt");
	await fx.offers.reconcile(fx.project);
	fx.write("a.txt", "new edit\n");
	assert.deepEqual(await who(["a.txt"]), {});
	assert.equal(fx.saved(offer.id)!.state, "offered");
	assert.deepEqual(await fx.offers.whose(fx.project, []), { changed: new Map() });
});

test("whose, the files panel: what a conversation is editing is what changed since its claim began, and every file where Lokkit couldn't read the folder then", async (t) => {
	const fx = await fixture(t);
	fx.write("before.txt", "by hand\n");
	fx.write("b.txt", "by hand\n");
	const editing = async (by = fx.offers) => {
		const { editing } = await by.whose(fx.project, ["a.txt", "b.txt", "before.txt"]);
		return editing && [editing.conversation, ...[...editing.files].sort()];
	};
	assert.equal(await editing(), undefined);
	await fx.claim(A);
	assert.deepEqual(await editing(), [A]);
	fx.write("a.txt", "A's\n");
	fx.write("b.txt", "A's too\n");
	assert.deepEqual(await editing(), [A, "a.txt", "b.txt"]);
	await fx.release(A);
	assert.equal(await editing(), undefined);
	// Lokkit couldn't read the folder when it granted the claim.
	const blind = new Offers({ store: fx.store, sessions: fx.sessions, git: { fingerprint: (project, paths) => paths ? fx.git.fingerprint(project, paths) : Promise.reject(new Error("too many files")), commitOffer: fx.git.commitOffer.bind(fx.git) } });
	fx.held.add(B);
	await blind.claimed(fx.project, B);
	assert.deepEqual(await editing(blind), [B, "a.txt", "b.txt", "before.txt"]);
	// Nor does it know of a claim it wasn't told about.
	assert.deepEqual(await editing(fx.restarted()), [B, "a.txt", "b.txt", "before.txt"]);
});

// ── ADR-0055: a switch or a pull that Lokkit makes under the conversation's own claim ──

/** main, and `other` with one more commit and another .gitignore; `local.log` is ignored on main only. */
async function branched(t: TestContext) {
	const fx = await fixture(t);
	fx.write(".gitignore", "*.log\n");
	await fx.raw("add", "-A");
	await fx.raw("commit", "-q", "-m", "ignore");
	await fx.raw("switch", "-q", "-c", "other");
	fx.write(".gitignore", "");
	fx.write("theirs.txt", "theirs\n");
	await fx.raw("add", "-A");
	await fx.raw("commit", "-q", "-m", "theirs");
	await fx.raw("switch", "-q", "main");
	fx.write("local.log", "a log\n");
	const move = (id: string, ...args: string[]) => fx.offers.moved(fx.project, id, () => fx.raw(...args));
	return { ...fx, move };
}

test("git, rule 4: after a switch under its own claim a conversation offers what it edited before and after, not what the switch left uncommitted", async (t) => {
	const fx = await branched(t);
	fx.write("before.txt", "the user's\n");
	await fx.claim(A);
	fx.write("a.txt", "edited before\n");
	fx.write("new.txt", "new before\n");
	await fx.move(A, "switch", "-q", "other");
	assert.match(await fx.raw("status", "--porcelain"), /\?\? local\.log/, "the other branch doesn't ignore it");
	fx.write("b.txt", "edited after\n");
	const { offer, dropped } = await fx.offers.offer(fx.project, A, ["a.txt", "new.txt", "b.txt", "local.log", "before.txt", "theirs.txt"], "m");
	assert.deepEqual([offer!.files, dropped.map((d) => d.path)], [["a.txt", "new.txt", "b.txt"], ["local.log", "before.txt", "theirs.txt"]]);
	// One that the move left uncommitted, and the conversation then edits, is its change.
	fx.write("local.log", "edited\n");
	assert.deepEqual((await fx.offers.offer(fx.project, A, ["local.log"], "m")).offer!.files, ["local.log"]);
});

test("git, rule 4: an edit before and one after a pull; the claim's end names those two alone, and a file with the user's change stays the user's", async (t) => {
	const fx = await branched(t);
	fx.write("before.txt", "the user's\n");
	await fx.raw("add", "before.txt");
	await fx.claim(A);
	fx.write("a.txt", "before\n");
	await fx.move(A, "merge", "-q", "--ff-only", "other");
	// Only git's letters change: the file holds what it held.
	await fx.move(A, "reset", "-q");
	fx.write("b.txt", "after\n");
	await fx.release(A);
	assert.deepEqual(fx.notices.map((n) => n.text), ["Changed with no commit offer: a.txt, b.txt. Ask for one, or commit them with git."]);
});

test("git, rule 4: a move that failed changes nothing of the claim, and its error comes through; without a claim, or another's, it only moves", async (t) => {
	const fx = await branched(t);
	await fx.claim(A);
	fx.write("a.txt", "mine\n");
	await assert.rejects(fx.move(A, "switch", "-q", "no-such-branch"));
	assert.equal(await fx.move(B, "rev-parse", "--abbrev-ref", "HEAD"), "main");
	fx.write("b.txt", "mine too\n");
	assert.deepEqual((await fx.offers.offer(fx.project, A, ["a.txt", "b.txt"], "m")).offer!.files, ["a.txt", "b.txt"]);
});

test("git, rule 4: an offer made during the move waits for its end; a folder that can't be read around it gives no offer, and no wrong one", async (t) => {
	const fx = await branched(t);
	await fx.claim(A);
	fx.write("a.txt", "mine\n");
	const gate = Promise.withResolvers<void>();
	const moving = fx.offers.moved(fx.project, A, () => gate.promise.then(() => fx.raw("switch", "-q", "other")));
	let made = false;
	const offer = fx.offers.offer(fx.project, A, ["a.txt", "local.log"], "m").finally(() => { made = true; });
	await new Promise((resolve) => setTimeout(resolve, 60));
	assert.equal(made, false);
	gate.resolve();
	await moving;
	assert.deepEqual((await offer).offer!.files, ["a.txt"]);

	const { fingerprint } = fx.git;
	fx.git.fingerprint = () => Promise.reject(new Error("no"));
	await fx.move(A, "switch", "-q", "main");
	fx.git.fingerprint = fingerprint;
	await assert.rejects(fx.offers.offer(fx.project, A, ["a.txt"], "m"), /couldn't read the folder around a switch or a pull/);
});

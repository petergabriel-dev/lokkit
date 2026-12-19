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
import { changedFiles, noOfferNotice, Offers } from "./offers.ts";
import type { CheckoutWait } from "./policy.ts";
import { Store, StoreError } from "./store.ts";

const run = promisify(execFile);
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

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
		notice: (id: string, text: string) => void notices.push({ id, text }),
		waitForCheckout: (_project: string, what: CheckoutWait) => new Promise<(() => void) | undefined>((resolve) => waits.push({ what, resolve })),
	};
	/** Answers the oldest wait with a hold that logs its release. */
	const grant = async () => {
		await until(() => waits.length > 0);
		waits.shift()!.resolve(() => log.push("released"));
	};
	const offers = new Offers({ store, git: new Git({ PATH: process.env.PATH, HOME: home }), sessions });
	/** A claim's turn: fresh claim, then the edits, then its end. */
	const claim = async (id: string) => {
		held.add(id);
		await offers.claimed(project, id);
	};
	const release = async (id: string) => {
		held.delete(id);
		await offers.released(project, id);
	};
	return { project, raw, write, store, offers, notices, held, waits, grant, log, claim, release };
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
	const { offer, dropped } = await fx.offers.offer(fx.project, A, ["a.txt", "new/file.ts", "before.txt", "b.txt", "../out", ".claude/settings.json"], "  Fix a and add a file  ");
	assert.deepEqual(offer.files, ["a.txt", "new/file.ts"]);
	assert.equal(offer.message, "Fix a and add a file");
	assert.deepEqual(dropped.map((d) => d.path), ["before.txt", "b.txt", "../out", ".claude/settings.json"]);
	assert.match(dropped[0].reason, /didn't change during your claim/);
	assert.match(dropped[2].reason, /isn't a path inside the project/);
	assert.match(dropped[3].reason, /agent settings/);

	// A file changed before the claim and again during it counts: its content differs.
	fx.write("before.txt", "and changed again during the claim\n");
	assert.deepEqual((await fx.offers.offer(fx.project, A, ["before.txt"], "m")).offer.files, ["before.txt"]);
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
	assert.deepEqual(late.offer.files, ["a.txt"]);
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
	const { offer } = await fx.offers.offer(fx.project, A, ["a.txt"], "Agent's message");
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
	const second = (await fx.offers.offer(fx.project, B, ["b.txt"], "B")).offer;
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
	const first = (await fx.offers.offer(fx.project, A, ["shared.md", "a.txt"], "A")).offer;
	await fx.release(A);
	await fx.claim(B);
	fx.write("shared.md", "A's line\nB's line\n");
	fx.write("b.txt", "B's edit\n");
	const second = (await fx.offers.offer(fx.project, B, ["shared.md", "b.txt"], "B")).offer;
	const third = (await fx.offers.offer(fx.project, B, ["shared.md"], "B only shared")).offer;
	await fx.release(B);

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

	const three = fx.offers.commit(1, fx.project, third.id, "B only shared");
	await fx.grant();
	const c = await three;
	assert.ok(c.ok);
	assert.equal(c.offer.state, "empty");
	assert.equal(await fx.raw("status", "--porcelain"), "");
});

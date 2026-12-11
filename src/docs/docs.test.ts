import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { DocsWriteError, applyInit, check, planInit, rebuildIndex, update } from "./docs.ts";
import { SPOKE_MARKER_END, SPOKE_MARKER_START, pointerBlock, renderDecisionIndex } from "./format.ts";

const INDEX = "docs/engineering/decisions/README.md";
const MANIFEST = "docs/engineering/manifest.json";

function tempRepo(t: TestContext): string {
	const dir = mkdtempSync(join(tmpdir(), "lokkit-docs-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function put(root: string, path: string, content: string): void {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), content);
}

function read(root: string, path: string): string {
	return readFileSync(join(root, path), "utf-8");
}

/** Every file under `root`: its bytes and mtime, keyed by relative path. */
function snapshot(root: string): Map<string, string> {
	const files = new Map<string, string>();
	const walk = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) walk(path);
			else files.set(relative(root, path), `${statSync(path).mtimeMs}:${readFileSync(path, "base64")}`);
		}
	};
	walk(root);
	return files;
}

function adr(id: string, extra: Record<string, string> = {}): string {
	const fields = { id, title: `Title ${id}`, status: "Active", date: "2026-12-09", readWhen: "always", ...extra };
	return `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n\n# ${id}\n`;
}

/** A freshly initialized repository with one ADR and an up-to-date index. */
async function initialized(t: TestContext): Promise<string> {
	const root = tempRepo(t);
	put(root, "docs/engineering/decisions/ADR-0001-first.md", adr("ADR-0001"));
	await applyInit(root, await planInit(root));
	return root;
}

test("planInit writes nothing and lists what init would do", async (t) => {
	const root = tempRepo(t);
	const plan = await planInit(root);
	assert.deepEqual(readdirSync(root), []);
	assert.deepEqual(plan.skip, []);
	assert.deepEqual(plan.pointerBlocks, ["AGENTS.md", "CLAUDE.md"]);
	assert.ok(plan.create.some((file) => file.path === MANIFEST));
	assert.deepEqual(plan.create.find((file) => file.path === INDEX)?.content, renderDecisionIndex([]));
});

test("init on an empty repository gives one that passes check", async (t) => {
	const root = tempRepo(t);
	const result = await applyInit(root, await planInit(root));
	assert.equal(result.created.length, 9);
	assert.deepEqual(result.pointerBlocks, ["AGENTS.md", "CLAUDE.md"]);
	assert.equal(read(root, "AGENTS.md"), pointerBlock());
	assert.equal(read(root, INDEX), renderDecisionIndex([]));
	assert.equal(JSON.parse(read(root, MANIFEST)).managedBy, "lokkit");
	assert.deepEqual(await check(root), { errors: [], warnings: [] });
});

test("init never overwrites existing files, the manifest included", async (t) => {
	const root = tempRepo(t);
	const piManifest = JSON.stringify({ version: 1, kind: "engineering-docs", managedBy: "pi-docs-extension", canonicalDocs: [] });
	put(root, MANIFEST, piManifest);
	put(root, "docs/engineering/README.md", "custom readme\n");
	put(root, "AGENTS.md", "Hand-written\n");

	const plan = await planInit(root);
	assert.ok(plan.skip.includes(MANIFEST) && plan.skip.includes("docs/engineering/README.md"));
	put(root, "docs/engineering/traps.md", "written after the plan\n");
	const result = await applyInit(root, plan);

	assert.equal(read(root, MANIFEST), piManifest);
	assert.equal(read(root, "docs/engineering/README.md"), "custom readme\n");
	assert.equal(read(root, "docs/engineering/traps.md"), "written after the plan\n");
	assert.ok(result.skipped.includes("docs/engineering/traps.md"));
	assert.equal(read(root, "AGENTS.md"), "Hand-written\n\n" + pointerBlock());
});

test("update rebuilds stale files, keeps hand-written text, then writes nothing", async (t) => {
	const root = await initialized(t);
	put(root, "docs/engineering/decisions/ADR-0002-second.md", adr("ADR-0002"));
	const stale = `${SPOKE_MARKER_START}\nold body\n${SPOKE_MARKER_END}\n`;
	put(root, "CLAUDE.md", `# Mine\r\n\r\n${stale}\r\nAfter the block.\r\n`);

	const first = await update(root);
	assert.deepEqual(first, { errors: [], written: [INDEX, "CLAUDE.md"], unchanged: ["AGENTS.md"] });
	assert.match(read(root, INDEX), /\| ADR-0002 \| Active \| Title ADR-0002 \| always \|/);
	assert.equal(read(root, "CLAUDE.md"), `# Mine\r\n\r\n${pointerBlock()}\r\nAfter the block.\r\n`);

	const before = snapshot(root);
	assert.deepEqual(await update(root), { errors: [], written: [], unchanged: [INDEX, "AGENTS.md", "CLAUDE.md"] });
	assert.deepEqual(snapshot(root), before);
});

test("rebuildIndex rewrites only the decisions index, never AGENTS.md or CLAUDE.md", async (t) => {
	const root = await initialized(t);
	put(root, "docs/engineering/decisions/ADR-0002-second.md", adr("ADR-0002"));
	put(root, INDEX, "<<<<<<< ours\nconflicted\n>>>>>>> theirs\n");
	const stale = `${SPOKE_MARKER_START}\nold body\n${SPOKE_MARKER_END}\n`;
	put(root, "CLAUDE.md", stale);
	const spokes = () => ["AGENTS.md", "CLAUDE.md"].map((file) => snapshot(root).get(file));
	const before = spokes();
	assert.deepEqual(await rebuildIndex(root), { errors: [], written: [INDEX], unchanged: [] });
	assert.match(read(root, INDEX), /\| ADR-0001 [^\n]*\n\| ADR-0002 /);
	assert.deepEqual(spokes(), before, "the pointer files are untouched, even a stale one");
	assert.deepEqual(await rebuildIndex(root), { errors: [], written: [], unchanged: [INDEX] });
	put(root, MANIFEST, "{");
	assert.match(JSON.stringify(await rebuildIndex(root)), /Invalid JSON/);
});

test("a pointer file with a stray or extra start marker is reported and never written", async (t) => {
	const root = await initialized(t);
	// The reviewer's case (F9): a merge appends a block, and the next one would delete "my own notes".
	const orphan = `top\n${SPOKE_MARKER_START}\nmy own notes\n`;
	const twice = `${pointerBlock()}\nmine\n${pointerBlock()}`;
	put(root, "AGENTS.md", orphan);
	put(root, "CLAUDE.md", twice);
	const before = snapshot(root);

	const checked = await check(root);
	assert.deepEqual(checked.errors, [
		{ path: "AGENTS.md", message: "Pointer start marker with no end marker after it; fix the markers by hand, then run lokkit docs update" },
		{ path: "CLAUDE.md", message: "More than one pointer start marker; keep one pointer block, then run lokkit docs update" },
	]);
	for (let run = 0; run < 2; run++) {
		const result = await update(root);
		assert.deepEqual(result.errors.map((e) => e.path), ["AGENTS.md", "CLAUDE.md"]);
		assert.match(result.errors[0]!.message, /^Left unchanged: Pointer start marker with no end marker/);
		assert.deepEqual(result.written, []);
	}
	assert.deepEqual(await planInit(root).then((plan) => plan.pointerBlocks), []);
	await applyInit(root, await planInit(root));
	assert.deepEqual(snapshot(root), before, "nothing was written");
	assert.equal(read(root, "AGENTS.md"), orphan);

	// A file that gains a stray marker between planning and applying init isn't written either.
	put(root, "AGENTS.md", "top\n");
	const plan = await planInit(root);
	assert.deepEqual(plan.pointerBlocks, ["AGENTS.md"]);
	put(root, "AGENTS.md", orphan);
	assert.deepEqual((await applyInit(root, plan)).pointerBlocks, []);
	assert.equal(read(root, "AGENTS.md"), orphan);

	// Fixed by hand, the file updates as usual and keeps the user's text.
	put(root, "AGENTS.md", "top\nmy own notes\n");
	assert.deepEqual((await update(root)).written, ["AGENTS.md"]);
	assert.equal(read(root, "AGENTS.md"), `top\nmy own notes\n\n${pointerBlock()}`);
	// An end marker alone is harmless: the merge appends a block and later replaces only that block.
	put(root, "AGENTS.md", `a\n${SPOKE_MARKER_END}\nb\n`);
	await update(root);
	await update(root);
	assert.equal(read(root, "AGENTS.md"), `a\n${SPOKE_MARKER_END}\nb\n\n${pointerBlock()}`);
});

test("update on a repository that isn't initialized writes nothing", async (t) => {
	const root = tempRepo(t);
	put(root, "AGENTS.md", "Hand-written\n");
	const before = snapshot(root);
	const result = await update(root);
	assert.deepEqual(result.errors, [{ path: "docs/engineering", message: "Not initialized; run lokkit docs init" }]);
	assert.deepEqual(result.written, []);
	assert.deepEqual(snapshot(root), before);
});

test("check reports every error kind and never writes", async (t) => {
	const root = await initialized(t);
	put(root, "docs/engineering/decisions/ADR-0002-bad.md", adr("ADR-0002", { status: "Accepted" }));
	put(root, "docs/engineering/decisions/ADR-0003-dupe.md", adr("ADR-0001"));
	rmSync(join(root, "CLAUDE.md"));
	const before = snapshot(root);

	// ADR findings follow readdir order, so compare sorted.
	const byPath = (a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path);
	const { errors } = await check(root);
	assert.deepEqual([...errors].sort(byPath), [
		{ path: "CLAUDE.md", message: "Pointer block missing or stale; run lokkit docs update" },
		{
			path: "docs/engineering/decisions/ADR-0002-bad.md",
			message: "Invalid status: Accepted. Must be one of: Proposed, Active, Superseded, Deprecated",
		},
		{
			path: "docs/engineering/decisions/ADR-0003-dupe.md",
			message: "Duplicate id ADR-0001: also used by docs/engineering/decisions/ADR-0001-first.md",
		},
		{ path: INDEX, message: "Stale; run lokkit docs update" },
	]);
	assert.deepEqual(snapshot(root), before);
});

test("check reports a missing index, and warnings for readWhen and canonical docs", async (t) => {
	const root = await initialized(t);
	put(root, "docs/engineering/decisions/ADR-0002-nowhen.md", adr("ADR-0002", { readWhen: "" }));
	await update(root);
	rmSync(join(root, INDEX));
	rmSync(join(root, "docs/engineering/traps.md"));
	assert.deepEqual(await check(root), {
		errors: [{ path: INDEX, message: "Missing; run lokkit docs update" }],
		warnings: [
			{ path: "docs/engineering/decisions/ADR-0002-nowhen.md", message: "Missing readWhen" },
			{ path: "docs/engineering/traps.md", message: "Missing canonical doc" },
		],
	});
});

test("check and update refuse a missing or invalid manifest", async (t) => {
	const root = await initialized(t);
	rmSync(join(root, MANIFEST));
	assert.deepEqual((await check(root)).errors, [{ path: MANIFEST, message: "Missing; run lokkit docs init" }]);

	put(root, MANIFEST, "{ not json");
	assert.match((await check(root)).errors[0].message, /^Invalid JSON/);
	put(root, MANIFEST, JSON.stringify({ version: 2, kind: "engineering-docs", canonicalDocs: [] }));
	assert.match((await check(root)).errors[0].message, /^Invalid manifest/);

	const before = snapshot(root);
	assert.match((await update(root)).errors[0].message, /^Invalid manifest/);
	assert.deepEqual(snapshot(root), before);
});

test("a failed update leaves the old file whole and no temp file", async (t) => {
	const root = await initialized(t);
	put(root, "docs/engineering/decisions/ADR-0002-second.md", adr("ADR-0002"));
	const decisions = join(root, "docs/engineering/decisions");
	const oldIndex = read(root, INDEX);
	// Restored in finally, not t.after: after-hooks run in registration order, so the
	// temp repo's removal would run first and fail on the read-only folder.
	chmodSync(decisions, 0o555);
	try {
		await assert.rejects(update(root), (error: unknown) => {
			assert.ok(error instanceof DocsWriteError);
			assert.equal(error.path, INDEX);
			assert.match(error.code, /^(EACCES|EPERM)$/);
			return true;
		});
		assert.equal(read(root, INDEX), oldIndex);
		assert.deepEqual(readdirSync(decisions).filter((name) => name.includes(".tmp")), []);
	} finally {
		chmodSync(decisions, 0o755);
	}
});

test("update writes through a symlink inside the repository and keeps it a link", async (t) => {
	const root = await initialized(t);
	rmSync(join(root, "AGENTS.md"));
	symlinkSync("CLAUDE.md", join(root, "AGENTS.md"));
	put(root, "CLAUDE.md", "Mine\n");

	await update(root);
	assert.ok(lstatSync(join(root, "AGENTS.md")).isSymbolicLink());
	assert.equal(read(root, "CLAUDE.md"), "Mine\n\n" + pointerBlock());
	assert.deepEqual((await check(root)).errors, []);
});

test("update refuses a symlink that leads outside the repository", async (t) => {
	const root = await initialized(t);
	const outside = tempRepo(t);
	put(outside, "AGENTS.md", "outside\n");
	rmSync(join(root, "AGENTS.md"));
	symlinkSync(join(outside, "AGENTS.md"), join(root, "AGENTS.md"));

	await assert.rejects(update(root), (error: unknown) => {
		assert.ok(error instanceof DocsWriteError);
		assert.equal(error.code, "EOUTSIDE");
		return true;
	});
	assert.equal(read(outside, "AGENTS.md"), "outside\n");
});

test("invariant 3: update and init refuse a symlinked parent folder that leads outside the repository", async (t) => {
	const refused = (path: string) => (error: unknown) => {
		assert.ok(error instanceof DocsWriteError);
		assert.equal(error.code, "EOUTSIDE");
		assert.equal(error.path, path);
		return true;
	};

	// update: docs/engineering/decisions is a link to a folder outside, holding a new ADR.
	const root = await initialized(t);
	const outside = tempRepo(t);
	put(outside, "ADR-0001-first.md", adr("ADR-0001"));
	put(outside, "ADR-0002-second.md", adr("ADR-0002"));
	rmSync(join(root, "docs/engineering/decisions"), { recursive: true });
	symlinkSync(outside, join(root, "docs/engineering/decisions"));
	const before = snapshot(outside);
	await assert.rejects(update(root), refused(INDEX));
	assert.deepEqual(snapshot(outside), before, "nothing is created or changed outside");
	assert.deepEqual(readdirSync(outside).sort(), ["ADR-0001-first.md", "ADR-0002-second.md"]);

	// The same with a link higher up, and no index outside yet for update to compare with.
	const higher = await initialized(t);
	const elsewhere = tempRepo(t);
	put(elsewhere, "manifest.json", read(higher, MANIFEST));
	rmSync(join(higher, "docs/engineering"), { recursive: true });
	symlinkSync(elsewhere, join(higher, "docs/engineering"));
	await assert.rejects(update(higher), refused(INDEX));
	assert.deepEqual(readdirSync(elsewhere), ["manifest.json"], "no decisions folder is made outside");

	// init: docs is a link to an empty folder outside. No folder and no file appears there.
	const fresh = tempRepo(t);
	const empty = tempRepo(t);
	symlinkSync(empty, join(fresh, "docs"));
	const plan = await planInit(fresh);
	await assert.rejects(applyInit(fresh, plan), refused(plan.create[0].path));
	assert.deepEqual(readdirSync(empty), []);
	assert.deepEqual(readdirSync(fresh), ["docs"]);

	// A link that leads nowhere is refused too, and nothing is made where it points.
	const dangling = tempRepo(t);
	const nowhere = join(tempRepo(t), "missing");
	symlinkSync(nowhere, join(dangling, "docs"));
	await assert.rejects(applyInit(dangling, await planInit(dangling)), (error: unknown) => error instanceof DocsWriteError && error.code === "EOUTSIDE");
	assert.throws(() => statSync(nowhere), /ENOENT/);

	// A link that stays inside the repository still works, and so does a repository opened through a link.
	const inside = tempRepo(t);
	mkdirSync(join(inside, "real-docs"));
	symlinkSync("real-docs", join(inside, "docs"));
	await applyInit(inside, await planInit(inside));
	assert.deepEqual((await check(inside)).errors, []);
	const alias = join(tempRepo(t), "alias");
	symlinkSync(inside, alias);
	put(inside, "real-docs/engineering/decisions/ADR-0001-first.md", adr("ADR-0001"));
	assert.deepEqual((await update(alias)).written, [INDEX]);
	assert.match(read(inside, "real-docs/engineering/decisions/README.md"), /ADR-0001/);
});

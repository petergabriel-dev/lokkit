import { strict as assert } from "node:assert";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { checkBody, checkName, DELETED_FOLDER, SNIPPET_LIMITS, Snippets } from "./snippets.ts";

function library(t: TestContext) {
	const root = mkdtempSync(join(tmpdir(), "lk-snippets-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const folder = join(root, "snippets");
	return { root, folder, snippets: new Snippets(folder) };
}
const ok = <T extends { ok: boolean }>(value: T): Extract<T, { ok: true }> => {
	assert.equal(value.ok, true, JSON.stringify(value));
	return value as Extract<T, { ok: true }>;
};
const mode = (path: string) => statSync(path).mode & 0o777;

test("M11c T4: create, list and read: <folder>/<name>.md, the stem its name, plain text; the folder 0700, each file 0600; sorted by name", async (t) => {
	const { folder, snippets } = library(t);
	const a = ok(await snippets.create("standup", "Yesterday:\nToday:\n"));
	ok(await snippets.create("Café notes", "**Bold** stays *inert*. <script>x</script>"));
	ok(await snippets.create("a_b-c.d 2", "x"));
	assert.equal(readFileSync(join(folder, "standup.md"), "utf8"), "Yesterday:\nToday:\n");
	assert.equal(mode(folder), 0o700);
	assert.equal(mode(join(folder, "standup.md")), 0o600);
	const list = await snippets.list();
	assert.equal(list.folder, folder);
	assert.deepEqual(list.snippets.map((s) => s.name), ["a_b-c.d 2", "Café notes", "standup"]);
	assert.deepEqual(list.skipped, []);
	assert.equal(list.snippets.find((s) => s.name === "standup")!.revision, a.revision);
	assert.deepEqual(await snippets.read("Café notes"), { ok: true, name: "Café notes", revision: list.snippets[1]!.revision, text: "**Bold** stays *inert*. <script>x</script>" });
	assert.ok(!readdirSync(folder).some((f) => f.endsWith(".tmp")), "no temp file left");
});

test("M11c T4: names: letters, numbers, spaces, dots, dashes and underscores, at most 64 characters, no leading dot or edge space; no path", async (t) => {
	const { folder, snippets } = library(t);
	for (const bad of ["../escape", "a/b", "a\\b", ".hidden", "", "   ", " lead", "trail ", "x".repeat(65), "tab\tname", "new\nline", "emoji 😀", "colon:x", 5, null]) {
		const result = await snippets.create(bad, "text");
		assert.equal(result.ok, false, JSON.stringify(bad));
		assert.equal(checkName(bad).ok, false);
	}
	assert.equal(checkName("é".normalize("NFD")).ok && (checkName("é".normalize("NFD")) as { name: string }).name, "é".normalize("NFC"), "names are NFC");
	ok(await snippets.create("x".repeat(64), "t"));
	assert.deepEqual(readdirSync(folder), [`${"x".repeat(64)}.md`], "nothing written outside, nothing for a refusal");
	assert.ok(!existsSync(join(folder, "..", "escape.md")));
});

test("M11c T4: bodies: text, not blank, well-formed, no NUL, at most 64 KB in UTF-8", async (t) => {
	const { snippets } = library(t);
	for (const bad of ["", " \n\t ", "a\u0000b", "\ud800 lone", 7, "é".repeat(SNIPPET_LIMITS.body / 2 + 1)]) {
		assert.equal((await snippets.create("n", bad)).ok, false, JSON.stringify(String(bad).slice(0, 20)));
		assert.equal(checkBody(bad).ok, false);
	}
	ok(await snippets.create("full", "a".repeat(SNIPPET_LIMITS.body)));
	assert.deepEqual((await snippets.list()).snippets.map((s) => [s.name, s.size, s.start.length]), [["full", 65536, 200]]);
});

test("M11c T4: names collide in any case: create refuses, rename refuses and leaves both files, a rename in case only is the same snippet", async (t) => {
	const { folder, snippets } = library(t);
	ok(await snippets.create("Review", "one"));
	assert.deepEqual(await snippets.create("review", "two"), { ok: false, error: "A snippet named Review already exists." });
	const other = ok(await snippets.create("Other", "two"));
	assert.deepEqual(await snippets.save("Other", other.revision, "two!", "REVIEW"), { ok: false, error: "A snippet named Review already exists." });
	assert.equal(readFileSync(join(folder, "Review.md"), "utf8"), "one");
	assert.equal(readFileSync(join(folder, "Other.md"), "utf8"), "two", "a refused rename changes nothing");
	const review = ok(await snippets.read("Review"));
	const renamed = ok(await snippets.save("Review", review.revision, "one, renamed", "review"));
	assert.equal(renamed.name, "review");
	assert.deepEqual((await snippets.list()).snippets.map((s) => s.name), ["Other", "review"]);
	assert.equal(ok(await snippets.read("review")).text, "one, renamed");
	const moved = ok(await snippets.save("Other", other.revision, "two", "Third"));
	assert.deepEqual((await snippets.list()).snippets.map((s) => s.name), ["review", "Third"]);
	assert.equal(moved.name, "Third");
	assert.equal(readdirSync(join(folder, DELETED_FOLDER)).length, 2, "each rename keeps the old file in .deleted");
});

test("M11c T4: external edit and delete: a stale save, rename or delete is a conflict and changes nothing; Reload, then saving, works", async (t) => {
	const { folder, snippets } = library(t);
	const first = ok(await snippets.create("note", "mine"));
	writeFileSync(join(folder, "note.md"), "theirs");
	for (const result of [await snippets.save("note", first.revision, "mine 2"), await snippets.save("note", first.revision, "mine 2", "renamed"), await snippets.remove("note", first.revision)]) {
		assert.deepEqual(result, { ok: false, error: "note changed outside Lokkit.", conflict: true });
	}
	assert.equal(readFileSync(join(folder, "note.md"), "utf8"), "theirs");
	assert.ok(!existsSync(join(folder, "renamed.md")));
	const reloaded = ok(await snippets.read("note"));
	assert.notEqual(reloaded.revision, first.revision);
	const saved = ok(await snippets.save("note", reloaded.revision, "merged"));
	assert.equal(readFileSync(join(folder, "note.md"), "utf8"), "merged");
	rmSync(join(folder, "note.md"));
	assert.deepEqual(await snippets.save("note", saved.revision, "again"), { ok: false, error: "note was deleted outside Lokkit.", conflict: true });
	assert.deepEqual(await snippets.read("note"), { ok: false, error: "note was deleted.", conflict: true });
	assert.ok(!existsSync(join(folder, "note.md")), "a stale save never brings it back");
	// Save a Copy is a create under a new name.
	ok(await snippets.create("note copy", "again"));
});

test("M11c T4: delete moves the file into .deleted (0700), whole; the list and reads no longer see it; a stale or missing revision deletes nothing", async (t) => {
	const { folder, snippets } = library(t);
	const made = ok(await snippets.create("gone soon", "keep me recoverable"));
	assert.deepEqual(await snippets.remove("gone soon", ""), { ok: false, error: "Open the snippet again before deleting it." });
	assert.deepEqual(await snippets.remove("gone soon", "0".repeat(32)), { ok: false, error: "gone soon changed outside Lokkit.", conflict: true });
	ok(await snippets.remove("gone soon", made.revision));
	assert.ok(!existsSync(join(folder, "gone soon.md")));
	const kept = readdirSync(join(folder, DELETED_FOLDER));
	assert.equal(kept.length, 1);
	assert.match(kept[0]!, /^gone soon .+\.md$/);
	assert.equal(readFileSync(join(folder, DELETED_FOLDER, kept[0]!), "utf8"), "keep me recoverable");
	assert.equal(mode(join(folder, DELETED_FOLDER)), 0o700);
	assert.deepEqual((await snippets.list()).snippets, []);
	assert.deepEqual(await snippets.remove("gone soon", made.revision), { ok: false, error: "gone soon was deleted outside Lokkit.", conflict: true });
	// The same name can be made again, and deleted again, without touching the first kept copy.
	const again = ok(await snippets.create("gone soon", "second"));
	ok(await snippets.remove("gone soon", again.revision));
	assert.equal(readdirSync(join(folder, DELETED_FOLDER)).length, 2);
});

test("M11c T4: malformed files are set aside with a reason, never loaded: links, folders, invalid UTF-8, over 64 KB, empty, odd or dot names, case twins", async (t) => {
	const { root, folder, snippets } = library(t);
	mkdirSync(folder, { mode: 0o700 });
	writeFileSync(join(root, "outside.md"), "secret outside the folder");
	symlinkSync(join(root, "outside.md"), join(folder, "link.md"));
	mkdirSync(join(folder, "dir.md"));
	writeFileSync(join(folder, "latin1.md"), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
	writeFileSync(join(folder, "big.md"), "a".repeat(SNIPPET_LIMITS.body + 1));
	writeFileSync(join(folder, "empty.md"), "  \n");
	writeFileSync(join(folder, "nul.md"), "a\u0000b");
	writeFileSync(join(folder, "odd:name.md"), "x");
	writeFileSync(join(folder, "good.md"), "fine");
	writeFileSync(join(folder, "notes.txt"), "not a snippet");
	writeFileSync(join(folder, ".snippet-abc.tmp"), "an interrupted write");
	// L4: a dot file is named, not opened; Lokkit's own and other hidden files aren't.
	symlinkSync(join(root, "outside.md"), join(folder, ".odd.md"));
	mkdirSync(join(folder, ".deleted"));
	writeFileSync(join(folder, ".DS_Store"), "x");
	const list = await snippets.list();
	assert.deepEqual(list.snippets.map((s) => s.name), ["good"]);
	assert.deepEqual(list.skipped, [
		{ file: ".odd.md", reason: "Its name starts with a dot." },
		{ file: "big.md", reason: "It's over 64 KB." },
		{ file: "dir.md", reason: "It isn't a file." },
		{ file: "empty.md", reason: "It's empty." },
		{ file: "latin1.md", reason: "It isn't UTF-8 text." },
		{ file: "link.md", reason: "It's a link." },
		{ file: "nul.md", reason: "It isn't plain text." },
		{ file: "odd:name.md", reason: "Its name has characters Lokkit doesn't use." },
	]);
	assert.equal((await snippets.read(".odd")).ok, false);
	assert.deepEqual(await snippets.read("link"), { ok: false, error: "Lokkit can't load link: It's a link." });
	assert.equal((await snippets.save("link", "x", "overwrite?")).ok, false);
	assert.equal((await snippets.remove("link", "x")).ok, false);
	assert.equal(readFileSync(join(root, "outside.md"), "utf8"), "secret outside the folder", "a link is never followed or written through");
	// A dangling link at a new name is never written through either.
	symlinkSync(join(root, "planted.md"), join(folder, "trap.md"));
	assert.deepEqual(await snippets.create("trap", "x"), { ok: false, error: "A snippet named trap already exists." });
	const good = ok(await snippets.read("good"));
	assert.equal((await snippets.save("good", good.revision, "x", "trap")).ok, false);
	assert.ok(!existsSync(join(root, "planted.md")));
	assert.equal(readFileSync(join(folder, "good.md"), "utf8"), "fine", "the refused rename put the old file back");
	// Case twins, where the file system keeps both (a case-sensitive volume).
	writeFileSync(join(folder, "Good.md"), "twin");
	if (readdirSync(folder).includes("Good.md") && readdirSync(folder).includes("good.md")) {
		assert.deepEqual((await snippets.list()).skipped.find((s) => s.file === "good.md"), { file: "good.md", reason: "Good has the same name in another case." });
	}
});

test("M11c T4: a linked or non-folder snippets folder is refused, and nothing is written through it", async (t) => {
	const { root, folder, snippets } = library(t);
	mkdirSync(join(root, "elsewhere"));
	symlinkSync(join(root, "elsewhere"), folder);
	assert.deepEqual((await snippets.list()).skipped, [{ file: "", reason: "The snippets folder isn't a folder Lokkit can use." }]);
	assert.deepEqual(await snippets.create("x", "y"), { ok: false, error: "The snippets folder isn't a folder Lokkit can use." });
	assert.deepEqual(readdirSync(join(root, "elsewhere")), []);
});

test("M11c T4: an interrupted write leaves the old text whole and no partial snippet; once writable again, everything works", async (t) => {
	const { folder, snippets } = library(t);
	const made = ok(await snippets.create("draft", "original"));
	writeFileSync(join(folder, ".snippet-dead.tmp"), "half a write from a crash");
	chmodSync(folder, 0o500);
	try {
		const failed = await snippets.save("draft", made.revision, "new text");
		assert.equal(failed.ok, false);
		assert.equal((await snippets.create("fresh", "x")).ok, false);
		assert.equal(readFileSync(join(folder, "draft.md"), "utf8"), "original");
	} finally {
		chmodSync(folder, 0o700);
	}
	assert.deepEqual((await snippets.list()).snippets.map((s) => [s.name, s.revision]), [["draft", made.revision]], "the leftover temp file isn't a snippet");
	ok(await snippets.save("draft", made.revision, "new text"));
	ok(await snippets.create("fresh", "x"));
	assert.equal(readFileSync(join(folder, "draft.md"), "utf8"), "new text");
});

test("M11c T4: two windows at once: changes go one at a time, so one save of a revision wins and the other is a conflict; one create of a name wins", async (t) => {
	const { folder, snippets } = library(t);
	const made = ok(await snippets.create("shared", "v1"));
	const [a, b] = await Promise.all([snippets.save("shared", made.revision, "from window A"), snippets.save("shared", made.revision, "from window B")]);
	assert.deepEqual([a.ok, b.ok], [true, false]);
	assert.deepEqual(b, { ok: false, error: "shared changed outside Lokkit.", conflict: true });
	assert.equal(readFileSync(join(folder, "shared.md"), "utf8"), "from window A");
	const results = await Promise.all([snippets.create("twin", "A"), snippets.create("TWIN", "B"), snippets.create("twin", "C")]);
	assert.deepEqual(results.map((r) => r.ok), [true, false, false]);
	assert.equal(readFileSync(join(folder, "twin.md"), "utf8"), "A");
	// A second Snippets on the same folder (another server would be a bug, but the file system still refuses a clobber).
	assert.equal((await new Snippets(folder).create("twin", "D")).ok, false);
});

test("M11c T4, Section 1: a fresh list of 200 snippets takes p95 under 200 ms over 30 samples", async (t) => {
	const { folder, snippets } = library(t);
	mkdirSync(folder, { mode: 0o700 });
	for (let i = 0; i < 200; i++) writeFileSync(join(folder, `snippet ${String(i).padStart(3, "0")}.md`), `Snippet ${i}\n${"text ".repeat(200)}`, { mode: 0o600 });
	const times: number[] = [];
	for (let i = 0; i < 30; i++) {
		const started = performance.now();
		const list = await snippets.list();
		times.push(performance.now() - started);
		assert.equal(list.snippets.length, 200);
	}
	times.sort((a, b) => a - b);
	const p95 = times[Math.ceil(times.length * 0.95) - 1]!;
	t.diagnostic(`list of 200: p95 ${p95.toFixed(1)} ms, median ${times[15]!.toFixed(1)} ms`);
	assert.ok(p95 < 200, `p95 ${p95} ms`);
});

test("M11c review: a rename whose new file can't be written puts the old one back and says why", async (t) => {
	const { folder, snippets } = library(t);
	const made = ok(await snippets.create("standup", "Yesterday:"));
	for (const step of ["link", "writeFile"] as const) {
		const failing = t.mock.method(fsp, step, async () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); });
		syncBuiltinESMExports();
		try {
			assert.deepEqual(await snippets.save("standup", made.revision, "Yesterday:", "daily"), { ok: false, error: "Lokkit couldn't change the snippets: ENOSPC." }, step);
		} finally {
			failing.mock.restore();
			syncBuiltinESMExports();
		}
		assert.deepEqual((await snippets.list()).snippets.map((s) => s.name), ["standup"], step);
		assert.equal(readFileSync(join(folder, "standup.md"), "utf8"), "Yesterday:");
		assert.deepEqual(readdirSync(join(folder, DELETED_FOLDER)), [], step);
	}
	ok(await snippets.save("standup", made.revision, "Yesterday:", "daily"));
});

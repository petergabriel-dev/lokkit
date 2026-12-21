import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { ATTACH_REFUSED, attachmentNote, checkAttachments, fileName, INLINE_IMAGES, SAVE_FAILED, saveImage, searchFiles } from "./attachments.ts";
import { ATTACHMENT_LIMITS, attachmentsRoot, imageInfo } from "./policy.ts";

/** A whole PNG header of the size given; what follows it is padding, which a sniff never reads. */
function png(width: number, height: number, size = 64): Buffer {
	const bytes = Buffer.alloc(size);
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(bytes);
	bytes.writeUInt32BE(width, 16);
	bytes.writeUInt32BE(height, 20);
	return bytes;
}
const GIF = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x08, 0x00, 0, 0, 0]);

function folder(t: TestContext): string {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-attach-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	return root;
}

test("M11a T3: checkAttachments names each path's kind by stat and by its bytes, in order, each once", async (t) => {
	const root = folder(t);
	mkdirSync(join(root, "src"));
	writeFileSync(join(root, "notes.txt"), "plain\n");
	writeFileSync(join(root, "shot.png"), png(640, 480));
	// The name says PNG; the bytes say text. And the other way round.
	writeFileSync(join(root, "fake.png"), "not an image\n");
	writeFileSync(join(root, "picture.txt"), GIF);
	writeFileSync(join(root, "empty"), "");
	symlinkSync(join(root, "shot.png"), join(root, "link-to-image"));
	symlinkSync(join(root, "src"), join(root, "link-to-folder"));
	symlinkSync(join(root, "nowhere"), join(root, "dangling"));
	const at = (name: string) => join(root, name);

	const checked = await checkAttachments([at("src"), at("notes.txt"), at("shot.png"), at("fake.png"), at("picture.txt"), at("empty"), at("gone.txt"), at("link-to-image"), at("link-to-folder"), at("dangling"), at("notes.txt/under-a-file"), at("notes.txt")], "codex");
	assert.deepEqual(checked.attachments, [
		{ kind: "folder", path: at("src") },
		{ kind: "file", path: at("notes.txt") },
		{ kind: "image", path: at("shot.png") },
		{ kind: "file", path: at("fake.png") },
		{ kind: "image", path: at("picture.txt") },
		{ kind: "file", path: at("empty") },
		{ kind: "file", path: at("gone.txt"), missing: true },
		{ kind: "image", path: at("link-to-image") },
		{ kind: "folder", path: at("link-to-folder") },
		{ kind: "file", path: at("dangling"), missing: true },
		{ kind: "file", path: at("notes.txt/under-a-file"), missing: true },
	]);
	// Codex never gets an image inline.
	assert.deepEqual(checked.images, []);
	assert.deepEqual(await checkAttachments([], "claude"), { attachments: [], images: [], note: "" });
});

test("M11a T3: a file Lokkit can't open, and one that isn't a regular file, go as paths and hold nothing up", async (t) => {
	const root = folder(t);
	writeFileSync(join(root, "locked.png"), png(10, 10));
	chmodSync(join(root, "locked.png"), 0o000);
	execFileSync("mkfifo", [join(root, "pipe")]);
	const started = Date.now();
	const checked = await checkAttachments([join(root, "locked.png"), join(root, "pipe")], "claude");
	assert.ok(Date.now() - started < 2000, "a pipe with no writer doesn't block the send");
	assert.deepEqual(checked.attachments, [{ kind: "file", path: join(root, "locked.png") }, { kind: "file", path: join(root, "pipe") }]);
	assert.deepEqual(checked.images, []);
});

test("M11a T3: Claude gets images inline within every limit, in order; one over a limit goes as its path", async (t) => {
	const root = folder(t);
	const at = (name: string) => join(root, name);
	writeFileSync(at("ok.png"), png(640, 480));
	writeFileSync(at("ok.gif"), GIF);
	writeFileSync(at("wide.png"), png(ATTACHMENT_LIMITS.imageSide + 1, 10));
	writeFileSync(at("tall.png"), png(10, ATTACHMENT_LIMITS.imageSide + 1));
	writeFileSync(at("edge.png"), png(ATTACHMENT_LIMITS.imageSide, ATTACHMENT_LIMITS.imageSide));
	writeFileSync(at("flat.png"), png(0, 10));
	writeFileSync(at("heavy.png"), png(10, 10));
	truncateSync(at("heavy.png"), ATTACHMENT_LIMITS.imageBytes + 1);
	writeFileSync(at("full.png"), png(10, 10));
	truncateSync(at("full.png"), ATTACHMENT_LIMITS.imageBytes);
	// A JPEG whose frame header never comes: an image by its start, of no known size.
	writeFileSync(at("cut.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xd9]));

	const checked = await checkAttachments(["ok.png", "wide.png", "tall.png", "ok.gif", "flat.png", "heavy.png", "edge.png", "cut.jpg", "full.png"].map(at), "claude");
	assert.ok(checked.attachments.every((a) => a.kind === "image" && !a.missing), "all are images, inline or not");
	assert.deepEqual(checked.images.map((image) => [fileName(image.path), image.type]), [["ok.png", "image/png"], ["ok.gif", "image/gif"], ["edge.png", "image/png"], ["full.png", "image/png"]]);
	// The data is the file's own bytes.
	assert.deepEqual(Buffer.from(checked.images[0]!.data, "base64"), readFileSync(at("ok.png")));
	assert.equal(Buffer.from(checked.images[3]!.data, "base64").length, ATTACHMENT_LIMITS.imageBytes);
	// Under the strictest documented platform limit, 5 MB once base64-encoded.
	assert.ok(Math.ceil(ATTACHMENT_LIMITS.imageBytes / 3) * 4 < 5 * 1000 * 1000);

	assert.equal(checked.note, [
		"Attached by the user in Lokkit:",
		`- image: ${at("ok.png")} (included in this message)`,
		`- image: ${at("wide.png")} (not included: open the file to see it)`,
		`- image: ${at("tall.png")} (not included: open the file to see it)`,
		`- image: ${at("ok.gif")} (included in this message)`,
		`- image: ${at("flat.png")} (not included: open the file to see it)`,
		`- image: ${at("heavy.png")} (not included: open the file to see it)`,
		`- image: ${at("edge.png")} (included in this message)`,
		`- image: ${at("cut.jpg")} (not included: open the file to see it)`,
		`- image: ${at("full.png")} (included in this message)`,
	].join("\n"));
	// The same list for Codex: every image is a path.
	const codex = await checkAttachments([at("ok.png")], "codex");
	assert.deepEqual(codex.images, []);
	assert.equal(codex.note, `Attached by the user in Lokkit:\n- image: ${at("ok.png")} (not included: open the file to see it)`);
});

test("M11a T3: at most INLINE_IMAGES images and 20 MiB go inline in one message; the rest are paths", async (t) => {
	const root = folder(t);
	assert.equal(INLINE_IMAGES, 10);
	const small = Array.from({ length: 12 }, (_, i) => join(root, `small-${String(i).padStart(2, "0")}.png`));
	for (const path of small) writeFileSync(path, png(10, 10));
	const many = await checkAttachments(small, "claude");
	assert.equal(many.attachments.length, 12);
	assert.deepEqual(many.images.map((image) => image.path), small.slice(0, 10));
	assert.match(many.note, /small-09\.png \(included in this message\)\n- image: .*small-10\.png \(not included: open the file to see it\)/);

	// Seven images of the largest size are over 20 MiB together: the first five fit.
	const big = Array.from({ length: 7 }, (_, i) => join(root, `big-${i}.png`));
	for (const path of big) {
		writeFileSync(path, png(10, 10));
		truncateSync(path, ATTACHMENT_LIMITS.imageBytes);
	}
	const heavy = await checkAttachments([...big, small[0]!], "claude");
	assert.deepEqual(heavy.images.map((image) => fileName(image.path)), ["big-0.png", "big-1.png", "big-2.png", "big-3.png", "big-4.png", "small-00.png"], "a later image that still fits goes inline");
	assert.ok(heavy.images.reduce((sum, image) => sum + Buffer.from(image.data, "base64").length, 0) <= ATTACHMENT_LIMITS.inlineBytes);
});

test("M11a T3: the note is Lokkit's fixed text: a first line, then one line per attachment", () => {
	assert.equal(attachmentNote([], []), "");
	assert.equal(attachmentNote([
		{ kind: "folder", path: "/Users/me/app/src" },
		{ kind: "file", path: "/Users/me/app/My Notes.md" },
		{ kind: "image", path: "/Users/me/a.png" },
		{ kind: "image", path: "/Users/me/b.png" },
		{ kind: "file", path: "/Users/me/gone.txt", missing: true },
		{ kind: "image", path: "/Users/me/gone.png", missing: true },
	], [{ path: "/Users/me/a.png" }]), [
		"Attached by the user in Lokkit:",
		"- folder: /Users/me/app/src",
		"- file: /Users/me/app/My Notes.md",
		"- image: /Users/me/a.png (included in this message)",
		"- image: /Users/me/b.png (not included: open the file to see it)",
		"- file: /Users/me/gone.txt (missing when sent)",
		"- image: /Users/me/gone.png (missing when sent)",
	].join("\n"));
	assert.equal(fileName("/Users/me/a.png"), "a.png");
	assert.equal(fileName("/Users/me/src"), "src");
	assert.equal(fileName("/"), "/");
});

test("M11a T3: saveImage writes only image bytes, under the attachments root, as a new 0600 file in 0700 folders", async (t) => {
	const home = folder(t);
	const root = attachmentsRoot(home);
	const key = "0123456789abcdef0123456789abcdef";
	const bytes = png(640, 480);
	const saved = await saveImage(root, key, bytes);
	assert.ok(saved.ok);
	assert.match(saved.path, new RegExp(`^${root}/${key}/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.png$`));
	assert.deepEqual(readFileSync(saved.path), bytes);
	assert.equal(statSync(saved.path).mode & 0o777, 0o600);
	assert.equal(statSync(join(root, key)).mode & 0o777, 0o700);
	assert.equal(statSync(root).mode & 0o777, 0o700);
	// The extension is the sniffed type's, and each save is its own file.
	const gif = await saveImage(root, key, GIF);
	assert.ok(gif.ok && gif.path.endsWith(".gif") && gif.path !== saved.path);
	assert.equal(readdirSync(join(root, key)).length, 2);
	// What it saved, checkAttachments reads back as an image.
	assert.deepEqual((await checkAttachments([saved.path], "claude")).attachments, [{ kind: "image", path: saved.path }]);

	const refusals: [string, Uint8Array][] = [
		[key, new TextEncoder().encode("<svg onload=alert(1)>")], [key, new Uint8Array(0)], [key, new TextEncoder().encode("#!/bin/sh\nrm -rf ~\n")],
		["../escape", bytes], ["", bytes], ["ABCDEF0123456789abcdef0123456789", bytes], [`${key}/x`, bytes],
	];
	for (const [project, data] of refusals) assert.deepEqual(await saveImage(root, project, data), { ok: false, error: ATTACH_REFUSED }, project);
	const tooBig = png(10, 10, ATTACHMENT_LIMITS.savedBytes + 1);
	assert.ok(imageInfo(tooBig));
	assert.deepEqual(await saveImage(root, key, tooBig), { ok: false, error: ATTACH_REFUSED });
	assert.equal(readdirSync(join(root, key)).length, 2, "a refusal writes nothing");
	assert.deepEqual(readdirSync(root), [key]);

	// A project folder that is a link to somewhere else is refused, and nothing is written there.
	const other = "fedcba9876543210fedcba9876543210";
	const elsewhere = join(home, "elsewhere");
	mkdirSync(elsewhere);
	symlinkSync(elsewhere, join(root, other));
	assert.deepEqual(await saveImage(root, other, bytes), { ok: false, error: SAVE_FAILED });
	assert.deepEqual(readdirSync(elsewhere), []);
});

test("M11a T3: searchFiles matches any letter case, own-name matches first, then shorter paths; folders come from the files", () => {
	const list = ["README.md", "src/app/main/policy.ts", "src/app/main/policy.test.ts", "src/app/renderer/Chat.tsx", "docs/policy/notes.md", "src/Policy Notes/a b.txt", ".github/workflows/ci.yml"];
	assert.deepEqual(searchFiles(list, "POLICY"), {
		hits: [
			{ path: "docs/policy/", kind: "folder" },
			{ path: "src/Policy Notes/", kind: "folder" },
			{ path: "src/app/main/policy.ts", kind: "file" },
			{ path: "src/app/main/policy.test.ts", kind: "file" },
			// The path holds it, the file's own name doesn't: after every own-name match.
			{ path: "docs/policy/notes.md", kind: "file" },
			{ path: "src/Policy Notes/a b.txt", kind: "file" },
		],
		more: false,
	});
	assert.deepEqual(searchFiles(list, "app/r").hits, [{ path: "src/app/renderer/", kind: "folder" }, { path: "src/app/renderer/Chat.tsx", kind: "file" }]);
	assert.deepEqual(searchFiles(list, "a b").hits, [{ path: "src/Policy Notes/a b.txt", kind: "file" }]);
	assert.deepEqual(searchFiles(list, "nothing-here"), { hits: [], more: false });
	// No query: everything, shortest first; each folder once.
	const all = searchFiles(list, "").hits;
	assert.deepEqual(all.slice(0, 3), [{ path: "src/", kind: "folder" }, { path: "docs/", kind: "folder" }, { path: ".github/", kind: "folder" }]);
	assert.equal(all.filter((hit) => hit.kind === "folder").length, 9);
	assert.equal(new Set(all.map((hit) => hit.path)).size, all.length);
	assert.deepEqual(searchFiles([], "a"), { hits: [], more: false });

	// More than 50 matches: 50 shown and `more`. A list at the cut says `more` whatever matched.
	const many = Array.from({ length: 60 }, (_, i) => `file-${i}.txt`);
	const cut = searchFiles(many, "file");
	assert.equal(cut.hits.length, ATTACHMENT_LIMITS.hits);
	assert.equal(cut.more, true);
	assert.equal(searchFiles(many, "file-59").more, false);
	const whole = Array.from({ length: ATTACHMENT_LIMITS.files }, (_, i) => `f${i}`);
	assert.deepEqual(searchFiles(whole, "f19999"), { hits: [{ path: "f19999", kind: "file" }], more: true });
});

test("M11a T3: searchFiles answers in under 100 ms on 20,000 paths", () => {
	const list = Array.from({ length: ATTACHMENT_LIMITS.files }, (_, i) => `packages/pkg-${i % 200}/src/feature-${i % 37}/module-${i}/index.test.ts`);
	for (const query of ["", "index", "pkg-19", "module-1999", "FEATURE-3/module", "zzz"]) {
		searchFiles(list, query);
		const started = performance.now();
		const found = searchFiles(list, query);
		const took = performance.now() - started;
		assert.ok(took < 100, `"${query}" took ${took.toFixed(1)} ms`);
		assert.ok(found.hits.length <= ATTACHMENT_LIMITS.hits);
	}
});

test("M11a T3: attachments.ts is plain Node: no Electron, no child process, no network, and no git of its own", () => {
	const source = readFileSync(fileURLToPath(new URL("./attachments.ts", import.meta.url)), "utf8");
	const imports = [...source.matchAll(/ from "([^"]+)";$/gm)].map((m) => m[1]).sort();
	assert.deepEqual(imports, ["./policy.ts", "node:crypto", "node:fs", "node:fs/promises", "node:path"]);
	assert.doesNotMatch(source, /Sync\(|child_process|electron|fetch\(/);
});

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { addAttachments, ATTACH_ONLY, attachedLine, baseName, collectFiles, draftOf, droppedItems, kindHint, MAX_ATTACHMENTS, messageText, pillLabel, TOO_MANY, type AttachIo } from "./attach.ts";

const io = (paths: Record<string, string>, saved: string[] = []): AttachIo & { saves: Uint8Array[] } => {
	const saves: Uint8Array[] = [];
	return {
		saves,
		pathFor: (file) => paths[file.name] ?? "",
		saveImage: async (bytes) => {
			saves.push(bytes);
			const path = saved.shift();
			return path ? { ok: true, path } : { ok: false, error: ATTACH_ONLY };
		},
	};
};
const file = (name: string, type = "", body = "x") => new File([body], name, { type });

test("M11a T7: a pill's name, kind and words", () => {
	assert.equal(baseName("/Users/me/Screen Shot.png"), "Screen Shot.png");
	assert.equal(baseName("/Users/me/src/"), "src");
	assert.equal(baseName("/"), "/");
	assert.deepEqual(draftOf("/Users/me/src", "folder"), { kind: "folder", path: "/Users/me/src", name: "src" });
	assert.equal(pillLabel(draftOf("/a/notes.md", "file")), "file · notes.md");
	assert.equal(attachedLine(2), "2 attached");
	assert.equal(kindHint("", true), "folder");
	assert.equal(kindHint("image/png", false), "image");
	assert.equal(kindHint("image/svg+xml", false), "file", "an SVG is a file: Lokkit never draws it");
	assert.equal(kindHint("text/plain", false), "file");
});

test("M11a T7: adding keeps each path once and at most 20, and says so when some are left out", () => {
	const a = draftOf("/a/1", "file");
	assert.deepEqual(addAttachments([], [a, a]), { list: [a] });
	assert.deepEqual(addAttachments([a], [draftOf("/a/1", "image")]), { list: [a] }, "the first stays");
	const nineteen = Array.from({ length: MAX_ATTACHMENTS - 1 }, (_, i) => draftOf(`/a/${i + 10}`, "file"));
	const full = addAttachments(nineteen, [a]);
	assert.equal(full.list.length, MAX_ATTACHMENTS);
	assert.equal(full.error, undefined);
	const over = addAttachments(full.list, [draftOf("/a/new", "file"), draftOf("/a/1", "file")]);
	assert.deepEqual(over, { list: full.list, error: TOO_MANY });
	assert.equal(TOO_MANY, "That's more than 20 attachments.");
	// A duplicate alone at the limit isn't "more".
	assert.deepEqual(addAttachments(full.list, [a]), { list: full.list });
});

test("M11a T7: dropped and pasted files: a path is used as is, a pathless image is saved, anything else is refused", async () => {
	const fake = io({ "notes.md": "/Users/me/notes.md", "src": "/Users/me/src", "shot.png": "/Users/me/shot.png" }, ["/cache/abc.png"]);
	const got = await collectFiles([
		{ file: file("notes.md", "text/markdown"), directory: false },
		{ file: file("src"), directory: true },
		{ file: file("shot.png", "image/png"), directory: false },
		{ file: file("image.png", "image/png", "PNGBYTES"), directory: false },
		{ file: file("link.webloc", "text/uri-list"), directory: false },
	], fake);
	assert.deepEqual(got, {
		added: [
			{ kind: "file", path: "/Users/me/notes.md", name: "notes.md" },
			{ kind: "folder", path: "/Users/me/src", name: "src" },
			{ kind: "image", path: "/Users/me/shot.png", name: "shot.png" },
			{ kind: "image", path: "/cache/abc.png", name: "abc.png" },
		],
		error: ATTACH_ONLY,
	});
	assert.equal(new TextDecoder().decode(fake.saves[0]), "PNGBYTES");
	assert.equal(fake.saves.length, 1, "only the image with no path is saved");
	// A save the server refuses says why; a pathless folder is refused.
	assert.deepEqual(await collectFiles([{ file: file("x.png", "image/png"), directory: false }], io({})), { added: [], error: ATTACH_ONLY });
	assert.deepEqual(await collectFiles([{ file: file("dir"), directory: true }], io({})), { added: [], error: ATTACH_ONLY });
	// A pathFor that throws is a file with no path, never a crash.
	assert.deepEqual(await collectFiles([{ file: file("a.txt"), directory: false }], { pathFor: () => { throw new Error("no"); }, saveImage: async () => ({ ok: false, error: "x" }) }), { added: [], error: ATTACH_ONLY });
	assert.equal(ATTACH_ONLY, "Lokkit can attach only files and folders on this Mac, or images.");
});

test("M11a T7: droppedItems reads files only, with whether each is a folder", () => {
	const items = [
		{ kind: "string", getAsFile: () => null },
		{ kind: "file", getAsFile: () => file("a.txt"), webkitGetAsEntry: () => ({ isDirectory: false }) },
		{ kind: "file", getAsFile: () => file("src"), webkitGetAsEntry: () => ({ isDirectory: true }) },
		{ kind: "file", getAsFile: () => null },
	];
	const got = droppedItems({ items } as unknown as DataTransfer);
	assert.deepEqual(got.map((i) => [i.file.name, i.directory]), [["a.txt", false], ["src", true]]);
	assert.deepEqual(droppedItems(null), []);
});

test("M11a T7: white space alone with attachments sends no text; without them, the text as typed", () => {
	assert.equal(messageText("  \n", 1), "");
	assert.equal(messageText(" see ", 1), " see ");
	assert.equal(messageText("  ", 0), "  ");
});

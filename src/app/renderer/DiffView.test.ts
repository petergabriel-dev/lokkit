import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readCommitDiff, type DiffFile } from "./diff.ts";
import { iconWords, render } from "./render.ts";

const { DiffFileView, RawDiff } = await import("./Diff.tsx");
// Since chat previews merged, Copy everywhere goes through Preview.tsx's copyText, the page's one execCommand.
const { copyText } = await import("./Preview.tsx");

/** The files of a hand-written diff in git's format (diff.test.ts reads real git output). */
function read(files: { status: string; path: string }[], diff: string, truncated = false): DiffFile[] {
	const out = readCommitDiff({ files, diff, truncated });
	assert.ok(!("raw" in out));
	return out.files;
}

const modified = read([{ status: "M", path: "src/total.ts" }], [
	"diff --git a/src/total.ts b/src/total.ts",
	"index 1111111..2222222 100644",
	"--- a/src/total.ts",
	"+++ b/src/total.ts",
	"@@ -18,3 +18,3 @@ export function total() {",
	" \tconst rate = 2;",
	"-\treturn price * rate;",
	"+\treturn price * rate * qty;",
	" }",
	"",
].join("\n"))[0]!;

test("DiffView: line numbers, signs and the text; a changed word in <mark>; the gap in words; no git headers", () => {
	const html = render(DiffFileView, { file: modified });
	assert.match(html, /<div class="diff-line" data-m="gap"><span class="diff-n"><\/span><span class="diff-s"><\/span><code>17 unchanged lines<\/code><\/div>/);
	assert.match(html, /<div class="diff-line" data-m="ctx"><span class="diff-n">18<\/span><span class="diff-s"> <\/span><code data-in="2">\tconst rate = 2;<\/code><\/div>/);
	assert.match(html, /<div class="diff-line" data-m="del"><span class="diff-n">19<\/span><span class="diff-s">−<\/span><code data-in="2">\treturn price \* rate;<\/code><\/div>/, "nothing removed inside the line, so no mark");
	assert.match(html, /data-m="add"><span class="diff-n">19<\/span><span class="diff-s">\+<\/span><code data-in="2">\treturn price \* rate<mark> \* qty<\/mark>;<\/code>/);
	assert.doesNotMatch(html, /@@|---|\+\+\+|export function total/);
	assert.match(html, /<h4 id="[^"]+" class="diff-path">src\/total\.ts<\/h4>/);
	assert.match(html, /<span class="diff-counts"><span class="diff-plus">\+1<\/span> <span class="diff-minus">−1<\/span><\/span>/);
	assert.match(iconWords(html), /<button[^>]*>\[copy\] Copy new code<\/button><span class="visually-hidden" role="status"><\/span>/);
	assert.match(html, /<div class="diff-block" data-rows="5">/);
});

test("DiffView: \"1 unchanged line\"; a name for Copy can be given", () => {
	const [file] = read([{ status: "M", path: "a" }], "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -2 +2 @@\n-x\n+y\n");
	const html = render(DiffFileView, { file: file!, copyName: "Copy code" });
	assert.match(html, /<code>1 unchanged line<\/code>/);
	assert.match(iconWords(html), /\[copy\] Copy code/);
});

test("DiffView: a new file says so; a deleted one has no Copy; a note-only file has its note and no Copy", () => {
	const files = read([{ status: "A", path: "new.ts" }, { status: "D", path: "old.ts" }, { status: "M", path: "logo.png" }], [
		"diff --git a/new.ts b/new.ts", "new file mode 100644", "--- /dev/null", "+++ b/new.ts", "@@ -0,0 +1 @@", "+hi",
		"diff --git a/old.ts b/old.ts", "deleted file mode 100644", "--- a/old.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-bye",
		"diff --git a/logo.png b/logo.png", "index 1..2 100644", "Binary files a/logo.png and b/logo.png differ", "",
	].join("\n"));
	const [added, deleted, binary] = files.map((file) => render(DiffFileView, { file }));
	assert.match(added!, /<span class="diff-label">New file<\/span>/);
	assert.match(iconWords(added!), /\[copy\]/);
	assert.match(deleted!, /<span class="diff-label">Deleted<\/span>/);
	assert.doesNotMatch(iconWords(deleted!), /\[copy\]|role="status"/);
	assert.match(binary!, /<p class="diff-note">Binary file<\/p>/);
	assert.doesNotMatch(iconWords(binary!), /\[copy\]|diff-counts|diff-line/);
});

test("DiffView: a cut file has no +n −n and says \"Diff truncated.\"; a missing one says it was left out", () => {
	const [cut, missing] = read([{ status: "A", path: "a.ts" }, { status: "A", path: "b.ts" }],
		"diff --git a/a.ts b/a.ts\nnew file mode 100644\n--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1,3 @@\n+one\n+tw", true);
	const html = render(DiffFileView, { file: cut! });
	assert.doesNotMatch(html, /diff-counts|\+1|−0/);
	assert.match(html, /<p class="diff-note diff-cut">Diff truncated\.<\/p><\/section>$/);
	assert.match(render(DiffFileView, { file: missing! }), /<p class="diff-note">Diff left out: truncated at the size limit\.<\/p>/);
});

test("DiffView: agent text stays text, in a path, a line and a raw diff, and nothing has a style attribute", () => {
	const [file] = read([{ status: "A", path: "<script>.ts" }], 'diff --git a/<script>.ts b/<script>.ts\nnew file mode 100644\n--- /dev/null\n+++ b/<script>.ts\n@@ -0,0 +1 @@\n+<script>alert("x")</script>\n');
	const html = render(DiffFileView, { file: file! });
	assert.match(html, /class="diff-path">&lt;script&gt;\.ts<\/h4>/);
	assert.match(html, /<code data-in="0">&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;<\/code>/);
	assert.doesNotMatch(html, /<script/);
	const raw = render(RawDiff, { text: "<img src=x onerror=alert(1)>\n+ line" });
	assert.equal(raw, '<pre class="diff-raw">&lt;img src=x onerror=alert(1)&gt;\n+ line</pre>');
	for (const out of [html, raw, render(DiffFileView, { file: modified })]) assert.doesNotMatch(out, /style=/);
});

test("DiffView: long files go in blocks of at most 500 rows, each saying how many", () => {
	const lines = Array.from({ length: 1201 }, (_, i) => `+line ${i}`);
	const [file] = read([{ status: "A", path: "big.txt" }], `diff --git a/big.txt b/big.txt\nnew file mode 100644\n--- /dev/null\n+++ b/big.txt\n@@ -0,0 +1,1201 @@\n${lines.join("\n")}\n`);
	assert.deepEqual([...render(DiffFileView, { file: file! }).matchAll(/class="diff-block" data-rows="(\d+)"/g)].map((m) => m[1]), ["500", "500", "201"]);
});

/** A document with just what copyText uses, recording what it did. */
function fakeDocument(answer: boolean | Error) {
	const did: string[] = [];
	let listener: ((event: ClipboardEvent) => void) | undefined;
	const doc = {
		addEventListener: (type: string, fn: (event: ClipboardEvent) => void) => {
			did.push(`add ${type}`);
			listener = fn;
		},
		removeEventListener: (type: string, fn: unknown) => {
			did.push(`remove ${type} ${fn === listener}`);
			listener = undefined;
		},
		execCommand: (command: string) => {
			did.push(`exec ${command}`);
			if (answer instanceof Error) throw answer;
			listener?.({ preventDefault: () => did.push("prevented"), clipboardData: { setData: (kind: string, text: string) => did.push(`set ${kind} ${JSON.stringify(text)}`) } } as unknown as ClipboardEvent);
			return answer;
		},
	};
	return { doc: doc as unknown as Document, did };
}

test("copyText: a one-time copy listener puts the text as text/plain, \\r kept, and is removed; false when the copy fails or throws", () => {
	const g = globalThis as { document?: Document };
	const copy = (text: string, doc: Document) => {
		g.document = doc;
		try {
			return copyText(text);
		} finally {
			delete g.document;
		}
	};
	const ok = fakeDocument(true);
	assert.equal(copy("one\r\ntwo", ok.doc), true);
	assert.deepEqual(ok.did, ["add copy", "exec copy", "prevented", 'set text/plain "one\\r\\ntwo"', "remove copy true"]);
	const refused = fakeDocument(false);
	assert.equal(copy("x", refused.doc), false);
	assert.equal(refused.did.at(-1), "remove copy true");
	const thrown = fakeDocument(new Error("no"));
	assert.equal(copy("x", thrown.doc), false);
	assert.equal(thrown.did.at(-1), "remove copy true");
});

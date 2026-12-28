import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { ChatRow } from "../main/policy.ts";
import { codePreview, firstLine, indentOf, marks, newCode, previewOf, readDiff, visible, type DiffLine } from "./previewText.ts";

type Tool = Extract<ChatRow, { kind: "tool" }>;
const tool = (extra: Partial<Tool>): Tool => ({ kind: "tool", id: "t", name: "Bash", summary: "ls", state: "ok", ...extra });
/** A diff's lines as "n sign text", for short assertions. */
const drawn = (lines: DiffLine[]) => lines.map((l) => `${l.n ?? ""}${l.sign}${l.text}`);

test("previews: readDiff numbers one hunk from its header, old numbers on removed lines and new ones on the rest", () => {
	const { files, truncated } = readDiff("--- src/a.ts\n@@ -10,3 +10,3 @@\n a\n-b\n+B\n c");
	assert.equal(truncated, false);
	assert.equal(files.length, 1);
	assert.equal(files[0]!.path, "src/a.ts");
	assert.deepEqual(drawn(files[0]!.lines), ["10a", "11−b", "11+B", "12c"]);
	assert.deepEqual([files[0]!.plus, files[0]!.minus], [1, 1]);
	assert.ok(files[0]!.lines.every((l) => !l.text.startsWith("@@") && !l.text.startsWith("---")), "no @@, --- or +++ on screen");
});

test("previews: two hunks have 'N unchanged lines' between them; several files split at --- only outside a hunk", () => {
	const two = readDiff("--- a\n@@ -1,2 +1,2 @@\n x\n-y\n+Y\n@@ -40,1 +40,2 @@\n z\n+w");
	assert.deepEqual(drawn(two.files[0]!.lines), ["1x", "2−y", "2+Y", "37 unchanged lines", "40z", "41+w"]);
	assert.equal(two.files[0]!.lines[3]!.kind, "gap");
	// A removed line that starts with "-- " is a removed line, never the next file's header.
	const files = readDiff("--- a.sql\n+++ a.sql\n@@ -1,2 +1,1 @@\n--- a comment\n select 1\n--- b.ts\n@@ -3,1 +3,1 @@\n-p\n+q");
	assert.deepEqual(files.files.map((f) => f.path), ["a.sql", "b.ts"], "a +++ line after --- is skipped");
	assert.deepEqual(drawn(files.files[0]!.lines), ["1−-- a comment", "1select 1"]);
	assert.deepEqual(drawn(files.files[1]!.lines), ["3−p", "3+q"]);
});

test("previews: a new file, a deleted file, '\\ No newline', a move note and a diff with no hunks", () => {
	assert.deepEqual(drawn(readDiff("--- new.sh\n@@ -0,0 +1,2 @@\n+#!/bin/sh\n+- not removed").files[0]!.lines), ["1+#!/bin/sh", "2+- not removed"]);
	assert.deepEqual(drawn(readDiff("--- old.txt\n@@ -1,2 +0,0 @@\n-one\n-two").files[0]!.lines), ["1−one", "2−two"]);
	const nl = readDiff("--- a\n@@ -1,1 +1,1 @@\n-x\n\\ No newline at end of file\n+y\n\\ No newline at end of file");
	assert.deepEqual(nl.files[0]!.lines.map((l) => [l.kind, l.n]), [["del", 1], ["note", undefined], ["add", 1], ["note", undefined]]);
	assert.equal(nl.files[0]!.lines[1]!.text, "No newline at end of file");
	const moved = readDiff("--- src/x.ts\n@@ -1,1 +1,1 @@\n-x\n+y\nMoved to: src/y.ts");
	assert.deepEqual(moved.files[0]!.lines.at(-1), { kind: "note", sign: "", text: "Moved to: src/y.ts", indent: 0 });
	// Today's text and saved rows: signs only, never made-up numbers.
	const plain = readDiff("-x\n+y\n+z");
	assert.equal(plain.files[0]!.path, undefined);
	assert.deepEqual(plain.files[0]!.lines.map((l) => [l.kind, l.n, l.sign, l.text]), [["del", undefined, "−", "x"], ["add", undefined, "+", "y"], ["add", undefined, "+", "z"]]);
	assert.deepEqual(readDiff(""), { files: [], truncated: false });
});

test("previews: a diff cut at 16 KB shows what there is, says so, and has no counts", () => {
	const read = readDiff("--- a\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n… truncated");
	assert.equal(read.truncated, true);
	assert.deepEqual(drawn(read.files[0]!.lines), ["1a", "2−b", "2+B"]);
	const row = previewOf(tool({ name: "Edit", summary: "a", diff: "--- a\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n… truncated" }), "pencil");
	assert.equal(row.meta, undefined);
	assert.ok(row.blocks.some((b) => "diff" in b && b.truncated));
	assert.equal(row.copy?.text, "a\nB\n… truncated");
});

test("previews: changed words are marked only when at least 40% of the line is the same (D8)", () => {
	assert.deepEqual(marks(["  `Hihg tide at ${s.name}`;"], ["  `High tide at ${s.name}`;"]), { removed: [[3, 7]], added: [[3, 7]] });
	assert.deepEqual(marks(["const a = 1;"], ["let b = 2;"]), { removed: [undefined], added: [undefined] }, "unlike lines get no marks");
	// Exactly 40% the same (2 of 5 characters) marks; 2 of 6 doesn't.
	assert.deepEqual(marks(["a bcd"], ["a efg"]).removed, [[2, 5]]);
	assert.deepEqual(marks(["a bcde"], ["a fghi"]).removed, [undefined]);
	assert.deepEqual(marks(["ab-xyz"], ["ab+xyz"]).removed, [[2, 3]]);
	// The prefix is pulled back to a word boundary: "value1" vs "value2" marks the whole word.
	assert.deepEqual(marks(["x = value1;"], ["x = value2;"]).removed, [[4, 10]]);
	assert.deepEqual(marks(["a b c"], ["a b d"]).removed, [[4, 5]], "4 of 5 the same");
	assert.deepEqual(marks(["x"], []), { removed: [undefined], added: [] });
	const lines = readDiff("@@ -1,2 +1,2 @@\n-let total = sum(a);\n-x\n+let total = sum(b);\n+y").files[0]!.lines;
	assert.deepEqual(lines.map((l) => l.mark), [[16, 17], undefined, [16, 17], undefined], "runs pair in order");
});

test("previews: newCode is the unchanged and added lines without signs, files apart by a blank line (D6)", () => {
	assert.equal(newCode(readDiff("--- a\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n--- d\n@@ -0,0 +1,1 @@\n+e")), "a\nB\nc\n\ne");
	assert.equal(newCode(readDiff("-x\n+y")), "y");
});

test("previews: Copy's name and text for each row in the Copy table, and none for a cut command", () => {
	const command = previewOf(tool({ summary: "npm test", command: "cd src &&\nnpm test", detail: "ok\n" }), "square-terminal");
	assert.equal(command.kind, "command");
	assert.deepEqual(command.copy, { name: "Copy command", text: "cd src &&\nnpm test" });
	assert.deepEqual(command.blocks, [{ label: "Command", lines: ["cd src &&", "npm test"] }, { label: "Output", lines: ["ok"], copy: { name: "Copy output", text: "ok\n" } }]);
	assert.deepEqual(previewOf(tool({ summary: "ls -la" }), "square-terminal").copy, { name: "Copy command", text: "ls -la" });
	const edit = previewOf(tool({ name: "Edit", summary: "a.ts", diff: "--- a.ts\n@@ -1,2 +1,2 @@\n x\n-y\n+Y" }), "pencil");
	assert.deepEqual([edit.kind, edit.copy, edit.meta], ["edit", { name: "Copy new code", text: "x\nY" }, { plus: 1, minus: 1 }]);
	const files = previewOf(tool({ name: "Edit", summary: "a, b", diff: "--- a\n@@ -0,0 +1,1 @@\n+A\n--- b\n@@ -1,1 +0,0 @@\n-B" }), "pencil");
	assert.deepEqual(files.blocks.map((b) => [b.label, b.copy]), [["a", { name: "Copy new code", text: "A" }], ["b", undefined]], "each file has its path and its own Copy");
	assert.deepEqual(files.copy, { name: "Copy new code", text: "A\n\n" });
	assert.deepEqual(previewOf(tool({ name: "Read", summary: "a.md", detail: "text" }), "file").copy, { name: "Copy text", text: "text" });
	assert.deepEqual(previewOf(tool({ name: "Grep", summary: "x", detail: "hits" }), "wrench").copy, { name: "Copy output", text: "hits" });
	// D12: a cut command has no Copy anywhere, with or without the whole command.
	const cut = previewOf(tool({ summary: "a…", command: `x\n… truncated`, detail: "out" }), "square-terminal");
	assert.equal(cut.copy, undefined);
	assert.ok(cut.blocks.every((b) => b.copy === undefined));
	assert.equal(previewOf(tool({ summary: `${"x".repeat(199)}…`, detail: "out" }), "square-terminal").copy, undefined);
	// Empty text: no Copy.
	assert.equal(previewOf(tool({ name: "Read", summary: "a", detail: "" }), "file").copy, undefined);
});

test("previews: a saved row without command shows its summary, and the Command block only when the line is visibly cut", () => {
	const saved = previewOf(tool({ summary: "npm test", detail: "" }), "square-terminal");
	assert.equal(saved.line, "npm test");
	assert.deepEqual(saved.blocks, [{ label: "Output", lines: ["No output."] }]);
	assert.deepEqual(previewOf(tool({ summary: "npm test", state: "running" }), "square-terminal").blocks, [{ label: "Output", lines: ["No output yet."] }]);
	assert.deepEqual(previewOf(tool({ summary: "npm test" }), "square-terminal", true).blocks[0], { label: "Command", lines: ["npm test"] });
});

test("previews: a failed command's output takes the tail; a failed edit shows the error first and no counts (D5, D13)", () => {
	const failed = previewOf(tool({ state: "failed", detail: Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n") }), "square-terminal");
	const out = failed.blocks.at(-1)!;
	assert.ok("lines" in out && out.tail);
	const shown = visible("lines" in out ? out.lines : [], true);
	assert.deepEqual([shown.lines[0], shown.lines.at(-1), shown.total, shown.cut], ["line 17", "line 30", 30, true]);
	const edit = previewOf(tool({ name: "Edit", state: "failed", summary: "a", detail: "old_string not found", diff: "-x\n+y" }), "pencil");
	assert.equal(edit.meta, undefined);
	assert.deepEqual(edit.blocks[0], { lines: ["old_string not found"] });
	assert.ok("diff" in edit.blocks[1]!);
});

test("previews: 14 of 17 lines are shown, all of 16, and the last 14 when failed (D4, D5)", () => {
	const lines = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
	assert.deepEqual(visible(lines(16)), { lines: lines(16), total: 16, cut: false });
	assert.deepEqual(visible(lines(17)), { lines: lines(14), total: 17, cut: true });
	assert.deepEqual(visible(lines(17), true).lines, lines(17).slice(3));
});

test("previews: the closed code line skips blank and #! lines (D3); one line is shown whole (D2); tabs indent by 2", () => {
	assert.equal(firstLine("#!/usr/bin/env bash\n\n  set -e\necho"), "  set -e");
	assert.equal(firstLine("\n\n"), "");
	assert.deepEqual(codePreview("npm test\n"), { line: "npm test", lines: ["npm test"], count: "", whole: true });
	const script = codePreview("#!/bin/sh\nset -e\necho hi\n");
	assert.deepEqual([script.line, script.count, script.whole], ["set -e", "3 lines", false]);
	assert.equal(indentOf("\t\t  x"), 6);
	assert.equal(indentOf("    x"), 4);
	assert.equal(indentOf("x  "), 0);
	assert.equal(readDiff("@@ -1,1 +1,1 @@\n-\tx\n+\ty").files[0]!.lines[0]!.indent, 2);
});

test("previews: invariant 10: HTML in a diff stays text, character for character", () => {
	const html = '<img src=x onerror="alert(1)">';
	const read = readDiff(`--- <b>a</b>\n@@ -1,1 +1,1 @@\n-${html}\n+${html}!`);
	assert.equal(read.files[0]!.path, "<b>a</b>");
	assert.equal(read.files[0]!.lines[0]!.text, html);
});

test("previews: a 16 KB, 400-line diff is read and marked in under 50 ms", () => {
	const body = Array.from({ length: 200 }, (_, i) => `-  const value${i} = compute(alpha, beta, ${i});\n+  const value${i} = compute(alpha, gamma, ${i});`).join("\n");
	const diff = `--- big.ts\n@@ -1,200 +1,200 @@\n${body}`.slice(0, 16 * 1024);
	readDiff(diff);
	const start = performance.now();
	const read = readDiff(diff);
	const took = performance.now() - start;
	assert.ok(read.files[0]!.lines.length >= 300, `${read.files[0]!.lines.length} lines`);
	assert.ok(read.files[0]!.lines.some((l) => l.mark), "marked");
	assert.ok(took < 50, `${took.toFixed(1)} ms`);
});

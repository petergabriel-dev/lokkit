import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { DIFF_CAP, Git } from "../main/git.ts";
import { commitStats, readCommitDiff, wordMarks, type CommitDiff, type DiffFile, type DiffLine } from "./diff.ts";

// The fixtures are real git output: Lokkit's own review command (`Git.commits`, git.ts) in a temp repository,
// as git.test.ts does. Each test names the line of the worker window handoff's §5 it covers.

const run = promisify(execFile);

type Change = (write: (name: string, text: string | Buffer) => void, dir: string) => void;

/** The review commit for `after`, made on top of a commit of `before`. */
async function commitOf(t: TestContext, before: Change, after: Change) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "lokkit-diff-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const home = join(root, "home");
	const repo = join(root, "repo");
	mkdirSync(home);
	mkdirSync(repo);
	writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = Test User\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n");
	const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1" };
	const git = async (...args: string[]) => (await run("git", args, { cwd: repo, env })).stdout.trim();
	const write = (name: string, text: string | Buffer) => {
		mkdirSync(dirname(join(repo, name)), { recursive: true });
		writeFileSync(join(repo, name), text);
	};
	await git("init", "-q");
	write(".keep", "");
	before(write, repo);
	await git("add", "-A");
	await git("commit", "-q", "-m", "base");
	const base = await git("rev-parse", "HEAD");
	after(write, repo);
	await git("add", "-A");
	await git("commit", "-q", "-m", "task");
	const [commit] = await new Git({ PATH: process.env.PATH, HOME: home }).commits({ worktree: repo, gitDir: join(repo, ".git") }, base);
	return { files: commit!.files, diff: commit!.diff, truncated: commit!.truncated };
}

const nothing: Change = () => {};

function filesOf(read: CommitDiff): DiffFile[] {
	assert.ok(!("raw" in read), "paired, not raw");
	return read.files;
}

const lines = (file: DiffFile) => file.parts.filter((part): part is DiffLine => part.kind === "add" || part.kind === "del" || part.kind === "ctx");
const shown = (file: DiffFile) => file.parts.map((part) => part.kind === "gap" ? `~${part.count}` : part.kind === "note" ? `\\${part.text}` : `${part.n}${part.kind === "add" ? "+" : part.kind === "del" ? "-" : " "}${part.text}`);

test("§5 modify: a changed line is a removed and an added line, numbered old and new, with counts and Copy", async (t) => {
	const commit = await commitOf(t, (w) => w("a.txt", "one\ntwo\nthree\n"), (w) => w("a.txt", "one\nTWO\nthree\n"));
	const [file] = filesOf(readCommitDiff(commit));
	assert.equal(file!.path, "a.txt");
	assert.equal(file!.status, "M");
	assert.equal(file!.label, undefined);
	assert.deepEqual(shown(file!), ["1 one", "2-two", "2+TWO", "3 three"]);
	assert.equal(file!.adds, 1);
	assert.equal(file!.dels, 1);
	assert.equal(file!.copy, "one\nTWO\nthree");
	assert.deepEqual(commitStats(readCommitDiff(commit)), { files: 1, adds: 1, dels: 1 });
});

test("§5 add and delete: \"New file\" with Copy; \"Deleted\" without", async (t) => {
	const commit = await commitOf(t, (w) => w("old.txt", "gone\n"), (w, dir) => {
		unlinkSync(join(dir, "old.txt"));
		w("new.txt", "hello\n\tworld\n");
	});
	const [added, deleted] = filesOf(readCommitDiff(commit));
	assert.deepEqual([added!.path, added!.label, added!.copy], ["new.txt", "New file", "hello\n\tworld"]);
	assert.deepEqual(lines(added!).map((line) => [line.kind, line.n, line.indent]), [["add", 1, 0], ["add", 2, 2]], "a tab counts 2");
	assert.deepEqual([deleted!.path, deleted!.label, deleted!.copy, deleted!.dels], ["old.txt", "Deleted", undefined, 1]);
	assert.deepEqual(shown(deleted!), ["1-gone"]);
});

test("§5 type change: one entry in files, two sections, read as one file", async (t) => {
	const commit = await commitOf(t, (w) => w("link", "was a file\n"), (_w, dir) => {
		unlinkSync(join(dir, "link"));
		symlinkSync("target.txt", join(dir, "link"));
	});
	assert.deepEqual(commit.files, [{ status: "T", path: "link" }]);
	assert.equal(commit.diff.match(/^diff --git /gm)?.length, 2);
	const [file] = filesOf(readCommitDiff(commit));
	assert.deepEqual(shown(file!), ["1-was a file", "1+target.txt", "\\No newline at end of file"]);
	assert.equal(file!.copy, "target.txt");
});

test("§5 rename: --no-renames makes it a D and an A, each with its own path", async (t) => {
	const commit = await commitOf(t, (w) => w("before.txt", "same\ntext\n"), (w, dir) => {
		unlinkSync(join(dir, "before.txt"));
		w("after.txt", "same\ntext\n");
	});
	assert.deepEqual(filesOf(readCommitDiff(commit)).map((f) => [f.status, f.path, f.label]), [["A", "after.txt", "New file"], ["D", "before.txt", "Deleted"]]);
});

test("§5 paths: accents, quotes and a tab come from files, never from git's quoted diff text", async (t) => {
	const names = ["café.txt", 'say "hi".txt', "tab\there.txt"];
	const commit = await commitOf(t, nothing, (w) => { for (const name of names) w(name, "x\n"); });
	assert.ok(commit.diff.includes('diff --git "a/'), "git quotes them in the diff");
	assert.deepEqual(filesOf(readCommitDiff(commit)).map((f) => f.path).sort(), [...names].sort());
});

test("§5 a removed line that starts with `-- ` stays a line, and `diff --git` text inside a hunk doesn't start a file", async (t) => {
	const commit = await commitOf(t, (w) => w("sql.txt", "-- a comment\n--- not a header\nkeep\n"), (w) => {
		w("sql.txt", "keep\ndiff --git a/x b/x\n");
		w("z.txt", "z\n");
	});
	const [sql, z] = filesOf(readCommitDiff(commit));
	assert.deepEqual(shown(sql!), ["1--- a comment", "2---- not a header", "1 keep", "2+diff --git a/x b/x"]);
	assert.equal(z!.path, "z.txt");
});

test("§5 the text after `@@ … @@` is left out", async (t) => {
	const body = ["function head() {", ...Array.from({ length: 20 }, (_, i) => `  line ${i}`), "}"];
	const commit = await commitOf(t, (w) => w("f.js", `${body.join("\n")}\n`), (w) => w("f.js", `${body.map((l) => l === "  line 15" ? "  line fifteen" : l).join("\n")}\n`));
	assert.match(commit.diff, /^@@ -\d+,\d+ \+\d+,\d+ @@ function head\(\) \{$/m, "git wrote context after the hunk header");
	const [file] = filesOf(readCommitDiff(commit));
	assert.ok(!JSON.stringify(file).includes("function head"), "nothing of it is shown");
	assert.deepEqual(file!.parts[0], { kind: "gap", count: 13 });
});

test("§5 \"\\ No newline at end of file\" is a note, never a code line, and isn't copied", async (t) => {
	const commit = await commitOf(t, (w) => w("n.txt", "a\nb"), (w) => w("n.txt", "a\nc"));
	const [file] = filesOf(readCommitDiff(commit));
	assert.deepEqual(shown(file!), ["1 a", "2-b", "\\No newline at end of file", "2+c", "\\No newline at end of file"]);
	assert.equal(lines(file!).length, 3);
	assert.equal(file!.copy, "a\nc");
});

test("§5 CRLF: split on \\n only; \\r is dropped for display and kept in Copy", async (t) => {
	const commit = await commitOf(t, nothing, (w) => w("win.txt", "one\r\ntwo\r\n"));
	const [file] = filesOf(readCommitDiff(commit));
	assert.deepEqual(lines(file!).map((line) => line.text), ["one", "two"]);
	assert.equal(file!.copy, "one\r\ntwo\r");
});

test("§5 no hunks: \"Binary file\", \"File mode changed\" and \"Empty file\", none with Copy or lines", async (t) => {
	const commit = await commitOf(t, (w) => {
		w("bin.dat", Buffer.from([0, 1, 2, 3]));
		w("run.sh", "echo hi\n");
	}, (w, dir) => {
		w("bin.dat", Buffer.from([0, 9, 9, 9]));
		chmodSync(join(dir, "run.sh"), 0o755);
		w("empty.txt", "");
	});
	const files = filesOf(readCommitDiff(commit));
	assert.deepEqual(files.map((f) => [f.path, f.note, f.copy, f.parts.length]), [
		["bin.dat", "Binary file", undefined, 0],
		["empty.txt", "Empty file", undefined, 0],
		["run.sh", "File mode changed", undefined, 0],
	]);
});

test("§5 several hunks: \"N unchanged lines\" before the first and between them, from the hunk numbers, nothing after the last", async (t) => {
	const before = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);
	const after = before.map((line, i) => i === 19 ? "changed 20" : i === 49 ? "changed 50" : line);
	const commit = await commitOf(t, (w) => w("long.txt", `${before.join("\n")}\n`), (w) => w("long.txt", `${after.join("\n")}\n`));
	const [file] = filesOf(readCommitDiff(commit));
	const gaps = file!.parts.flatMap((part) => part.kind === "gap" ? [part.count] : []);
	assert.deepEqual(gaps, [16, 23], "lines 1–16, then 24–46");
	assert.notEqual(file!.parts.at(-1)!.kind, "gap");
	assert.equal(lines(file!).find((line) => line.kind === "add")!.n, 20);
});

test("§5 a cut mid-line: the half line is dropped, the last file with a section is cut with no counts, later files are missing", async (t) => {
	const commit = await commitOf(t, nothing, (w) => {
		w("a.txt", "first\nsecond\nthird\n");
		w("b.txt", "bee\n");
	});
	const cut = commit.diff.indexOf("+second") + 4;
	const read = readCommitDiff({ ...commit, diff: commit.diff.slice(0, cut), truncated: true });
	const [a, b] = filesOf(read);
	assert.deepEqual(shown(a!), ["1+first"], "\"+sec\" is dropped");
	assert.deepEqual([a!.cut, a!.adds, a!.dels], [true, undefined, undefined]);
	assert.deepEqual([b!.path, b!.missing, b!.parts.length], ["b.txt", true, 0]);
	assert.deepEqual(commitStats(read), { files: 2 }, "the commit's total is unknown");
});

test("§5 a cut at Lokkit's own cap (DIFF_CAP) still lists every file", async (t) => {
	const commit = await commitOf(t, nothing, (w) => {
		w("big.txt", `${"0123456789abcdef".repeat(4)}\n`.repeat(8000));
		w("small.txt", "small\n");
	});
	assert.ok(commit.truncated && Buffer.byteLength(commit.diff) <= DIFF_CAP);
	const [big, small] = filesOf(readCommitDiff(commit));
	assert.equal(big!.cut, true);
	assert.ok(lines(big!).length > 1000);
	assert.equal(small!.missing, true);
});

test("§5 a commit left out of the review (diff \"\", truncated): every file is missing", async (t) => {
	const commit = await commitOf(t, nothing, (w) => w("a.txt", "a\n"));
	const read = readCommitDiff({ ...commit, diff: "", truncated: true });
	assert.deepEqual(filesOf(read).map((f) => [f.path, f.missing]), [["a.txt", true]]);
	assert.deepEqual(commitStats(read), { files: 1 });
});

test("§5 a diff that can't be paired with files is shown raw, whole", async (t) => {
	const commit = await commitOf(t, nothing, (w) => {
		w("a.txt", "a\n");
		w("b.txt", "b\n");
	});
	for (const odd of [
		{ ...commit, files: commit.files.slice(0, 1) }, // more sections than files
		{ ...commit, files: [...commit.files, { status: "A", path: "c.txt" }] }, // fewer
		{ ...commit, files: commit.files.map((f) => ({ ...f, status: "D" })) }, // a new file where files says deleted
		{ ...commit, files: commit.files.map((f) => ({ ...f, path: `x/${f.path}` })) }, // another path
		{ ...commit, diff: `${commit.diff}garbage outside a hunk\n` },
		{ ...commit, diff: `noise\n${commit.diff}` },
	]) {
		const read = readCommitDiff(odd);
		assert.ok("raw" in read, JSON.stringify(odd.files));
		assert.equal(read.raw, odd.diff, "the whole text");
		assert.deepEqual(commitStats(read), { files: odd.files.length });
	}
});

test("§5 text that looks like HTML stays a plain string, in paths and lines", async (t) => {
	const commit = await commitOf(t, nothing, (w) => w("<b>.txt", "<script>alert(1)</script>\n"));
	const [file] = filesOf(readCommitDiff(commit));
	assert.equal(file!.path, "<b>.txt");
	assert.equal(lines(file!)[0]!.text, "<script>alert(1)</script>");
});

test("changed words: the middle between the common prefix and suffix, only when 40% of the line is the same", async (t) => {
	assert.deepEqual(wordMarks("const total = price * 2;", "const total = price * 3;"), { old: [22, 23], new: [22, 23] });
	assert.deepEqual(wordMarks("return a;", "return a + b;"), { old: [8, 8], new: [8, 12] });
	assert.equal(wordMarks("same", "same"), undefined);
	assert.equal(wordMarks("alpha beta gamma", "one two three four"), undefined, "too little in common");
	const commit = await commitOf(t, (w) => w("m.ts", "const total = price * 2;\n"), (w) => w("m.ts", "const total = price * 3;\n"));
	const [file] = filesOf(readCommitDiff(commit));
	assert.deepEqual(lines(file!).map((line) => line.mark), [[22, 23], [22, 23]]);
});

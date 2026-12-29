// Reads a Build commit's git diff (`git diff-tree -p` with Lokkit's flags, git.ts) into files for the diff view
// (docs/design/components/DiffView.md). Pure: plain strings and numbers, never HTML (invariant 10).
// Paths come only from the commit's `files`, never from the diff text. A diff it can't pair with `files` comes
// back raw and whole, so no change is ever hidden.
import type { ReviewCommit } from "../main/builds.ts";

export type DiffLine = {
	kind: "add" | "del" | "ctx";
	/** The old line number on a removed line, the new one otherwise. */
	n: number;
	/** The line without its `\r`. */
	text: string;
	/** Leading whitespace in characters, a tab counting 2. */
	indent: number;
	/** The changed middle, [start, end) in `text`, on a removed line paired with an added one. */
	mark?: [number, number];
};

export type DiffPart = DiffLine | { kind: "gap"; count: number } | { kind: "note"; text: string };

export interface DiffFile {
	path: string;
	status: string;
	label?: "New file" | "Deleted";
	parts: DiffPart[];
	/** A file with no hunks. */
	note?: "Binary file" | "File mode changed" | "Empty file";
	/** Undefined when the file is cut or missing. */
	adds?: number;
	dels?: number;
	/** The unchanged and added lines joined with `\n`, `\r` kept; undefined when there is nothing to copy. */
	copy?: string;
	/** The diff was cut inside this file. */
	cut?: true;
	/** The cut left this file's diff out. */
	missing?: true;
}

export type CommitDiff = { files: DiffFile[]; truncated: boolean } | { raw: string; paths: number; truncated: boolean };

type Hunk = { old: number; start: number; count: number; lines: string[] };
type Section = { header: string; heads: string[]; hunks: Hunk[] };

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const HEADERS = ["index ", "old mode ", "new mode ", "deleted file mode ", "new file mode ", "--- ", "+++ ", "Binary files ", "GIT binary patch", "similarity index ", "dissimilarity index ",
	// A conflict's fix (`--remerge-diff`): what git's own merge said about the file, such as "remerge CONFLICT (content): …".
	"remerge "];

/** The sections of a diff in order, or undefined when it isn't one git would print. `cut`: the text may stop anywhere. */
function sections(text: string, cut: boolean): Section[] | undefined {
	const lines = text.split("\n");
	if (lines.at(-1) === "") lines.pop();
	else if (cut) lines.pop(); // half a line at the cut
	const found: Section[] = [];
	let section: Section | undefined;
	let old = 0;
	let now = 0;
	for (const line of lines) {
		const hunk = section?.hunks.at(-1);
		if (old > 0 || now > 0) {
			// Inside a hunk its counts say what each line is, so a removed `-- ` line or `diff --git` text stays a line.
			const sign = line[0];
			if (sign === "\\") { hunk!.lines.push(line); continue; }
			if (sign === " " || line === "") { old--; now--; } // `diff.suppressBlankEmpty` prints a blank context line bare
			else if (sign === "-") old--;
			else if (sign === "+") now--;
			else return undefined;
			if (old < 0 || now < 0) return undefined;
			hunk!.lines.push(line);
			continue;
		}
		if (line.startsWith("diff --git ")) {
			section = { header: line, heads: [], hunks: [] };
			found.push(section);
			continue;
		}
		if (!section) return undefined;
		const head = HUNK.exec(line);
		if (head) {
			old = Number(head[2] ?? 1);
			now = Number(head[4] ?? 1);
			// The text after `@@ … @@` is dropped. `start`: the new lines before the hunk; a hunk of none sits after its line.
			section.hunks.push({ old: Number(head[1]) || 1, start: now > 0 ? Number(head[3]) - 1 : Number(head[3]), count: now, lines: [] });
			continue;
		}
		if (line.startsWith("\\") && hunk) { hunk.lines.push(line); continue; }
		if (hunk || !HEADERS.some((h) => line.startsWith(h))) return undefined;
		section.heads.push(line);
	}
	if ((old > 0 || now > 0) && !cut) return undefined;
	return found;
}

/** Whether a section is about its entry's file, as far as its header can say: git quotes an odd path. */
const names = (entry: { path: string }, section: Section): boolean =>
	section.header.startsWith('diff --git "') || section.header === `diff --git a/${entry.path} b/${entry.path}`;

/** Whether a section is what its entry in `files` says: a new file for A, a deletion for D, neither for M. */
function fits(entry: { status: string; path: string }, section: Section, step: number): boolean {
	if (!names(entry, section)) return false;
	const created = section.heads.some((h) => h.startsWith("new file mode "));
	const deleted = section.heads.some((h) => h.startsWith("deleted file mode "));
	switch (entry.status[0]) {
		case "A": return created && !deleted;
		case "D": return deleted && !created;
		case "M": return !created && !deleted;
		case "T": return step === 0 ? deleted && !created : created && !deleted;
		default: return true;
	}
}

const indentOf = (text: string) => {
	let width = 0;
	for (const ch of text) {
		if (ch === " ") width += 1;
		else if (ch === "\t") width += 2;
		else break;
	}
	return width;
};

/** Words, runs of white space, and single other characters. */
const tokens = (text: string) => text.match(/\w+|\s+|[^\w\s]/gu) ?? [];

/**
 * The changed middle of a removed and an added line, between their common token prefix and suffix, as [start, end)
 * in each. Undefined when nothing differs, or when less than 40% of the longer line's characters are the same.
 */
export function wordMarks(old: string, now: string): { old: [number, number]; new: [number, number] } | undefined {
	const a = tokens(old);
	const b = tokens(now);
	let head = 0;
	while (head < a.length && head < b.length && a[head] === b[head]) head++;
	let tail = 0;
	while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
	const width = (list: string[], from: number, to: number) => list.slice(from, to).join("").length;
	const pre = width(a, 0, head);
	const endA = width(a, a.length - tail, a.length);
	const endB = width(b, b.length - tail, b.length);
	if (pre + endA === old.length && pre + endB === now.length) return undefined;
	if ((pre + endA) / Math.max(old.length, now.length) < 0.4) return undefined;
	return { old: [pre, old.length - endA], new: [pre, now.length - endB] };
}

/** One file from its sections: one, or two for a type change. */
function fileOf(entry: { status: string; path: string }, found: Section[]): DiffFile {
	const file: DiffFile = { path: entry.path, status: entry.status, parts: [] };
	if (entry.status.startsWith("A")) file.label = "New file";
	if (entry.status.startsWith("D")) file.label = "Deleted";
	const copy: string[] = [];
	let adds = 0;
	let dels = 0;
	for (const section of found) {
		let end = 0;
		for (const hunk of section.hunks) {
			if (hunk.start > end) file.parts.push({ kind: "gap", count: hunk.start - end });
			end = hunk.start + hunk.count;
			let o = hunk.old;
			let n = hunk.start + 1;
			let removed: DiffLine[] = [];
			let added: DiffLine[] = [];
			// A run of removed lines then added ones: the i-th of each are a pair for marking changed words.
			const pair = () => {
				for (let i = 0; i < Math.min(removed.length, added.length); i++) {
					const marks = wordMarks(removed[i]!.text, added[i]!.text);
					if (!marks) continue;
					if (marks.old[1] > marks.old[0]) removed[i]!.mark = marks.old;
					if (marks.new[1] > marks.new[0]) added[i]!.mark = marks.new;
				}
				removed = [];
				added = [];
			};
			for (const raw of hunk.lines) {
				if (raw.startsWith("\\")) {
					file.parts.push({ kind: "note", text: raw.slice(1).trim() });
					continue;
				}
				const body = raw.slice(1);
				const text = body.endsWith("\r") ? body.slice(0, -1) : body;
				if (raw[0] === "-") {
					if (added.length > 0) pair();
					const line: DiffLine = { kind: "del", n: o++, text, indent: indentOf(text) };
					removed.push(line);
					file.parts.push(line);
					dels++;
				} else if (raw[0] === "+") {
					const line: DiffLine = { kind: "add", n: n++, text, indent: indentOf(text) };
					added.push(line);
					file.parts.push(line);
					copy.push(body);
					adds++;
				} else {
					pair();
					file.parts.push({ kind: "ctx", n: n++, text, indent: indentOf(text) });
					o++;
					copy.push(body);
				}
			}
			pair();
		}
	}
	if (!file.parts.some((part) => part.kind !== "note")) {
		const heads = found.flatMap((section) => section.heads);
		file.note = heads.some((h) => h.startsWith("Binary files ") || h.startsWith("GIT binary patch")) ? "Binary file"
			: heads.some((h) => h.startsWith("old mode ")) ? "File mode changed" : "Empty file";
		file.parts = [];
		return file;
	}
	file.adds = adds;
	file.dels = dels;
	if (!entry.status.startsWith("D")) file.copy = copy.join("\n");
	return file;
}

/**
 * A commit's diff as files, in the order of `files`. When `truncated`, the last file with a section is cut and has
 * no counts, and every file after it is missing. A diff that can't be paired with `files` comes back raw.
 */
export function readCommitDiff(commit: Pick<ReviewCommit, "files" | "diff" | "truncated">): CommitDiff {
	const raw = (): CommitDiff => ({ raw: commit.diff, paths: commit.files.length, truncated: commit.truncated });
	const found = sections(commit.diff, commit.truncated);
	if (!found) return raw();
	const wanted = commit.files.reduce((sum, entry) => sum + (entry.status.startsWith("T") ? 2 : 1), 0);
	if (found.length > wanted || (!commit.truncated && found.length !== wanted)) return raw();
	const files: DiffFile[] = [];
	let next = 0;
	for (const entry of commit.files) {
		const take = Math.min(entry.status.startsWith("T") ? 2 : 1, found.length - next);
		const mine = found.slice(next, next + take);
		next += take;
		// The section the cut may have stopped in can lack its other headers, so only its path is checked.
		for (const [step, section] of mine.entries()) {
			const last = commit.truncated && section === found.at(-1);
			if (last ? !names(entry, section) : !fits(entry, section, step)) return raw();
		}
		if (mine.length === 0) {
			files.push({ path: entry.path, status: entry.status, parts: [], missing: true });
			continue;
		}
		const file = fileOf(entry, mine);
		if (commit.truncated && mine.at(-1) === found.at(-1) || take < (entry.status.startsWith("T") ? 2 : 1)) {
			file.cut = true;
			delete file.adds;
			delete file.dels;
			delete file.note;
		}
		files.push(file);
	}
	return { files, truncated: commit.truncated };
}

/** The number of files, and the lines added and removed, which are unknown when the diff is cut or raw. */
export function commitStats(read: CommitDiff): { files: number; adds?: number; dels?: number } {
	if ("raw" in read) return { files: read.paths };
	if (read.truncated) return { files: read.files.length };
	return { files: read.files.length, adds: read.files.reduce((sum, f) => sum + (f.adds ?? 0), 0), dels: read.files.reduce((sum, f) => sum + (f.dels ?? 0), 0) };
}

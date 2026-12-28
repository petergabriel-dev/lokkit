// The chat previews' rules (Chat.md, "Chat previews (2026-12-27)"), as pure functions: no DOM, no React. Preview.tsx
// and DiffView.tsx draw only what these return. Everything here is agent-written text and stays text (invariant 10).
// Named previewText.ts, never preview.ts, so it can't clash with Preview.tsx on macOS's case-insensitive disk (R8).

import type { ChatRow } from "../main/policy.ts";
import type { IconName } from "./Icon.tsx";

const TRUNCATED = "\n… truncated";
/** An open block shows this many lines when it has more than SHOWN + 2 (D4, D5). */
export const SHOWN = 14;

/** A line's indent in characters: a leading space counts 1 and a tab 2 (tab-size: 2). */
export function indentOf(line: string): number {
	let n = 0;
	for (const c of line) {
		if (c === " ") n += 1;
		else if (c === "\t") n += 2;
		else break;
	}
	return n;
}

/** Text as lines; a single trailing newline adds no empty line. */
export const linesOf = (text: string): string[] => (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");

/** D3: the first line that isn't blank and doesn't start with `#!`, else "". */
export function firstLine(code: string): string {
	return linesOf(code).find((l) => l.trim() !== "" && !l.startsWith("#!")) ?? "";
}

/** D4/D5: 16 or fewer lines are all shown; more show the first 14, or the last 14 when `tail`, with the full count. */
export function visible<T>(lines: readonly T[], tail = false): { lines: readonly T[]; total: number; cut: boolean } {
	if (lines.length <= SHOWN + 2) return { lines, total: lines.length, cut: false };
	return { lines: tail ? lines.slice(-SHOWN) : lines.slice(0, SHOWN), total: lines.length, cut: true };
}

/** One drawn line of a diff. `n` is the old number on a removed line and the new one on the others; gaps and notes have none. */
export interface DiffLine {
	kind: "add" | "del" | "ctx" | "gap" | "note";
	n?: number;
	sign: "+" | "−" | "";
	text: string;
	indent: number;
	/** D8: the changed words, as [start, end) in `text`. */
	mark?: [number, number];
}
export interface DiffFile { path?: string; lines: DiffLine[]; plus: number; minus: number }

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * A unified diff as files of numbered lines. Inside a hunk, lines are counted from its header, so a removed line that
 * starts with `-- ` is never taken for a file header. A file with no hunks draws signs only, never made-up numbers.
 */
export function readDiff(diff: string): { files: DiffFile[]; truncated: boolean } {
	const truncated = diff.endsWith(TRUNCATED);
	const text = truncated ? diff.slice(0, -TRUNCATED.length) : diff;
	const files: DiffFile[] = [];
	if (text === "") return { files, truncated };
	let file: DiffFile | undefined;
	let hunks = false;
	let header = false;
	let was = 0, now = 0, oldLeft = 0, newLeft = 0, next = -1;
	const current = () => (file ??= (files.push({ lines: [], plus: 0, minus: 0 }), files.at(-1)!));
	const push = (kind: DiffLine["kind"], body: string, n?: number) => {
		const f = current();
		f.lines.push({ kind, sign: kind === "add" ? "+" : kind === "del" ? "−" : "", text: body, indent: kind === "gap" || kind === "note" ? 0 : indentOf(body), ...(n !== undefined ? { n } : {}) });
		if (kind === "add") f.plus++;
		if (kind === "del") f.minus++;
	};
	for (const raw of text.split("\n")) {
		if (oldLeft > 0 || newLeft > 0) {
			const sign = raw[0];
			if (sign === "-" && oldLeft > 0) {
				push("del", raw.slice(1), was++);
				oldLeft--;
			} else if (sign === "+" && newLeft > 0) {
				push("add", raw.slice(1), now++);
				newLeft--;
			} else if ((sign === " " || raw === "") && oldLeft > 0 && newLeft > 0) {
				push("ctx", raw.slice(1), now++);
				was++;
				oldLeft--;
				newLeft--;
			} else push("note", sign === "\\" ? raw.slice(1).trimStart() : raw);
			if (oldLeft <= 0 && newLeft <= 0) next = now;
			continue;
		}
		if (raw.startsWith("--- ")) {
			file = { path: raw.slice(4), lines: [], plus: 0, minus: 0 };
			files.push(file);
			hunks = false;
			header = true;
			next = -1;
			continue;
		}
		if (header && raw.startsWith("+++ ")) {
			header = false;
			continue;
		}
		header = false;
		const h = HUNK.exec(raw);
		if (h) {
			const [a, b, c, d] = [h[1], h[2] ?? "1", h[3], h[4] ?? "1"].map(Number) as [number, number, number, number];
			if (hunks && next >= 0 && c - next > 0) push("gap", `${c - next} unchanged ${c - next === 1 ? "line" : "lines"}`);
			current();
			hunks = true;
			[was, now, oldLeft, newLeft] = [a, c, b, d];
			if (b === 0 && d === 0) next = now;
			continue;
		}
		if (hunks) push("note", raw.startsWith("\\") ? raw.slice(1).trimStart() : raw);
		else if (raw[0] === "+") push("add", raw.slice(1));
		else if (raw[0] === "-") push("del", raw.slice(1));
		else if (raw[0] === " ") push("ctx", raw.slice(1));
		else if (raw[0] === "\\") push("note", raw.slice(1).trimStart());
		else push("ctx", raw);
	}
	for (const f of files) markRuns(f.lines);
	return { files, truncated };
}

/** Each run of removed lines is paired, in order, with the run of added lines right after it (D8). */
function markRuns(lines: DiffLine[]): void {
	for (let i = 0; i < lines.length; i++) {
		if (lines[i]!.kind !== "del") continue;
		let d = i;
		while (lines[d]?.kind === "del") d++;
		let a = d;
		while (lines[a]?.kind === "add") a++;
		const removed = lines.slice(i, d), added = lines.slice(d, a);
		const found = marks(removed.map((l) => l.text), added.map((l) => l.text));
		removed.forEach((l, k) => found.removed[k] && (l.mark = found.removed[k]));
		added.forEach((l, k) => found.added[k] && (l.mark = found.added[k]));
		i = a - 1;
	}
}

const word = (c: string | undefined) => c !== undefined && /\w/.test(c);

/**
 * D8: the changed middle of each removed line and the added line it pairs with, in order. The common prefix and suffix
 * are pulled back to word boundaries, and the middle is marked only when they make up at least 40% of the longer line.
 */
export function marks(removed: readonly string[], added: readonly string[]): { removed: ([number, number] | undefined)[]; added: ([number, number] | undefined)[] } {
	const out = { removed: removed.map(() => undefined) as ([number, number] | undefined)[], added: added.map(() => undefined) as ([number, number] | undefined)[] };
	for (let k = 0; k < Math.min(removed.length, added.length); k++) {
		const p = removed[k]!, q = added[k]!;
		const min = Math.min(p.length, q.length);
		let s = 0, e = 0;
		while (s < min && p[s] === q[s]) s++;
		while (e < min - s && p[p.length - 1 - e] === q[q.length - 1 - e]) e++;
		while (s > 0 && word(p[s - 1]) && (word(p[s]) || word(q[s]))) s--;
		while (e > 0 && word(p[p.length - e]) && (word(p[p.length - 1 - e]) || word(q[q.length - 1 - e]))) e--;
		if (s + e < Math.max(p.length, q.length) * 0.4) continue;
		if (s < p.length - e) out.removed[k] = [s, p.length - e];
		if (s < q.length - e) out.added[k] = [s, q.length - e];
	}
	return out;
}

/** One file's new code: its unchanged and added lines, without signs (D6). */
export const fileCode = (file: DiffFile): string => file.lines.filter((l) => l.kind === "ctx" || l.kind === "add").map((l) => l.text).join("\n");

/** D6: every file's new code, files apart by a blank line; a truncated diff ends in "… truncated". */
export function newCode(read: { files: DiffFile[]; truncated: boolean }): string {
	return read.files.map(fileCode).join("\n\n") + (read.truncated ? TRUNCATED : "");
}

export interface Copy { name: string; text: string }
export type PreviewBlock =
	| { label?: string; lines: string[]; copy?: Copy; tail?: boolean }
	| { label?: string; diff: DiffLine[]; copy?: Copy; truncated?: boolean };
export interface ToolPreviewData {
	kind: "command" | "edit" | "read" | "other";
	line: string;
	/** An edit's counts; none when it failed (D13) or its diff was cut. */
	meta?: { plus: number; minus: number };
	state: Extract<ChatRow, { kind: "tool" }>["state"];
	blocks: PreviewBlock[];
	/** The row's own Copy (the Copy table); none when the text is empty or cut (D12). */
	copy?: Copy;
}

/** What a closed and an open tool row show, and what its Copy copies. `lineCut`: the closed line is visibly cut as it opens. */
export function previewOf(row: Extract<ChatRow, { kind: "tool" }>, icon: IconName, lineCut = false): ToolPreviewData {
	const kind = icon === "square-terminal" ? "command" : row.diff ? "edit" : icon === "file" ? "read" : "other";
	const detail = row.detail ?? "";
	const failed = row.state === "failed";
	const copy = (name: string, text: string): Copy | undefined => (text === "" ? undefined : { name, text });
	// Only a labelled block has a label row, so only it carries its own Copy.
	const output = (label?: string, copies = true): PreviewBlock =>
		detail === ""
			? { ...(label ? { label } : {}), lines: [row.state === "running" ? "No output yet." : "No output."] }
			: { ...(label ? { label } : {}), lines: linesOf(detail), ...(label && copies ? { copy: { name: "Copy output", text: detail } } : {}), ...(failed && label ? { tail: true } : {}) };
	const base = { kind, line: row.summary, state: row.state } as const;
	if (kind === "command") {
		// D12: Lokkit cut the command, or a saved row has only its cut summary: half a command must never be pasted.
		const cut = row.command !== undefined ? row.command.endsWith(TRUNCATED) : row.summary.endsWith("…");
		const blocks: PreviewBlock[] = [];
		if (row.command !== undefined || lineCut) blocks.push({ label: "Command", lines: linesOf(row.command ?? row.summary) });
		blocks.push(output("Output", !cut));
		return { ...base, blocks, ...(cut ? {} : { copy: copy("Copy command", row.command ?? row.summary) }) };
	}
	if (kind === "edit") {
		const read = readDiff(row.diff!);
		const several = read.files.length > 1;
		const blocks: PreviewBlock[] = failed && detail !== "" ? [{ lines: linesOf(detail) }] : [];
		read.files.forEach((f, i) => {
			const last = i === read.files.length - 1 && read.truncated;
			blocks.push({
				...(several && f.path !== undefined ? { label: f.path, copy: copy("Copy new code", fileCode(f) + (last ? TRUNCATED : "")) } : {}),
				diff: f.lines, ...(last ? { truncated: true } : {}),
			});
		});
		if (read.files.length === 0 && read.truncated) blocks.push({ diff: [], truncated: true });
		const meta = failed || read.truncated ? undefined : { plus: read.files.reduce((n, f) => n + f.plus, 0), minus: read.files.reduce((n, f) => n + f.minus, 0) };
		const code = copy("Copy new code", newCode(read));
		return { ...base, blocks, ...(meta ? { meta } : {}), ...(code ? { copy: code } : {}) };
	}
	const top = copy(kind === "read" ? "Copy text" : "Copy output", detail);
	return { ...base, blocks: [output()], ...(top ? { copy: top } : {}) };
}

/** Code in a reply or a plan: the D3 line, "N lines", and whole when it is one line (D2). */
export function codePreview(code: string): { line: string; lines: string[]; count: string; whole: boolean } {
	const lines = linesOf(code);
	const whole = lines.length <= 1;
	return { line: whole ? (lines[0] ?? "") : firstLine(code), lines, count: whole ? "" : `${lines.length} lines`, whole };
}

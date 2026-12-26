// Plan rules: what a saveable plan is, the tasks it seeds, and how two plans differ. Pure functions
// with no filesystem and no Electron, so the store, the MCP tools and the UI all share one rulebook
// (ADR-0006). The task parser and the docs-tag rules are ported from pi-extensions 5a5789d, never
// imported (invariant 8): `agent/extensions/workflow-modes/plan-tasks.ts:53-146` and
// `agent/extensions/engineering-docs/filesystem.ts:788-843`. Task ids match Pi's for the same text.
import { createHash } from "node:crypto";
import { diff } from "node:util";

/** The largest plan Lokkit saves (ADR-0006; Pi's MAX_PLAN_BYTES). */
export const MAX_PLAN_BYTES = 256 * 1024;
/** Tasks past this many aren't seeded (Pi's MAX_PLAN_TASKS). */
export const MAX_PLAN_TASKS = 1000;
const MAX_TITLE = 120;

export interface PlanTaskMetadata {
	given?: string;
	when?: string;
	then?: string;
	nfrs?: string;
	verificationGate?: string;
	checkpoint?: string;
	files?: string;
	findings?: string;
}

export interface PlanTask {
	/** `task-<16 hex>`, from the normalised title and its occurrence: stable across saves of the same text. */
	id: string;
	title: string;
	metadata: PlanTaskMetadata;
}

export interface PlanCheck {
	/** Any error means the plan can't be saved. */
	errors: string[];
	warnings: string[];
	/** UTF-8 size of the text. */
	bytes: number;
	/** SHA-256 of the exact text, UTF-8, as hex (invariant 9). */
	sha256: string;
	title: string;
	tasks: PlanTask[];
}

// Control characters other than tab, LF and CR, and DEL: plan text is shown and stored as text.
const UNSAFE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const FENCE = /^\s*(`{3,}|~{3,})/;
/** A plan's title line: "# " and some text, outside code fences. */
const TITLE = /^#\s+\S/;

/** Checks plan text against the plan template's rules and seeds its tasks. Never throws. */
export function checkPlan(text: unknown): PlanCheck {
	if (typeof text !== "string") {
		return { errors: ["The plan must be text."], warnings: [], bytes: 0, sha256: "", title: "", tasks: [] };
	}
	const bytes = Buffer.byteLength(text, "utf8");
	const sha256 = createHash("sha256").update(text, "utf8").digest("hex");
	const errors: string[] = [];
	const warnings: string[] = [];
	if (!text.trim()) errors.push("The plan is empty.");
	if (!text.isWellFormed() || UNSAFE_CHARS.test(text)) errors.push("The plan has characters that aren't text (control characters or broken Unicode).");
	if (bytes > MAX_PLAN_BYTES) errors.push(`The plan is ${bytes} bytes; the limit is ${MAX_PLAN_BYTES} bytes (256 KiB).`);
	// A plan over the limit isn't parsed further: its size is the error to fix.
	if (errors.length > 0) return { errors, warnings, bytes, sha256, title: "", tasks: [] };

	const headings = sectionNumbers(text);
	const tasks = parsePlanTasks(text);
	if (!headings.has("4")) errors.push("The plan has no \"## Section 4 — Tasks\" heading.");
	else if (tasks.length === 0) errors.push("Section 4 has no unchecked top-level task (a line starting \"- [ ] \").");
	for (const finding of validatePlanDocsTags(text)) {
		if (!finding.valid) errors.push(`${finding.tag}: ${finding.error}`);
	}
	for (const [number, name] of [["1", "Non-Functional Requirements"], ["2", "Success Metrics"], ["3", "Risks and Assumptions"], ["5", "Definition of Done"]] as const) {
		if (!headings.has(number)) warnings.push(`The plan has no "## Section ${number} — ${name}" heading.`);
	}
	if (!proseLines(text).some((line) => TITLE.test(line))) warnings.push("The plan has no \"# \" title line, so Lokkit uses its first line as the title.");
	return { errors, warnings, bytes, sha256, title: planTitle(text), tasks };
}

/** Lines outside fenced code blocks, CRLF and CR normalised. */
function proseLines(text: string): string[] {
	const out: string[] = [];
	let fence: string | undefined;
	for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
		const match = FENCE.exec(line);
		if (match) {
			const marker = match[1]![0]!;
			if (!fence) fence = marker;
			else if (fence === marker) fence = undefined;
			continue;
		}
		if (!fence) out.push(line);
	}
	return out;
}

// "## Section 3.5" isn't Section 3.
function sectionNumbers(text: string): Set<string> {
	const numbers = new Set<string>();
	for (const line of proseLines(text)) {
		const match = /^##\s+Section\s+(\d+)(?![\d.])/i.exec(line);
		if (match) numbers.add(match[1]!);
	}
	return numbers;
}

/** The first "# " heading, else the first non-empty line, at most 120 characters. */
export function planTitle(text: string): string {
	const lines = proseLines(text);
	const heading = lines.find((line) => TITLE.test(line));
	const title = (heading ? heading.replace(/^#\s+/, "") : lines.find((line) => line.trim()) ?? "").replace(/\s+/g, " ").trim();
	return title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title;
}

// --- tasks: ported from pi-extensions plan-tasks.ts, unchanged in behaviour -----------------------

const SECTION_4_HEADING = /^##\s+Section\s+4(?:\s*[—-].*)?\s*$/i;
const SECTION_HEADING = /^##\s+/;
const CHECKBOX = /^-\s+\[([ xX])\](?:\s+(.+?))?\s*$/;
const METADATA = /^\s+-\s+\*\*(Given|When|Then|NFRs|Verification Gate|Checkpoint|Files|Findings):?\*\*\s*(.*)$/i;

/** The unchecked top-level checkboxes of Section 4, outside code fences. */
export function parsePlanTasks(planText: string): PlanTask[] {
	if (typeof planText !== "string" || planText.length === 0) return [];
	const tasks: PlanTask[] = [];
	const occurrences = new Map<string, number>();
	let inSection4 = false;
	let current: PlanTask | undefined;
	for (const line of proseLines(planText)) {
		if (SECTION_HEADING.test(line)) {
			if (SECTION_4_HEADING.test(line)) {
				inSection4 = true;
				current = undefined;
				continue;
			}
			if (inSection4) break;
			continue;
		}
		if (!inSection4) continue;
		const checkbox = CHECKBOX.exec(line);
		if (checkbox) {
			current = undefined;
			if (checkbox[1] !== " " || !checkbox[2] || tasks.length >= MAX_PLAN_TASKS) continue;
			const title = checkbox[2].trim();
			const normalized = title.replace(/\s+/g, " ");
			const occurrence = occurrences.get(normalized) ?? 0;
			occurrences.set(normalized, occurrence + 1);
			current = { id: stableTaskId(normalized, occurrence), title, metadata: {} };
			tasks.push(current);
			continue;
		}
		if (current) attachMetadata(current.metadata, line);
	}
	return tasks;
}

function stableTaskId(title: string, occurrence: number): string {
	return `task-${createHash("sha256").update(`${title}\u0000${occurrence}`).digest("hex").slice(0, 16)}`;
}

function attachMetadata(metadata: PlanTaskMetadata, line: string): void {
	const match = METADATA.exec(line);
	if (!match) return;
	const label = match[1]!;
	const key = metadataKey(label);
	if (key === "given" || key === "when" || key === "then") {
		Object.assign(metadata, splitGivenWhenThen(label, match[2]!));
		return;
	}
	const value = match[2]!.trim();
	if (value) metadata[key] = value;
}

function splitGivenWhenThen(label: string, value: string): PlanTaskMetadata {
	const normalized = label.toLowerCase();
	const parts: PlanTaskMetadata = {};
	if (normalized === "given") {
		const match = /^(.*?)\s+\*\*When\*\*\s*(.*?)\s+\*\*Then\*\*\s*(.*)$/i.exec(value);
		if (match) return dropEmpty({ given: match[1]!.trim(), when: match[2]!.trim(), then: match[3]!.trim() });
		parts.given = value.trim();
	} else if (normalized === "when") {
		const match = /^(.*?)\s+\*\*Then\*\*\s*(.*)$/i.exec(value);
		if (match) return dropEmpty({ when: match[1]!.trim(), then: match[2]!.trim() });
		parts.when = value.trim();
	} else {
		parts.then = value.trim();
	}
	return dropEmpty(parts);
}

// Pi sets a Given/When/Then part only when it's non-empty.
function dropEmpty(parts: PlanTaskMetadata): PlanTaskMetadata {
	return Object.fromEntries(Object.entries(parts).filter(([, v]) => v)) as PlanTaskMetadata;
}

function metadataKey(label: string): keyof PlanTaskMetadata {
	const normalized = label.toLowerCase();
	if (normalized === "nfrs") return "nfrs";
	if (normalized === "verification gate") return "verificationGate";
	if (normalized === "files") return "files";
	return normalized as "given" | "when" | "then" | "checkpoint" | "findings";
}

// --- docs tags: ported from pi-extensions engineering-docs filesystem.ts (ADR-0007) ----------------

/** A finished task that a revision of a Build's plan doesn't keep as it was (ADR-0018). */
export interface CarryOverProblem {
	task: string;
	title: string;
	problem: "missing" | "changed" | "out of order";
}

/**
 * The carry-over rule: a revision's task list starts with the Build's finished tasks, with the same ids
 * and the same parsed metadata, in the same order. Tasks after them may be added, removed or changed.
 * Returns each finished task the revision breaks the rule for; none means the revision keeps them all.
 */
export function carryOver(finished: readonly PlanTask[], revision: readonly PlanTask[]): CarryOverProblem[] {
	const problems: CarryOverProblem[] = [];
	finished.forEach((task, i) => {
		const at = revision.findIndex((t) => t.id === task.id);
		const problem = at === -1 ? "missing" : at !== i ? "out of order" : sameMetadata(task.metadata, revision[at]!.metadata) ? undefined : "changed";
		if (problem) problems.push({ task: task.id, title: task.title, problem });
	});
	return problems;
}

function sameMetadata(a: PlanTaskMetadata, b: PlanTaskMetadata): boolean {
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof PlanTaskMetadata>;
	return [...keys].every((key) => a[key] === b[key]);
}

export const DOCS_AREAS = ["architecture", "dev-workflow", "conventions", "invariants", "traps", "decisions", "design"] as const;
export const ADR_ACTIONS = ["new", "update", "supersede"] as const;

export interface DocsTagFinding {
	tag: string;
	valid: boolean;
	error?: string;
}

/** Every [DOCS…] and [ADR…] tag in the text, per line. A decisions tag needs an ADR action on its line. */
export function validatePlanDocsTags(planText: string): DocsTagFinding[] {
	const results: DocsTagFinding[] = [];
	for (const line of planText.split("\n")) {
		const lineResults: DocsTagFinding[] = [];
		let hasAdrAction = false;
		for (const [tag, kind, value] of line.matchAll(/\[(DOCS|ADR)(?::([^\]]+))?\]/g)) {
			if (kind === "DOCS") {
				if (value === undefined) lineResults.push({ tag, valid: false, error: "Bare [DOCS] tag is invalid. Specify area: [DOCS:architecture], [DOCS:dev-workflow], etc." });
				else if ((DOCS_AREAS as readonly string[]).includes(value)) lineResults.push({ tag, valid: true });
				else lineResults.push({ tag, valid: false, error: `Unknown docs area: ${value}. Valid areas: ${DOCS_AREAS.join(", ")}` });
				continue;
			}
			if (value === undefined) {
				lineResults.push({ tag, valid: false, error: `Bare [ADR] tag is invalid. Specify action: ${ADR_ACTIONS.map((a) => `[ADR:${a}]`).join(", ")}` });
			} else if ((ADR_ACTIONS as readonly string[]).includes(value)) {
				hasAdrAction = true;
				lineResults.push({ tag, valid: true });
			} else {
				lineResults.push({ tag, valid: false, error: `Unknown ADR action: ${value}. Valid actions: ${ADR_ACTIONS.join(", ")}` });
			}
		}
		if (!hasAdrAction) {
			for (const result of lineResults) {
				if (result.tag === "[DOCS:decisions]" && result.valid) {
					result.valid = false;
					result.error = "[DOCS:decisions] must be accompanied by [ADR:new], [ADR:update], or [ADR:supersede]";
				}
			}
		}
		results.push(...lineResults);
	}
	return results;
}

// --- edits -----------------------------------------------------------------------------------------

/** One change to a plan's text: `old`, exactly as it stands there and only once, becomes `new`. */
export interface PlanEdit {
	old: string;
	new: string;
}

/**
 * The edits applied in order, all or none: each `old` must be in the text, as edited so far, exactly once.
 * By position and never `String.replace`, which would read `$&` in a plan as a pattern.
 */
export function applyEdits(text: string, edits: readonly PlanEdit[]): { ok: true; text: string } | { ok: false; error: string } {
	for (const [i, edit] of edits.entries()) {
		const refuse = (why: string) => ({ ok: false as const, error: `Edit ${i + 1} of ${edits.length}: ${why}` });
		if (edit.old === "") return refuse("its old text is empty.");
		const at = text.indexOf(edit.old);
		if (at === -1) return refuse("its old text isn't in the plan. It must match exactly, after the edits before it.");
		if (text.indexOf(edit.old, at + 1) !== -1) return refuse("its old text is in the plan more than once. Include more of the text around it.");
		text = text.slice(0, at) + edit.new + text.slice(at + edit.old.length);
	}
	return { ok: true, text };
}

// --- diff ------------------------------------------------------------------------------------------

export type SectionChange = "same" | "changed" | "added" | "removed";

export interface SectionDiff {
	/** The "## " heading line, or "" for the text before the first one. */
	heading: string;
	change: SectionChange;
	/** For a changed section: each line prefixed "+ ", "- " or "  ". */
	lines?: string[];
}

interface Section {
	heading: string;
	key: string;
	lines: string[];
}

// Splits at "## " headings outside code fences. A repeated heading is told apart by its occurrence.
function sections(text: string): Section[] {
	const list: Section[] = [{ heading: "", key: "", lines: [] }];
	const seen = new Map<string, number>();
	let fence: string | undefined;
	for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
		const match = FENCE.exec(line);
		if (match) {
			const marker = match[1]![0]!;
			if (!fence) fence = marker;
			else if (fence === marker) fence = undefined;
		} else if (!fence && /^##\s/.test(line)) {
			const name = line.replace(/\s+/g, " ").trim();
			const n = seen.get(name) ?? 0;
			seen.set(name, n + 1);
			list.push({ heading: line.trim(), key: `${name}\u0000${n}`, lines: [] });
			continue;
		}
		list.at(-1)!.lines.push(line);
	}
	// Drop an empty preamble, so plans that start with a heading don't report it.
	if (list[0]!.lines.every((line) => !line.trim())) list.shift();
	return list;
}

/** Section by section, how `b` differs from `a`: b's sections in order, then those only in a. */
export function diffPlans(a: string, b: string): SectionDiff[] {
	const before = sections(a);
	const after = sections(b);
	const old = new Map(before.map((s) => [s.key, s]));
	const result: SectionDiff[] = [];
	for (const section of after) {
		const previous = old.get(section.key);
		if (!previous) {
			result.push({ heading: section.heading, change: "added" });
			continue;
		}
		old.delete(section.key);
		if (previous.lines.join("\n") === section.lines.join("\n")) {
			result.push({ heading: section.heading, change: "same" });
			continue;
		}
		// util.diff(old, new): 1 marks a line only in old, -1 a line only in new.
		const lines = diff(previous.lines, section.lines).map(([op, line]) => `${op === 1 ? "-" : op === -1 ? "+" : " "} ${line}`);
		result.push({ heading: section.heading, change: "changed", lines });
	}
	for (const section of old.values()) result.push({ heading: section.heading, change: "removed" });
	return result;
}

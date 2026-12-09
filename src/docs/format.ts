// The engineering-docs format, as pure functions with no filesystem access.
// Ported from pi-docs (pi-extensions agent/extensions/engineering-docs/filesystem.ts
// and constants.ts) so the ADR index and pointer blocks stay byte-identical to
// its output (ADR-0010). Keep pi-docs' exact logic, quirks included; the golden
// tests compare against it.

export const DOCS_DIR = "docs/engineering";
export const MANIFEST_FILE = "manifest.json";
export const DECISIONS_DIR = "decisions";
export const DECISIONS_INDEX = "README.md";
export const ADR_TEMPLATE = "ADR-template.md";

export const SPOKE_FILES = ["AGENTS.md", "CLAUDE.md"] as const;
export const SPOKE_MARKER_START = "<!-- pi-docs:start (generated — edit docs/engineering/, not this block) -->";
export const SPOKE_MARKER_END = "<!-- pi-docs:end -->";

export const MANIFEST_VERSION = 1;
export const MANIFEST_KIND = "engineering-docs";
export const MANAGED_BY = "lokkit";

export const CANONICAL_DOCS = [
	"README.md",
	"architecture.md",
	"dev-workflow.md",
	"conventions.md",
	"invariants.md",
	"traps.md",
] as const;

export const ADR_STATUSES = ["Proposed", "Active", "Superseded", "Deprecated"] as const;
const REQUIRED_ADR_FIELDS = ["id", "title", "status", "date"] as const;
const ADR_ID = /^ADR-\d{4,}$/;

export interface DocsManifest {
	version: number;
	kind: string;
	managedBy: string;
	entrypoint: string;
	canonicalDocs: string[];
	generated: string[];
}

/** A file in the decisions folder that the index lists: `ADR-*.md`, except the template. */
export function isAdrFile(name: string): boolean {
	return name.startsWith("ADR-") && name.endsWith(".md") && name !== ADR_TEMPLATE;
}

/**
 * pi-docs' frontmatter parser: LF-only `---` fences, one `key: value` per line,
 * split at the first colon. No YAML: a CRLF file has no frontmatter, and quotes
 * or multi-line values are kept as raw text.
 */
export function parseFrontmatter(content: string): Record<string, string> {
	const match = content.match(/^---\n([\s\S]*?)\n---/);
	if (!match) return {};
	const result: Record<string, string> = {};
	for (const line of match[1].split("\n")) {
		const colonIdx = line.indexOf(":");
		if (colonIdx > 0) {
			result[line.slice(0, colonIdx).trim()] = line.slice(colonIdx + 1).trim();
		}
	}
	return result;
}

export interface AdrEntry {
	filename: string;
	content: string;
}

/**
 * The decisions index. `entries` must be the ADR files (see `isAdrFile`) in
 * readdir order: pi-docs sorts with a comparator that is inconsistent for a
 * missing or duplicate id, so the order of such rows depends on the input order.
 */
export function renderDecisionIndex(entries: readonly AdrEntry[]): string {
	const adrs = entries.map((entry) => ({ filename: entry.filename, meta: parseFrontmatter(entry.content) }));
	adrs.sort((a, b) => a.meta.id?.localeCompare(b.meta.id ?? "") ?? 0);
	const rows = adrs.map((adr) => {
		const id = adr.meta.id ?? adr.filename.replace(".md", "");
		const status = adr.meta.status ?? "Unknown";
		const summary = adr.meta.title ?? adr.filename;
		const readWhen = adr.meta.readWhen ?? "";
		return `| ${id} | ${status} | ${summary} | ${readWhen} |`;
	});
	return "# Decisions\n\n| ADR | Status | Summary | Read when |\n|---|---|---|---|\n" + rows.join("\n") + "\n";
}

/** The generated block that AGENTS.md and CLAUDE.md carry, markers included. */
export function pointerBlock(): string {
	return `${SPOKE_MARKER_START}
# Project knowledge
Before writing code, read:
- docs/engineering/invariants.md — rules that must not break
- docs/engineering/conventions.md — how this codebase is written
Full docs (architecture, ADRs, traps): docs/engineering/
${SPOKE_MARKER_END}
`;
}

/**
 * `existing` with its pointer block replaced, or with one appended after a blank
 * line. Content outside the markers is kept byte for byte. `null` means the file
 * doesn't exist.
 */
export function mergePointerBlock(existing: string | null): string {
	const body = pointerBlock();
	if (existing === null) return body;

	const start = existing.indexOf(SPOKE_MARKER_START);
	const end = existing.indexOf(SPOKE_MARKER_END, start + SPOKE_MARKER_START.length);
	if (start !== -1 && end !== -1) {
		let afterEnd = end + SPOKE_MARKER_END.length;
		if (existing.slice(afterEnd, afterEnd + 2) === "\r\n") afterEnd += 2;
		else if (existing[afterEnd] === "\n") afterEnd += 1;
		return existing.slice(0, start) + body + existing.slice(afterEnd);
	}

	if (existing.length === 0) return body;
	if (existing.endsWith("\n\n")) return existing + body;
	if (existing.endsWith("\n")) return existing + "\n" + body;
	return existing + "\n\n" + body;
}

export interface AdrFindings {
	errors: string[];
	warnings: string[];
}

/** One ADR's frontmatter checks (ADR-0009). Duplicate ids span files, so the caller checks those. */
export function validateAdr(content: string): AdrFindings {
	const meta = parseFrontmatter(content);
	const errors: string[] = [];
	for (const field of REQUIRED_ADR_FIELDS) {
		if (!meta[field] || meta[field].trim() === "") errors.push(`Missing required field: ${field}`);
	}
	if (meta.status && !(ADR_STATUSES as readonly string[]).includes(meta.status)) {
		errors.push(`Invalid status: ${meta.status}. Must be one of: ${ADR_STATUSES.join(", ")}`);
	}
	if (meta.id && !ADR_ID.test(meta.id)) {
		errors.push(`Invalid ADR ID format: ${meta.id}. Must match ADR-NNNN`);
	}
	const warnings = meta.readWhen ? [] : ["Missing readWhen"];
	return { errors, warnings };
}

// ── Init templates ──

const README_CONTENT = `# Engineering Docs

These docs are plain Markdown for all contributors.

This project uses Lokkit's docs tooling (\`lokkit docs\`) for initialization,
validation, and generated indexes. If you edit generated sections,
run \`lokkit docs update\` to refresh them.

## Structure

- **architecture.md** — System shape, component boundaries, data flow
- **dev-workflow.md** — Setup, env, commands, build/test/deploy steps
- **conventions.md** — Naming, style, patterns, coding rules
- **invariants.md** — Must-not-break rules
- **traps.md** — Known gotchas, pitfalls, and issues
- **decisions/** — Architectural decision records (ADRs)
`;

function topicPlaceholder(topic: string): string {
	return `<!-- TODO: document verified project ${topic} -->\n\n## ${topic.charAt(0).toUpperCase() + topic.slice(1)}\n\n<!-- Replace this placeholder with verified project documentation. -->\n<!-- Include only facts confirmed by code inspection or authoritative sources. -->\n<!-- Mark unsupported claims as TODO. -->\n`;
}

// pi-docs' template plus a readWhen line, which Lokkit's check warns about when missing.
const ADR_TEMPLATE_CONTENT = `---
id: ADR-000N
title: Short title
status: Proposed | Active | Superseded | Deprecated
date: YYYY-MM-DD
readWhen: one line on when to read this ADR
---

# ADR-000N: Short title

## Decision

- Decision point 1
- Decision point 2

## Why

- Main reason/tradeoff 1
- Main reason/tradeoff 2

## Affects

Docs:

- \`docs/engineering/...\`

Code:

- \`src/...\`

## Consequences

- Good: benefit 1
- Good: benefit 2
- Bad/risk: risk 1

## Read when

- touching relevant area 1
- touching relevant area 2

## Supersedes

- (ADR-XXXXX, if any)
`;

/** A fresh manifest. Init writes it only when none exists, so an existing managedBy is kept (ADR-0010). */
export function newManifest(): DocsManifest {
	return {
		version: MANIFEST_VERSION,
		kind: MANIFEST_KIND,
		managedBy: MANAGED_BY,
		entrypoint: `${DOCS_DIR}/README.md`,
		canonicalDocs: CANONICAL_DOCS.map((doc) => `${DOCS_DIR}/${doc}`),
		generated: [`${DOCS_DIR}/${DECISIONS_DIR}/${DECISIONS_INDEX}`, ...SPOKE_FILES],
	};
}

export interface InitFile {
	/** Repository-relative path. */
	path: string;
	content: string;
}

/**
 * The static files init creates when missing, in pi-docs' order. The decisions
 * index and the pointer blocks depend on what's on disk, so the caller adds them.
 */
export function initFiles(): InitFile[] {
	const files: InitFile[] = [{ path: `${DOCS_DIR}/README.md`, content: README_CONTENT }];
	for (const doc of CANONICAL_DOCS) {
		if (doc === "README.md") continue;
		files.push({ path: `${DOCS_DIR}/${doc}`, content: topicPlaceholder(doc.replace(".md", "")) });
	}
	files.push({ path: `${DOCS_DIR}/${DECISIONS_DIR}/${ADR_TEMPLATE}`, content: ADR_TEMPLATE_CONTENT });
	files.push({ path: `${DOCS_DIR}/${MANIFEST_FILE}`, content: JSON.stringify(newManifest(), null, 2) + "\n" });
	return files;
}

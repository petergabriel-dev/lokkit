import { test } from "node:test";
import assert from "node:assert/strict";
import {
	ADR_TEMPLATE,
	SPOKE_MARKER_END,
	SPOKE_MARKER_START,
	initFiles,
	isAdrFile,
	mergePointerBlock,
	parseFrontmatter,
	pointerBlock,
	renderDecisionIndex,
	validateAdr,
} from "./format.ts";

const HEADER = "# Decisions\n\n| ADR | Status | Summary | Read when |\n|---|---|---|---|\n";

function adr(fields: Record<string, string>, body = "\n# Body\n"): string {
	const lines = Object.entries(fields).map(([key, value]) => `${key}: ${value}`);
	return `---\n${lines.join("\n")}\n---\n${body}`;
}

const VALID = { id: "ADR-0001", title: "First", status: "Active", date: "2026-12-09", readWhen: "always" };

test("parseFrontmatter splits at the first colon and trims", () => {
	assert.deepEqual(parseFrontmatter("---\nid: ADR-0001\ntitle:  A: b c \nnocolon\n:skip\n---\nbody"), {
		id: "ADR-0001",
		title: "A: b c",
	});
});

test("parseFrontmatter finds nothing without LF fences, as pi-docs does", () => {
	assert.deepEqual(parseFrontmatter("no frontmatter"), {});
	assert.deepEqual(parseFrontmatter("---\r\nid: ADR-0001\r\n---\r\n"), {});
	assert.deepEqual(parseFrontmatter("\n---\nid: ADR-0001\n---\n"), {});
});

test("renderDecisionIndex with no ADRs ends in a blank line", () => {
	assert.equal(renderDecisionIndex([]), "# Decisions\n\n| ADR | Status | Summary | Read when |\n|---|---|---|---|\n\n");
});

test("renderDecisionIndex sorts by id and formats rows", () => {
	const index = renderDecisionIndex([
		{ filename: "ADR-0010-b.md", content: adr({ ...VALID, id: "ADR-0010", title: "Tenth: with colon" }) },
		{ filename: "ADR-0002-a.md", content: adr({ ...VALID, id: "ADR-0002", title: "Second" }) },
	]);
	assert.equal(
		index,
		HEADER + "| ADR-0002 | Active | Second | always |\n| ADR-0010 | Active | Tenth: with colon | always |\n",
	);
});

test("renderDecisionIndex falls back for missing fields", () => {
	assert.equal(
		renderDecisionIndex([{ filename: "ADR-0003-x.md", content: adr({ id: "ADR-0003" }) }]),
		HEADER + "| ADR-0003 | Unknown | ADR-0003-x.md |  |\n",
	);
	// A missing id falls back to the filename; tested alone, since its sort order isn't defined.
	assert.equal(
		renderDecisionIndex([{ filename: "ADR-0004-y.md", content: "no frontmatter" }]),
		HEADER + "| ADR-0004-y | Unknown | ADR-0004-y.md |  |\n",
	);
});

test("isAdrFile skips the template and non-ADR files", () => {
	assert.equal(isAdrFile("ADR-0001-x.md"), true);
	assert.equal(isAdrFile(ADR_TEMPLATE), false);
	assert.equal(isAdrFile("README.md"), false);
	assert.equal(isAdrFile("ADR-0001-x.txt"), false);
});

test("pointerBlock is pi-docs' block, markers included", () => {
	assert.equal(
		pointerBlock(),
		"<!-- pi-docs:start (generated — edit docs/engineering/, not this block) -->\n" +
			"# Project knowledge\n" +
			"Before writing code, read:\n" +
			"- docs/engineering/invariants.md — rules that must not break\n" +
			"- docs/engineering/conventions.md — how this codebase is written\n" +
			"Full docs (architecture, ADRs, traps): docs/engineering/\n" +
			"<!-- pi-docs:end -->\n",
	);
});

test("mergePointerBlock appends after a blank line", () => {
	const block = pointerBlock();
	assert.equal(mergePointerBlock(null), block);
	assert.equal(mergePointerBlock(""), block);
	assert.equal(mergePointerBlock("hand"), "hand\n\n" + block);
	assert.equal(mergePointerBlock("hand\n"), "hand\n\n" + block);
	assert.equal(mergePointerBlock("hand\n\n"), "hand\n\n" + block);
});

test("mergePointerBlock replaces a stale block and keeps everything outside it", () => {
	const block = pointerBlock();
	const stale = `${SPOKE_MARKER_START}\nold body\n${SPOKE_MARKER_END}`;
	assert.equal(mergePointerBlock(`top\n${stale}\nbottom\n`), `top\n${block}bottom\n`);
	assert.equal(mergePointerBlock(`top\r\n${stale}\r\nbottom\r\n`), `top\r\n${block}bottom\r\n`);
	assert.equal(mergePointerBlock(`${stale}`), block);
	assert.equal(mergePointerBlock(`${stale}\n\nafter\n`), `${block}\nafter\n`);
});

test("mergePointerBlock is idempotent", () => {
	for (const input of [null, "", "hand", "hand\n", `a\n${pointerBlock()}\nb`]) {
		const once = mergePointerBlock(input);
		assert.equal(mergePointerBlock(once), once);
	}
});

test("mergePointerBlock appends when only one marker is present", () => {
	const lone = `x\n${SPOKE_MARKER_START}\n`;
	assert.equal(mergePointerBlock(lone), lone + "\n" + pointerBlock());
});

test("validateAdr accepts a valid ADR, ids of 4 or more digits included", () => {
	assert.deepEqual(validateAdr(adr(VALID)), { errors: [], warnings: [] });
	assert.deepEqual(validateAdr(adr({ ...VALID, id: "ADR-12345" })).errors, []);
});

test("validateAdr reports missing fields, bad status and bad ids", () => {
	assert.deepEqual(validateAdr("no frontmatter").errors, [
		"Missing required field: id",
		"Missing required field: title",
		"Missing required field: status",
		"Missing required field: date",
	]);
	assert.deepEqual(validateAdr(adr({ ...VALID, title: "" })).errors, ["Missing required field: title"]);
	assert.deepEqual(validateAdr(adr({ ...VALID, status: "Accepted" })).errors, [
		"Invalid status: Accepted. Must be one of: Proposed, Active, Superseded, Deprecated",
	]);
	assert.deepEqual(validateAdr(adr({ ...VALID, id: "ADR-12" })).errors, [
		"Invalid ADR ID format: ADR-12. Must match ADR-NNNN",
	]);
});

test("validateAdr warns on a missing readWhen", () => {
	const { readWhen, ...rest } = VALID;
	assert.deepEqual(validateAdr(adr(rest)), { errors: [], warnings: ["Missing readWhen"] });
});

test("initFiles: Lokkit manifest, pi-docs placeholders, template outside the index", () => {
	const files = new Map(initFiles().map((file) => [file.path, file.content]));
	assert.deepEqual([...files.keys()], [
		"docs/engineering/README.md",
		"docs/engineering/architecture.md",
		"docs/engineering/dev-workflow.md",
		"docs/engineering/conventions.md",
		"docs/engineering/invariants.md",
		"docs/engineering/traps.md",
		"docs/engineering/decisions/ADR-template.md",
		"docs/engineering/manifest.json",
	]);
	const manifest = JSON.parse(files.get("docs/engineering/manifest.json")!);
	assert.equal(manifest.managedBy, "lokkit");
	assert.equal(manifest.kind, "engineering-docs");
	assert.equal(manifest.version, 1);
	assert.deepEqual(manifest.generated, ["docs/engineering/decisions/README.md", "AGENTS.md", "CLAUDE.md"]);
	assert.match(files.get("docs/engineering/README.md")!, /lokkit docs/);
	assert.match(files.get("docs/engineering/dev-workflow.md")!, /\n## Dev-workflow\n/);
	assert.equal(parseFrontmatter(files.get("docs/engineering/decisions/ADR-template.md")!).readWhen !== undefined, true);
});

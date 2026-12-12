import { strict as assert } from "node:assert";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Lokkit's Claude plugin folder: the 23 skills copied from pi-extensions 5a5789d (ADR-0007).
const PLUGIN = fileURLToPath(new URL("../plugin/", import.meta.url));
const SKILLS = join(PLUGIN, "skills");

const files = (dir: string): string[] =>
	readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
const skillDirs = () => readdirSync(SKILLS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const frontMatter = (text: string): string[] => {
	const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
	assert.ok(m, "front matter");
	return m[1].split("\n");
};

test("the plugin holds exactly 23 skills, each named for its folder with a one-line description", () => {
	const dirs = skillDirs();
	assert.equal(dirs.length, 23);
	for (const dir of dirs) {
		const lines = frontMatter(readFileSync(join(SKILLS, dir, "SKILL.md"), "utf8"));
		const field = (key: string) => lines.filter((l) => l.startsWith(`${key}:`)).map((l) => l.slice(key.length + 1).trim());
		assert.deepEqual(field("name"), [dir], `${dir}: name`);
		const [description] = field("description");
		assert.ok(description && description !== "|" && description !== ">", `${dir}: description is one line`);
		// A key-less line would be a folded description or a list.
		for (const l of lines) assert.match(l, /^[a-z-]+:/, `${dir}: one line per key`);
	}
});

test("no skill declares allowed-tools, so no skill can widen an agent's tools", () => {
	for (const f of files(SKILLS).filter((f) => f.endsWith(".md"))) {
		assert.doesNotMatch(readFileSync(f, "utf8"), /^allowed-tools:/m, relative(PLUGIN, f));
	}
});

test("every relative Markdown link in the skills resolves", () => {
	for (const f of files(SKILLS).filter((f) => f.endsWith(".md"))) {
		// Links in fenced code blocks are examples, not links.
		const text = readFileSync(f, "utf8").replace(/^```[\s\S]*?^```/gm, "");
		for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
			if (/^(https?:|mailto:|#)/.test(target)) continue;
			const path = join(dirname(f), decodeURI(target.split("#")[0]));
			assert.ok(existsSync(path), `${relative(PLUGIN, f)} links to missing ${target}`);
		}
	}
});

test("the plugin folder holds only .claude-plugin/plugin.json and skills/, so it adds no hooks, agents, commands or MCP servers", () => {
	assert.deepEqual(readdirSync(PLUGIN).sort(), [".claude-plugin", "skills"]);
	assert.deepEqual(readdirSync(join(PLUGIN, ".claude-plugin")), ["plugin.json"]);
});

test("invariant 8: no skill names Pi, its tools or its modes (only THIRD_PARTY_NOTICES.md keeps pi-extensions' provenance)", () => {
	const pi = /\bPi\b|pi-extensions|discussion_notes|capture_note|pi-claude-bridge|browser_|\/mode|\/browser|subagent_message|agentScope/;
	for (const f of files(PLUGIN).filter((f) => !f.endsWith("THIRD_PARTY_NOTICES.md"))) {
		assert.doesNotMatch(readFileSync(f, "utf8"), pi, relative(PLUGIN, f));
	}
});

test("plugin.json parses and names the plugin lokkit", () => {
	const manifest = JSON.parse(readFileSync(join(PLUGIN, ".claude-plugin", "plugin.json"), "utf8"));
	assert.equal(manifest.name, "lokkit");
});

import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkArgs, claudeCommands, claudeCommandText, CODEX_VERIFIED, codexCommands, codexVersion, commandInfo, COMMANDS, commandSpec, slashLeading } from "./commands.ts";
import { chatEvent } from "./policy.ts";

const root = join(fileURLToPath(import.meta.url), "../../../..");
const spec = (id: string) => COMMANDS.find((c) => c.id === id)!;

test("M11c T3: the inventory is exactly the verified commands, each with a canonical id, Lokkit's own one-line description and its modes", () => {
	assert.deepEqual(COMMANDS.map((c) => [c.id, c.modes.join(",")]), [
		["claude.context", "home,plan,build"],
		["claude.usage", "home,plan,build"],
		["claude.compact", "home,plan,build"],
		["codex.compact", "home,plan,build"],
		["codex.review", "home,plan"],
	]);
	for (const c of COMMANDS) {
		assert.equal(c.id, `${c.cli}.${c.name}`);
		assert.match(c.description, /^[A-Z][^\n]{10,100}\.$/, c.id);
		assert.equal(c.confirm, false, "none of the verified commands needs a confirmation");
		assert.equal(commandSpec(c.cli, c.id), c);
		assert.deepEqual(Object.keys(commandInfo(c)).sort(), ["args", "confirm", "description", "id", "name"], "the window gets no cli or modes");
	}
	assert.equal(new Set(COMMANDS.map((c) => c.id)).size, COMMANDS.length);
	assert.equal(commandSpec("codex", "claude.context"), undefined, "an id maps only for its own agent");
	assert.deepEqual(spec("claude.compact").args, [{ key: "instructions", label: "Instructions", help: "Optional. What the summary should keep, in one line.", kind: "text", required: false, max: 2000 }]);
});

test("M11c T3: the code's inventory matches spike/chat/CHECKLIST.md's, row for row, and names no excluded command", () => {
	const text = readFileSync(join(root, "spike/chat/CHECKLIST.md"), "utf8");
	const inventory = text.slice(text.indexOf("### The inventory"), text.indexOf("**Slash text as text:**"));
	const claude = inventory.slice(inventory.indexOf("**Claude Code**"), inventory.indexOf("**Codex**"));
	const codex = inventory.slice(inventory.indexOf("**Codex**"));
	const rows = (section: string) => [...section.matchAll(/^\| `\/([a-z-]+)`/gm)].map((m) => m[1]);
	assert.deepEqual(rows(claude), COMMANDS.filter((c) => c.cli === "claude").map((c) => c.name));
	assert.deepEqual(rows(codex), COMMANDS.filter((c) => c.cli === "codex").map((c) => c.name));
	for (const excluded of ["clear", "resume", "model", "init", "login", "logout", "permissions", "config", "code-review", "goal", "diff", "undo"]) {
		assert.ok(!COMMANDS.some((c) => c.name === excluded), excluded);
	}
});

test("M11c T3: Claude's listing: a builtin by name or alias maps; a non-builtin of the same name or alias shadows it; mode filters", () => {
	const listed = [{ name: "compact", builtin: true }, { name: "context", builtin: true }, { name: "stats", aliases: ["usage", "cost"], builtin: true }];
	assert.deepEqual(claudeCommands(listed, "home"), ["claude.context", "claude.usage", "claude.compact"]);
	assert.deepEqual(claudeCommands([...listed, { name: "usage" }], "home"), ["claude.context", "claude.compact"]);
	assert.deepEqual(claudeCommands([...listed, { name: "mine", aliases: ["compact"], builtin: false }], "build"), ["claude.context", "claude.usage"]);
	assert.deepEqual(claudeCommands([{ name: "compact" }, { name: "context" }], "home"), [], "no builtin marker: an older CLI lists none");
	assert.deepEqual(claudeCommands([{ name: "compact", builtin: "yes" as unknown as boolean }], "home"), [], "only a true marker counts");
	assert.deepEqual(claudeCommands([{ name: "compact", aliases: "compact" as unknown as string[], builtin: true }], "home"), ["claude.compact"], "malformed aliases are ignored");
});

test("M11c T3: Codex's version gate: the verified version and newer list their commands; older, unreadable or someone else's version lists none", () => {
	assert.deepEqual(CODEX_VERIFIED, [0, 179, 0]);
	assert.deepEqual(codexVersion("codex_cli_rs/0.179.0 (Mac OS 26.6.0; arm64) lokkit (lokkit; 9.9.9)"), [0, 179, 0]);
	assert.equal(codexVersion("fake"), undefined);
	assert.equal(codexVersion("(lokkit; 0.179.0)"), undefined);
	assert.deepEqual(codexCommands("codex_cli_rs/0.179.0 (x)", "home"), ["codex.compact", "codex.review"]);
	assert.deepEqual(codexCommands("codex_cli_rs/1.0.0 (x)", "plan"), ["codex.compact", "codex.review"]);
	assert.deepEqual(codexCommands("codex_cli_rs/0.179.0 (x)", "build"), ["codex.compact"]);
	for (const ua of ["codex_cli_rs/0.178.99 (x)", "codex_cli_rs/0.9.0", "", "codex_cli_rs/0.179 (x)"]) assert.deepEqual(codexCommands(ua, "home"), [], ua);
});

test("M11c T3: arguments: exact keys, text, one line, trimmed, within the limit in characters; an empty optional one is left out", () => {
	const compact = spec("claude.compact");
	assert.deepEqual(checkArgs(compact, {}), { ok: true, values: {} });
	assert.deepEqual(checkArgs(compact, { instructions: "   " }), { ok: true, values: {} });
	assert.deepEqual(checkArgs(compact, { instructions: " keep\tit " }), { ok: false, error: "Instructions must be one line of plain text." }, "a tab is a control character");
	assert.deepEqual(checkArgs(compact, { instructions: "😀".repeat(2000) }), { ok: true, values: { instructions: "😀".repeat(2000) } }, "characters, not UTF-16 units");
	assert.equal(checkArgs(compact, { instructions: "😀".repeat(2001) }).ok, false);
	assert.equal(checkArgs(compact, Object.create({ instructions: "x" })).ok, false, "only a plain object");
	assert.equal(checkArgs(compact, new Map()).ok, false);
	assert.deepEqual(checkArgs(spec("codex.review"), { target: "x" }), { ok: false, error: "/review doesn't take that argument." });
	const required = { ...compact, args: [{ ...compact.args[0]!, required: true }] };
	assert.deepEqual(checkArgs(required, {}), { ok: false, error: "Instructions is required." });
	assert.equal(claudeCommandText(compact, { instructions: "Keep the names." }), "/compact Keep the names.");
	assert.equal(claudeCommandText(spec("claude.context"), {}), "/context");
});

test("M11c T3: slash-leading text is what Claude would dispatch: a / first, after any spaces", () => {
	for (const text of ["/compact", " /context", "\n\t/x", "/"]) assert.equal(slashLeading(text), true, JSON.stringify(text));
	for (const text of ["Please /context", "a/b", "", "@src/x.ts", "\\/compact"]) assert.equal(slashLeading(text), false, JSON.stringify(text));
});

test("M11c T3, invariant 10: a command row is checked and cleaned like any chat event; its output is capped plain text", () => {
	assert.deepEqual(chatEvent({ type: "command", id: "L-command-1", name: "compact", state: "running" }), { type: "command", id: "L-command-1", name: "compact", state: "running" });
	assert.deepEqual(chatEvent({ type: "command", id: "c", name: "context", state: "done", error: "" }), { type: "command", id: "c", name: "context", state: "done" }, "an empty error is left out, as a tool's empty detail");
	assert.deepEqual(chatEvent({ type: "command", id: "c", name: "context", state: "done", detail: "a\u0007b\r\nc" }), { type: "command", id: "c", name: "context", state: "done", detail: "ab\nc" });
	const long = chatEvent({ type: "command", id: "c", name: "usage", state: "failed", error: "e".repeat(5000), detail: "d".repeat(20_000) }) as { detail: string; error: string };
	assert.ok(Buffer.byteLength(long.detail) <= 16 * 1024 && long.detail.endsWith("… truncated"));
	assert.ok(Buffer.byteLength(long.error) <= 2 * 1024 && long.error.endsWith("…"));
	for (const bad of [
		{ type: "command", id: "c", name: "<b>x</b>", state: "done" },
		{ type: "command", id: "c", name: "Compact", state: "done" },
		{ type: "command", id: "c", name: "compact", state: "ok" },
		{ type: "command", id: "", name: "compact", state: "done" },
		{ type: "command", id: "c", name: "compact", state: "done", detail: 5 },
	]) assert.equal(chatEvent(bad), null, JSON.stringify(bad));
});

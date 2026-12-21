import { strict as assert } from "node:assert";
import { test } from "node:test";
import { cleanName, copyName, nameError, snippetSource, textError } from "./snippetForm.ts";

test("M11c T7: the editor's name and text checks, in SnippetsDialog.md's words", () => {
	assert.equal(nameError(""), "Enter a name.");
	assert.equal(nameError("   "), "Enter a name.");
	assert.equal(nameError("x".repeat(65)), "A name is at most 64 characters.");
	assert.equal(nameError("é".repeat(64)), undefined, "characters, not bytes");
	for (const bad of [".hidden", "a/b", "a\\b", "semi;colon", "tab\there"]) assert.equal(nameError(bad), "Use letters, numbers, spaces, dots, dashes and underscores, not starting with a dot.", bad);
	assert.equal(nameError("  Daily standup_1.2-x  "), undefined, "spaces at the ends are dropped");
	assert.equal(cleanName("  Café "), "Café");
	assert.equal(textError(" \n "), "Enter some text.");
	assert.equal(textError("é".repeat(32 * 1024 + 1)), "That's more than 64 KB.");
	assert.equal(textError("x".repeat(64 * 1024)), undefined);
});

test("M11c T7: Save a Copy's name: '<name> copy', then 'copy 2' and on, in any case, cut to 64 characters", () => {
	assert.equal(copyName("standup", []), "standup copy");
	assert.equal(copyName("standup", ["Standup Copy"]), "standup copy 2");
	assert.equal(copyName("standup", ["standup copy", "standup copy 2"]), "standup copy 3");
	const long = "x".repeat(64);
	assert.equal(copyName(long, []), `${"x".repeat(59)} copy`);
	assert.equal([...copyName(long, [`${"x".repeat(59)} copy`])].length, 64);
});

test("M11c T7: Save as Snippet's text leaves pills out", () => {
	const skill = { id: `sk-${"a".repeat(24)}`, name: "review", description: "", source: "project" as const, location: ".claude/skills/review" };
	assert.equal(snippetSource([{ type: "text", text: "Use " }, { type: "skill", skill }, { type: "text", text: " then ship" }]), "Use  then ship");
	assert.equal(snippetSource([{ type: "skill", skill }]), "");
});

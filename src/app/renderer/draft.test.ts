import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseSend } from "../main/policy.ts";
import { draftBytes, draftClipboard, draftHasContent, draftMessage, normalDraft, textDraft, type Draft } from "./draft.ts";

const UUID = "11111111-1111-4111-8111-111111111111";
const skill = { id: `sk-${"a".repeat(24)}`, name: "review", description: "Reviews.", source: "project" as const, location: ".claude/skills/review" };
const snapshot = { kind: "plan" as const, id: "p-0123456789ab", at: "2026-12-21T12:00:00.000Z", name: "M11b", status: "active · 9 tasks", summary: "Plan p-0123456789ab: M11b\nStatus: é" };

test("M11b T3: a draft of text alone sends text, as before; with a pill it sends ordered parts the server takes", () => {
	assert.deepEqual(draftMessage(textDraft("hi")), { text: "hi" });
	assert.deepEqual(draftMessage([{ type: "text", text: "a" }, { type: "text", text: "b" }]), { text: "ab" });
	const draft: Draft = [{ type: "text", text: "Use " }, { type: "skill", skill }, { type: "text", text: "" }, { type: "text", text: " on " }, { type: "object", snapshot }, { type: "skill", skill }];
	const message = draftMessage(draft);
	assert.deepEqual(message, { parts: [{ type: "text", text: "Use " }, { type: "skill", id: skill.id }, { type: "text", text: " on " }, { type: "object", ...snapshot }, { type: "skill", id: skill.id }] });
	assert.ok("parts" in message && parseSend({ id: UUID, parts: message.parts }), "the server takes what the draft makes");
	assert.equal(normalDraft(draft).length, 5);
});

test("M11b T3: bytes count text and summaries; content needs non-blank text or a pill; the clipboard is plain text", () => {
	assert.equal(draftBytes([{ type: "text", text: "é" }, { type: "skill", skill }, { type: "object", snapshot }]), 2 + new TextEncoder().encode(snapshot.summary).length);
	assert.equal(draftHasContent(textDraft("  \n")), false);
	assert.equal(draftHasContent([{ type: "text", text: " " }, { type: "skill", skill }]), true);
	assert.equal(draftClipboard([{ type: "text", text: "Use " }, { type: "skill", skill }, { type: "text", text: " on " }, { type: "object", snapshot }]), "Use /review on @plan M11b");
});

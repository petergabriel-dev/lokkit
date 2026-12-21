import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseSend } from "../main/policy.ts";
import { triggerAt } from "./attach.ts";
import {
	consumeToken, deleteBackward, deleteForward, draftBytes, draftClipboard, draftHasContent, draftLength, draftMessage, EMPTY_DRAFT, EMPTY_HISTORY, hasRefs, insertText, normalDraft, pickPath, pickPill, record, redo, textDraft, triggerIn, undo,
	type Draft, type DraftPart, type EditState,
} from "./draft.ts";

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

// ── M11b T5: triggers and editing ──

const at = (text: string, caret = text.length) => triggerAt(text, caret);
const S: DraftPart = { type: "skill", skill };
const T = (text: string): DraftPart => ({ type: "text", text });
const read = (draft: Draft) => draft.map((p) => (p.type === "text" ? p.text : `[${p.type === "skill" ? p.skill.name : p.snapshot.name}]`)).join("");

test("M11b T5: / and @ open at the start or after white space, every time; never in URLs, emails, paths or across a line", () => {
	assert.deepEqual(at("/"), { trigger: "/", start: 0, query: "" });
	assert.deepEqual(at("hi /rev"), { trigger: "/", start: 3, query: "rev" });
	assert.deepEqual(at("a\n/rev"), { trigger: "/", start: 2, query: "rev" });
	assert.deepEqual(at("a\t@src"), { trigger: "@", start: 2, query: "src" });
	assert.deepEqual(at("/tmp"), { trigger: "/", start: 0, query: "tmp" }, "/tmp opens the list; Space leaves it as typed");
	assert.equal(at("/tmp "), null);
	assert.equal(at("/usr/bin"), null, "a path is never a skill");
	assert.equal(at("see https://x.dev/a"), null);
	assert.equal(at("mail a@b.co"), null);
	assert.equal(at("@a\nb"), null, "a token never spans a line");
	assert.equal(at("/rev x"), null);
	// Reopens on every eligible trigger, the earlier ones left as text.
	assert.deepEqual(at("/a /b @c /d"), { trigger: "/", start: 9, query: "d" });
	// Mid-text: the caret decides.
	assert.deepEqual(at("x /rev y", 6), { trigger: "/", start: 2, query: "rev" });
	assert.equal(at("x /rev y", 1), null);
});

test("M11b T5: exact @plan, @thread and @build narrow with a query; quoted paths stay one token until closed", () => {
	assert.deepEqual(at("@plan "), { trigger: "@", start: 0, query: "", scope: "plan" });
	assert.deepEqual(at("see @thread fix the hea"), { trigger: "@", start: 4, query: "fix the hea", scope: "thread" });
	assert.deepEqual(at("@build ship"), { trigger: "@", start: 0, query: "ship", scope: "build" });
	assert.deepEqual(at("@plan"), { trigger: "@", start: 0, query: "plan" }, "no space yet: a plain query");
	assert.equal(at("@plans x"), null);
	assert.deepEqual(at("@\"my fi"), { trigger: "@", start: 0, query: "my fi", quoted: true });
	assert.equal(at("@\"my file.ts\""), null, "closed");
	assert.equal(at("@\"my file.ts\" more"), null);
});

test("M11b T5: in the draft a pill ends a run; IME composing opens nothing; a plain token runs to its end", () => {
	const draft = [T("Use "), S, T("/re view")];
	assert.equal(draftLength(draft), 13);
	assert.deepEqual(triggerIn(draft, 8), { trigger: "/", start: 5, query: "re", end: 8 });
	assert.equal(triggerIn(draft, 8, true), null);
	assert.deepEqual(triggerIn([T("x /revi")], 5), { trigger: "/", start: 2, query: "re", end: 7 }, "the query is what is before the caret; the token past it is replaced too");
	assert.deepEqual(triggerIn([S, T("@src")], 5), { trigger: "@", start: 1, query: "src", end: 5 }, "right after a pill");
	assert.deepEqual(triggerIn([T("@plan foo")], 9), { trigger: "@", start: 0, query: "foo", scope: "plan", end: 9 });
});

test("M11b T5: a pick makes one pill and one space; repeats stay; a space there is reused; a path is quoted with white space", () => {
	let draft: Draft = [T("Use /re then")];
	let edit = pickPill(draft, triggerIn(draft, 7)!, S);
	assert.equal(read(edit.draft), "Use [review] then");
	assert.equal(edit.caret, 6, "after the pill and the reused space");
	draft = edit.draft;
	edit = insertText(draft, 6, 6, "/rev ");
	edit = pickPill(edit.draft, triggerIn(edit.draft, edit.caret - 1)!, S);
	assert.equal(read(edit.draft), "Use [review] [review] then");
	assert.equal(edit.draft.filter((p) => p.type === "skill").length, 2);
	const file = [T("open @sr")];
	assert.deepEqual(pickPath(file, triggerIn(file, 8)!, "src/my file.ts"), { draft: [T("open @\"src/my file.ts\" ")], caret: 23 });
	const action = [T("keep /att this")];
	assert.deepEqual(consumeToken(action, triggerIn(action, 9)!), { draft: [T("keep  this")], caret: 5 });
});

test("M11b T5: Backspace and Delete take a whole pill or a whole emoji; ranges across pills keep the order", () => {
	const draft = [T("a"), S, T("👍🏽b👨‍👩‍👧")];
	assert.deepEqual(deleteBackward(draft, 2, 2), { draft: [T("a👍🏽b👨‍👩‍👧")], caret: 1 }, "the pill, whole");
	const end = draftLength(draft);
	assert.equal(read(deleteBackward(draft, end, end).draft), "a[review]👍🏽b", "the family emoji, whole");
	assert.equal(read(deleteBackward(draft, 6, 6).draft), "a[review]b👨‍👩‍👧", "the toned thumb, whole");
	assert.deepEqual(deleteForward(draft, 1, 1), { draft: [T("a👍🏽b👨‍👩‍👧")], caret: 1 });
	assert.equal(read(deleteForward(draft, 2, 2).draft), "a[review]b👨‍👩‍👧");
	assert.deepEqual(deleteBackward(draft, 0, 0).caret, 0);
	// A range across a pill, replaced with typed text; a pasted "/review" stays text.
	const replaced = insertText(draft, 0, 2, "/review ");
	assert.deepEqual(replaced.draft, [T("/review 👍🏽b👨‍👩‍👧")]);
	assert.equal(replaced.caret, 8);
	assert.equal(hasRefs(replaced.draft), false, "plain text never becomes a pill");
	// Newlines and tabs are text.
	assert.deepEqual(insertText([T("a")], 1, 1, "\n\tb").draft, [T("a\n\tb")]);
});

test("M11b T5: undo and redo restore the draft and the caret; one run of typing undoes at once; a pick is its own step", () => {
	let state: EditState = { draft: EMPTY_DRAFT, caret: 0 };
	let history = EMPTY_HISTORY;
	const type = (text: string) => {
		const edit = insertText(state.draft, state.caret, state.caret, text);
		history = record(history, state, "type", edit.caret);
		state = edit;
	};
	type("U");
	type("se ");
	type("/r");
	const trigger = triggerIn(state.draft, state.caret)!;
	const picked = pickPill(state.draft, trigger, S);
	history = record(history, state, "other", picked.caret);
	state = picked;
	assert.equal(read(state.draft), "Use [review] ");
	const back = undo(history, state)!;
	assert.equal(read(back.state.draft), "Use /r");
	assert.equal(back.state.caret, 6);
	const first = undo(back.history, back.state)!;
	assert.deepEqual(first.state, { draft: EMPTY_DRAFT, caret: 0 }, "the typing run, at once");
	assert.equal(undo(first.history, first.state), null);
	const again = redo(first.history, first.state)!;
	assert.equal(read(again.state.draft), "Use /r");
	assert.equal(read(redo(again.history, again.state)!.state.draft), "Use [review] ");
	// A new edit clears redo.
	assert.deepEqual(record(again.history, again.state, "type", 7).future, []);
});

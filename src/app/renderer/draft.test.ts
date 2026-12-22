import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseSend } from "../main/policy.ts";
import { atGroups, slashGroups, triggerAt } from "./attach.ts";
import {
	consumeToken, deleteBack, deleteBackward, deleteForward, deleteLineForward, deleteWordForward, draftBytes, draftClipboard, draftHasContent, draftLength, draftMessage, EMPTY_DRAFT, EMPTY_HISTORY, hasRefs,
	insertText, normalDraft, offsetOf, pickPath, pickPill, pickText, positionAt, record, redo, sliceDraft, textDraft, triggerIn, undo, withoutSent,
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
	assert.equal(draftClipboard([{ type: "object", snapshot: { ...snapshot, kind: "thread", name: "Fix it" } }, { type: "object", snapshot: { ...snapshot, kind: "build", name: "B" } }]), "@conversation Fix it@build B", "L14");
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
	assert.deepEqual(at("see @conversation fix the hea"), { trigger: "@", start: 4, query: "fix the hea", scope: "thread" }, "L14: the word the list uses");
	assert.equal(at("@conversations x"), null);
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

// ── M11b T6: what Send clears, word and line deletes, the clipboard slice, and the field's DOM positions ──

test("M11b T6: only the content the server took is cleared; anything typed meanwhile stays, and a changed draft stays whole", () => {
	const sent: Draft = [T("Use "), S, T(" now")];
	assert.deepEqual(withoutSent(sent, sent), []);
	assert.deepEqual(withoutSent([T("Use "), S, T(" now and more")], sent), [T(" and more")], "typed after Send");
	assert.deepEqual(withoutSent([T("Use "), S, T(" now"), S], sent), [S], "a pill picked after Send");
	assert.deepEqual(withoutSent([T("Use "), S, T(" no")], sent), [T("Use "), S, T(" no")], "the sent part changed: nothing is guessed");
	assert.deepEqual(withoutSent([T("Use ")], sent), [T("Use ")]);
	const other = { ...skill, id: `sk-${"b".repeat(24)}` };
	assert.deepEqual(withoutSent([T("Use "), { type: "skill", skill: other }, T(" now")], sent).length, 3, "another skill isn't the one sent");
	const fresh = { type: "object" as const, snapshot: { ...snapshot, at: "2026-12-21T13:00:00.000Z" } };
	assert.deepEqual(withoutSent([fresh], [{ type: "object", snapshot }]), [fresh], "a re-picked object is a new snapshot");
});

test("M11b T6: ⌥⌫, ⌘⌫, ⌥⌦ and ⌃K stay in their run; at a pill's edge they take the pill", () => {
	const draft: Draft = [T("one two  "), S, T("three\nfour five")];
	assert.equal(read(deleteBack(draft, 9, 9, "word").draft), "one [review]three\nfour five");
	assert.equal(read(deleteBack(draft, 10, 10, "word").draft), "one two  three\nfour five", "the pill before the caret");
	assert.equal(read(deleteBack(draft, draftLength(draft), draftLength(draft), "line").draft), "one two  [review]three\n");
	assert.equal(read(deleteBack(draft, 16, 16, "line").draft), "one two  [review]threefour five", "at a line's start, the break");
	assert.equal(read(deleteWordForward(draft, 10, 10).draft), "one two  [review]\nfour five");
	assert.equal(read(deleteWordForward(draft, 9, 9).draft), "one two  three\nfour five");
	assert.equal(read(deleteLineForward(draft, 10, 10).draft), "one two  [review]\nfour five");
	assert.equal(read(deleteLineForward(draft, 15, 15).draft), "one two  [review]threefour five");
	assert.equal(deleteLineForward(draft, 10, 10).caret, 10);
	assert.deepEqual(sliceDraft(draft, 4, 12), [T("two  "), S, T("th")]);
	assert.equal(draftClipboard(sliceDraft(draft, 4, 12)), "two  /reviewth", "the clipboard gets plain text");
});

test("M11b T6: the field's DOM positions: text by its offset, a pill as one, the tail as none", () => {
	const units = [{ kind: "text" as const, length: 4 }, { kind: "pill" as const }, { kind: "text" as const, length: 3 }, { kind: "tail" as const }];
	assert.equal(offsetOf(units, 0, 2), 2);
	assert.equal(offsetOf(units, 1, "before"), 4);
	assert.equal(offsetOf(units, 1, "after"), 5);
	assert.equal(offsetOf(units, 2, 3), 8);
	assert.equal(offsetOf(units, 3, "before"), 8);
	assert.equal(offsetOf(units, 4, "before"), 8, "past the last child: the end");
	assert.deepEqual(positionAt(units, 3), { child: 0, local: 3 });
	assert.deepEqual(positionAt(units, 4), { child: 0, local: 4 });
	assert.deepEqual(positionAt(units, 5), { child: 2, local: 0 });
	assert.deepEqual(positionAt(units, 8), { child: 2, local: 3 });
	assert.deepEqual(positionAt([{ kind: "pill" }, { kind: "tail" }], 0), { between: 0 });
	assert.deepEqual(positionAt([{ kind: "pill" }, { kind: "tail" }], 1), { between: 1 }, "after a last pill, before the tail");
	assert.deepEqual(positionAt([{ kind: "tail" }], 0), { between: 0 });
});

// ── M11b T8: Section 1's timing: warm local filtering p95 ≤ 100 ms over 50 edits, 1,000 objects and 200 skills ──

test("M11b T8: 50 edits over 1,000 objects and 200 skills: each edit's draft change, trigger and filtered lists stay under 100 ms at p95", (t) => {
	const kinds = ["plan", "thread", "build"] as const;
	const objects = Array.from({ length: 1000 }, (_, i) => ({ kind: kinds[i % 3]!, id: `o-${i}`, name: `Item ${i} ${i % 7 === 0 ? "ship" : "fix"} the composer`, status: "active" }));
	const skills = Array.from({ length: 200 }, (_, i) => ({ id: `sk-${i.toString(16).padStart(24, "0")}`, name: `skill-${i}`, description: "", source: (["lokkit", "personal", "project"] as const)[i % 3]!, location: `.claude/skills/skill-${i}` }));
	const found = { ok: true as const, hits: Array.from({ length: 100 }, (_, i) => ({ path: `src/file-${i}.ts`, kind: "file" as const })), more: true };
	const actions = [{ id: "attach" as const, run() {} }, { id: "defaults" as const, run() {} }];
	// A long draft with pills in it, so each edit walks real parts.
	let draft: Draft = Array.from({ length: 40 }, (_, i): DraftPart[] => [T(`line ${i} with some words `), S]).flat();
	let caret = draftLength(draft);
	const typed = "see @ship the composer then /skill-1 ".split("");
	const lists = { at: 0, slash: 0 };
	const step = (ch: string) => {
		const edit = insertText(draft, caret, caret, ch);
		draft = edit.draft;
		caret = edit.caret;
		const trigger = triggerIn(draft, caret);
		if (trigger?.trigger === "@") lists.at += atGroups(trigger.query, trigger.scope, found, objects).groups.length > 0 ? 1 : 0;
		if (trigger?.trigger === "/") lists.slash += slashGroups(trigger.query, skills, actions).groups.length > 0 ? 1 : 0;
		draftBytes(draft);
		draftMessage(draft);
	};
	for (const ch of typed.slice(0, 10)) step(ch); // warm
	draft = normalDraft(draft.slice(0, -1));
	caret = draftLength(draft);
	const times: number[] = [];
	for (let i = 0; i < 50; i++) {
		const start = performance.now();
		step(typed[i % typed.length]!);
		times.push(performance.now() - start);
	}
	times.sort((a, b) => a - b);
	const p95 = times[Math.ceil(times.length * 0.95) - 1]!;
	t.diagnostic(`p95 ${p95.toFixed(2)} ms, max ${times.at(-1)!.toFixed(2)} ms over 50 edits`);
	assert.ok(p95 <= 100, `p95 ${p95} ms`);
	assert.ok(lists.at >= 5 && lists.slash >= 5, `both lists filtered: ${JSON.stringify(lists)}`);
});

test("M11c T6: a snippet replaces only its token, as plain text, in one edit one undo reverses; pills and the rest stay", () => {
	const draft: Draft = [{ type: "text", text: "Hi " }, { type: "skill", skill: skill }, { type: "text", text: " then /stand please" }];
	const caret = draftLength(draft) - " please".length;
	const at = triggerIn(draft, caret)!;
	assert.equal(at.trigger, "/");
	const edit = pickText(draft, at, "Yesterday: /review @plan x\nToday:");
	assert.deepEqual(edit.draft, [{ type: "text", text: "Hi " }, { type: "skill", skill: skill }, { type: "text", text: " then Yesterday: /review @plan x\nToday: please" }]);
	assert.equal(edit.caret, at.start + "Yesterday: /review @plan x\nToday:".length, "the caret after the inserted text");
	assert.equal(edit.draft.filter((p) => p.type !== "text").length, 1, "no pill from a snippet's / or @");
	const history = record(EMPTY_HISTORY, { draft, caret: at.end }, "other", edit.caret);
	const undone = undo(history, { draft: edit.draft, caret: edit.caret })!;
	assert.deepEqual(undone.state, { draft, caret: at.end });
	const redone = redo(undone.history, undone.state)!;
	assert.deepEqual(redone.state.draft, edit.draft);
});

test("M11c review: / takes any letter or number a snippet's name can have; a path or a space still ends it", () => {
	for (const query of ["bug_report", "résumé", "日報", "Ärger-2", "plugin:skill"]) assert.deepEqual(at(`/${query}`), { trigger: "/", start: 0, query });
	for (const text of ["/usr/bin", "/résumé x", "/a,b", "/a(b"]) assert.equal(at(text), null, text);
});

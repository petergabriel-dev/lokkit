import { strict as assert } from "node:assert";
import { test } from "node:test";
import { render } from "./render.ts";
import type { ChatEvent } from "../main/policy.ts";
import { answerQuestion, applyChatEvent, chatFrom, EMPTY_CHAT, MAX_ROWS } from "./chat.ts";

const { AgentText, Composer, composerKey, composerState, MAX_MESSAGE_BYTES, Transcript } = await import("./Chat.tsx");
const noop = () => {};

test("the reducer appends deltas to their agent row, replaces it with the whole text, and updates tools by id", () => {
	const events: ChatEvent[] = [
		{ type: "status", status: "working" },
		{ type: "user", id: "u1", text: "Hi" },
		{ type: "delta", id: "m1", text: "Hel" },
		{ type: "tool", id: "t1", name: "Bash", summary: "ls", state: "running" },
		{ type: "delta", id: "m1", text: "lo" },
		{ type: "tool", id: "t1", name: "Bash", summary: "ls", state: "ok", detail: "a" },
		{ type: "conversation", id: "123e4567-e89b-42d3-a456-426614174000" },
		{ type: "notice", id: "n1", level: "error", text: "Boom" },
	];
	const chat = chatFrom(events);
	assert.deepEqual(chat, { hidden: 0, rows: [
		{ kind: "user", id: "u1", text: "Hi" },
		{ kind: "agent", id: "m1", text: "Hello" },
		{ kind: "tool", id: "t1", name: "Bash", summary: "ls", state: "ok", detail: "a" },
		{ kind: "notice", id: "n1", level: "error", text: "Boom" },
	] });
	assert.deepEqual(applyChatEvent(chat, { type: "text", id: "m1", text: "Hello." }).rows[1], { kind: "agent", id: "m1", text: "Hello." });
	assert.equal(applyChatEvent(chat, { type: "status", status: "idle" }), chat, "status makes no row");
	assert.deepEqual(chat.rows, chatFrom(events).rows, "the state isn't mutated");
});

test("the reducer keeps at most 2,000 rows and counts the hidden ones", () => {
	let chat = EMPTY_CHAT;
	for (let i = 0; i < MAX_ROWS + 5; i++) chat = applyChatEvent(chat, { type: "user", id: `u${i}`, text: String(i) });
	assert.equal(chat.rows.length, MAX_ROWS);
	assert.equal(chat.hidden, 5);
	assert.equal(chat.rows[0]!.id, "u5");
});

test("a question row is updated by id and marked answered", () => {
	const questions = [{ question: "Which?", header: "", multiSelect: false, options: [{ label: "A", description: "" }] }];
	const chat = chatFrom([{ type: "question", id: "q1", questions }]);
	const answered = answerQuestion(chat, "q1", { "Which?": "A" });
	assert.deepEqual(answered.rows, [{ kind: "question", id: "q1", questions, answers: { "Which?": "A" } }]);
	assert.equal(answerQuestion(chat, "q9", {}), chat);
});

test("invariant 10: HTML, links and images in agent text come out as text, with no a, img or script element", () => {
	const html = render(AgentText, { text: [
		"<script>alert(1)</script>",
		'<a href="https://example.com/x">click</a> <img src="x" onerror="alert(1)">',
		"[a link](https://example.com/y) and ![an image](https://example.com/i.png) and www.example.com",
		"<iframe src=\"https://example.com\"></iframe>",
	].join("\n\n") });
	assert.doesNotMatch(html, /<(a|img|script|iframe)\b/i, html);
	// As attributes; the escaped HTML above may show them as text.
	assert.doesNotMatch(html, /\s(href|src|onerror)="/, html);
	assert.doesNotMatch(html, /https:\/\/example\.com\/(y|i\.png)/, "a Markdown link or image keeps only its text");
	assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
	assert.match(html, /a link/);
	assert.match(html, /an image/);
	// The rest of Markdown still renders.
	assert.match(render(AgentText, { text: "**bold** and `code`\n\n```\nfn()\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |" }), /<strong>bold<\/strong>.*<code>code<\/code>.*<pre><code>fn\(\)\n<\/code><\/pre>.*<table>/s);
});

test("the Transcript's states: empty, starting, working, hidden rows, tool rows, notices and the user's plain text", () => {
	const base = { rows: [], mode: "discuss" as const, status: "idle" as const, onAnswer: noop };
	const empty = render(Transcript, base);
	assert.match(empty, /class="chat-transcript chat-mode-discuss"[^>]*tabindex="0"[^>]*aria-label="Conversation"/);
	assert.match(empty, /Send a message to start\./);
	assert.match(empty, /role="status"/);
	assert.match(render(Transcript, { ...base, status: "starting" }), /starting…/);
	assert.doesNotMatch(render(Transcript, { ...base, status: "starting" }), /Send a message/);
	const rows = chatFrom([
		{ type: "user", id: "u1", text: "**not bold** <b>x</b>\nline two" },
		{ type: "tool", id: "t1", name: "Bash", summary: "ls -la", state: "failed" },
		{ type: "notice", id: "n1", level: "error", text: "It broke." },
		{ type: "notice", id: "n2", level: "info", text: "Stopped." },
	]).rows;
	const html = render(Transcript, { ...base, rows, hidden: 3, mode: "build", status: "working" });
	assert.match(html, /chat-mode-build/);
	assert.match(html, /Earlier rows hidden/);
	assert.match(html, /<div class="chat-row chat-user">\*\*not bold\*\* &lt;b&gt;x&lt;\/b&gt;\nline two<\/div>/);
	assert.match(html, /<button type="button" class="chat-tool-line chat-tool-failed" aria-expanded="false"><span class="chat-tool-name">Bash<\/span><span class="chat-tool-summary">ls -la<\/span><span class="chat-tool-state">failed<\/span><\/button>/);
	assert.match(html, /<p class="chat-row chat-notice error" role="alert">It broke\.<\/p>/);
	assert.match(html, /<p class="chat-row chat-notice chat-muted">Stopped\.<\/p>/);
	assert.match(html, /working…<\/p><\/div>/, "working… is the last line");
	assert.doesNotMatch(html, /Send a message/);
});

test("the Composer's keys: Enter sends, Shift+Enter adds a line, Escape stops a turn, nothing during IME composition", () => {
	const key = (k: string, extra: Partial<{ shiftKey: boolean; isComposing: boolean; keyCode: number }> = {}) => ({ key: k, shiftKey: false, isComposing: false, ...extra });
	assert.equal(composerKey(key("Enter"), false), "send");
	assert.equal(composerKey(key("Enter"), true), "send", "a message sent mid-turn waits in the driver");
	assert.equal(composerKey(key("Enter", { shiftKey: true }), false), null);
	assert.equal(composerKey(key("Enter", { isComposing: true }), false), null);
	assert.equal(composerKey(key("Enter", { keyCode: 229 }), false), null);
	assert.equal(composerKey(key("Escape"), true), "stop");
	assert.equal(composerKey(key("Escape"), false), null);
	assert.equal(composerKey(key("Escape", { isComposing: true }), true), null);
	assert.equal(composerKey(key("a"), false), null);
});

test("the Composer's rules: blank and over 64 KiB can't be sent; starting, ended and error close it", () => {
	assert.deepEqual(composerState("idle", "hi"), { closed: false, working: false, canSend: true });
	assert.equal(composerState("idle", "  \n ").canSend, false);
	assert.deepEqual(composerState("idle", "é".repeat(MAX_MESSAGE_BYTES / 2 + 1)), { closed: false, working: false, canSend: false, problem: "This message is too long." });
	assert.equal(composerState("idle", "x".repeat(MAX_MESSAGE_BYTES)).canSend, true);
	assert.deepEqual(composerState("working", "more"), { closed: false, working: true, canSend: true });
	assert.equal(composerState("waiting", "").working, true);
	for (const status of ["starting", "ended", "error"] as const) assert.deepEqual(composerState(status, "hi"), { closed: true, working: false, canSend: false });
	assert.equal(composerState("idle", "", "Lokkit couldn't send it.").problem, "Lokkit couldn't send it.");
});

test("the Composer's states render: default, working with Stop, closed, ended and error", () => {
	const base = { agent: "Claude Code", status: "idle" as const, onSend: noop, onStop: noop };
	const idle = render(Composer, base);
	assert.match(idle, /<textarea class="chat-composer-input" aria-label="Message to Claude Code" placeholder="Message Claude Code…" rows="1"><\/textarea>/);
	assert.match(idle, /<button type="button" class="button button-small" disabled="">Send<\/button>/, "Send is disabled while blank");
	assert.doesNotMatch(idle, />Stop</);
	assert.doesNotMatch(idle, /role="alert"/);
	const working = render(Composer, { ...base, status: "working" });
	assert.match(working, />Stop<\/button><button[^>]*>Send</, "Stop, then Send");
	assert.doesNotMatch(working, /<textarea[^>]*disabled/, "the field stays usable while the agent works");
	for (const status of ["starting", "ended", "error"] as const) assert.match(render(Composer, { ...base, status }), /<textarea[^>]*disabled=""/, status);
	assert.match(render(Composer, { ...base, status: "ended" }), /This thread has ended\. Resume it to continue\./);
	assert.doesNotMatch(render(Composer, { ...base, status: "error" }), /This thread has ended/);
	const failed = render(Composer, { ...base, error: "Lokkit couldn't send it." });
	assert.match(failed, /<p id="([^"]+)" class="chat-composer-line error" role="alert">Lokkit couldn&#x27;t send it\.<\/p>/);
	const id = /<p id="([^"]+)"/.exec(failed)![1];
	assert.match(failed, new RegExp(`aria-invalid="true" aria-describedby="${id}"`));
});

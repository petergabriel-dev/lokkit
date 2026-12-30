import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { iconWords, render as draw } from "./render.ts";
import { workNotice } from "../main/orders.ts";
import { CONNECTIONS_STALE, type ChatEvent, type ChatRow } from "../main/policy.ts";
import type { SkillHit } from "../main/skills.ts";
import type { GitView } from "./SessionPanel.tsx";
import { textDraft } from "./draft.ts";
import { atGroups, slashGroups, type ComposerAction } from "./attach.ts";
import { answerQuestion, applyChatEvent, chatFrom, EMPTY_CHAT, endsStopped, isWaitingCard, MAX_ROWS, savedChat, settleProposals, STOPPED_NOTICE, withHistory } from "./chat.ts";

/** Drawn with each icon as its name in brackets. */
const render: typeof draw = (component, props) => iconWords(draw(component, props));

const { AgentText, AttachmentPills, Composer, MentionList, SentMessage, composerKey, composerState, MAX_MESSAGE_BYTES, QuestionCard, answeredPick, questionAnswers, toolIcon, Transcript } = await import("./Chat.tsx");
const { EmailCard, emailTitle, RefusedLine } = await import("./ApprovalCards.tsx");
const { isSuggestion, planAlone, StartConversation, SUGGESTIONS } = await import("./SessionPanel.tsx");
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

test("a resumed thread's history goes above its live rows, each row once, within the row limit", () => {
	const past = chatFrom([
		{ type: "user", id: "h1", text: "Earlier question" },
		{ type: "text", id: "a1", text: "Earlier answer" },
		{ type: "user", id: "L0-user-1", text: "Continue the Build. Call Lokkit's get_build tool first." },
		{ type: "user", id: "L1-user-1", text: "Continue the Build. Call Lokkit's get_build tool first." },
	]);
	// The log holds the rows that also arrived live, under the same ids. The same text under two ids
	// is two messages (M8b: rows aren't matched by text), so both earlier messages stay.
	const now = chatFrom([
		{ type: "user", id: "L1-user-1", text: "Continue the Build. Call Lokkit's get_build tool first." },
		{ type: "text", id: "a1", text: "Earlier answer" },
	]);
	const merged = withHistory(past, now);
	assert.deepEqual(merged.rows.map((r) => `${r.kind}:${r.id}`), ["user:h1", "user:L0-user-1", "user:L1-user-1", "agent:a1"]);
	assert.equal(merged.hidden, 0);
	const many = chatFrom(Array.from({ length: MAX_ROWS }, (_, i): ChatEvent => ({ type: "notice", id: `n${i}`, level: "info", text: String(i) })));
	const capped = withHistory(many, now);
	assert.deepEqual([capped.rows.length, capped.hidden, capped.rows.at(-1)!.id], [MAX_ROWS, 2, "a1"]);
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
	// A code block is a closed preview row with the code icon and its D3 line, as plain text (chat previews).
	const md = render(AgentText, { text: "**bold** and `code`\n\n```sh\n#!/bin/sh\n<b>fn()</b>\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |" });
	assert.match(md, /<strong>bold<\/strong>.*<code>code<\/code>.*<button type="button" class="preview-line" aria-expanded="false">\[code\]<span class="visually-hidden">Code<\/span><span class="preview-text">&lt;b&gt;fn\(\)&lt;\/b&gt;<\/span><span class="preview-meta"><span>2 lines<\/span>.*\[copy\] Copy code<\/button>.*<table>/s);
	assert.doesNotMatch(md, /<pre|<b>/);
});

test("chat previews: code in a reply is closed with N lines; one line is whole with no toggle (D2); over 16 lines shows 14 (D4); a plan's code starts open (D14)", async () => {
	const { CodePreview } = await import("./Preview.tsx");
	const one = render(AgentText, { text: "```\nnpm test\n```" });
	assert.match(one, /<div class="preview-line">\[code\]<span class="visually-hidden">Code<\/span><span class="preview-text preview-text-whole">npm test<\/span><\/div><button type="button" class="button button-quiet button-icon">\[copy\] Copy code<\/button>/);
	assert.doesNotMatch(one, /aria-expanded/, "one line has no toggle");
	const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");
	const long = render(CodePreview, { code: lines(17), open: true });
	assert.equal(long.match(/class="preview-l"/g)?.length, 14);
	assert.match(long, /<button type="button" class="preview-more">Show all 17 lines<\/button>/);
	assert.equal(render(CodePreview, { code: lines(16), open: true }).match(/class="preview-l"/g)?.length, 16);
	const plan = render(AgentText, { text: `\`\`\`\n${lines(3)}\n\`\`\``, codeOpen: true });
	assert.match(plan, /aria-expanded="true"/);
	assert.match(plan, /<code data-in="0">line 3<\/code>/);
	assert.match(render(AgentText, { text: `\`\`\`\n${lines(3)}\n\`\`\`` }), /aria-expanded="false"/);
	assert.doesNotMatch(render(CodePreview, { code: "" }), /Copy code/, "empty code has no Copy");
	// R4: the pre component keys nothing by its text, so a block that streams in keeps its open state.
	const source = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
	for (const line of source.split("\n").filter((l) => /\bpre: /.test(l))) assert.doesNotMatch(line, /key=/, line);
	assert.match(readFileSync(new URL("./PlanCard.tsx", import.meta.url), "utf8"), /<PlanText text=\{body\.text\} codeOpen \/>/);
});

test("a saved plan's notice keeps the plan's id, live and from a log", () => {
	const event: ChatEvent = { type: "notice", id: "plan-1", level: "info", text: "Plan saved: T (p-0123456789ab)", plan: "p-0123456789ab" };
	assert.deepEqual(chatFrom([event]).rows, [{ kind: "notice", id: "plan-1", level: "info", text: event.text, plan: event.plan }]);
});

test("the Transcript's states: empty, starting, working, hidden rows, tool rows, notices and the user's plain text", () => {
	const base = { rows: [], mode: "home" as const, status: "idle" as const, onAnswer: noop };
	const empty = render(Transcript, base);
	assert.match(empty, /class="chat-transcript chat-mode-home"[^>]*tabindex="0"[^>]*aria-label="Conversation"/);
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
	assert.match(html, /<button type="button" class="preview-line" aria-expanded="false">\[square-terminal\]<span class="visually-hidden">Bash<\/span><span class="preview-text">ls -la<\/span><span class="preview-meta"><span class="preview-failed">failed<\/span><span class="preview-chevron">\[chevron-down\]<\/span><\/span><\/button><button type="button" class="button button-quiet button-icon">\[copy\] Copy command<\/button>/);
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

test("tool lines: an icon stands for a tool Lokkit knows, a wrench stands beside any other name; only ok becomes a check", () => {
	assert.deepEqual(["Read", "Edit", "Write", "NotebookEdit", "Bash", "Shell", "WebFetch", "read", "constructor", ""].map(toolIcon), ["file", "pencil", "pencil", "pencil", "square-terminal", "square-terminal", "wrench", "wrench", "wrench", "wrench"]);
	const line = (name: string, state: "ok" | "running" | "failed") => render(Transcript, { rows: [{ kind: "tool", id: "t", name, summary: "src/a.ts", state }], hidden: 0, mode: "home", status: "idle", onAnswer: noop } as never).match(/<button[^>]*class="preview-line.*?<\/button>/)![0].replace(/^<button[^>]*>|<\/button>$/g, "");
	const chevron = '<span class="preview-chevron">[chevron-down]</span>';
	assert.equal(line("Edit", "ok"), `[pencil]<span class="visually-hidden">Edit</span><span class="preview-text">src/a.ts</span><span class="preview-meta">[check]<span class="visually-hidden">ok</span>${chevron}</span>`);
	assert.equal(line("Read", "running"), `[file]<span class="visually-hidden">Read</span><span class="preview-text">src/a.ts</span><span class="preview-meta"><span>running</span>${chevron}</span>`);
	// A tool's name comes from the agent: plain text (invariant 10).
	assert.equal(line('<img src=x onerror="boom()">', "failed"), `[wrench]<span class="preview-name">&lt;img src=x onerror=&quot;boom()&quot;&gt;</span><span class="preview-text">src/a.ts</span><span class="preview-meta"><span class="preview-failed">failed</span>${chevron}</span>`);
});

test("a test command that failed before an ordered merge: a command row with \"failed\", its line the command and its block the output's end, as plain text", async () => {
	const { ToolPreview } = await import("./Preview.tsx");
	const { previewOf } = await import("./previewText.ts");
	// What Sessions.postFailedTests sends.
	const row = { kind: "tool", id: "order-tests-1", name: "Shell", summary: "npm test", state: "failed", detail: "1 failing\n<b>boom</b>" } as const;
	const html = iconWords(render(ToolPreview, { row }));
	assert.match(html, /\[square-terminal\]<span class="visually-hidden">Shell<\/span><span class="preview-text">npm test<\/span><span class="preview-meta"><span class="preview-failed">failed<\/span>/);
	assert.deepEqual(previewOf(row, "square-terminal").blocks.map((b) => [b.label, "lines" in b && b.lines]), [["Output", ["1 failing", "<b>boom</b>"]]]);
});

test("chat previews: every tool row starts closed, a failed one too, with Copy named per the Copy table, and none when cut (D1, D9, D12)", () => {
	const rows: Extract<ChatRow, { kind: "tool" }>[] = [
		{ kind: "tool", id: "c", name: "Bash", summary: "npm test", state: "failed", command: "cd x &&\nnpm test", detail: "boom" },
		{ kind: "tool", id: "e", name: "Edit", summary: "src/a.ts", state: "ok", diff: "--- src/a.ts\n@@ -1,1 +1,1 @@\n-x\n+y" },
		{ kind: "tool", id: "r", name: "Read", summary: "a.md", state: "ok", detail: "text" },
		{ kind: "tool", id: "g", name: "Grep", summary: "x", state: "running", detail: "hits" },
		{ kind: "tool", id: "k", name: "Shell", summary: "a", state: "ok", command: "a\n… truncated" },
		{ kind: "tool", id: "s", name: "Bash", summary: `${"x".repeat(199)}…`, state: "ok" },
	];
	const html = render(Transcript, { rows, hidden: 0, mode: "home", status: "idle", onAnswer: noop });
	assert.equal(html.match(/class="preview-line" aria-expanded="false"/g)?.length, 6, "all closed");
	assert.doesNotMatch(html, /aria-expanded="true"|preview-block/, "a closed row draws no body");
	assert.deepEqual([...html.matchAll(/\[(?:copy|check)\] (Copy [a-z ]+)</g)].map((m) => m[1]), ["Copy command", "Copy new code", "Copy text", "Copy output"], "none for a cut command or a saved row cut to its summary");
	assert.match(html, /<span class="preview-plus">\+1<\/span><span class="preview-minus">−1<\/span>/);
	assert.equal(html.match(/role="status"/g)?.length, rows.length + 2, "one status region per row");
});

test("chat previews: invariant 10: HTML in a command, a path, a diff and output stays text; lines carry data-in and nothing sets style", async () => {
	const { Block } = await import("./Preview.tsx");
	const { DiffView } = await import("./DiffView.tsx");
	const { readDiff } = await import("./previewText.ts");
	const bad = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
	const html = [
		render(Block, { label: "Command", lines: [bad, "\t\tindented"] }),
		render(Block, { label: "Output", lines: [bad], copy: { name: "Copy output", text: bad } }),
		render(DiffView, { lines: readDiff(`--- ${bad}\n@@ -1,1 +1,1 @@\n-  ${bad}\n+  ${bad}!`).files[0]!.lines }),
		render(Transcript, { rows: [{ kind: "tool", id: "t", name: "Read", summary: bad, state: "ok", detail: bad }], hidden: 0, mode: "home", status: "idle", onAnswer: noop }),
	].join("\n");
	assert.doesNotMatch(html, /<(img|script)\b/i);
	assert.doesNotMatch(html, /\s(src|onerror)="/);
	assert.doesNotMatch(html, /style=/, "no style attribute: the indent comes from data-in");
	assert.match(html, /<code data-in="4">\t\tindented<\/code>/);
	assert.match(html, /<div class="diff-l" data-m="del"><span class="diff-n">1<\/span><span class="diff-s">−<\/span><code data-in="2">/);
	assert.match(html, /<mark>!<\/mark>|<mark>/, "changed words are marked as elements around text");
});

test("chat previews, D16: a preview tells the Transcript when it opens or shows all; that stops the following only when the end left the view, never through onSized", () => {
	const chat = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
	const preview = readFileSync(new URL("./Preview.tsx", import.meta.url), "utf8");
	const transcript = chat.slice(chat.indexOf("export function Transcript("), chat.indexOf("function Row("));
	assert.ok(transcript.includes("<Following.Provider value={rowsFollowing}>"), "the Transcript provides the callback");
	assert.ok(transcript.includes("if (!el || !following.current || el.scrollHeight - el.scrollTop - el.clientHeight < 8) return;\n\t\t\tsetFollowing(el, false);\n\t\t\ttop.current = el.scrollTop;\n\t\t\theight.current = el.scrollHeight;"));
	assert.doesNotMatch(transcript.slice(transcript.indexOf("opened() {"), transcript.indexOf("}));")), /pin\(|scrollTop =|follow\(/, "one measurement, no scroll");
	assert.ok(preview.includes("export const Following = createContext<{ opened(): void }>({ opened: () => {} });"), "outside a Transcript it does nothing");
	assert.ok(preview.includes("if (mounted.current && open) opened();"), "never on mount: a plan's open code doesn't stop the following");
	for (const user of ["useOpened(open);\n", "useOpened(all);\n"]) assert.ok(preview.includes(user), user);
	assert.doesNotMatch(preview, /onSized|\bpin\b/);
	assert.ok(chat.includes("const [open, setOpen] = useState(false);\n\tuseOpened(open);\n\tconst hint = useId();"), "a command row too");
});

test("chat previews: copying goes only through copyText's execCommand, never navigator.clipboard", () => {
	const files = (dir: string): string[] => readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })
		.flatMap((e) => e.isDirectory() ? files(`${dir}${e.name}/`) : /\.tsx?$/.test(e.name) && !e.name.endsWith(".test.ts") ? [`${dir}${e.name}`] : []);
	const sources = files("../").map((f) => readFileSync(new URL(f, import.meta.url), "utf8"));
	assert.equal(sources.join("\n").split('execCommand("copy")').length - 1, 1);
	assert.ok(sources.every((s) => !s.includes("navigator.clipboard")));
	assert.ok(readFileSync(new URL("./Preview.tsx", import.meta.url), "utf8").includes('document.execCommand("copy")'));
});

test("the Composer's states render: default, working with Stop, closed, ended and error", () => {
	const base = { agent: "Claude Code", status: "idle" as const, onSend: noop, onStop: noop };
	const idle = render(Composer, base);
	assert.ok(idle.includes('<div class="chat-composer-input" role="textbox" aria-multiline="true" aria-label="Message to Claude Code" aria-placeholder="Message Claude Code…" contentEditable="true" data-empty=""><br data-tail=""/></div>'));
	assert.match(idle, /<button type="button" disabled="" class="button button-primary button-icon button-round">\[arrow-up\] Send<\/button>/, "Send is disabled while blank");
	assert.doesNotMatch(idle, /\[square\] Stop</);
	assert.doesNotMatch(idle, /role="alert"/);
	const working = render(Composer, { ...base, status: "working" });
	assert.match(working, /\[square\] Stop<\/button><button[^>]*>\[arrow-up\] Send</, "Stop, then Send");
	assert.match(working, /role="textbox"[^>]*contentEditable="true"/, "the field stays usable while the agent works");
	for (const status of ["starting", "error"] as const) assert.match(render(Composer, { ...base, status }), /role="textbox"[^>]*contentEditable="false" aria-disabled="true"/, status);
	// L46: ended, it is read-only and can hold the focus; otherwise it is no extra Tab stop.
	assert.match(render(Composer, { ...base, status: "ended" }), /role="textbox"[^>]*contentEditable="false" tabindex="0" aria-readonly="true"/i);
	for (const status of ["starting", "idle", "error"] as const) assert.doesNotMatch(render(Composer, { ...base, status }), /role="textbox"[^>]*(tabindex|aria-readonly)/i, status);
	assert.match(render(Composer, { ...base, status: "ended" }), /<p class="chat-muted">This conversation has ended\.<\/p><\/div>/);
	assert.doesNotMatch(render(Composer, { ...base, status: "error" }), /has ended/);
	const failed = render(Composer, { ...base, error: "Lokkit couldn't send it." });
	assert.match(failed, /<p id="([^"]+)" class="chat-composer-line error" role="alert">Lokkit couldn&#x27;t send it\.<\/p>/);
	const id = /<p id="([^"]+)"/.exec(failed)![1];
	assert.match(failed, new RegExp(`aria-invalid="true" aria-describedby="${id}"`));
});

const COLOUR = { question: "Which colour?", header: "Colour", multiSelect: false, options: [{ label: "Red", description: "Warm" }, { label: "Blue", description: "" }] };
const SIZES = { question: "Which sizes?", header: "", multiSelect: true, options: [{ label: "S", description: "" }, { label: "M", description: "" }, { label: "L", description: "" }] };

test("a question's answers: one label, labels joined for multiple choice, Other's text, and nothing until each is answered", () => {
	assert.deepEqual(questionAnswers([COLOUR], [{ chosen: ["Blue"], other: null }]), { "Which colour?": "Blue" });
	assert.deepEqual(questionAnswers([COLOUR], [{ chosen: [], other: "  Green " }]), { "Which colour?": "Green" });
	assert.deepEqual(questionAnswers([SIZES], [{ chosen: ["S", "L"], other: "XL" }]), { "Which sizes?": "S, L, XL" });
	assert.deepEqual(questionAnswers([COLOUR, SIZES], [{ chosen: ["Red"], other: null }, { chosen: ["M"], other: null }]), { "Which colour?": "Red", "Which sizes?": "M" });
	assert.equal(questionAnswers([COLOUR, SIZES], [{ chosen: ["Red"], other: null }, { chosen: [], other: null }]), null, "every question needs an answer");
	assert.equal(questionAnswers([COLOUR], [{ chosen: [], other: " " }]), null, "Other chosen needs its text");
	assert.equal(questionAnswers([SIZES], [{ chosen: ["S"], other: "" }]), null);
	assert.equal(questionAnswers([COLOUR], [{ chosen: ["Purple"], other: null }]), null, "only the question's own labels");
});

test("the QuestionCard renders single and multiple choice, each with Other, as plain text in a fieldset per question", () => {
	const base = { id: "ask-1", onAnswer: noop };
	const single = render(QuestionCard, { ...base, questions: [COLOUR] });
	assert.match(single, /<fieldset class="chat-question-set"><legend class="chat-question-legend"><span class="chat-question-header">Colour<\/span><span class="chat-question-text">Which colour\?<\/span><\/legend>/);
	const radios = [...single.matchAll(/<input type="radio" name="([^"]+)"/g)].map((m) => m[1]);
	assert.equal(radios.length, 3, "Red, Blue and Other");
	assert.equal(new Set(radios).size, 1, "one group, so arrow keys move within it");
	assert.match(single, /<span class="chat-question-label">Red<\/span><span class="chat-question-description">Warm<\/span>/);
	assert.match(single, /<span class="chat-question-label">Other<\/span><input type="text" class="chat-question-other" aria-label="Other answer to: Which colour\?" value=""\/>/);
	assert.match(single, /<button type="button" class="button button-small" disabled="">Submit<\/button>/, "Submit waits for an answer");
	assert.doesNotMatch(single, /role="alert"|aria-busy/);
	const multiple = render(QuestionCard, { ...base, questions: [SIZES, COLOUR] });
	assert.equal(multiple.match(/<input type="checkbox"/g)?.length, 4, "S, M, L and Other");
	assert.equal(multiple.match(/<fieldset/g)?.length, 2);
	assert.doesNotMatch(multiple, /chat-question-header"><\/span>/, "no empty header chip");
	const hostile = render(QuestionCard, { ...base, questions: [{ ...COLOUR, header: "<b>H</b>", question: "<script>x</script>", options: [{ label: "<img src=x>", description: "<a href=y>d</a>" }] }] });
	assert.doesNotMatch(hostile, /<(b|script|img|a)\b/);
});

test("the QuestionCard answered shows the answers with its inputs disabled; a refusal shows under it", () => {
	const answered = render(QuestionCard, { id: "ask-1", questions: [COLOUR], answers: { "Which colour?": "Blue" }, onAnswer: noop });
	assert.match(answered, /<fieldset class="chat-question-set" disabled="">/);
	assert.match(answered, /<p class="chat-question-answer">Answered: Blue<\/p>/);
	assert.doesNotMatch(answered, />Submit</);
	const refused = render(QuestionCard, { id: "ask-1", questions: [COLOUR], onAnswer: noop, error: "The question was already answered." });
	assert.match(refused, /<p class="chat-question-error error" role="alert">The question was already answered\.<\/p>/);
	const transcript = render(Transcript, { rows: [{ kind: "question", id: "ask-1", questions: [COLOUR] }], mode: "plan", status: "waiting", onAnswer: noop, questionErrors: { "ask-1": "Refused." } });
	assert.match(transcript, /<div class="chat-row"><div class="chat-question">/, "the Transcript renders the card");
	assert.match(transcript, /role="alert">Refused\.</);
});

test("L41: an answered card marks what was chosen, from its saved answers: options, Other with its text, labels with a comma; nothing when a question has no answer", () => {
	const LISTS = { question: "Which lists?", header: "", multiSelect: true, options: [{ label: "Fruit", description: "" }, { label: "Fruit, dried", description: "" }, { label: "Nuts", description: "" }] };
	const marks = (question: typeof COLOUR, answers: Record<string, string>) => {
		const html = render(QuestionCard, { id: "ask-1", questions: [question], answers, onAnswer: noop });
		assert.match(html, /<fieldset class="chat-question-set" disabled="">/);
		const chosen = [...html.matchAll(/<label class="chat-question-option"><input type="\w+"([^>]*)>.*?<span class="chat-question-label">([^<]*)<\/span>/g)].filter((m) => m[1]!.includes('checked=""')).map((m) => m[2]);
		return [...chosen, html.match(/class="chat-question-other"[^>]* value="([^"]*)"/)![1]];
	};
	assert.deepEqual(marks(COLOUR, { "Which colour?": "Blue" }), ["Blue", ""]);
	assert.deepEqual(marks(COLOUR, { "Which colour?": "Green, or Blue" }), ["Other", "Green, or Blue"], "one choice is never split");
	assert.deepEqual(marks(SIZES, { "Which sizes?": "L, S" }), ["S", "L", ""], "in any order");
	assert.deepEqual(marks(SIZES, { "Which sizes?": "S, L, XL, or so" }), ["S", "L", "Other", "XL, or so"]);
	assert.deepEqual(marks(SIZES, { "Which sizes?": "Small" }), ["Other", "Small"], "a label's first letter isn't the label");
	assert.deepEqual(marks(LISTS, { "Which lists?": "Fruit, dried, Nuts" }), ["Fruit, dried", "Nuts", ""]);
	assert.deepEqual(marks(COLOUR, {}), [""], "no answer, no mark");
	// Every pick comes back as it was sent.
	for (const pick of [{ chosen: ["S"], other: null }, { chosen: ["M", "L"], other: "XL" }, { chosen: [], other: "None" }]) assert.deepEqual(answeredPick(SIZES, questionAnswers([SIZES], [pick])!["Which sizes?"]), pick);
});

// ── Row 77: a stopped turn in the session's own tab ──

test("row 77: Lokkit's Stopped. notice withdraws the turn's unanswered questions; answered ones, other notices and an error notice withdraw none", () => {
	const ask = (id: string): ChatEvent => ({ type: "question", id, questions: [COLOUR] });
	const answered = answerQuestion(chatFrom([ask("q1")]), "q1", { "Which colour?": "Blue" });
	const asking = chatFrom([ask("q2")], answered);
	for (const event of [
		{ type: "notice", id: "n1", level: "info", text: "Something else." },
		{ type: "notice", id: "n2", level: "error", text: STOPPED_NOTICE },
	] as ChatEvent[]) assert.equal(applyChatEvent(asking, event).rows.some((r) => r.kind === "question" && r.withdrawn), false, JSON.stringify(event));
	const stopped = applyChatEvent(asking, { type: "notice", id: "n3", level: "info", text: STOPPED_NOTICE });
	assert.deepEqual(stopped.rows.map((r) => (r.kind === "question" ? `${r.id}:${r.answers ? "answered" : r.withdrawn ? "withdrawn" : "open"}` : r.kind)), ["q1:answered", "q2:withdrawn", "notice"]);
	assert.equal(endsStopped(stopped.rows), true);
	assert.equal(endsStopped(chatFrom([{ type: "user", id: "u", text: "x" }], stopped).rows), false, "only while the notice is the last row");
	// Nothing to withdraw: the rows before the notice keep their objects.
	const quiet = applyChatEvent(answered, { type: "notice", id: "n4", level: "info", text: STOPPED_NOTICE });
	assert.equal(quiet.rows[0], answered.rows[0]);
});

test("L19: a question that ended without its options says how, by its own id, with nothing picked and no Submit; a saved transcript never claims an end it has no record of", async () => {
	const { savedChat, isWaitingCard } = await import("./chat.ts");
	const base = { id: "q", questions: [COLOUR], onAnswer: noop };
	for (const [ended, line] of [["chat", "Answered in chat"], ["withdrawn", "Not answered"], ["unknown", "How this ended isn&#x27;t on record."]] as const) {
		const html = render(QuestionCard, { ...base, ended });
		assert.ok(html.includes(`<p class="chat-question-answer">${line}</p>`), ended);
		assert.match(html, /<fieldset class="chat-question-set" disabled="">/);
		assert.doesNotMatch(html, /<button| checked=""/);
	}
	const ask = (id: string): ChatEvent => ({ type: "question", id, questions: [COLOUR] });
	const events: ChatEvent[] = [ask("q1"), { type: "settled", id: "q1", how: "chat" }, ask("q2"), { type: "user", id: "u", text: "Blue" }];
	const live = render(Transcript, { rows: chatFrom(events).rows, mode: "home", status: "waiting", onAnswer: noop });
	assert.match(live, /Answered in chat[^]*>Submit</, "the message after q2 doesn't end it");
	const saved = render(Transcript, { rows: savedChat(events).rows, mode: "home", status: "ended", onAnswer: noop });
	assert.match(saved, /Answered in chat[^]*isn&#x27;t on record/);
	assert.doesNotMatch(saved, />Submit</);
	// Every saved view goes through it.
	for (const file of ["./App.tsx", "./SessionPanel.tsx", "./WorkerModal.tsx"]) assert.match(readFileSync(new URL(file, import.meta.url), "utf8"), /savedChat\(/, file);
});

test("L35: a message sent while a question is open says it waits, until that question ends; one sent before it, a saved one and an ended session's don't", () => {
	const LINE = "This message waits for your answer to the question above.";
	const count = (events: ChatEvent[], status: "waiting" | "working" | "ended" = "waiting", saved = false) =>
		render(Transcript, { rows: (saved ? savedChat(events) : chatFrom(events)).rows, mode: "home", status, onAnswer: noop }).split(LINE).length - 1;
	const user = (id: string): ChatEvent => ({ type: "user", id, text: id });
	const open: ChatEvent[] = [user("before"), { type: "question", id: "q", questions: [COLOUR] }];
	assert.equal(count(open), 0);
	const sent: ChatEvent[] = [...open, user("one"), { type: "user", id: "two", text: "", attachments: [{ kind: "file", path: "/a/b.txt" }] }];
	assert.equal(count(sent), 2, "each, one with an attachment too");
	assert.match(render(Transcript, { rows: chatFrom([...open, user("one")]).rows, mode: "home", status: "waiting", onAnswer: noop }), /chat-user">one<p class="chat-muted chat-waits">/, "under the message it's about");
	for (const how of ["chat", "stopped", "withdrawn"] as const) assert.equal(count([...sent, { type: "settled", id: "q", how }]), 0, how);
	assert.equal(count([...sent, { type: "settled", id: "q", how: "answered", answers: { "Which colour?": "Blue" } }]), 0);
	assert.equal(count(sent, "ended"), 0);
	assert.equal(count(sent, "waiting", true), 0, "saved");
});

const mail = (id: string, extra: Partial<Extract<ChatEvent, { type: "email" }>> = {}): ChatEvent => ({ type: "email", id, kind: "reply", fields: [{ label: "To", value: "ana@example.com, bo@example.com" }, { label: "Subject", value: "Lunch" }, { label: "replyAll", value: "true" }], body: "Hi Ana,\n\n<b>See</b> you at https://example.com", ...extra });

test("EmailCard: each state and ending, with every field as plain text, and buttons only while it waits", () => {
	const show = (events: ChatEvent[], onEmail: (() => Promise<unknown>) | null = async () => {}, status: "waiting" | "working" | "ended" = "waiting", extra = {}) =>
		render(Transcript, { rows: chatFrom(events).rows, mode: "home", status, onAnswer: noop, ...(onEmail ? { onEmail } : {}), ...extra });
	const waiting = show([mail("e1")]);
	assert.match(waiting, /<section class="approval-card" aria-label="Email to send" data-waiting="true"><div class="approval-head" tabindex="-1"><span class="approval-badge">Email<\/span><span class="approval-title">Reply to ana@example\.com\?<\/span><span class="approval-end" role="status"><\/span>/);
	assert.match(waiting, /<dl class="email-fields"><div><dt>To<\/dt><dd>ana@example\.com, bo@example\.com<\/dd><\/div><div><dt>Subject<\/dt><dd>Lunch<\/dd><\/div><div><dt>replyAll<\/dt><dd>true<\/dd><\/div><\/dl>/);
	assert.match(waiting, /&lt;b&gt;See&lt;\/b&gt; you at https:\/\/example\.com/, "never markup");
	assert.doesNotMatch(waiting, /<a |<b>/, "never a link");
	assert.match(waiting, /<button type="button" class="button button-primary">Send<\/button><button type="button" class="button button-quiet">Don&#x27;t send<\/button>/);
	for (const [state, words] of [["sending", "Sending…"], ["sent", "Sent"], ["notSent", "Not sent"], ["unknown", "Lokkit can&#x27;t tell if it was sent. Check Gmail."]] as const) {
		const html = show([mail("e1"), { type: "emailed", id: "e1", state }], undefined, "working");
		assert.ok(html.includes(`<span class="approval-title">Reply to ana@example.com</span><span class="approval-end" role="status">${words}</span>`), state);
		assert.doesNotMatch(html, /<button|data-waiting/, state);
	}
	const refused = show([mail("e1"), { type: "emailed", id: "e1", state: "sending" }, { type: "emailed", id: "e1", state: "notSent", reason: "No <such> address." }]);
	assert.match(refused, /Not sent<\/span>[^]*<p class="email-body">No &lt;such&gt; address\.<\/p>/);
	// Two at once, each its own; an end for one Lokkit doesn't show changes nothing.
	const two = [mail("e1"), mail("e2"), { type: "emailed", id: "e1", state: "sent" }, { type: "emailed", id: "e9", state: "sent" }] as ChatEvent[];
	assert.deepEqual(chatFrom(two).rows.map((r) => r.kind === "email" && r.state), ["sent", "waiting"]);
	assert.equal(show(two).split(">Send<").length, 2);
	const error = show([mail("e1")], undefined, "waiting", { questionErrors: { e1: "Lokkit couldn't send your answer: the agent isn't waiting for it." } });
	assert.match(error, />Don&#x27;t send<\/button><\/div><p class="approval-error" role="alert">Lokkit couldn&#x27;t send your answer/);
	// Drawn where nothing can answer it: a record.
	assert.doesNotMatch(show([mail("e1")], null), /<button/);
});

test("EmailCard: its titles, no recipient, a forward, and the HTML source as text", () => {
	const title = (extra: Partial<Extract<ChatEvent, { type: "email" }>>) => {
		const [row] = chatFrom([mail("e", extra)]).rows;
		assert.ok(row?.kind === "email");
		return emailTitle(row.card, true);
	};
	const to = (value: string) => [{ label: "To", value }];
	assert.deepEqual([title({ kind: "send" }), title({ kind: "send", fields: [] })], ["Send this email?", "Send this email?"]);
	assert.deepEqual([title({ fields: to('"Reis, Ana" <ana@example.com>, bo@example.com') }), title({ fields: [] })], ['Reply to "Reis, Ana" <ana@example.com>?', "Send this reply?"]);
	assert.deepEqual([title({ kind: "forward", fields: to("ana@example.com") }), title({ kind: "forward", fields: [{ label: '"To"', value: "x@example.com" }] })], ["Forward to ana@example.com?", "Forward this email?"], "only Lokkit's own To counts");
	const html = render(EmailCard, { row: chatFrom([mail("e", { kind: "forward", fields: [], body: "", html: "<img src=x onerror=y>" })]).rows[0] as never });
	assert.match(html, /Gmail picks the recipients from the conversation\.<\/p><p class="email-note">The original message and its attachments go with it\.<\/p><p class="email-note">HTML source<\/p><pre class="email-html">&lt;img src=x onerror=y&gt;<\/pre>/);
	assert.doesNotMatch(render(EmailCard, { row: chatFrom([mail("e")]).rows[0] as never }), /Gmail picks|original message|HTML source/);
});

test("EmailCard: replayed from the log it has no buttons, and never claims an email went out that Lokkit can't vouch for", () => {
	const events: ChatEvent[] = [mail("a"), mail("b"), { type: "emailed", id: "b", state: "sending" }, mail("c"), { type: "emailed", id: "c", state: "sending" }, { type: "emailed", id: "c", state: "sent" }, mail("d"), { type: "emailed", id: "d", state: "notSent", reason: "No." }];
	const states = (rows: readonly ChatRow[]) => rows.map((r) => (r.kind === "email" ? r.state : r.kind));
	assert.deepEqual(states(savedChat(events).rows), ["notSent", "unknown", "sent", "notSent"]);
	const live = chatFrom([mail("n")]);
	assert.deepEqual(states(withHistory(chatFrom(events), live).rows), ["notSent", "unknown", "sent", "notSent", "waiting"], "a resumed conversation's own card still waits");
	assert.doesNotMatch(render(Transcript, { rows: savedChat(events).rows, mode: "home", status: "ended", onAnswer: noop }), /<button/);
	// L35, for an email.
	const behind = render(Transcript, { rows: chatFrom([mail("e"), { type: "user", id: "u", text: "Make it shorter" }]).rows, mode: "home", status: "waiting", onAnswer: noop, onEmail: async () => {} });
	assert.match(behind, /Make it shorter<p class="chat-muted chat-waits">This message waits for your answer to the email above\./);
});

const CHANGE = { what: "Turn on Gmail", where: "tidepool", note: "All its tools, in conversations only. You see each email <b>before</b> it's sent." };
const change = (id: string, count = 1): ChatEvent => ({ type: "connections", id, changes: Array.from({ length: count }, () => CHANGE) });
const actions = { onApprove: async () => {}, onDecline: async () => {}, onOpenSettings: noop, onSignIn: noop };

test("ConnectionCard: every row as plain text and one button for all, then each ending; without its actions it's a record", () => {
	const show = (events: ChatEvent[], extra = {}) => render(Transcript, { rows: chatFrom(events).rows, mode: "home", status: "idle", onAnswer: noop, connections: actions, ...extra });
	const waiting = show([change("c")]);
	assert.match(waiting, /<section class="approval-card" aria-label="Settings change" data-waiting="true"><div class="approval-head" tabindex="-1"><span class="approval-badge">Settings<\/span><span class="approval-title">Change your connections\?<\/span><span class="approval-end" role="status"><\/span>/);
	assert.match(waiting, /<p class="connection-what">Turn on Gmail<\/p><p class="connection-note">[^<]*&lt;b&gt;before&lt;\/b&gt;[^<]*<\/p><\/div><span class="connection-where">tidepool<\/span>/);
	for (const [count, words] of [[1, "Approve"], [2, "Approve both"], [3, "Approve all"], [8, "Approve all"]] as const) {
		const html = show([change("c", count)]);
		assert.ok(html.includes(`<button type="button" class="button button-primary">${words}</button><button type="button" class="button button-quiet">Don&#x27;t change</button>`), words);
		assert.equal(html.split('class="connection-what"').length - 1, count);
	}
	const approved = show([change("c"), { type: "connectionsEnded", id: "c", state: "approved" }]);
	assert.match(approved, /role="status">Approved<\/span>[^]*<button type="button" class="button">Open Settings<\/button>/);
	assert.doesNotMatch(approved, /data-waiting|Approve</);
	const needs = (names: string[]) => show([change("c"), { type: "connectionsEnded", id: "c", state: "approved", needs: names }]);
	assert.match(needs(["API_KEY"]), /<p class="connection-needs">Needs API_KEY\. Add it in Settings\.<\/p>/);
	assert.match(needs(["API_KEY", "REGION"]), /Needs API_KEY and REGION\. Add them in Settings\./);
	const declined = show([change("c"), { type: "connectionsEnded", id: "c", state: "notChanged" }]);
	assert.match(declined, /role="status">Not changed<\/span>/);
	assert.doesNotMatch(declined, /<button|role="alert"/);
	const stale = show([change("c"), { type: "connectionsEnded", id: "c", state: "stale" }]);
	assert.match(stale, /role="status">Not changed<\/span>/);
	assert.ok(stale.includes(`role="alert">${CONNECTIONS_STALE}</p>`), "the server's own words");
	assert.doesNotMatch(stale, /<button/);
	// A refused click's reason shows only while the card can still be answered.
	const questionErrors = { c: "Lokkit couldn't save it." };
	assert.match(show([change("c")], { questionErrors }), /role="alert">Lokkit couldn&#x27;t save it\./);
	assert.doesNotMatch(show([change("c"), { type: "connectionsEnded", id: "c", state: "notChanged" }], { questionErrors }), /role="alert"/);
	assert.doesNotMatch(show([change("c")], { connections: undefined }), /<button|data-waiting/);
	// Two cards, each its own; an end for one that isn't there changes nothing.
	assert.deepEqual(chatFrom([change("a"), change("b"), { type: "connectionsEnded", id: "a", state: "approved" }, { type: "connectionsEnded", id: "z", state: "approved" }]).rows.map((r) => r.kind === "connections" && r.state), ["approved", "waiting"]);
});

test("ConnectionCard: replayed from the log it has no buttons, and one with no end on record made no change", () => {
	const events: ChatEvent[] = [change("a"), change("b"), { type: "connectionsEnded", id: "b", state: "approved", needs: ["API_KEY"] }, change("c"), { type: "connectionsEnded", id: "c", state: "stale" }];
	const states = (rows: readonly ChatRow[]) => rows.map((r) => (r.kind === "connections" ? r.state : r.kind));
	assert.deepEqual(states(savedChat(events).rows), ["notChanged", "approved", "stale"]);
	assert.doesNotMatch(render(Transcript, { rows: savedChat(events).rows, mode: "home", status: "ended", onAnswer: noop }), /<button/);
	const resumed = withHistory(chatFrom(events), chatFrom([change("n")])).rows;
	assert.deepEqual(states(resumed), ["notChanged", "approved", "stale", "waiting"], "a resumed conversation's own card still waits");
	const html = render(Transcript, { rows: resumed, mode: "home", status: "idle", onAnswer: noop, connections: actions });
	assert.doesNotMatch(html, /Open Settings/);
	assert.equal(html.split(">Approve<").length - 1, 1);
});

const split = (id: string, more: object = {}): ChatEvent => ({ type: "split", id, title: "trip planner", branch: "trip-planner", base: "main", build: true, merge: true, pieces: [{ title: "Trips <i>and</i> stops", line: "A trip, <b>its days</b>.", after: [] }, { title: "Day view", line: "https://example.com", after: [1] }], ...more });
const splits = { onApprove: async () => {}, onReply: async () => undefined };

test("SplitCard: every piece as plain text with what it waits for, one click to start, then each ending; without its actions it's a record", () => {
	const show = (events: ChatEvent[], extra = {}) => render(Transcript, { rows: chatFrom(events).rows, mode: "home", status: "idle", onAnswer: noop, splits, ...extra });
	const waiting = show([split("s")]);
	assert.match(waiting, /<section class="approval-card" aria-label="Split to approve" data-waiting="true"><div class="approval-head" tabindex="-1"><span class="approval-badge">Split<\/span><span class="approval-title">Split the trip planner into 2 pieces\?<\/span><span class="approval-end" role="status"><\/span>/);
	assert.ok(waiting.includes('<ol class="split-pieces"><li><p class="split-title">1. Trips &lt;i&gt;and&lt;/i&gt; stops</p><span class="split-after">First</span><p class="split-line">A trip, &lt;b&gt;its days&lt;/b&gt;.</p></li><li><p class="split-title">2. Day view</p><span class="split-after">After 1</span><p class="split-line">https://example.com</p></li></ol>'));
	assert.doesNotMatch(waiting, /<a /);
	assert.ok(waiting.includes('<button type="button" class="button button-primary">Approve split</button><button type="button" class="button button-quiet">Reply in your own words</button>'));
	assert.ok(waiting.includes("They come together on their own branch, trip-planner. It goes into main once, when both are in and the tests pass."));
	const words = ["", "", "both are", "all three are", "all four are", "all five are", "all six are", "all seven are", "all eight are"];
	for (let n = 3; n <= 8; n++) {
		const pieces = Array.from({ length: n }, (_, i) => ({ title: "x", line: "y", after: Array.from({ length: i }, (_, k) => k + 1) }));
		const html = show([split("s", { pieces })]);
		assert.ok(html.includes(`into ${n} pieces?`) && html.includes(`when ${words[n]} in and the tests pass.`) && html.includes(">After 1 and 2<"), `${n}`);
		if (n === 4) assert.ok(html.includes(">After 1, 2 and 3<"));
	}
	const starts = (more: object) => /split-starts">([^<]*)</.exec(show([split("s", more)]))![1]!.replaceAll("&#x27;", "'");
	assert.deepEqual([starts({}), starts({ merge: false }), starts({ build: false, merge: false })], [
		"You already asked to build and merge, so this starts it. You're asked again only if tests fail or two plans disagree.",
		"This starts the planning, and each Build when its plan is ready. Nothing is merged until you say so.",
		"This starts the planning. Nothing is merged until you say so.",
	]);
	for (const [state, word] of [["approved", "Approved"], ["notStarted", "Not started"]] as const) {
		const html = show([split("s"), { type: "splitEnded", id: "s", state }], { questionErrors: { s: "No." } });
		assert.ok(html.includes(`The trip planner, in 2 pieces</span><span class="approval-end" role="status">${word}</span>`), state);
		assert.doesNotMatch(html, /<button|role="alert"|data-waiting|split-starts/);
	}
	assert.match(show([split("s")], { questionErrors: { s: "The project is on side, not main." } }), /role="alert">The project is on side, not main\./);
	assert.doesNotMatch(show([split("s")], { splits: undefined }), /<button|data-waiting/);
	assert.deepEqual(chatFrom([split("a"), { type: "splitEnded", id: "a", state: "notStarted" }, split("b"), { type: "splitEnded", id: "z", state: "approved" }]).rows.map((r) => r.kind === "split" && r.state), ["notStarted", "waiting"]);
});

test("SplitCard: replayed from the log it has no buttons, and one with no end on record started nothing", () => {
	const events: ChatEvent[] = [split("a"), split("b"), { type: "splitEnded", id: "b", state: "approved" }];
	const states = (rows: readonly ChatRow[]) => rows.map((r) => (r.kind === "split" ? r.state : r.kind));
	assert.deepEqual(states(savedChat(events).rows), ["notStarted", "approved"]);
	const resumed = withHistory(chatFrom(events), chatFrom([split("n")])).rows;
	assert.deepEqual(states(resumed), ["notStarted", "approved", "waiting"], "a resumed conversation's own card still waits");
	assert.deepEqual(resumed.filter(isWaitingCard).map((r) => r.id), ["n"]);
	assert.equal(render(Transcript, { rows: resumed, mode: "home", status: "idle", onAnswer: noop, splits }).split(">Approve split<").length - 1, 1);
});

const switchAsk = (id: string, more: object = {}): ChatEvent => ({ type: "switchAsk", id, from: "main", to: "map-tiles", isNew: false, work: [{ kind: "build", title: "Quiet hours", state: "", done: 2, total: 5 }], along: 0, ...more });

test("SwitchCard: the events: one waits, a second ends the first, the same id again has the new work, and each keeps its own end", () => {
	const states = (rows: readonly ChatRow[]) => rows.map((r) => (r.kind === "switch" ? [r.id, r.state, r.work.length] : r.kind));
	const two = [{ kind: "build", title: "Quiet hours", state: "", done: 2, total: 5 }, { kind: "planner", title: "Harbor map" }];
	const events: ChatEvent[] = [switchAsk("a"), { type: "switchEnded", id: "a", state: "notSwitched" }, switchAsk("b"), switchAsk("b", { work: two }), { type: "switchEnded", id: "z", state: "switched" }];
	assert.deepEqual(states(chatFrom(events).rows), [["a", "notSwitched", 1], ["b", "waiting", 2]]);
	assert.deepEqual(chatFrom(events).rows.filter(isWaitingCard).map((r) => r.id), ["b"]);
	assert.deepEqual(states(chatFrom([...events, { type: "switchEnded", id: "b", state: "switched" }]).rows), [["a", "notSwitched", 1], ["b", "switched", 2]]);
	const show = (rows: readonly ChatRow[], extra = {}) => render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, onGit: async () => {}, ...extra });
	const html = show(chatFrom(events).rows, { questionErrors: { b: "Nothing was switched." } });
	assert.deepEqual([html.split(">Switch</button>").length - 1, html.includes('role="alert">Nothing was switched.</p>')], [1, true]);
	// A saved transcript: one with no end on record switched nothing, and nothing takes a click.
	assert.deepEqual(states(savedChat(events).rows), [["a", "notSwitched", 1], ["b", "notSwitched", 2]]);
	const resumed = withHistory(chatFrom(events), chatFrom([switchAsk("n")])).rows;
	assert.deepEqual(states(resumed), [["a", "notSwitched", 1], ["b", "notSwitched", 2], ["n", "waiting", 1]]);
	assert.equal(show(resumed).split(">Switch</button>").length - 1, 1);
	assert.doesNotMatch(show(savedChat(events).rows, { onGit: undefined }), /<button|data-waiting/);
});

test("MergeCard: two cards of one merge: the state's own takes the click, the earlier one points to it, live and saved alike; one it no longer has says so", () => {
	const card = (n: number, fix = "pull-00000000000a"): ChatEvent => ({ type: "pullFix", id: `fix-${n}`, fix });
	const fix = { id: "pull-00000000000a", conversation: "c", branch: "main", remote: "GitHub", state: "ready" as const, card: "fix-2", files: ["a.ts"], total: 1 };
	const show = (rows: readonly ChatRow[], fixes: object[] = [fix]) => render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, merges: { fixes: fixes as never, onAnswer: async () => undefined, onRead: async () => ({ ok: true as const, files: [], total: 0 }) } });
	const ends = (html: string) => [...html.matchAll(/class="approval-end" role="status">([^<]*)<|>(This merge is no longer kept\.)</g)].map((m) => m[2] ?? m[1]);
	const buttons = (html: string) => html.split(">Commit</button>").length - 1;
	const events = [card(1), card(2)];
	for (const rows of [chatFrom(events).rows, savedChat(events).rows, withHistory(chatFrom(events), chatFrom([])).rows]) {
		const html = show(rows);
		assert.deepEqual([ends(html), buttons(html)], [["A newer version is below.", ""], 1]);
		assert.ok(html.lastIndexOf('data-waiting="true"') > html.indexOf("A newer version"));
	}
	const rows = chatFrom(events).rows;
	assert.deepEqual(ends(show(rows, [{ ...fix, state: "committed" }])), ["A newer version is below.", "Committed"]);
	// The new card comes just before the state that has it, or a crash came between: the one the state has keeps its buttons.
	const early = show(rows, [{ ...fix, card: "fix-1" }]);
	assert.deepEqual([ends(early), buttons(early), early.indexOf(">Commit</button>") < early.lastIndexOf("<section")], [["", ""], 1, true]);
	assert.deepEqual([ends(show(rows, [])), buttons(show(rows, []))], [["This merge is no longer kept.", "This merge is no longer kept."], 0]);
	assert.deepEqual(ends(show(chatFrom([card(1, "pull-00000000000b"), card(2)]).rows)), ["This merge is no longer kept.", ""]);
	assert.deepEqual(chatFrom(events).rows.filter(isWaitingCard), [], "the state counts it, not the chat");
});

test("ConnectionCard: approved, it asks for each sign-in its servers need, until the user has signed in; from the log it only says so", () => {
	const end = (...signIn: string[]): ChatEvent => ({ type: "connectionsEnded", id: "c", state: "approved", needs: ["KEY"], ...(signIn.length ? { signIn } : {}) });
	const show = (rows: readonly ChatRow[]) => render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, connections: actions });
	const one = show(chatFrom([change("c"), end(), end("notes")]).rows);
	assert.match(one, /role="status">Approved\. It needs you to sign in\.<\/span>/);
	assert.match(one, /<button type="button" class="button button-primary" data-sign-in="notes">Sign in to notes…<\/button><button type="button" class="button">Open Settings<\/button>/);
	assert.match(one, /Needs KEY\. Add it in Settings\./);
	const two = show(chatFrom([change("c", 2), end("notes", "maps")]).rows);
	assert.match(two, /Approved\. They need you to sign in\./);
	assert.match(two, /button-primary" data-sign-in="notes">[^]*<button type="button" class="button" data-sign-in="maps">Sign in to maps…/, "one primary button");
	const done = show(chatFrom([change("c"), end("notes"), end()]).rows);
	assert.match(done, /role="status">Approved<\/span>/);
	assert.doesNotMatch(done, /Sign in to/);
	const resumed = show(withHistory(chatFrom([change("c"), end("notes")]), chatFrom([])).rows);
	assert.match(resumed, /It needs you to sign in\./);
	assert.doesNotMatch(resumed, /<button/);
});

test("SignInLine: a server that needs the user's sign-in, with one button; signed in later, in place and without it; from the log there is nothing to click", () => {
	const line = (id: string, state: "needed" | "signedIn"): ChatEvent => ({ type: "signIn", id, name: "tide-gauges", state });
	const text = (id: string): ChatEvent => ({ type: "text", id, text: "I can't reach it yet." });
	const show = (rows: readonly ChatRow[], extra = {}) => render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, connections: actions, ...extra });
	const needed = show(chatFrom([line("s", "needed"), text("a")]).rows);
	assert.match(needed, /<div class="order-line" role="status" data-attention="true">/);
	assert.match(needed, /<span class="order-words"><span translate="no">tide-gauges<\/span> needs you to sign in<\/span> <span class="order-beside">It won&#x27;t work here until you do\.<\/span>/);
	assert.match(needed, /<button type="button" class="button" aria-label="Sign in to tide-gauges…" data-sign-in="tide-gauges">Sign in…<\/button>/);
	const { rows } = chatFrom([line("s", "needed"), text("a"), line("s", "signedIn"), line("s2", "needed")]);
	assert.deepEqual(rows.map((r) => (r.kind === "signIn" ? `${r.id} ${r.state}` : r.kind)), ["s signedIn", "agent", "s2 needed"], "the same row, where it was; ran out later, a new one");
	const signedIn = show(rows.slice(0, 1));
	assert.match(signedIn, /<div class="order-line" role="status">[^]*Signed in to <span translate="no">tide-gauges<\/span><\/span> <span class="order-beside">It works from your next message\.<\/span>/);
	assert.doesNotMatch(signedIn, /<button|data-attention/);
	// A Build's agent isn't started again between messages.
	assert.match(show(rows.slice(0, 1), { mode: "build" }), /It works when this Build&#x27;s agent next starts\./);
	// Replayed: a saved transcript, and a resumed conversation's earlier rows; the new launch has its own line.
	const past = chatFrom([line("s", "needed")]);
	assert.doesNotMatch(show(past.rows, { connections: undefined }), /<button/);
	const resumed = show(withHistory(past, chatFrom([line("s3", "needed")])).rows);
	assert.deepEqual([resumed.split("needs you to sign in").length - 1, resumed.split("Sign in…</button>").length - 1], [2, 1]);
	// It is no open card, so nothing counts it as Needs you.
	assert.deepEqual(chatFrom([line("s", "needed")]).rows.filter(isWaitingCard), []);
});

test("RefusedLine: what the agent tried, by name, as text and with nothing to click", () => {
	for (const [action, words] of [["add", "add"], ["turn_on", "turn on"], ["turn_off", "turn off"], ["remove", "remove"]] as const) {
		const [row] = chatFrom([{ type: "connectionsRefused", id: "r", action, name: "harbor-sync" }]).rows;
		const html = render(RefusedLine, { row: row as never });
		assert.match(html, /^<div class="order-line" role="status" data-attention="true">/);
		assert.ok(html.includes(`Settings not changed</span><span class="order-beside">The agent tried to ${words} harbor-sync, but your message didn&#x27;t name it.</span>`), action);
		assert.doesNotMatch(html, /<button|<a /);
	}
});

test("row 77: a withdrawn QuestionCard is greyed with Not answered: stopped and no Submit; the tab announces Agent stopped, not Agent replied", () => {
	const withdrawn = render(QuestionCard, { id: "ask-1", questions: [COLOUR], withdrawn: true, onAnswer: noop });
	assert.match(withdrawn, /<fieldset class="chat-question-set" disabled="">/);
	assert.match(withdrawn, /<p class="chat-question-answer">Not answered: stopped<\/p>/);
	assert.doesNotMatch(withdrawn, />Submit</);
	const transcript = render(Transcript, { rows: [{ kind: "question", id: "ask-1", questions: [COLOUR], withdrawn: true }, { kind: "notice", id: "n", level: "info", text: STOPPED_NOTICE }], mode: "plan", status: "idle", onAnswer: noop });
	assert.match(transcript, /Not answered: stopped/);
	assert.doesNotMatch(transcript, />Submit</);
	const source = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
	assert.ok(source.includes('const ANNOUNCE_STOPPED = "Agent stopped";'));
	assert.ok(source.includes('const text = status === "idle" && endsStopped(rows) ? ANNOUNCE_STOPPED : ANNOUNCE[status];'));
});

// ── M8c: proposal cards ──

const CARD = 'root = ProposalCard("Codex fits this <b>refactor</b>", [a, b])\na = SwitchAgent("codex", "gpt-b", "high")\nb = SetModel("opus")';
const card = (id: string, ui = CARD): ChatEvent => ({ type: "proposal", id, ui, summary: `Suggestion ${id}` });

test("M8c: a proposal appends a row and settles every earlier one; settleProposals settles all; history is settled; the cap is unchanged", () => {
	const one = chatFrom([card("p1")]);
	assert.deepEqual(one.rows, [{ kind: "proposal", id: "p1", ui: CARD, summary: "Suggestion p1" }]);
	const two = applyChatEvent(one, card("p2"));
	assert.deepEqual(two.rows.map((r) => [r.id, r.kind === "proposal" && r.settled === true]), [["p1", true], ["p2", false]]);
	assert.equal(one.rows[0]!.kind === "proposal" && one.rows[0]!.settled, undefined, "the state isn't mutated");
	const settled = settleProposals(two);
	assert.ok(settled.rows.every((r) => r.kind === "proposal" && r.settled));
	assert.equal(settleProposals(settled), settled, "nothing to settle: the same state");
	assert.equal(settleProposals(EMPTY_CHAT), EMPTY_CHAT);
	// History's cards are records; a live card that also arrived now stays live.
	const merged = withHistory(chatFrom([card("old")]), chatFrom([card("now")]));
	assert.deepEqual(merged.rows.map((r) => [r.id, r.kind === "proposal" && r.settled === true]), [["old", true], ["now", false]]);
	// The 2,000-row cap counts cards like any row.
	const many = chatFrom(Array.from({ length: MAX_ROWS + 3 }, (_, i) => card(`c${i}`)));
	assert.deepEqual([many.rows.length, many.hidden], [MAX_ROWS, 3]);
	assert.equal(many.rows.filter((r) => r.kind === "proposal" && !r.settled).length, 1, "one clickable card at a time");
});

test("M8c: a proposal card renders live, disabled, as a record, with an error, and as its summary when it can't be drawn; Lokkit's labels, plain text, no raw HTML", async () => {
	const { ProposalCard } = await import("./Proposal.tsx");
	const lists = { codex: [{ id: "gpt-b", label: "GPT B", efforts: ["high"] }] };
	const base = { id: "p1", ui: CARD, summary: "Suggestion: Switch to Codex on GPT B · high · Use opus. Codex fits", cli: "claude" as const, lists, onAction: noop, onDismiss: noop };

	const live = render(ProposalCard, { ...base, live: true, enabled: true });
	assert.match(live, /^<div class="chat-proposal" role="group" aria-labelledby="([^"]+)">.*<span class="chat-proposal-label" id="\1">Suggestion<\/span>/);
	assert.match(live, /<p class="chat-proposal-reason">Codex fits this &lt;b&gt;refactor&lt;\/b&gt;<\/p>/, "the reason is plain text");
	assert.match(live, /<div class="chat-proposal-actions"><button type="button" class="button button-small">Switch to Codex on GPT B · high<\/button><button type="button" class="button button-small">Use opus<\/button><button type="button" class="button button-small button-quiet">Dismiss<\/button><\/div>/);
	assert.doesNotMatch(live, /<b>|<script|<a |<img/);

	// Working or waiting: disabled, with the line the buttons point to.
	const disabled = render(ProposalCard, { ...base, live: true, enabled: false });
	const line = /<p class="chat-proposal-note" id="([^"]+)">Available when the agent finishes its turn\.<\/p>/.exec(disabled);
	assert.ok(line, disabled);
	assert.equal([...disabled.matchAll(new RegExp(`<button type="button" class="button button-small(?: button-quiet)?" disabled="" aria-describedby="${line[1]}">`, "g"))].length, 3);

	// A record: the labels as text, no buttons, no line.
	const record = render(ProposalCard, { ...base, live: false, enabled: true });
	assert.doesNotMatch(record, /<button|Available when/);
	assert.match(record, /<span class="chat-proposal-action">Switch to Codex on GPT B · high<\/span><span class="chat-proposal-action">Use opus<\/span>/);

	// The server's refusal shows under the card.
	assert.match(render(ProposalCard, { ...base, live: true, enabled: true, error: "That model isn't in Codex's list." }), /<p class="chat-proposal-error" role="alert">That model isn&#x27;t in Codex&#x27;s list\.<\/p><\/div>$/);

	// A card that can't be drawn: its summary, as plain text, and nothing to click.
	for (const ui of ["root = SwitchAgent(\"codex\")", "not a card((", "root = ProposalCard(\"r\", [x])"]) {
		const fallback = render(ProposalCard, { ...base, ui, live: true, enabled: true });
		assert.match(fallback, /<p class="chat-proposal-reason">Suggestion: Switch to Codex on GPT B · high · Use opus\. Codex fits<\/p>/, ui);
		assert.doesNotMatch(fallback, /<button/, ui);
	}
	// An action whose values aren't Lokkit's draws nothing: a model id with a space can't reach a label.
	assert.doesNotMatch(render(ProposalCard, { ...base, ui: 'root = ProposalCard("r", [SetModel("a b")])', live: true, enabled: true }), /Use a b/);
});

test("M8c: the Transcript draws a proposal row as a card, clickable only with handlers, live and idle; a settled one is a record", () => {
	const lists = { codex: [{ id: "gpt-b", label: "GPT B", efforts: ["high"] }] };
	const cards = { cli: "claude" as const, lists, onAction: noop, onDismiss: noop };
	const rows = chatFrom([card("p1")]).rows;
	const live = render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, cards });
	assert.match(live, /<div class="chat-row"><div class="chat-proposal" role="group"/);
	assert.match(live, />Dismiss<\/button>/);
	assert.match(render(Transcript, { rows, mode: "home", status: "working", onAnswer: noop, cards }), /Available when the agent finishes its turn\./);
	assert.doesNotMatch(render(Transcript, { rows, mode: "home", status: "ended", onAnswer: noop, cards }), /<button/);
	assert.doesNotMatch(render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop }), /<button/, "no handlers: a record");
	assert.doesNotMatch(render(Transcript, { rows: settleProposals({ rows, hidden: 0 }).rows, mode: "home", status: "idle", onAnswer: noop, cards }), /<button/);
	assert.match(render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, cards: { ...cards, errors: { p1: "Refused." } } }), /role="alert">Refused\.<\/p>/);
});

test("M9a T8: a plan suggestion's card: Plan with, the picker, then Plan; its prefill order, and its disabled, record, empty and error states", async () => {
	const { ProposalCard, handoffPrefill } = await import("./Proposal.tsx");
	const lists = { codex: [{ id: "gpt-b", label: "GPT B", efforts: ["low", "high"] }], claude: [{ id: "opus", label: "Opus", efforts: [] }] };
	const handoff = (args: string) => `root = ProposalCard("Ready to <b>plan</b>", [PlanHandoff(${args})])`;
	const base = { id: "p1", ui: handoff('"codex", "gpt-b", "high"'), summary: "Suggestion: Plan with Codex · GPT B · high. Ready", cli: "claude" as const, lists, connected: ["claude", "codex"] as const, onAction: noop, onDismiss: noop };
	const picked = (html: string) => html.match(/<span class="agent-picker-label">(.*?)<\/span>/)?.[1];

	// Live: the caption that describes the picker, the picker, then Plan, then Dismiss, in reading order; the reason is plain text.
	const live = render(ProposalCard, { ...base, live: true, enabled: true });
	assert.match(live, /<p class="chat-proposal-reason">Ready to &lt;b&gt;plan&lt;\/b&gt;<\/p>/);
	assert.match(live, /<div class="plan-choice"><span class="picker-label" id="([^"]+)">Plan with<\/span><button type="button" class="button agent-picker"[^>]* aria-label="Agent, model and effort: Codex · GPT B · high" aria-describedby="\1">/);
	assert.match(live, /<\/div><\/div><button type="button" class="button button-small">Plan<\/button><button type="button" class="button button-small button-quiet">Dismiss<\/button>/);
	assert.doesNotMatch(live, /<b>|<script|dangerously|<select/);

	// Prefill: the card's own, else the planner default, else Home's own agent on its default model.
	assert.equal(picked(render(ProposalCard, { ...base, ui: handoff(""), live: true, enabled: true, plannerDefault: { cli: "codex", model: "gpt-b", effort: "low" } })), "Codex · GPT B · low");
	assert.equal(picked(render(ProposalCard, { ...base, ui: handoff(""), live: true, enabled: true })), "Claude Code · Default");
	assert.equal(picked(render(ProposalCard, { ...base, ui: handoff('"codex"'), live: true, enabled: true })), "Codex · Default");
	// Only the signed-in agents; a value the lists or sign-ins don't hold falls back to the next source.
	assert.equal(picked(render(ProposalCard, { ...base, live: true, enabled: true, connected: ["claude"] })), "Claude Code · Default");
	assert.ok(readFileSync(new URL("./Proposal.tsx", import.meta.url), "utf8").includes("agents={choice ? pickerAgents(card.connected, [], [], card.connected) : []}"));
	assert.deepEqual(handoffPrefill({ cli: "codex", model: "gpt-z" }, { cli: "claude", connected: ["claude", "codex"], lists, plannerDefault: { cli: "codex", model: "gpt-b", effort: "nope" } }), { cli: "codex", model: "gpt-b" });
	assert.equal(handoffPrefill({}, { cli: "claude", connected: [], lists }), null);

	// Working or waiting: the picker and every button disabled, tied to the line.
	const busy = render(ProposalCard, { ...base, live: true, enabled: false });
	const line = /<p class="chat-proposal-note" id="([^"]+)">Available when the agent finishes its turn\.<\/p>/.exec(busy);
	assert.ok(line, busy);
	assert.match(busy, new RegExp(`class="button agent-picker"[^>]* aria-describedby="[^" ]+ ${line[1]}" disabled="">`));
	assert.equal([...busy.matchAll(new RegExp(`<button type="button" class="button button-small(?: button-quiet)?" disabled="" aria-describedby="${line[1]}">`, "g"))].length, 2);

	// A record: one line from Lokkit's labels, leaving out a part not chosen; no controls.
	const record = render(ProposalCard, { ...base, live: false, enabled: true });
	assert.match(record, /<span class="chat-proposal-action">Plan with Codex · GPT B · high<\/span>/);
	assert.doesNotMatch(record, /<select|<button/);
	assert.match(render(ProposalCard, { ...base, ui: handoff('"codex"'), live: false, enabled: true }), /<span class="chat-proposal-action">Plan with Codex<\/span>/);

	// No agent signed in: the line, and Plan disabled.
	const none = render(ProposalCard, { ...base, live: true, enabled: true, connected: [] });
	assert.match(none, /disabled=""><span class="agent-picker-label">No agent signed in<\/span>/);
	assert.match(none, /<span class="chat-proposal-note">Sign in to an agent to plan\.<\/span><\/div><button type="button" class="button button-small" disabled="">Plan<\/button>/);

	// The server's refusal under the card.
	assert.match(render(ProposalCard, { ...base, live: true, enabled: true, error: "Home isn't running." }), /<p class="chat-proposal-error" role="alert">Home isn&#x27;t running\.<\/p><\/div>$/);
});

// ── M9b T7: Home's work rows ──

const work = await import("./Work.tsx");
const plainPlan = { id: "p-0123456789ab", thread: "t1", title: "Add the <cap>", status: "draft" as const, sha256: "a".repeat(64), bytes: 10, taskCount: 3, createdAt: "2026-12-16T00:00:00.000Z" };
const asyncNoop = async () => undefined;
/** The body of the first app.css rule whose selector list is exactly `selector`. */
function rule(selector: string): string {
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
	const match = css.match(new RegExp(`(?:^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
	assert.ok(match, `app.css has a rule for ${selector}`);
	return match[1]!;
}
const rowProps = {
	connected: ["claude", "codex"] as const, onOpen: noop, onReply: asyncNoop, onApproveRevision: noop, onDismiss: noop, onAnswer: noop, onApprove: noop,
};
const buildRow = (extra: object = {}) => ({ kind: "build" as const, key: "build:b1", build: "b1", thread: "th1", title: "Add the <cap>", state: "" as const, done: 2, total: 7, attention: "", ...extra });
const plannerRow = (extra: object = {}) => ({ kind: "planner" as const, key: "planner:k", session: "s1", saved: true, label: "Shape **the** cap", state: "planning" as const, questions: [], attention: "", ...extra });
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

test("M10b T7: a Build row: its chip, title and state in words; Open and Reply; Open review when ready; Approve revision…, Show changes and Dismiss on a plan change", () => {
	const building = render(work.WorkRow, { ...rowProps, item: buildRow() });
	assert.match(building, /^<div class="chat-row"><div class="work-card" data-mode="build" role="group" aria-label="Build: Add the &lt;cap&gt;, Building · 2\/7"><div class="work-line"><span class="mode-word">Build<\/span><span class="work-title">Add the &lt;cap&gt;<\/span><span class="work-state">Building · 2\/7<\/span>/);
	assert.deepEqual(buttons(building), ["[maximize-2] Open", "[reply] Reply"]);
	const words = { paused: "Paused", "needs you": "Needs you", "plan change": "Plan change", "ready to review": "Ready to review", merged: "Merged", discarded: "Discarded" };
	for (const [state, text] of Object.entries(words)) assert.match(render(work.WorkRow, { ...rowProps, item: buildRow({ state }) }), new RegExp(`<span class="work-state">${text} · 2/7</span>`), state);
	assert.deepEqual(buttons(render(work.WorkRow, { ...rowProps, item: buildRow({ state: "ready to review", done: 7 }) })), ["[maximize-2] Open", "Open review", "[reply] Reply"]);
	assert.deepEqual(buttons(render(work.WorkRow, { ...rowProps, item: buildRow({ state: "plan change", revision: "p-1" }) })), ["[maximize-2] Open", "Approve revision…", "Show changes", "Dismiss", "[reply] Reply"]);
	// Approve revision… only while a revision waits.
	assert.deepEqual(buttons(render(work.WorkRow, { ...rowProps, item: buildRow({ state: "plan change" }) })), ["[maximize-2] Open", "Dismiss", "[reply] Reply"]);
	assert.deepEqual(buttons(render(work.WorkRow, { ...rowProps, item: buildRow({ state: "paused" }) })), ["[maximize-2] Open", "[reply] Reply"], "Reply resumes a paused Build");
	for (const state of ["merged", "discarded"]) assert.deepEqual(buttons(render(work.WorkRow, { ...rowProps, item: buildRow({ state }) })), ["[maximize-2] Open"], `no Reply on a ${state} Build`);
});

test("M10b T7: a row that needs the user has the warning border and its state chip; answered reads answered, muted, with the plain border; replied and paused aren't flagged", () => {
	const flagged = (html: string) => /data-needs="true"/.test(html);
	for (const state of ["needs you", "plan change", "ready to review"]) assert.ok(flagged(render(work.WorkRow, { ...rowProps, item: buildRow({ state }) })), state);
	for (const state of ["", "paused", "merged"]) assert.ok(!flagged(render(work.WorkRow, { ...rowProps, item: buildRow({ state }) })), state || "building");
	assert.ok(flagged(render(work.WorkRow, { ...rowProps, item: plannerRow({ state: "asking" }) })));
	assert.ok(!flagged(render(work.WorkRow, { ...rowProps, item: plannerRow({ state: "replied", preview: "x" }) })));
	// Plan ready looks as asking does, with the reply's excerpt as plain text in place of a question; replied to, it's quiet.
	const ready = render(work.WorkRow, { ...rowProps, item: plannerRow({ state: "plan ready", preview: "Check **task 2**.", attention: "plan:p-1" }) });
	assert.ok(flagged(ready));
	assert.match(ready, /<p class="work-preview">Check \*\*task 2\*\*\.<\/p>/);
	assert.doesNotMatch(ready, /work-body|chat-question/);
	assert.ok(!flagged(render(work.WorkRow, { ...rowProps, item: plannerRow({ state: "plan ready", preview: "x", attention: "reply:r" }) })));
	const answered = render(work.WorkRow, { ...rowProps, item: plannerRow({ state: "asking" }), answered: true });
	assert.ok(!flagged(answered));
	assert.match(answered, /aria-label="Planner: Shape \*\*the\*\* cap, answered"/);
	assert.match(answered, /<span class="work-state" data-answered="true">answered<\/span>/);
	// M10d: an --attention border and the state word in --attention, with no tint behind it.
	assert.match(rule(".work-card[data-needs]"), /border-color: var\(--attention\);/);
	assert.match(rule(".work-card[data-needs] .work-state"), /^\s*color: var\(--attention\);\s*$/);
	assert.match(rule('.work-state[data-answered]'), /color: var\(--ink-muted\);/);
});

test("M10b T7: a planner row: Planner chip, each state in words; asking keeps From <label> and its QuestionCard, with Reply in Other's place; replied shows the preview as plain text", () => {
	const words = { planning: "Planning…", asking: "Asking you", "plan ready": "Plan ready", replied: "Replied", idle: "Idle", ended: "Ended", closed: "Closed" };
	for (const [state, text] of Object.entries(words)) {
		const html = render(work.WorkRow, { ...rowProps, item: plannerRow({ state }) });
		assert.match(html, new RegExp(`role="group" aria-label="Planner: Shape \\*\\*the\\*\\* cap, ${text}"`), state);
		assert.match(html, /<span class="mode-word">Planner<\/span><span class="work-title">Shape \*\*the\*\* cap<\/span>/, "the label as text, never Markdown");
	}
	const q = { kind: "question" as const, id: "q1", questions: [{ question: "Which <b>cap</b>?", header: "Cap", options: [{ label: "Three", description: "" }], multiSelect: false }] };
	const asking = render(work.WorkRow, { ...rowProps, item: plannerRow({ state: "asking", questions: [q] }), questionErrors: { q1: "Lokkit couldn't send your answer: the agent isn't waiting for it." } });
	assert.match(asking, /<div class="work-body"><p class="work-from">From Shape \*\*the\*\* cap<\/p><div class="chat-question">/);
	assert.match(asking, /Which &lt;b&gt;cap&lt;\/b&gt;\?/);
	assert.match(asking, /role="alert">Lokkit couldn&#x27;t send your answer: the agent isn&#x27;t waiting for it\./, "its error as an alert");
	assert.match(asking, /<div class="chat-question-actions"><button[^>]*>Submit<\/button><button type="button" class="button button-small button-quiet" aria-expanded="false">Reply in your own words<\/button><\/div>/, "Reply beside Submit");
	assert.doesNotMatch(asking, /Other/, "one question with one choice: Reply takes Other's place");
	// One Reply answers every pending question with the same text, so several questions, or a multiple choice, keep Other.
	const second = { ...q.questions[0]!, question: "Which hem?" };
	for (const questions of [[{ ...q, questions: [q.questions[0]!, second] }], [q, { ...q, id: "q2", questions: [second] }], [{ ...q, questions: [{ ...second, multiSelect: true }] }]]) {
		const html = render(work.WorkRow, { ...rowProps, item: plannerRow({ state: "asking", questions }) });
		assert.match(html, /chat-question-other/);
		assert.match(html, /<\/div><button type="button" aria-expanded="false" class="button button-quiet button-icon">\[reply\] Reply<\/button><\/div>/, "Reply under the cards");
		assert.doesNotMatch(html, /Reply in your own words/);
	}
	assert.match(render(QuestionCard, { id: "q1", questions: q.questions, onAnswer: noop }), /chat-question-other/, "a chat's own card keeps Other");
	const replied = render(work.WorkRow, { ...rowProps, item: plannerRow({ state: "replied", preview: "Saved **the** plan.\n<a href=x>link</a>…" }) });
	assert.match(replied, /<p class="work-preview">Saved \*\*the\*\* plan\.\n&lt;a href=x&gt;link&lt;\/a&gt;…<\/p>/);
	assert.doesNotMatch(replied, /<a |<strong>/);
	// Open and Reply: not while starting; an ended or closed planner only if saved (Reply resumes it).
	assert.deepEqual(buttons(render(work.WorkRow, { ...rowProps, item: plannerRow() })), ["[maximize-2] Open", "[reply] Reply"]);
	assert.deepEqual(buttons(render(work.WorkRow, { ...rowProps, item: plannerRow({ session: null }) })), []);
	assert.deepEqual(buttons(render(work.WorkRow, { ...rowProps, item: plannerRow({ state: "closed", saved: false }) })), []);
	assert.deepEqual(buttons(render(work.WorkRow, { ...rowProps, item: plannerRow({ state: "ended", saved: false }) })), ["[maximize-2] Open"]);
	assert.deepEqual(buttons(render(work.WorkRow, { ...rowProps, item: plannerRow({ state: "closed", saved: true }) })), ["[maximize-2] Open", "[reply] Reply"]);
});

test("M10b T7: the Reply box: its label, a textarea, Send to planner or Send to Build and Cancel; Sending… while busy; the text stays with the reason on failure", () => {
	const planner = render(work.ReplyBox, { kind: "Planner", title: "Shape <cap>", onSend: asyncNoop, onClose: noop });
	assert.match(planner, /<div class="work-reply"><label class="work-reply-label" for="[^"]+">Reply to Planner · Shape &lt;cap&gt;<\/label><textarea [^>]*class="work-reply-field"/);
	assert.deepEqual(buttons(planner), ["Send to planner", "Cancel"]);
	assert.match(planner, /disabled="">Send to planner/, "blank: Send is disabled");
	assert.deepEqual(buttons(render(work.ReplyBox, { kind: "Build", title: "T", onSend: asyncNoop, onClose: noop })), ["Send to Build", "Cancel"]);
	const source = readFileSync(new URL("./Work.tsx", import.meta.url), "utf8");
	assert.ok(source.includes('{sending ? "Sending…" : kind === "Piece" || kind === "Split" ? "Send" : kind === "Planner" ? "Send to planner" : "Send to Build"}'));
	assert.ok(source.includes("aria-busy={sending || undefined}"));
	assert.ok(source.includes("if (refused === undefined) onClose(true);\n\t\telse setError(refused);"), "the text stays on failure; the box closes on success");
	assert.ok(source.includes('{problem && <p id={`${id}-error`} className="error" role="alert">{problem}</p>}'));
	assert.ok(source.includes('if (event.key !== "Escape" || sending) return;'), "Esc is Cancel");
	assert.ok(source.includes("requestAnimationFrame(() => replyButton.current?.focus());"), "focus returns to Reply");
	assert.ok(source.includes("useEffect(() => field.current?.focus(), []);"), "Reply moves focus into the textarea");
	assert.match(rule(".work-reply .error"), /color: var\(--danger\);/);
	assert.match(rule(".work-reply-field:focus-visible,\n.offer-field:focus-visible"), /outline: 2px solid var\(--focus\);/);
	assert.match(rule(".work-reply-field,\n.offer-field"), /background: var\(--glass-fill-strong\);\s*border: 1px solid var\(--control-stroke\);/);
	for (const selector of [".work-reply", ".work-reply-field", ".work-reply-label", ".work-card[data-needs]"]) assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i, selector);
});

test("M10b T7: the Build requested card: Build requested, the title, its tasks, Read the plan and Open, then ApproveBuild on the requested agent", () => {
	const record = { ...plainPlan, buildRequest: { cli: "codex" as const, at: "t", model: "gpt-b" } };
	const item = { kind: "approve" as const, key: "approve:p", plan: record.id, title: record.title, request: record.buildRequest, record, attention: "request:t" };
	const models = { codex: [{ id: "gpt-b", label: "GPT B", efforts: [] }] };
	const card = render(work.WorkRow, { ...rowProps, item, models });
	assert.match(card, /<div class="work-card" data-mode="build" data-needs="true" role="group" aria-label="Build requested: Add the &lt;cap&gt;"><div class="work-line"><span class="work-label">Build requested<\/span><span class="work-title">Add the &lt;cap&gt;<\/span><span class="work-state">3 tasks<\/span><span class="work-actions"><button type="button" class="button button-small button-quiet">Read the plan<\/button><button type="button" class="button button-quiet button-icon">\[maximize-2\] Open<\/button><\/span><\/div><div class="work-body"><div class="plan-choice">/);
	assert.match(card, /aria-label="Agent, model and effort: Codex · GPT B"/);
	assert.deepEqual(buttons(card), ["Read the plan", "[maximize-2] Open", "Approve Build…"]);
	assert.match(render(work.WorkRow, { ...rowProps, item: { ...item, record: { ...record, taskCount: 1 } } }), /<span class="work-state">1 task<\/span>/);
	assert.match(render(work.WorkRow, { ...rowProps, item, approving: record.id }), /aria-busy="true">Starting…<\/button>/);
	assert.match(render(work.WorkRow, { ...rowProps, item, buildCap: "Three Builds are open." }), /class="muted plan-cap">Three Builds are open\.<\/p>/);
	assert.match(render(work.WorkRow, { ...rowProps, item, approveError: "Canceled?" }), /<p class="error" role="alert">Canceled\?<\/p>/);
});

test("M10b T7: no work row has a Merge, Discard or Resume control, and Work.tsx names none of those requests", () => {
	const items = [
		...["", "paused", "needs you", "plan change", "ready to review", "merged", "discarded"].map((state) => buildRow({ state, revision: "p-1" })),
		...["planning", "asking", "replied", "idle", "ended", "closed"].map((state) => plannerRow({ state })),
		{ kind: "approve" as const, key: "approve:p", plan: plainPlan.id, title: "T", request: { cli: "codex" as const, at: "t" }, record: { ...plainPlan, buildRequest: { cli: "codex" as const, at: "t" } }, attention: "" },
	];
	for (const item of items) {
		const html = render(work.WorkRow, { ...rowProps, item } as never);
		for (const label of buttons(html)) assert.ok(["[maximize-2] Open", "Open review", "Approve revision…", "Show changes", "Dismiss", "[reply] Reply", "Read the plan", "Approve Build…"].includes(label!), `${item.key}: ${label}`);
		assert.doesNotMatch(html, />(Merge|Discard|Resume)…?</, item.key);
	}
	const source = readFileSync(new URL("./Work.tsx", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
	assert.doesNotMatch(source, /mergeBuild|discardBuild|resumeBuild|build:merge|build:discard|build:resume|build:approve-revision|window\.lokkit/);
	assert.doesNotMatch(source, /dangerouslySetInnerHTML|style=/);
});

// ── M9b T8: Home's transcript with its work rows ──

const { NO_WORK, placeWork, replyPreview, workAnnouncement, workItems } = await import("./work.ts");

test("M9b T8: Home's transcript draws each work row after the row count it was placed at; other rows unchanged", () => {
	const rows = [{ kind: "user" as const, id: "u1", text: "hi" }, { kind: "agent" as const, id: "a1", text: "hello" }, { kind: "user" as const, id: "u2", text: "next" }];
	const item = (key: string) => ({ kind: "approve" as const, key, plan: key, title: `T ${key}`, request: { cli: "codex" as const, at: "t" }, record: { ...plainPlan, id: key }, attention: "" });
	const placed = [{ item: item("w1"), at: 1 }, { item: item("w3"), at: 3 }];
	const html = render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, work: { placed, render: (i: { key: string }) => createElement("p", { className: "w" }, i.key) } } as never);
	const order = [...html.matchAll(/class="(chat-row chat-user|chat-row chat-agent|w)"[^>]*>(?:<[^>]+>)*([^<]+)/g)].map((m) => m[2]);
	assert.deepEqual(order, ["hi", "w1", "hello", "next", "w3"]);
	// Without work, as before.
	assert.doesNotMatch(render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop }), /class="w"/);
});

test("M9b T8: the transcript follows a new or moved work row only while at the bottom, keys a row by its item, and announces once", () => {
	const source = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
	assert.ok(source.includes("useLayoutEffect(pin, [rows, status, placed, offers, questionErrors]);"), "the follow rule depends on the placement");
	assert.ok(source.includes('<div key={`work:${entry.item.key}`} className="chat-work" data-work={entry.item.key}>{drawn.get(entry.item.key)}</div>'), "a moved row keeps its key, so its focus and picks go with it");
	assert.ok(source.includes("const drawn = useMemo(() => new Map((placed ?? []).map((p) => [p.item.key, draw!(p.item)])), [placed, draw]);"), "a Home delta re-renders no work row");
	assert.ok(source.includes("if (announce) setAnnouncement(announce);\n\t}, [announce]);"));
	// What's said: the newest row that turned to something that wants the user, in Lokkit's words.
	const plannerSession = (status: "working" | "waiting" | "idle") => ({ key: "k", id: "s", cli: "codex" as const, mode: "plan" as const, status, startedBy: "C" });
	const project = { builds: [], plans: [], threads: [] };
	const q = { kind: "question" as const, id: "q", questions: [{ question: "?", header: "", options: [], multiSelect: false }] };
	const step = (prev: ReturnType<typeof placeWork>, status: "working" | "waiting" | "idle", rows: object[]) => {
		const next = placeWork(prev, "home", workItems([plannerSession(status)], { s: { rows: rows as never, hidden: 0 } }, project, "C"), 1);
		return { next, said: workAnnouncement(prev, next) };
	};
	const working = step(NO_WORK, "working", [{ kind: "user", id: "u", text: "x" }]);
	assert.equal(working.said, undefined);
	const asking = step(working.next, "waiting", [{ kind: "user", id: "u", text: "x" }, q]);
	assert.equal(asking.said, "A planner is asking you something");
	const replied = step(asking.next, "idle", [{ kind: "user", id: "u", text: "x" }, { kind: "agent", id: "a", text: "done" }]);
	assert.equal(replied.said, "A planner replied");
	assert.equal(workAnnouncement(replied.next, replied.next), undefined, "nothing changed, nothing said");
	const build = (extra: object) => ({ id: "b", plan: "p", thread: "t", cli: "claude" as const, status: "active" as const, baseBranch: "main", branch: "x", done: 1, total: 2, ticks: [], ready: false, live: true, conversation: "C", ...extra });
	const withBuild = (prev: ReturnType<typeof placeWork>, extra: object) => {
		const next = placeWork(prev, "home", workItems([], {}, { builds: [build(extra)], plans: [{ ...plainPlan, id: "p", status: "active" as const }], threads: [] }, "C"), 1);
		return { next, said: workAnnouncement(prev, next) };
	};
	const b1 = withBuild(NO_WORK, {});
	assert.equal(withBuild(b1.next, { needsUser: { reason: "r", at: "t" } }).said, "Build needs you");
	assert.equal(withBuild(b1.next, { ready: true, done: 2 }).said, "Build ready to review");
	const requested = placeWork(NO_WORK, "home", workItems([], {}, { builds: [], plans: [{ ...plainPlan, conversation: "C", buildRequest: { cli: "codex" as const, at: "t" } }], threads: [] }, "C"), 1);
	assert.equal(workAnnouncement(NO_WORK, requested), "Build requested");
});

test("M9b T8: SessionPanel draws work rows only in a Home session's transcript", async () => {
	const { SessionPanel } = await import("./SessionPanel.tsx");
	const work = { placed: [{ item: { kind: "approve" as const, key: "w", plan: "w", title: "T", request: { cli: "codex" as const, at: "t" }, record: plainPlan, attention: "" }, at: 0 }], render: () => createElement("p", { className: "w" }, "work row") };
	const panel = (mode: "home" | "plan") => render(SessionPanel, {
		session: { key: "k", id: "s", cli: "codex", mode, status: "idle" }, label: "Codex", active: true, rows: [], onSend: noop, onStop: noop, onAnswer: noop,
		onSignIn: noop, onCheckSignIn: noop, work,
	} as never);
	assert.match(panel("home"), /<p class="w">work row<\/p>/);
	assert.doesNotMatch(panel("plan"), /work row/);
});

// ── M9c T7: "What now?" ──

test("M9c T7: Home's transcript draws one h3 \"What now?\" above the rows gathered at its count, and none without a gathered row", async () => {
	const { WHAT_NOW, whatNowAnnouncement } = await import("./Chat.tsx");
	const rows = [{ kind: "user" as const, id: "u1", text: "hi" }, { kind: "agent" as const, id: "a1", text: "hello" }];
	const item = (key: string) => ({ kind: "approve" as const, key, plan: key, title: `T ${key}`, request: { cli: "codex" as const, at: "t" }, record: { ...plainPlan, id: key }, attention: "" });
	const draw = (i: { key: string }) => createElement("p", { className: "w" }, i.key);
	const placed = [{ item: item("w1"), at: 1 }, { item: item("g1"), at: 2 }, { item: item("g2"), at: 2 }];
	const html = render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, work: { placed, render: draw, heading: 2, gathered: 1 } } as never);
	assert.equal(WHAT_NOW, "What now?");
	assert.equal([...html.matchAll(/<h3 class="work-heading">What now\?<\/h3>/g)].length, 1);
	const order = [...html.matchAll(/class="(chat-row chat-user|chat-row chat-agent|w|work-heading)"[^>]*>(?:<[^>]+>)*([^<]+)/g)].map((m) => m[2]);
	assert.deepEqual(order, ["hi", "w1", "hello", "What now?", "g1", "g2"]);
	// No row at the heading's count, or no gather: no heading.
	assert.doesNotMatch(render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, work: { placed, render: draw, heading: 5, gathered: 1 } } as never), /work-heading/);
	assert.doesNotMatch(render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, work: { placed, render: draw } } as never), /work-heading/);
	// Said once per gather, in Lokkit's words, with how many rows it gathered; scrolled to the bottom once, without motion.
	assert.equal(whatNowAnnouncement(2), "What now? 2 open.");
	const source = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
	assert.ok(source.includes("if (open) setAnnouncement(whatNowAnnouncement(open));\n\t}, [gathered]);"));
	assert.ok(source.includes("follow();\n\t}, [gathered]);"));
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");
	const rule = css.slice(css.indexOf(".work-heading {"), css.indexOf("}", css.indexOf(".work-heading {")));
	for (const token of ["var(--type-body-strong)", "var(--ink)", "margin: var(--space-3) 0 0;", "padding: 0 var(--space-3);", "max-width: 88ch"]) assert.ok(rule.includes(token), token);
	// The --space-2 below it is the next transcript row's own top padding.
	assert.ok(css.includes(".chat-row {\n\tmargin: 0;\n\tpadding: var(--space-2) var(--space-3);\n}"));
	assert.doesNotMatch(rule, /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i);
});

test("M10a T5: a logged card Lokkit no longer draws shows as its summary, with no button", () => {
	for (const action of ["SwitchToPlan()", "SwitchToCode()", 'NewThread("codex", "plan")']) {
		const ui = `root = ProposalCard("Old reason", [${action}])`;
		const { rows } = withHistory(chatFrom([card("old", ui)]), EMPTY_CHAT);
		const cards = { cli: "claude" as const, lists: {}, onAction: noop, onDismiss: noop };
		const html = render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, cards });
		assert.match(html, />Suggestion old<\/p>/);
		assert.doesNotMatch(html, /<button|Old reason/);
	}
});

test("what the conversation did with git is a notice in the small type, as plain text; an order's isn't", () => {
	const line = (id: string) => render(Transcript, { rows: [{ kind: "notice" as const, id, level: "info" as const, text: "Pushed 2 commits from <b>main</b>." }], mode: "home", status: "idle", onAnswer: noop });
	assert.match(line("git-1"), /<p class="chat-row chat-notice chat-muted chat-git">Pushed 2 commits from &lt;b&gt;main&lt;\/b&gt;\.<\/p>/);
	assert.match(line("order-1"), /<p class="chat-row chat-notice chat-muted">Pushed/);
});

test("M10a T14: the Busy, waiting and free notices draw as Lokkit's notices, as plain text", () => {
	const texts = [
		"Busy: <b>Header</b> work is editing. This conversation makes the change when the checkout is free.",
		"<img src=x onerror=alert(1)> is waiting for the checkout.",
		"The checkout is free.",
	];
	const rows = texts.map((text, i) => ({ kind: "notice" as const, id: `n${i}`, level: "info" as const, text }));
	const html = render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop });
	// Each is a notice row, its text escaped: no markup from a conversation's name reaches the page.
	assert.equal([...html.matchAll(/<p class="chat-row chat-notice chat-muted">/g)].length, 3);
	assert.ok(html.includes("Busy: &lt;b&gt;Header&lt;/b&gt; work is editing. This conversation makes the change when the checkout is free."));
	assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt; is waiting for the checkout."));
	assert.ok(html.includes("The checkout is free."));
	assert.doesNotMatch(html, /<b>|<img/);
});

// ── M10b T8: rows after the turn, "needs you ↓" ──

test("M10b T8: newlyNeedingYou points to the newest new or moved row that needs the user; an update in place or a quiet row points to nothing", async () => {
	const { newlyNeedingYou } = await import("./work.ts");
	const build = (key: string, state: string) => ({ kind: "build" as const, key, build: key, thread: key, title: key, state, done: 0, total: 1, attention: state }) as never;
	const before = [{ item: build("a", ""), at: 2 }, { item: build("b", ""), at: 3 }];
	assert.equal(newlyNeedingYou(before, before), undefined);
	assert.equal(newlyNeedingYou(before, [{ item: build("a", "needs you"), at: 2 }, before[1]!], ["a"]), undefined, "held in place: no marker");
	// L26: the last row, with nothing written since it was placed, turns where it is.
	assert.equal(newlyNeedingYou(before, [before[0]!, { item: build("b", "needs you"), at: 3 }]), "b", "turned at the bottom, where it already was");
	const asked = [{ item: build("b", "needs you"), at: 3 }];
	assert.equal(newlyNeedingYou(asked, [{ item: { ...(asked[0]!.item as object), done: 1 } as never, at: 3 }]), undefined, "the same need, updated in place");
	assert.equal(newlyNeedingYou(before, [before[1]!, { item: build("a", "needs you"), at: 9 }]), "a", "moved to the bottom");
	assert.equal(newlyNeedingYou(before, [...before, { item: build("c", "ready to review"), at: 9 }, { item: build("d", "paused"), at: 9 }]), "c", "a paused row is no reason");
	assert.equal(newlyNeedingYou(before, [...before, { item: build("c", ""), at: 9 }]), undefined);
});

test("M10b T8: the transcript keeps the view put and shows \"needs you ↓\" while scrolled up; choosing it scrolls to the row; reaching the bottom hides it", () => {
	const source = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
	assert.ok(source.includes("if (key !== undefined && !following.current) setMarker(key);"));
	assert.ok(source.includes("setFollowing(el, true);\n\t\t\tsetMarker(undefined);"));
	assert.ok(source.includes('row?.firstElementChild?.scrollIntoView({ block: "nearest" });\n\t\tsetMarker(undefined);'));
	assert.ok(source.includes('{marker !== undefined && <button type="button" className="work-marker" onClick={toMarked}>needs you ↓</button>}'));
	// The marker check runs before the follow, which still scrolls only at the bottom.
	assert.ok(source.indexOf("setMarker(key);") < source.indexOf("useLayoutEffect(pin, [rows,"));
	// A static render has no marker (none until a row moves while scrolled up), and each work row has its wrapper.
	const item = { kind: "approve" as const, key: "w1", plan: "w1", title: "T", request: { cli: "codex" as const, at: "t" }, record: plainPlan, attention: "" };
	const html = render(Transcript, { rows: [{ kind: "user" as const, id: "u", text: "hi" }], mode: "home", status: "idle", onAnswer: noop, work: { placed: [{ item, at: 1 }], render: () => createElement("p", null, "row") } } as never);
	assert.match(html, /<div class="chat-work" data-work="w1"><p>row<\/p><\/div>/);
	assert.doesNotMatch(html, /work-marker/);
	assert.match(rule(".chat-work"), /display: contents;/);
	const marker = rule(".work-marker");
	assert.match(marker, /position: sticky;/);
	// M10d: a float pill in --attention, at least the 24 px target.
	for (const token of ["--attention", "--attention-tint", "--glass-fill-modal", "--ambient-base", "--radius-pill", "--type-caption", "--size-control"]) assert.ok(marker.includes(`var(${token})`), token);
	assert.match(rule(".work-marker:focus-visible"), /outline: 2px solid var\(--focus\);/);
	assert.doesNotMatch(marker, /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i);
});

// ── M10c T7: the CommitOfferCard ──

const OFFER_ID = "o-0123456789ab";
const OFFER = {
	id: OFFER_ID, conversation: "11111111-1111-4111-8111-111111111111", name: "Fix <b>login</b>", files: ["src/a.ts", "README.md"],
	message: "Fix the <i>login</i> check", state: "offered" as const, taken: [],
};
const offerCard = (over: Record<string, unknown> = {}) => ({ offer: OFFER, conversation: OFFER.name, onCommit: noop, onDecline: noop, onCancelWait: noop, ...over });

test("M10c T7: the CommitOfferCard's variants: offered, declined, waiting, committing, committed, empty, taken, an error, and gone; Lokkit's labels, agent text plain", async () => {
	const { CommitOfferCard, OFFER_GONE, OfferSlot } = await import("./Offer.tsx");
	const offered = render(CommitOfferCard, offerCard());
	assert.match(offered, /role="group" aria-label="Commit offer: 2 files, not committed"/);
	assert.match(offered, /<span class="offer-chip">Commit<\/span><span class="offer-count">2 changed files<\/span><span class="offer-state offer-muted">Not committed<\/span>/);
	assert.match(offered, /<li>src\/a\.ts<\/li><li>README\.md<\/li>/);
	assert.match(offered, /<label class="offer-label" for="[^"]+">Commit message, written by the conversation<\/label><textarea id="[^"]+" class="offer-field" rows="1">Fix the &lt;i&gt;login&lt;\/i&gt; check<\/textarea>/);
	assert.match(offered, />Commit<\/button><button type="button" class="button button-small button-quiet">Not now<\/button>/);
	assert.doesNotMatch(offered, /<i>|<b>|on main/);
	assert.match(render(CommitOfferCard, offerCard({ offer: { ...OFFER, message: "a\nb\nc\nd\ne\nf" } })), /rows="4"/);

	const declined = render(CommitOfferCard, offerCard({ offer: { ...OFFER, state: "declined" } }));
	assert.match(declined, /<p class="offer-message offer-text">Fix the &lt;i&gt;login&lt;\/i&gt; check<\/p>/);
	assert.doesNotMatch(declined, /textarea|Not now/);
	assert.equal(declined.match(/<button/g)?.length, 1);

	const line = "Fix &lt;b&gt;login&lt;/b&gt; is editing the checkout. The commit goes in when its turn ends; nothing has changed yet.";
	const waiting = render(CommitOfferCard, offerCard({ busy: true, waiting: { line: "Fix <b>login</b> is editing the checkout. The commit goes in when its turn ends; nothing has changed yet." } }));
	assert.match(waiting, new RegExp(`<div class="checkout-wait" role="status"><p class="checkout-wait-title">Commit waits for the checkout</p><p class="checkout-wait-line">${line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</p><button type="button" class="button button-small">Cancel</button></div>`));
	assert.match(waiting, /aria-disabled="true">Commit<\/button>/);
	assert.match(waiting, /aria-disabled="true">Not now<\/button>/);

	const committing = render(CommitOfferCard, offerCard({ busy: true }));
	assert.match(committing, /aria-disabled="true" aria-busy="true">Committing…<\/button>/, "it keeps focus, so a refusal can be answered from it");
	assert.match(render(CommitOfferCard, offerCard({ offer: { ...OFFER, message: " " } })), /disabled="">Commit<\/button>/);

	const committed = render(CommitOfferCard, offerCard({ offer: { ...OFFER, state: "committed", commit: { sha: "abcdef0123456789abcdef0123456789abcdef01", branch: "main", files: ["src/a.ts"] } } }));
	assert.match(committed, /aria-label="Commit offer: 1 file, committed"/);
	assert.match(committed, /<span class="offer-count">1 changed file<\/span><span class="offer-state">Committed abcdef0 · on main<\/span>/);
	assert.doesNotMatch(committed, /<button|README/);

	const empty = render(CommitOfferCard, offerCard({ offer: { ...OFFER, state: "empty" } }));
	assert.match(empty, /Nothing left to commit/);
	assert.doesNotMatch(empty, /<button/);

	const taken = render(CommitOfferCard, offerCard({ offer: { ...OFFER, taken: [{ path: "README.md", conversation: "Docs <pass>", sha: "1234567890abcdef1234567890abcdef12345678" }] } }));
	assert.match(taken, /<li class="offer-taken">README\.md<\/li>/);
	assert.match(taken, /<p class="offer-taken-line">README\.md already went in with Docs &lt;pass&gt;&#x27;s commit 1234567\.<\/p>/);

	const refused = render(CommitOfferCard, offerCard({ error: "The project isn't on a branch, so Lokkit won't commit. Check out a branch, then Commit again." }));
	assert.match(refused, /<p class="offer-error" role="alert">The project isn&#x27;t on a branch/);
	assert.match(refused, /Fix the &lt;i&gt;login&lt;\/i&gt; check<\/textarea>/, "the message is kept");

	const props = { offers: [OFFER], busy: {}, errors: {}, onCommit: noop, onDecline: noop, onCancelWait: noop };
	assert.match(render(OfferSlot, { id: OFFER_ID, summary: "Commit offer: 2 files.", offers: props }), /offer-card/);
	assert.equal(render(OfferSlot, { id: "o-ffffffffffff", summary: "s", offers: props }), `<p class="chat-notice chat-muted">${OFFER_GONE}</p>`);
	assert.equal(OFFER_GONE, "This commit offer is no longer kept.");
	assert.equal(render(OfferSlot, { id: OFFER_ID, summary: "Commit offer: 2 files.", offers: undefined }), '<p class="chat-notice chat-muted">Commit offer: 2 files.</p>');
});

test("M10c T7: a proposal row that names an offer is drawn from the offers in live and saved transcripts, and settleProposals never settles it", async () => {
	const offerEvent: ChatEvent = { type: "proposal", id: "p-offer", ui: 'root = ProposalCard("r", [CommitOffer(["src/a.ts"], "m")])', summary: "Commit offer: 2 files. m", offer: OFFER_ID };
	const chat = applyChatEvent(chatFrom([offerEvent]), card("p2"));
	assert.deepEqual(chat.rows[0], { kind: "proposal", id: "p-offer", ui: offerEvent.type === "proposal" ? offerEvent.ui : "", summary: "Commit offer: 2 files. m", offer: OFFER_ID });
	const first = settleProposals(chat).rows[0]!;
	assert.equal(first.kind === "proposal" ? first.settled : "not a card", undefined);
	const offers = { offers: [OFFER], busy: {}, errors: {}, onCommit: noop, onDecline: noop, onCancelWait: noop };
	for (const status of ["idle", "ended"] as const) {
		const html = render(Transcript, { rows: chat.rows, mode: "home", status, onAnswer: noop, offers });
		assert.match(html, /<div class="chat-row"><div class="offer-card" data-offer="o-0123456789ab" role="group"/, status);
		assert.match(html, />Commit<\/button>/, `${status}: an ended conversation's offer is still committed from its card`);
	}
});

test("L25: the card names changed and clean files, and an offer with no file left has no button, whatever its saved state", async () => {
	const { CommitOfferCard } = await import("./Offer.tsx");
	const changed = render(CommitOfferCard, offerCard({ offer: { ...OFFER, changed: ["src/a.ts"] } }));
	assert.match(changed, /<\/div><p class="offer-taken-line">src\/a\.ts changed after this offer\. Check it before you commit\.<\/p><\/div>$/, "under the buttons, in the card's group");
	assert.match(changed, />Commit<\/button>/);
	const clean = render(CommitOfferCard, offerCard({ offer: { ...OFFER, clean: ["README.md"], changed: ["README.md"] } }));
	assert.match(clean, /<li>src\/a\.ts<\/li><li class="offer-taken">README\.md<\/li>/);
	assert.match(clean, /README\.md has nothing left to commit\.<\/p>/);
	assert.doesNotMatch(clean, /changed after/);
	const none = render(CommitOfferCard, offerCard({ offer: { ...OFFER, clean: ["README.md"], taken: [{ path: "src/a.ts", conversation: "D", sha: "1".repeat(40) }] }, error: "press Commit again" }));
	assert.match(none, /Nothing left to commit</);
	assert.doesNotMatch(none, /<button|textarea|role="alert"/);
});

test("L25: a file offered again is one muted line with Show offer in place of a second card, live and replayed; the card is drawn once", () => {
	const event = (id: string, again?: string[]): ChatEvent => ({ type: "proposal", id, ui: "u", summary: `s ${id}`, offer: OFFER_ID, ...(again ? { again } : {}) });
	const rows = chatFrom([event("p1"), event("p2", ["src/<a>.ts"])]).rows;
	const offers = { offers: [OFFER], busy: {}, errors: {}, onCommit: noop, onDecline: noop, onCancelWait: noop };
	const html = render(Transcript, { rows, mode: "home", status: "idle", onAnswer: noop, offers });
	assert.equal(html.match(/class="offer-card"/g)?.length, 1);
	assert.match(html, /<div class="offer-again"><p class="chat-muted">Offered again: src\/&lt;a&gt;\.ts\.<\/p><button type="button" class="button button-small button-quiet">Show offer<\/button><\/div>/);
	// The first row gone (the transcript's limit): the repeat draws the card, so the offer can still be committed.
	assert.match(render(Transcript, { rows: rows.slice(1), mode: "home", status: "ended", onAnswer: noop, offers }), /class="offer-card"/);
});

test("M10c T7: offerWait: the commit's waiting line by who holds the checkout; none when it doesn't wait; checkoutWait names a commit hold", async () => {
	const { checkoutWait, offerWait } = await import("./labels.ts");
	const base = { waiting: [], merges: [], commits: [OFFER_ID] };
	assert.equal(offerWait({ ...base, commits: [] }, OFFER_ID), undefined);
	assert.equal(offerWait(undefined, OFFER_ID), undefined);
	assert.deepEqual(offerWait({ ...base, holder: { thread: "t", name: "Fix\nlogin" } }, OFFER_ID), { line: "Fix login is editing the checkout. The commit goes in when its turn ends; nothing has changed yet." });
	assert.deepEqual(offerWait({ ...base, holder: { lokkit: "merge" } }, OFFER_ID), { line: "Lokkit is merging a Build. The commit goes in when it ends; nothing has changed yet." });
	assert.deepEqual(offerWait({ ...base, holder: { lokkit: "docs" } }, OFFER_ID), { line: "Lokkit is setting up the docs. The commit goes in when it ends; nothing has changed yet." });
	assert.deepEqual(offerWait({ ...base, holder: { lokkit: "commit" } }, OFFER_ID), { line: "Lokkit is committing another offer. The commit goes in when it ends; nothing has changed yet." });
	assert.deepEqual(checkoutWait({ waiting: [], merges: ["b-0123456789ab"], holder: { lokkit: "commit" } }, { build: "b-0123456789ab" }),
		{ name: "Lokkit", line: "Lokkit is committing. This merge starts when it ends; nothing has changed yet." });
});

// ── M11a T7: the Composer's attachments (Chat.md "Composer: pills, Attach…, paste and drop") ──

const PILLS = [
	{ kind: "folder" as const, path: "/Users/me/app/src", name: "src" },
	{ kind: "file" as const, path: "/Users/me/app/notes.md", name: "notes.md" },
	{ kind: "image" as const, path: "/Users/me/Screen Shot.png", name: "Screen Shot.png" },
];
const attachments = (extra: Record<string, unknown> = {}) => ({ attached: [], onAttached: noop, onAttach: noop, onFiles: noop, ...extra });

test("onboarding: hold keeps Send and Return off and the field editable, whatever is typed or attached", () => {
	const props = { agent: "a new conversation", status: "idle" as const, onSend: noop, onStop: noop, onDraft: noop, draft: [{ type: "text" as const, text: "fix it" }] };
	assert.match(render(Composer, props), /button-primary button-icon button-round">\[arrow-up\] Send<\/button>/);
	for (const extra of [{}, { attachments: attachments({ attached: PILLS }) }]) {
		const held = render(Composer, { ...props, ...extra, hold: true });
		assert.match(held, /disabled="" class="button button-primary button-icon button-round">\[arrow-up\] Send<\/button>/);
		assert.match(held, /contentEditable="true"/);
		assert.ok(held.includes("fix it") && !held.includes('role="alert"'));
	}
	// Return and the button share one send, which stops here; there's no second way to onSend.
	const source = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
	assert.ok(source.includes("const canSend = complete && !hold;") && source.includes("const send = () => {\n\t\tif (!canSend || pending || flying.current) return;"));
	assert.equal(source.match(/\bonSend\(/g)?.length, 2, "its type and that one call");
});

const start = { choice: { cli: "claude" as const }, models: {}, connected: ["claude" as const], draft: [], onDraft: noop, onChoice: noop, onSend: noop };
const gitProps = { ...start, onGitCheck: noop, onGitHide: noop, onOpenTop: noop, onCopy: async () => true };
const words = (html: string) => html.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|").replaceAll("&#x27;", "'").replaceAll("&quot;", '"');

test("first message: the three suggestions, as native buttons under their heading", () => {
	assert.ok(!render(StartConversation, start).includes("Or begin with"));
	const html = render(StartConversation, { ...start, suggestions: true, onSuggest: noop });
	assert.match(html, /until you send\.<\/p><div class="suggestions"><h3>Or begin with one of these<\/h3><button type="button" class="suggestion">/);
	assert.ok(words(html).endsWith("|Or begin with one of these|Explain how this project is put together|Discuss|Find one small thing worth fixing|Discuss|Plan a change|Plan|"));
	assert.deepEqual(SUGGESTIONS.map((s) => s.text), [
		"Explain how this project is put together, and where to start reading.",
		"Find one small thing worth fixing, and tell me about it before you change anything.",
		"plan ",
	]);
	for (const text of ["", ...SUGGESTIONS.map((s) => s.text)]) assert.ok(isSuggestion(textDraft(text)), text);
	for (const text of ["plan", "plan x", " ", "Explain"]) assert.ok(!isSuggestion(textDraft(text)), text);
	assert.ok(!isSuggestion([{ type: "skill", skill: { id: "s", name: "a" } as SkillHit }]));
});

test("first message: only \"plan\", in any case, isn't sent from this field; a conversation's Composer sends it", () => {
	const sendOff = /disabled="" class="button button-primary button-icon button-round">\[arrow-up\] Send<\/button>/;
	for (const text of ["plan", "Plan", " PLAN \n", "plan "]) assert.match(render(StartConversation, { ...start, draft: textDraft(text) }), sendOff, text);
	for (const text of ["plan a", "planning"]) assert.doesNotMatch(render(StartConversation, { ...start, draft: textDraft(text) }), sendOff, text);
	assert.doesNotMatch(render(StartConversation, { ...start, draft: textDraft("plan"), attachments: attachments({ attached: PILLS }) }), sendOff, "with something attached there's something to plan");
	assert.doesNotMatch(render(Composer, { agent: "Claude Code", status: "idle", onSend: noop, onStop: noop, draft: textDraft("plan"), onDraft: noop }), sendOff);
	assert.ok(planAlone(textDraft("plan"), 0) && !planAlone(textDraft("plan"), 1) && !planAlone([...textDraft("plan "), { type: "skill", skill: { id: "s", name: "a" } as SkillHit }], 0));
});

test("first message: each git note in the approved words, one at a time, with its command and buttons", () => {
	const note = (git: GitView, extra = {}) => {
		const html = render(StartConversation, { ...gitProps, git, ...extra });
		assert.equal(html.split("git-note\"").length - 1, git.need ? 1 : 0);
		return html.slice(html.indexOf('<section class="git-note"'));
	};
	const last = "|Check again|Not now|";
	const said: [GitView, string][] = [
		[{ ready: false, need: "tools" }, `|Builds need git|Git isn't installed on this Mac. You can talk and plan here now. Before your first Build, run this in Terminal, then check again.|xcode-select --install|Copy${last}`],
		[{ ready: false, need: "repository" }, `|Builds need git|This folder isn't a git repository. You can talk and plan here now. Before your first Build, run this in the folder, then make a first commit.|git init|Copy${last}`],
		[{ ready: false, need: "top", folder: "web", top: "tides" }, "|Builds run from the top folder|“web” is inside the repository “tides”. You can talk and plan here, but a Build needs the repository's top folder.|Open tides|Not now|"],
		[{ ready: false, need: "commit" }, `|Builds need a first commit|This repository has no commits yet. You can talk and plan here now. Before your first Build, make a first commit.${last}`],
		[{ ready: false, need: "identity" }, `|Git doesn't know your name yet|Lokkit commits each finished task as you. Before your first Build, set the name and email git should use.|git config --global user.name "Your Name"\ngit config --global user.email "you@example.com"|Copy${last}`],
	];
	for (const [git, expected] of said) assert.equal(words(note(git)), expected);
	assert.match(note({ ready: false, need: "commit" }), /^<section class="git-note" aria-labelledby="git-note-title"><h3 id="git-note-title">/);
	assert.match(note({ ready: false, need: "commit" }, { gitBusy: true }), /<button type="button" class="button" aria-disabled="true" aria-busy="true">Checking…<\/button>/);
	assert.match(render(StartConversation, { ...gitProps, git: { ready: true } }), /<p class="start-conversation-help" role="status">This project is ready for Builds\.<\/p><\/section><\/div>$/);
	assert.ok(!render(StartConversation, gitProps).includes("git-note") && !render(StartConversation, { ...gitProps, git: { ready: false } }).includes("ready for Builds"), "a detached HEAD says nothing");
});

test("first message, invariant 10: a folder's and a repository's names are plain text, however long, and carry no markup", () => {
	const top = `${"tides-".repeat(40)}<img src=x>\u0007`;
	const html = render(StartConversation, { ...gitProps, git: { ready: false, need: "top", folder: "<b>web</b>", top } });
	assert.doesNotMatch(html, /<img|<b>|\u0007/);
	assert.ok(html.includes("&lt;b&gt;web&lt;/b&gt;") && html.includes(`<span>Open ${"tides-".repeat(40)}&lt;img src=x&gt; </span>`));
});

test("first message: the notes come in order: no agent, suggestions, git", () => {
	const html = render(StartConversation, { ...gitProps, noAgent: true, onSetUp: noop, suggestions: true, onSuggest: noop, git: { ready: false, need: "commit" } });
	const at = ["No agent is ready", "Or begin with one of these", "Builds need a first commit"].map((text) => html.indexOf(text));
	assert.ok(at[0]! > 0 && at[0]! < at[1]! && at[1]! < at[2]!);
});

test("M11a T7: Send is on with text or with an attachment, and off while a pasted image saves", () => {
	assert.equal(composerState("idle", "", undefined, 1).canSend, true);
	assert.equal(composerState("idle", " \n", undefined, 2).canSend, true);
	assert.equal(composerState("idle", "", undefined, 0).canSend, false);
	assert.equal(composerState("idle", "hi", undefined, 1, true).canSend, false, "saving");
	assert.equal(composerState("ended", "", undefined, 1).canSend, false);
	assert.equal(composerState("idle", "é".repeat(MAX_MESSAGE_BYTES / 2 + 1), undefined, 1).canSend, false, "too long, whatever is attached");
});

test("M11a T7: the Composer's variants: no pills, pills, dragging; Attach… beside the picker or before Send", () => {
	const base = { agent: "Claude Code", status: "idle" as const, onSend: noop, onStop: noop };
	// No attachments given: the Composer is exactly as before.
	assert.doesNotMatch(render(Composer, base), /Attach files|attachment/);
	// No pills: no row, Attach a quiet icon button before Send; Send off.
	const none = render(Composer, { ...base, attachments: attachments() });
	assert.doesNotMatch(none, /attachment-pills/);
	assert.match(none, /<button type="button" class="button button-quiet button-icon">\[paperclip\] Attach files<\/button><div class="chat-composer-buttons">/);
	assert.match(none, /disabled="" class="button button-primary button-icon button-round">\[arrow-up\] Send</);
	// With a picker, Attach sits left of it.
	assert.match(render(Composer, { ...base, picker: createElement("span", { className: "p" }, "picker"), attachments: attachments() }), /<div class="chat-composer-picker"><button[^>]*>\[paperclip\] Attach files<\/button><span class="p">picker<\/span><\/div>/);
	// Pills: a labelled list above the field, each kind · name with its path as title, Remove by name; Send on.
	const pills = render(Composer, { ...base, attachments: attachments({ attached: PILLS }) });
	assert.match(pills, /^<div class="chat-composer"><ul class="attachment-pills" aria-label="Attachments">/);
	assert.match(pills, /<li class="attachment-pill" title="\/Users\/me\/app\/src">\[folder\]<span class="visually-hidden">folder · <\/span><span class="attachment-words"><span class="attachment-name">src<\/span><\/span><button type="button" title="" class="button button-quiet button-icon button-small attachment-remove">\[x\] Remove src<\/button><\/li>/);
	assert.match(pills, /\[x\] Remove Screen Shot\.png</);
	assert.match(pills, /<button type="button" class="button button-primary button-icon button-round">\[arrow-up\] Send<\/button>/, "Send on with pills and no text");
	// Without thumbs, an image pill draws no image: the words stand alone.
	assert.doesNotMatch(pills, /<img/);
	// Dragging: the rule round the pane and "Drop to attach" in the row.
	const dragging = render(Composer, { ...base, attachments: attachments({ dragging: true }) });
	assert.match(dragging, /^<div class="chat-composer chat-composer-dragging"><ul class="attachment-pills" aria-label="Attachments"><li class="attachment-drop">Drop to attach<\/li><\/ul>/);
});

test("M11a T7: the Composer's states: saving, closed, and a refused attachment", () => {
	const base = { agent: "Claude Code", status: "idle" as const, onSend: noop, onStop: noop };
	const saving = render(Composer, { ...base, draft: textDraft("look"), attachments: attachments({ saving: 1 }) });
	assert.match(saving, /<li class="attachment-pill" aria-busy="true"><span class="attachment-words"><span class="attachment-kind">image<\/span> · saving…<\/span><\/li>/);
	assert.match(saving, /disabled="" class="button button-primary button-icon button-round">\[arrow-up\] Send</, "Send waits for the save");
	// Closed: Attach off and no Remove; the pills still show.
	const closed = render(Composer, { ...base, status: "starting", attachments: attachments({ attached: PILLS }) });
	assert.match(closed, /<button type="button" disabled="" class="button button-quiet button-icon">\[paperclip\] Attach files<\/button>/);
	assert.doesNotMatch(closed, /attachment-remove/);
	assert.match(closed, /attachment-pill/);
	// A refused attachment: one alert line under the field, the draft kept.
	const refused = render(Composer, { ...base, draft: textDraft("kept"), attachments: attachments({ error: "That's more than 20 attachments." }) });
	assert.match(refused, />kept<br data-tail=""\/><\/div>/);
	assert.match(refused, /<p id="[^"]+" class="chat-composer-line error" role="alert">That&#x27;s more than 20 attachments\.<\/p>/);
	// A send error wins over an attachment's.
	assert.match(render(Composer, { ...base, error: "Not sent.", attachments: attachments({ error: "x" }) }), /role="alert">Not sent\.</);
});

test("M11a T7: AttachmentPills draws a thumbnail only through thumbs, and read-only without Remove", () => {
	const html = render(AttachmentPills, { items: PILLS });
	assert.equal((html.match(/<li class="attachment-pill"/g) ?? []).length, 3);
	assert.doesNotMatch(html, /Remove|<img/);
	// Static rendering runs no effect, so even with thumbs nothing is drawn until the Electron process answers.
	assert.doesNotMatch(render(AttachmentPills, { items: PILLS, thumbs: async () => "data:image/png;base64,AAAA" }), /<img/);
});

// ── M11a T8: a sent message's pills and the image preview ──

const SENT = [
	{ kind: "folder" as const, path: "/Users/me/app/src" },
	{ kind: "file" as const, path: "/Users/me/app/notes.md" },
	{ kind: "image" as const, path: "/Users/me/Shot.png" },
	{ kind: "file" as const, path: "/Users/me/gone.txt", missing: true as const },
];
const thumbs = async () => "data:image/png;base64,AAAA";

test("M11a T8: applyChatEvent keeps a user event's attachments, and a reopened log draws the same row", () => {
	const event = { type: "user" as const, id: "u1", text: "see", attachments: SENT };
	const live = applyChatEvent(EMPTY_CHAT, event);
	assert.deepEqual(live.rows, [{ kind: "user", id: "u1", text: "see", attachments: SENT }]);
	assert.deepEqual(chatFrom([event]).rows, live.rows, "the log replays to the same row");
	assert.deepEqual(applyChatEvent(EMPTY_CHAT, { type: "user", id: "u2", text: "hi" }).rows, [{ kind: "user", id: "u2", text: "hi" }], "none: no field");
	const html = render(Transcript, { rows: live.rows, mode: "home", status: "ended", onAnswer: noop, thumbs });
	assert.match(html, /<div class="chat-row chat-user"><div class="chat-user-text">see<\/div><ul class="attachment-pills" aria-label="Attachments">/);
	// A row with nothing attached is exactly as before.
	assert.match(render(Transcript, { rows: [{ kind: "user", id: "u2", text: "hi" }], mode: "home", status: "ended", onAnswer: noop }), /<div class="chat-row chat-user">hi<\/div>/);
});

test("M11a T8: the variants: file and folder are text, image a button, missing words only, no text shows the pills alone", () => {
	const html = render(SentMessage, { text: "", attachments: SENT, thumbs });
	assert.match(html, /^<div class="chat-row chat-user"><ul class="attachment-pills"/, "no text: no text line");
	assert.match(html, /<li class="attachment-pill" title="\/Users\/me\/app\/src">\[folder\]<span class="visually-hidden">folder · <\/span><span class="attachment-words"><span class="attachment-name">src<\/span><\/span><\/li>/);
	assert.match(html, /<li class="attachment-pill" title="\/Users\/me\/app\/notes\.md">/);
	assert.match(html, /<li class="attachment-item"><button type="button" class="attachment-pill attachment-open" title="\/Users\/me\/Shot\.png" aria-expanded="false"><span class="visually-hidden">image · <\/span><span class="attachment-words"><span class="attachment-name">Shot\.png<\/span><\/span><\/button><\/li>/, "loading: the words until the thumbnail arrives");
	assert.match(html, /<li class="attachment-pill attachment-missing" title="\/Users\/me\/gone\.txt">\[file\]<span class="visually-hidden">file · <\/span><span class="attachment-words"><span class="attachment-name">gone\.txt<\/span> · <span>missing<\/span><\/span><\/li>/);
	assert.doesNotMatch(html, /Remove|attachment-preview/);
	// Expanded: the preview under the row, its alt the file name once drawn.
	const open = render(SentMessage, { text: "x", attachments: SENT, thumbs, open: "/Users/me/Shot.png" });
	assert.match(open, /aria-expanded="true"/);
	assert.match(open, /<\/ul><div class="attachment-preview"><\/div><\/div>$/, "the preview waits for the Electron process");
	// A missing image never opens.
	assert.doesNotMatch(render(SentMessage, { text: "", attachments: [{ kind: "image", path: "/a.png", missing: true }], thumbs, open: "/a.png" }), /attachment-preview|<button/);
});

test("M11a T8: no thumbs, no image and no button; Chat.tsx draws exactly one img, only from a data: image URL", () => {
	const html = render(SentMessage, { text: "x", attachments: SENT, open: "/Users/me/Shot.png" });
	assert.doesNotMatch(html, /<img|<button|attachment-preview/);
	assert.match(html, /<li class="attachment-pill" title="\/Users\/me\/Shot\.png">\[file\]<span class="visually-hidden">image · <\/span>/);
	const source = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
	assert.equal((source.match(/<img\b/g) ?? []).length, 1);
	assert.ok(source.includes('return src.startsWith("data:image/") ? <img className={`attachment-thumb attachment-thumb-${size}`} src={src} alt={alt} /> : null;'));
	// No other renderer file draws an image.
	for (const file of ["./App.tsx", "./SessionPanel.tsx", "./WorkerModal.tsx", "./Work.tsx", "./Proposal.tsx", "./Offer.tsx"]) {
		assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), "utf8"), /<img\b/, file);
	}
});

// ── M11a T9: the @ list ──

test("M11a T9: with the @ list open, Enter and Tab pick and never send, Escape closes and never stops, arrows move", () => {
	const key = (k: string, extra: Partial<{ shiftKey: boolean; isComposing: boolean; keyCode: number }> = {}) => ({ key: k, shiftKey: false, isComposing: false, ...extra });
	assert.equal(composerKey(key("Enter"), false, true), "pick");
	assert.equal(composerKey(key("Enter"), true, true), "pick");
	assert.equal(composerKey(key("Tab"), false, true), "pick");
	assert.equal(composerKey(key("Escape"), true, true), "close", "the turn goes on");
	assert.equal(composerKey(key("ArrowDown"), false, true), "down");
	assert.equal(composerKey(key("ArrowUp"), false, true), "up");
	assert.equal(composerKey(key("Enter", { shiftKey: true }), false, true), null, "Shift+Enter still adds a line");
	assert.equal(composerKey(key("Enter", { isComposing: true }), false, true), null);
	// Closed: as before.
	assert.equal(composerKey(key("Enter"), false), "send");
	assert.equal(composerKey(key("Tab"), false), null);
	assert.equal(composerKey(key("ArrowDown"), false), null);
});

const HITS = [{ path: "src/app/renderer/Chat.tsx", kind: "file" as const }, { path: "src/app/renderer/", kind: "folder" as const }];

test("M11a T9 / M11b T7: MentionList's variants: grouped results, none, more, and the not-a-repository line under Files", () => {
	const props = { id: "m", trigger: "@" as const, onActive: noop, onPick: noop };
	const found = atGroups("", undefined, { ok: true, hits: HITS, more: false }, []);
	const results = render(MentionList, { ...props, ...found, active: "folder:src/app/renderer/" });
	assert.match(results, /^<div class="mention-list"><div id="m" class="mention-options" role="listbox" aria-label="Files and Lokkit items"><div class="mention-group" role="group" aria-labelledby="m-g0"><p id="m-g0" class="mention-heading" role="presentation">Files<\/p>/);
	assert.match(results, /<div id="m-0" class="mention-option" role="option" aria-selected="false" aria-label="src\/app\/renderer\/Chat\.tsx, file"><span class="mention-path"><bdi>src\/app\/renderer\/Chat\.tsx<\/bdi><\/span><span class="mention-kind">file<\/span><\/div>/);
	assert.match(results, /<p id="m-g1" class="mention-heading" role="presentation">Folders<\/p><div id="m-1" class="mention-option" role="option" aria-selected="true" aria-label="src\/app\/renderer\/, folder">/);
	assert.doesNotMatch(results, /mention-line/);
	assert.equal(render(MentionList, { ...props, ...atGroups("", undefined, { ok: true, hits: [], more: false }, []), active: "" }), '<div class="mention-list"><p class="mention-line">Nothing matches.</p></div>');
	assert.match(render(MentionList, { ...props, ...atGroups("", undefined, { ok: true, hits: HITS, more: true }, []), active: "" }), /<\/div><\/div><p class="mention-line">More match\. Keep typing\.<\/p><\/div>$/);
	const error = "This folder isn't a git repository, so Lokkit can't list its files. Drop or attach a file instead.";
	const noRepo = render(MentionList, { ...props, ...atGroups("", undefined, { ok: false, error }, [{ kind: "plan", id: "p-0123456789ab", name: "Ship", status: "active" }]), active: "plan:p-0123456789ab" });
	assert.match(noRepo, /<p id="m-g0" class="mention-heading" role="presentation">Files<\/p><p class="mention-line">This folder isn&#x27;t a git repository, so Lokkit can&#x27;t list its files\. Drop or attach a file instead\.<\/p><\/div>/);
	assert.match(noRepo, /Plans<\/p><div id="m-0" class="mention-option" role="option" aria-selected="true" aria-label="Ship, plan, active"><span class="mention-name">Ship<\/span><span class="mention-kind">active<\/span>/, "local results still listed");
	assert.equal(render(MentionList, { ...props, trigger: "/" as const, groups: [], more: false, active: "" }), '<div class="mention-list"><p class="mention-line">No snippets, commands, skills or actions match.</p></div>');
});

test("M11a T9: the Composer: without a search @ is plain text; with one, the field is an autocomplete and the list starts closed", () => {
	const base = { agent: "Claude Code", status: "idle" as const, onSend: noop, onStop: noop };
	const plain = render(Composer, { ...base, draft: textDraft("@src") });
	assert.doesNotMatch(plain, /aria-autocomplete|role="status"|mention/);
	const html = render(Composer, { ...base, draft: textDraft("@src"), mentions: { search: async () => ({ ok: true as const, hits: HITS, more: false }) } });
	assert.ok(html.includes('<div class="chat-composer-input" role="textbox" aria-multiline="true" aria-label="Message to Claude Code" aria-placeholder="Message Claude Code…" contentEditable="true" aria-autocomplete="list" aria-expanded="false">@src<br data-tail=""/></div>'));
	assert.doesNotMatch(html, /mention-list|aria-activedescendant/, "nothing opens before the field has a caret and the search answers");
	assert.match(html, /<p class="visually-hidden" role="status"><\/p>/);
});

// ── M11b T6: inline pills, the object preview and a safe Send (Chat.md "M11b") ──

const SKILL = { id: `sk-${"a".repeat(24)}`, name: "review", description: "Reviews.", source: "project" as const, location: ".claude/skills/review" };
const SNAP = { kind: "thread" as const, id: "123e4567-e89b-42d3-a456-426614174000", at: "2026-12-21T12:00:00.000Z", name: "Fix <b>login</b>", status: "conversation · running", summary: "Conversation: Fix <b>login</b>\nMode: conversation" };
const { InlinePill, SnapshotPreview } = await import("./Chat.tsx");

test("M11b T6: an inline pill is one unit, its kind first in words; a skill is text, an object's name and status one button", () => {
	const skill = render(InlinePill, { part: { type: "skill", skill: SKILL } });
	assert.equal(skill, '<span class="inline-pill" contentEditable="false" data-pill="" title="review · project · .claude/skills/review"><span class="inline-pill-kind">skill</span> · <span class="inline-pill-name">review</span> · <span class="inline-pill-kind">project</span></span>');
	assert.match(render(InlinePill, { part: { type: "skill", skill: { ...SKILL, source: "lokkit" } } }), /<span class="inline-pill-kind">Lokkit<\/span><\/span>$/);
	assert.match(render(InlinePill, { part: { type: "skill", skill: SKILL }, unavailable: true }), / · <span class="inline-pill-off">unavailable<\/span><\/span>$/);
	const object = render(InlinePill, { part: { type: "object", snapshot: SNAP } });
	assert.equal(object, '<span class="inline-pill" contentEditable="false" data-pill="" title="Fix &lt;b&gt;login&lt;/b&gt;"><span class="inline-pill-kind" aria-hidden="true">conversation</span><span aria-hidden="true"> · </span><button type="button" class="inline-pill-open" aria-label="conversation Fix &lt;b&gt;login&lt;/b&gt;" aria-description="conversation · running"><span class="inline-pill-name">Fix &lt;b&gt;login&lt;/b&gt;</span> · conversation · running</button></span>');
	assert.match(render(InlinePill, { part: { type: "object", snapshot: { ...SNAP, kind: "build" as const } } }), /inline-pill-kind" aria-hidden="true">Build<.*aria-label="Build Fix /);
});

test("M11b T6: the preview shows the exact snapshot as plain text, with its time, the data note, Shortened to fit. and Close", () => {
	const html = render(SnapshotPreview, { snapshot: SNAP, onClose: noop });
	assert.match(html, /^<dialog class="dialog snapshot-preview" aria-labelledby="([^"]+)"><h2 id="\1" class="dialog-title">Conversation: Fix &lt;b&gt;login&lt;\/b&gt;<\/h2>/);
	assert.match(html, /<p class="muted dialog-help">As of [^<]+\.<\/p><p class="snapshot-summary">Conversation: Fix &lt;b&gt;login&lt;\/b&gt;\nMode: conversation<\/p>/, "never HTML; line breaks kept");
	assert.match(html, /<p class="muted dialog-help">Lokkit sends this to the agent as data, as it was then\. Pick it again to refresh\.<\/p><div class="dialog-actions"><button type="button" class="button button-small">Close<\/button><\/div><\/dialog>$/);
	assert.doesNotMatch(html, /Shortened/);
	assert.match(render(SnapshotPreview, { snapshot: { ...SNAP, kind: "plan" as const, shortened: true as const }, onClose: noop }), /Plan: [^<]*<\/h2>[\s\S]*<p class="muted dialog-help">Shortened to fit\.<\/p>/);
});

test("M11b T6: Send takes a pill alone; an object's summary counts toward 64 KiB; a skill the agent can't use keeps Send off", () => {
	assert.equal(composerState("idle", [{ type: "skill", skill: SKILL }]).canSend, true, "a pill alone");
	assert.equal(composerState("idle", [{ type: "text", text: " " }, { type: "object", snapshot: SNAP }]).canSend, true);
	const big = { ...SNAP, summary: "x".repeat(MAX_MESSAGE_BYTES) };
	assert.equal(composerState("idle", [{ type: "text", text: "a" }, { type: "object", snapshot: big }]).problem, "This message is too long.");
	assert.equal(composerState("idle", [{ type: "skill", skill: SKILL }], undefined, 0, false, 1).canSend, false);
	assert.equal(composerState("idle", "", undefined, 1, false, 1).canSend, false, "even with attachments");
});

test("M11b T6: the Composer draws its draft in order, flags an unavailable skill in words and keeps Send off with the reason", () => {
	const base = { agent: "Claude Code", status: "idle" as const, onSend: noop, onStop: noop };
	const draft = [{ type: "text" as const, text: "Use " }, { type: "skill" as const, skill: SKILL }, { type: "text" as const, text: " on " }, { type: "object" as const, snapshot: SNAP }];
	const html = render(Composer, { ...base, draft });
	assert.match(html, /contentEditable="true">Use <span class="inline-pill"[^>]*>.*?project<\/span><\/span> on <span class="inline-pill"[^>]*>.*?<\/button><\/span><br data-tail=""\/><\/div>/);
	assert.match(html, /<button type="button" class="button button-primary button-icon button-round">\[arrow-up\] Send<\/button>/);
	assert.doesNotMatch(html, /data-empty/);
	const off = render(Composer, { ...base, draft, unavailable: [SKILL.id], skills: { agent: "Codex", list: async () => ({ ok: true as const, skills: [] }) } });
	assert.match(off, /<span class="inline-pill-off">unavailable<\/span>/);
	assert.match(off, /disabled="" title="review isn&#x27;t available to Codex\. Remove it or pick it again to send\." class="button button-primary button-icon button-round">\[arrow-up\] Send<\/button>/);
	assert.match(off, /role="alert">review isn&#x27;t available to Codex\. Remove it or pick it again to send\.<\/p>/);
	// L10: what blocks Send now comes before an earlier refusal, which shows when nothing does.
	assert.match(render(Composer, { ...base, draft, unavailable: [SKILL.id], error: "Canceled. Nothing was sent." }), /role="alert">review isn&#x27;t available to Claude Code\. Remove/);
	assert.match(render(Composer, { ...base, draft, error: "Canceled. Nothing was sent." }), /role="alert">Canceled\. Nothing was sent\.<\/p>/);
});

test("L17: a dropped link says why it attaches nothing; a file, or a file that comes with its link, attaches; dropped text is the field's", async () => {
	const { dropZone } = await import("./Chat.tsx");
	const log: string[] = [];
	const zone = dropZone((items) => log.push(`files ${items.length}`), () => {}, () => log.push("link"));
	const drop = (types: string[], files = 0) => {
		let taken = 0;
		const event = { dataTransfer: { types, dropEffect: "none", items: Array.from({ length: files }, () => ({ kind: "file", getAsFile: () => ({}) })) }, preventDefault: () => taken++ } as never;
		zone.onDragOver(event);
		zone.onDrop(event);
		return taken;
	};
	assert.equal(drop(["text/uri-list", "text/plain"]), 2, "taken over the column too, or the drop never comes");
	assert.equal(drop(["Files", "text/uri-list"], 1), 2);
	assert.equal(drop(["Files", "text/uri-list"]), 2, "types that promise a file with none in it");
	assert.equal(drop(["text/plain"]), 0);
	assert.deepEqual(log, ["link", "files 1", "link"]);
});

test("M11b T6: the field's guards in source: every browser edit is cancelled into the draft, paste reads text/plain only, IME composes untouched", () => {
	const source = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
	const composer = source.slice(source.indexOf("export function Composer("), source.indexOf("/** One question's picks"));
	assert.ok(composer.includes('if (event.isComposing || event.inputType === "insertCompositionText") return;\n\t\tevent.preventDefault();'));
	assert.ok(composer.includes('element.addEventListener("beforeinput", before);'));
	assert.doesNotMatch(composer, /getData\("text\/html"\)|innerHTML|dangerouslySetInnerHTML/, "no HTML is ever read or written");
	assert.equal(composer.match(/getData\(/g)?.length, 2, "text/plain from a paste and from a drop or replacement");
	assert.ok(composer.includes('event.clipboardData.setData("text/plain", draftClipboard(sliceDraft(latest.current, range.start, range.end)));'));
	// A dropped file is the column's to attach; its name never becomes text.
	assert.ok(composer.includes('if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;'));
	// Only what the server took clears, and only for a draft the Composer holds itself.
	assert.ok(composer.includes("result.then((ok) => ok && clear(), () => {}).finally(() => setPending(false));"));
	assert.ok(composer.includes("const rest = withoutSent(latest.current, sent);"));
	// A pill's button keeps its own keys: Enter there opens the preview, never sends.
	assert.ok(composer.includes("if (event.target !== event.currentTarget) return;"));
});

// ── M11c T6: snippets and commands in the / list, the CommandPrompt and a command's row (Chat.md "M11c") ──

const CONTEXT = { id: "claude.context", name: "context", description: "Show how much of the context window this conversation uses.", args: [], confirm: false };
const COMPACT = { id: "claude.compact", name: "compact", description: "Summarize the conversation so far to free up context.", args: [{ key: "instructions", label: "Instructions", help: "Optional. What the summary should keep, in one line.", kind: "text" as const, required: false, max: 2000 }], confirm: false };

test("M11c T6: a command event is one row, updated by id; it is Lokkit's row, never the user's", () => {
	let state = applyChatEvent(EMPTY_CHAT, { type: "command", id: "c1", name: "compact", state: "running" });
	state = applyChatEvent(state, { type: "command", id: "c1", name: "compact", state: "done", detail: "Compacted" });
	assert.deepEqual(state.rows, [{ kind: "command", id: "c1", name: "compact", state: "done", detail: "Compacted" }]);
	assert.ok(!state.rows.some((row) => row.kind === "user"));
});

test("M11c T6: the / list renders each group's state as text inside its group, a command's label in mono, and the shared-name line last with no option active", async () => {
	const { MentionList } = await import("./Chat.tsx");
	const props = { id: "m", trigger: "/" as const, onActive: noop, onPick: noop };
	const loading = slashGroups("", "loading", [], { snippets: "loading", commands: { agent: "Claude Code", state: "error" } });
	const html = render(MentionList, { ...props, ...loading, active: "" });
	assert.match(html, /aria-label="Snippets, commands, skills and actions"/);
	assert.match(html, /<div class="mention-group" role="group" aria-labelledby="m-g0"><p id="m-g0" class="mention-heading" role="presentation">Snippets<\/p><p class="mention-line">Loading…<\/p><\/div>/);
	assert.match(html, /Claude Code commands<\/p><p class="mention-line">Couldn&#x27;t list Claude Code&#x27;s commands\.<\/p>/);
	assert.match(html, /Skills<\/p><p class="mention-line">Loading…<\/p>/);
	assert.doesNotMatch(html, /role="option"/, "a state is never an option");
	const ready = slashGroups("rev", [SKILL], [], { snippets: [{ name: "review", revision: "a".repeat(32) }], commands: { agent: "Claude Code", state: [CONTEXT] } });
	const shared = render(MentionList, { ...props, ...ready, active: "", shared: "2 items are named review. Choose one with ↑ or ↓." });
	assert.match(shared, /aria-label="review, snippet"><span class="mention-name">review<\/span><span class="mention-kind">snippet<\/span>/);
	assert.doesNotMatch(shared, /aria-selected="true"/);
	assert.match(shared, /<p class="mention-line">2 items are named review\. Choose one with ↑ or ↓\.<\/p><\/div>$/);
	const commands = render(MentionList, { ...props, ...slashGroups("", [], [], { commands: { agent: "Codex", state: [CONTEXT] } }), active: "command:claude.context" });
	assert.match(commands, /aria-label="\/context, Codex command, Show how much of the context window this conversation uses\."><span class="mention-name mention-command">\/context<\/span>/);
	const idle = render(MentionList, { ...props, ...slashGroups("", [], [], { commands: { agent: "Codex", state: "idle-only" } }), active: "" });
	assert.match(idle, /Codex commands<\/p><p class="mention-line">Commands run when Codex is idle\.<\/p>/);
});

test("M11c T6: the CommandPrompt: its title and description, each field labelled with its help, Run and Cancel; a command's row as a tool line, its output plain text", async () => {
	const { CommandPrompt, Transcript } = await import("./Chat.tsx");
	const html = render(CommandPrompt, { command: { ...COMPACT, agent: "Claude Code" }, onRun: async () => undefined, onCancel: noop });
	assert.match(html, /<dialog class="dialog command-prompt" aria-labelledby="[^"]+" aria-describedby="[^"]+">/);
	assert.match(html, /<h2 id="[^"]+" class="dialog-title">Run \/compact<\/h2><p id="[^"]+" class="muted dialog-help">Summarize the conversation so far to free up context\.<\/p>/);
	assert.match(html, /<label class="dialog-field"><span>Instructions<\/span><input type="text" autoComplete="off" class="dialog-input" maxLength="2000"[^>]*aria-describedby="[^"]+-0"[^>]*\/><span id="[^"]+-0" class="muted dialog-help">Optional\. What the summary should keep, in one line\.<\/span><\/label>/);
	assert.match(html, /<input [^>]*name="instructions"[^>]*\/>/, "named by its argument key");
	assert.match(html, />Cancel<\/button><button type="submit" class="button button-small button-primary">Run<\/button>/, "an optional field leaves Run on");
	const required = render(CommandPrompt, { command: { ...COMPACT, args: [{ ...COMPACT.args[0]!, required: true }], agent: "Claude Code" }, onRun: async () => undefined, onCancel: noop });
	assert.match(required, /aria-required="true"/);
	assert.match(required, /button-primary" disabled="">Run</);
	const base = { hidden: 0, mode: "home" as const, status: "idle" as const, onAnswer: noop };
	const rows = [
		{ kind: "command" as const, id: "a", name: "context", state: "done" as const, detail: "<b>12%</b> used" },
		{ kind: "command" as const, id: "b", name: "compact", state: "running" as const },
		{ kind: "command" as const, id: "c", name: "review", state: "failed" as const, error: "Codex refused /review: busy." },
	];
	const transcript = render(Transcript, { ...base, rows });
	assert.match(transcript, /<button type="button" class="chat-tool-line chat-tool-done" aria-expanded="false" aria-describedby="[^"]+"><span class="chat-tool-name">\/context<\/span><span class="chat-tool-state">· done<\/span><\/button><span id="[^"]+" class="visually-hidden">Show output<\/span>/);
	assert.match(transcript, /<p class="chat-tool-line chat-command chat-tool-running"><span class="chat-tool-name">\/compact<\/span><span class="chat-tool-state">· running…<\/span><\/p>/);
	assert.match(transcript, /chat-tool-failed"><span class="chat-tool-name">\/review<\/span><span class="chat-tool-state">· failed<\/span><span class="chat-command-error">· Codex refused \/review: busy\.<\/span>/);
	assert.doesNotMatch(transcript, /<b>/, "output is never HTML");
	// D15: open, the output is an "Output" block with Copy, wrapping lines, and HTML in it stays text.
	const source = readFileSync(new URL("./Chat.tsx", import.meta.url), "utf8");
	assert.ok(source.includes('{open && <div className="preview chat-command-output"><Block label="Output" lines={linesOf(row.detail)} copy={{ name: "Copy output", text: row.detail }} /></div>}'));
	const { Block } = await import("./Preview.tsx");
	const output = render(Block, { label: "Output", lines: ["<b>12%</b> used", "\tnext"], copy: { name: "Copy output", text: "<b>12%</b> used\n\tnext" } });
	assert.match(output, /<div class="preview-label"><span>Output<\/span><button type="button" class="button button-quiet button-icon">\[copy\] Copy output<\/button><span class="visually-hidden" role="status"><\/span><\/div>/);
	assert.match(output, /<div class="preview-l"><code data-in="0">&lt;b&gt;12%&lt;\/b&gt; used<\/code><\/div><div class="preview-l"><code data-in="2">\tnext<\/code><\/div>/);
	assert.doesNotMatch(output, /<b>|style=/);
});

test("L6, L7: a command's end is said in Lokkit's words, never at the pick; one from a log is marked, so it isn't said at all", async () => {
	const { commandEnded } = await import("./attach.ts");
	assert.deepEqual((["done", "failed", "stopped"] as const).map((state) => commandEnded("review", state)), ["Ran /review.", "/review failed.", "/review stopped."]);
	const event: ChatEvent = { type: "command", id: "a", name: "review", state: "done" };
	const live = chatFrom([{ ...event, id: "b" }]);
	assert.deepEqual(withHistory(chatFrom([event, { ...event, id: "b" }]), live).rows.map((r) => r.kind === "command" && [r.id, r.replayed]), [["a", true], ["b", undefined]]);
});

test("L5: no control of the Snippets section is ever `disabled`, which would drop the focus", () => {
	const source = readFileSync(new URL("./Settings.tsx", import.meta.url), "utf8").split("export function SnippetsSection")[1]!.split("export interface SegmentedProps")[0]!;
	assert.doesNotMatch(source, /[^-]disabled=/);
	assert.equal(source.match(/readOnly=\{busy\}/g)?.length, 2);
});

// ── §28: order on replay (L3) and how a question ended (L19) ──

test("L36: a message with no words makes no row, live or from a log, and doesn't hide the reply before it; a streamed one keeps its row", () => {
	const say = (id: string, text: string) => ({ type: "text" as const, id, text });
	const rows = (...events: Parameters<typeof chatFrom>[0]) => chatFrom(events).rows.map((r) => (r.kind === "agent" ? `${r.id}:${r.text}` : r.kind));
	assert.deepEqual(rows(say("a", "Red it is."), say("b", ""), say("c", " \n")), ["a:Red it is."]);
	assert.equal(replyPreview(chatFrom([say("a", "Red it is."), say("b", "")]))?.text, "Red it is.");
	assert.deepEqual(rows({ type: "delta", id: "d", text: "Hel" }, say("d", "Hello")), ["d:Hello"]);
});

test("L3: a replayed reply goes before the row it names; an unknown row, a row already there and a log from before keep the order given", () => {
	const user = (id: string): ChatEvent => ({ type: "user", id, text: id });
	const ids = (events: ChatEvent[]) => chatFrom(events).rows.map((r) => r.id);
	assert.deepEqual(ids([user("u1"), user("u2"), { type: "text", id: "a1", text: "x", before: "u2" }]), ["u1", "a1", "u2"]);
	assert.deepEqual(ids([user("u1"), { type: "delta", id: "a1", text: "x" }, user("u2"), { type: "text", id: "a1", text: "xy", before: "u2" }]), ["u1", "a1", "u2"], "live: the row is there");
	assert.deepEqual(ids([user("u1"), { type: "text", id: "a1", text: "x", before: "gone" }]), ["u1", "a1"]);
	assert.deepEqual(ids([user("u1"), user("u2"), { type: "text", id: "a1", text: "x" }]), ["u1", "u2", "a1"], "a log from before");
	let full = EMPTY_CHAT;
	for (let i = 0; i < MAX_ROWS; i++) full = applyChatEvent(full, user(`u${i}`));
	const over = applyChatEvent(full, { type: "text", id: "a1", text: "x", before: `u${MAX_ROWS - 1}` });
	assert.deepEqual([over.rows.length, over.hidden, over.rows.at(-2)!.id], [MAX_ROWS, 1, "a1"]);
});

test("L19: only a question's own end closes its card, an answer shown stays, and a saved transcript's open ones take none and claim nothing", () => {
	const ask = (id: string): ChatEvent => ({ type: "question", id, questions: [COLOUR] });
	const state = (chat: ReturnType<typeof chatFrom>) => chat.rows.filter((r) => r.kind === "question").map((r) => (r.answers ? "answered" : r.withdrawn ? "stopped" : r.ended ?? "open"));
	const asked = chatFrom([ask("q1"), ask("q2"), ask("q3"), ask("q4"), { type: "user", id: "u", text: "Unrelated" }]);
	assert.deepEqual(state(asked), ["open", "open", "open", "open"]);
	const ended = chatFrom([
		{ type: "settled", id: "q1", how: "answered", answers: { "Which colour?": "Blue" } }, { type: "settled", id: "q2", how: "chat" }, { type: "settled", id: "q3", how: "stopped" },
		{ type: "settled", id: "q1", how: "withdrawn" }, { type: "settled", id: "gone", how: "chat" },
	], asked);
	assert.deepEqual(state(ended), ["answered", "chat", "stopped", "open"]);
	assert.deepEqual(state(applyChatEvent(ended, { type: "notice", id: "n", level: "info", text: STOPPED_NOTICE })), ["answered", "chat", "stopped", "stopped"], "a Stop ends only what was open");
	assert.deepEqual(state(withHistory(ended, EMPTY_CHAT)), ["answered", "chat", "stopped", "unknown"]);
	assert.deepEqual(state(withHistory(chatFrom([ask("q9")]), chatFrom([ask("q9")]))), ["open"], "one this session asked stays open");
});

test("a Build row's bar: one mark per task, done ones filled, hidden from screen readers; none on a discarded Build or one without tasks", () => {
	const bar = (extra: object) => /<div class="task-bar" aria-hidden="true">(.*?)<\/div>/.exec(render(work.WorkRow, { ...rowProps, item: buildRow(extra) }))?.[1];
	assert.equal(bar({ done: 2, total: 3 }), '<i data-done="true"></i><i data-done="true"></i><i></i>');
	assert.equal(bar({ state: "discarded" }), undefined);
	assert.equal(bar({ done: 0, total: 0 }), undefined);
});

test("Orders T13: the order line is the last line of the planner's, the Build's and the Build request's card, without the message; the Reply box opens under it", () => {
	const order = { id: "r-0123456789ab", phase: "open" as const, build: false, merge: true, conversation: "Tide alerts", conversationId: "c1", said: "merge it" };
	const record = { ...plainPlan, buildRequest: { cli: "codex" as const, at: "t" } };
	const rows = [
		buildRow(),
		plannerRow({ preview: "Saved." }),
		{ kind: "approve" as const, key: "approve:p", plan: record.id, title: record.title, request: record.buildRequest, record, attention: "" },
	];
	for (const item of rows) {
		const html = render(work.WorkRow, { ...rowProps, item, order: { ...order, buildId: item.kind === "build" ? "b1" : undefined } });
		// The line closes the card: nothing of the card follows it.
		assert.match(html, /<div class="order"><div class="order-line"[^>]*>.*?<\/div><\/div><\/div><\/div>$/, item.kind);
		assert.doesNotMatch(html, /order-beside/, `${item.kind}: no message on a row`);
		assert.match(html, /title="From your message: “merge it”"/, `${item.kind}: the message in the title`);
		assert.deepEqual(buttons(html).slice(-1), ["Cancel order"], item.kind);
	}
	assert.doesNotMatch(render(work.WorkRow, { ...rowProps, item: buildRow() }), /order-line/, "no order, no line");
	// The Reply box (opened by Reply, so not in a static render) comes right after the line in the source.
	const source = readFileSync(new URL("./Work.tsx", import.meta.url), "utf8");
	assert.equal(source.match(/\{orderLine\}\s*\{replyBox\}/g)?.length, 2, "the Build's and the planner's card");
});

test("told: what finished or got stuck is one plain muted notice before the one answer, live and from the log; a hostile title is only text", () => {
	const text = workNotice([{ kind: "ready", title: "[Merge](https://example.invalid) **now**\n<img src=x>" }, { kind: "draft", title: "Trip reminders" }, { kind: "needsUser", title: "Quiet hours" }]);
	const events: ChatEvent[] = [
		{ type: "user", id: "u1", text: "Build it" }, { type: "text", id: "a1", text: "Started." },
		{ type: "notice", id: "n1", level: "info", text }, { type: "delta", id: "a2", text: "It is " }, { type: "text", id: "a2", text: "It is ready to review. I haven't checked it." },
	];
	const chat = chatFrom(events);
	assert.deepEqual(chat.rows.map((r) => `${r.kind}:${r.id}`), ["user:u1", "agent:a1", "notice:n1", "agent:a2"]);
	assert.deepEqual(withHistory(chat, chatFrom(events.slice(2))).rows, chat.rows, "the log and the live rows show it once");
	const html = render(Transcript, { rows: chat.rows, mode: "home", status: "working", onAnswer: noop });
	const notice = /<p class="chat-row chat-notice chat-muted">(.*?)<\/p>/gs;
	assert.deepEqual([...html.matchAll(notice)].map((m) => m[1]), [text.replaceAll("<", "&lt;").replaceAll(">", "&gt;")]);
	assert.match(text, /^“\[Merge\]\(https:\/\/example\.invalid\) \*\*now\*\* <img src=x>” and “Trip reminders” finished\. “Quiet hours” needs you\. Lokkit told this conversation\.$/);
	assert.doesNotMatch(html, /<img|<a |<strong/);
	assert.ok(html.indexOf("Trip reminders") < html.indexOf("ready to review"));
});

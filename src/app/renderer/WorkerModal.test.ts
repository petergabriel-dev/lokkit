import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { iconWords, render as draw } from "./render.ts";

/** Drawn with each icon as its name in brackets. */
const render: typeof draw = (component, props) => iconWords(draw(component, props));

const modal = await import("./WorkerModal.tsx");
const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const noop = () => {};
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

function rule(selector: string): string {
	const css = read("./app.css").replace(/\/\*[\s\S]*?\*\//g, "");
	const match = css.match(new RegExp(`(?:^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
	assert.ok(match, `app.css has a rule for ${selector}`);
	return match[1]!;
}

const details = { from: "Header work", agent: "Claude Code 2.1.0 · Opus · high", access: "full access: told not to change the project" };
const base = { open: true, kind: "planner" as const, state: "Asking you", title: "Shape <the> cap", tab: "chat" as const, others: [], details, onTab: noop, onClose: noop };

test("worker window: one header row: the badge, the title, the state in words (attention when it needs you); then \"…\" and Close; no count when nothing else needs you", () => {
	const html = render(modal.WorkerModal, { ...base, children: createElement("p", null, "panel") });
	assert.match(html, /^<dialog class="dialog worker-modal" data-kind="planner" aria-labelledby="([^"]+)-title"><header class="worker-head"><span class="mode-word">Planner<\/span><h2 id="\1-title" class="worker-title">Shape &lt;the&gt; cap<\/h2><span class="worker-state">Asking you<\/span><div class="worker-tools">/);
	assert.deepEqual(buttons(html), ["[ellipsis] Details and actions", "[x] Close", "Chat", "Plan", "Notes"]);
	assert.match(render(modal.WorkerModal, { ...base, attention: true, children: null }), /<span class="worker-state" data-attention="true">Asking you<\/span>/);
	assert.doesNotMatch(html, /worker-count|worker-from|worker-line/);
	assert.match(html, /<div class="worker-panel" role="tabpanel"[^>]*><p>panel<\/p><\/div><\/dialog>$/);
	// Closed: no panel content.
	assert.match(render(modal.WorkerModal, { ...base, open: false, children: createElement("p", null, "panel") }), /role="tabpanel"[^>]*><\/div>/);
});

test("M10b T9: tabs: a planner's Chat · Plan · Notes, a Build's Chat · Plan & tasks · Review; the selected tab is the one in the tab order; a tab a kind lacks opens Chat", () => {
	const html = render(modal.WorkerModal, { ...base, tab: "plan", children: null });
	assert.match(html, /role="tablist" aria-label="Planner">/);
	assert.match(html, /role="tab" id="[^"]+-tab-plan" class="worker-tab" aria-selected="true" aria-controls="[^"]+-panel" tabindex="0">Plan</);
	assert.match(html, /role="tab" id="[^"]+-tab-chat" class="worker-tab" aria-selected="false" aria-controls="[^"]+-panel" tabindex="-1">Chat</);
	const build = render(modal.WorkerModal, { ...base, kind: "build", state: "Building · 3/7", tab: "review", children: null });
	assert.deepEqual(buttons(build).slice(2), ["Chat", "Plan &amp; tasks", "Review"]);
	assert.match(build, /<span class="mode-word">Build<\/span>/);
	assert.deepEqual([modal.workerTab("planner", "review"), modal.workerTab("build", "notes"), modal.workerTab("build", "tasks"), modal.workerTab("planner", undefined)], ["chat", "chat", "tasks", "chat"]);
});

test("M10b T9: \"<n> others need you\" toggles an info-only bubble, grouped by conversation; no item is a button", () => {
	assert.deepEqual([modal.othersWords(0), modal.othersWords(1), modal.othersWords(4)], ["", "1 other needs you", "4 others need you"]);
	const others = [
		{ key: "a", conversation: "Importer", kind: "Build" as const, title: "Add <cap>", state: "Needs you" },
		{ key: "b", conversation: "Header work", kind: "Planner" as const, title: "Shape", state: "Asking you" },
		{ key: "c", conversation: "Importer", kind: "Planner" as const, title: "Fix", state: "Asking you" },
	];
	const html = render(modal.WorkerModal, { ...base, others, children: null });
	assert.match(html, /<button type="button" class="worker-count" aria-expanded="false" aria-controls="[^"]+-bubble">3 others need you<\/button>/);
	const list = render(modal.WaitingList, { items: others });
	assert.equal(list, "<ul><li>Importer · Build · Add &lt;cap&gt; · Needs you</li><li>Importer · Planner · Fix · Asking you</li><li>Header work · Planner · Shape · Asking you</li></ul>");
	assert.doesNotMatch(list, /<button|<a /);
	const source = read("./WorkerModal.tsx");
	assert.ok(source.includes("if (bubble) setBubble(false);\n\t\t\telse onClose();"), "Esc closes the bubble first, else the modal");
});

test("M10b T9: one native modal: showModal, focus to the selected tab, back to the opener on close; no nested dialog, and nothing opens another worker", () => {
	const source = read("./WorkerModal.tsx").replace(/^\s*\/\/.*$/gm, "");
	assert.ok(source.includes("element.showModal();"));
	assert.ok(source.includes(`tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();`));
	assert.ok(source.includes("(opener.current as HTMLElement | null)?.focus?.();"));
	assert.equal((source.match(/<dialog/g) ?? []).length, 1, "one dialog");
	// Only reads: the plans a tab shows and their changes (WorkerPlan). Every action is a callback the window confirms in main.
	assert.deepEqual([...new Set(source.match(/window\.lokkit\.\w+/g))], []);
	const plan = read("./WorkerPlan.tsx").replace(/^\s*\/\/.*$/gm, "");
	assert.deepEqual([...new Set(plan.match(/window\.lokkit\.\w+/g))].sort(), ["window.lokkit.diffPlan", "window.lokkit.getPlan"]);
	for (const file of [source, plan]) assert.doesNotMatch(file, /mergeBuild|discardBuild|approveBuild|dangerouslySetInnerHTML|style=/);
	const dialog = rule(".dialog.worker-modal");
	// Worker window: inset --space-6, at most --size-modal wide and --size-modal-height high, centred, the same on every tab.
	assert.match(dialog, /inset: 0;/);
	assert.match(dialog, /margin: auto;/);
	assert.match(dialog, /width: min\(100% - 2 \* var\(--space-6\), var\(--size-modal\)\);/);
	assert.match(dialog, /height: min\(100% - 2 \* var\(--space-6\), var\(--size-modal-height\)\);/);
	// The glass and motion are .dialog's, shared with every dialog; the modal's own rule out-ranks .dialog's width.
	assert.match(dialog, /padding: 0;/);
	assert.match(rule(".dialog"), /background: linear-gradient\(135deg, var\(--glass-sheen\), transparent 45%\), linear-gradient\(var\(--glass-fill-modal\), var\(--glass-fill-modal\)\), var\(--ambient-base\);\s*border: 1px solid var\(--glass-stroke\);\s*border-radius: var\(--radius-xl\);\s*box-shadow: var\(--shadow-modal\);/);
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");
	assert.match(css, /@starting-style \{\s*\.dialog\[open\] \{\s*opacity: 0;\s*translate: 0 var\(--space-2\);/);
	assert.match(rule(".dialog[open]"), /transition: opacity var\(--duration-modal\) var\(--ease-out\), translate var\(--duration-modal\) var\(--ease-out\);/);
	assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.dialog\[open\],[^{]*\{\s*transition: none;/);
	assert.match(rule(".worker-tab[aria-selected=\"true\"]"), /box-shadow: inset 0 -2px 0 var\(--ink\);/);
	for (const token of ["--attention", "--attention-tint", "--radius-pill", "--size-control"]) assert.ok(rule(".worker-count").includes(`var(${token})`), token);
	for (const selector of [".dialog.worker-modal", ".worker-head", ".worker-count", ".worker-bubble", ".worker-more", ".worker-act", ".worker-tab", ".worker-panel", ".worker-title", ".worker-foot"]) {
		assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb\(|hsl|animation/i, selector);
	}
});

test("M10b T9: a planner's tabs: its saved log read-only with no composer; its latest plan in the modal (no ← Plans, Clear draft, ApproveBuild when requested) or No plan yet; its own notes", () => {
	// Chat, read-only.
	const events = [{ type: "user" as const, id: "u", text: "Plan the cap" }, { type: "text" as const, id: "a", text: "Saved <b>it</b>." }];
	const log = render(modal.SavedLog, { events, ended: "This planner has ended." });
	assert.match(log, /Plan the cap/);
	assert.match(log, /<div class="worker-foot"><p class="muted worker-ended">This planner has ended\.<\/p><\/div><\/div>$/, "the line is in the bar");
	assert.doesNotMatch(log, /<textarea|<button/);
	assert.match(render(modal.SavedLog, { events: undefined, ended: "x" }), /Loading…/);
	assert.match(render(modal.SavedLog, { events: null, ended: "x" }), /Lokkit has no saved record of this worker\./);
	// Plan.
	const plan = (id: string, createdAt: string, extra: object = {}) => ({ id, thread: "t1", title: `Plan ${id}`, status: "draft" as const, sha256: "a".repeat(64), bytes: 1, taskCount: 2, createdAt, ...extra });
	const plans = [plan("p-old", "2026-12-18T00:00:00.000Z"), plan("p-new", "2026-12-19T00:00:00.000Z", { buildRequest: { cli: "codex" as const, at: "t" } }), plan("p-other", "2026-12-20T00:00:00.000Z", { thread: "t2" })];
	assert.equal(modal.latestPlan(plans, "t1")?.id, "p-new");
	assert.equal(modal.latestPlan(plans, undefined), undefined);
	const detail = { builds: [], onClear: async () => undefined, onRestore: async () => undefined, onApprove: noop, connected: ["codex"] as const };
	const tab = render(modal.PlannerPlan, { ...detail, plans, thread: "t1" });
	// The text loads with getPlan (an effect); the bar is there at once, in the foot.
	assert.match(tab, /<div class="worker-scroll"><p class="muted worker-message" aria-live="polite">Loading…<\/p><\/div><div class="worker-foot">/);
	assert.doesNotMatch(tab, /← Plans|plan-title/);
	assert.ok(buttons(tab).includes("Approve Build") && buttons(tab).includes("Clear draft"), buttons(tab).join());
	// A plan being built has no bar.
	assert.doesNotMatch(render(modal.PlannerPlan, { ...detail, plans: [plan("p-on", "2026-12-19T00:00:00.000Z", { status: "active" })], thread: "t1" }), /worker-foot/);
	assert.match(render(modal.PlannerPlan, { ...detail, plans, thread: "none" }), /No plan yet\. The planner saves one when it&#x27;s ready\./);
	// Notes: its own, one list, newest first, each text over "<Type> · <when>".
	const today = new Date().toISOString();
	const notes = [
		{ id: "n1", thread: "t1", type: "decision" as const, text: "Cap at <3>", createdAt: "2026-12-19T00:00:00.000Z" },
		{ id: "n2", thread: "t2", type: "decision" as const, text: "Other", createdAt: "2026-12-19T00:00:00.000Z" },
		{ id: "n3", thread: "t1", type: "constraint" as const, text: "Keep it local", createdAt: today },
	];
	const own = render(modal.PlannerNotes, { notes, thread: "t1" });
	assert.doesNotMatch(own, /<h2>/, "no type headings");
	const items = [...own.matchAll(/<li><span class="worker-note-text">([^<]*)<\/span><span class="worker-note-when">([^<]*)<\/span><\/li>/g)].map((m) => [m[1], m[2]]);
	assert.deepEqual(items.map((i) => i[0]), ["Keep it local", "Cap at &lt;3&gt;"], "newest first, plain text");
	assert.match(items[0]![1]!, /^Constraint · Today, \d{1,2}:\d{2}( [AP]M)?$/);
	assert.match(items[1]![1]!, /^Decision · Dec 19, /);
	assert.match(own, /^<div class="worker-body"><div class="worker-scroll"><ul class="worker-notes">/, "a list");
	assert.doesNotMatch(own, /Other/);
	assert.match(render(modal.PlannerNotes, { notes, thread: "t3" }), /No notes yet\./);
});

// ── M10b T10: a Build's tabs and header actions ──

const record = { id: "p1", thread: "t1", title: "Plan", status: "active" as const, sha256: "a".repeat(64), bytes: 1, taskCount: 3, createdAt: "2026-12-19T00:00:00.000Z" };
const ok = (tasks: { id: string; title: string }[], text = "") => ({ ok: true as const, plan: record, text, tasks: tasks.map((t) => ({ ...t, metadata: {} })), warnings: [] as string[] });
const build = (extra: object = {}) => ({ id: "b1", status: "active" as const, live: true, ticks: [{ task: "t1", commit: "abcdef1234" }], ...extra });

test("worker window: \"…\" lists only the actions that apply: Pause Build and Discard Build… while running, Discard Build… while paused, none once merged or discarded; busy reads busy and turns the others off", () => {
	const actions = (b: object, busy?: "stop" | "resume" | "discard") => buttons(render(modal.BuildActions, { build: build(b) as never, busy, onStop: noop, onDiscard: noop }));
	assert.deepEqual(actions({}), ["Pause Build", "Discard Build…"]);
	assert.deepEqual(actions({ live: false }), ["Discard Build…"], "Resume is in the header");
	assert.deepEqual(actions({ status: "merged" }), []);
	assert.deepEqual(actions({ status: "discarded", live: false }), []);
	const busy = render(modal.BuildActions, { build: build() as never, busy: "stop", onStop: noop, onDiscard: noop });
	assert.match(busy, /<button type="button" class="worker-act" aria-disabled="true" aria-busy="true">Pausing…<\/button><button type="button" class="worker-act worker-act-danger" aria-disabled="true">Discard Build…<\/button>/);
	assert.doesNotMatch(busy, / disabled=/, "focus stays on them");
	assert.match(render(modal.BuildActions, { build: build() as never, busy: "discard", onStop: noop, onDiscard: noop }), />Discarding…</);
	assert.deepEqual(actions({ live: false }, "resume"), ["Discard Build…"]);
	assert.match(render(modal.BuildActions, { build: build({ live: false }) as never, busy: "resume", onStop: noop, onDiscard: noop }), /aria-disabled="true">Discard Build…/, "off while Resume runs");
	// A paused Build's Resume, in the header.
	assert.equal(render(modal.BuildResume, { busy: false, off: false, onResume: noop }), '<button type="button" class="button button-small worker-resume">Resume</button>');
	assert.match(render(modal.BuildResume, { busy: true, off: false, onResume: noop }), /aria-disabled="true" aria-busy="true">Resuming…<\/button>/);
	assert.deepEqual([modal.buildEndedLine("active"), modal.buildEndedLine("merged"), modal.buildEndedLine("discarded")],
		["This Build is paused. Resume it to continue.", "This Build was merged.", "This Build was discarded."]);
});

test("worker window: \"…\" is a native auto popover named Details and actions, with the details as a dl (a row with no value left out, Access for a planner too) and the actions under them", () => {
	const html = draw(modal.WorkerModal, { ...base, menu: createElement(modal.PlannerActions, { running: true, resumable: true, onEnd: noop, onResume: noop }), children: null });
	const [, pane] = html.match(/popoverTarget="([^"]+)"/) ?? [];
	assert.ok(pane, "the button is the pane's invoker");
	assert.match(html, /<button type="button" popoverTarget="[^"]+" aria-haspopup="dialog" interestfor="[^"]+" aria-label="Details and actions" class="button button-quiet button-icon worker-more-button">/);
	assert.match(html, new RegExp(`<div id="${pane}" popover="auto" class="worker-more" role="group" aria-label="Details and actions"><dl><div><dt>From</dt><dd>Header work</dd></div><div><dt>Agent</dt><dd>Claude Code 2.1.0 · Opus · high</dd></div><div><dt>Access</dt><dd>full access: told not to change the project</dd></div></dl><div class="worker-acts"><button type="button" class="worker-act">End planner</button></div></div>`));
	assert.doesNotMatch(html, /Branch/, "a planner has no branch");
	const buildHtml = draw(modal.WorkerModal, { ...base, kind: "build", details: { agent: "Codex", branch: "lokkit/b-1", access: "full access: told to stay in its worktree" }, children: null });
	assert.match(buildHtml, /<dl><div><dt>Agent<\/dt><dd>Codex<\/dd><\/div><div><dt>Branch<\/dt><dd>lokkit\/b-1<\/dd><\/div><div><dt>Access<\/dt>/);
	assert.doesNotMatch(buildHtml, /From|worker-acts/, "no value, no row; no actions, details only");
	// Order on the right: the count, Resume, "…", Close.
	const order = render(modal.WorkerModal, { ...base, others: [{ key: "a", conversation: "c", kind: "Build", title: "t", state: "s" }], resume: createElement(modal.BuildResume, { busy: false, off: false, onResume: noop }), children: null });
	assert.deepEqual(buttons(order).slice(0, 4), ["1 other needs you", "Resume", "[ellipsis] Details and actions", "[x] Close"]);
	// Changing tab closes it; a refused action and each focus step go through settleFocus.
	const source = read("./WorkerModal.tsx");
	assert.ok(source.includes("if (pane.current?.matches(\":popover-open\")) pane.current.hidePopover();\n\t}, [selected]);"));
	assert.ok(source.includes('if (error !== undefined || was === "discard") settleFocus("more");'));
	assert.ok(source.includes('else if (was === "stop" && !running) settleFocus("resume");'));
	assert.ok(source.includes('else if (was === "resume" && running) settleFocus("field");'));
	// The pane carries the field, and turns solid under Reduce transparency.
	assert.match(rule(".worker-more"), /position-area: block-end span-inline-start;[\s\S]*width: var\(--size-details\);[\s\S]*var\(--ambient-base\);[\s\S]*border-radius: var\(--radius-lg\);/);
	assert.match(read("./app.css"), /@media \(prefers-reduced-transparency: reduce\) \{[\s\S]*\.worker-more,[\s\S]*?\{\s*background: var\(--surface-solid-raised\);/);
});

test("worker window: WorkerBody is a scrolling area and a bar with no height cap or scroll of its own; the tab panel no longer scrolls", () => {
	assert.equal(render(modal.WorkerBody, { children: createElement("p", null, "x") }), '<div class="worker-body"><div class="worker-scroll"><p>x</p></div></div>');
	assert.equal(render(modal.WorkerBody, { children: "x", foot: createElement("b", null, "bar") }), '<div class="worker-body"><div class="worker-scroll">x</div><div class="worker-foot"><b>bar</b></div></div>');
	assert.match(rule(".worker-scroll"), /overflow-y: auto;/);
	assert.match(rule(".worker-panel"), /overflow: hidden;/);
	assert.doesNotMatch(rule(".worker-foot"), /height|overflow/);
});

test("worker window: Plan & tasks is the plan's whole text beside one task list: a check when done, the spinner only while working, no commit ids; a plan change's reason, New and Removed, and Approve revision… and Dismiss in the bar", () => {
	const plan = ok([{ id: "t1", title: "Add <cap>" }, { id: "t2", title: "Wire it" }, { id: "t3", title: "Drop it" }], "## Goal\nCap it.");
	const props = { plans: [record], builds: [], onApproveRevision: noop, onDismiss: noop };
	const plain = render(modal.BuildTasks, { ...props, build: build(), plan });
	assert.match(plain, /<section class="worker-doc" tabindex="0" aria-label="Plan">/);
	assert.match(plain, /<section class="worker-tasks" tabindex="0" aria-label="Tasks"><h3 class="worker-tasks-head"><span>3 tasks<\/span><span>1 done<\/span><\/h3><ol class="worker-task-list">/);
	assert.match(plain, /<li data-s="done"><span class="worker-task-mark">\[check\]<span class="visually-hidden">done<\/span><\/span><span class="worker-task-title">Add &lt;cap&gt;<\/span><\/li>/);
	assert.match(plain, /<li data-s="todo"><span class="worker-task-mark">2<\/span><span class="worker-task-title">Wire it<\/span><\/li>/);
	assert.doesNotMatch(plain, /abcdef1|<code>|loader-circle|worker-foot|<button/, "no commit ids, no spinner unless working, no bar without a plan change");
	assert.match(plain, /<h2>Goal<\/h2>\n?<p>Cap it\.<\/p>/);
	// While the session works, the first task without a tick turns.
	const working = render(modal.BuildTasks, { ...props, build: build(), plan, working: true });
	assert.match(working, /<li data-s="doing"><span class="worker-task-mark">\[loader-circle\]<span class="visually-hidden">being built<\/span><\/span><span class="worker-task-title">Wire it<\/span>/);
	assert.equal(working.match(/data-s="doing"/g)?.length, 1);
	assert.match(render(modal.BuildTasks, { ...props, build: build(), plan: undefined }), /Loading…/);
	// A plan change: the reason above the text; with a revision, its text and list, "New" on an added task, removed ones last.
	const revision = ok([{ id: "t1", title: "Add <cap>" }, { id: "t2", title: "Wire it" }, { id: "t4", title: "Test it" }], "## Goal\nCap it, tested.");
	const change = build({ planChange: { reason: "The <API> moved.", at: "t", delivered: true, revision: "p-rev" } });
	const html = render(modal.BuildTasks, { ...props, build: change as never, plan, revision });
	assert.match(html, /<div class="worker-change" role="alert"><p class="worker-change-title">The Build wants to change this plan<\/p><p>The &lt;API&gt; moved\.<\/p><\/div>/);
	assert.match(html, /Cap it, tested\./);
	assert.doesNotMatch(html, /Cap it\.<|Kept|Added/);
	assert.match(html, /<span class="worker-task-title">Test it<\/span><span class="worker-task-new">New<\/span><\/li><\/ol>/);
	assert.match(html, /<h3 class="worker-tasks-head worker-tasks-removed">Removed<\/h3><ul class="worker-task-list" aria-label="Removed"><li data-s="removed"><span class="worker-task-mark" aria-hidden="true">–<\/span><span class="worker-task-title">Drop it<\/span><\/li><\/ul>/);
	assert.deepEqual(buttons(html), ["Approve revision…", "Dismiss"]);
	assert.match(html, /<div class="worker-foot">/);
	// No revised plan yet: the current plan, and Dismiss only.
	const pending = render(modal.BuildTasks, { ...props, build: build({ planChange: { reason: "r", at: "t", delivered: false } }) as never, plan });
	assert.deepEqual(buttons(pending), ["Dismiss"]);
	assert.match(pending, /Cap it\./);
	assert.match(render(modal.BuildTasks, { ...props, build: change as never, plan, revision, busy: "approve" }), /aria-busy="true">Approving…/);
	// A merged Build's plan change is history: nothing to approve.
	assert.deepEqual(buttons(render(modal.BuildTasks, { ...props, build: { ...change, status: "merged" } as never, plan, revision })), []);
});

test("worker window: the Plan pane shows the saved text whole, Section 4 with its Given, When and Then included, and the plan's HTML stays text", async () => {
	const { WorkerPlan } = await import("./WorkerPlan.tsx");
	const text = [
		"# Cap", "", "## 1. Goal", "", "Cap <script>alert(1)</script> it. <b>bold</b>", "",
		"## Section 4 — Tasks", "", "- [ ] Add the cap", "  - **Given** a request **When** it runs **Then** it stops at 3", "",
		...Array.from({ length: 200 }, (_, i) => `Line ${i + 1} of a long plan.`),
	].join("\n");
	const body = ok([{ id: "t1", title: "Add the cap" }], text);
	const html = render(WorkerPlan, { body, plan: record, plans: [record], builds: [] });
	assert.match(html, /Section 4 — Tasks/);
	assert.match(html, /<strong>Given<\/strong> a request <strong>When<\/strong> it runs <strong>Then<\/strong> it stops at 3/);
	assert.match(html, /Line 200 of a long plan\./, "never cut");
	assert.doesNotMatch(html, /<details|<script|<b>/, "never folded; raw HTML stays text");
	assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
	assert.doesNotMatch(html, /done<\/span><\/h3>/, "a planner's plan with no Build has no done count");
	// Each pane scrolls by itself; the side is 272 px in a content box of 900 px or less, else 340.
	assert.match(rule(".worker-split-plan"), /grid-template-columns: minmax\(0, 1fr\) var\(--size-plan-side-narrow\);/);
	assert.match(read("./app.css"), /@container worker \(width > 900px\) \{\s*\.worker-split-plan \{\s*grid-template-columns: minmax\(0, 1fr\) var\(--size-plan-side\);/);
	assert.match(rule(".worker-doc,\n.worker-tasks"), /overflow-y: auto;/);
	assert.match(rule(".worker-doc-in"), /max-width: var\(--size-reading\);[\s\S]*margin-inline: auto;/);
});

test("M10b T10: Review in the modal: a section with the intro line, Merge only when the review allows it, no Back to conversation; merged and discarded read-only", async () => {
	const { BuildReview } = await import("./BuildReview.tsx");
	const view = { id: "b1", status: "active" as const, baseBranch: "main", branch: "lokkit/b1", ready: true };
	const review = { head: "a".repeat(40), title: "Plan", baseBranch: "main", branch: "lokkit/b1", baseMoved: false, commits: [], uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] }, merge: { kind: "ff", regenerate: false, duplicateAdrs: [] } } as never;
	const props = { build: view, title: "Plan", review, loading: false, onRefresh: noop, onMerge: noop, onRequestChanges: noop };
	const html = render(BuildReview, props);
	assert.match(html, /^<section class="review review-modal" data-mode="build" aria-label="Review: Plan"><p class="review-intro">Task by task, oldest first\. Merging takes the reviewed commits into main\.<\/p>/);
	assert.deepEqual(buttons(html), ["Request changes", "Merge", "Refresh"]);
	assert.doesNotMatch(html, /Back to conversation|panel-header/);
	assert.match(html, /<button type="button" class="button button-small button-primary" aria-busy="false">Merge<\/button>/, "Merge enabled once the review allows it");
	assert.match(render(BuildReview, { ...props, review: { ...(review as object), merge: { refused: "Not yet." } } as never }), /disabled="" aria-busy="false">Merge</);
	for (const status of ["merged", "discarded"] as const) assert.deepEqual(buttons(render(BuildReview, { ...props, build: { ...view, status } })), [], status);
	// M10a's merge wait still shows, with Cancel merge.
	assert.match(render(BuildReview, { ...props, waiting: { name: "Header work", line: "Header work is editing the checkout." }, onCancelMerge: noop }), /Merge waits for the checkout[\s\S]*Cancel merge/);
});

test("L29: a planner's action in \"…\": End planner while it runs, Ending…, Resume planner once ended and saved, Resuming…, and neither with nothing saved; busy never uses disabled", () => {
	const actions = (props: object) => render(modal.PlannerActions, { running: true, resumable: true, onEnd: noop, onResume: noop, ...props });
	assert.deepEqual(buttons(actions({})), ["End planner"]);
	assert.deepEqual(buttons(actions({ running: false })), ["Resume planner"]);
	assert.equal(actions({ running: false, resumable: false }), "");
	assert.match(actions({ busy: "end" }), /aria-disabled="true" aria-busy="true">Ending…<\/button>/);
	assert.match(actions({ running: false, busy: "resume" }), /aria-disabled="true" aria-busy="true">Resuming…<\/button>/);
	assert.match(actions({ blocked: true }), /aria-disabled="true">End planner<\/button>/);
	for (const props of [{}, { busy: "end" }, { running: false }]) assert.doesNotMatch(actions(props), / disabled=/, "focus stays on it");
	// "Planner ended." is said outside the pane, which says nothing while hidden; nothing until it ends.
	assert.equal(render(modal.PlannerEnded, { running: true }), '<span class="visually-hidden" role="status"></span>');
	const html = render(modal.WorkerModal, { ...base, menu: createElement(modal.PlannerActions, { running: true, resumable: true, onEnd: noop, onResume: noop }), status: createElement(modal.PlannerEnded, { running: true }), children: null });
	assert.match(html, /<\/div><span class="visually-hidden" role="status"><\/span><\/header>/);
	// Focus: End planner → "…"; Resume planner → the message field; a refusal → "…".
	const source = read("./WorkerModal.tsx");
	assert.ok(source.includes('if (mine && error !== undefined) return settleFocus("more");'));
	assert.ok(source.includes('if (mine) settleFocus(running ? "field" : "more");'));
});

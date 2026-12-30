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
	assert.doesNotMatch(html, /worker-count/);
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
	// The plan shown: the one asked for, else the latest.
	assert.equal(modal.shownPlan(plans, "t1", undefined)?.id, "p-new");
	assert.equal(modal.shownPlan(plans, "t1", "p-old")?.id, "p-old");
	assert.equal(modal.shownPlan(plans, "t1", "gone")?.id, "p-new");
	const detail = { builds: [], onRestore: async () => undefined, onApprove: noop, connected: ["codex"] as const, onShow: noop };
	const tab = render(modal.PlannerPlan, { ...detail, plans, plan: modal.shownPlan(plans, "t1", undefined) });
	// The text loads with getPlan (an effect); the bar waits for it, so nothing is approved unread.
	assert.equal(tab, '<div class="worker-body"><div class="worker-scroll"><p class="muted worker-message" aria-live="polite">Loading…</p></div></div>');
	assert.match(render(modal.PlannerPlan, { ...detail, plans, plan: undefined }), /No plan yet\. The planner saves one when it&#x27;s ready\./);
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
	// A piece of a large feature names the feature's branch, last; nothing else has that row.
	const pieceHtml = draw(modal.WorkerModal, { ...base, details: { ...details, mergesInto: "trip-<planner>" }, children: null });
	assert.match(pieceHtml, /<div><dt>Access<\/dt><dd>[^<]*<\/dd><\/div><div><dt>Merges into<\/dt><dd>trip-&lt;planner&gt;<\/dd><\/div><\/dl>/);
	assert.doesNotMatch(html, /Merges into/);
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
	assert.match(rule(".worker-panel .chat-transcript"), /position: relative;/);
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
	const revision = { ...ok([{ id: "t1", title: "Add <cap>" }, { id: "t2", title: "Wire it" }, { id: "t4", title: "Test it" }], "## Goal\nCap it, tested."), plan: { ...record, id: "p-rev", status: "draft" as const } };
	const change = build({ planChange: { reason: "The <API> moved.", at: "t", delivered: true, revision: "p-rev" } });
	const html = render(modal.BuildTasks, { ...props, build: change as never, plan, revision });
	assert.match(html, /<div class="worker-change" role="alert"><p class="worker-change-title">The Build wants to change this plan<\/p><p>The &lt;API&gt; moved\.<\/p><\/div>/);
	assert.match(html, /Cap it, tested\./);
	assert.doesNotMatch(html, /Cap it\.<|Kept|Added/);
	assert.match(html, /<span class="worker-task-title">Test it<\/span><span class="worker-task-new">New<\/span><\/li><\/ol>/);
	assert.match(html, /<h3 class="worker-tasks-head worker-tasks-removed">Removed<\/h3><ul class="worker-task-list" aria-label="Removed"><li data-s="removed"><span class="worker-task-mark" aria-hidden="true">–<\/span><span class="worker-task-title">Drop it<\/span><\/li><\/ul>/);
	assert.deepEqual(buttons(html), ["Dismiss", "Approve revision…"]);
	assert.match(html, /<div class="worker-foot"><div class="worker-bar"><div class="worker-bar-line"><p class="worker-bar-text">Adds 1 task\. Removes 1 task\. The 1 finished task stays as it is\.<\/p><span class="worker-bar-acts">/);
	// A revision read for another id isn't the one that waits: its text isn't shown, and Approve revision… isn't offered.
	const stale = render(modal.BuildTasks, { ...props, build: change as never, plan, revision: { ...revision, plan: { ...revision.plan, id: "p-old" } } });
	assert.deepEqual(buttons(stale), ["Dismiss"]);
	assert.doesNotMatch(stale, /Cap it, tested/);
	// A refusal shows in the bar.
	assert.match(render(modal.BuildTasks, { ...props, build: change as never, plan, revision, error: "No <revision>." }), /<div class="worker-bar"><p class="error" role="alert">No &lt;revision&gt;\.<\/p>/);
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

test("M10b T10: Review in the modal: two panes in WorkerBody, no intro or summary line, Merge only when the review allows it, no Back to conversation; merged and discarded read-only", async () => {
	const { BuildReview } = await import("./BuildReview.tsx");
	const view = { id: "b1", status: "active" as const, baseBranch: "main", branch: "lokkit/b1", ready: true };
	const review = { head: "a".repeat(40), title: "Plan", baseBranch: "main", branch: "lokkit/b1", baseMoved: false, commits: [], uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] }, merge: { kind: "ff", regenerate: false, duplicateAdrs: [] } } as never;
	const props = { build: view, title: "Plan", review, loading: false, onRefresh: noop, onMerge: noop, onRequestChanges: noop, note: "", onNote: noop, asking: false, onAsk: noop };
	const html = render(BuildReview, props);
	assert.match(html, /^<div class="worker-body"><div class="worker-scroll"><div class="worker-split worker-split-review review" data-mode="build" role="group" aria-label="Review: Plan"><section class="review-list" tabindex="0" aria-label="Finished tasks">/);
	assert.match(html, /<section class="review-changes" tabindex="0" aria-label="Changes">/);
	assert.match(html, /<\/div><\/div><div class="worker-foot"><div class="worker-bar">/, "the decision in the bar");
	assert.doesNotMatch(html, /lokkit\/b1/, "the branch is in \"…\"");
	assert.deepEqual(buttons(html), ["Request changes…", "Merge…"]);
	assert.doesNotMatch(html, /Back to conversation|panel-header/);
	assert.match(html, /<button type="button" class="button button-small button-primary" aria-busy="false">Merge…<\/button>/, "Merge… enabled once the review allows it");
	assert.match(render(BuildReview, { ...props, review: { ...(review as object), merge: { refused: "Not yet." } } as never }), /disabled="" aria-busy="false">Merge…</);
	// D4: no bar while it is still building; merged or discarded, none.
	assert.doesNotMatch(render(BuildReview, { ...props, build: { ...view, ready: false } }), /worker-foot|<button type="button" class="button/);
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
	assert.ok(source.includes('if (mine === "clear" || (mine && error !== undefined)) return settleFocus("more");'), "Clear draft → \"…\" in every outcome");
	assert.ok(source.includes('if (mine) settleFocus(running ? "field" : "more");'));
});

test("invariants 1 and 9, worker window: each Plan bar sends the id of the plan it shows; its variants, sentence and buttons; an approve error for another plan isn't shown; Clear draft is in \"…\" only on Plan with a draft", async () => {
	const { PlanBar, ChangeBar, changeSentence, planBarKind } = await import("./WorkerPlan.tsx");
	const draft = { ...record, id: "p-d", status: "draft" as const, buildRequest: { cli: "codex" as const, at: "t" } };
	const base = { builds: [] as never[], onRestore: async () => undefined, onApprove: noop, connected: ["codex"] as const };
	// Approvable: the messages above one line of "Build with", the picker and Approve Build….
	const approve = render(PlanBar, { ...base, plan: draft, buildCap: "Three Builds are open.", approveError: "No <model>." });
	assert.match(approve, /^<div class="worker-bar"><p id="[^"]*-cap" class="muted plan-cap">Three Builds are open\.<\/p><p class="error" role="alert">No &lt;model&gt;\.<\/p><div class="worker-bar-line"><span class="picker-label"[^>]*>Build with<\/span><button type="button" class="button agent-picker"/);
	assert.match(approve, /<span class="worker-bar-acts"><button type="button" class="button button-small button-primary" disabled="" aria-busy="false" aria-describedby="[^"]*-cap">Approve Build…<\/button><\/span><\/div><\/div>$/);
	assert.doesNotMatch(approve, /Clear/, "Clear draft is in \"…\"");
	assert.match(render(PlanBar, { ...base, plan: draft, approving: "p-d" }), />Starting…<\/button>/);
	// A Build's revision: Approve revision… for that Build and this plan.
	const building = { id: "b1", status: "active", planChange: { reason: "r", at: "t", delivered: true, revision: "p-d" } } as never;
	assert.equal(planBarKind(draft, [building], true), "revision");
	assert.deepEqual(buttons(render(PlanBar, { ...base, plan: draft, builds: [building], onApproveRevision: noop })), ["Approve revision…"]);
	// Cleared: Restore. Being built or built: no bar.
	assert.deepEqual(buttons(render(PlanBar, { ...base, plan: { ...draft, status: "cleared" as const } })), ["Restore"]);
	for (const status of ["active", "completed"] as const) {
		assert.equal(planBarKind({ ...draft, status }, [], true), undefined);
		assert.equal(render(PlanBar, { ...base, plan: { ...draft, status } }), "");
	}
	// What each sends: the shown plan's id; App passes the plan shown, and only that plan's approve error.
	const bar = read("./WorkerPlan.tsx");
	assert.ok(read("./PlansPane.tsx").includes("onClick={() => onApprove(plan.id, send)}"));
	assert.ok(bar.includes("onClick={() => onApproveRevision(revisionFor.id, plan.id)}"));
	assert.ok(bar.includes("onClick={() => onApproveRevision(buildId, revision.plan.id)}"));
	const app = read("./App.tsx");
	assert.ok(app.includes("const plan = shownPlan(state.plans, thread, worker.plan);"));
	assert.ok(app.includes("<PlannerPlan plan={plan} plans={state.plans}"));
	assert.ok(app.includes("approveError={approveError && approveError.plan === plan?.id ? approveError.text : undefined}"), "another plan's error isn't shown");
	assert.ok(app.includes("error={approveError && build.status === \"active\" && approveError.plan === build.planChange?.revision ? approveError.text : workerErrors[build.id]}"));
	// A plan change's bar: Approve revision… sends the revision shown; Dismiss the Build.
	const sent: unknown[][] = [];
	const revision = { ...ok([{ id: "t1", title: "A" }, { id: "t4", title: "D" }]), plan: { ...record, id: "p-rev" } };
	const element = ChangeBar({ buildId: "b1", body: ok([{ id: "t1", title: "A" }, { id: "t2", title: "B" }]), revision, finished: 2, onApproveRevision: (...args: unknown[]) => sent.push(["approve", ...args]), onDismiss: (...args: unknown[]) => sent.push(["dismiss", ...args]) });
	const html = render(() => element, {});
	assert.match(html, /<p class="worker-bar-text">Adds 1 task\. Removes 1 task\. The 2 finished tasks stay as they are\.<\/p><span class="worker-bar-acts"><button type="button" class="button button-small">Dismiss<\/button><button type="button" class="button button-small button-primary">Approve revision…<\/button><\/span>/);
	const clicks = (node: unknown): (() => void)[] => {
		if (!node || typeof node !== "object") return [];
		const props = (node as { props?: { onClick?: () => void; children?: unknown } }).props;
		const kids = props?.children;
		return [...(props?.onClick ? [props.onClick] : []), ...(Array.isArray(kids) ? kids : [kids]).flatMap(clicks)];
	};
	for (const click of clicks(element)) click();
	assert.deepEqual(sent, [["dismiss", "b1"], ["approve", "b1", "p-rev"]]);
	// Each sentence part only when non-zero; none without a revised plan, and then Dismiss only.
	assert.equal(changeSentence({ added: [1, 2], removed: [] }, 0), "Adds 2 tasks.");
	assert.equal(changeSentence({ added: [], removed: [1] }, 1), "Removes 1 task. The 1 finished task stays as it is.");
	assert.equal(changeSentence({ added: [], removed: [] }, 0), "");
	const none = render(ChangeBar, { buildId: "b1", finished: 2, busy: "dismiss", onApproveRevision: noop, onDismiss: noop });
	assert.deepEqual(buttons(none), ["Dismissing…"]);
	assert.doesNotMatch(none, /worker-bar-text/);
	// Clear draft: in "…" while the Plan tab shows a draft, "Clearing…" while it runs, the others off.
	const menu = (props: object) => render(modal.PlannerActions, { running: true, resumable: true, onEnd: noop, onResume: noop, ...props });
	assert.deepEqual(buttons(menu({ clear: noop })), ["End planner", "Clear draft"]);
	assert.match(menu({ clear: noop, busy: "clear" }), /aria-disabled="true">End planner<\/button><button type="button" class="worker-act" aria-disabled="true" aria-busy="true">Clearing…<\/button>/);
	assert.deepEqual(buttons(menu({ running: false, resumable: false, clear: noop })), ["Clear draft"]);
	assert.ok(app.includes('...(tab === "plan" && plan?.status === "draft" ? { clear: () => void refusable(thread, "clear", async () => {'));
});

test("invariant 4, worker window: the Review bar's rows; Merge… sends the reviewed head whichever task is picked; the note survives Cancel and a tab change and clears on close; Refresh changes only on Review, in \"…\"", async () => {
	const { BuildReview, ReviewBar } = await import("./BuildReview.tsx");
	const review = (merge: object, commits = 3) => ({ head: "h".repeat(40), title: "Plan", baseBranch: "main", branch: "lokkit/b1", baseMoved: false, commits: Array.from({ length: commits }, (_, i) => ({ sha: `${i}`.repeat(40), title: `T${i}`, kind: "task", files: [], diff: "", truncated: false })), uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] }, merge }) as never;
	const ff = { kind: "ff", regenerate: false, duplicateAdrs: [] };
	const refs = () => ({ cancel: { current: null }, merge: { current: null }, ask: { current: null }, box: { current: null }, fromMerge: { current: false }, cancelled: { current: false } });
	const sent: unknown[][] = [];
	const base = {
		ids: "r", active: true, ready: true, review: review(ff), note: "", asking: false, canMerge: true, canRequest: false, refs: refs(),
		onNote: (...a: unknown[]) => sent.push(["note", ...a]), onAsk: (...a: unknown[]) => sent.push(["ask", ...a]),
		onMerge: (...a: unknown[]) => sent.push(["merge", ...a]), onRequestChanges: (...a: unknown[]) => sent.push(["changes", ...a]),
	};
	const bar = (props: object) => render(ReviewBar, { ...base, ...props });
	const line = (html: string) => html.match(/<p class="(worker-bar-text[^"]*)">([^<]*)<span class="review-notice"/)?.slice(1);
	// Each row: its sentence and buttons.
	assert.deepEqual(line(bar({})), ["worker-bar-text", "3 commits, ready to go into main"]);
	assert.deepEqual(buttons(bar({})), ["Request changes…", "Merge…"]);
	assert.deepEqual(line(bar({ review: review({ kind: "merge", regenerate: true, duplicateAdrs: [] }) })), ["worker-bar-text", "3 commits. main has moved, so Lokkit will make a merge commit. Lokkit will rebuild the decisions index."]);
	const uncommitted = bar({ review: review({ refused: "x", uncommitted: true }), canMerge: false });
	assert.deepEqual(line(uncommitted), ["worker-bar-text review-bar-refused", "Merge refused. Commit the changes above first."]);
	assert.match(uncommitted, /button-primary" disabled="" aria-busy="false">Merge…/);
	assert.deepEqual(line(bar({ review: review({ refused: "x" }), canMerge: false })), ["worker-bar-text review-bar-refused", "Can&#x27;t merge yet. See why above."]);
	const waiting = bar({ waiting: { name: "C", line: "C is editing." }, onCancelMerge: noop, busy: "merge" });
	assert.match(waiting, /^<div class="worker-bar"><div class="checkout-wait" role="status">[^]*Cancel merge<\/button><\/div><div class="worker-bar-line">/);
	assert.match(waiting, /disabled="">Request changes…<\/button><button type="button" class="button button-small button-primary" disabled="" aria-busy="false">Merge…/);
	const merged = bar({ active: false, notice: "Merged as 1234567 (fast-forward)." });
	assert.match(merged, /<p class="worker-bar-text"><span class="review-notice" aria-live="polite">Merged as 1234567 \(fast-forward\)\.<\/span><\/p>/);
	assert.deepEqual(buttons(merged), []);
	assert.match(read("./app.css"), /\.review-bar-refused \{\s*color: var\(--danger\);\s*font: var\(--type-body-strong\);/);
	// Merge… sends the head of the review shown. The bar is never told which task is picked.
	const clicks = (node: unknown): Record<string, () => void> => {
		if (!node || typeof node !== "object") return {};
		const props = (node as { props?: { onClick?: () => void; children?: unknown } }).props;
		const kids = props?.children;
		const label = typeof kids === "string" ? kids : Array.isArray(kids) ? kids.filter((k) => typeof k === "string").join("") : "";
		return Object.assign({}, props?.onClick ? { [label]: props.onClick } : {}, ...(Array.isArray(kids) ? kids : [kids]).map(clicks));
	};
	clicks(ReviewBar(base))["Merge…"]!();
	assert.deepEqual(sent.pop(), ["merge", "h".repeat(40)]);
	const source = read("./BuildReview.tsx");
	const passed = source.slice(source.indexOf("<ReviewBar "), source.indexOf("/>", source.indexOf("<ReviewBar ")));
	assert.doesNotMatch(passed, /shown|picked|sha/, "the picked task can't change what Merge… sends");
	// Request changes…: the box with its label, hint and the focus; Cancel keeps the note; empty, it can't be sent.
	const open = bar({ asking: true, note: "Use <b>UTC</b>", canRequest: true, askError: "No <session>." });
	assert.match(open, /<div class="worker-ask"><label class="worker-ask-label" for="r-note">What should change\?<\/label><textarea id="r-note" class="review-note" rows="3" maxLength="2000" aria-describedby="r-hint">Use &lt;b&gt;UTC&lt;\/b&gt;<\/textarea><p id="r-hint" class="muted worker-ask-hint">The Build gets this and carries on\.<\/p><p class="error" role="alert">No &lt;session&gt;\.<\/p>/);
	assert.deepEqual(buttons(open), ["Cancel", "Request changes"]);
	assert.match(bar({ asking: true, note: " " }), /disabled="" aria-busy="false">Request changes<\/button>/);
	const box = ReviewBar({ ...base, asking: true, note: "Use UTC", canRequest: true });
	sent.length = 0;
	clicks(box).Cancel!();
	assert.deepEqual(sent, [["ask", false]], "Cancel closes the box and leaves the note");
	clicks(box)["Request changes"]!();
	assert.deepEqual(sent.pop(), ["changes", "Use UTC"]);
	assert.ok(source.includes("if (!asking && cancelled.current) ask.current?.focus();"), "Cancel: back to Request changes…");
	assert.ok(source.includes("if (asking && !wasAsking.current) box.current?.focus();"), "open: the focus in the box");
	// App holds the note per Build: a tab change keeps it, closing the window clears it, sending clears it.
	const app = read("./App.tsx");
	assert.ok(app.includes("note={asks[build.id]?.note ?? \"\"} onNote={(note) => patchAsk(build.id, { note })} asking={asks[build.id]?.open ?? false} onAsk={(open) => patchAsk(build.id, { open })}"));
	assert.ok(app.includes("useEffect(() => {\n\t\tif (!modal) setAsks({});\n\t}, [modal === undefined]);"));
	assert.ok(app.includes("// The note is saved: the box closes and clears.\n\t\t\tpatchAsk(build.id, { note: \"\", open: false });"));
	// D4: none while building, through BuildReview.
	const props = { build: { id: "b1", status: "active" as const, baseBranch: "main", branch: "b", ready: false }, title: "Plan", review: review(ff), loading: false, onRefresh: noop, onMerge: noop, onRequestChanges: noop, note: "", onNote: noop, asking: false, onAsk: noop };
	assert.doesNotMatch(render(BuildReview, props), /worker-bar/);
	// Refresh changes: first in "…", only on Review, "Refreshing…" while it runs, then the focus on "…" whatever happened.
	const actions = (extra: object) => render(modal.BuildActions, { build: { status: "active", live: true }, onStop: noop, onDiscard: noop, ...extra });
	assert.deepEqual(buttons(actions({})), ["Pause Build", "Discard Build…"]);
	assert.deepEqual(buttons(actions({ refresh: { busy: false, onRefresh: noop } })), ["Refresh changes", "Pause Build", "Discard Build…"]);
	assert.match(actions({ refresh: { busy: true, onRefresh: noop } }), /aria-disabled="true" aria-busy="true">Refreshing…<\/button><button type="button" class="worker-act" aria-disabled="true">Pause Build/);
	assert.ok(app.includes('{...(tab === "review" ? { refresh: { busy: r?.loading === true, onRefresh: () => void loadReview(build.id) } } : {})}'));
	assert.ok(read("./WorkerModal.tsx").includes("if (refreshing || !refreshed.current) return;\n\t\trefreshed.current = false;\n\t\tsettleFocus(\"more\");"));
	assert.doesNotMatch(source, />Refresh</, "no Refresh button in the bar");
});

test("Orders T13: the order line sits after the refusal and before the tabs on every tab, with the user's message beside its words", () => {
	const order = { order: { id: "r-0123456789ab", phase: "open" as const, build: false, merge: true, buildId: "b1", conversation: "Header work", conversationId: "c1", said: "merge it" }, onCancel: async () => undefined, onSwitch: async () => undefined, onShowFiles: noop, onOpen: noop };
	for (const [kind, tabs] of [["planner", ["chat", "plan", "notes"]], ["build", ["chat", "tasks", "review"]]] as const) {
		for (const tab of tabs) {
			const html = render(modal.WorkerModal, { ...base, kind, tab, error: "No.", order, children: "body" });
			const error = html.indexOf('class="error worker-error"'), line = html.indexOf('class="order-line"'), list = html.indexOf('role="tablist"');
			assert.ok(error > 0 && error < line && line < list, `${kind}/${tab}: error, then the line, then the tabs`);
			assert.match(html, /<span class="order-beside">“merge it”<\/span>/);
		}
	}
	assert.doesNotMatch(render(modal.WorkerModal, { ...base, children: "body" }), /order-line/);
});

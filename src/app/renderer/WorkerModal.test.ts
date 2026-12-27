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

const base = { open: true, kind: "planner" as const, state: "Asking you", conversation: "Header work", title: "Shape <the> cap", tab: "chat" as const, others: [], onTab: noop, onClose: noop };

test("M10b T9: the modal's header: the kind chip, the state in words, · from <conversation>, the title; Close; no count when nothing else needs you", () => {
	const html = render(modal.WorkerModal, { ...base, children: createElement("p", null, "panel") });
	assert.match(html, /^<dialog class="dialog worker-modal" data-kind="planner" aria-labelledby="([^"]+)-title"><header class="worker-header"><div class="worker-heading"><p class="worker-line"><span class="mode-word">Planner<\/span><span class="worker-state">Asking you<\/span><span class="worker-from">· from Header work<\/span><\/p><h2 id="\1-title" class="worker-title">Shape &lt;the&gt; cap<\/h2>/);
	assert.deepEqual(buttons(html), ["[x] Close", "Chat", "Plan", "Notes"]);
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
	assert.deepEqual(buttons(build).slice(1), ["Chat", "Plan &amp; tasks", "Review"]);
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
	// Only reads: the plans a tab shows. Every action is a callback the window confirms in main.
	assert.deepEqual([...new Set(source.match(/window\.lokkit\.\w+/g))], ["window.lokkit.getPlan"]);
	assert.doesNotMatch(source, /mergeBuild|discardBuild|approveBuild|dangerouslySetInnerHTML|style=/);
	const dialog = rule(".dialog.worker-modal");
	assert.match(dialog, /inset: var\(--space-6\);/);
	// M10d: modal glass, at most --size-modal wide and centred, fading in and lifting as it opens; still while
	// reduced motion asks.
	assert.match(dialog, /width: min\(100% - 2 \* var\(--space-6\), var\(--size-modal\)\);/);
	// The glass and motion are .dialog's, shared with every dialog; the modal's own rule out-ranks .dialog's width.
	assert.match(dialog, /padding: 0;/);
	assert.match(rule(".dialog"), /background: linear-gradient\(135deg, var\(--glass-sheen\), transparent 45%\), linear-gradient\(var\(--glass-fill-modal\), var\(--glass-fill-modal\)\), var\(--ambient-base\);\s*border: 1px solid var\(--glass-stroke\);\s*border-radius: var\(--radius-xl\);\s*box-shadow: var\(--shadow-modal\);/);
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");
	assert.match(css, /@starting-style \{\s*\.dialog\[open\] \{\s*opacity: 0;\s*translate: 0 var\(--space-2\);/);
	assert.match(rule(".dialog[open]"), /transition: opacity var\(--duration-modal\) var\(--ease-out\), translate var\(--duration-modal\) var\(--ease-out\);/);
	assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.dialog\[open\],[^{]*\{\s*transition: none;/);
	assert.match(rule(".worker-tab[aria-selected=\"true\"]"), /box-shadow: inset 0 -2px 0 var\(--ink\);/);
	for (const token of ["--attention", "--attention-tint", "--radius-pill", "--size-control"]) assert.ok(rule(".worker-count").includes(`var(${token})`), token);
	for (const selector of [".dialog.worker-modal", ".worker-header", ".worker-count", ".worker-bubble", ".worker-tab", ".worker-panel", ".worker-title"]) {
		assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb\(|hsl|animation/i, selector);
	}
});

test("M10b T9: a planner's tabs: its saved log read-only with no composer; its latest plan in the modal (no ← Plans, Clear draft, ApproveBuild when requested) or No plan yet; its own notes", () => {
	// Chat, read-only.
	const events = [{ type: "user" as const, id: "u", text: "Plan the cap" }, { type: "text" as const, id: "a", text: "Saved <b>it</b>." }];
	const log = render(modal.SavedLog, { events, ended: "This planner has ended." });
	assert.match(log, /Plan the cap/);
	assert.match(log, /<p class="muted worker-ended">This planner has ended\.<\/p>/);
	assert.doesNotMatch(log, /<textarea|<button/);
	assert.match(render(modal.SavedLog, { events: undefined, ended: "x" }), /Loading…/);
	assert.match(render(modal.SavedLog, { events: null, ended: "x" }), /Lokkit has no saved record of this worker\./);
	// Plan.
	const plan = (id: string, createdAt: string, extra: object = {}) => ({ id, thread: "t1", title: `Plan ${id}`, status: "draft" as const, sha256: "a".repeat(64), bytes: 1, taskCount: 2, createdAt, ...extra });
	const plans = [plan("p-old", "2026-12-18T00:00:00.000Z"), plan("p-new", "2026-12-19T00:00:00.000Z", { buildRequest: { cli: "codex" as const, at: "t" } }), plan("p-other", "2026-12-20T00:00:00.000Z", { thread: "t2" })];
	assert.equal(modal.latestPlan(plans, "t1")?.id, "p-new");
	assert.equal(modal.latestPlan(plans, undefined), undefined);
	const detail = { builds: [], threadName: () => "Planner", onClear: async () => undefined, onRestore: async () => undefined, onApprove: noop, connected: ["codex"] as const };
	const tab = render(modal.PlannerPlan, { ...detail, plans, thread: "t1" });
	assert.match(tab, /<h2 class="plan-title">Plan p-new<\/h2>/);
	assert.doesNotMatch(tab, /← Plans/);
	assert.ok(buttons(tab).includes("Approve Build") && buttons(tab).includes("Clear draft"), buttons(tab).join());
	assert.match(render(modal.PlannerPlan, { ...detail, plans, thread: "none" }), /No plan yet\. The planner saves one when it&#x27;s ready\./);
	// Notes: its own, grouped.
	const notes = [{ id: "n1", thread: "t1", type: "decision" as const, text: "Cap at <3>", createdAt: "2026-12-19T00:00:00.000Z" }, { id: "n2", thread: "t2", type: "decision" as const, text: "Other", createdAt: "2026-12-19T00:00:00.000Z" }];
	const own = render(modal.PlannerNotes, { notes, thread: "t1" });
	assert.match(own, /<h2>Decisions \(1\)<\/h2>/);
	assert.match(own, /Cap at &lt;3&gt;/);
	assert.doesNotMatch(own, /Other/);
	assert.match(render(modal.PlannerNotes, { notes, thread: "t3" }), /No notes yet\./);
});

// ── M10b T10: a Build's tabs and header actions ──

const ok = (tasks: { id: string; title: string }[]) => ({ ok: true as const, plan: {} as never, text: "", tasks: tasks.map((t) => ({ ...t, metadata: {} as never })), warnings: [] });
const build = (extra: object = {}) => ({ id: "b1", status: "active" as const, live: true, ticks: [{ task: "t1", commit: "abcdef1234" }], ...extra });

test("M10b T10: header actions by status: Stop while running, Resume while paused, Discard while active; none when merged or discarded; busy disables all", () => {
	const actions = (b: object, busy?: "stop" | "resume" | "discard") => buttons(render(modal.BuildActions, { build: build(b) as never, busy, onStop: noop, onResume: noop, onDiscard: noop }));
	assert.deepEqual(actions({}), ["Stop", "Discard"]);
	assert.deepEqual(actions({ live: false }), ["Resume", "Discard"]);
	assert.deepEqual(actions({ status: "merged" }), []);
	assert.deepEqual(actions({ status: "discarded", live: false }), []);
	const busy = render(modal.BuildActions, { build: build() as never, busy: "stop", onStop: noop, onResume: noop, onDiscard: noop });
	assert.match(busy, /disabled="" aria-busy="true">Stopping…<\/button><button[^>]*disabled="">Discard/);
	assert.deepEqual([modal.buildEndedLine("active"), modal.buildEndedLine("merged"), modal.buildEndedLine("discarded")],
		["This Build is paused. Resume it to continue.", "This Build was merged.", "This Build was discarded."]);
});

test("M10b T10: Plan & tasks: each task with ✓ and its commit when done; a waiting revision shows the reason, Kept, Added and Removed, Approve revision… and Dismiss", () => {
	const plan = ok([{ id: "t1", title: "Add <cap>" }, { id: "t2", title: "Wire it" }, { id: "t3", title: "Drop it" }]);
	const plain = render(modal.BuildTasks, { build: build(), plan, onApproveRevision: noop, onDismiss: noop });
	assert.match(plain, /<h3>Tasks \(3\)<\/h3><ol class="plan-tasks"><li data-done="true">Add &lt;cap&gt;<span class="plan-task-done"> <span aria-hidden="true">✓<\/span><span class="visually-hidden">done, commit<\/span> <code>abcdef1<\/code><\/span><\/li><li>Wire it<\/li>/);
	assert.doesNotMatch(plain, /Plan change|<button/);
	assert.match(render(modal.BuildTasks, { build: build(), plan: undefined, onApproveRevision: noop, onDismiss: noop }), /Loading…/);
	const revision = ok([{ id: "t1", title: "Add <cap>" }, { id: "t2", title: "Wire it" }, { id: "t4", title: "Test it" }]);
	const change = build({ planChange: { reason: "The <API> moved.", at: "t", delivered: true, revision: "p-rev" } });
	const html = render(modal.BuildTasks, { build: change as never, plan, revision, onApproveRevision: noop, onDismiss: noop });
	assert.match(html, /<section class="worker-revision" aria-label="Plan change"><h3>Plan change<\/h3><p>The &lt;API&gt; moved\.<\/p>/);
	assert.match(html, /<h3>Kept \(2\)<\/h3><ul class="plan-tasks"><li>Add &lt;cap&gt;<\/li><li>Wire it<\/li><\/ul>/);
	assert.match(html, /<h3>Added \(1\)<\/h3><ul class="plan-tasks"><li>Test it<\/li><\/ul>/);
	assert.match(html, /<h3>Removed \(1\)<\/h3><ul class="plan-tasks"><li>Drop it<\/li><\/ul>/);
	assert.deepEqual(buttons(html), ["Approve revision…", "Dismiss"]);
	// A plan change with no revision yet: Dismiss only; Approve revision… only while a revision waits.
	assert.deepEqual(buttons(render(modal.BuildTasks, { build: build({ planChange: { reason: "r", at: "t", delivered: false } }) as never, plan, onApproveRevision: noop, onDismiss: noop })), ["Dismiss"]);
	assert.match(render(modal.BuildTasks, { build: change as never, plan, revision, busy: "approve", onApproveRevision: noop, onDismiss: noop }), /aria-busy="true">Approving…/);
	// A merged Build's plan change is history: nothing to approve.
	assert.deepEqual(buttons(render(modal.BuildTasks, { build: { ...change, status: "merged" } as never, plan, revision, onApproveRevision: noop, onDismiss: noop })), []);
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

test("L29: a planner's header action: End planner while it runs, Ending…, Resume once ended and saved, Resuming…, and neither with nothing saved; busy never uses disabled", () => {
	const actions = (props: object) => render(modal.PlannerActions, { running: true, resumable: true, onEnd: noop, onResume: noop, ...props });
	assert.deepEqual(buttons(actions({})), ["End planner"]);
	assert.deepEqual(buttons(actions({ running: false })), ["Resume"]);
	assert.deepEqual(buttons(actions({ running: false, resumable: false })), []);
	assert.match(actions({ busy: "end" }), /aria-disabled="true" aria-busy="true">Ending…<\/button>/);
	assert.match(actions({ running: false, busy: "resume" }), /aria-disabled="true" aria-busy="true">Resuming…<\/button>/);
	assert.match(actions({ blocked: true }), /aria-disabled="true">End planner<\/button>/);
	for (const props of [{}, { busy: "end" }, { running: false }]) assert.doesNotMatch(actions(props), / disabled=/, "focus stays on it");
	assert.match(actions({}), /<span class="visually-hidden" role="status"><\/span>/, "nothing is said until it ends");
	const html = render(modal.WorkerModal, { ...base, actions: createElement(modal.PlannerActions, { running: true, resumable: true, onEnd: noop, onResume: noop }), children: null });
	assert.deepEqual(buttons(html).slice(0, 2), ["End planner", "[x] Close"]);
});

test("Orders T13: the order line sits after the refusal and before the tabs on every tab, with the user's message beside its words", () => {
	const order = { order: { id: "r-0123456789ab", phase: "open" as const, build: false, merge: true, buildId: "b1", conversation: "Header work", conversationId: "c1", said: "merge it" }, onCancel: async () => undefined, onOpen: noop };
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

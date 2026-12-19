import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { render } from "./render.ts";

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
	assert.deepEqual(buttons(html), ["Close", "Chat", "Plan", "Notes"]);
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
	assert.doesNotMatch(source, /window\.lokkit|mergeBuild|discardBuild|approveBuild|dangerouslySetInnerHTML|style=/);
	const dialog = rule(".worker-modal");
	assert.match(dialog, /inset: var\(--space-6\);/);
	assert.match(dialog, /background: var\(--color-bg\);/);
	assert.match(rule(".worker-tab[aria-selected=\"true\"]"), /box-shadow: inset 0 -2px 0 var\(--color-text\);/);
	for (const token of ["--color-warning-bg", "--color-warning-text", "--space-6"]) assert.ok(rule(".worker-count").includes(`var(${token})`), token);
	for (const selector of [".worker-modal", ".worker-header", ".worker-count", ".worker-bubble", ".worker-tab", ".worker-panel", ".worker-title"]) {
		assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i, selector);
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

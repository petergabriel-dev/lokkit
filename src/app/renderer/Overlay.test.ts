import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ClosedRow, OpenRow, OverlayView, RecentRow } from "../preload/strip.ts";
import { iconWords, render } from "./render.ts";

const { dismissKey, Overlay, outsideClick } = await import("./Overlay.tsx");

const nothing = () => {};
const NOW = new Date("2026-12-27T15:00:00Z");
const draw = (view: OverlayView) => iconWords(render(Overlay, {
	view, now: NOW, onSelect: nothing, onStop: nothing, onOpenRecent: nothing, onOpenAnother: nothing, onDismiss: nothing, onNote: nothing,
}));
const closed = (id: number, name: string, extra: Partial<ClosedRow> = {}): ClosedRow => ({ id, name, mark: "ring", agents: ["claude"], workingMs: 12 * 60_000, needs: false, ...extra });
const open = (id: number, name: string, extra: Partial<OpenRow> = {}): OpenRow => ({ id, name, mark: "folder", state: "", current: false, ...extra });
const recent = (n: number): RecentRow[] => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, name: `old-${i}`, lastActiveAt: `2026-12-27T14:${String(50 - i).padStart(2, "0")}:00Z` }));
const list = (extra: Partial<NonNullable<OverlayView["list"]>> = {}) => ({ closed: [], open: [open(1, "tidepool", { current: true })], recent: [], ...extra });
const sections = (html: string) => [...html.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]);

test("list: Closed, not finished; Open; Recent; and the footer, in a dialog named Projects", () => {
	const html = draw({ short: false, list: list({
		closed: [closed(2, "field-recorder", { agents: ["claude", "codex"] }), closed(3, "invoice-parser", { mark: "folder", agents: [], workingMs: undefined, needs: true })],
		open: [open(1, "tidepool", { current: true, mark: "ring" }), open(4, "ledger", { state: "needs" }), open(5, "atlas", { state: "working", mark: "ring" }), open(6, "notes", { state: "finished" })],
		recent: [{ id: 7, name: "idle-tab", lastActiveAt: "2026-12-27T14:55:00Z" }, { key: "k1", name: "saved" }],
	}) });
	assert.match(html, /^<div class="overlay"><div class="overlay-pane overlay-list" role="dialog" aria-label="Projects">/);
	assert.deepEqual(sections(html), ["Closed, not finished", "Open", "Recent"]);
	// Closed: the ring, the name, the agents and time from CLI_LABELS, and Stop named for its project.
	assert.ok(html.includes('<li><button type="button" class="overlay-row"><span class="overlay-mark" data-ring="true" aria-hidden="true">[loader-circle]</span><span class="overlay-name"><span class="overlay-cut">field-recorder</span><span class="overlay-line overlay-cut">Claude Code, Codex · 12 min</span></span></button><button type="button" class="button" aria-label="Stop agents in field-recorder">Stop</button></li>'));
	assert.ok(html.includes('<span class="overlay-cut">invoice-parser</span></span><span class="overlay-word" data-state="needs">Needs you</span></button>'), "Needs you instead of the line");
	// Open: the state word, and the check and aria-current on the tab in view.
	assert.ok(html.includes('<button type="button" class="overlay-row" aria-current="true"><span class="overlay-mark" data-ring="true" aria-hidden="true">[loader-circle]</span><span class="overlay-name"><span class="overlay-cut">tidepool</span></span>[check]</button>'));
	for (const [name, state, word] of [["ledger", "needs", "Needs you"], ["atlas", "working", "Working"], ["notes", "finished", "Finished"]]) {
		assert.ok(html.includes(`<span class="overlay-cut">${name}</span></span><span class="overlay-word" data-state="${state}">${word}</span></button>`), name);
	}
	// Recent: ago()'s time, or none without a date.
	assert.ok(html.includes('<span class="overlay-cut">idle-tab</span></span><span class="overlay-line">5 minutes ago</span></button>'));
	assert.ok(html.includes('<span class="overlay-cut">saved</span></span></button>'));
	assert.ok(html.endsWith('<div class="overlay-foot"><button type="button" class="overlay-row"><span class="overlay-mark" aria-hidden="true">[plus]</span><span class="overlay-name">Open another project</span></button></div></div></div>'));
});

test("list: empty sections are left out; Recent shows 3 rows, 1 when short, none with 6 open tabs", () => {
	assert.deepEqual(sections(draw({ short: false, list: list() })), ["Open"]);
	const rows = (html: string) => (html.match(/class="overlay-cut">old-/g) ?? []).length;
	assert.equal(rows(draw({ short: false, list: list({ recent: recent(5) }) })), 3);
	assert.equal(rows(draw({ short: true, list: list({ recent: recent(5) }) })), 1);
	const six = Array.from({ length: 6 }, (_, i) => open(i + 1, `p${i}`, { current: i === 0 }));
	assert.equal(rows(draw({ short: false, list: list({ open: six, recent: recent(5) }) })), 0);
	assert.deepEqual(sections(draw({ short: false, list: list({ open: six, recent: recent(5) }) })), ["Open"]);
	assert.equal(rows(draw({ short: false, list: list({ open: six.slice(0, 5), recent: recent(5) }) })), 3);
});

test("note: working and needs, each labelled by its first sentence, with Stop agents and Keep", () => {
	const working = draw({ short: false, note: { kind: "working", name: "tidepool", id: 1 } });
	assert.match(working, /^<div class="overlay"><div class="overlay-pane overlay-note" role="dialog" aria-labelledby="([^"]+)"><p><strong id="\1">tidepool is still working\.<\/strong> Its tab comes back when the agent finishes or needs you\.<\/p>/);
	assert.ok(working.includes('<div class="overlay-actions"><button type="button" class="button">Stop agents</button><button type="button" class="button button-quiet overlay-keep">Keep working</button></div>'));
	const needs = draw({ short: false, note: { kind: "needs", name: "tidepool", id: 1 } });
	assert.match(needs, /<strong id="[^"]+">tidepool still needs you\.<\/strong> It waits in the list of projects until you answer\.<\/p>/);
	assert.ok(needs.includes(">Keep waiting</button>"));
	// Never with the list.
	const both = draw({ short: false, note: { kind: "needs", name: "tidepool", id: 1 }, list: list() });
	assert.ok(!both.includes("overlay-list"));
	assert.equal(draw({ short: false }), '<div class="overlay"></div>');
});

test("invariant 10: worst-case names are plain text, whole in the text and in Stop's name", () => {
	const names = ["<img src=x onerror=alert(1)>", "a\"b&c'd", "x".repeat(300), "ünïcødé · 名前 · 🚀"];
	const html = draw({ short: false, list: list({ closed: names.map((name, i) => closed(i + 10, name)), open: names.map((name, i) => open(i + 20, name)), recent: names.map((name, i) => ({ key: `k${i}`, name })) }) });
	assert.doesNotMatch(html, /<img|<script/);
	assert.ok(html.includes('aria-label="Stop agents in &lt;img src=x onerror=alert(1)&gt;"'));
	assert.ok(html.includes('aria-label="Stop agents in a&quot;b&amp;c&#x27;d"'));
	assert.ok(html.includes(`<span class="overlay-cut">${"x".repeat(300)}</span>`), "the CSS shortens it, never the text");
	assert.ok(draw({ short: false, note: { kind: "working", name: "<b>x</b>", id: 1 } }).includes("&lt;b&gt;x&lt;/b&gt; is still working."));
});

test("dismiss: Escape and a click outside the pane ask main; another key, or a click inside, doesn't", () => {
	let asked = 0;
	const dismiss = () => asked++;
	let prevented = 0;
	const key = (name: string) => ({ key: name, preventDefault: () => prevented++ });
	dismissKey(key("Escape"), dismiss);
	assert.deepEqual([asked, prevented], [1, 1]);
	dismissKey(key("Enter"), dismiss);
	dismissKey(key("ArrowDown"), dismiss);
	assert.deepEqual([asked, prevented], [1, 1]);
	const page = {}, pane = {};
	outsideClick({ target: page, currentTarget: page }, dismiss);
	assert.equal(asked, 2);
	outsideClick({ target: pane, currentTarget: page }, dismiss);
	assert.equal(asked, 2);
	// Wired: Escape anywhere in the page, a click on the page itself; the focus starts on Keep or the first row.
	const source = readFileSync(new URL("./Overlay.tsx", import.meta.url), "utf8");
	assert.ok(source.includes('document.addEventListener("keydown", key);') && source.includes('return () => document.removeEventListener("keydown", key);'));
	assert.ok(source.includes('<div className="overlay" ref={page} onClick={(event) => outsideClick(event, onDismiss)}>'));
	assert.ok(source.includes('querySelector<HTMLElement>(".overlay-keep, .overlay-row")?.focus()'));
});

test("overlay styles: a float pane with no blur, the page see-through, rows on the float fills, and the Reduce blocks", () => {
	const css = readFileSync(new URL("./strip.css", import.meta.url), "utf8");
	assert.match(css, /html\[data-page="overlay"\],\s*html\[data-page="overlay"\] body \{\s*background: none;/);
	assert.doesNotMatch(css, /backdrop-filter|blur\(/);
	assert.match(css, /\.overlay-pane \{[^}]*width: var\(--size-pane\);[^}]*max-height: calc\(100% - var\(--space-8\) - var\(--space-6\)\);[^}]*background: linear-gradient\(var\(--glass-fill-modal\), var\(--glass-fill-modal\)\), var\(--ambient-base\);[^}]*box-shadow: var\(--shadow-modal\);/);
	assert.match(css, /\.overlay-row \{[^}]*min-height: var\(--size-option\);/);
	assert.match(css, /\.overlay-row:hover \{\s*background: var\(--float-hover\);/);
	assert.match(css, /\.overlay-row:active \{\s*background: var\(--float-selected\);/);
	assert.match(css, /\.overlay-row:focus-visible \{\s*outline: 2px solid var\(--focus\);\s*outline-offset: -2px;/);
	const solid = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"), css.indexOf("@media (prefers-reduced-motion"));
	assert.match(solid, /\.overlay-pane \{\s*background: var\(--surface-solid-raised\);/);
	const motion = css.slice(css.indexOf("@media (prefers-reduced-motion"));
	assert.ok(motion.includes(".overlay-row") && motion.includes(".overlay-mark[data-ring] .icon"));
	// The page sets its kind before the first paint.
	const page = readFileSync(new URL("./stripPage.tsx", import.meta.url), "utf8");
	assert.ok(page.includes('const overlay = location.hash === "#overlay";\nif (overlay) document.documentElement.dataset.page = "overlay";'));
});

import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { TabsView, TabView } from "../preload/strip.ts";
import { iconWords, render } from "./render.ts";

const { Strip } = await import("./Strip.tsx");

const nothing = () => {};
const tab = (id: number, name: string, extra: Partial<TabView> = {}): TabView => ({ id, name, project: true, selected: false, mark: "folder", state: "", back: false, ...extra });
const view = (tabs: TabView[], extra: Partial<TabsView> = {}): TabsView => ({ tabs, closed: { needs: 0, working: 0 }, fullScreen: false, welcome: false, ...extra });
const draw = (v: TabsView) => render(Strip, { view: v, onSelect: nothing, onClose: nothing, onAdd: nothing, onMenu: nothing });
const tabs = (html: string) => [...html.matchAll(/<button type="button" role="tab"[^>]*>/g)].map((m) => m[0]);

test("strip: one tab, selected: the window buttons' space, a tablist named Projects, the tab with its close button, and +", () => {
	const html = draw(view([tab(1, "tidepool", { selected: true })]));
	assert.equal(iconWords(html), [
		'<div class="strip"><div class="strip-buttons" aria-hidden="true"></div>',
		'<div class="strip-tabs" role="tablist" aria-label="Projects">',
		'<div class="tab" data-selected="true">',
		'<button type="button" role="tab" class="tab-main" aria-selected="true" tabindex="0" aria-label="tidepool" title="tidepool">',
		'<span class="tab-mark" aria-hidden="true">[folder]</span><span class="tab-name">tidepool</span></button>',
		'<button type="button" class="tab-close" aria-label="Close tidepool" tabindex="0">[x]</button></div></div>',
		'<button type="button" class="button button-quiet button-icon strip-add">[plus] Open another project</button></div>',
	].join(""));
});

test("strip: three tabs: only the selected tab and its close button are in the Tab order", () => {
	const html = draw(view([tab(1, "tidepool"), tab(2, "field-recorder", { selected: true }), tab(3, "invoice-parser")]));
	assert.deepEqual(tabs(html).map((b) => /aria-selected="(\w+)" tabindex="(-?\d)"/.exec(b)!.slice(1)), [["false", "-1"], ["true", "0"], ["false", "-1"]]);
	assert.deepEqual([...html.matchAll(/class="tab-close" aria-label="([^"]+)" tabindex="(-?\d)"/g)].map((m) => [m[1], m[2]]), [["Close tidepool", "-1"], ["Close field-recorder", "0"], ["Close invoice-parser", "-1"]]);
	assert.equal((html.match(/data-selected/g) ?? []).length, 1);
});

test("strip: twelve tabs all draw, in order; the fit rule (task 11) decides which show", () => {
	const twelve = Array.from({ length: 12 }, (_, i) => tab(i + 1, `project-${i + 1}`, { selected: i === 11 }));
	const html = draw(view(twelve));
	assert.deepEqual(tabs(html).map((b) => /aria-label="([^"]+)"/.exec(b)![1]), twelve.map((t) => t.name));
});

test("strip: the empty \"Open a project\" tab, and full screen drops the window buttons' space", () => {
	const html = draw(view([tab(1, "Open a project", { project: false, selected: true })], { fullScreen: true }));
	assert.match(html, /^<div class="strip" data-full-screen="true">/);
	assert.match(html, /aria-label="Open a project" title="Open a project"/);
	assert.match(html, /aria-label="Close Open a project"/);
});

test("strip: invariant 10: worst-case names stay plain text, whole in the name, the title and the accessible name", () => {
	const names = ["<img src=x onerror=alert(1)>", "a\"b&c'd", "x".repeat(300), "ünïcødé · 名前 · 🚀", "  spaced  "];
	const html = draw(view(names.map((name, i) => tab(i + 1, name, { selected: i === 0 }))));
	assert.doesNotMatch(html, /<img|<script/);
	assert.match(html, /aria-label="&lt;img src=x onerror=alert\(1\)&gt;" title="&lt;img src=x onerror=alert\(1\)&gt;"/);
	assert.match(html, /aria-label="a&quot;b&amp;c&#x27;d"/);
	assert.ok(html.includes(`<span class="tab-name">${"x".repeat(300)}</span>`), "the CSS shortens it, never the text");
	assert.match(html, /aria-label="ünïcødé · 名前 · 🚀"/);
});

test("strip: each tab's accessible name is its name; its state joins it in task 10", () => {
	const html = draw(view([tab(1, "tidepool", { selected: true }), tab(2, "field-recorder")]));
	assert.deepEqual(tabs(html).map((b) => /aria-label="([^"]+)"/.exec(b)![1]), ["tidepool", "field-recorder"]);
});

test("strip: its styles use tokens only, keep the inset ring, and list every transition and fill in the Reduce blocks", () => {
	const css = readFileSync(new URL("./strip.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").trim();
	assert.match(css, /^@import "\.\/tokens\.css";\s*@import "\.\/app\.css";/);
	assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, "no colour outside tokens.css");
	for (const [, value] of css.matchAll(/transition:\s*([^;]+);/g)) {
		if (value !== "none") assert.match(value!, /^background-color var\(--duration-fade\) var\(--ease-out\)$/);
	}
	assert.match(css, /\.tab-main:focus-visible,\s*\.tab-close:focus-visible,\s*\.strip \.button:focus-visible \{\s*outline: 2px solid var\(--focus\);\s*outline-offset: -2px;/);
	const motion = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
	for (const selector of [".tab", ".tab-close"]) assert.ok(motion.includes(selector), selector);
	const solid = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"), css.indexOf("@media (prefers-reduced-motion"));
	for (const selector of [".tab:hover", ".tab[data-selected]", ".tab-close:hover"]) assert.ok(solid.includes(selector), selector);
	assert.match(css, /\.strip \{[^}]*app-region: drag;/);
	assert.match(css, /\.strip-add,\s*\.tab \{[^}]*app-region: no-drag;/);
});

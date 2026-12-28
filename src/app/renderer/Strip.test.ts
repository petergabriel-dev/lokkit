import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { TabsView, TabView } from "../preload/strip.ts";
import { iconWords, render } from "./render.ts";

const { Strip } = await import("./Strip.tsx");

const nothing = () => {};
const tab = (id: number, name: string, extra: Partial<TabView> = {}): TabView => ({ id, name, project: true, selected: false, mark: "folder", state: "", back: false, ...extra });
const view = (tabs: TabView[], extra: Partial<TabsView> = {}): TabsView => ({ tabs, closed: { needs: 0, working: 0 }, fullScreen: false, welcome: false, settings: false, ...extra });
const draw = (v: TabsView, width = 1440, listOpen = false) => render(Strip, { view: v, width, listOpen, onSelect: nothing, onClose: nothing, onAdd: nothing, onMenu: nothing, onToggleList: nothing, onSettings: nothing });
const ARROW = '<button type="button" class="button button-quiet strip-projects" aria-haspopup="dialog" aria-expanded="false" aria-label="Projects">[chevron-down]</button>';
const GEAR = '<button type="button" aria-pressed="false" class="button button-quiet button-icon strip-settings">[settings] Settings</button>';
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
		'<button type="button" class="button button-quiet button-icon strip-add">[plus] Open another project</button>',
		ARROW,
		GEAR,
		'<div class="visually-hidden" aria-live="polite"></div></div>',
	].join(""));
});

test("strip: three tabs: only the selected tab and its close button are in the Tab order", () => {
	const html = draw(view([tab(1, "tidepool"), tab(2, "field-recorder", { selected: true }), tab(3, "invoice-parser")]));
	assert.deepEqual(tabs(html).map((b) => /aria-selected="(\w+)" tabindex="(-?\d)"/.exec(b)!.slice(1)), [["false", "-1"], ["true", "0"], ["false", "-1"]]);
	assert.deepEqual([...html.matchAll(/class="tab-close" aria-label="([^"]+)" tabindex="(-?\d)"/g)].map((m) => [m[1], m[2]]), [["Close tidepool", "-1"], ["Close field-recorder", "0"], ["Close invoice-parser", "-1"]]);
	assert.equal((html.match(/data-selected/g) ?? []).length, 1);
});

test("strip: twelve tabs: those that fit show, the selected one always, and the ProjectsButton counts the rest", () => {
	const twelve = Array.from({ length: 12 }, (_, i) => tab(i + 1, `project-${i + 1}`, { selected: i === 11, ...(i === 9 ? { state: "needs" as const } : {}) }));
	const names = (html: string) => tabs(html).map((b) => /aria-label="([^"]+)"/.exec(b)![1]);
	assert.deepEqual(names(draw(view(twelve), 1440)), ["project-1", "project-2", "project-3", "project-4", "project-5", "project-6", "project-7", "project-12"]);
	assert.deepEqual(names(draw(view(twelve), 900)), ["project-1", "project-2", "project-3", "project-12"]);
	assert.ok(iconWords(draw(view(twelve), 900)).includes(
		'<button type="button" class="button button-quiet strip-projects" aria-haspopup="dialog" aria-expanded="false" aria-label="Projects, 1 needs you, 8 more">'
		+ '<span class="strip-projects-needs">1 needs you</span><span>8 more</span>[chevron-down]</button>',
	), "project-10 needs you, out of sight");
	// The roving tabindex runs over the tabs shown.
	assert.equal(tabs(draw(view(twelve), 900)).filter((b) => b.includes('tabindex="0"')).length, 1);
});

test("strip: the ProjectsButton: just the arrow, closed tabs' words, and expanded", () => {
	const one = [tab(1, "tidepool", { selected: true })];
	assert.ok(iconWords(draw(view(one))).includes(ARROW), "nothing to say");
	assert.ok(iconWords(draw(view(one, { closed: { needs: 2, working: 1 } }))).includes(
		'aria-label="Projects, 2 need you, 1 working in background"><span class="strip-projects-needs">2 need you</span><span>1 working in background</span>[chevron-down]</button>',
	));
	assert.match(draw(view(one), 1440, true), /class="button button-quiet strip-projects" aria-haspopup="dialog" aria-expanded="true"/);
	const css = readFileSync(new URL("./strip.css", import.meta.url), "utf8");
	assert.match(css, /\.strip-projects \{[^}]*height: var\(--size-tab\);[^}]*margin-inline-start: auto;[^}]*font: var\(--type-caption\);[^}]*white-space: nowrap;/);
	assert.match(css, /\.strip-projects\[aria-expanded="true"\] \{\s*color: var\(--ink\);\s*background: var\(--glass-fill\);/);
	assert.match(css, /\.tab-state\[data-state="needs"\] \.tab-slim,\s*\.strip-projects-needs \{\s*color: var\(--attention\);/, "the Needs you pill, reused");
	const solid = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"), css.indexOf("@media (prefers-reduced-motion"));
	assert.ok(solid.includes('.strip-projects[aria-expanded="true"]') && solid.includes(".strip-projects-needs"));
	assert.ok(css.slice(css.indexOf("@media (prefers-reduced-motion")).includes(".strip-projects"));
	assert.match(css, /\.strip-add,\s*\.strip-projects,\s*\.strip-settings,\s*\.tab \{[^}]*app-region: no-drag;/);
	// The page fits again on each resize.
	const page = readFileSync(new URL("./stripPage.tsx", import.meta.url), "utf8");
	assert.ok(page.includes('window.addEventListener("resize", resized);') && page.includes('return () => window.removeEventListener("resize", resized);'));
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

test("strip: each tab's accessible name and title carry its state; working joins the name; colour is never the only signal", () => {
	const html = draw(view([
		tab(1, "tidepool", { selected: true, mark: "ring" }),
		tab(2, "field-recorder", { state: "needs" }),
		tab(3, "invoice-parser", { state: "needs", mark: "ring" }),
		tab(4, "ledger", { state: "finished" }),
		tab(5, "quiet"),
	]));
	assert.deepEqual(tabs(html).map((b) => [/aria-label="([^"]+)"/.exec(b)![1], /title="([^"]+)"/.exec(b)![1]]), [
		["tidepool, working", "tidepool"],
		["field-recorder, needs you", "field-recorder · Needs you"],
		["invoice-parser, needs you, working", "invoice-parser · Needs you"],
		["ledger, finished", "ledger · Finished"],
		["quiet", "quiet"],
	]);
});

test("strip: a state, wide and slim: the pill and the slim mark both draw, hidden from the accessible tree; CSS picks one at 190 px", () => {
	const html = iconWords(draw(view([tab(1, "a", { selected: true }), tab(2, "beta", { state: "needs" }), tab(3, "gamma", { state: "finished" })])));
	assert.ok(html.includes('<div class="tab" data-state="needs">'));
	assert.ok(html.includes('<span class="tab-name">beta</span><span class="tab-state" data-state="needs" aria-hidden="true"><span class="tab-pill">Needs you</span><span class="tab-slim">!</span></span></button>'));
	assert.ok(html.includes('<span class="tab-name">gamma</span><span class="tab-state" data-state="finished" aria-hidden="true"><span class="tab-pill">Finished</span><span class="tab-slim">[check]</span></span></button>'));
	assert.equal(html.match(/class="tab-state"/g)?.length, 2, "no state, no pill");
	const css = readFileSync(new URL("./strip.css", import.meta.url), "utf8");
	assert.match(css, /\.tab \{[^}]*container-type: inline-size;/);
	assert.match(css, /@container \(width < 190px\) \{\s*\.tab-pill \{\s*display: none;\s*\}\s*\.tab-slim \{\s*display: grid;/);
	assert.match(css, /\.tab-state\[data-state="needs"\] \.tab-pill,\s*\.tab-state\[data-state="needs"\] \.tab-slim,\s*\.strip-projects-needs \{\s*color: var\(--attention\);\s*background: var\(--attention-tint\);\s*border: 1px solid var\(--attention\);/);
	assert.match(css, /\.tab-state\[data-state="finished"\] \.tab-pill,\s*\.tab-state\[data-state="finished"\] \.tab-slim \{\s*color: var\(--build\);\s*background: var\(--build-tint\);/);
	assert.match(css, /\.tab\[data-state\] \{\s*color: var\(--ink\);/);
});

test("strip: the ring replaces the folder while working, turning once per --duration-spin; a returning tab rises once", () => {
	const html = iconWords(draw(view([tab(1, "a", { selected: true, mark: "ring" }), tab(2, "beta", { back: true }), tab(3, "gamma")])));
	assert.ok(html.includes('<span class="tab-mark" data-ring="true" aria-hidden="true">[loader-circle]</span><span class="tab-name">a</span>'));
	assert.ok(html.includes('<div class="tab" data-back="true">'));
	assert.ok(html.includes('<span class="tab-mark" aria-hidden="true">[folder]</span><span class="tab-name">gamma</span>'));
	assert.equal(html.match(/data-back/g)?.length, 1);
	const css = readFileSync(new URL("./strip.css", import.meta.url), "utf8");
	assert.match(css, /\.tab-mark\[data-ring\] \.icon \{\s*animation: tab-spin var\(--duration-spin\) linear infinite;/);
	assert.match(css, /@keyframes tab-spin \{\s*to \{\s*transform: rotate\(360deg\);/);
	assert.match(css, /\.tab\[data-back\] \{\s*animation: tab-return var\(--duration-reveal\) var\(--ease-out\);/);
	assert.match(css, /@keyframes tab-return \{\s*from \{\s*opacity: 0;\s*transform: translateY\(4px\);/);
});

test("strip: an announcement is in the polite live region, once; Welcome shows only the window buttons' space", () => {
	const said = draw(view([tab(1, "a", { selected: true })], { announce: "beta has finished." }));
	assert.ok(said.endsWith('<div class="visually-hidden" aria-live="polite">beta has finished.</div></div>'));
	assert.equal(said.match(/aria-live/g)?.length, 1);
	const welcome = draw(view([tab(1, "Open a project", { project: false, selected: true })], { welcome: true }));
	assert.equal(welcome, '<div class="strip"><div class="strip-buttons" aria-hidden="true"></div><div class="visually-hidden" aria-live="polite"></div></div>');
	// Cleared after each message, so the next is said too.
	const source = readFileSync(new URL("./Strip.tsx", import.meta.url), "utf8");
	assert.match(source, /setSaid\(view\.announce\);\n\t\tconst timer = window\.setTimeout\(\(\) => setSaid\(""\), ANNOUNCE_MS\);\n\t\treturn \(\) => window\.clearTimeout\(timer\);\n\t\}, \[view\]\);/);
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
	// Every animation stops under Reduce motion: the ring is still, the return instant.
	assert.match(motion, /\.tab\[data-back\],\s*\.tab-mark\[data-ring\] \.icon,\s*\.overlay-mark\[data-ring\] \.icon \{\s*animation: none;/);
	assert.equal(css.match(/animation: tab-/g)?.length, 3, "the ring on tabs and in the list, and the return, each listed");
	const solid = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"), css.indexOf("@media (prefers-reduced-motion"));
	for (const selector of [".tab:hover", ".tab[data-selected]", ".tab-close:hover"]) assert.ok(solid.includes(selector), selector);
	// The state's tints sit on a solid ground there.
	for (const state of ["needs", "finished"]) {
		for (const part of ["tab-pill", "tab-slim"]) assert.ok(solid.includes(`.tab-state[data-state="${state}"] .${part}`), `${state} ${part}`);
	}
	assert.ok(solid.includes("linear-gradient(var(--attention-tint), var(--attention-tint)), var(--surface-solid-raised)"));
	assert.ok(solid.includes("linear-gradient(var(--build-tint), var(--build-tint)), var(--surface-solid-raised)"));
	assert.match(css, /\.strip \{[^}]*app-region: drag;/);
	assert.match(css, /\.strip-add,\s*\.strip-projects,\s*\.strip-settings,\s*\.tab \{[^}]*app-region: no-drag;/);
});

test("strip: the gear: pressed while Settings is open, when no tab is drawn selected; its keys only in the tooltip; hidden on Welcome", () => {
	const one = [tab(1, "tidepool", { selected: true, state: "needs" })];
	const open = draw(view(one, { settings: true }));
	assert.match(open, /<button type="button" aria-pressed="true" interestfor="[^"]+" aria-label="Settings" class="button button-quiet button-icon strip-settings">/);
	assert.match(open, /class="tooltip" aria-hidden="true">Settings ⌘,<\/span>/);
	assert.doesNotMatch(open, /data-selected/);
	assert.match(open, /<div class="tab" data-state="needs"><button type="button" role="tab" class="tab-main" aria-selected="true" tabindex="0"/);
	assert.match(draw(view(one)), /<div class="tab" data-selected="true" data-state="needs">/);
	assert.ok(iconWords(draw(view([tab(1, "Open a project", { project: false, selected: true })]))).includes(GEAR), "Open a project has it too");
	assert.doesNotMatch(draw(view(one, { welcome: true })), /strip-settings/);
	const css = readFileSync(new URL("./strip.css", import.meta.url), "utf8");
	assert.match(css, /\.strip-settings \+ \.tooltip \{\s*position-area: left;/, "inside the strip: the project's view covers what is below it");
	assert.ok(readFileSync(new URL("./stripPage.tsx", import.meta.url), "utf8").includes("onSettings={window.strip.settings}"));
});

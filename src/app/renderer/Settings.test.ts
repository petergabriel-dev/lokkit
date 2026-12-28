import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SETTINGS_SECTIONS } from "../main/policy.ts";
import { iconWords, render } from "./render.ts";

const { lastSection, rememberSection, Segmented, Settings } = await import("./Settings.tsx");

const nothing = () => {};
type Props = Parameters<typeof Settings>[0];
const PROJECTS = [{ key: "a", name: "tidepool", path: "~/tidepool" }, { key: "b", name: "ledger", path: "~/ledger" }];
const draw = (more: Partial<Props> = {}) => iconWords(render(Settings, {
	section: "agents", projects: PROJECTS, projectKey: "a", onSection: nothing, onProject: nothing, onClose: nothing,
	agents: { agents: { claude: { signedIn: true, version: "2.1.346" }, codex: { signedIn: false } }, logins: {}, onSignIn: nothing, onCancel: nothing, onCheckAgain: nothing, onCopy: async () => true },
	...more,
}));
const words = (html: string) => html.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
const rows = (html: string) => [...html.matchAll(/<button type="button" class="settings-nav-row"([^>]*)>([^<]*)</g)].map(([, attrs, label]) => (attrs!.includes('aria-current="page"') ? `[${label}]` : label!));

test("the page: a named list of sections beside a main named by its one h1, and Close settings", () => {
	const html = draw();
	assert.match(html, /<nav class="pane settings-nav" aria-label="Settings">/);
	assert.match(html, /<main class="pane settings-main" aria-labelledby="settings-title"><header class="settings-head"><h1 id="settings-title">Agents<\/h1><span class="settings-everywhere">For all projects<\/span>/);
	assert.equal(html.split("<h1").length, 2);
	assert.match(html, />\[x\] Close settings<\/button>/);
	assert.deepEqual(rows(html).filter((row) => row.startsWith("[")), ["[Agents]"]);
	assert.doesNotMatch(html, /style=/);
});

test("a section that isn't listed yet falls back to the first one", () => {
	const [first] = rows(draw());
	assert.equal(rows(draw({ section: "snippets" }))[0], `[${first!.replace(/[[\]]/g, "")}]`);
});

test("Agents: the approved words, Welcome's own rows, and Check again", () => {
	assert.ok(words(draw()).includes("|Your agents|You need one to send a message.|Check again|Claude Code|2.1.346|Signed in|Codex|Not signed in|Sign in…|Agents have full access to your Mac|They run as you, and can change any file or run any command without asking first. Only Lokkit&#x27;s own data is protected.|"));
	const checking = draw({ agents: { agents: {}, logins: {}, onSignIn: nothing, onCancel: nothing, onCheckAgain: nothing, onCopy: async () => true } });
	assert.match(checking, /<button type="button" class="button button-quiet" aria-disabled="true" aria-busy="true">Checking…<\/button>/);
});

test("the section used last is kept for every tab, and anything else saved there reads as General", () => {
	const kept = new Map<string, string>();
	(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
	try {
		assert.equal(lastSection(), "general", "the first time");
		rememberSection("agents");
		assert.equal(lastSection(), "agents");
		rememberSection("<script>" as (typeof SETTINGS_SECTIONS)[number]);
		assert.equal(lastSection(), "general");
	} finally {
		delete (globalThis as { localStorage?: unknown }).localStorage;
	}
});

test("Segmented: a named radio group with one Tab stop, filled only for a choice that means on", () => {
	const options = [{ value: "off", label: "Off" }, { value: "one", label: "This project" }];
	const of = (value: string, more = {}) => render(Segmented, { name: "tide-gauges", options, value, on: (v: string) => v !== "off", onPick: nothing, ...more });
	assert.equal(of("off"), '<div class="segmented" role="radiogroup" aria-label="tide-gauges"><button type="button" role="radio" aria-checked="true" tabindex="0">Off</button><button type="button" role="radio" aria-checked="false" tabindex="-1">This project</button></div>'.replace(/tabindex/g, /tabIndex/.test(of("off")) ? "tabIndex" : "tabindex"));
	assert.match(of("one"), /aria-checked="true" data-on="true"[^>]*>This project/);
	assert.equal(of("one", { disabled: true }).split('aria-disabled="true"').length, 3, "disabled, still focusable");
	assert.doesNotMatch(of("one", { disabled: true }), / disabled=/);
	const source = readFileSync(new URL("./Settings.tsx", import.meta.url), "utf8");
	assert.ok(source.includes("if (!asks) pick(options[next]!.value);"), "where a pick can open a dialog, arrows only move the focus");
});

test("Settings' rules: tokens only, two panes at the sidebar's width, a column that scrolls alone, and both blocks", () => {
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
	const rule = (selector: string) => css.slice(css.indexOf(`\n${selector} {`), css.indexOf("}", css.indexOf(`\n${selector} {`)));
	assert.match(rule(".settings"), /position: fixed;\s*inset: 0;\s*display: grid;\s*grid-template-columns: var\(--size-sidebar\) minmax\(0, 1fr\);/);
	assert.match(rule(".settings-body"), /min-height: 0;[\s\S]*overflow-y: auto;/);
	assert.match(rule(".settings-column"), /max-width: var\(--size-transcript\);/);
	assert.match(rule(".settings-part > ul > li"), /min-height: var\(--size-setting-row\);/);
	const block = css.slice(css.indexOf("\n.settings {"), css.indexOf("\n.dialog.worker-modal {"));
	assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b|rgb|hsl|animation|transform/i);
	const [solid, still] = ["@media (prefers-reduced-transparency: reduce)", "@media (prefers-reduced-motion: reduce)"].map((at) => css.indexOf(at));
	assert.match(css.slice(solid, still), /\.settings-nav-row\[aria-current\],[^}]*\{\s*background: var\(--surface-solid-raised\);/);
	assert.match(css.slice(still), /\.settings-nav-row,\s*\.segmented > button,[^}]*\{\s*transition: none;/);
});

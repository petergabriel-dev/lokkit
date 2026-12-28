import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SETTINGS_SECTIONS } from "../main/policy.ts";
import { iconWords, render } from "./render.ts";

const { AWAY_ERROR, CommandPart, DefaultsSection, GeneralSection, lastSection, NotificationsSection, parseAway, rememberSection, Segmented, Settings, SnippetsSection } = await import("./Settings.tsx");

const nothing = () => {};
type Props = Parameters<typeof Settings>[0];
const SNIPPETS = Object.fromEntries(["list", "read", "create", "save", "remove", "reveal"].map((name) => [name, async () => ({ ok: false, error: "" })])) as unknown as Props["snippets"];
const PROJECTS = [{ key: "a", name: "tidepool", path: "~/tidepool" }, { key: "b", name: "ledger", path: "~/ledger" }];
const START = { appearance: "system", keepAwake: false, quiet: [] } as const;
const draw = (more: Partial<Props> = {}) => iconWords(render(Settings, {
	section: "agents", app: START, onSet: async () => ({ ok: false, error: "" }), onLink: async () => ({ ok: true }), projects: PROJECTS, projectKey: "a", onSection: nothing, onProject: nothing, onClose: nothing,
	agents: { agents: { claude: { signedIn: true, version: "2.1.346" }, codex: { signedIn: false } }, logins: {}, onSignIn: nothing, onCancel: nothing, onCheckAgain: nothing, onCopy: async () => true },
	project: { getConnections: async () => ({ ok: false, error: "" }), setConnection: async () => ({ ok: false, error: "" }), projectSettings: async () => ({ ok: false, error: "" }), setDefaults: async () => ({ ok: false, error: "" }), setSetupCommand: async () => ({ ok: false, error: "" }), setTestCommand: async () => ({ ok: false, error: "" }) },
	snippets: SNIPPETS, hold: { current: null },
	...more,
} as Props));
const words = (html: string) => html.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
const rows = (html: string) => [...html.matchAll(/<button type="button" class="settings-nav-row"([^>]*)>([^<]*)</g)].map(([, attrs, label]) => (attrs!.includes('aria-current="page"') ? `[${label}]` : label!));

test("the page: a named list of sections beside a main named by its one h1, and Close settings", () => {
	const html = draw();
	assert.match(html, /<nav class="pane settings-nav" aria-label="Settings">/);
	assert.match(html, /<main class="pane settings-main" aria-labelledby="settings-title"><header class="settings-head"><h1 id="settings-title">Agents<\/h1><span class="settings-everywhere">For all projects<\/span>/);
	assert.equal(html.split("<h1").length, 2);
	assert.match(html, />\[x\] Close settings<\/button>/);
	assert.deepEqual(rows(html), ["General", "Notifications", "[Agents]", "Connections", "Defaults", "Builds", "Snippets"]);
	assert.doesNotMatch(html, /style=/);
});

test("D14: with no saved project the project sections aren't listed, and one asked for falls back to the first", () => {
	assert.deepEqual(rows(draw({ section: "defaults", projects: [] })), ["[General]", "Notifications", "Agents", "Snippets"]);
	assert.deepEqual(rows(draw({ section: "defaults", projects: undefined })), ["General", "Notifications", "Agents", "Connections", "[Defaults]", "Builds", "Snippets"], "not while the list is being read");
});

test("a project section: the Project select, two of one name told apart by their folders; Loading…, or why the list wasn't read", () => {
	const html = draw({ section: "defaults", projects: [...PROJECTS, { key: "c", name: "ledger", path: "~/old/ledger" }], projectKey: "b" });
	assert.match(html, /<label class="settings-project">Project<select class="picker-select"><option value="a">tidepool<\/option><option value="b" selected="">ledger \(~\/ledger\)<\/option><option value="c">ledger \(~\/old\/ledger\)<\/option><\/select><\/label>/);
	assert.doesNotMatch(html, /For all projects/);
	assert.match(html, /<p class="muted" role="status">Loading…<\/p>/);
	assert.match(draw({ section: "builds", projects: undefined, projectKey: undefined, error: "Lokkit can't read it." }), /<p class="error" role="alert">Lokkit can&#x27;t read it\.<\/p>/);
});

test("General: Appearance is never filled, Keep the Mac awake fills for On; the file's error shows above, and Loading… before the values come", () => {
	const general = (more: object = {}) => render(GeneralSection, { ...START, onSet: async () => ({ ok: false, error: "" }), ...more } as unknown as Parameters<typeof GeneralSection>[0]);
	const html = general();
	assert.equal(words(html), "|Appearance|Match the Mac|Light|Dark|Keep the Mac awake|While an agent is working. The screen can still turn off, and closing the lid works as usual.|Off|On|");
	assert.deepEqual([...html.matchAll(/role="radiogroup" aria-label="([^"]+)"/g)].map((m) => m[1]), ["Appearance", "Keep the Mac awake"]);
	const chosen = (html: string) => [...html.matchAll(/aria-checked="true"([^>]*)>([^<]+)</g)].map(([, attrs, label]) => `${label}${attrs!.includes("data-on") ? " (filled)" : ""}`);
	assert.deepEqual(chosen(html), ["Match the Mac", "Off"]);
	assert.deepEqual(chosen(general({ appearance: "dark", keepAwake: true })), ["Dark", "On (filled)"]);
	assert.doesNotMatch(html, /role="alert"/);
	assert.match(general({ error: "Lokkit couldn't read your settings." }), /^<p class="error" role="alert">Lokkit couldn&#x27;t read your settings\.<\/p><div class="settings-part">/);
	assert.match(draw({ section: "general", app: undefined }), /<p class="muted" role="status">Loading…<\/p>/);
});

test("Notifications: four switches, on unless the settings name them, and the macOS link by its full name", () => {
	const notifications = (quiet: string[]) => iconWords(render(NotificationsSection, { ...START, quiet, onSet: async () => ({ ok: false, error: "" }), onLink: async () => ({ ok: true }) } as unknown as Parameters<typeof NotificationsSection>[0]));
	const html = notifications(["plan"]);
	assert.equal(words(html), "|Tell me when|Lokkit sends a macOS notification while you're in another app.|An agent needs you|It asks you something, stops, or waits for your approval.|Off|On|A Build is ready to review|Off|On|A plan is ready|Or a planner has replied.|Off|On|A merge you ordered is done|Off|On|If none show up, macOS may be blocking them.|Open macOS settings[external-link]|".replace("you're", "you&#x27;re"));
	assert.deepEqual([...html.matchAll(/role="radiogroup" aria-label="([^"]+)"/g)].map((m) => m[1]), ["An agent needs you", "A Build is ready to review", "A plan is ready", "A merge you ordered is done"]);
	assert.deepEqual([...html.matchAll(/aria-checked="true"[^>]*>([^<]+)</g)].map((m) => m[1]), ["On", "On", "Off", "On"]);
	assert.ok(html.includes('aria-label="Open macOS settings for notifications"'));
});

const MODELS = { codex: [{ id: "gpt-6", label: "GPT-6", efforts: ["low", "high"] }], claude: [{ id: "opus", label: "Opus", efforts: [] }] };
const defaults = (saved: object) => render(DefaultsSection, { saved, models: MODELS, agents: { codex: { signedIn: true }, claude: { signedIn: false } }, read: async () => ({ ok: false, error: "" }), onSave: async () => ({ ok: false, error: "" }) });

test("Defaults: Agent, Model and Effort by Lokkit's labels, for conversations and planners; an agent that can't start is marked", () => {
	const html = defaults({ planner: { cli: "codex", model: "gpt-6", effort: "high" } });
	const parts = [...html.matchAll(/<fieldset class="settings-part" aria-labelledby="([^"]+)">[\s\S]*?<h2 id="([^"]+)">([^<]+)<\/h2>/g)];
	assert.deepEqual(parts.map((m) => [m[1] === m[2], m[3]]), [[true, "Conversations"], [true, "Planners"], [true, "What now?"]]);
	const [home, planner] = html.split("<fieldset").slice(1);
	assert.equal([...html.matchAll(/<label class="dialog-field">(Agent|Model|Effort)<select/g)].length, 6);
	assert.match(home!, /<option value="" selected="">Not set<\/option><option value="claude">Claude Code \(not signed in\)<\/option><option value="codex">Codex<\/option>/);
	assert.equal(home!.match(/<select class="picker-select" disabled="">/g)?.length, 2, "with no agent, no model or effort");
	assert.match(planner!, /<option value="">Default model<\/option><option value="gpt-6" selected="">GPT-6<\/option>/);
	assert.match(planner!, /<option value="">Default effort<\/option><option value="low">low<\/option><option value="high" selected="">high<\/option>/);
	assert.equal(defaults({ home: { cli: "claude", model: "opus" } }).split("<fieldset")[1]!.match(/disabled=""/g)?.length, 1, "a model with no levels has no effort");
	assert.ok(words(html).includes("|Conversations|A new conversation starts with these.|") && words(html).includes("|Planners|A planner uses these unless you pick others when you start it.|"));
	const source = readFileSync(new URL("./Settings.tsx", import.meta.url), "utf8");
	assert.doesNotMatch(source, /confirm\(|style=|dangerouslySetInnerHTML|window\.lokkit/);
});

test("Defaults: the away time's field, and what its text saves as", () => {
	assert.match(defaults({}), /<label class="dialog-field settings-away">Away time \(minutes\)<input class="dialog-input" autoComplete="off" inputMode="numeric" placeholder="5" value=""\/><\/label><\/fieldset>/);
	assert.match(defaults({ awayMinutes: 12 }), / value="12"\/>/);
	assert.deepEqual(["", " ", "1", "5", "240", " 30 "].map(parseAway), [undefined, undefined, 1, 5, 240, 30]);
	for (const bad of ["0", "241", "2.5", "-1", "1e2", "abc", "5 5"]) assert.equal(parseAway(bad), null, bad);
	assert.equal(AWAY_ERROR, "Enter a whole number of minutes from 1 to 240.");
});

test("Builds: the two commands' words, their field and their own Save…, off while nothing changed", () => {
	const html = render(CommandPart, { title: "Setup command", about: "About.", help: "Help.", value: "npm ci", onSave: async () => ({ ok: true }) });
	assert.match(html, /<label class="dialog-field">Command<input type="text" class="dialog-input" maxLength="2000" spellcheck="false"[^>]* value="npm ci"\/><\/label><p id="([^"]+)-help" class="muted">Help\.<\/p>/i);
	assert.match(html, /<button type="submit" class="button button-primary" aria-disabled="true">Save…<\/button>/);
	const source = readFileSync(new URL("./Settings.tsx", import.meta.url), "utf8");
	assert.ok(source.includes("about=\"Runs in each new Build worktree, outside any sandbox, before the agent works there. Leave it empty to run nothing.\""));
	assert.ok(source.includes("<><code>LOKKIT_PROJECT</code> is your project's folder.</>"));
	assert.ok(source.includes("title=\"Test command\" about=\"When you order a merge ahead, Lokkit runs this in the Build's worktree first, outside any sandbox. If it fails, nothing is merged and you're asked. Leave it empty and the agent picks the tests.\""));
	assert.match(render(CommandPart, { title: "Test command", about: "About.", placeholder: "npm test", value: "", onSave: async () => ({ ok: true }) }), /placeholder="npm test"[^>]* value=""/);
	const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
	assert.ok(app.includes("project={window.lokkit}"));
});

test("Snippets: for all projects; the list while it loads, and Save as Snippet…'s text in a new one", () => {
	const html = draw({ section: "snippets" });
	assert.ok(words(html).includes("|Snippets|For all projects|") && words(html).includes("|Your snippets|Short texts you can insert from / in any message.|[plus]New snippet|Loading…|"));
	const form = iconWords(render(SnippetsSection, { snippets: SNIPPETS, initialText: "Ship it", hold: { current: null } }));
	assert.equal(words(form), "|All snippets|Name|Names use letters, numbers, spaces, dots, dashes and underscores.|Text|Ship it|Save|");
	assert.match(form, /<form class="settings-snippet" aria-label="New snippet">/);
	assert.match(form, /<button type="submit" class="button button-primary" aria-disabled="true">Save<\/button>/, "no name yet, and not said before it's touched");
	assert.doesNotMatch(form, /aria-invalid|role="alert"/);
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
	assert.match(css.slice(still), /\.settings-nav-row,\s*\.settings-open > button,\s*\.segmented > button,[^}]*\{\s*transition: none;/);
});

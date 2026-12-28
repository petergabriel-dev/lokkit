import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { AgentSignIn, ServerSignIns } from "./SettingsConnections.tsx";
import type { ActionResult, ConnectorRow, ConnectorsResult, McpServerRow } from "../main/policy.ts";
import { render } from "./render.ts";

const { agentSignIns, connectorRows, SignInDialog, Connectors, foundIn, ServerForm, serverNameError, Servers } = await import("./SettingsConnections.tsx");

/** No sign-in runs in these: `of` says what each agent's state is. */
const signInsOf = (all: readonly AgentSignIn[]): ServerSignIns => ({ of: () => [...all], open: undefined, error: undefined, show() {}, close() {}, check() {}, start() {}, openAgain() {}, cancel() {}, signOut() {} });
const draw = (read: ActionResult<{ servers: McpServerRow[] }> | undefined, signIns: readonly AgentSignIn[] = []) => render(Servers, { project: "tidepool", read, signIns: signInsOf(signIns), onAgain: () => {}, onSwitch: async () => {}, onSave: async () => ({ ok: false, error: "" }), onRemove: async () => {} });
const drawForm = (server?: McpServerRow, project = "tidepool") => render(ServerForm, { ...(server ? { server } : {}), project, taken: ["playwright"], fallback: { current: null }, onSave: async () => ({ ok: false, error: "" }), onCancel: () => {} });
const ADDED: McpServerRow = { name: "weather", clis: [], command: "npx weather-mcp", scope: "one", alsoOn: [], own: { web: false, variables: [{ name: "API_KEY", hasValue: true }], hasToken: false } };
const SERVERS = [{ name: "playwright", clis: ["claude" as const], command: "npx @playwright/mcp@latest", scope: "off" as const, alsoOn: [] }, { name: "postgres", clis: ["codex" as const], command: "/bin/pg", scope: "one" as const, alsoOn: [] }];
/** One server's choices, the chosen one in brackets. */
const choices = (html: string, name: string) => {
	const group = html.slice(html.indexOf(`role="radiogroup" aria-label="${name}"`), html.indexOf("</div>", html.indexOf(`role="radiogroup" aria-label="${name}"`)));
	return [...group.matchAll(/aria-checked="(true|false)"[^>]*>([^<]+)</g)].map((m) => (m[1] === "true" ? `[${m[2]}]` : m[2]));
};

test("L33: the words above the servers name conversations, planners and Builds, and the sandbox they run outside of", () => {
	const html = draw({ ok: true, servers: SERVERS });
	assert.ok(html.includes("They run in conversations, planners and Builds, outside the agent&#x27;s sandbox, with your permissions."));
	assert.ok(html.includes("Changes apply from your next message. All projects includes ones you open later."));
});

test("a server's row: its name, where Lokkit found it, its command whole in the title, and its switch", () => {
	const html = draw({ ok: true, servers: SERVERS });
	assert.match(html, /<li class="settings-row"><div class="settings-row-name"><p title="playwright" translate="no">playwright<\/p><p class="settings-row-line"><span>From Claude Code<\/span> <code title="npx @playwright\/mcp@latest" translate="no">npx @playwright\/mcp@latest<\/code><\/p>/);
	assert.deepEqual([choices(html, "playwright"), choices(html, "postgres")], [["[Off]", "This project", "All projects"], ["Off", "[This project]", "All projects"]]);
	assert.deepEqual([foundIn(["claude"]), foundIn(["codex"]), foundIn(["codex", "claude"])], ["Claude Code", "Codex", "Claude Code and Codex"]);
});

test("a server that is on but in neither agent's settings keeps its row", () => {
	const html = draw({ ok: true, servers: [...SERVERS, { name: "gone", clis: [], command: "", scope: "one", alsoOn: [], gone: true }] });
	assert.match(html, /<p title="gone" translate="no">gone<\/p><p class="settings-row-line">Not in your Claude Code or Codex settings now\.<\/p>/);
	assert.deepEqual(choices(html, "gone"), ["Off", "[This project]"]);
	assert.doesNotMatch(html, /More for gone/);
	assert.deepEqual(choices(draw({ ok: true, servers: [{ name: "gone", clis: [], command: "", scope: "all", alsoOn: [], gone: true }] }), "gone"), ["Off", "[All projects]"]);
});

test("a server from the chat that still waits for its keys names them", () => {
	const line = (...names: string[]) => draw({ ok: true, servers: [{ ...ADDED, scope: "off", own: { web: false, variables: [{ name: "SET", hasValue: true }, ...names.map((name) => ({ name, hasValue: false }))], hasToken: false } }] });
	assert.ok(line("API_KEY").includes('data-attention="true">Needs API_KEY. Edit it to enter it.</p>'));
	assert.ok(line("API_KEY", "REGION").includes("Needs API_KEY and REGION. Edit it to enter them."));
	assert.doesNotMatch(line(), /Needs /);
});

test("a server's lines in order: what's wrong, where else it is on, and where it came from", () => {
	const lines = (extra: Partial<McpServerRow>) => [...draw({ ok: true, servers: [{ ...ADDED, ...extra }] }).matchAll(/<p class="settings-row-line"[^>]*>(.*?)<\/p>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ""));
	assert.deepEqual(lines({ trouble: "start", alsoOn: ["ledger", "atlas", "notes"] }), ["Didn&#x27;t start. Lokkit tries again with your next message.", "Also on in ledger, atlas and notes", "Added here npx weather-mcp"]);
	assert.deepEqual(lines({ trouble: "key" })[0], "Lokkit can&#x27;t read this server&#x27;s key. Edit it to enter it again.");
});

test("a server's menu: Edit… and Remove… for one added here; for a found one, where to do it", () => {
	const added = draw({ ok: true, servers: [ADDED] }), found = draw({ ok: true, servers: SERVERS });
	assert.match(added, /aria-haspopup="menu" aria-expanded="false"[^>]*aria-label="More for weather"/);
	assert.match(added, /popover="hint" class="tooltip" aria-hidden="true">More<\/span>/);
	assert.match(added, /role="menu" aria-label="More for weather"[^>]*><button type="button" role="menuitem" tabindex="-1">Edit…<\/button><button type="button" role="menuitem" tabindex="-1" data-danger="true">Remove…<\/button>/);
	assert.match(found, /role="dialog" aria-label="More for postgres"[^>]*><p class="muted">Lokkit found it in Codex&#x27;s settings\. Edit or remove it there\.<\/p>/);
	assert.doesNotMatch(found, /menuitem/);
});

test("the form: a name's errors, and what an edit starts with; a saved key or token is a placeholder, never its text", () => {
	assert.deepEqual(["", "lokkit", "my server", "a".repeat(65), "playwright", "weather-2_x"].map((n) => serverNameError(n, ["playwright"])),
		[undefined, "Lokkit uses this name itself.", "Use letters, numbers, dashes and underscores.", "A name is at most 64 characters.", "There's already a server named playwright.", undefined]);
	const add = drawForm();
	assert.ok(add.includes("Add an MCP server") && add.includes(">Add…</button>") && /<button type="submit"[^>]*disabled=""/.test(add));
	assert.deepEqual([choices(add, "Kind of server"), choices(add, "Turn it on for")], [["[Runs on this Mac]", "At a web address"], ["[tidepool]", "All projects"]]);
	const edit = drawForm(ADDED);
	assert.ok(edit.includes("Edit weather") && edit.includes('value="npx weather-mcp"') && edit.includes('value="API_KEY"'));
	assert.match(edit, /<input type="password" class="dialog-input" aria-label="Value" placeholder="Saved\. Leave empty to keep it\." [^>]*value=""/);
	assert.doesNotMatch(drawForm({ ...ADDED, trouble: "key" }), /Leave empty to keep it/, "one that can't be read isn't kept");
	assert.deepEqual(choices(drawForm({ ...ADDED, scope: "off" }), "Turn it on for"), ["[Off]", "tidepool", "All projects"]);
	const web = drawForm({ ...ADDED, command: "https://x.example/mcp", own: { web: true, variables: [], hasToken: true } });
	assert.ok(web.includes('value="https://x.example/mcp"') && web.includes("Leave empty to keep it") && !web.includes("Keys and other variables"));
});

const TIDES: McpServerRow = { name: "tide-gauges", clis: [], command: "https://mcp.tide-gauges.example/mcp", scope: "one", alsoOn: [], own: { web: true, variables: [], hasToken: false } };

test("which agents sign in to a server: those that run it and the user is signed in to, for one at a web address that is on and has no token", () => {
	const both = { claude: { signedIn: true }, codex: { signedIn: true } };
	const { own: _, ...found } = { ...TIDES, clis: ["codex" as const] };
	const of = (server: McpServerRow, known = {}, agents: Parameters<typeof agentSignIns>[1] = both) => agentSignIns(server, agents, known).map((a) => [a.cli, a.state]);
	assert.deepEqual(of(TIDES), [["claude", undefined], ["codex", undefined]], "checked first");
	assert.deepEqual(of(found), [["codex", undefined]]);
	assert.deepEqual(of(TIDES, {}, { claude: { signedIn: true }, codex: { signedIn: false } }), [["claude", undefined]]);
	assert.deepEqual([{ ...TIDES, scope: "off" as const }, { ...TIDES, own: { ...TIDES.own!, hasToken: true } }, ADDED, { ...found, command: "npx https://x.example" }, { ...found, gone: true as const }].map((s) => of(s)), [[], [], [], [], []]);
	const ok = (state: string) => ({ ok: true, state });
	assert.deepEqual(of(TIDES, { "claude tide-gauges": ok("waiting"), "codex tide-gauges": { ok: false, error: "no" } }), [["claude", "needed"], ["codex", "unchecked"]], "another window's sign-in, and a check that failed");
	assert.deepEqual(of(TIDES, { "claude tide-gauges": ok("signedIn"), "codex tide-gauges": ok("none") }), [], "open to all");
	assert.deepEqual(of({ ...found, clis: ["claude", "codex"] }, { "claude tide-gauges": ok("none"), "codex tide-gauges": ok("needed") }), [["codex", "needed"]], "a found one may differ in each agent's settings");
});

test("a server's row: whether it needs a sign-in, and the button and menu item for it", () => {
	const row = (...all: AgentSignIn[]) => {
		const html = draw({ ok: true, servers: [TIDES] }, all);
		return [/data-attention="true">([^<]+)</.exec(html)?.[1], html.includes(">Checking…<"), html.includes(">Sign in…</button>"), html.includes(">Sign-ins…</button>")];
	};
	assert.deepEqual(row(), [undefined, false, false, false]);
	assert.deepEqual(row({ cli: "claude", state: "needed" }, { cli: "codex" }), [undefined, true, false, false]);
	assert.deepEqual(row({ cli: "claude", state: "needed" }, { cli: "codex", state: "needed" }), ["Needs sign-in", false, true, true]);
	assert.deepEqual(row({ cli: "claude", state: "needed" }), ["Needs sign-in", false, true, true]);
	assert.deepEqual(row({ cli: "claude", state: "signedIn" }, { cli: "codex", state: "needed" }), ["Codex needs sign-in", false, true, true]);
	assert.deepEqual(row({ cli: "claude", state: "signedIn" }, { cli: "codex", state: "unchecked" }), [undefined, false, false, true]);
});

test("the sign-in dialog: each agent's line is a status, at most one primary button, and what the last one says", () => {
	const dialog = (own: boolean, ...agents: AgentSignIn[]) => {
		const none = () => {};
		const html = render(SignInDialog, { server: TIDES, agents, own, fallback: { current: null }, onStart: none, onOpenAgain: none, onCancel: none, onSignOut: none, onEdit: none, onClose: none });
		return { html, lines: [...html.matchAll(/role="status">(.*?)<\/div>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replaceAll("&#x27;", "'")),
			buttons: [...html.matchAll(/<button([^>]*)>([^<]*)/g)].map(([, at, text]) => `${/aria-label="([^"]+)"/.exec(at!)?.[1] ?? text}${at!.includes("button-primary") ? "*" : ""}`) };
	};
	const first = dialog(true, { cli: "claude", state: "needed" }, { cli: "codex", state: "needed" });
	assert.deepEqual([first.lines, first.buttons], [["|Not signed in|", "|Not signed in|"], ["Sign in with Claude Code*", "Sign in with Codex", "Not now"]]);
	assert.ok(first.html.includes('Your browser opens the sign-in page for <span translate="no">mcp.tide-gauges.example</span>. Each agent keeps its own sign-in, and uses it in all your projects.'));
	const waiting = dialog(true, { cli: "claude", state: "waiting" }, { cli: "codex", state: "needed" });
	assert.deepEqual([waiting.lines[0], waiting.buttons], ["|Waiting for your browser…|", ["Open the page again for Claude Code", "Cancel the sign-in with Claude Code", "Sign in with Codex", "Not now"]]);
	const failed = dialog(true, { cli: "claude", state: "unfinished", reason: "HTTP 500 <b>" }, { cli: "codex", state: "refused" });
	assert.deepEqual([failed.lines, failed.buttons], [["|The sign-in wasn't finished.|HTTP 500 &lt;b&gt;|", "|This server doesn't accept Codex.|"], ["Try again with Claude Code", "Edit server…", "Not now"]]);
	assert.ok(!dialog(false, { cli: "codex", state: "refused" }).html.includes("Edit server…"), "a found server is edited in its agent's settings");
	const all = dialog(true, { cli: "claude", state: "signedIn" }, { cli: "codex", state: "signedIn" });
	assert.deepEqual([all.buttons, all.html.includes("Signed in to"), all.html.includes("Your browser")], [["Sign out of tide-gauges in Claude Code", "Sign out of tide-gauges in Codex", "Done*"], true, false]);
	assert.deepEqual(dialog(false, { cli: "claude", state: "signedIn" }, { cli: "codex", state: "cant" }).buttons, ["Done"], "a found server has no Sign out here");
});

test("loading, none, and a read that failed", () => {
	assert.match(draw(undefined), /<p class="muted" role="status">Loading servers…<\/p>/);
	assert.match(draw({ ok: true, servers: [] }), /<div class="settings-empty"><p>No MCP servers yet\. The ones you set up in Claude Code or Codex show here too\.<\/p><\/div>/);
	assert.match(draw({ ok: false, error: "Codex didn't answer." }), /<div class="settings-empty"><p class="error" role="alert">Codex didn&#x27;t answer\.<\/p><button type="button" class="button">Try again<\/button><\/div>/);
});

// ── Connectors ──

const LIST: ConnectorsResult = { ok: true, account: "account", connectors: [{ name: "claude.ai Linear", needsSignIn: false }, { name: "claude.ai Gmail", needsSignIn: false, showsEmail: true }, { name: "claude.ai Slack", needsSignIn: true }, { name: "claude.ai Figma", needsSignIn: true }] };
const drawConnectors = (list: ConnectorsResult | undefined, on: ConnectorRow[] = []) => render(Connectors, { list, on, onSwitch: async () => {}, onLink: () => {}, onOpenAgents: () => {}, onAgain: () => {} });
const lines = (html: string) => [...html.matchAll(/<p title="([^"]*)" translate="no">[^<]*<\/p>(?:<p class="settings-row-line">(.*?)<\/p>)?/g)].map((m) => [m[1], (m[2] ?? "").replace(/<[^>]+>/g, "")]);

test("connectors: the signed-in ones with what applies and their switch, by name; the rest are folded and counted", () => {
	const html = drawConnectors(LIST, [{ name: "claude.ai Gmail", scope: "one", alsoOn: ["ledger", "atlas"], showsEmail: true }, { name: "claude.ai Linear", scope: "off", alsoOn: ["ledger"] }]);
	assert.deepEqual(lines(html), [["Gmail", "Shows you each email before it&#x27;s sent. Also on in ledger and atlas"], ["Linear", "Also on in ledger"]]);
	assert.deepEqual([choices(html, "Gmail"), choices(html, "Linear")], [["Off", "[This project]", "All projects"], ["[Off]", "This project", "All projects"]]);
	assert.match(html, /<button type="button" class="pane-fold" aria-expanded="false">.*2 more need sign-in on claude\.ai<\/button>/);
	assert.doesNotMatch(html, /Slack|claude\.ai Gmail/);
	assert.match(html, /never planners or Builds\./);
	assert.match(drawConnectors({ ...LIST, connectors: LIST.connectors.slice(0, 3) }), />1 more needs sign-in on claude\.ai</);
});

test("connectors: one that is on but no longer listed, needs a sign-in, or has no list to look in, can only be turned off or narrowed", () => {
	const on = (scope: "one" | "all"): ConnectorRow[] => [{ name: "claude.ai Gone", scope, alsoOn: [] }, { name: "claude.ai Slack", scope, alsoOn: [] }, { name: "claude.ai Elsewhere", scope: "off", alsoOn: ["ledger"] }];
	const html = drawConnectors(LIST, on("one"));
	assert.deepEqual(lines(html).slice(1), [["Gone", "Not in your claude.ai account now."], ["Linear", ""], ["Slack", "Needs sign-in on claude.ai."]]);
	assert.deepEqual(choices(html, "Gone"), ["Off", "[This project]"]);
	assert.deepEqual(choices(drawConnectors(LIST, on("all")), "Gone"), ["Off", "This project", "[All projects]"]);
	for (const list of [{ ok: false, error: "No." }, { ok: true, account: "none", connectors: [] }, { ok: true, account: "key", connectors: [] }] as ConnectorsResult[]) {
		const held = connectorRows(list, on("all"));
		assert.deepEqual([held.rows.map((r) => [r.name, r.held, r.note]), held.signIn], [[["claude.ai Gone", true, undefined], ["claude.ai Slack", true, undefined]], []]);
		assert.deepEqual(choices(drawConnectors(list, on("one")), "Slack"), ["Off", "[This project]"]);
	}
});

test("connectors: loading, none, signed out or on an API key, and a read that failed", () => {
	const empty = (html: string) => html.slice(html.indexOf('<div class="settings-empty">')).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
	assert.match(drawConnectors(undefined, [{ name: "claude.ai Gmail", scope: "one", alsoOn: [] }]), /<p class="muted">Loading your connectors…<\/p><\/section>/);
	assert.equal(empty(drawConnectors({ ok: true, account: "account", connectors: [] })), "|No connectors yet. Add them on claude.ai.|");
	for (const account of ["none", "key"] as const) assert.equal(empty(drawConnectors({ ok: true, account, connectors: [] })), "|Sign in to Claude Code with your claude.ai account to see your connectors.|Open Agents|");
	assert.match(drawConnectors({ ok: false, error: "Lokkit couldn't read your connectors from Claude Code." }), /<p class="error" role="alert">Lokkit couldn&#x27;t read your connectors from Claude Code\.<\/p><button type="button" class="button">Try again<\/button>/);
});

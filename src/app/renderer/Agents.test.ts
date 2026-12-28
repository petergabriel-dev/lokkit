import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { AuthStatus, Cli } from "../main/policy.ts";
import type { LoginView } from "./SessionPanel.tsx";
import { render } from "./render.ts";

const { Agents, CommandBox } = await import("./Agents.tsx");

const nothing = () => {};
type Props = Parameters<typeof Agents>[0];
const draw = (agents: Props["agents"], logins: Props["logins"] = {}) =>
	render(Agents, { agents, logins, onSignIn: nothing, onCancel: nothing, onCheckAgain: nothing, onCopy: async () => true, onContinue: nothing });
const READY: AuthStatus = { signedIn: true, version: "2.1.346" };
const OUT: AuthStatus = { signedIn: false };
const MISSING: AuthStatus = { signedIn: false, missing: true };
const login = (view: Partial<LoginView> = {}): LoginView => ({ busy: false, lines: [], ...view });
/** One agent's row, and what it says and offers. */
const rowOf = (html: string, cli: Cli) => html.slice(html.indexOf(`<li data-agent="${cli}">`), html.indexOf("</li>", html.indexOf(`<li data-agent="${cli}">`)));
const line = (row: string) => /<p class="setup-line" data-tone="(\w+)" role="status">([^<]*)<\/p>/.exec(row)?.slice(1);
const buttons = (html: string) => [...html.matchAll(/<button type="button" class="([^"]*)"([^>]*)>([^<]*)<\/button>/g)].map(([, cls, attrs, label]) => ({ cls, attrs, label, name: /aria-label="([^"]*)"/.exec(attrs!)?.[1] }));
const foot = (html: string) => {
	const at = html.slice(html.indexOf('<div class="setup-foot">'));
	const [button] = buttons(at);
	return { line: /<span class="muted">([^<]*)<\/span>/.exec(at)![1], label: button!.label, primary: button!.cls!.includes("button-primary"), off: button!.attrs!.includes("disabled") };
};
const primaries = (html: string) => html.split("button-primary").length - 1;

test("Welcome and agents: the approved words, one h1 and h2, a named card, and a picture with no words", () => {
	const html = draw({ claude: READY, codex: OUT });
	assert.match(html, /^<main class="setup"><div class="setup-intro"><div class="setup-words"><h1>Welcome to Lokkit<\/h1><p class="muted">Discuss, plan and build with your own coding agents\.<\/p><\/div>/);
	assert.match(html, /<div class="folder folder-row" aria-hidden="true"><div class="folder-card folder-conversation">/);
	assert.deepEqual([...html.matchAll(/folder-card folder-(\w+)/g)].map((m) => m[1]), ["conversation", "build", "plan"]);
	const words = html.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
	assert.ok(words.includes("|Discuss|Talk the work through.|Plan|Agree the tasks first.|Build|Review it, then merge.|Your agents|One is enough. You can add more later.|"), words);
	assert.ok(words.includes("|Agents have full access to your Mac|They run as you, and can change any file or run any command without asking first. Only Lokkit&#x27;s own data is protected.|"));
	assert.match(html, /<section class="setup-card" aria-labelledby="setup-agents"><div><h2 id="setup-agents">Your agents<\/h2>/);
	assert.equal(html.split("<h1>").length, 2);
	assert.doesNotMatch(html, /style=|<svg|<img|Show more|Grok/);
});

test("Welcome and agents over an open project is the same screen, with a title that can take focus", () => {
	const props = { agents: { claude: READY, codex: OUT }, logins: {}, onSignIn: nothing, onCancel: nothing, onCheckAgain: nothing, onCopy: async () => true, onContinue: nothing };
	const over = render(Agents, { ...props, overProject: true });
	assert.equal(over.replace('<h1 tabindex="-1">', "<h1>").replace('<h1 tabIndex="-1">', "<h1>"), render(Agents, props));
	assert.match(over, /<h1 tab[iI]ndex="-1">Welcome to Lokkit<\/h1>/);
	assert.match(readFileSync(new URL("./Agents.tsx", import.meta.url), "utf8"), /if \(overProject\) title\.current\?\.focus\(\);/);
});

test("Welcome and agents: every row state's line, tone, buttons and help", () => {
	const none = { claude: undefined, codex: undefined };
	const rows: [string, AuthStatus | undefined, LoginView | undefined, AuthStatus | undefined, [string, string], string[]][] = [
		["checking for the first time", undefined, undefined, OUT, ["muted", "Checking…"], []],
		["ready", READY, undefined, OUT, ["muted", "2.1.346"], []],
		["ready, its version unread", { signedIn: true }, undefined, OUT, ["muted", "Found on this Mac"], []],
		["signed out", OUT, undefined, OUT, ["needs", "Not signed in"], ["Sign in: Codex"]],
		["signed out, another ready", OUT, undefined, READY, ["muted", "Not signed in"], ["Sign in: Codex"]],
		["its check couldn't run", { signedIn: false, unknown: true }, undefined, OUT, ["needs", "Not signed in"], ["Sign in: Codex"]],
		["signing in", OUT, login({ busy: true }), OUT, ["needs", "Finish in your browser"], ["Cancel: Codex"]],
		["signing in, another ready", OUT, login({ busy: true }), READY, ["muted", "Finish in your browser"], ["Cancel: Codex"]],
		["didn't finish", OUT, login({ error: "Still not signed in to Codex." }), OUT, ["danger", "Still not signed in"], ["Sign in: Codex"]],
		["can't start here", OUT, login({ terminal: "codex login" }), OUT, ["danger", "Sign-in couldn&#x27;t start from Lokkit"], ["Check again: Codex", "Copy: Codex"]],
		["can't start here, checked again", OUT, login({ terminal: "codex login", error: "x" }), OUT, ["danger", "Still not signed in"], ["Check again: Codex", "Copy: Codex"]],
		["not installed", MISSING, undefined, OUT, ["needs", "Not found on this Mac"], ["How to install Codex"]],
		["still missing", MISSING, login({ error: "Codex still isn't found on this Mac." }), READY, ["danger", "Still not found"], ["How to install Codex"]],
		["checking again after a sign-in in Terminal", OUT, login({ busy: true, checking: true, terminal: "codex login" }), OUT, ["muted", "Checking…"], ["Check again: Codex", "Copy: Codex"]],
	];
	for (const [what, status, view, other, said, names] of rows) {
		const row = rowOf(draw({ ...none, claude: other, codex: status }, view ? { codex: view } : {}), "codex");
		assert.deepEqual(line(row), said, what);
		assert.deepEqual(buttons(row).map((b) => b.name), names, what);
		assert.equal(row.includes('<span class="setup-signed-in">Signed in</span>'), status?.signedIn === true, what);
	}
	const terminal = rowOf(draw({ claude: OUT, codex: OUT }, { claude: login({ terminal: "claude auth login" }) }), "claude");
	assert.match(terminal, /<p>Run this in Terminal, then check again\.<\/p><div class="command-box"><code>claude auth login<\/code>/);
	const again = buttons(rowOf(draw({ claude: OUT, codex: OUT }, { codex: login({ busy: true, checking: true, terminal: "codex login" }) }), "codex"))[0]!;
	assert.match(again.attrs!, /aria-disabled="true" aria-busy="true"/, "the pressed button stays");
	assert.doesNotMatch(again.attrs!, / disabled/);
	assert.match(rowOf(draw({ claude: MISSING, codex: OUT }), "claude"), /aria-expanded="false" aria-label="How to install Claude Code">How to install</);
});

test("Welcome and agents: a login's lines show under its row as text, while it runs and after it fails; never beside another state", () => {
	const lines = ["Open https://auth.example/x", "<b>code</b> 12"];
	const drawn = '<div class="panel-signin-lines"><p class="chat-row chat-notice">Open https://auth.example/x</p><p class="chat-row chat-notice">&lt;b&gt;code&lt;/b&gt; 12</p></div>';
	for (const view of [login({ busy: true, lines }), login({ lines, error: "Still not signed in to Codex." })]) assert.ok(rowOf(draw({ claude: OUT, codex: OUT }, { codex: view }), "codex").endsWith(drawn));
	for (const [status, view] of [[READY, login({ lines })], [OUT, login({ lines })], [MISSING, login({ lines, error: "x" })]] as const) assert.ok(!draw({ claude: OUT, codex: status }, { codex: view }).includes("panel-signin-lines"));
});

test("Welcome and agents: the footer, and at most one primary button on the screen", () => {
	const CONTINUE = { line: "Nothing starts until you send a message.", label: "Continue", primary: true, off: false };
	const LATER = { line: "Your first message needs an agent.", label: "Set up later", primary: false, off: false };
	const WAIT = { line: "", label: "Continue", primary: false, off: true };
	for (const [agents, expected] of [
		[{}, WAIT], [{ claude: OUT }, WAIT], [{ codex: MISSING }, WAIT], [{ codex: READY }, CONTINUE],
		[{ claude: OUT, codex: OUT }, LATER], [{ claude: MISSING, codex: { signedIn: false, unknown: true } }, LATER], [{ claude: OUT, codex: READY }, CONTINUE],
	] as const) assert.deepEqual(foot(draw(agents)), expected, JSON.stringify(agents));
	// Checking again isn't checking for the first time: the footer keeps its words.
	assert.deepEqual(foot(draw({ claude: OUT, codex: OUT }, { claude: login({ busy: true, checking: true }) })), LATER);

	const lead = (agents: Props["agents"], logins: Props["logins"] = {}) => {
		const html = draw(agents, logins);
		assert.ok(primaries(html) <= 1);
		return buttons(html).find((b) => b.cls!.includes("button-primary"))?.name;
	};
	assert.equal(lead({ claude: OUT, codex: OUT }), "Sign in: Claude Code");
	assert.equal(lead({ claude: MISSING, codex: OUT }), "Sign in: Codex");
	assert.equal(lead({ claude: OUT, codex: OUT }, { claude: login({ error: "x" }) }), "Sign in: Claude Code");
	assert.equal(lead({ claude: OUT, codex: OUT }, { claude: login({ terminal: "claude auth login" }) }), "Sign in: Codex");
	assert.equal(lead({ claude: OUT, codex: OUT }, { claude: login({ busy: true }) }), undefined, "one is signing in");
	assert.equal(lead({ claude: MISSING, codex: MISSING }), undefined);
	assert.equal(lead({ claude: READY, codex: OUT }), undefined, "Continue is the one, and has no agent in its name");
	assert.equal(primaries(draw({ claude: READY, codex: OUT })), 1);
});

test("Welcome and agents: help opens one at a time, install then version; focus follows a replaced button; Copy goes by name", () => {
	const source = readFileSync(new URL("./Agents.tsx", import.meta.url), "utf8");
	// One value holds the open help, and it shows only while the agent isn't found, so finding it closes it.
	assert.ok(source.includes("const [open, setOpen] = useState<Cli>();") && source.includes("onToggle={() => setOpen(open === cli ? undefined : cli)}"));
	assert.ok(source.includes(': missing ? (!open ? [] : still\n'));
	assert.ok(source.includes(`["Lokkit looked in every folder on your shell's PATH. Run this in a new Terminal window to see if it installed.", \`\${cli}-version\`]`));
	assert.ok(source.includes('["Paste this into Terminal. When it finishes, check again.", `${cli}-install`]'));
	assert.ok(source.includes('scrollIntoView({ block: "nearest" })'));
	assert.ok(source.includes('(row(held.current)?.querySelector("button") ?? rest.current)?.focus();'));
	// A double-click on Sign in… doesn't cancel what it just started.
	assert.ok(source.includes("onClick={(event) => event.detail < 2 && onCancel(cli)}"));
	const box = render(CommandBox, { command: "git-identity", label: "your name and email", onCopy: async () => true });
	assert.equal(box, '<div class="command-box"><code>git config --global user.name &quot;Your Name&quot;\ngit config --global user.email &quot;you@example.com&quot;</code><button type="button" class="button button-quiet" aria-label="Copy: your name and email">Copy</button></div>');
	assert.ok(source.includes("const COPIED_MS = 1600;"));
	assert.doesNotMatch(source, /clipboard|window\.lokkit|dangerouslySet|style=/);
});

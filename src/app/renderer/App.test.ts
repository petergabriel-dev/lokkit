import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { windowOptions } from "../main/policy.ts";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const app = read("./App.tsx");
const panel = read("./SessionPanel.tsx");

test("a waiting proposal is delivered once, with no click, and its planner's session doesn't take the selection", () => {
	assert.ok(app.includes('if (build.status === "active" && build.planChange && !build.planChange.delivered && !build.planChange.error) void deliverPlanChange(build, false);'));
	assert.ok(app.includes("const once = `${build.id}:${change?.at}`;"));
	assert.ok(app.includes("if (!change || busyBuilds.current.has(build.id) || (!retry && deliveries.current.has(once))) return;"), "once per proposal, and not while a request is in flight");
	assert.ok(app.includes("window.lokkit.deliverPlanChange(build.id)"));
	assert.ok(app.includes("else addSession(session, false, true);"), "a planner opened elsewhere shows its earlier messages");
	assert.ok(app.includes("onRedeliver: () => deliverPlanChange(build, true)"), "Send to planner again is the only retry");
});

test("the plan-change buttons, docs setup and MCP servers reach their actions", () => {
	for (const call of [
		"window.lokkit.approveRevision(build.id, planId)",
		"window.lokkit.dismissPlanChange(build.id)",
		"window.lokkit.initDocs()",
		'case "docs-init": return void initDocs();',
		'case "mcp-servers": return current.current.project ? void openMcpServers() : setError("Open a project first, then choose its MCP servers.");',
		"window.lokkit.getConnections(await ownKey())",
		'window.lokkit.setConnection(key, name, names.includes(name) ? "one" : "off")',
		// M10b: Read revision opens the Build's WorkerModal on Plan & tasks.
		'onReadRevision: () => openWorker({ kind: "build", build: build.id }, "tasks"),',
	]) assert.ok(app.includes(call), call);
});

test("M7: each panel is a Transcript over a Composer, fed by its session's own events, and keeps them while hidden", () => {
	assert.ok(!/terminalSize|onData|screenReader|fitAddon/.test(panel + app), "no terminal left in the panel or the app");
	assert.ok(panel.includes("<Transcript rows={rows}") && panel.includes("<Composer agent={label}"));
	// Activating a panel focuses its Composer, unless its session has ended (L46); inactive panels are hidden, not unmounted.
	assert.ok(panel.includes('if (active && session.status !== "exited") composer.current?.focus();'));
	assert.ok(panel.includes("hidden={!active}"));
	// One subscription for the page; events for a dropped session are discarded, the rest kept by id.
	assert.ok(app.includes("window.lokkit.onEvent((id, event) => events.current(id, event))"));
	assert.ok(app.includes("if (dropped.current.has(id)) return;"));
	assert.ok(app.includes("applyChatEvent(all[id] ?? EMPTY_CHAT, event)"));
	// The exit line is a notice row; Session → Stop stops only a running session's turn.
	assert.ok(app.includes('`Session ended (exit ${exitCode})`'));
	assert.ok(app.includes('case "stop": {'));
	const main = read("../main/main.ts");
	assert.ok(main.includes('{ label: "Stop", accelerator: "CmdOrCtrl+.", click: toFocused({ type: "stop" }) }'));
});


/** The body of the first app.css rule whose selector list is exactly `selector`. */
function rule(selector: string): string {
	const css = read("./app.css").replace(/\/\*[\s\S]*?\*\//g, "");
	const match = css.match(new RegExp(`(?:^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
	assert.ok(match, `app.css has a rule for ${selector}`);
	return match[1]!;
}

test("M10b T14: every row is a conversation: no mode word, no worker rows, no Build progress in the list", () => {
	const list = read("./ThreadList.tsx");
	assert.doesNotMatch(list, /MODE_LABELS|thread-mode|thread-progress|data-child|thread\.build|thread\.of\b/);
	assert.ok(list.includes("const label = conversationName(thread);"));
	assert.match(rule(".thread-label"), /flex: 0 1 auto;/);
});

test("both panel errors break long paths after a slash, as React text", () => {
	assert.ok(panel.includes("{i < parts.length - 1 && <>/<wbr /></>}"), "PathText puts a <wbr /> after each slash");
	assert.ok(panel.includes('<p className="panel-error" role="alert">{session.error && <PathText text={session.error} />}</p>'), "the session's error");
	assert.ok(panel.includes('<p className="error" role="alert"><PathText text={error} /></p>'), "PastThreadPanel's error");
});

test("row 66: the Build agent's proposal shows only while its revision waits", () => {
	const pane = read("./PlansPane.tsx");
	assert.ok(pane.includes("{body?.ok && body.proposal && revisionFor && ("));
	assert.ok(pane.includes("const revisionFor = revisionOf(builds, plan);"));
});

test("MF11: the page itself never scrolls, and the grid's narrowest columns fit the window's minimum width", () => {
	assert.match(rule("html,\nbody"), /^\s*overflow: hidden;\s*$/, "html and body never scroll");
	assert.match(rule(".app[data-threads][data-plans]"), /grid-template-columns: var\(--size-sidebar\) minmax\(320px, 1fr\) var\(--size-pane\);/);
	const tokens = read("./tokens.css");
	const px = (name: string) => Number(tokens.match(new RegExp(`${name}: (\\d+)px;`))?.[1]);
	// M10d: the columns sit in a --space-2 margin with --space-2 gutters. Below PLANS_WIDE Plans and notes lays over the
	// conversation instead of taking a column (M10b), so two columns fit the minimum window and three fit PLANS_WIDE.
	assert.match(rule(".app"), /gap: var\(--space-2\);[\s\S]*box-sizing: border-box;[\s\S]*padding: var\(--space-2\);/);
	const minWidth = windowOptions("/lokkit/preload.js").minWidth!;
	const wide = Number(read("./PlansPane.tsx").match(/export const PLANS_WIDE = (\d+);/)?.[1]);
	const two = px("--size-sidebar") + 320 + 3 * px("--space-2");
	const three = px("--size-sidebar") + 320 + px("--size-pane") + 4 * px("--space-2");
	assert.ok(two > 0 && two <= minWidth, `${two} px of columns in a ${minWidth} px window`);
	assert.ok(three > 0 && wide > minWidth && three <= wide, `${three} px of three columns from ${wide} px`);
});

test("M10d T4: the field, glass columns and Button, never frosted, with Reduce transparency and reduced motion", () => {
	const css = read("./app.css").replace(/\/\*[\s\S]*?\*\//g, "");
	// Project tabs: the page is see-through and draws no field; the strip's page draws it once, behind every project (strip.css).
	assert.doesNotMatch(rule("body"), /background|ambient/);
	assert.doesNotMatch(read("./app.css").replace(/\/\*[\s\S]*?\*\//g, ""), /^\s*(html|body|#root)[^{]*\{[^}]*background/m);
	assert.match(read("./strip.css"), /html,\nbody \{\n\tbackground:\n\t\tradial-gradient\([^;]*var\(--ambient-pool-cool\)[^;]*var\(--ambient-pool-glow\)[^;]*var\(--ambient-base\);/);
	assert.match(rule(".threads,\n.usage,\n.centre,\n.pane"), /background: linear-gradient\(135deg, var\(--glass-sheen\), transparent 45%\), var\(--glass-fill\);\s*border: 1px solid var\(--glass-stroke\);\s*border-radius: var\(--radius-lg\);\s*box-shadow: var\(--shadow-glass\);/);
	assert.match(rule(".button"), /min-height: var\(--size-button\);[\s\S]*font: var\(--type-body-strong\);[\s\S]*background: var\(--glass-fill\);[\s\S]*border-radius: var\(--radius-md\);/);
	assert.match(rule(".button-small"), /min-height: var\(--size-control\);/, "24 px, the WCAG 2.2 minimum target");
	assert.match(rule(".button:focus-visible"), /outline: 2px solid var\(--focus\);\s*outline-offset: 2px;/);
	// Clear glass is never frosted, and no colour is written outside tokens.css.
	for (const blur of css.matchAll(/backdrop-filter:\s*([^;]+);/g)) assert.match(blur[1]!, /^blur\(var\(--blur-glass\)\)$/);
	assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, "no colour literal in app.css");
	// Every transition fades over the tokens, and reduced motion stops it.
	for (const t of css.matchAll(/transition:\s*([^;]+);/g)) assert.match(t[1]!, /^(none|[a-z-]+ var\(--duration-(fade|modal)\) var\(--ease-out\)(, [a-z-]+ var\(--duration-(fade|modal)\) var\(--ease-out\))*)$/, t[1]);
	assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.button[\s,][^}]*\{\s*transition: none;/);
	// Reduce transparency: columns and buttons turn solid; what you act on is one step raised.
	const reduced = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"));
	assert.ok(reduced.length > 0, "a Reduce transparency block");
	assert.match(reduced, /\.threads,\s*\.usage,\s*\.centre,\s*\.pane,\s*\.button \{\s*background: var\(--surface-solid\);/);
	assert.match(reduced, /\.button:hover:not\(:disabled\),\s*\.button:active:not\(:disabled\) \{\s*background: var\(--surface-solid-raised\);/);
});

test("icon buttons and tooltips: the sizes, the wait, the float pane, and solid under Reduce transparency", () => {
	const css = read("./app.css").replace(/\/\*[\s\S]*?\*\//g, "");
	assert.match(rule(".icon"), /width: var\(--size-icon\);\s*height: var\(--size-icon\);/);
	assert.match(rule(".button-icon"), /width: var\(--size-button\);\s*padding: 0;\s*interest-delay: 350ms 150ms;/);
	assert.match(rule(".button-icon.button-small"), /width: var\(--size-control\);\s*border-radius: var\(--radius-sm\);/);
	assert.match(rule(".button-icon.button-round"), /border-radius: var\(--radius-pill\);/);
	assert.match(rule(".tooltip"), /position-area: top;\s*position-try-fallbacks: flip-block;[\s\S]*font: var\(--type-caption\);\s*color: var\(--ink\);[\s\S]*var\(--glass-fill-modal\)[^;]*var\(--ambient-base\);\s*border: 1px solid var\(--glass-stroke\);\s*border-radius: var\(--radius-sm\);\s*box-shadow: var\(--shadow-modal\);/);
	assert.doesNotMatch(rule(".tooltip"), /transition|animation/);
	const reduced = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"));
	assert.match(reduced, /\.button-quiet\.button-icon\[aria-pressed="true"\],\s*\.tooltip \{\s*background: var\(--surface-solid-raised\);/);
});

test("agent picker: a float pane beside its button that never leaves the window, the ring inside a row, and solid under Reduce transparency", () => {
	const css = read("./app.css").replace(/\/\*[\s\S]*?\*\//g, "");
	assert.match(rule(".agent-pane"), /position-try-fallbacks: flip-block, flip-inline, flip-block flip-inline;\s*position-try-order: most-height;[\s\S]*width: var\(--size-picker\);\s*max-height: calc\(100% - 2 \* var\(--space-1\)\);[\s\S]*overflow: hidden auto;[\s\S]*var\(--glass-fill-modal\)[^;]*var\(--ambient-base\);\s*border: 1px solid var\(--glass-stroke\);\s*border-radius: var\(--radius-lg\);\s*box-shadow: var\(--shadow-modal\);/);
	assert.match(rule(".agent-picker-label"), /overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;/);
	assert.match(rule(".agent-option:has(:checked)"), /font: var\(--type-body-strong\);[\s\S]*background: var\(--float-selected\);/);
	assert.match(css, /\.agent-option:has\(:focus-visible\),\s*\.agent-more:focus-visible \{\s*outline: 2px solid var\(--focus\);\s*outline-offset: -2px;/);
	assert.match(rule(".agent-note[data-low]"), /color: var\(--attention\);/);
	const block = css.slice(css.indexOf(".agent-picker {"), css.indexOf(".agent-switch .button {"));
	assert.doesNotMatch(block, /transition|animation|#[0-9a-f]{3}|rgb/i);
	const reduced = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"));
	assert.match(reduced, /\.agent-picker\[aria-expanded="true"\] \{\s*background: var\(--surface-solid-raised\);/);
	assert.match(reduced, /\.agent-pane,[\s\S]*?\{\s*background: var\(--surface-solid-raised\);/);
});

test("a conversation's header shows its name or agent in full: only the limits shorten, and the state wraps first", () => {
	assert.ok(panel.includes('{title !== undefined && <span className="panel-name">{headerName(title)}</span>}'));
	assert.equal(panel.split('<span className="panel-limits">').length - 1, 1, "the header puts the limits in their own element");
	const what = rule(".panel-header > .panel-what");
	assert.match(what, /min-width: auto;/, "its narrowest is its content's narrowest");
	assert.match(what, /overflow: visible;/, "clipping would let it shrink past the name");
	assert.match(rule(".panel-who"), /flex: none;/);
	assert.match(rule(".panel-limits"), /width: 0;[\s\S]*min-width: 0;[\s\S]*text-overflow: ellipsis;/, "the limits add nothing to the narrowest width and end in an ellipsis");
	assert.match(rule(".panel-state"), /flex: none;[\s\S]*flex-wrap: wrap;[\s\S]*max-width: 100%;/);
	assert.match(rule(".panel-header"), /flex-wrap: wrap;/);
	// In the worker window a planner's and a Build's panel have no header: the limits are in "…" Access.
	assert.ok(panel.includes("{!inWindow && <div className=\"panel-header\">"));
	assert.ok(app.includes("panelFor(session, true, true)"), "a worker's panel is in the window");
});

test("the cap: Approve Build is disabled while capped, described by the reason, which shows only when capped", () => {
	const pane = read("./PlansPane.tsx");
	// M10b: Approve Build is in the planner's WorkerModal Plan tab, not the library.
	assert.ok(app.includes("approving={approving} approveError={approveError && approveError.plan === plan?.id ? approveError.text : undefined} buildCap={state.buildCap}"), "the reason comes from main's state; the window never counts");
	// M9b: in ApproveBuild, whose id is its own (useId), so the Plans pane's and Home's cards never share one.
	assert.ok(pane.includes("const off = approving !== undefined || buildCap !== undefined;"));
	assert.ok(pane.includes("disabled={off || plan.taskCount === 0 || cli === undefined}"), "disabled while capped, natively");
	assert.ok(pane.includes("aria-describedby={capped ? `${ids}-cap` : undefined}"), "the reason is the button's description");
	assert.ok(pane.includes("const cap = capped && <p id={`${ids}-cap`} className=\"muted plan-cap\">{buildCap}</p>;"), "visible text, rendered only when capped");
	assert.ok(read("./WorkerPlan.tsx").includes('return canApprove ? "approve" : undefined;'), "only where Approve Build shows, never in the library");
	assert.match(rule(".plan-cap"), /margin: var\(--space-1\) 0 var\(--space-2\);/);
});

test("M7 task 12: the signed-out panel offers Sign in…, shows the login's lines as text, and falls back to Terminal and Check again", async () => {
	const { render } = await import("./render.ts");
	const { SessionPanel } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const session = { key: "s1", id: null, cli: "claude" as const, mode: "home" as const, status: "error" as const, error: "Not signed in to Claude Code.", signedOut: true };
	const props = { session, label: "Claude Code · Discuss", active: true, rows: [], onSend: noop, onStop: noop, onAnswer: noop, onSignIn: noop, onCheckSignIn: noop };

	const fresh = render(SessionPanel, props);
	assert.match(fresh, /<p class="panel-error" role="alert">Not signed in to Claude Code\.<\/p>/);
	assert.match(fresh, /<button type="button" class="button" aria-busy="false">Sign in…<\/button>/);
	assert.match(fresh, /· not signed in/);
	assert.doesNotMatch(fresh, /chat-composer/, "no Composer while nothing runs");

	const waiting = render(SessionPanel, { ...props, login: { busy: true, lines: ["Visit https://auth.example/x <b>now</b>"] } });
	assert.match(waiting, /<button type="button" class="button" disabled="" aria-busy="true">Waiting for sign-in…<\/button>/);
	assert.match(waiting, /· waiting for sign-in…/);
	assert.match(waiting, /<p class="chat-row chat-notice">Visit https:\/\/auth\.example\/x &lt;b&gt;now&lt;\/b&gt;<\/p>/, "plain text, the URL not a link");
	assert.doesNotMatch(waiting, /<a\s/);

	const failed = render(SessionPanel, { ...props, login: { busy: false, lines: [], error: "Still not signed in to Claude Code." } });
	assert.match(failed, /<p class="error" role="alert">Still not signed in to Claude Code\.<\/p>/);

	const terminal = render(SessionPanel, { ...props, login: { busy: false, lines: [], terminal: "claude auth login" } });
	assert.match(terminal, /Run this in Terminal, then check again: <code>claude auth login<\/code>/);
	assert.match(terminal, />Check again<\/button>/);
	assert.doesNotMatch(terminal, /Sign in…/);

	// A failure that isn't about sign-in offers neither.
	assert.doesNotMatch(render(SessionPanel, { ...props, session: { ...session, signedOut: undefined, error: "x" } }), /Sign in…|Check again/);
	// App (M10a): signing in sends the bare composer's kept draft once, and the login's lines reach only a login under way.
	assert.ok(app.includes("if (sendAfterSignIn.current !== cli) return;\n\t\tsendAfterSignIn.current = null;"));
	assert.ok(app.includes("return login?.busy ? { ...all, [cli]: { ...login, lines: [...login.lines, text] } } : all;"));
});

test("invariant 10, M7 task 17: hostile agent text stays text in every chat component of a live panel", async () => {
	const { render } = await import("./render.ts");
	const { SessionPanel } = await import("./SessionPanel.tsx");
	const { answerQuestion, chatFrom } = await import("./chat.ts");
	const noop = () => {};
	const bad = '<a href="https://example.com/x">l</a> <img src="x" onerror="alert(1)"> <script>alert(1)</script> [md](https://example.com/y) ![i](https://example.com/i.png)';
	const question = { question: bad, header: "<b>H</b>", multiSelect: false, options: [{ label: bad, description: bad }, { label: "B", description: "" }] };
	const live = chatFrom([
		{ type: "user", id: "u1", text: bad },
		{ type: "text", id: "a1", text: bad },
		{ type: "tool", id: "t1", name: "<b>Bash</b>", summary: bad, state: "ok", detail: bad, diff: bad },
		{ type: "notice", id: "n1", level: "info", text: bad },
		{ type: "notice", id: "n2", level: "error", text: bad },
		{ type: "question", id: "q1", questions: [question] },
		{ type: "question", id: "q2", questions: [question] },
	]);
	const rows = answerQuestion(live, "q2", { [bad]: bad }).rows;
	const session = { key: "s1", id: "123e4567-e89b-42d3-a456-426614174000", cli: "claude" as const, mode: "build" as const, status: "waiting" as const, error: bad };
	const html = [
		render(SessionPanel, { session, label: bad, active: true, rows, hidden: 2, sendError: bad, questionErrors: { q1: bad }, onSend: noop, onStop: noop, onAnswer: noop, onSignIn: noop, onCheckSignIn: noop }),
		render(SessionPanel, { session: { ...session, id: null, status: "error" as const, signedOut: true }, label: bad, active: true, rows: [], login: { busy: true, lines: [bad] },
			onSend: noop, onStop: noop, onAnswer: noop, onSignIn: noop, onCheckSignIn: noop }),
	].join("\n");
	assert.doesNotMatch(html, /<(a|img|script|iframe|b)\b/i, "no element from agent text");
	assert.doesNotMatch(html, /\s(href|src|onerror)="/, "no link, image or handler attribute");
	assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/, "the markup shows as text");
	// The tool's output only renders once expanded; it is a pre's text child, never markup.
	const preview = read("./Preview.tsx");
	assert.ok(preview.includes("{open && data.blocks.map((block, i) => <Block key={i} {...block} />)}"));
	assert.ok(preview.includes('<div key={i} className="preview-l"><code data-in={indentOf(line)}>{line}</code></div>'));
});

test("M8b T6, worker window: no header selects; a planner's model is in its message box, a Build's in \"…\"", async () => {
	const { render } = await import("./render.ts");
	const { SessionPanel } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const models = [{ id: "opus", label: "Opus 5.5", efforts: ["low", "high"] }, { id: "haiku", label: "Haiku 4.5", efforts: [] }];

	// In the worker window: no header selects. A planner's model is in its message box's bare picker; a Build's is
	// text in "…" Agent, and its message box has no picker.
	const session = { key: "s1", id: "123e4567-e89b-42d3-a456-426614174000", cli: "claude" as const, mode: "plan" as const, status: "idle" as const, models, model: "opus", effort: "high" };
	const props = { session, label: "Claude Code · Discuss", active: true, rows: [], onSend: noop, onStop: noop, onAnswer: noop, onSetModel: noop, onSignIn: noop, onCheckSignIn: noop, inWindow: true, connected: ["claude" as const] };
	const live = render(SessionPanel, props);
	assert.doesNotMatch(live, /picker-select|panel-header/);
	assert.match(live, /aria-label="Agent, model and effort: Claude Code · Opus 5\.5 · high"/);
	const build = { id: "b-000000000001", done: 1, total: 3, ready: false, status: "active" as const };
	const building = render(SessionPanel, { ...props, session: { ...session, mode: "build" as const }, build });
	assert.doesNotMatch(building, /<select|agent-picker/);
	const agent = app.slice(app.indexOf("const agentWords = (thread: string)"), app.indexOf("const detailsOf"));
	assert.ok(agent.includes("(session?.models ?? state.models?.[cli])?.find((m) => m.id === model)?.label ?? model"), "the model's label, else its id");
	assert.ok(agent.includes("...(effort !== undefined ? [effort] : [])"), "the agent's default: nothing");
});

test("M8b T6: App sends a choice with setModel, announces what the server answered, and keeps the list for a tab that learns its id later", () => {
	for (const call of [
		"const result = await window.lokkit.setModel(id, model, effort);",
		"patch(key, { model: result.session.model, effort: result.session.effort, notice: said, noticeAt: Date.now() });",
		"patch(key, { notice: result.error, noticeAt: Date.now() });",
		"reported.current.set(id, models);",
		"models: reported.current.get(session.id), model: session.model, effort: session.effort,",
		"onSetModel={(key, model, effort) => void setModel(key, model, effort)}",
	]) assert.ok(app.includes(call), call);
	assert.ok(app.includes("const said = result.session.model !== session.model ? `Model: ${label}` : `Effort: ${result.session.effort ?? \"model default\"}`;"));
});

test("M8b T6: the native selects (.picker-select) are the small controls' size, at most 16ch, with the focus ring and existing tokens only", () => {
	const select = rule(".picker-select");
	// M10d: the Composer's picker: clear, a hairline, --size-button high.
	for (const line of ["max-width: 16ch;", "height: var(--size-button);", "border: 1px solid var(--glass-stroke);", "border-radius: var(--radius-md);", "text-overflow: ellipsis;"]) assert.ok(select.includes(line), line);
	assert.match(rule(".picker-select:focus-visible"), /outline: 2px solid var\(--focus\);\s*outline-offset: 2px;/);
	assert.match(rule(".picker-label"), /font: var\(--type-caption\);\s*color: var\(--ink-muted\);/);
	assert.doesNotMatch(`${select}${rule(".picker-label")}`, /#[0-9a-f]{3,6}\b/i, "no colour outside tokens.css");
	assert.ok(!panel.includes("style="), "no style attribute");
});

/** What the agent picker's button reads, and whether it is off. */
const picks = (html: string): [string, "off"?] => {
	const [, attributes, label] = html.match(/<button type="button" class="button agent-picker"([^>]*)><span class="agent-picker-label">(.*?)<\/span>/)!;
	return attributes!.includes(' disabled=""') ? [label!, "off"] : [label!];
};

test("M8c T7: the planner's suggestion prefills the picker and shows one line with Lokkit's label; a stale one prefills nothing", async () => {
	const { render: draw } = await import("./render.ts");
	const { ApproveBuild } = await import("./PlansPane.tsx");
	const noop = () => {};
	const render = (props: object) => draw(ApproveBuild, props as never);
	const plan = { id: "p-0123456789ab", thread: "t1", title: "Plan", status: "draft" as const, sha256: "a".repeat(64), bytes: 10, taskCount: 1, createdAt: "2026-12-16T00:00:00.000Z" };
	const models = { codex: [{ id: "gpt-a", label: "GPT A", efforts: [] }, { id: "gpt-b", label: "GPT B", efforts: ["medium", "high"] }] };
	const props = { connected: [], onApprove: noop, agent: "codex" as const, models };
	const asked = (extra: object) => ({ ...props, plan: { ...plan, buildRequest: { cli: "codex", at: "x", ...extra } } });

	const shown = render(asked({ model: "gpt-b", effort: "high" }));
	assert.deepEqual(picks(shown), ["Codex · GPT B · high"]);
	assert.match(shown, /<p class="muted plan-choice-note">Suggested by the planner: GPT B · high<\/p>/);
	// A model without an effort, and an effort the model no longer offers: the model only.
	assert.match(render(asked({ model: "gpt-b" })), /Suggested by the planner: GPT B<\/p>/);
	assert.match(render(asked({ model: "gpt-b", effort: "xhigh" })), /Suggested by the planner: GPT B<\/p>/);
	// No longer in the list, or no list: nothing prefilled, no line.
	for (const stale of [render(asked({ model: "gpt-z", effort: "high" })), render({ ...asked({ model: "gpt-b" }), models: {} })]) {
		assert.doesNotMatch(stale, /Suggested by the planner/);
		assert.deepEqual(picks(stale), ["Codex · Default"]);
	}
	// No suggestion: as M8b.
	assert.doesNotMatch(render(asked({})), /Suggested by the planner/);
	assert.deepEqual(picks(render(asked({}))), ["Codex · Default"]);
	// The user's own pick replaces the prefill and the line stays: the choice is held apart from the suggestion.
	const pane = read("./PlansPane.tsx");
	assert.ok(pane.includes("const current = choice ?? (suggested ?"));
	assert.ok(pane.includes("const note = suggested && <p className=\"muted plan-choice-note\">Suggested by the planner: {suggested.label}"));
});

test("M8b T8: above Approve Build, Build with and the picker, on the plan's agent and its default", async () => {
	const { render } = await import("./render.ts");
	const { ApproveBuild } = await import("./PlansPane.tsx");
	const noop = () => {};
	const plan = { id: "p-0123456789ab", thread: "t1", title: "Add the picker", status: "draft" as const, sha256: "a".repeat(64), bytes: 10, taskCount: 2, createdAt: "2026-12-15T00:00:00.000Z" };
	const models = { codex: [{ id: "gpt-b", label: "GPT B", efforts: ["medium", "high"] }] };
	const props = { plan, connected: [], onApprove: noop, agent: "codex" as const, models };

	const listed = render(ApproveBuild, props);
	assert.match(listed, /<div class="plan-choice"><span class="picker-label" id="([^"]+)">Build with<\/span><button type="button" class="button agent-picker"[^>]* aria-label="Agent, model and effort: Codex · Default" aria-describedby="\1">/);
	assert.ok(listed.indexOf("plan-choice") < listed.indexOf("Approve Build"), "the picker comes before the button");
	assert.doesNotMatch(listed, /<select/);
	// Off while approving and at the Build cap, as Approve Build is.
	assert.deepEqual(picks(render(ApproveBuild, { ...props, approving: plan.id })), ["Codex · Default", "off"]);
	assert.deepEqual(picks(render(ApproveBuild, { ...props, buildCap: "Three Builds are open." })), ["Codex · Default", "off"]);
	// A revision for a Build, a plan already built, and no Approve: no picker (planBarKind, in WorkerModal.test.ts).

	// The choice goes with the approval, and App passes it on.
	const pane = read("./PlansPane.tsx");
	assert.ok(pane.includes("onClick={() => onApprove(plan.id, send)}"));
	assert.ok(app.includes("agent={plan?.buildRequest?.cli ?? record?.cli} models={state.models} connected={connected} />"), "M10b: in the WorkerModal's Plan tab");
	assert.ok(app.includes("const result = await window.lokkit.approveBuild(planId, choice);"));
	assert.match(rule(".plan-choice"), /flex-wrap: wrap;/);
});

test("M9b T6: ApproveBuild's picker: signed-in agents plus the requested one, starting on the request; each state", async () => {
	const { render } = await import("./render.ts");
	const { ApproveBuild } = await import("./PlansPane.tsx");
	const noop = () => {};
	const plan = { id: "p-0123456789ab", thread: "t1", title: "Add the picker", status: "draft" as const, sha256: "a".repeat(64), bytes: 10, taskCount: 2, createdAt: "2026-12-15T00:00:00.000Z" };
	const models = { codex: [{ id: "gpt-b", label: "GPT B", efforts: ["high"] }], claude: [{ id: "opus", label: "Opus", efforts: [] }] };
	const props = { plan: { ...plan, buildRequest: { cli: "codex" as const, at: "x", model: "gpt-b", effort: "high" } }, agent: "codex" as const, models, connected: ["claude"] as const, onApprove: noop };
	// Default: Claude Code signed in, Codex requested: both, Lokkit's labels, on the request, with its suggestion.
	const shown = render(ApproveBuild, props);
	assert.deepEqual(picks(shown), ["Codex · GPT B · high"]);
	const { pickerAgents } = await import("./AgentPicker.tsx"), { approveChoice } = await import("./PlansPane.tsx");
	const { agents } = approveChoice(props);
	assert.deepEqual(pickerAgents(props.connected, [], [], agents).map((a) => [a.label, a.note]), [["Claude Code", undefined], ["Codex", "Not signed in"]]);
	assert.ok(read("./PlansPane.tsx").includes("agents={pickerAgents(connected, [], [], agents)}"));
	assert.match(shown, /Suggested by the planner: GPT B · high/);
	assert.match(shown, /<button type="button" class="button button-small button-primary" aria-busy="false">Approve Build…<\/button>/);
	// No request: the planner's own agent; none of either: the first signed in.
	assert.deepEqual(picks(render(ApproveBuild, { ...props, plan, agent: "claude" as const, connected: [] })), ["Claude Code · Default"]);
	assert.deepEqual(picks(render(ApproveBuild, { ...props, plan, agent: undefined, connected: ["codex"] as const })), ["Codex · Default"]);
	// Empty: no agent at all: the picker is off and says so, and Approve Build off.
	const nobody = render(ApproveBuild, { ...props, plan, agent: undefined, connected: [] });
	assert.deepEqual(picks(nobody), ["No agent signed in", "off"]);
	assert.match(nobody, /<button type="button" class="button button-small button-primary" disabled="" aria-busy="false">Approve Build…<\/button>/);
	// Loading: Starting… and aria-busy; the picker off.
	const starting = render(ApproveBuild, { ...props, approving: plan.id });
	assert.match(starting, /<button type="button" class="button button-small button-primary" disabled="" aria-busy="true">Starting…<\/button>/);
	assert.deepEqual(picks(starting), ["Codex · GPT B · high", "off"]);
	// Capped: the reason as visible text, the button's description, with an id of its own.
	const capped = render(ApproveBuild, { ...props, buildCap: "Three Builds are open." });
	const described = capped.match(/button-primary"[^>]* aria-describedby="([^"]+)"/)![1]!;
	assert.match(capped, new RegExp(`<p id="${described.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" class="muted plan-cap">Three Builds are open\\.</p>`));
	// No tasks: off, with its title.
	assert.match(render(ApproveBuild, { ...props, plan: { ...props.plan, taskCount: 0 } }), /<button type="button" class="button button-small button-primary" disabled="" aria-busy="false" title="This plan has no tasks to build\.">Approve Build/);
	// Error: the refusal as an alert.
	assert.match(render(ApproveBuild, { ...props, error: "That model isn't in Codex's list." }), /<p class="error" role="alert">That model isn&#x27;t in Codex&#x27;s list\.<\/p>/);
	const pane = read("./PlansPane.tsx");
	// M10b: the WorkerModal's Plan tab approves; the library never does.
	assert.ok(app.includes("onApprove={(planId, choice) => void approveBuild(planId, choice, false)}"));
	assert.doesNotMatch(pane.slice(pane.indexOf("export function PlansPane("), pane.indexOf("/** The agent, model and effort a Build is approved with")), /ApproveBuild|onApprove/);
	assert.ok(!/style=/.test(pane), "no style attribute");
});

test("M9b T6: approveChoice: a new agent resets the model to its default; the click sends the agent only once picked", async () => {
	const { approveChoice } = await import("./PlansPane.tsx");
	const plan = { id: "p-0123456789ab", thread: "t1", title: "P", status: "draft" as const, sha256: "a".repeat(64), bytes: 10, taskCount: 2, createdAt: "x", buildRequest: { cli: "codex" as const, at: "x", model: "gpt-b", effort: "high" } };
	const models = { codex: [{ id: "gpt-b", label: "GPT B", efforts: ["high"] }], claude: [{ id: "opus", label: "Opus", efforts: ["high"] }] };
	const base = { plan, agent: "codex" as const, models, connected: ["claude", "codex"] as const };
	// Untouched: the suggestion, and no agent sent: main reads the request itself.
	assert.deepEqual(approveChoice(base).send, { model: "gpt-b", effort: "high" });
	// Another agent: its default, and the agent sent. The suggestion was for Codex, so it doesn't follow.
	const other = approveChoice({ ...base, picked: "claude", choice: {} });
	assert.deepEqual([other.cli, other.model, other.effort, other.suggested, other.send], ["claude", undefined, undefined, undefined, { cli: "claude" }]);
	// A model from its list, then back to Codex: reset again, and Codex's suggestion doesn't come back.
	assert.deepEqual(approveChoice({ ...base, picked: "claude", choice: { model: "opus", effort: "high" } }).send, { cli: "claude", model: "opus", effort: "high" });
	assert.deepEqual(approveChoice({ ...base, picked: "codex", choice: {} }).send, { cli: "codex" });
	// A model the chosen agent doesn't list is dropped: never another agent's model.
	assert.deepEqual(approveChoice({ ...base, picked: "claude", choice: { model: "gpt-b", effort: "high" } }).send, { cli: "claude" });
	// No agent to fall back on: the first signed in goes with the request.
	assert.deepEqual(approveChoice({ ...base, plan: { ...plan, buildRequest: undefined }, agent: undefined, connected: ["codex"] }).send, { cli: "codex" });
});

test("a refused merge stays shown: the review reloads with the refusal, not over it (M8b live check, F1)", () => {
	assert.ok(app.includes("async function loadReview(buildId: string, refused?: string) {"));
	assert.ok(app.includes("patchReview(buildId, { loading: true, error: refused });"));
	assert.ok(app.includes("patchReview(buildId, result.ok ? { loading: false, review: result.review, error: refused } : { loading: false, error: result.error });"));
	// M10c T8: an uncommitted refusal stays shown as the reloaded review's own block, with the open offers.
	assert.ok(app.includes('void loadReview(buildId, result.uncommitted ? undefined : [result.error, ...(result.files ?? [])].join("\\n"));'));
	assert.ok(!app.includes("void loadReview(buildId);"), "no reload that clears a refusal");
});

test("M8c T8: a card's click is checked, then goes to the window's own handlers; success settles the cards", () => {
	const proposal = read("./Proposal.tsx");
	// The page checks every action twice before anything is sent: in the card, and in App.
	assert.ok(proposal.includes("const checked = proposalAction(event.params);\n\t\tif (!checked) return;"));
	assert.ok(app.includes("const action = proposalAction(raw);"));
	assert.ok(app.includes('if (!action || !session?.id || session.mode === "build") return;'));
	for (const call of [
		"result = await switchSession(key, { cli: action.cli,",
		"result = await setModel(key, action.model, action.effort);",
	]) assert.ok(app.includes(call), call);
	// Each handler settles the session's cards only once the server said yes; Dismiss settles them locally, unlogged.
	assert.equal(app.match(/if \(result\.ok\) settleCards\(id\);/g)?.length, 2, "switchSession and (M9a) the Plan handoff");
	assert.ok(app.includes("patch(key, { model: result.session.model, effort: result.session.effort, notice: said, noticeAt: Date.now() });\n\t\t\tsettleCards(id);"));
	assert.ok(app.includes("onDismissProposal={(_key, _cardId) => session.id && settleCards(session.id)}"));
	assert.doesNotMatch(proposal, /window\.lokkit/, "the card sends nothing itself");
	// No style attribute, no raw HTML, no colour outside tokens.css; zod's eval test is off before anything loads.
	assert.doesNotMatch(proposal, /style=|style:/);
	const css = [".chat-proposal", ".chat-question-header,\n.chat-proposal-label,\n.offer-chip", ".chat-proposal-reason", ".chat-proposal-actions", ".chat-proposal-note", ".chat-proposal-error"].map(rule).join("\n");
	assert.doesNotMatch(css, /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i);
	// M10d: every transcript card is inset glass, still at most 88ch.
	const card = rule(".chat-question,\n.work-card,\n.chat-proposal,\n.offer-card,\n.plan-card");
	assert.match(card, /max-width: 88ch;/);
	assert.match(card, /background: none;\s*border: 1px solid var\(--glass-stroke\);\s*border-radius: var\(--radius-lg\);/);
	assert.match(rule(".chat-proposal-actions"), /flex-wrap: wrap;/);
	const entry = read("./main.tsx");
	assert.ok(entry.indexOf('import "./jitless.ts";') > 0 && entry.indexOf('import "./jitless.ts";') < entry.indexOf("import ", entry.indexOf('import "./jitless.ts";') + 1));
	assert.match(read("./jitless.ts"), /z\.config\(\{ jitless: true \}\);/);
});

test("M9a T8: a PlanHandoff click is checked twice, sends the one handoff request for Home, settles its cards on success and leaves the refusal under the card", () => {
	const proposal = read("./Proposal.tsx");
	// The card reports its click through the same checked action as every other; App checks it again.
	assert.ok(proposal.includes('void trigger("Plan", undefined, { type: ACTION, params });'));
	assert.ok(app.includes('case "plan-handoff":'));
	assert.ok(app.includes('if (session.mode !== "home" || action.cli === undefined) return;'));
	assert.equal(app.match(/window\.lokkit\.planHandoff\(/g)?.length, 1, "one request");
	assert.ok(app.includes("result = await window.lokkit.planHandoff(id, action.cli, action.model, action.effort);\n\t\t\t\tif (result.ok) settleCards(id);"));
	// A refusal: the same per-card error the other actions use, shown under the card.
	assert.ok(app.includes("return { ...all, [id]: result && !result.ok ? { ...rest, [cardId]: result.error } : rest };"));
	// The picker offers the agents signed in, and the planner default from the project's state.
	assert.ok(app.includes("{...(state.defaults?.planner ? { plannerDefault: state.defaults.planner } : {})}"));
	assert.ok(app.includes("window.lokkit.authStatus(cli).then((status) => know(cli, status), () => know(cli, { signedIn: false, unknown: true }))"));
	assert.ok(app.includes("connect(cli, true);"), "a sign-in adds the agent");
	assert.doesNotMatch(proposal, /window\.lokkit/, "the card sends nothing itself");
	assert.doesNotMatch(proposal, /style=|style:|dangerouslySetInnerHTML/);
	assert.match(rule(".chat-proposal-actions > .plan-choice"), /flex: 1 0 100%;/, "its own line, above Plan and Dismiss");
});

// --- M9a: Home in the window -------------------------------------------------------------------------

// M10a T13: two conversations, each with a planner and a Build; old Discuss, Code and unadopted Plan threads.
async function listFixture() {
	const { EMPTY_PROJECT_STATE } = await import("../main/policy.ts");
	const at = (n: number) => `2026-12-1${n}T00:00:00.000Z`;
	const thread = (id: string, mode: string, n: number, more: Record<string, unknown> = {}) => ({ id, cli: "codex" as const, mode, createdAt: at(n), lastActiveAt: at(n), codexThreadId: "x", ...more });
	const build = (id: string, threadId: string, conversation?: string) => ({ id, plan: `p-${id}`, thread: threadId, cli: "codex" as const, status: "active" as const, baseBranch: "main", branch: id, done: 1, total: 3, ticks: [], ...(conversation ? { conversation } : {}) });
	const state = {
		...EMPTY_PROJECT_STATE,
		threads: [
			thread("conv-a", "home", 1, { title: "Header work" }), thread("conv-b", "home", 4, { title: "Importer" }),
			thread("plan-a", "plan", 2, { startedBy: "conv-a" }), thread("plan-b", "plan", 5, { startedBy: "conv-b" }),
			thread("build-a", "build", 3, { build: "b-a" }), thread("build-b", "build", 6, { build: "b-b" }),
			thread("old-discuss", "discuss", 7), thread("old-code", "code", 8), thread("old-plan", "plan", 9), thread("old-build", "build", 9, { build: "b-old" }),
		],
		builds: [build("b-a", "build-a", "conv-a"), build("b-b", "build-b", "conv-b"), build("b-old", "old-build")],
	};
	const tab = (key: string, id: string, mode: "home" | "plan", status: SessionStatusT, more: Record<string, unknown> = {}) => ({ key, id, cli: "codex" as const, mode, status, ...more });
	return { state, tab, at };
}

test("M10b T5: the list shows conversations only, live and past together, newest activity first; no worker rows", async () => {
	const { threadRows } = await import("./rows.ts");
	const { state, tab, at } = await listFixture();
	const ids = (sessions: ReturnType<typeof tab>[], started = new Map<string, string>()) => threadRows(sessions as never, state as never, started).map((r) => r.id);
	// No sessions: past conversations, newest first; no planner, Build or old thread.
	assert.deepEqual(ids([]), ["conv-b", "conv-a"]);
	// A live conversation sorts by its own activity with the past ones; a new one by when it started; a live planner isn't listed.
	assert.deepEqual(ids([tab("k-a", "conv-a", "home", "idle"), tab("k-new", "conv-new", "home", "working"), tab("k-p", "plan-new", "plan", "idle", { startedBy: "conv-new" })], new Map([["k-new", at(9)]])),
		["k-new", "conv-b", "k-a"]);
	const rows = threadRows([], state as never, new Map());
	assert.ok(rows.every((r) => r.mode === "home"));
});

test("M10b T5: each row carries its conversation's needs-you count; a worker asking changes the count, never the order", async () => {
	const { threadRows } = await import("./rows.ts");
	const { state, tab } = await listFixture();
	const quiet = threadRows([tab("k-a", "conv-a", "home", "idle")] as never, state as never, new Map());
	const asking = threadRows([tab("k-a", "conv-a", "home", "idle")] as never, state as never, new Map(), { "conv-a": 2, "conv-b": 1 });
	assert.deepEqual(quiet.map((r) => r.id), asking.map((r) => r.id));
	assert.deepEqual(asking.map((r) => [r.id, r.needs]), [["conv-b", 1], ["k-a", 2]]);
	assert.deepEqual(quiet.map((r) => r.needs), [0, 0]);
	// An ended conversation keeps its count.
	assert.equal(threadRows([], state as never, new Map(), { "conv-a": 3 }).find((r) => r.id === "conv-a")!.needs, 3);
	// The old Discuss, Code, unadopted Plan threads and their Builds stay out.
	const listed = threadRows([], state as never, new Map()).map((r) => r.id);
	for (const id of ["old-discuss", "old-code", "old-plan", "old-build", "plan-a", "build-a"]) assert.ok(!listed.includes(id), id);
});

test("M10b T6: a conversation's row: a count chip only above 0, read last as \"<title>, <line 2>, <n> need(s) you\"; a past one reads Ended; the chip in the warning tokens, never cut", async () => {
	const { render } = await import("./render.ts");
	const { ThreadList, needsWords } = await import("./ThreadList.tsx");
	assert.deepEqual([needsWords(0), needsWords(undefined), needsWords(1), needsWords(3)], ["", "", "1 needs you", "3 need you"]);
	const row = { cli: "codex" as const, mode: "home" as const, lastActiveAt: "", planCount: 0, noteCount: 0, resumable: true };
	const noop = () => {};
	const html = render(ThreadList, {
		threads: [{ ...row, id: "a", title: "Header work", live: "idle" as const, model: "gpt-6", needs: 2 }, { ...row, id: "b", title: "Importer", needs: 1 }, { ...row, id: "c", title: "Quiet", needs: 0 }],
		activeId: "a", onSelect: noop, onClose: noop, onRename: noop, onNew: noop,
	});
	assert.match(html, /title="Header work, Codex · gpt-6, 2 need you"><span class="thread-line"><span class="thread-label">Header work<\/span><\/span><span class="thread-sub"><span class="visually-hidden">, <\/span><span class="thread-counts">Codex · gpt-6<\/span><\/span><span class="thread-count"><span class="visually-hidden">, <\/span>2 need you<\/span><\/button>/);
	assert.match(html, /title="Importer, Ended, 1 needs you">[\s\S]*?<span class="thread-counts">Ended<\/span>[\s\S]*?1 needs you<\/span>/);
	assert.match(html, /title="Quiet, Ended"><span class="thread-line"><span class="thread-label">Quiet<\/span><\/span><span class="thread-sub">[\s\S]*?<\/span><\/span><\/button>/, "no chip at 0");
	assert.equal((html.match(/thread-count"/g) ?? []).length, 2);
	assert.doesNotMatch(html, /data-child/);
	const chip = rule(".thread-count");
	// M10d: the attention Badge, and the selected row is strong glass with its hairline and lit edge, no left rule.
	for (const token of ["--attention", "--attention-tint", "--type-caption", "--radius-pill"]) assert.ok(chip.includes(`var(${token})`), token);
	assert.match(chip, /white-space: nowrap;/);
	assert.match(rule(".thread-item[data-selected]"), /background: var\(--glass-fill-strong\);\s*border-color: var\(--glass-stroke\);\s*box-shadow: var\(--shadow-glass\);/);
	assert.match(rule(".thread"), /min-height: var\(--size-row\);/);
	assert.match(read("./tokens.css"), /--size-row: 44px;/);
	assert.doesNotMatch(rule(".thread-item"), /border-left/);
	assert.match(rule(".thread-item"), /transition: background-color var\(--duration-fade\) var\(--ease-out\);/);
	for (const selector of [".thread-count", '.thread-item[data-mode="home"] .thread', ".thread-item"]) assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|animation/i, selector);
});

test("M10a T13: a conversation that holds or waits for the checkout says so on its second line; New conversation sits beside the heading and the empty text names the first message", async () => {
	const { threadRows } = await import("./rows.ts");
	const { iconWords, render } = await import("./render.ts");
	const { ThreadList, conversationLine } = await import("./ThreadList.tsx");
	const { state, tab } = await listFixture();
	const held = { ...state, checkout: { holder: { thread: "conv-a", name: "Header work" }, waiting: ["conv-b"], merges: [] } };
	const rows = threadRows([tab("k-a", "conv-a", "home", "idle", { model: "gpt-6" }), tab("k-b", "conv-b", "home", "idle")] as never, held as never, new Map());
	assert.deepEqual(rows.filter((r) => r.mode === "home").map((r) => [r.id, r.checkout, conversationLine(r)]), [["k-b", "waits", "Waiting for the checkout"], ["k-a", "holds", "Holds the checkout"]]);
	// Free: its agent and model; ended or past: "Ended" (M10b); starting and failed as today.
	const base = { id: "c", cli: "codex" as const, mode: "home" as const, lastActiveAt: "", planCount: 0, noteCount: 0, resumable: true };
	assert.equal(conversationLine({ ...base, live: "idle", model: "gpt-6" }), "Codex · gpt-6");
	assert.equal(conversationLine({ ...base, live: "working" }), "Codex");
	assert.equal(conversationLine(base), "Ended");
	assert.equal(conversationLine({ ...base, live: "exited" }), "Ended");
	assert.equal(conversationLine({ ...base, live: "starting" }), "starting…");
	assert.equal(conversationLine({ ...base, live: "error" }), "failed");
	const noop = () => {};
	const html = iconWords(render(ThreadList, { threads: rows, onSelect: noop, onClose: noop, onRename: noop, onNew: noop }));
	const head = '<nav class="threads" aria-label="Conversations"><div class="threads-head"><h2 class="threads-title">Conversations</h2><button type="button" class="button button-quiet button-icon threads-new">[square-pen] New conversation</button></div>';
	assert.ok(html.startsWith(head), html.slice(0, 400));
	// A conversation: its name alone on line 1 (no mode chip), its checkout words on line 2.
	assert.match(html, /<span class="thread-line"><span class="thread-label">Header work<\/span><\/span><span class="thread-sub"><span class="visually-hidden">, <\/span><span class="thread-checkout">Holds the checkout<\/span><\/span>/);
	// M10b: no worker rows; workers are rows in their conversation.
	assert.doesNotMatch(html, /data-child|data-mode="plan"|data-mode="build"/);
	assert.ok(html.endsWith("</ul></nav>"), "no foot under the list");
	const empty = iconWords(render(ThreadList, { threads: [], onSelect: noop, onClose: noop, onRename: noop, onNew: noop }));
	assert.ok(empty.startsWith(head));
	assert.match(empty, /<p class="muted threads-empty">No conversations yet\. Your first message starts one\.<\/p>/);
	const list = read("./ThreadList.tsx");
	assert.ok(list.includes('document.querySelector<HTMLElement>(".threads-new")'), "F6 lands on the button when the list is empty");
	assert.ok(app.includes("onSelect={setActiveKey} onNew={newConversation}"));
	for (const selector of [".threads-title", ".threads-head,\n.pane-head", ".thread-checkout"]) assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i, selector);
});
type SessionStatusT = "starting" | "idle" | "working" | "waiting" | "switching" | "exited" | "error";

test("M10a T12: StartConversation: its title, field, picker on the project's default, help line, and its starting and refused states with the draft kept", async () => {
	const { iconWords, render: draw } = await import("./render.ts");
	const render: typeof draw = (component, props) => iconWords(draw(component, props));
	const { StartConversation, START_HELP } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const models = { codex: [{ id: "gpt-6", label: "GPT-6", efforts: ["low", "high"] }] };
	const props = { choice: { cli: "codex" as const, model: "gpt-6", effort: "high" }, models, connected: ["codex" as const], draft: [] as const, onDraft: noop, onChoice: noop, onSend: noop };
	const idle = render(StartConversation, props);
	assert.match(idle, /^<div class="start-conversation-scroll"><section class="start-conversation" aria-labelledby="start-conversation-title"><h2 class="start-conversation-title" id="start-conversation-title">What are we working on\?<\/h2><div class="chat-composer">/);
	assert.ok(idle.includes('aria-label="Message to a new conversation" aria-placeholder="Describe the work, or say “plan …”"'));
	// The picker: one button that says the project's default.
	assert.match(idle, /<div class="chat-composer-foot"><div class="chat-composer-picker"><button type="button" class="button agent-picker agent-picker-bare"[^>]* aria-label="Agent, model and effort: Codex · GPT-6 · high">/);
	assert.match(render(StartConversation, { ...props, choice: { cli: "codex" as const } }), /<span class="agent-picker-label">Codex · Default<\/span>/);
	assert.doesNotMatch(idle, /<select/);
	// Empty field: Send disabled; the help line under the composer; no open work list.
	assert.match(idle, /<button type="button" disabled="" class="button button-primary button-icon button-round">\[arrow-up\] Send<\/button><\/div><\/div><\/div><p class="start-conversation-help">/);
	assert.ok(idle.endsWith(`<p class="start-conversation-help">${START_HELP.replace(/'/g, "&#x27;")}</p></section></div>`));
	assert.doesNotMatch(idle, /Open work|start-home/);
	// Starting: field, picker and Send disabled, Send reads Starting…; refused: the reason under the composer, the draft kept.
	const header = [{ type: "text" as const, text: "fix the header" }];
	const busy = render(StartConversation, { ...props, draft: header, busy: true });
	assert.match(busy, /<div class="chat-composer-input" role="textbox" aria-multiline="true" aria-label="Message to a new conversation" aria-placeholder="[^"]*" contentEditable="false" aria-disabled="true">fix the header<br data-tail=""\/><\/div>/);
	assert.match(busy, /disabled="" aria-busy="true" class="[^"]*">\[arrow-up\] Starting…<\/button>/);
	assert.match(busy, /class="button agent-picker agent-picker-bare"[^>]* disabled="" title="The conversation is starting\."/);
	const refused = render(StartConversation, { ...props, draft: header, error: "The agent didn't start." });
	assert.match(refused, />fix the header<br data-tail=""\/><\/div>/);
	assert.match(refused, /<p id="[^"]+" class="chat-composer-line error" role="alert">The agent didn&#x27;t start\.<\/p><\/div><p class="start-conversation-help">/);
	assert.match(refused, /<button type="button" class="button button-primary button-icon button-round">\[arrow-up\] Send<\/button>/);
	for (const selector of [".start-conversation", ".start-conversation-title", ".start-conversation-help", ".chat-composer-foot", ".chat-composer-picker"]) assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i, selector);
	assert.match(rule(".start-conversation"), /max-width: 88ch;/);
	assert.match(rule(".start-conversation-scroll"), /flex: 1;\s*min-height: 0;\s*overflow-y: auto;/, "taller than the window, it scrolls, and the title is never cut off");
	assert.match(rule(".chat-composer-foot"), /align-items: flex-end;[\s\S]*justify-content: space-between;/, "L9: Send stays at the lower right");
	assert.doesNotMatch(rule(".chat-composer-foot"), /flex-wrap/);
	assert.match(rule(".chat-composer-picker"), /flex: 1;[\s\S]*min-width: 0;/, "the picker's label is what shortens");
	assert.doesNotMatch(rule(".chat-composer-picker"), /flex-wrap/);
	// The live composer keeps its own placeholder and its Send.
	const { Composer } = await import("./Chat.tsx");
	assert.match(render(Composer, { agent: "Codex", status: "idle", onSend: noop, onStop: noop }), /placeholder="Message Codex…"[\s\S]*>\[arrow-up\] Send<\/button><\/div><\/div><\/div>$/);
	// The window: with nothing selected, the bare composer on the project's conversation default, else the first signed-in agent.
	assert.ok(app.includes('const choice: AgentChoice = pick ?? state.defaults?.home ?? { cli: connected[0] ?? "claude" };'));
	assert.ok(app.includes("{!activeRow && (\n\t\t\t\t\t<StartConversation choice={choice} models={state.models} connected={connected} missing={missing} checking={checking} busy={start.busy} error={start.error}"));
	assert.ok(app.includes('<p className="visually-hidden" role="status">{said}</p>'));
});

test("M10a T12: no agent starts on open: the latest conversation is selected as past, and with none the bare composer shows", () => {
	const list = read("./ThreadList.tsx");
	assert.doesNotMatch(app, /startHome|homeStart|homeTried|StartHome|authStatus\(home\.cli\)/);
	assert.ok(app.includes("if (opened && selectedOnOpen.current !== opened) {"));
	assert.ok(app.includes('const homes = next.threads.filter((t) => t.mode === "home").sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));'));
	assert.ok(app.includes("const latest = homes.find((t) => t.id === openOn.current) ?? homes[0];"), "or the one clicked on the open screen");
	assert.ok(app.includes("if (latest && current.current.activeKey === undefined) setActiveKey(latest.id);"));
	// The only start is the bare composer's: no window path starts an agent without a message.
	assert.equal(app.split("window.lokkit.startSession(").length, 2);
});

test("M10a T12: the first message sends one start with the picked agent, model and effort, and the conversation is listed only once it started", () => {
	const startFn = app.slice(app.indexOf("async function startConversation(sent: Draft) {"), app.indexOf("function newConversation()"));
	assert.ok(startFn.includes("if (!current.current.project || starting.current) return;"), "one start at a time");
	// M11a: with the pills' paths, and no text when white space is all there is beside them.
	assert.ok(startFn.includes("? await window.lokkit.startSession(cli, messageText(message.text, paths.length), from, paths)\n\t\t\t\t: await window.lokkit.startParts(cli, message.parts, from, paths);"));
	// Listed and selected only from the server's answer; only what was sent clears, and only then (M11b).
	assert.ok(startFn.includes("if (result.ok) {\n\t\t\t\taddSession(result.session, true, false);"));
	assert.ok(startFn.includes("setDraft((now) => withoutSent(now, sent));"));
	assert.doesNotMatch(startFn, /setSessions|status: "starting"/);
	assert.ok(startFn.includes("setStart({ error: result.error, ...(result.signedOut ? { signIn: cli } : {}) });\n\t\t\tsetSaid(result.error);"));
	assert.doesNotMatch(startFn, /setDefaults/, "a pick changes only this start");
	// The preload request carries the message and no mode; M11a: and the attached paths, only when there are some.
	const preload = read("../preload/preload.ts");
	assert.ok(preload.includes('ipcRenderer.invoke("session:start", {\n\t\t\tcli, message, ...(from?.model !== undefined ? { model: from.model, ...(from.effort !== undefined ? { effort: from.effort } : {}) } : {}),\n\t\t\t...(attachments?.length ? { attachments: [...attachments] } : {}),'));
	assert.doesNotMatch(preload.slice(preload.indexOf("startSession:"), preload.indexOf("\t\t}),", preload.indexOf("startSession:"))), /\bmode\b/);
});

test("M10a T12: a signed-out start keeps the message and sends it once after sign-in", () => {
	const startFn = app.slice(app.indexOf("async function startConversation(sent: Draft) {"), app.indexOf("function newConversation()"));
	assert.ok(startFn.includes("if (result.signedOut) {\n\t\t\t\tconnect(cli, false);\n\t\t\t\tsendAfterSignIn.current = cli;"));
	const signed = app.slice(app.indexOf("function signedIn(cli: Cli) {"), app.indexOf("// Sign in…: main starts"));
	assert.ok(signed.includes("if (sendAfterSignIn.current !== cli) return;\n\t\tsendAfterSignIn.current = null;"), "once");
	assert.ok(signed.includes("const kept = current.current.draft;\n\t\tconst paths = attachedNow.current[START_KEY]?.length ?? 0;\n\t\tif ((draftHasContent(kept) || paths > 0) && !planAlone(kept, paths)) void startConversation(kept);"));
	// Today's sign-in panel shows in the bare composer.
	assert.ok(app.includes("signIn: <SignIn cli={start.signIn} login={logins[start.signIn]} onSignIn={(cli) => void signIn(cli)} onCheckSignIn={(cli) => void checkSignIn(cli)}\n\t\t\t\t\t\t\t{...otherAgent(start.signIn)} onSwitchAgent={switchStartAgent} />"));
});

test("M10a T12: File → New Session and the list's button show the bare composer and focus its field", () => {
	assert.ok(app.includes('case "new-conversation": return newConversation();'));
	assert.ok(app.includes("function newConversation() {\n\t\tsetActiveKey(undefined);\n\t\tsetFocusStart((n) => n + 1);\n\t}"));
	assert.ok(app.includes("if (focusStart) startField.current?.focus();"));
	assert.ok(app.includes("fieldRef={startField}"));
});

test("M9a T9: a planner Home opened joins the list without focus; a past conversation resumes beside the live ones (M10a)", () => {
	assert.ok(app.includes("window.lokkit.onOpened((session) => opened.current(session)),"));
	assert.ok(app.includes("if (!current.current.sessions.some((s) => s.id === session.id)) addSession(session, false, true);"), "not selected; its first message loads from the log");
	assert.doesNotMatch(app, /const fresh = current\.current\.sessions\.find/);
	// M10b: a conversation has no colour: its panel and row are neutral, its turns ruled in the border colour.
	// M10d: nor does a worker's panel: no mode colour anywhere in a panel; every user turn takes the --control-stroke rule.
	assert.doesNotMatch(rule(".panel"), /--mode-/);
	assert.match(rule(".chat-user"), /border-left: 2px solid var\(--control-stroke\);/);
	assert.match(rule(".panel-header"), /border-bottom: 1px solid var\(--glass-stroke\);/);
	assert.doesNotMatch(rule(".panel-header"), /background|transition/);
	assert.match(rule(".panel-name"), /font: var\(--type-title\);/);
	// M10d: Signal is retired: none of its tokens is declared or used.
	assert.doesNotMatch(read("./app.css") + read("./tokens.css"), /-{2}(color-|text-(xs|sm|md|lg)\b|radius-[12]\b|font-ui\b|space-inset\b|mode-(color|tint)\b|slate-|blue-)/);
});

test("M9a T10: the Defaults dialog: two fieldsets of Agent, Model and Effort with Lokkit's labels; Not set; not signed in; Save until changed; no confirmation", async () => {
	const { render } = await import("./render.ts");
	const { DefaultsDialog } = await import("./DefaultsDialog.tsx");
	const noop = () => {};
	const lists = { codex: [{ id: "gpt-6", label: "GPT-6", efforts: ["low", "high"] }], claude: [{ id: "opus", label: "Opus", efforts: [] }] };
	const html = render(DefaultsDialog, { open: false, defaults: { planner: { cli: "codex", model: "gpt-6", effort: "high" } }, lists, connected: ["codex"], onSave: async () => undefined, onClose: noop });
	assert.match(html, /^<dialog class="dialog" aria-labelledby="([^"]+)"><form class="dialog-form"><h2 id="\1" class="dialog-title">Defaults<\/h2>/);
	assert.deepEqual([...html.matchAll(/<legend class="defaults-legend">(\w+)<\/legend>/g)].map((m) => m[1]), ["Conversations", "Planner"]);
	assert.equal([...html.matchAll(/<label class="picker-label" for="([^"]+)">(?:Agent|Model|Effort)<\/label><select id="\1" class="picker-select"/g)].length, 6);
	const [home, planner] = html.split('<fieldset class="defaults-row"').slice(1);
	// Home has no default: Not set, and its Model and Effort disabled. An agent not signed in is still listed, marked.
	assert.match(home!, /<option value="" selected="">Not set<\/option><option value="claude">Claude Code \(not signed in\)<\/option><option value="codex">Codex<\/option>/);
	assert.equal([...home!.matchAll(/class="picker-select" disabled="">/g)].length, 2);
	// Planner: the saved choice selected, with Lokkit's labels.
	assert.match(planner!, /<option value="codex" selected="">Codex<\/option>/);
	assert.match(planner!, /<option value="">Default model<\/option><option value="gpt-6" selected="">GPT-6<\/option>/);
	assert.match(planner!, /<option value="">Default effort<\/option><option value="low">low<\/option><option value="high" selected="">high<\/option>/);
	assert.match(html, /A new conversation starts with these\. A planner uses them unless you pick others on the card\. Choosing on the card also updates Planner\./);
	assert.match(html, /<button type="button" class="button button-small">Cancel<\/button><button type="submit" class="button button-small" disabled="" aria-busy="false">Save<\/button>/);
	const source = read("./DefaultsDialog.tsx");
	assert.ok(source.includes('{saving ? "Saving…" : "Save"}') && source.includes("aria-busy={saving || undefined}"));
	assert.ok(source.includes('{error && <p className="error defaults-error" role="alert">{error}</p>}'));
	assert.doesNotMatch(source, /confirm\(|style=|dangerouslySetInnerHTML|window\.lokkit/);
	// App: File → Defaults… opens it; Save goes through settings:defaults.
	assert.ok(read("../main/main.ts").includes('{ label: "Defaults…", click: toFocused({ type: "defaults" }) },'));
	assert.ok(app.includes('case "defaults": return current.current.project ? setDefaultsOpen(true) :'));
	assert.ok(app.includes("const result = await window.lokkit.setDefaults(await ownKey(), next);"));
	for (const selector of [".defaults-row", ".defaults-legend", ".defaults-fields", ".defaults-field", ".defaults-error"]) assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i, selector);
	assert.match(rule(".defaults-fields"), /flex-wrap: wrap;/);
});

test("M10b T11: a worker never takes the centre: rows open the WorkerModal on the tab asked for; only conversations are selected, drawn or cycled", () => {
	assert.doesNotMatch(app, /const openThread =|const openReview =/, "M9b's routes into the centre are gone");
	const open = app.slice(app.indexOf("const openWorker = (worker: ModalWorker, tab?: WorkerTab) => {"), app.indexOf("/**\n\t * M10b: a Reply goes"));
	assert.ok(open.includes("setModal({ worker, tab: selected });"));
	assert.ok(open.includes('if (worker.kind === "build" && selected === "review") void loadReview(worker.build);'), "Open review loads the review in the modal");
	assert.ok(open.includes('openWorker({ kind: "planner", thread: item.record.thread }, tab);'), "a Build request opens its planner (Read the plan: on Plan)");
	assert.doesNotMatch(open, /setActiveKey/);
	assert.ok(app.includes('if (session.mode === "home") setActiveKey((active) => (select || active === session.id ? key : active));'), "a new worker session never takes the selection");
	// L31: an ended tab of the thread gives way to the resumed session, whoever resumed it; a running one is left alone.
	// L1: it keeps that tab's key, so its panel, the draft typed in it and its attachments stay.
	assert.ok(app.includes("const key = stale[0] ?? `session-${++nextKey}`;"));
	assert.ok(app.includes("setSessions((list) => [...list.filter((s) => !stale.includes(s.key)), {"));
	assert.ok(app.includes('current.current.sessions.some((s) => s.id === id && s.status !== "exited" && s.status !== "error")) return;'));
	assert.ok(app.includes('{sessions.filter((session) => session.mode === "home").map((session) => panelFor(session, session.key === activeKey))}'));
	assert.ok(app.includes('const list = current.current.sessions.filter((s) => s.mode === "home");'), "next and previous cycle conversations only");
	// A Build's revision leads into the modal.
	assert.ok(app.includes('onReadRevision: () => openWorker({ kind: "build", build: build.id }, "tasks"),'));
	// One modal: the WorkerModal, closed by Close or Esc back to the conversation where it was.
	assert.equal((app.match(/<WorkerModal /g) ?? []).length, 1);
	assert.ok(app.includes("onTab={openWorkerTab} onClose={() => setModal(undefined)}>"));
	// Worker window: one header; "…" holds the details and the actions, a paused Build's Resume is in the header.
	assert.ok(app.includes("details={workerModal?.details ?? {}} menu={workerModal?.menu} resume={workerModal?.resume} status={workerModal?.status}"));
	assert.ok(app.includes("details: detailsOf(conversationTitle(build.conversation), build.thread, { branch: build.branch, access: MODE_LIMITS.build }),"));
	assert.ok(app.includes("details: detailsOf(conversationTitle(record?.startedBy ?? session?.startedBy), thread, { access: MODE_LIMITS.plan }),"), "Access for a planner too (D17)");
	assert.ok(app.includes('...(build.status === "active" && !running ? { resume: <BuildResume busy={resumingNowBusy} off={busy === "discard"} onResume={() => void resumeThread(build.thread)} /> } : {}),'));
	assert.doesNotMatch(app, /\bactions=\{workerModal|conversation=\{workerModal/);
});

test("L28: with the WorkerModal open the Session menu acts on its worker, and ⌘W closes the modal; nothing ends behind a dialog", () => {
	const handler = app.slice(app.indexOf("function onCommand(command: MenuCommand) {"), app.indexOf("function onReturned("));
	assert.ok(handler.includes("const active = current.current.modal ? openWorkerSession()?.key : current.current.activeKey;"));
	const close = handler.slice(handler.indexOf('case "close-session":'), handler.indexOf('case "undo":'));
	assert.ok(close.indexOf('if (document.querySelector("dialog[open]:not(.worker-modal)")) return;') < close.indexOf("return current.current.modal ? setModal(undefined) : void (active && closeSession(active));"));
	assert.ok(read("./WorkerModal.tsx").includes('className="dialog worker-modal"'), "the class it's told apart by");
	// Worker window: Close, Escape and ⌘W only hide it. Only Pause Build in "…" ends a Build's session, and Discard Build…
	// goes through discardBuild, which main confirms natively.
	assert.deepEqual(app.match(/working\(build\.id, "(stop|discard)", \(\) => \w+\(/g), ['working(build.id, "stop", () => closeSession(', 'working(build.id, "discard", () => discardBuild(']);
	assert.ok(app.includes("const result = await window.lokkit.discardBuild(build.id);"));
	assert.equal((handler.match(/activeKey/g) ?? []).length, 1, "no other command reads the selection itself");
	// L16: Edit → Undo and Redo go to the field with focus.
	assert.ok(handler.includes('case "redo": return editStep(command.type);'));
});

test("M10b T11: F6 and ⇧F6 do nothing while the WorkerModal is open", () => {
	assert.ok(app.includes('case "focus-threads": return current.current.modal ? undefined : showThreads();'));
	assert.ok(app.includes('case "focus-plans": return current.current.modal ? undefined : showPlans();'));
});

test("M10b T11: Reply sends to a running worker's own session, else resumes it with the text as its first message; the row reads answered; a failure keeps the text", () => {
	const reply = app.slice(app.indexOf("const replyTo = async (item: WorkItem, text: string)"), app.indexOf("// Drawn once per change"));
	assert.ok(reply.includes("if (!(await window.lokkit.send(id, text))) return \"Lokkit couldn't send your reply: the session isn't running.\";"));
	assert.ok(reply.includes("const result = await window.lokkit.resumeThread(id, text);"));
	// L23: a planner that is asking gets it as the answer to its open cards, never as a message behind them.
	assert.ok(reply.indexOf('if (item.kind === "planner" && item.state === "asking") {') < reply.indexOf("window.lokkit.send(id, text)"));
	assert.ok(reply.includes("if (!(await answer(id, card.id, Object.fromEntries(card.questions.map((q) => [q.question, text]))))) return"));
	assert.ok(reply.includes('const worker = item.kind === "planner" ? "the planner" : "the Build";'));
	assert.ok(reply.includes("return `Lokkit couldn't resume ${worker}: ${result.error}`;"));
	// L29: Reply and Resume never start the same worker twice.
	assert.ok(reply.indexOf("if (resumingNow.current.has(id) || ending.current.has(id)) return") < reply.indexOf("resumingNow.current.add(id);"));
	assert.ok(reply.includes("addSession(result.session, false, true);"), "resumed without taking the selection");
	assert.ok(reply.includes("markAnswered(item);\n\t\tsetSaid(\"Reply sent\");\n\t\treturn undefined;"));
	// Never the conversation's agent, and no approve, merge, discard or switch on this path (invariants 1, 4 and 10).
	assert.doesNotMatch(reply, /approveBuild|approveRevision|mergeBuild|discardBuild|switchSession|whatNow|conversation/);
});

test("M10b T11: counts come from every conversation into the list and the modal's others; an ended conversation shows its log and its live rows", () => {
	assert.ok(app.includes("const allWork = useMemo(() => (allWorkRef.current = workByConversation(sessions, chats, state, allWorkRef.current)), [sessions, chats, state]);"));
	assert.ok(app.includes("const needs = useMemo(() => Object.fromEntries(Object.entries(allWork).map(([c, list]) => [c, needsCount(list, answered)])), [allWork, answered]);"));
	assert.ok(app.includes("const rows = threadRows(sessions, state, started.current, needs);"));
	assert.ok(app.includes("othersNeedingYou(allWork, answered, openKey)"));
	assert.ok(app.includes("useEffect(() => setAnswered((all) => pruneAnswered(all, Object.values(allWork).flat())), [allWork]);"));
	// The ended conversation: its log from thread:log, its rows after the log's last row.
	assert.ok(app.includes("void window.lokkit.threadLog(id).then((events) => {"));
	assert.ok(app.includes("const conversation = host?.id ?? pastConversation;"));
	assert.ok(app.includes("if (!host && !chat) return;"), "an ended conversation's rows wait for its log");
	assert.ok(app.includes("log={pastLog} {...(homeWork ? { work: homeWork } : {})}"));
});

test("M10b T11: an ended conversation in the centre: its header, the saved transcript read-only with its rows, and the Resume bar", async () => {
	const { render } = await import("./render.ts");
	const { PastThreadPanel } = await import("./SessionPanel.tsx");
	const thread = { id: "c1", cli: "codex" as const, mode: "home" as const, title: "Header work", lastActiveAt: "2026-12-19T00:00:00.000Z", resumable: true, planCount: 0, noteCount: 0 };
	const base = { thread, label: "Header work", busy: false, onResume: () => {} };
	const log = [{ type: "user" as const, id: "u", text: "Shape the <cap>" }, { type: "text" as const, id: "a", text: "Done." }];
	const html = render(PastThreadPanel, { ...base, log });
	assert.match(html, /^<main class="panel" data-mode="home" aria-label="Header work">/);
	assert.match(html, /<span class="panel-name">Header work<\/span> · Codex<\/span>/, "no picker, so the header names the agent");
	assert.match(html, /Shape the &lt;cap&gt;/);
	assert.doesNotMatch(html, /<textarea/);
	assert.match(html, /<div class="past-bar"><p class="muted">This conversation has ended\.<\/p><button type="button" class="button button-small" aria-busy="false">Resume<\/button><\/div><\/main>$/);
	assert.match(render(PastThreadPanel, { ...base, log: null }), /Lokkit has no saved record of this conversation\./);
	assert.match(render(PastThreadPanel, { ...base }), /Loading the conversation…/);
	assert.match(render(PastThreadPanel, { ...base, busy: true, log }), /aria-busy="true">Resuming…/);
	assert.doesNotMatch(render(PastThreadPanel, { ...base, thread: { ...thread, resumable: false }, log }), />Resume</);
	for (const selector of [".past-bar", ".past-message"]) assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i, selector);
});

test("M9b T8 (M10b): a conversation's rows: answers reach the planner's own session, approve from a row keeps the conversation selected", async () => {
	// The placement follows the window's own state, with the selected conversation as host (M10a); nothing goes to its agent or log.
	assert.ok(app.includes("const next = workItems(sessions, chats, state, conversation, items.current[conversation]);"));
	assert.ok(app.includes("const placement = placeWork(prev.placement, conversation, next, count, busy);"));
	assert.ok(app.includes('const busy = host?.status === "working";'), "M10b: rows wait for the conversation's turn to end");
	assert.ok(app.includes("{...(homeWork && session.key === host?.key ? { work: homeWork } : {})}"), "only the selected conversation's transcript");
	const effect = app.slice(app.indexOf("const items = useRef<Record<string, readonly WorkItem[]>>({});"), app.indexOf("// M10b: saved logs (thread:log)"));
	assert.ok(effect.includes("const allWork = useMemo("), "the counts are in the slice too");
	assert.doesNotMatch(effect, /window\.lokkit|send\(|addEvent|appendConversation/, "UI only");
	// An answer from Home is the planner's own: the same answer() as its thread, by the planner's session id;
	// a refusal shows under the mirror from the planner's own errors.
	assert.ok(app.includes("onAnswer={(session, questionId, answers) => void answer(session, questionId, answers).then((ok) => ok && markAnswered(item))}"));
	assert.ok(app.includes("questionErrors={item.kind === \"planner\" && item.session ? questionErrors[item.session] : undefined}"));
	// Answered in the planner's chat: its card reads answered, and the mirror's question is no longer pending.
	const { answerQuestion } = await import("./chat.ts");
	const { workItems } = await import("./work.ts");
	const q = { kind: "question" as const, id: "q1", questions: [{ question: "Which?", header: "", options: [{ label: "A", description: "" }], multiSelect: false }] };
	const chat: import("./chat.ts").ChatState = { rows: [{ kind: "user", id: "u", text: "x" }, q], hidden: 0 };
	const answered = answerQuestion(chat, "q1", { "Which?": "A" });
	assert.deepEqual(answered.rows[1], { ...q, answers: { "Which?": "A" } });
	const planner = { key: "k", id: "s", cli: "codex" as const, mode: "plan" as const, status: "waiting" as const, startedBy: "C" };
	const mirror = (c: typeof chat) => workItems([planner], { s: c }, { builds: [], plans: [], threads: [] }, "C")[0] as { state: string; questions: unknown[] };
	assert.deepEqual([mirror(chat).state, mirror(chat).questions.length], ["asking", 1]);
	assert.deepEqual([mirror(answered).state, mirror(answered).questions.length], ["planning", 0]);
	// Approve from Home's card: the chosen agent, model and effort, and the Build isn't selected.
	assert.ok(app.includes("onApprove={(planId, choice) => void approveBuild(planId, choice, false)}"));
	assert.ok(app.includes("async function approveBuild(planId: string, choice: BuildChoice, select = true) {"));
	assert.ok(app.includes("if (result.session.ok) addSession(result.session.session, select, false);"));
	assert.ok(app.includes("approveError={item.kind === \"approve\" && approveError?.plan === item.plan ? approveError.text : undefined}"), "a refusal shows under its own card");
	assert.ok(app.includes("onOpen={openWork} onReply={replyTo}"));
	// The render callback changes only with what a row shows (and what's answered), so a conversation's delta re-renders none.
	assert.ok(app.includes("), [connected, state.models, state.buildCap, state.orders, approving, approveError, questionErrors, answered]);"));
	// Hooks before the window's early return.
	assert.ok(app.indexOf("const renderWork = useCallback(") < app.indexOf("if (!project) return <>{settingsPage}<OpenProject"));
});

test("open screen: Recents' rules: its sizes, the alert's block, and a readable hint on the primary button", () => {
	assert.match(rule(".hint"), /color: var\(--ink-muted\);/);
	assert.match(rule('.button-primary:not([aria-disabled="true"]) .hint'), /color: var\(--on-action\);/);
	assert.match(rule(".open-project"), /max-width: var\(--size-open\);\s*max-height: 100%;[\s\S]*overflow-y: auto;/);
	assert.match(rule(".open-project .recent-list"), /width: var\(--size-recents\);\s*margin-left: calc\(-1 \* var\(--space-3\)\);/);
	assert.match(rule(".recent-head h2,\n.recent-head p,\n.recent-name"), /overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;/);
	assert.match(rule(".thread-count.recent-ready"), /color: var\(--build\);\s*background: var\(--build-tint\);/);
	assert.match(rule(".review-refused.open-alert"), /gap: var\(--space-1\);/);
	// Its glass turns solid with the rest: the card, its rows (the ThreadList's) and its buttons.
	const css = read("./app.css").replace(/\/\*[\s\S]*?\*\//g, "");
	const reduced = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"));
	assert.match(reduced, /\.open-project,[^}]*\.thread-rename \{\s*background: var\(--surface-solid\);/);
	assert.match(reduced, /\.thread-item\[data-selected\],\s*\.thread-item:hover,[^}]*background: var\(--surface-solid-raised\);/);
});

test("open screen: First run's rules: no card, transform only, still under Reduce Motion, solid under Reduce transparency", () => {
	assert.doesNotMatch(rule(".first-run"), /background|border:|shadow/);
	assert.match(rule(".first-run"), /height: 100%;[\s\S]*overflow-y: auto;/, "the whole window takes the drop");
	assert.match(rule(".first-run-words h1"), /font: var\(--type-display\);\s*letter-spacing: var\(--tracking-display\);/);
	assert.match(rule(".first-run > .button"), /min-height: var\(--size-button-large\);/);
	assert.match(rule(".first-run > .open-alert"), /max-width: var\(--size-alert\);/);
	assert.match(rule(".folder .folder-card"), /transform: var\(--rest\);\s*transition: transform var\(--duration-modal\) var\(--ease-out\);/);
	const lifted = ".first-run:has(> .button:hover) .folder-card,\n.first-run:has(> .button:focus-visible) .folder-card,\n.first-run[data-lifted] .folder-card";
	assert.equal(rule(lifted).trim(), "transform: var(--lift);");
	const css = read("./app.css").replace(/\/\*[\s\S]*?\*\//g, "");
	const still = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
	assert.match(still, /\.folder \.folder-card \{\s*transition: none;/);
	assert.ok(still.replace(/\n\t+/g, "\n").includes(`${lifted} {\ntransform: var(--rest);`), "nothing moves");
	const reduced = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"), css.indexOf("@media (prefers-reduced-motion: reduce)"));
	assert.match(reduced, /\.folder \.folder-front,[^}]*\{\s*background: var\(--surface-solid\);/);
	// A drop goes through the same one-at-a-time opening, as the File itself.
	const drop = app.slice(app.indexOf("function dropProject("), app.indexOf("/**\n\t * The model and effort from the session's next turn"));
	assert.ok(drop.includes("if (current.current.opening !== undefined) return;") && drop.includes("window.lokkit.openDropped(dropped.file)"));
});

test("onboarding: one record per agent, from which the signed-in, missing and checking lists come; no answer yet is checking", async () => {
	assert.ok(app.includes("const [agents, setAgents] = useState<AgentStatuses>({});"));
	assert.ok(app.includes("connected: CLIS.filter((cli) => agents[cli]?.signedIn), missing: CLIS.filter((cli) => agents[cli]?.missing), checking: CLIS.filter((cli) => !agents[cli]),"));
	assert.doesNotMatch(app, /setConnected|setMissing/);
	const { agentOption } = await import("./labels.ts");
	assert.equal(agentOption("codex", [], [], ["codex"]), "Codex", "no mark while it's being checked");
	assert.equal(app.match(/checking=\{checking\}/g)?.length, 3, "every picker");
	// Check again asks for a new search, and tells not found from not signed in; an agent installed since starts over.
	const check = app.slice(app.indexOf("async function checkSignIn(cli: Cli, afresh = false) {"), app.indexOf("async function switchSession("));
	assert.ok(check.includes("await window.lokkit.authStatus(cli, true)"));
	assert.ok(check.indexOf("know(cli, status);") < check.indexOf("if (status.signedIn) signedIn(cli);"));
	assert.ok(check.includes("else if (afresh || (wasMissing && !status.missing)) endLogin(cli);"));
	assert.ok(check.includes("error: status.missing ? `${CLI_LABELS[cli]} still isn't found on this Mac.` : `Still not signed in to ${CLI_LABELS[cli]}.`"));
	assert.ok(!check.includes("terminal:"), "the command for Terminal stays");
	// Cancel: the login's own answer puts the row back to Not signed in, with no error.
	assert.ok(app.includes("else if (result.canceled) endLogin(cli);"));
	assert.ok(app.includes("onCancel: (cli: Cli) => void window.lokkit.cancelSignIn(cli)") && app.includes("onCopy: (command: CommandName) => window.lokkit.copyCommand(command),"));
	assert.ok(app.includes("busy={opening} setup={agentSetup}"));
});

test("onboarding: no agent ready: the note shows with Set up an agent and Send is off; the sign-in panel takes its place", async () => {
	const { render } = await import("./render.ts");
	const { StartConversation } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const props = { choice: { cli: "claude" as const }, models: {}, connected: [], draft: [{ type: "text" as const, text: "fix it" }], onDraft: noop, onChoice: noop, onSend: noop, onSetUp: noop };
	const none = render(StartConversation, { ...props, noAgent: true });
	assert.match(none, /<p class="start-conversation-help">[^<]*<\/p><div class="checkout-wait" role="status"><p class="checkout-wait-title">No agent is ready<\/p><p class="checkout-wait-line">Your first message needs one\. What you type here is kept\.<\/p><button type="button" class="button">Set up an agent<\/button><\/div><\/section>/);
	assert.match(none, /disabled="" interestfor="[^"]+" aria-label="Send" class="button button-primary/);
	assert.match(none, /contentEditable="true"/, "the field stays editable");
	const some = render(StartConversation, props);
	assert.ok(!some.includes("No agent is ready"));
	assert.match(some, /<button type="button" interestfor="[^"]+" aria-label="Send" class="button button-primary/);
	const panel = render(StartConversation, { ...props, noAgent: true, signIn: "SIGN-IN" });
	assert.ok(panel.includes("SIGN-IN") && !panel.includes("No agent is ready"));
	// Only once every agent was checked, and a check that couldn't run counts as neither.
	assert.ok(app.includes("const noAgent = CLIS.every((cli) => agents[cli] && !agents[cli].signedIn && !agents[cli].unknown);"));
	assert.ok(app.includes("noAgent={noAgent} onSetUp={openSetup}"));
});

test("invariant 1, onboarding: Welcome and agents over a project never sends the draft and never unmounts the app", () => {
	const open = app.slice(app.indexOf("function openSetup() {"), app.indexOf("// Check again, after installing"));
	const lines = open.split("\n").slice(1).map((l) => l.trim()).filter((l) => l && !l.startsWith("//"));
	assert.equal(lines[0], "sendAfterSignIn.current = null;", "before anything else");
	assert.equal(lines[1], "setStart({});", "and the last refusal");
	assert.equal(lines[2], "setSettingUp(true);");
	assert.ok(open.includes("if (!current.current.agents[cli]?.signedIn) void checkSignIn(cli, true);"), "those that aren't ready are checked again");
	// The one way from a sign-in to a start needs sendAfterSignIn, which only a refused Send sets.
	const signed = app.slice(app.indexOf("function signedIn(cli: Cli) {"), app.indexOf("// Sign in…: main starts"));
	assert.ok(signed.indexOf("if (sendAfterSignIn.current !== cli) return;") < signed.indexOf("startConversation("));
	assert.deepEqual(app.match(/sendAfterSignIn\.current = \w+;/g), ["sendAfterSignIn.current = null;", "sendAfterSignIn.current = null;", "sendAfterSignIn.current = null;", "sendAfterSignIn.current = cli;", "sendAfterSignIn.current = null;"]);
	assert.equal(app.match(/startConversation\(/g)?.length, 3, "its definition, that one, and the Composer's Send");
	// The app stays mounted, hidden; Continue only closes the screen and puts the caret back.
	assert.ok(app.includes('<div className="app" hidden={settingUp || settings !== undefined} data-threads='));
	assert.ok(app.includes("{settingUp && <Agents {...agentSetup} overProject onContinue={() => {\n\t\t\tsetSettingUp(false);\n\t\t\tsetFocusStart((n) => n + 1);\n\t\t}} />}"));
	// A menu command leaves it first, in the page too, so no dialog opens in the hidden app.
	const command = app.slice(app.indexOf("function onCommand(command: MenuCommand) {"), app.indexOf("switch (command.type) {"));
	assert.ok(command.includes('if (current.current.settingUp && command.type !== "undo" && command.type !== "redo" && command.type !== "returned") flushSync(() => setSettingUp(false));'));
});

test("Settings: opens over the mounted project or open screen at the last section, closes with the focus back, and never in a hidden dialog", () => {
	// The page stands beside the app, which stays mounted with its draft, transcripts and running work.
	assert.ok(app.includes('{settingsPage}\n\t\t<div className="app" hidden={settingUp || settings !== undefined}'));
	assert.ok(app.includes("if (!project) return <>{settingsPage}<OpenProject "), "and over Open a project");
	assert.match(read("./app.css"), /\.settings ~ \.open-project,\s*\.settings ~ \.first-run \{\s*display: none;/);
	const open = app.slice(app.indexOf("function showSection("), app.indexOf("const withoutSending ="));
	const order = ['if (document.querySelector("dialog[open]:not(.worker-modal)")) return;', "if (current.current.modal) flushSync(() => setModal(undefined));", "settingsFrom.current = document.activeElement;", "showSection(asked ?? lastSection(), snippet);"];
	assert.deepEqual(order.map((line) => open.indexOf(line)).toSorted((a, b) => a - b), order.map((line) => open.indexOf(line)));
	assert.ok(order.every((line) => open.includes(line)));
	assert.ok(open.includes("rememberSection(section);"));
	assert.ok(open.includes("(settingsFrom.current as HTMLElement | null)?.focus({ preventScroll: true });"), "the focus goes back, without moving the page");
	// What isn't saved on the page is asked about first, however the page is left.
	assert.ok(app.includes("const leaving = (then: () => void) => (settingsHold.current ? settingsHold.current.leave(then) : then());"));
	assert.ok(app.includes("const closeSettings = () => leaving(() => setSettings(undefined));"));
	assert.ok(app.includes("onSection={(section) => leaving(() => showSection(section))}") && app.includes("onClose={closeSettings}"));
	assert.equal(app.match(/setSettings\(undefined\)/g)?.length, 2, "nothing closes it another way");
	// Commands: the gear toggles, a tab's click closes, ⌘W does nothing, and any other shows the project first.
	const command = app.slice(app.indexOf("function onCommand(command: MenuCommand) {"), app.indexOf("switch (command.type) {"));
	assert.ok(command.includes('if (command.type === "settings") return current.current.settings && !command.section ? closeSettings() : leaving(() => openSettings(command.section));'));
	assert.ok(command.includes('if (command.type === "close-settings") return closeSettings();'));
	assert.ok(command.includes('if (command.type === "close-session") return;'));
	assert.ok(command.includes('if (command.type !== "undo" && command.type !== "redo" && command.type !== "returned") return leaving(() => {'));
	// Invariant 1: a sign-in or a check made there never sends the kept draft.
	const without = app.slice(app.indexOf("const withoutSending ="), app.indexOf("// Check again, after installing"));
	assert.ok(without.indexOf("sendAfterSignIn.current = null;") > 0 && without.indexOf("sendAfterSignIn.current = null;") < without.indexOf("act(cli);"));
	assert.ok(app.includes("agents={{ ...agentSetup, onSignIn: withoutSending(agentSetup.onSignIn), onCheckAgain: withoutSending(agentSetup.onCheckAgain) }}"));
});

test("invariant 1, first message: a suggestion only fills the field, and waits for a project whose saved state has no conversations", () => {
	assert.ok(app.includes("onSuggest={(text) => startField.current?.fill(text)}"), "the field, never a start");
	const chatSource = read("./Chat.tsx");
	const fill = chatSource.slice(chatSource.indexOf("fill.current = (text) => {"), chatSource.indexOf("useImperativeHandle(fieldRef"));
	assert.ok(fill.includes("if (closed) return;") && fill.includes('apply({ draft: [...textDraft(text)], caret: text.length }, "other", lastCaret.current);'));
	assert.doesNotMatch(fill, /send|onSend/i);
	assert.ok(app.includes("suggestions={state !== EMPTY_STATE && !state.error && rows.length === 0 && isSuggestion(draft) && !attached[START_KEY]?.length}"));
});

test("first message: git is asked once, when the screen first shows, and again only on Check again; Not now lasts; the top folder opens by the window's own request", () => {
	assert.ok(app.includes("const atStart = Boolean(project) && state !== EMPTY_STATE && activeKey === undefined;"), "never for a project that opens on a conversation");
	assert.ok(app.includes("if (!atStart || gitAsked.current) return;\n\t\tgitAsked.current = true;\n\t\tvoid checkGit(false);"));
	assert.equal(app.match(/checkGit\(/g)?.length, 3, "its definition, that one, and Check again");
	assert.ok(app.includes("view: result?.ok && (result.need || again) ? result : undefined"), "a failed check shows no note, and ready shows only after one");
	assert.equal(app.match(/hidden: (true|false)/g)?.join(), "hidden: false,hidden: true", "nothing brings the notes back");
	assert.ok(app.includes("onOpenTop={() => void openProject(PICKING, () => window.lokkit.openTopFolder())}"), "no path, and a refusal shows in the window's alert");
	assert.ok(app.includes('{error && <p className="error app-alert" role="alert">{error}</p>}'));
});

test("first message: the suggestions' and the note's rules: ellipsis before the tag, a clear inset pane, one fade", () => {
	const css = read("./app.css");
	const rule = (selector: string) => css.slice(css.indexOf(`\n${selector} {`), css.indexOf("}", css.indexOf(`\n${selector} {`)));
	assert.match(rule(".suggestion"), /min-height: var\(--size-header\);/);
	assert.match(rule(".suggestion"), /transition: background-color var\(--duration-fade\) var\(--ease-out\);/);
	assert.match(rule(".suggestion-label"), /min-width: 0;\s*overflow: hidden;\s*text-overflow: ellipsis;/);
	assert.match(rule(".git-note"), /border: 1px solid var\(--glass-stroke\);/);
	assert.doesNotMatch(rule(".git-note"), /background|shadow/);
	assert.match(css, /\.suggestion:focus-visible \{\s*outline: 2px solid var\(--focus\);/);
	const [solid, still] = ["@media (prefers-reduced-transparency: reduce)", "@media (prefers-reduced-motion: reduce)"].map((at) => css.indexOf(at));
	assert.match(css.slice(solid, still), /\.suggestion:hover,\s*\.suggestion:active,[^}]*\{\s*background: var\(--surface-solid-raised\);/);
	assert.match(css.slice(still), /\.suggestion,[^}]*\{\s*transition: none;/);
});

test("onboarding: Welcome and agents' rules: tokens only, the card within the window with only its list scrolling, and solid under Reduce transparency", () => {
	const css = read("./app.css").replace(/\/\*[\s\S]*?\*\//g, "");
	assert.match(rule(".setup"), /--scale: 0\.75;[\s\S]*var\(--size-setup-small\);\s*column-gap: 40px;/);
	// Project tabs: taller than the 900×560 page, Welcome and agents scrolls inside, from its top.
	assert.match(rule(".setup"), /align-items: safe center;\s*justify-content: safe center;[\s\S]*height: 100%;[\s\S]*overflow-y: auto;/);
	assert.match(css, /@media \(min-width: 1000px\) \{\s*\.setup \{\s*--scale: 0\.9;\s*column-gap: 72px;[^}]*var\(--size-setup\);/);
	assert.match(rule(".setup-intro"), /grid-template-columns: 100%;/, "the captions are as wide as the scaled cards");
	assert.match(rule(".setup-card"), /max-height: calc\(100% - 2 \* var\(--space-2\)\);/);
	assert.match(rule(".setup-card > *"), /flex: none;/);
	assert.match(rule(".setup-card > .setup-agents"), /flex: 0 1 auto;\s*min-height: 0;[\s\S]*overflow-y: auto;/);
	assert.match(rule(".command-box code"), /overflow-wrap: anywhere;\s*white-space: pre-wrap;[\s\S]*user-select: all;/);
	assert.match(rule('.setup-line[data-tone="needs"]'), /var\(--attention\)/);
	assert.match(rule('.setup-line[data-tone="danger"]'), /var\(--danger\)/);
	const block = css.slice(css.indexOf(".setup {"), css.indexOf(".open-project {") > css.indexOf(".setup {") ? css.indexOf(".open-project {") : css.indexOf("@media (prefers-reduced-transparency"));
	const own = [...block.matchAll(/\n(\.(?:setup|folder-row|command-box)[^{]*)\{([^}]*)\}/g)].map((m) => m[2]).join("\n");
	assert.doesNotMatch(own, /#[0-9a-f]{3,8}\b|rgb|hsl|transition|animation/i);
	const reduced = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"), css.indexOf("@media (prefers-reduced-motion: reduce)"));
	assert.match(reduced, /\.setup-card,[^}]*\{\s*background: var\(--surface-solid\);/);
});

test("onboarding: the slide into First run's folder moves by transform and opacity only, on tokens, and not at all under Reduce Motion", () => {
	const css = read("./app.css").replace(/\/\*[\s\S]*?\*\//g, "");
	for (const name of ["folder-slide", "folder-reveal", "first-run-rise"]) {
		const frames = css.slice(css.indexOf(`@keyframes ${name} {`), css.indexOf("\n}\n", css.indexOf(`@keyframes ${name} {`)));
		assert.deepEqual([...new Set([...frames.matchAll(/([a-z-]+):/g)].map((m) => m[1]))].filter((p) => p !== "transform" && p !== "opacity"), [], name);
		assert.doesNotMatch(frames, /\bto \{/, "it ends where the part is");
	}
	assert.equal(rule(".first-run[data-arriving] .folder-card").trim(), "animation: folder-slide var(--duration-slide) var(--ease-out);");
	assert.ok(css.includes(".first-run[data-arriving] .folder-front {\n\tanimation: folder-reveal var(--duration-reveal) var(--ease-out) var(--delay-reveal) backwards;"));
	assert.ok(css.includes(".first-run[data-arriving] > .button {\n\tanimation: first-run-rise var(--duration-modal) var(--ease-out);"));
	const still = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
	assert.ok(css.slice(0, css.indexOf("@media (prefers-reduced-motion: reduce)")).match(/animation:/g)!.length >= 3);
	assert.match(still, /\.first-run\[data-arriving\] \.folder > div,\s*\.first-run\[data-arriving\] \.first-run-words,\s*\.first-run\[data-arriving\] > \.button \{\s*animation: none;/);
	// One set of start offsets on each side of 1,000 px, as Welcome and agents has two layouts.
	assert.equal(css.match(/--from: translate/g)?.length, 6);
});

test("open screen: a refusal keeps its title, the list is read again, and a clicked conversation opens once", () => {
	const flow = app.slice(app.indexOf("async function readRecents()"), app.indexOf("/**\n\t * The model and effort from the session's next turn"));
	assert.ok(flow.includes("if (current.current.opening !== undefined) return;"), "one at a time");
	assert.ok(flow.includes('if (!current.current.project && (result.status === "error" || result.status === "elsewhere")) await readRecents();'));
	assert.ok(flow.indexOf("await readRecents()") < flow.indexOf("setOpening(undefined)"));
	assert.ok(app.includes("alert={refusedFolder && refusedFolder.error === error ? { title: `Lokkit can't open “${refusedFolder.name}”`, text: refusedFolder.reason }"), "a later message has no title");
	// The page keeps the choice: main gets only the key.
	assert.ok(app.includes("onOpenRecent={(key, conversation) => void openProject(conversation ?? key, () => window.lokkit.openRecent(key), conversation)}"));
	assert.match(app, /const latest = homes\.find\(\(t\) => t\.id === openOn\.current\) \?\? homes\[0\];\s*openOn\.current = undefined;/);
	// The saved projects are read before the open screen is drawn, so it never shows empty first.
	assert.match(app, /if \(!open\) await readRecents\(\);\s*setProject\(open\);/);
});

test("open screen: the window draws only its background until main has said which project it has", async (t) => {
	const { render } = await import("./render.ts");
	const { App } = await import("./App.tsx");
	assert.ok(app.includes("const [project, setProject] = useState<ProjectInfo | null>();"), "undefined: not known yet, unlike null");
	Object.assign(globalThis, { window: { innerWidth: 1280 } });
	t.after(() => void Reflect.deleteProperty(globalThis, "window"));
	assert.equal(render(App, {}), "");
	const unknown = app.indexOf("if (project === undefined) return null;");
	assert.ok(app.indexOf("const renderWork = useCallback(") < unknown && unknown < app.indexOf("if (!project) return <>{settingsPage}<OpenProject"), "after every hook");
});

test("M9b row 76, M10a T12: a closed conversation stays selected as its saved row; a Build stays selected; another tab hands over to its neighbour", async () => {
	await import("./render.ts");
	const { selectionAfterClose } = await import("./App.tsx");
	const rest = [{ key: "plan" }, { key: "code" }];
	assert.equal(selectionAfterClose({ id: "h", mode: "home" }, rest, 0), "h", "its own saved row");
	assert.equal(selectionAfterClose({ id: null, mode: "home" }, rest, 0), undefined, "never started: the bare composer");
	assert.equal(selectionAfterClose({ id: "b", mode: "build" }, rest, 0), "b");
	assert.equal(selectionAfterClose({ id: "d", mode: "plan" }, rest, 0), "plan");
	assert.equal(selectionAfterClose({ id: "d", mode: "plan" }, rest, 5), "code");
	assert.equal(selectionAfterClose({ id: "d", mode: "plan" }, [], 0), undefined);
	assert.ok(app.includes("if (active === key) setActiveKey(selectionAfterClose(session, rest, index));"));
});

test("M9c T7: a return gathers Home's open rows after the away time (5 minutes unset), and asks only a running, idle Home", async () => {
	const { returnAction } = await import("./work.ts");
	const home = (status: "idle" | "working" | "waiting" | "starting", id: string | null = "h") => ({ id, status });
	const MIN = 60_000;
	// The default: 4:59 does nothing; 5:00 gathers and asks an idle Home.
	assert.deepEqual(returnAction(5 * MIN - 1000, undefined, home("idle")), { gather: false });
	assert.deepEqual(returnAction(5 * MIN, undefined, home("idle")), { gather: true, ask: "h" });
	// A set away time.
	assert.deepEqual(returnAction(9 * MIN, 10, home("idle")), { gather: false });
	assert.deepEqual(returnAction(10 * MIN, 10, home("idle")), { gather: true, ask: "h" });
	assert.deepEqual(returnAction(MIN, 1, home("idle")), { gather: true, ask: "h" });
	// A Home in a turn, starting, without an id, or absent: gathered, not asked.
	for (const h of [home("working"), home("waiting"), home("starting"), home("idle", null), undefined]) assert.deepEqual(returnAction(6 * MIN, undefined, h), { gather: true }, JSON.stringify(h));
	// App: the command reaches the rule; the gather is UI only; a skip or refusal shows nothing.
	assert.ok(app.includes('case "returned": return onReturned(command.awayMs);'));
	assert.ok(app.includes("const action = returnAction(awayMs, now.defaults?.awayMinutes, selected);"));
	assert.ok(app.includes("const placement = gatherWork(prev.placement, count);"));
	assert.ok(app.includes("if (action.ask) void window.lokkit.whatNow(action.ask).catch(() => undefined);"));
	const handler = app.slice(app.indexOf("function onReturned("), app.indexOf("const commands = useRef(onCommand);"));
	assert.doesNotMatch(handler, /setError|lokkit\.send\(|history\(/, "nothing shown for a skip, nothing sent or logged but the one request");
	// Hooks stay above App's early return: onReturned is a plain function, not a hook.
	assert.doesNotMatch(handler, /use[A-Z]\w*\(/);
});

test("M9c T7: the Defaults dialog's What now? row: Away time with its help, the saved value, its error, and Save sends it with the roles", async () => {
	const { render } = await import("./render.ts");
	const { AWAY_HELP, DefaultsDialog } = await import("./DefaultsDialog.tsx");
	const { AWAY_ERROR, parseAway } = await import("./Settings.tsx");
	const noop = () => {};
	const props = (defaults: object) => ({ open: false, defaults, lists: {}, connected: [], onSave: async () => undefined, onClose: noop });
	const unset = render(DefaultsDialog, props({}));
	assert.deepEqual([...unset.matchAll(/<legend class="defaults-legend">([^<]+)<\/legend>/g)].map((m) => m[1]), ["Conversations", "Planner", "What now?"]);
	const input = unset.match(/<label class="picker-label" for="([^"]+)">Away time \(minutes\)<\/label><input id="\1" class="dialog-input defaults-away"([^>]*)\/>/);
	assert.ok(input, "a visible label for the input");
	for (const attr of ['name="awayMinutes"', 'autoComplete="off"', 'type="number"', 'inputMode="numeric"', 'min="1"', 'max="240"', 'step="1"', 'placeholder="5"', `aria-describedby="${input[1]}-help"`, 'value=""']) {
		assert.ok(input[2]!.includes(attr), attr);
	}
	assert.doesNotMatch(input[2]!, /aria-invalid/);
	assert.ok(unset.includes(`<p id="${input[1]}-help" class="muted dialog-help">${AWAY_HELP.replace(/'/g, "&#x27;")}</p>`));
	assert.doesNotMatch(unset, /role="alert"/);
	// The saved value shows.
	assert.match(render(DefaultsDialog, props({ awayMinutes: 12 })), /class="dialog-input defaults-away"[^>]* value="12"\/>/);
	// What the field's text saves as: empty is unset; 1 to 240 whole; anything else is the error.
	assert.deepEqual(["", " ", "1", "5", "240", " 30 "].map(parseAway), [undefined, undefined, 1, 5, 240, 30]);
	for (const bad of ["0", "241", "2.5", "-1", "1e2", "abc", "5 5"]) assert.equal(parseAway(bad), null, bad);
	assert.equal(AWAY_ERROR, "Enter a whole number of minutes from 1 to 240.");
	const source = read("./DefaultsDialog.tsx");
	assert.ok(source.includes('{invalid && <p id={`${awayId}-error`} className="error defaults-error" role="alert">{AWAY_ERROR}</p>}'));
	assert.ok(source.includes("aria-invalid={invalid || undefined}"));
	assert.ok(source.includes("aria-describedby={invalid ? `${awayId}-help ${awayId}-error` : `${awayId}-help`}"));
	assert.ok(source.includes("disabled={unchanged || invalid || saving}"), "an error disables Save");
	assert.ok(source.includes("if (minutes !== undefined) next.awayMinutes = minutes;"), "Save sends the away time with the roles, in one settings:defaults");
	assert.ok(app.includes("const result = await window.lokkit.setDefaults(await ownKey(), next);"));
	assert.match(rule(".defaults-away"), /width: 8ch;/);
	assert.match(rule(".defaults-away:focus-visible"), /outline-offset: 2px;/);
});

test("M10a T14: a conversation's header shows its name and limits, its agent once it has no picker, and the checkout chip in words when it holds or waits; a planner's and a Build's are unchanged", async () => {
	const { render } = await import("./render.ts");
	const { SessionPanel, headerName } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const session = { key: "s1", id: "c1", cli: "codex" as const, mode: "home" as const, status: "idle" as const, version: "0.175.0", expectedVersion: "0.175.0" };
	const props = { session, label: "Importer", active: true, rows: [], onSend: noop, onStop: noop, onAnswer: noop, onSignIn: noop, onCheckSignIn: noop, onSetModel: noop, name: "Importer\u0007" };
	const free = render(SessionPanel, props);
	// "<name> · limits", no mode chip; the name as plain text. The picker names the agent (D10).
	assert.match(free, /<span class="panel-who"><span class="panel-name">Importer <\/span><\/span><span class="panel-limits"> · full access: claims the checkout before editing; you commit<\/span>/);
	assert.doesNotMatch(free, /mode-word|panel-checkout/);
	// The header's selects moved to the composer: the only selects are the composer's picker.
	assert.doesNotMatch(free.slice(0, free.indexOf("chat-transcript")), /<select/);
	const holds = render(SessionPanel, { ...props, checkout: "holds" });
	assert.match(holds, /<span class="panel-status" aria-live="polite"> · <span class="panel-checkout">Holds the checkout<\/span><\/span>/);
	assert.match(render(SessionPanel, { ...props, checkout: "waits" }), /<span class="panel-checkout">Waiting for the checkout<\/span>/);
	// No picker once it ended or failed, so the header keeps the agent; and it is never empty.
	const { name: _, ...unnamed } = props;
	for (const status of ["exited", "error"] as const) assert.match(render(SessionPanel, { ...props, session: { ...session, status } }), /<span class="panel-name">Importer <\/span> · Codex 0\.175\.0<\/span>/, status);
	assert.match(render(SessionPanel, unnamed), /<span class="panel-who">Codex 0\.175\.0<\/span>/);
	// The version warning's line doesn't change.
	assert.match(render(SessionPanel, { ...props, session: { ...session, version: "0.176.0" } }), /role="status">Codex 0\.176\.0 differs from the last verified 0\.175\.0\./);
	// At most 60 characters, on one line.
	assert.equal(headerName("x".repeat(80)), `${"x".repeat(59)}…`);
	assert.equal(headerName("a\nb"), "a b");
	// A planner's panel in the window has no header: no mode chip, selects or chip; its agent, version and
	// limits are in "…".
	const planner = render(SessionPanel, { ...props, session: { ...session, mode: "plan" as const }, checkout: "holds", inWindow: true });
	assert.doesNotMatch(planner, /panel-header|panel-who|mode-word|picker-select|panel-checkout|Write to this conversation|full access/);
	assert.ok(app.includes("details: detailsOf(conversationTitle(record?.startedBy ?? session?.startedBy), thread, { access: MODE_LIMITS.plan }),"));
	// The window passes each conversation its name and its checkout from the list's row.
	assert.ok(app.includes('{...(row && session.mode === "home" ? { name: conversationName(row), ...(row.checkout ? { checkout: row.checkout } : {}) } : {})}'));
	// M10d: the checkout chip is a quiet Badge, as a worker's mode chip.
	for (const selector of [".mode-word,\n.panel-checkout"]) assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i, selector);
	assert.match(rule(".mode-word,\n.panel-checkout"), /color: var\(--ink-muted\);\s*background: var\(--glass-fill\);\s*border-radius: var\(--radius-pill\);/);
});

test("M10a T14: a conversation's composer carries the picker and its placeholder; an agent change sends the switch and a model change sets the model, only while idle", async () => {
	const { render } = await import("./render.ts");
	const { SessionPanel } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const models = [{ id: "gpt-6", label: "GPT-6", efforts: ["low", "high"] }];
	const session = { key: "s1", id: "c1", cli: "codex" as const, mode: "home" as const, status: "idle" as const, models, model: "gpt-6", effort: "high" };
	const props = { session, label: "Importer", active: true, rows: [], onSend: noop, onStop: noop, onAnswer: noop, onSignIn: noop, onCheckSignIn: noop, connected: ["codex" as const] };
	const idle = render(SessionPanel, props);
	assert.ok(idle.includes('placeholder="Write to this conversation, or say “plan …”"'));
	assert.match(idle, /<div class="chat-composer-foot"><div class="chat-composer-picker"><button type="button" class="button agent-picker agent-picker-bare"[^>]* aria-label="Agent, model and effort: Codex · GPT-6 · high">/);
	// Working or starting: the picker is off, with the reason as its title.
	for (const [status, reason] of [["working", "Wait for the turn to end."], ["waiting", "Wait for the turn to end."], ["starting", "Wait for the session to start."], ["switching", "Wait for the session to start."]] as const) {
		assert.ok(render(SessionPanel, { ...props, session: { ...session, status } }).includes(`disabled="" title="${reason}"><span class="agent-picker-label">`), status);
	}
	// Ended: no picker.
	assert.doesNotMatch(render(SessionPanel, { ...props, session: { ...session, status: "exited" as const } }), /chat-composer-picker/);
	// The picker's change: another agent is today's switch, a model today's set-model; nothing unless idle.
	const panel = read("./SessionPanel.tsx");
	assert.ok(panel.includes('onChange={(choice) => session.status === "idle" && choice.model !== undefined && onSetModel?.(session.key, choice.model, choice.effort)}'));
	assert.match(panel, /onSwitch=\{\(choice\) => \{\s*if \(session\.status !== "idle"\) return;\s*switched\.current = true;\s*onSwitch\?\.\(session\.key, choice\);/);
	assert.ok(app.includes("onSwitch={(key, target) => void switchSession(key, target)}"));
	assert.ok(app.includes("onSetModel={(key, model, effort) => void setModel(key, model, effort)}"));
	// switchSession and setModel still refuse a session that isn't idle.
	assert.ok(app.includes('if (!session?.id || session.mode === "build" || session.status !== "idle") return undefined;'));
	assert.ok(app.includes('if (!session?.id || session.status !== "idle") return undefined;'));
});

test("worker window: a planner's message box has the bare picker and a Build's none; the quiet line says only what the state doesn't; the square is Stop this turn", async () => {
	const { render } = await import("./render.ts");
	const { SessionPanel } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const models = [{ id: "gpt-6", label: "GPT-6", efforts: ["low", "high"] }];
	const session = { key: "s1", id: "p1", cli: "codex" as const, mode: "plan" as const, status: "idle" as const, models, model: "gpt-6", effort: "high" };
	const props = { session, label: "Planner", active: true, rows: [], onSend: noop, onStop: noop, onAnswer: noop, onSignIn: noop, onCheckSignIn: noop, connected: ["codex" as const], inWindow: true };
	const planner = render(SessionPanel, props);
	assert.match(planner, /<div class="chat-composer-picker"><button type="button" class="button agent-picker agent-picker-bare"[^>]* aria-label="Agent, model and effort: Codex · GPT-6 · high">/);
	assert.ok(planner.includes('placeholder="Message the planner"'));
	assert.ok(render(SessionPanel, { ...props, session: { ...session, status: "working" as const } }).includes('disabled="" title="Wait for the turn to end."><span class="agent-picker-label">'), "off unless idle, with its reason");
	const build = { id: "b-000000000001", done: 1, total: 3, ready: false, status: "active" as const };
	const building = render(SessionPanel, { ...props, session: { ...session, mode: "build" as const }, build });
	assert.doesNotMatch(building, /agent-picker/, "a Build's agent and model can't change here");
	assert.ok(building.includes('placeholder="Message the Build"'));
	// D15: one quiet line above the message box, only for what the window's state doesn't say.
	const quiet = (extra: object, b?: typeof build) => render(SessionPanel, { ...props, session: { ...session, ...extra }, ...(b ? { build: b } : {}) }).match(/<p class="panel-quiet" aria-live="polite">([^<]*)<\/p>/)?.[1];
	assert.equal(quiet({ status: "switching", switchingTo: "Claude Code" }), "switching to Claude Code…");
	assert.equal(quiet({ status: "switching" }, build), "restarting…");
	assert.equal(quiet({ status: "starting" }), "starting…");
	for (const status of ["working", "waiting", "idle"] as const) assert.equal(quiet({ status }), "", status);
	assert.equal(quiet({ status: "error", signedOut: true }), "not signed in");
	// A notice shows once an effect marks it shown, which a static render doesn't run.
	assert.ok(read("./SessionPanel.tsx").includes("const quiet = running && noticeShown && session.notice\n\t\t? session.notice"), "a shown notice");
	assert.match(planner, /<p class="panel-quiet" aria-live="polite"><\/p><div class="chat-composer/, "above the message box");
	// The square: "Stop this turn" in the window only; a conversation's keeps "Stop".
	const working = render(SessionPanel, { ...props, session: { ...session, status: "working" as const } });
	assert.match(working, /aria-label="Stop this turn"/);
	assert.doesNotMatch(working, /aria-label="Stop"/);
	const conversation = render(SessionPanel, { ...props, inWindow: false, session: { ...session, mode: "home" as const, status: "working" as const } });
	assert.match(conversation, /aria-label="Stop"/);
	assert.doesNotMatch(conversation, /Stop this turn|panel-quiet/);
	// One centred column of --size-composer, --space-6 in from each side when narrower.
	assert.match(rule(".panel-window > .chat-composer,\n.panel-quiet"), /width: min\(100% - 2 \* var\(--space-6\), var\(--size-composer\)\);\s*margin-inline: auto;/);
	assert.match(rule(".worker-panel .chat-transcript"), /var\(--size-composer\)/);
});

test("M10a T15: a waiting merge shows its title, who is editing and Cancel merge, with Merge and Request changes disabled; Cancel sends the one request for that Build", async () => {
	const { render } = await import("./render.ts");
	const { BuildReview } = await import("./BuildReview.tsx");
	const { checkoutWait } = await import("./labels.ts");
	const noop = () => {};
	const build = { id: "b-0000000000a1", status: "active" as const, baseBranch: "main", branch: "lokkit/b-0000000000a1", ready: true };
	const review = { head: "a".repeat(40), title: "Plan", baseBranch: "main", branch: "lokkit/b-0000000000a1", baseMoved: false, commits: [], uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] }, merge: { kind: "ff", regenerate: false, duplicateAdrs: [] } } as never;
	// The state's checkout says this Build's merge waits, behind a conversation: its name as plain text.
	const checkout = { holder: { thread: "c1", name: "Header\u0007work" }, waiting: [], merges: [build.id] };
	const waiting = checkoutWait(checkout, { build: build.id });
	assert.deepEqual(waiting, { name: "Header work", line: "Header work is editing. This merge starts when the checkout is free; nothing has changed yet." });
	assert.equal(checkoutWait(checkout, { build: "b-0000000000b2" }), undefined, "another Build's merge doesn't wait");
	assert.equal(checkoutWait({ waiting: [], merges: [] }, { build: build.id }), undefined);
	assert.deepEqual(checkoutWait({ holder: { lokkit: "merge" }, waiting: [], merges: [build.id] }, { build: build.id })?.line, "Lokkit is merging another Build. This merge starts when it ends; nothing has changed yet.");
	const html = render(BuildReview, { build, title: "Plan", review, loading: false, busy: "merge", waiting, onRefresh: noop, onMerge: noop, onRequestChanges: noop, note: "", onNote: noop, asking: false, onAsk: noop, onCancelMerge: noop });
	// D14: in the bar, above the buttons, both off.
	assert.match(html, /<div class="worker-bar"><div class="checkout-wait" role="status"><p class="checkout-wait-title">Merge waits for the checkout<\/p><p class="checkout-wait-line">Header work is editing\. This merge starts when the checkout is free; nothing has changed yet\.<\/p><button type="button" class="button button-small">Cancel merge<\/button><\/div><div class="worker-bar-line">/);
	assert.match(html, /<button type="button" class="button button-small" disabled="">Request changes…<\/button><button type="button" class="button button-small button-primary" disabled="" aria-busy="false">Merge…<\/button>/);
	assert.doesNotMatch(html, /Merging…/);
	// Cancel sends checkout:cancel-wait for this Build only; the window never decides the merge may run.
	assert.ok(app.includes("waiting={checkoutWait(state.checkout, { build: build.id })} onCancelMerge={() => void window.lokkit.cancelMergeWait(build.id)} offers={offerProps} />"));
	const preload = read("../preload/preload.ts");
	assert.ok(preload.includes('cancelMergeWait: (buildId: string): Promise<boolean> => ipcRenderer.invoke("checkout:cancel-wait", { build: buildId })'));
	for (const selector of [".checkout-wait", ".checkout-wait-title", ".checkout-wait-line", ".checkout-wait .button"]) assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i, selector);
	assert.match(rule(".checkout-wait .button"), /min-height: var\(--size-button\);/);
	assert.match(rule(".checkout-wait"), /background: var\(--attention-tint\);\s*border: 1px solid var\(--attention\);/);
	// Cancel takes focus only when Merge started the wait.
	const source = read("./BuildReview.tsx");
	assert.ok(source.includes("if (waits && fromMerge.current) cancel.current?.focus();"));
});

test("M10a T15: a waiting docs setup shows the same block with Cancel setup", async () => {
	const { render } = await import("./render.ts");
	const { PlansPane } = await import("./PlansPane.tsx");
	const { checkoutWait } = await import("./labels.ts");
	const { EMPTY_PROJECT_STATE } = await import("../main/policy.ts");
	const noop = () => {};
	const checkout = { holder: { thread: "c1", name: "Importer" }, waiting: [], merges: [], docs: true as const };
	const docsWaiting = checkoutWait(checkout, { docs: true });
	assert.deepEqual(docsWaiting?.line, "Importer is editing. This setup starts when the checkout is free; nothing has changed yet.");
	assert.equal(checkoutWait({ ...checkout, docs: undefined }, { docs: true }), undefined);
	assert.deepEqual(checkoutWait({ holder: { lokkit: "merge" }, waiting: [], merges: [], docs: true }, { docs: true })?.line, "Lokkit is merging a Build. This setup starts when it ends; nothing has changed yet.");
	const state = { ...EMPTY_PROJECT_STATE, docsMissing: true, checkout };
	const html = render(PlansPane, { state, needing: new Map(), onOpenPlan: noop, onOpenBuild: noop, onInitDocs: noop, docsBusy: true, docsWaiting, onCancelSetup: noop });
	assert.match(html, /<p class="checkout-wait-title">Docs setup waits for the checkout<\/p><p class="checkout-wait-line">Importer is editing\. This setup starts when the checkout is free; nothing has changed yet\.<\/p><button type="button" class="button button-small">Cancel setup<\/button>/);
	assert.doesNotMatch(html, /Setting up…/);
	assert.ok(app.includes("docsWaiting={checkoutWait(state.checkout, { docs: true })} onCancelSetup={() => void window.lokkit.cancelDocsWait()}"));
});

test("M10a T15: when the wait ends the review shows the merge's own result or refusal as today", async () => {
	const { render } = await import("./render.ts");
	const { BuildReview } = await import("./BuildReview.tsx");
	const noop = () => {};
	const build = { id: "b-0000000000a1", status: "active" as const, baseBranch: "main", branch: "lokkit/b-0000000000a1", ready: true };
	const review = { head: "a".repeat(40), title: "Plan", baseBranch: "main", branch: "lokkit/b-0000000000a1", baseMoved: false, commits: [], uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] }, merge: { kind: "ff", regenerate: false, duplicateAdrs: [] } } as never;
	const props = { build, title: "Plan", review, loading: false, onRefresh: noop, onMerge: noop, onRequestChanges: noop, note: "", onNote: noop, asking: false, onAsk: noop, onCancelMerge: noop };
	// No longer waiting, still merging: "Merging…" as today, and no block.
	const merging = render(BuildReview, { ...props, busy: "merge" });
	assert.match(merging, /aria-busy="true">Merging…<\/button>/);
	assert.doesNotMatch(merging, /checkout-wait/);
	// The merge's result or refusal shows as today.
	assert.match(render(BuildReview, { ...props, notice: "Merged as aaaaaaa (fast-forward)." }), /<p class="worker-bar-text"><span class="review-notice" aria-live="polite">Merged as aaaaaaa \(fast-forward\)\.<\/span><\/p>/);
	assert.match(render(BuildReview, { ...props, error: "The base branch moved." }), /<p class="error review-error" role="alert">The base branch moved\.<\/p>/);
	// A canceled wait returns to ready: the merge's canceled result just clears busy.
	assert.ok(app.includes("} else if (result.canceled) {\n\t\t\t\tpatchReview(buildId, { busy: undefined });"));
});

test("M10a T16: a return gathers and asks only the selected conversation, when it is running and idle", async () => {
	const { returnAction } = await import("./work.ts");
	const handler = app.slice(app.indexOf("function onReturned("), app.indexOf("const commands = useRef(onCommand);"));
	// The selected session, and only when it's a live conversation: no other conversation is gathered or asked.
	assert.ok(handler.includes('const selected = all.find((s) => s.key === active && s.mode === "home");'));
	assert.ok(handler.includes("if (!action.gather || !selected?.id) return;"));
	assert.ok(handler.includes("const placement = gatherWork(prev.placement, count);\n\t\t\treturn placement === prev.placement ? all : { ...all, [conversation]:"));
	assert.equal(handler.split("whatNow(").length, 2, "one request, for the selected conversation");
	assert.doesNotMatch(handler, /homeAlive|\.find\(\(s\) => s\.mode === "home"\)/, "never the first conversation found");
	// returnAction is unchanged: asked only when running and idle.
	const MIN = 60_000;
	assert.deepEqual(returnAction(6 * MIN, undefined, { id: "c", status: "idle" }), { gather: true, ask: "c" });
	for (const status of ["working", "waiting", "starting", "exited"] as const) assert.deepEqual(returnAction(6 * MIN, undefined, { id: "c", status }), { gather: true }, status);
	assert.deepEqual(returnAction(6 * MIN, undefined, undefined), { gather: true });
	// The rows host is the selected live conversation; each keeps its own placement by its id.
	assert.ok(app.includes('const host = sessions.find((s) => s.key === activeKey && s.mode === "home" && s.id !== null);'));
	assert.ok(app.includes("const prev = all[conversation] ?? { placement: NO_WORK };"));
});

// ── M10b T12: the library ──

test("plansVisible: hidden at every width until the user shows it; crossing 1,200 px hides it again", async () => {
	const { plansVisible, PLANS_WIDE } = await import("./PlansPane.tsx");
	assert.equal(PLANS_WIDE, 1200);
	const table: [number, Parameters<typeof plansVisible>[1], boolean][] = [
		[1680, undefined, false], [1200, undefined, false], [1199, undefined, false], [900, undefined, false],
		[1680, { shown: true, wide: true }, true], [1200, { shown: true, wide: true }, true], [1199, { shown: true, wide: true }, false],
		[900, { shown: true, wide: false }, true], [1199, { shown: true, wide: false }, true], [1200, { shown: true, wide: false }, false],
		[1680, { shown: false, wide: true }, false], [1100, { shown: false, wide: true }, false], [1300, { shown: false, wide: false }, false],
	];
	for (const [width, choice, shown] of table) assert.equal(plansVisible(width, choice), shown, `${width} ${JSON.stringify(choice)}`);
	// App: the overlay below 1,200 px, no grid column for it, and the toggle in the header, the menu and ⇧F6.
	assert.ok(app.includes("const plansOverlay = plansOpen && width < PLANS_WIDE;"));
	assert.ok(app.includes("data-plans={(plansOpen && !plansOverlay) || undefined}"));
	assert.ok(app.includes('window.addEventListener("resize", resized);'));
	assert.match(rule(".pane[data-overlay]"), /position: fixed;[\s\S]*width: var\(--size-pane\);/);
	assert.doesNotMatch(rule(".pane[data-overlay]"), /--scrim|#[0-9a-f]{3,6}\b|rgb\(|hsl|transition|animation/i);
	// M10d: a float pane over the field, never see-through to the conversation.
	assert.match(rule(".pane[data-overlay]"), /var\(--glass-fill-modal\)[\s\S]*var\(--ambient-base\);\s*box-shadow: var\(--shadow-modal\);/);
});

test("the library: groups with their counts, each plan's state and conversation, its Build's bar and button, and its notes folded; nothing to press but opening", async () => {
	const { iconWords, render } = await import("./render.ts");
	const { PlansPane } = await import("./PlansPane.tsx");
	const { EMPTY_PROJECT_STATE } = await import("../main/policy.ts");
	const noop = () => {};
	const at = "2026-12-19T00:00:00.000Z";
	const plan = (id: string, extra: object = {}) => ({ id, thread: "plan-t", title: `Plan <${id}>`, status: "draft" as const, sha256: "a".repeat(64), bytes: 1, taskCount: 3, createdAt: at, ...extra });
	const note = (id: string, thread: string) => ({ id, thread, type: "decision" as const, text: "Cap at <3>", createdAt: at });
	const state = {
		...EMPTY_PROJECT_STATE,
		threads: [{ id: "conv", cli: "codex" as const, mode: "home" as const, title: "Header <b>work</b>", createdAt: at, lastActiveAt: at }, { id: "plan-t", cli: "codex" as const, mode: "plan" as const, startedBy: "conv", createdAt: at, lastActiveAt: at }],
		plans: [plan("p-draft", { buildRequest: { cli: "codex", at } }), plan("p-built", { status: "active", createdAt: "2026-12-18T00:00:00.000Z" }), plan("p-gone", { status: "cleared", createdAt: "2026-12-17T00:00:00.000Z" })],
		builds: [{ id: "b1", plan: "p-built", thread: "bt", cli: "codex" as const, status: "active" as const, baseBranch: "main", branch: "b", done: 1, total: 3, ticks: [], ready: false, live: true, conversation: "conv" }],
		notes: [note("n1", "plan-t"), note("n2", "plan-t"), note("n3", "conv"), note("n4", "bt")],
	};
	const props = { state: state as never, needing: new Map<string, string | undefined>(), onOpenPlan: noop, onOpenBuild: noop };
	const html = iconWords(render(PlansPane, props));
	assert.match(html, /^<aside class="pane" aria-label="Plans and notes" tabindex="-1"><div class="pane-head"><h2 class="pane-title">Plans and notes<\/h2><\/div><div class="pane-body">/);
	assert.doesNotMatch(html, /role="tab|<h2 class="(?!pane-title)/, "no tabs");
	// Each group is a section named by its heading; the last two fold, and start folded.
	const words = (piece: string) => piece.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
	assert.deepEqual([...html.matchAll(/<section class="pane-group" aria-labelledby="([^"]+)"><h3>(.*?)<\/h3>/g)].map((m) => [words(m[2]!), m[2]!.includes(`<span id="${m[1]}">`), m[2]!.match(/aria-expanded="(\w+)"/)?.[1]]),
		[["In progress 1", true, undefined], ["Drafts 1", true, undefined], ["[chevron-right]Cleared 1", true, "false"], ["[chevron-right]Notes without a plan 1", true, "false"]]);
	assert.match(html, /<span class="pane-row-title">Plan &lt;p-draft&gt;<\/span><span class="pane-row-meta"><span class="pane-row-state">Build requested · Codex<\/span> · Header &lt;b&gt;work&lt;\/b&gt;<\/span>/);
	assert.match(html, /<span class="pane-row-state">Building · 1\/3<\/span> · [^<]*<\/span><\/button><button type="button" class="button button-quiet button-icon pane-build">\[hammer\] Open its Build<\/button><div class="task-bar" aria-hidden="true"><i data-done="true"><\/i><i><\/i><i><\/i><\/div><button type="button" class="pane-fold" aria-expanded="false" aria-label="1 note on Plan &lt;p-built&gt;">\[chevron-right\]1 note<\/button><\/li>/);
	assert.match(html, /aria-label="2 notes on Plan &lt;p-draft&gt;">\[chevron-right\]2 notes</);
	assert.doesNotMatch(html, /p-gone|Cap at|Approve|>Clear<|Restore|Merge|<b>/, "folded: not drawn; and no action on a plan");
	// A plan that needs the user: first, whatever its status, its state in the attention colour and in its planner's words.
	const needs = iconWords(render(PlansPane, { ...props, needing: new Map([["p-draft", "Asking you"], ["p-built", undefined]]) }));
	assert.match(needs, /<h3><span id="[^"]+">Needs you<\/span> <span class="pane-count">2<\/span><\/h3>/);
	assert.match(needs, /<span class="pane-row-state" data-needs="true">Asking you<\/span>/);
	assert.match(needs, /<span class="pane-row-state" data-needs="true">Building · 1\/3<\/span>/);
	assert.doesNotMatch(needs, />In progress<|>Drafts</, "an empty group isn't drawn");
	assert.match(render(PlansPane, { ...props, state: { ...EMPTY_PROJECT_STATE } }), /<p class="muted pane-message">No plans or notes yet\.<\/p>/);
	assert.match(render(PlansPane, { ...props, state: { ...EMPTY_PROJECT_STATE, error: "Can't read <it>." } }), /<p class="error pane-message" role="alert">Can&#x27;t read &lt;it&gt;\.<\/p>/);
	const overlay = iconWords(render(PlansPane, { ...props, overlay: true, onClose: noop }));
	assert.match(overlay, /^<aside class="pane" data-overlay="true" aria-label="Plans and notes" tabindex="-1"><div class="pane-head"><h2 class="pane-title">Plans and notes<\/h2><button type="button" class="button button-quiet button-icon">\[x\] Hide plans and notes<\/button><\/div>/);
	const pane = read("./PlansPane.tsx");
	assert.ok(pane.includes('if (id !== undefined && threads.get(state.plans.find((p) => p.id === id)?.thread ?? "")?.mode === "plan") return onOpenPlan(id);'), "a planner's plan opens its WorkerModal");
	assert.ok(pane.includes("<PlanDetail key={plan.id} plan={plan} plans={state.plans} builds={state.builds} orders={state.orders} threadName={threadName} onOpen="), "a plan without a planner reads in place, read-only");
	assert.ok(app.includes('if (plan) openWorker({ kind: "planner", thread: plan.thread, plan: plan.id }, "plan");'));
	assert.ok(app.includes('onOpenBuild={(buildId) => openWorker({ kind: "build", build: buildId })}'));
	assert.ok(app.includes("const needingPlans = useMemo(() => plansNeedingYou(allWork, answered, state), [allWork, answered, state]);"), "from what the conversations' counts count");
	// The rules: one card per group, hairlines between its plans, and a fold's arrow that is still under Reduce Motion.
	assert.match(rule(".pane-list,\n.pane-loose"), /border: 1px solid var\(--glass-stroke\);\s*border-radius: var\(--radius-lg\);/);
	assert.match(rule(".pane-list > li + li"), /border-top: 1px solid var\(--glass-stroke\);/);
	assert.match(rule(".pane-row-state[data-needs]"), /color: var\(--attention\);/);
	assert.match(rule(".pane-fold"), /min-height: var\(--size-control\);/);
	const css = read("./app.css");
	assert.match(css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)")), /\.pane-fold > \.icon,[^{]*\{\s*transition: none;/);
	assert.doesNotMatch(css, /pane-tab|pane-cleared/);
});

test("M10b T12: the header toggle, the View menu's Show or Hide Plans and Notes (⌥⌘2), and ⇧F6 showing then focusing", async () => {
	const { iconWords, render } = await import("./render.ts");
	const { PlansToggle } = await import("./SessionPanel.tsx");
	assert.equal(iconWords(render(PlansToggle, { shown: true, onToggle: () => {} })), '<button type="button" aria-pressed="true" class="button button-quiet button-icon panel-toggle">[panel-right] Hide plans and notes</button>');
	assert.equal(iconWords(render(PlansToggle, { shown: false, onToggle: () => {} })), '<button type="button" aria-pressed="false" class="button button-quiet button-icon panel-toggle">[panel-right] Show plans and notes</button>');
	const main = read("../main/main.ts");
	assert.ok(main.includes('{ label: "Show or Hide Plans and Notes", accelerator: "Alt+CmdOrCtrl+2", click: toFocused({ type: "toggle-plans" }) }'));
	assert.ok(!main.includes("Toggle Plans & Notes"));
	assert.ok(app.includes("function showPlans() {\n\t\tsetPlansOpen(true);\n\t\trequestAnimationFrame(focusPlans);"));
	assert.equal((app.match(/plansShown=\{plansOpen\} onTogglePlans=\{\(\) => setPlansOpen\(\(open\) => !open\)\}/g) ?? []).length, 2, "the past conversation and the bare composer");
	assert.ok(app.includes('{...(session.mode === "home" ? { plansShown: plansOpen, onTogglePlans: () => setPlansOpen((open) => !open) } : {})}'));
	// M10d: a quiet Button, with the Button's focus ring.
	assert.match(rule(".button:focus-visible"), /outline: 2px solid var\(--focus\);/);
});

// ── M10b T13: sign-in with a switch ──

test("M10b T13: signed out reads Not signed in to <agent>. with Sign in… and, when the other agent is signed in, Switch to <other agent>", async () => {
	const { render } = await import("./render.ts");
	const { SignIn } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
	const base = { cli: "claude" as const, onSignIn: noop, onCheckSignIn: noop };
	const can = render(SignIn, { ...base, other: { cli: "codex", label: "Codex" }, onSwitchAgent: noop });
	assert.match(can, /^<div class="panel-signin"><p class="panel-signin-title">Not signed in to Claude Code\.<\/p>/);
	assert.deepEqual(buttons(can), ["Sign in…", "Switch to Codex"]);
	// The other agent signed out too: no switch; its own Sign in… is the way.
	assert.deepEqual(buttons(render(SignIn, { ...base, onSwitchAgent: noop })), ["Sign in…"]);
	// Signing in by Terminal: Check again, then the switch.
	assert.deepEqual(buttons(render(SignIn, { ...base, login: { busy: false, lines: [], terminal: "claude login" }, other: { cli: "codex", label: "Codex" }, onSwitchAgent: noop })), ["Check again", "Switch to Codex"]);
	assert.match(render(SignIn, { ...base, login: { busy: true, lines: [] }, other: { cli: "codex", label: "Codex" }, onSwitchAgent: noop }), /disabled="">Switch to Codex/, "Switch waits while signing in");
	// The bare composer: the picker moves to the other agent, the draft stays; only signed-in agents are offered (invariant 6: no credentials).
	assert.ok(app.includes("return connected.includes(other) ? { other: { cli: other, label: CLI_LABELS[other] } } : {};"));
	assert.ok(app.includes("const switchStartAgent = (cli: Cli) => {\n\t\tsendAfterSignIn.current = null;\n\t\tsetPick({ cli });\n\t\tsetStart({});\n\t};"));
	const source = read("./SessionPanel.tsx");
	assert.doesNotMatch(source.slice(source.indexOf("export function SignIn("), source.indexOf("/** What the Transcript and Composer show")), /password|token|apiKey|credential/i);
});

test("M10c T7: App gives every conversation's transcript, live or ended, the offers with Commit, Not now and Cancel, each one request", () => {
	const preload = read("../preload/preload.ts");
	const panel = read("./SessionPanel.tsx");
	assert.ok(app.includes("proposalErrors={session.id ? proposalErrors[session.id] : undefined} onProposal={onProposal} offers={offerProps}"));
	assert.ok(app.includes("log={pastLog} {...(homeWork ? { work: homeWork } : {})} offers={offerProps}"));
	assert.ok(app.includes("result = await window.lokkit.commitOffer(id, message);"));
	assert.ok(app.includes("result = await window.lokkit.declineOffer(id);"));
	assert.ok(app.includes("onCancelWait: (id) => void window.lokkit.cancelOfferWait(id),"));
	assert.ok(app.includes("if (!result.ok && !result.canceled) setOfferErrors((all) => ({ ...all, [id]: result.error }));"), "a canceled wait isn't an error");
	assert.ok(preload.includes('commitOffer: (id: string, message: string): Promise<OfferResult> => ipcRenderer.invoke("offer:commit", { id, message }),'));
	assert.ok(preload.includes('declineOffer: (id: string): Promise<OfferResult> => ipcRenderer.invoke("offer:decline", { id }),'));
	assert.ok(preload.includes('cancelOfferWait: (id: string): Promise<boolean> => ipcRenderer.invoke("checkout:cancel-wait", { offer: id }),'));
	assert.equal(panel.match(/offers \? \{ offers \} : \{\}/g)?.length, 2, "the live and the ended transcript");
});

test("M10c T8: a merge refused for uncommitted changes lists the open offers with Commit, the files in no offer, and, once all went in, Merge again; other refusals as today", async () => {
	const { render } = await import("./render.ts");
	const { BuildReview } = await import("./BuildReview.tsx");
	const { OfferRow, refusalOffers, ALL_COMMITTED } = await import("./Offer.tsx");
	const noop = () => {};
	const build = { id: "b-0000000000a1", status: "active" as const, baseBranch: "main", branch: "lokkit/b-0000000000a1", ready: true };
	const refusal = "Merge refused. Nothing was changed. The checkout has changes that aren't committed. Commit them here or in each conversation, or with git, then merge again.";
	const review = (merge: unknown) => ({ head: "a".repeat(40), title: "Plan", baseBranch: "main", branch: "lokkit/b-0000000000a1", baseMoved: false, commits: [], uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] }, merge }) as never;
	const offer = (id: string, name: string, files: string[], over: object = {}) => ({ id, conversation: "c", name, files, message: `Fix ${name}\nmore`, state: "offered" as const, taken: [], ...over });
	const older = offer("o-00000000000a", "Login <fix>", ["a.ts"]);
	const newer = offer("o-00000000000b", "Docs pass", ["README.md", "a.ts"], { state: "declined", taken: [{ path: "a.ts", conversation: "x", sha: "1".repeat(40) }] });
	const settled = offer("o-00000000000c", "Old", ["z.ts"], { state: "committed", commit: { sha: "2".repeat(40), branch: "main", files: ["z.ts"] } });
	const offers = { offers: [older, newer, settled], busy: { [older.id]: true }, errors: { [newer.id]: "That offer has nothing left to commit." }, onCommit: noop, onDecline: noop, onCancelWait: noop };
	const props = { build, title: "Plan", loading: false, onRefresh: noop, onMerge: noop, onRequestChanges: noop, note: "", onNote: noop, asking: false, onAsk: noop, onCancelMerge: noop, offers };

	const html = render(BuildReview, { ...props, review: review({ refused: refusal, files: ["a.ts", "README.md", "loose.txt"], uncommitted: true }) });
	assert.match(html, /<div class="review-refused" role="alert"><p class="review-refused-title">Merge refused\. Nothing was changed\.<\/p><p class="review-refused-line">The checkout has changes that aren&#x27;t committed\. Commit them here or in each conversation, or with git, then merge again\.<\/p>/);
	// Newest first; a settled offer from before isn't listed; names, files and messages plain; Commit commits the stored message.
	assert.ok(html.indexOf("Docs pass") < html.indexOf("Login &lt;fix&gt;"));
	assert.doesNotMatch(html, /Old|z\.ts/);
	assert.match(html, /<div class="offer-row" role="group" aria-label="Docs pass: 1 file"><div class="offer-row-text"><span class="offer-row-name">Docs pass<\/span><span class="offer-row-files">README\.md<\/span><span class="offer-row-message">“Fix Docs pass”<\/span><\/div><div class="offer-row-side"><button type="button" class="button button-small">Commit<\/button><\/div><p class="offer-error" role="alert">That offer has nothing left to commit\.<\/p><\/div>/);
	assert.match(html, /aria-label="Login &lt;fix&gt;: 1 file"[^]*aria-busy="true">Committing…<\/button>/);
	assert.match(html, /<p class="review-refused-line">Not in any offer, so commit them with git:<\/p><ul class="review-files"><li>loose\.txt<\/li><\/ul>/);
	assert.doesNotMatch(html, /review-reason/);

	// Only files in no offer; then everything committed.
	const none = render(BuildReview, { ...props, offers: { ...offers, offers: [] }, review: review({ refused: refusal, files: ["loose.txt"], uncommitted: true }) });
	assert.doesNotMatch(none, /offer-row/);
	assert.match(none, /Not in any offer, so commit them with git:/);
	const committed = { ...older, state: "committed" as const, commit: { sha: "3".repeat(40), branch: "main", files: ["a.ts"] } };
	assert.deepEqual(refusalOffers([committed], ["a.ts"], new Set([older.id])), { rows: [{ offer: committed, files: ["a.ts"] }], loose: [], done: true });
	assert.equal(refusalOffers([committed], ["a.ts", "b.ts"], new Set([older.id])).done, false);
	// L25: each file once: in the offer whose contents match the checkout, else the newest; a row left with none isn't shown.
	const list = (...all: object[]) => refusalOffers(all as never, ["a.ts", "b.ts", "c.ts"], new Set([older.id, newer.id]));
	const names = (r: ReturnType<typeof refusalOffers>) => [r.rows.map((row) => `${row.offer.name}: ${row.files}`), r.loose, r.done];
	const one = offer(older.id, "One", ["a.ts", "b.ts"]);
	const two = offer(newer.id, "Two", ["b.ts"]);
	assert.deepEqual(names(list(one, two)), [["Two: b.ts", "One: a.ts"], ["c.ts"], false]);
	assert.deepEqual(names(list(one, { ...two, changed: ["b.ts"] })), [["One: a.ts,b.ts"], ["c.ts"], false], "Two holds something else, so its row goes");
	assert.deepEqual(names(list({ ...one, changed: ["b.ts"] }, { ...two, changed: ["b.ts"] })), [["Two: b.ts", "One: a.ts"], ["c.ts"], false]);
	assert.deepEqual(names(list({ ...one, clean: ["a.ts", "b.ts"] })), [["One: a.ts,b.ts"], ["c.ts"], false], "all clean: listed as settled");
	const settledRow = render(BuildReview, { ...props, offers: { ...offers, busy: {}, errors: {}, offers: [{ ...one, clean: ["a.ts"], changed: ["b.ts"] }] }, review: review({ refused: refusal, files: ["a.ts", "b.ts"], uncommitted: true }) });
	assert.match(settledRow, /<span class="offer-row-files">b\.ts<\/span>[^]*<span class="offer-row-changed">Changed after this offer: b\.ts\.<\/span>[^]*>Commit<\/button>/);
	assert.doesNotMatch(settledRow, /Not in any offer/, "a clean file needs nothing");
	assert.equal(ALL_COMMITTED, "Everything is committed now. Merge again when you're ready.");

	// L45: a row's name says how its offer ended, as the transcript announces it; an open one's name says nothing more.
	const label = (over: object) => render(OfferRow, { offer: { ...one, ...over } as never, files: ["a.ts"], onCommit: noop, onCancelWait: noop }).match(/role="group" aria-label="([^"]*)"/)![1];
	assert.equal(label({}), "One: 1 file");
	assert.equal(label({ state: "declined" }), "One: 1 file");
	assert.equal(label({ state: "committed", commit: { sha: "3".repeat(40), branch: "main", files: ["a.ts"] } }), "One: 1 file. Committed 3333333 on main.");
	assert.equal(label({ clean: ["a.ts", "b.ts"] }), "One: 1 file. Nothing left to commit.");

	// Any other refusal: at the top of the changes too, its title able to take focus.
	const other = render(BuildReview, { ...props, review: review({ refused: "The project is on elsewhere, not main. Check out main, then merge.", files: [] }) });
	assert.match(other, /<section class="review-changes"[^>]*><div class="review-refused" role="alert"><p class="review-refused-title" tabindex="-1">The project is on elsewhere/);
	assert.doesNotMatch(other, /review-reason|offer-row/);
	// One handler for the card and the row; an uncommitted refusal isn't said twice.
	assert.ok(app.includes("onCancelMerge={() => void window.lokkit.cancelMergeWait(build.id)} offers={offerProps} />"));
	assert.ok(app.includes("void loadReview(buildId, result.uncommitted ? undefined : [result.error, ...(result.files ?? [])].join(\"\\n\"));"));
	for (const selector of [".review-refused", ".review-refused-title", ".offer-row", ".offer-row-text", ".offer-row-files"]) assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i, selector);
});

// ── M11a T7: the Composer's attachments ──

test("review split: the first task is picked, also when refused; only the picked commit's diff is drawn, read once per sha; the pick is kept on reload; \"changes\" commits are listed; a merged Build gets the empty state", async () => {
	const { BuildReview, pickCommit, readReview } = await import("./BuildReview.tsx");
	const { render } = await import("./render.ts");
	const noop = () => {};
	const diff = (path: string, lines: string[]) => [`diff --git a/${path} b/${path}`, "index 1111111..2222222 100644", `--- a/${path}`, `+++ b/${path}`, `@@ -1,${lines.filter((l) => !l.startsWith("+")).length} +1,${lines.filter((l) => !l.startsWith("-")).length} @@`, ...lines, ""].join("\n");
	const commit = (sha: string, title: string, kind: "task" | "changes" = "task", extra: object = {}) => ({ sha: sha.padEnd(40, "0"), title, kind, files: [{ status: "M", path: `${title}.ts` }], diff: diff(`${title}.ts`, [" keep", "-old <b>", "+new <b>", "+more"]), truncated: false, ...extra });
	const commits = [commit("aaaaaaa", "One"), commit("bbbbbbb", "Two"), commit("ccccccc", "Fix it", "changes", { truncated: true })];
	const build = { id: "b1", status: "active" as const, baseBranch: "main", branch: "lokkit/b1", ready: false, done: 2, total: 5 };
	const props = (merge: object, over: object = {}) => ({
		build, title: "Plan", loading: false,
		review: { head: "a".repeat(40), commits, merge, uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] } } as never,
		offers: { offers: [], busy: {}, errors: {}, onCommit: noop, onDecline: noop, onCancelWait: noop },
		onRefresh: noop, onMerge: noop, onRequestChanges: noop, note: "", onNote: noop, asking: false, onAsk: noop, onCancelMerge: noop, ...over,
	});
	const ready = { kind: "ff", regenerate: false, duplicateAdrs: [] };
	for (const merge of [ready, { refused: "The checkout has changes." }]) {
		const html = render(BuildReview, props(merge));
		assert.deepEqual([...html.matchAll(/<button type="button" class="review-pick"( aria-current="true")?>/g)].map((m) => m[1] !== undefined), [true, false, false], JSON.stringify(merge));
		assert.match(html, /<section class="review-changes" tabindex="0" aria-label="Changes: One">/);
		assert.match(html, /<div class="review-task"><h3 class="review-task-title">One<\/h3><span class="review-sha">aaaaaaa<\/span><\/div><section class="diff-file"/);
		assert.equal(html.match(/class="diff-file"/g)?.length, 1, "only the picked commit is drawn");
		assert.doesNotMatch(html, /Two\.ts|Fix it\.ts/);
		assert.match(html, /<code data-in="0"><mark>old<\/mark> &lt;b&gt;<\/code>/, "the diff stays text");
		assert.doesNotMatch(html, /<b>/);
	}
	const html = render(BuildReview, props(ready));
	// The list: "N finished tasks" (tasks only), each "<n> files +a −d"; a changes commit says so; a cut diff has no counts.
	assert.match(html, /<h3 class="review-list-head">2 finished tasks<\/h3>/);
	assert.match(html, /<span class="review-pick-title">One<\/span><span class="review-pick-stats">1 file <span class="diff-plus">\+2<\/span> <span class="diff-minus">−1<\/span><\/span>/);
	assert.match(html, /<span class="review-pick-title">Fix it<\/span><span class="review-pick-stats">changes · 1 file<\/span>/);
	assert.match(html, /<p class="muted review-togo">3 more tasks to go<\/p>/);
	assert.doesNotMatch(render(BuildReview, props(ready, { build: { ...build, ready: true } })), /review-togo/);
	// The pick stays over a reload while its sha is there, else the first.
	const two = commits[1]!.sha;
	assert.equal(pickCommit(commits, two)?.title, "Two");
	assert.equal(pickCommit(commits.filter((c) => c.sha !== two), two)?.title, "One");
	assert.equal(pickCommit([], two), undefined);
	// Read once per sha; only the review on screen is kept.
	const first = readReview(commits);
	const again = readReview(commits).get(commits[0]!.sha);
	assert.equal(again, first.get(commits[0]!.sha), "the same read, not a new parse");
	assert.deepEqual([...readReview(commits.slice(0, 1)).keys()], [commits[0]!.sha]);
	// Nothing yet: the empty state. A merged or discarded Build: the server's words in its place, not an alert.
	const empty = render(BuildReview, props(ready, { review: { head: "a".repeat(40), commits: [], merge: ready, uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] } } }));
	assert.match(empty, /<div class="review-empty"><p class="review-empty-title">Nothing to review yet<\/p><p class="muted">Each finished task shows up here with its changes\.<\/p><\/div>/);
	const merged = render(BuildReview, { ...props(ready, { build: { ...build, status: "merged" as const }, error: "Build b1 is merged, so there's nothing to review." }), review: undefined });
	assert.match(merged, /<div class="review-empty"><p class="muted">Build b1 is merged, so there&#x27;s nothing to review\.<\/p><\/div>/);
	assert.doesNotMatch(merged, /role="alert"/);
	// Loading; and a diff that can't be read into files shows whole.
	assert.match(render(BuildReview, { ...props(ready), review: undefined, loading: true }), /Loading review…/);
	const odd = render(BuildReview, props(ready, { review: { head: "a".repeat(40), commits: [{ ...commits[0], diff: "not a diff at all" }], merge: ready, uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] } } }));
	assert.match(odd, /<pre class="diff-raw">not a diff at all<\/pre>/);
	// The panes: the side 240 px in a content box of 900 px or less, else 300; nothing scrolls sideways.
	assert.match(rule(".worker-split-review"), /grid-template-columns: var\(--size-review-side-narrow\) minmax\(0, 1fr\);/);
	assert.match(read("./app.css"), /@container worker \(width > 900px\) \{\s*\.worker-split-review \{\s*grid-template-columns: var\(--size-review-side\) minmax\(0, 1fr\);/);
	assert.match(rule(".review-list,\n.review-changes"), /overflow-x: hidden;\s*overflow-y: auto;/);
	assert.match(rule('.review-pick[aria-current="true"]'), /background: var\(--float-selected\);/);
	assert.match(rule(".review-pick:hover"), /background: var\(--float-hover\);/);
	// Picking scrolls the changes to their top at once; so does a refusal.
	const source = read("./BuildReview.tsx");
	assert.ok(source.includes("setPicked(commit.sha);\n\t\t\t\t\t\t\t\t\t\t\tif (changes.current) changes.current.scrollTop = 0;"));
	assert.ok(source.includes("if (refusal && changes.current) changes.current.scrollTop = 0;"));
});

test("M11a T7: the bare composer's pills go with its draft: a refused start keeps them, success and the sign-in resend carry them", () => {
	const startFn = app.slice(app.indexOf("async function startConversation(sent: Draft) {"), app.indexOf("function newConversation()"));
	assert.ok(startFn.includes("const paths = (attachedNow.current[START_KEY] ?? []).map((a) => a.path);"));
	assert.ok(startFn.includes("window.lokkit.startSession(cli, messageText(message.text, paths.length), from, paths)"));
	// Cleared only once the conversation started, and only the pills that went (M11b); a refusal returns before it.
	const cleared = startFn.indexOf("dropSent(START_KEY, paths);");
	assert.ok(cleared > startFn.indexOf("if (result.ok) {") && cleared < startFn.indexOf("if (result.signedOut) {"));
	const signed = app.slice(app.indexOf("function signedIn(cli: Cli) {"), app.indexOf("// Sign in…: main starts"));
	assert.ok(signed.includes("if ((draftHasContent(kept) || paths > 0) && !planAlone(kept, paths)) void startConversation(kept);"), "a draft of pills alone is sent once after sign-in too");
	// M11b: a session's Send clears its pills once the server took the message; its paths go with it.
	assert.ok(app.includes("const ok = await sendMessage(id, draft, paths);\n\t\t\t\t\tif (ok) dropSent(session.key, paths);"));
	assert.ok(app.includes("await window.lokkit.send(id, messageText(message.text, paths.length), paths)"));
	// Every Composer gets its own list, and each conversation's panel is its own drop target.
	assert.ok(app.includes("attachments={attachmentsFor(session.key)} drop={dropFor(session.key)}"));
	assert.ok(app.includes("attachments={attachmentsFor(START_KEY)}"));
	assert.ok(app.includes('<div className="centre" {...(!activeRow && project ? dropFor(START_KEY) : {})}>'));
	assert.ok(panel.includes("aria-label={name} {...drop}>"));
});

test("M11a T7: ⇧⌘A opens the dialog for the active Composer; a drop outside a chat column does nothing", () => {
	assert.ok(app.includes('case "attach": {'));
	assert.ok(app.includes("return void (key && pickFor(key));"));
	const target = app.slice(app.indexOf("function attachTarget(): string | undefined {"), app.indexOf("async function sendMessage("));
	assert.ok(target.indexOf("if (modal) {") < target.indexOf("if (key === undefined) return START_KEY;"), "the WorkerModal's worker first");
	assert.ok(app.includes('for (const type of ["dragover", "drop"]) {\n\t\t\twindow.addEventListener(type, still);'));
	// Thumbnails come only from the Electron process.
	assert.ok(app.includes("thumbs: window.lokkit.thumb,"));
});

test("M11a T7: pills are inset and never a fill; nothing moves; the icons and the drag rule use the tokens", () => {
	const css = read("./app.css");
	assert.match(rule(".attachment-pill"), /min-height: var\(--size-control\);[\s\S]*font: var\(--type-caption\);[\s\S]*color: var\(--ink\);[\s\S]*border: 1px solid var\(--glass-stroke\);[\s\S]*border-radius: var\(--radius-pill\);/);
	for (const selector of [".attachment-pills", ".attachment-pill", ".attachment-drop"]) {
		assert.doesNotMatch(rule(selector), /background: (?!transparent)|transition|animation/, selector);
	}
	assert.match(rule(".attachment-kind,\n.attachment-pill > .icon"), /color: var\(--ink-muted\);/);
	assert.match(rule(".attachment-name"), /max-width: 28ch;[\s\S]*text-overflow: ellipsis;/);
	assert.match(rule(".attachment-thumb-pill"), /width: var\(--size-thumb\);\s*height: var\(--size-thumb\);/);
	assert.match(rule(".chat-composer-dragging"), /outline: 2px solid var\(--control-stroke\);/);
	// Nothing for Reduce transparency to change: no pill fill exists.
	const reduced = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"));
	assert.doesNotMatch(reduced, /attachment/);
});

test("M11a T8: a sent image pill hovers as a tool line; the preview is at most --size-preview; no motion", () => {
	assert.match(rule(".attachment-open:hover,\n.attachment-open:active"), /background: var\(--glass-fill\);/);
	assert.match(rule(".attachment-open:focus-visible"), /outline: 2px solid var\(--focus\);/);
	assert.match(rule(".attachment-thumb-preview"), /max-width: min\(100%, var\(--size-preview\)\);\s*max-height: var\(--size-preview\);/);
	assert.match(rule(".attachment-missing,\n.attachment-missing .attachment-name"), /color: var\(--ink-muted\);/);
	for (const selector of [".attachment-open", ".attachment-preview", ".chat-user .attachment-pills"]) assert.doesNotMatch(rule(selector), /transition|animation/, selector);
	// Every saved and live transcript gets the thumbnails from the Electron process.
	assert.equal((app.match(/<SavedLog [^>]*thumbs=\{window\.lokkit\.thumb\} \/>/g) ?? []).length, 2);
	assert.ok(app.includes("offers={offerProps} thumbs={window.lokkit.thumb}"));
	assert.ok(panel.includes("{...(attachments?.thumbs ? { thumbs: attachments.thumbs } : {})}"));
});

test("M11a T9: the @ list is a float pane, solid under Reduce transparency; the active option is a rule, never a fill", () => {
	const css = read("./app.css");
	assert.match(rule(".mention-list"), /max-height: var\(--size-menu-max\);[\s\S]*background: linear-gradient\(var\(--glass-fill-modal\), var\(--glass-fill-modal\)\), var\(--ambient-base\);[\s\S]*border: 1px solid var\(--glass-stroke\);[\s\S]*border-radius: var\(--radius-md\);[\s\S]*box-shadow: var\(--shadow-modal\);/);
	assert.match(rule('.mention-option[aria-selected="true"]'), /color: var\(--ink\);\s*border-left-color: var\(--control-stroke\);/);
	for (const selector of [".mention-option", '.mention-option[aria-selected="true"]']) assert.doesNotMatch(rule(selector), /background|transition|animation/, selector);
	assert.match(rule(".mention-path"), /font-family: var\(--font-mono\);[\s\S]*text-overflow: ellipsis;\s*direction: rtl;/);
	const reduced = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"));
	assert.match(reduced, /\.dialog,\n\t\.worker-bubble,\n\t\.mention-list,[\s\S]*?\{\n\t\tbackground: var\(--surface-solid-raised\);/);
	// A session searches its own folder; the bare composer, the project.
	assert.ok(app.includes("{...(session.id ? { mentions: mentionsFor(session.id) } : {})}"));
	assert.ok(app.includes("attachments={attachmentsFor(START_KEY)} mentions={mentionsFor()}"));
	assert.ok(app.includes("const mentionsFor = (id?: string): ComposerMentions => ({ search: (query) => window.lokkit.searchFiles(query, id) });"));
});

test("M11b T7: the / list's actions open the menu's own UI and send nothing; a worker's Chat tab gets Attach Files… only; @ lists what the window shows", () => {
	const actions = app.slice(app.indexOf("const actionsFor = (key: string, worker: boolean): ComposerAction[] => ["), app.indexOf("];", app.indexOf("const actionsFor")));
	assert.ok(actions.includes('{ id: "attach", run: () => void pickFor(key) },\n\t\t...(worker ? [] : ['));
	assert.ok(actions.includes('{ id: "plans", run: showPlans },'));
	assert.ok(actions.includes('{ id: "defaults", run: () => setDefaultsOpen(true) },'));
	assert.ok(actions.includes('{ id: "setup", run: () => setSetup({ open: true }) },'));
	assert.ok(actions.includes('{ id: "mcp", run: () => void openMcpServers() },'));
	assert.doesNotMatch(actions, /window\.lokkit\.(send|startSession|sendParts|startParts)/);
	assert.ok(app.includes('objects={objects} actions={actionsFor(session.key, session.mode !== "home" || build !== undefined)}'), "a planner's or Build's panel is a worker's");
	assert.equal(app.split("panelFor(session, true, true)").length - 1, 2, "a planner's and a Build's Chat tab draw the panel in window mode");
	assert.ok(app.includes("objects={objects} actions={actionsFor(START_KEY, false)}"));
	// A Build's own thread is the Build: it isn't listed as a conversation (the server refuses its snapshot).
	assert.ok(app.includes('state.threads.filter((thread) => thread.mode !== "build")'));
	assert.ok(app.includes("snapshot: (kind, id) => window.lokkit.snapshot(kind, id)"));
});

test("M11c review: with no project, Snippets… and Save as Snippet… say to open one first, and open nothing later", () => {
	assert.ok(app.includes('case "snippets": return current.current.project ? openSettings("snippets") :'));
	assert.ok(app.includes('setError("Open a project first, then open your snippets.");'));
	assert.ok(app.includes('case "save-snippet": {\n\t\t\t\tif (!current.current.project) return setError("Open a project first, then save a snippet.");'));
});

// ── §28 task 6: L1, L29, L30 ──

test("L30: an agent whose program wasn't found reads (not found), one signed out (not signed in), in the defaults; the picker says the same in its own note", async () => {
	const { pickerAgents } = await import("./AgentPicker.tsx");
	const { agentOption } = await import("./labels.ts");
	assert.deepEqual([agentOption("claude", [], ["claude"]), agentOption("claude", []), agentOption("codex", ["codex"], ["claude"])], ["Claude Code (not found)", "Claude Code (not signed in)", "Codex"]);
	assert.deepEqual(pickerAgents(["codex"], ["claude"]).map((a) => a.note), ["Not found", undefined]);
	const dialog = read("./DefaultsDialog.tsx");
	assert.ok(dialog.includes("{agentOption(c, connected, missing, checking)}"));
	// Only a signed-out start offers sign-in; a missing program's refusal has none.
	assert.ok(app.includes("...(result.signedOut ? { signIn: cli } : {})"));
});

test("L1: an ended session's panel stays: its header reads ended, its transcript and draft stay, and its Composer offers Resume when a saved conversation can continue", async () => {
	const { render } = await import("./render.ts");
	const { SessionPanel } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const session = { key: "s1", id: "t1", cli: "claude" as const, mode: "home" as const, status: "exited" as const };
	const props = { session, label: "Fix it", name: "Fix it", active: true, rows: [{ kind: "agent" as const, id: "a", text: "Half done" }], onSend: noop, onStop: noop, onAnswer: noop, onSignIn: noop, onCheckSignIn: noop };
	const resume = { busy: false, onResume: noop };
	const html = render(SessionPanel, { ...props, resume });
	assert.match(html, /aria-live="polite"> · ended</);
	assert.match(html, /Half done/);
	assert.match(html, /<p class="chat-muted">This conversation has ended\.<\/p><button type="button" class="button button-small">Resume<\/button>/);
	assert.match(render(SessionPanel, { ...props, resume: { ...resume, busy: true } }), /aria-disabled="true" aria-busy="true">Resuming…<\/button>/);
	assert.match(render(SessionPanel, { ...props, resume: { ...resume, error: "No <agent>." } }), />Resume<\/button><\/div><p class="chat-composer-line error" role="alert">No &lt;agent&gt;\.<\/p>/);
	// Nothing sent yet, so nothing is saved to resume.
	assert.doesNotMatch(render(SessionPanel, props), />Resume</);
	assert.match(render(SessionPanel, { ...props, session: { ...session, mode: "plan" }, resume }), /This planner has ended\.<\/p><button/);
	// In the window, Resume planner is in "…": the message box only says it has ended.
	const ended = render(SessionPanel, { ...props, session: { ...session, mode: "plan" }, resume, inWindow: true });
	assert.match(ended, /<p class="chat-muted">This planner has ended\.<\/p><\/div>/);
	assert.doesNotMatch(ended, />Resume<|aria-live="polite"> · ended/);
	assert.ok(app.includes("if (!resumableThread(id)) return {};"));
});

test("L29: End planner ends only the planner asked for, once; ⌘W, Escape and Close still only hide the modal", () => {
	const end = app.slice(app.indexOf("async function endPlanner(id: string)"), app.indexOf("M10a: the bare composer's Send: one session:start"));
	assert.ok(end.includes('session.mode !== "plan"') && end.includes("ending.current.has(id)"));
	assert.deepEqual(end.match(/window\.lokkit\.\w+\([^)]*\)/g), ["window.lokkit.close(id)"]);
	assert.equal(app.split("endPlanner(").length, 3, "its definition and the button");
	const menu = app.slice(app.indexOf("\t\t\t\tmenu: (\n\t\t\t\t\t<PlannerActions"), app.indexOf("status: <PlannerEnded"));
	assert.ok(menu.includes("onEnd={() => void endPlanner(thread)}"), "the button is in \"…\"");
	assert.ok(app.includes("onTab={openWorkerTab} onClose={() => setModal(undefined)}>"));
});

test("L33: the MCP servers dialog's warning names conversations, planners and Builds", async () => {
	const [{ McpServersDialog }, { render }] = await Promise.all([import("./McpServersDialog.tsx"), import("./render.ts")]);
	const html = render(McpServersDialog, { open: true, servers: [], allowed: [], onSave: () => {}, onClose: () => {} });
	assert.ok(html.includes("Servers you tick run outside the agent&#x27;s sandbox with your permissions, in conversations, planners and Builds, and can write wherever you can."));
});

const PLAN_A = { id: "p-aaaaaaaaaaaa", thread: "t1", title: "Add the picker", status: "draft" as const, sha256: "a".repeat(64), bytes: 10, taskCount: 2, createdAt: "2026-12-26T00:00:00.000Z" };

test("PlanCard: a draft opens with its stored text and Approve Build at its end; each variant and state in words", async () => {
	const { render } = await import("./render.ts");
	const { PlanCardView } = await import("./PlanCard.tsx");
	const noop = () => {};
	const body = { ok: true as const, plan: PLAN_A, text: "# Add the picker\n\nThe **whole** plan.\n", tasks: [], warnings: [] };
	const base = { plan: PLAN_A, builds: [], agent: "claude" as const, connected: ["claude"] as const, models: {}, open: true, body, diff: undefined, onApprove: noop, onApproveRevision: noop };
	const group = (html: string) => html.match(/role="group" aria-label="([^"]+)"/)![1];

	const draft = render(PlanCardView, base);
	assert.equal(group(draft), "Plan: Add the picker, Draft");
	assert.match(draft, /<details open=""><summary><span class="plan-card-head"><span class="mode-word">Plan<\/span><span class="plan-card-title">Add the picker<\/span><span class="plan-card-status">Draft<\/span><\/span><\/summary>/);
	assert.ok(draft.indexOf("<strong>whole</strong>") < draft.indexOf("Approve Build…</button>"), "the approval is at its end");
	assert.doesNotMatch(draft, /Changes from|Loading…/);

	// A revision: its changes first, then the full plan, then the approval.
	const old = { ...PLAN_A, id: "p-bbbbbbbbbbbb", title: "The first try", status: "cleared" as const, replacedBy: PLAN_A.id };
	const revision = { ...PLAN_A, basedOn: old.id };
	const diff = { ok: true as const, base: old, plan: revision, sections: [{ heading: "## Section 4 — Tasks", change: "changed" as const, lines: ["- old", "+ new"] }] };
	const revised = render(PlanCardView, { ...base, plan: revision, diff });
	const order = ["Changes from The first try", "+ new", "<strong>whole</strong>", "Approve Build…</button>"].map((part) => revised.indexOf(part));
	assert.ok(order.every((at, i) => at > (order[i - 1] ?? -1)), JSON.stringify(order));

	// A Build's revision: Approve revision…, never Approve Build.
	const build = { id: "b-aaaaaaaaaaaa", plan: old.id, status: "active", done: 1, total: 2, ready: false, ticks: [], planChange: { reason: "x", delivered: true, revision: PLAN_A.id } } as never;
	const forBuild = { ...base, plan: revision, diff, builds: [build] };
	const waiting = render(PlanCardView, forBuild);
	assert.equal(group(waiting), "Plan: Add the picker, Revision for a Build · waiting for your approval");
	assert.match(waiting, /<button type="button" class="button button-small button-primary">Approve revision…<\/button>/);
	assert.doesNotMatch(waiting, /Approve Build/);
	assert.match(render(PlanCardView, { ...forBuild, approving: PLAN_A.id }), /disabled="" aria-busy="true">Approving…/);
	assert.match(render(PlanCardView, { ...forBuild, error: "It changed." }), /<p class="error" role="alert">It changed\.<\/p>/);

	// Every other version is folded, says why in words, and can't be approved, folded or opened.
	const active = { id: "b-cccccccccccc", plan: PLAN_A.id, status: "active", done: 1, total: 2, ready: false, live: true, ticks: [] } as never;
	for (const [plan, builds, words] of [
		[{ ...PLAN_A, status: "active" as const }, [active], "Building · 1/2"],
		[{ ...PLAN_A, status: "completed" as const }, [], "Completed"],
		[old, [], "Replaced by a newer version"],
		[{ ...PLAN_A, status: "cleared" as const }, [], "Cleared"],
	] as const) {
		const folded = render(PlanCardView, { ...base, plan, builds: [...builds], open: false, body: undefined });
		assert.equal(group(folded), `Plan: ${plan.title}, ${words}`);
		assert.match(folded, /<details><summary>/, words);
		assert.doesNotMatch(folded, /plan-card-body|Loading…/, words);
		assert.doesNotMatch(render(PlanCardView, { ...base, plan, builds: [...builds] }), /<button/, `${words}, opened`);
	}
	// The draft was replaced before the click: the refusal shows on the folded card.
	assert.match(render(PlanCardView, { ...base, plan: old, open: false, error: "Plan p-bbbbbbbbbbbb is cleared; only a draft can be built." }), /<\/details><p class="error" role="alert">Plan p-bbbbbbbbbbbb is cleared/);

	// Loading, a read that failed, starting, and the Build cap with its reason as text.
	assert.match(render(PlanCardView, { ...base, body: undefined }), /<p class="muted" aria-live="polite">Loading…<\/p>/);
	assert.match(render(PlanCardView, { ...base, body: { ok: false, error: "It changed on disk." } }), /<p class="error" role="alert">It changed on disk\.<\/p>/);
	assert.match(render(PlanCardView, { ...base, approving: PLAN_A.id }), /disabled="" aria-busy="true">Starting…/);
	assert.match(render(PlanCardView, { ...base, buildCap: "Three Builds are open." }), /class="muted plan-cap">Three Builds are open\.</);
	assert.match(render(PlanCardView, { ...base, error: "No." }), /<p class="error" role="alert">No\.<\/p>/);
});

test("invariant 10: a plan's text and title in its card stay text: no raw HTML, link or image", async () => {
	const { render } = await import("./render.ts");
	const { PlanCardView } = await import("./PlanCard.tsx");
	const bad = '<img src="x" onerror="alert(1)"> <script>alert(1)</script> <button>Approve Build</button> [md](https://example.com/y) ![i](https://example.com/i.png)';
	const plan = { ...PLAN_A, title: bad };
	const html = render(PlanCardView, {
		plan, builds: [], connected: [], open: true, body: { ok: true, plan, text: `# T\n\n${bad}\n`, tasks: [], warnings: [] }, diff: undefined, onApprove: () => {}, onApproveRevision: () => {},
	});
	assert.doesNotMatch(html, /<(a|img|script)\b|\s(href|src|onerror)="/i);
	assert.deepEqual([...html.matchAll(/<button[^>]*class="([^"]*)"/g)].map((m) => m[1]), ["button agent-picker", "button button-small button-primary"], "Lokkit's own picker and Approve Build only");
	assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test("invariants 1 and 9: the card approves the exact plan it shows, through the window's own requests, and reads the stored text only while open", async () => {
	const { PlanCardView } = await import("./PlanCard.tsx");
	await import("./render.ts");
	const { ApproveBuild } = await import("./PlansPane.tsx");
	type Element = { type: unknown; props: Record<string, unknown> };
	const walk = (node: unknown): Element[] => (Array.isArray(node) ? node.flatMap(walk) : node && typeof node === "object" && "props" in node ? [node as Element, ...walk((node as Element).props.children)] : []);
	const sent: unknown[] = [];
	const base = {
		plan: PLAN_A, connected: ["claude"] as const, open: true, body: undefined, diff: undefined,
		onApprove: (...args: unknown[]) => void sent.push(["build", ...args]), onApproveRevision: (...args: unknown[]) => void sent.push(["revision", ...args]),
	};
	const approve = walk(PlanCardView({ ...base, builds: [] })).find((e) => e.type === ApproveBuild)!;
	assert.equal((approve.props.plan as typeof PLAN_A).id, PLAN_A.id);
	(approve.props.onApprove as (id: string, choice: object) => void)(PLAN_A.id, {});
	const build = { id: "b-aaaaaaaaaaaa", plan: "p-bbbbbbbbbbbb", status: "active", planChange: { reason: "x", delivered: true, revision: PLAN_A.id } } as never;
	const button = walk(PlanCardView({ ...base, builds: [build] })).find((e) => e.type === "button")!;
	(button.props.onClick as () => void)();
	assert.deepEqual(sent, [["build", PLAN_A.id, {}], ["revision", "b-aaaaaaaaaaaa", PLAN_A.id]]);

	const source = read("./PlanCard.tsx");
	assert.deepEqual([...new Set(source.match(/window\.lokkit\.\w+/g))], ["window.lokkit.getPlan", "window.lokkit.diffPlan"], "it only reads");
	assert.match(source, /useEffect\(\(\) => \{\s*if \(!open\) return;[\s\S]*?window\.lokkit\.getPlan/, "a folded card asks for no text");
	assert.ok(source.includes("memo(AgentText)"), "drawn once per version");
	// App draws it for a planner's live chat, its saved log, and a past conversation, with the same handlers as the Plan tab.
	assert.equal(app.match(/plans=\{renderPlan\}/g)!.length, 3);
	assert.ok(app.includes("onApprove={(id, choice) => void approveBuild(id, choice, false)}") && app.includes("if (build) void approveRevision(build, id);"));
	assert.doesNotMatch(read("./Chat.tsx"), /from "\.\/(PlansPane|PlanCard)\.tsx"/);
});

test("a \"Plan saved\" notice draws its plan's card live and from a saved log; a plan the project doesn't have, or an ordinary notice, is a plain line", async () => {
	const { render } = await import("./render.ts");
	const { createElement } = await import("react");
	const { Transcript } = await import("./Chat.tsx");
	const { SavedLog } = await import("./WorkerModal.tsx");
	const { chatFrom } = await import("./chat.ts");
	const { PlanCard } = await import("./PlanCard.tsx");
	const events = [
		{ type: "notice" as const, id: "plan-1", level: "info" as const, text: `Plan saved: Add the picker (${PLAN_A.id})`, plan: PLAN_A.id },
		{ type: "notice" as const, id: "plan-2", level: "info" as const, text: "Plan saved: Gone (p-ffffffffffff)", plan: "p-ffffffffffff" },
		{ type: "notice" as const, id: "n3", level: "info" as const, text: "Plan saved: just words" },
	];
	const plans = (id: string) => (id === PLAN_A.id ? createElement(PlanCard, { plan: PLAN_A, builds: [], connected: [], onApprove: () => {}, onApproveRevision: () => {} }) : undefined);
	const live = render(Transcript, { rows: chatFrom(events).rows, mode: "plan" as const, status: "idle" as const, onAnswer: () => {}, plans });
	const saved = render(SavedLog, { events, ended: "This planner has ended.", plans });
	const IDS = /(id|popoverTarget|aria-describedby)="[^"]*"/g;
	const card = live.match(/<div class="chat-row"><div><div class="plan-card"[\s\S]*?<\/details><\/div><\/div><\/div>/)![0].replace(IDS, "");
	for (const html of [live, saved]) {
		assert.equal(html.match(/class="plan-card"/g)!.length, 1);
		assert.ok(html.replace(IDS, "").includes(card), "the same card");
		assert.match(html, /<p class="chat-row chat-notice chat-muted">Plan saved: Gone \(p-ffffffffffff\)<\/p>/);
		assert.match(html, /<p class="chat-row chat-notice chat-muted">Plan saved: just words<\/p>/);
	}
	assert.equal(render(Transcript, { rows: chatFrom(events).rows, mode: "plan" as const, status: "idle" as const, onAnswer: () => {} }).match(/chat-notice/g)!.length, 3, "without plans, plain lines");
});

test("usage: the left column holds Conversations over the Usage panel, and hides both; a turn's end counts for its agent", () => {
	const column = app.slice(app.indexOf("{threadsOpen && ("), app.indexOf('<div className="centre"'));
	assert.match(column, /^\{threadsOpen && \(\s*<div className="left">\s*<ThreadList [\s\S]*?\/>\s*<UsagePanel using=\{using\} \/>\s*<\/div>\s*\)\}/);
	// The reads are the window's: around all of it, so hiding the column doesn't stop them.
	assert.match(app, /return \(\s*<UsageProvider connected=\{connected\} turns=\{turns\}>\s*\{settingUp && [\s\S]*\{threadsOpen && \([\s\S]*<WorkerModal [\s\S]*<\/UsageProvider>\s*\);\s*\}\s*$/);
	assert.ok(app.includes("const { cli: usedCli, model: usedModel } = activeRow ?? choice;"), "the conversation in view, else the new one's choice");
	const css = read("./app.css");
	assert.match(css, /\n\.left \{\s*display: flex;\s*flex-direction: column;\s*gap: var\(--space-2\);\s*min-width: 0;\s*min-height: 0;/);
	assert.match(css, /\n\.left > \.threads \{\s*flex: 1;/, "alone, it fills the column");
	assert.ok(app.includes('if ((was === "working" || was === "waiting") && event.status !== "working" && event.status !== "waiting") {'));
	assert.ok(app.includes("if (cli) setTurns((all) => ({ ...all, [cli]: (all[cli] ?? 0) + 1 }));"));
});

test("project tabs: the page reports its tab state from an effect when it changes, never from a timer or a frame", () => {
	const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
	const effect = app.match(/useEffect\(\(\) => \{\n\t\tconst said = JSON\.stringify\(report\);[\s\S]*?\n\t\}, \[report\]\);/);
	assert.ok(effect, "the report is sent from an effect on the report");
	assert.match(effect[0], /window\.lokkit\.reportTab\(report\);/);
	assert.doesNotMatch(effect[0], /setInterval|setTimeout|requestAnimationFrame/);
	assert.equal(app.match(/reportTab\(/g)?.length, 1, "sent from that one place");
	assert.match(app, /const report = useMemo\(\(\) => tabReport\(sessions, needs, state\.builds, welcome, settings !== undefined\), \[sessions, needs, state\.builds, welcome, settings !== undefined\]\);/);
	assert.match(app, /onWelcome=\{setWelcome\}/);
});

test("Orders T13: the order line joins both blocks: solid ground (the attention tint over solid) with Reduce transparency, and a still icon with reduced motion", () => {
	const css = read("./app.css").replace(/\/\*[\s\S]*?\*\//g, "");
	/** One `@media` block's body, by its braces. */
	const block = (query: string) => {
		const start = css.indexOf(`@media (${query}) {`);
		assert.ok(start >= 0, query);
		let depth = 0;
		for (let i = css.indexOf("{", start); i < css.length; i++) {
			if (css[i] === "{") depth++;
			else if (css[i] === "}" && --depth === 0) return css.slice(start, i);
		}
		assert.fail(`${query} is closed`);
	};
	const solid = block("prefers-reduced-transparency: reduce");
	assert.match(solid, /\.order-line \{\s*background: var\(--surface-solid\);\s*\}/);
	assert.match(solid, /\.order-line\[data-attention\] \{\s*background: linear-gradient\(var\(--attention-tint\), var\(--attention-tint\)\), var\(--surface-solid\);\s*\}/);
	assert.match(block("prefers-reduced-motion: reduce"), /\.order-line\[data-phase="checks"\] > \.icon \{\s*animation: none;\s*\}/);
	// The only motion is the turning icon in checks, as strip.css's tab-spin.
	assert.match(css, /@keyframes order-spin \{\s*to \{\s*transform: rotate\(360deg\);\s*\}\s*\}/);
	assert.match(read("./strip.css"), /@keyframes tab-spin \{\s*to \{\s*transform: rotate\(360deg\);\s*\}\s*\}/);
});

test("Orders T14: the window's header and the rows say the order's word; a row's order line is the one workItems matched; the Plans pane says the same", () => {
	const work = read("./Work.tsx");
	assert.ok(work.includes("return `${buildWords(item.state, item.order?.phase)} · ${item.done}/${item.total}`;"), "the row's words");
	const worker = app.slice(app.indexOf("function renderWorker("), app.indexOf("// Every agent was checked and none is ready."));
	assert.equal(worker.match(/state: item \? workStateWords\(item\)/g)?.length, 2, "both headers: the row's own words");
	assert.ok(app.includes("const orderFor = (orders: readonly OrderView[], item: WorkItem): OrderView | undefined => (item.order ? orders.find((o) => o.id === item.order!.id) : undefined);"));
	const plans = read("./PlansPane.tsx");
	assert.equal(plans.match(/planStatus\(plan, withOrder\(/g)?.length, 2, "the row and the plan's page");
	assert.doesNotMatch(plans, /planStatus\(plan, (build|buildOf\(builds, plan\)),/);
});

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

test("the plan-change buttons, Read revision, docs setup and MCP servers reach their actions", () => {
	for (const call of [
		"window.lokkit.approveRevision(build.id, planId)",
		"window.lokkit.dismissPlanChange(build.id)",
		"window.lokkit.initDocs()",
		'case "docs-init": return void initDocs();',
		'case "mcp-servers": return current.current.project ? void openMcpServers() : setError("Open a project first, then choose its MCP servers.");',
		"window.lokkit.getMcpServers()",
		"window.lokkit.setMcpAllowlist(names)",
		"setShowPlan({ plan: planId, at: Date.now() });",
	]) assert.ok(app.includes(call), call);
});

test("M7: each panel is a Transcript over a Composer, fed by its session's own events, and keeps them while hidden", () => {
	assert.ok(!/terminalSize|onData|screenReader|fitAddon/.test(panel + app), "no terminal left in the panel or the app");
	assert.ok(panel.includes("<Transcript rows={rows}") && panel.includes("<Composer agent={label}"));
	// Activating a panel focuses its Composer; inactive panels are hidden, not unmounted.
	assert.ok(panel.includes("if (active) composer.current?.focus();"));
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

test("M7 task 13: Switch to Plan shows in Discuss for both agents, and the page asks only for a running Discuss session", () => {
	assert.ok(panel.includes('{session.mode === "discuss" && ('));
	assert.ok(!/session\.cli === "claude"/.test(panel + app), "no agent is singled out");
	assert.ok(app.includes('if (!session?.id || session.mode !== "discuss" || !isRunning(session.status)) return undefined;'));
	assert.ok(app.includes("if (switching.current.has(key)) return undefined;"), "refused while a switch is under way");
});

test("M9b T4: Session → Switch to Plan is enabled only for a running Discuss session with an id; the page sends it when it changes", async () => {
	await import("./render.ts");
	const { menuSwitchToPlan } = await import("./App.tsx");
	const statuses = ["starting", "idle", "working", "waiting", "exited", "switching", "error"] as const;
	for (const mode of ["discuss", "plan", "code", "home", "build"] as const) {
		for (const status of statuses) {
			const running = status === "idle" || status === "working" || status === "waiting";
			assert.equal(menuSwitchToPlan({ id: "s-1", mode, status }), mode === "discuss" && running, `${mode} ${status}`);
		}
	}
	assert.equal(menuSwitchToPlan({ id: null, mode: "discuss", status: "idle" }), false, "not started yet");
	assert.equal(menuSwitchToPlan(undefined), false, "nothing selected, or a past thread");
	assert.ok(app.includes("useEffect(() => window.lokkit.setMenuContext(canSwitch), [canSwitch]);"));
});

/** The body of the first app.css rule whose selector list is exactly `selector`. */
function rule(selector: string): string {
	const css = read("./app.css").replace(/\/\*[\s\S]*?\*\//g, "");
	const match = css.match(new RegExp(`(?:^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
	assert.ok(match, `app.css has a rule for ${selector}`);
	return match[1]!;
}

test("every thread row shows its mode in words, titled rows too, outside the part that shortens", () => {
	const list = read("./ThreadList.tsx");
	assert.ok(list.includes('<span className={thread.title === undefined ? "thread-label thread-cli" : "thread-label"}>{thread.title ?? CLI_LABELS[thread.cli]}</span>'), "the title or CLI name is the label; an untitled row's is marked as the CLI");
	assert.ok(list.includes('<span className="thread-mode"> · <span className="mode-word">{MODE_LABELS[thread.mode]}</span></span>'), "the mode word sits in its own element");
	assert.match(rule(".thread-mode,\n.thread-progress"), /flex: none;[\s\S]*white-space: pre;/, "which never shrinks, nor does a Build's progress and state on line 2");
});

test("M5F1: a Build row's progress and state sit on line 2, before the counts, and only the title is cut", () => {
	const list = read("./ThreadList.tsx");
	const line = list.slice(list.indexOf('<span className="thread-line">'), list.indexOf("</span>\n\t\t\t\t\t\t\t\t\t{thread.build ? ("));
	assert.ok(line.length > 0 && !line.includes("thread-progress"), "line 1 holds no progress");
	const sub = list.slice(list.indexOf('<span className="thread-sub">'));
	assert.ok(sub.indexOf('className="thread-progress"') < sub.indexOf('className="thread-counts"'), "line 2: progress, then the counts");
	assert.ok(sub.includes('<span className="visually-hidden"> · </span>{`${thread.build.done}/${thread.build.total}`}{state}'), "the name's words are as before");
	assert.ok(sub.includes('<span aria-hidden="true">· </span>{counts}'), "the separator before the counts isn't in the name");
	assert.match(rule(".thread-sub"), /flex-wrap: wrap;/, "line 2 wraps rather than cutting the state");
	const label = rule(".thread-label");
	assert.match(label, /flex: 0 1 auto;/);
	const min = label.match(/min-width: ([^;]+);/)?.[1];
	assert.ok(min && min !== "0", "the title keeps a minimum width beside the chip");
});

test("a thread row gives up width in order: date and state first, then a title, never the CLI name or the mode", () => {
	// Flex shares a shortfall between shrinkable items by base size, so the order rests on these, not on weights.
	assert.match(rule(".thread-rest"), /flex: 1 1 0;[\s\S]*width: 0;/, "the date and state count for nothing and take only the width left over");
	assert.match(rule(".thread-label"), /^\s*flex: 0 1 auto;\s*min-width: 4em;\s*$/, "a title never grows, and shortens only by what the row lacks once the date and state are gone");
	assert.match(rule(".thread-cli"), /^\s*flex: none;\s*$/, "an untitled row's CLI name never shortens");
	assert.doesNotMatch(read("./app.css"), /flex-shrink/, "no shrink weights decide the order");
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
	const narrowest = px("--size-sidebar") + 320 + px("--size-pane");
	assert.ok(narrowest > 0 && narrowest <= windowOptions("/lokkit/preload.js").minWidth!, `${narrowest} px of columns in a ${windowOptions("/lokkit/preload.js").minWidth} px window`);
});

test("the panel header shows the CLI and mode in full: only the limits shorten, and the state wraps first", () => {
	for (const who of [
		'<span className="panel-who">{label}{session.version ? ` ${session.version}` : ""} · <span className="mode-word">{MODE_LABELS[session.mode]}</span></span>',
		'<span className="panel-who">{CLI_LABELS[thread.cli]} · <span className="mode-word">{MODE_LABELS[thread.mode]}</span></span>',
	]) assert.ok(panel.includes(who), who);
	assert.equal(panel.split('<span className="panel-limits">').length - 1, 2, "both headers put the limits in their own element");
	const what = rule(".panel-header > .panel-what");
	assert.match(what, /min-width: auto;/, "its narrowest is its content's narrowest");
	assert.match(what, /overflow: visible;/, "clipping would let it shrink past the mode word");
	assert.match(rule(".panel-who"), /flex: none;/);
	assert.match(rule(".panel-limits"), /width: 0;[\s\S]*min-width: 0;[\s\S]*text-overflow: ellipsis;/, "the limits add nothing to the narrowest width and end in an ellipsis");
	assert.match(rule(".panel-state"), /flex: none;[\s\S]*flex-wrap: wrap;[\s\S]*max-width: 100%;/);
	assert.match(rule(".panel-header"), /flex-wrap: wrap;/);
});

test("the cap: Approve Build is disabled while capped, described by the reason, which shows only when capped", () => {
	const pane = read("./PlansPane.tsx");
	assert.ok(pane.includes("approveError={error} buildCap={state.buildCap}\n"), "the reason comes from main's state; the window never counts");
	// M9b: in ApproveBuild, whose id is its own (useId), so the Plans pane's and Home's cards never share one.
	assert.ok(pane.includes("const off = approving !== undefined || buildCap !== undefined;"));
	assert.ok(pane.includes("disabled={off || plan.taskCount === 0 || cli === undefined}"), "disabled while capped, natively");
	assert.ok(pane.includes("aria-describedby={capped ? `${ids}-cap` : undefined}"), "the reason is the button's description");
	assert.ok(pane.includes("{capped && <p id={`${ids}-cap`} className=\"muted plan-cap\">{buildCap}</p>}"), "visible text, rendered only when capped");
	assert.ok(pane.includes('const approvable = plan.status === "draft" && !revisionFor && onApprove !== undefined;'), "only where Approve Build shows");
	assert.match(rule(".plan-cap"), /font-size: var\(--text-sm\);/);
});

test("M7 task 12: the signed-out panel offers Sign in…, shows the login's lines as text, and falls back to Terminal and Check again", async () => {
	const { render } = await import("./render.ts");
	const { SessionPanel } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const session = { key: "s1", id: null, cli: "claude" as const, mode: "discuss" as const, status: "error" as const, error: "Not signed in to Claude Code.", signedOut: true };
	const props = { session, label: "Claude Code · Discuss", active: true, rows: [], onSend: noop, onStop: noop, onAnswer: noop, onSwitchToPlan: noop, onSignIn: noop, onCheckSignIn: noop };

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
	// App: a signed-in CLI's waiting tabs start again in place, and the login's lines reach only a login under way.
	assert.ok(app.includes("void launchInto(tab.key, cli, tab.mode);"));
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
		render(SessionPanel, { session, label: bad, active: true, rows, hidden: 2, sendError: bad, questionErrors: { q1: bad }, onSend: noop, onStop: noop, onAnswer: noop, onSwitchToPlan: noop, onSignIn: noop, onCheckSignIn: noop }),
		render(SessionPanel, { session: { ...session, id: null, status: "error" as const, signedOut: true }, label: bad, active: true, rows: [], login: { busy: true, lines: [bad] },
			onSend: noop, onStop: noop, onAnswer: noop, onSwitchToPlan: noop, onSignIn: noop, onCheckSignIn: noop }),
	].join("\n");
	assert.doesNotMatch(html, /<(a|img|script|iframe|b)\b/i, "no element from agent text");
	assert.doesNotMatch(html, /\s(href|src|onerror)="/, "no link, image or handler attribute");
	assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/, "the markup shows as text");
	// The tool's output only renders once expanded; it is a pre's text child, never markup.
	assert.ok(read("./Chat.tsx").includes('{open && <pre className="chat-code">{output || "No output."}</pre>}'));
});

test("M8b T6: SessionPicker shows the saved model and effort, its loading, empty and disabled states, and a Build's choice as text", async () => {
	const { render } = await import("./render.ts");
	const { SessionPanel, SessionPicker } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const models = [{ id: "opus", label: "Opus 5.5", efforts: ["low", "high"] }, { id: "haiku", label: "Haiku 4.5", efforts: [] }];

	// With effort levels: both selects, each with a visible label, on the saved choice.
	const both = render(SessionPicker, { models, model: "opus", effort: "high", disabled: false, onChange: noop });
	assert.match(both, /<label class="picker"><span class="picker-label">Model<\/span><select class="picker-select"><option value="opus" selected="">Opus 5.5<\/option><option value="haiku">Haiku 4\.5<\/option><\/select><\/label>/);
	assert.match(both, /<span class="picker-label">Effort<\/span><select class="picker-select"><option value="low">low<\/option><option value="high" selected="">high<\/option><\/select>/);
	// No effort saved: the model's default shows, and isn't a choice to send.
	assert.match(render(SessionPicker, { models, model: "opus", disabled: false, onChange: noop }), /<option value="" disabled="" selected="">Model default<\/option>/);
	// Without effort levels: no Effort select.
	assert.doesNotMatch(render(SessionPicker, { models, model: "haiku", disabled: false, onChange: noop }), /Effort/);
	// No choice saved: the agent's default, and no Effort select until a model is chosen.
	const unset = render(SessionPicker, { models, disabled: false, onChange: noop });
	assert.match(unset, /<select class="picker-select"><option value="" disabled="" selected="">Agent default<\/option><option value="opus">/);
	assert.doesNotMatch(unset, /Effort/);
	// Loading: one disabled option until the agent reports its list. Empty: Agent default, disabled.
	assert.match(render(SessionPicker, { models: undefined, disabled: false, onChange: noop }), /<select class="picker-select" disabled=""><option value="" disabled="" selected="">Models…<\/option><\/select>/);
	assert.match(render(SessionPicker, { models: [], disabled: false, onChange: noop }), /<select class="picker-select" disabled=""><option value="" disabled="" selected="">Agent default<\/option><\/select>/);
	// Disabled while the agent works, with the reason as the title.
	assert.match(render(SessionPicker, { models, model: "opus", effort: "low", disabled: true, reason: "Wait for the turn to end.", onChange: noop }), /<select class="picker-select" disabled="" title="Wait for the turn to end\.">/);
	// Model labels are agent-written: text only (invariant 10).
	const hostile = render(SessionPicker, { models: [{ id: "x", label: "<img src=x onerror=alert(1)>", efforts: [] }], model: "x", disabled: false, onChange: noop });
	assert.match(hostile, /&lt;img src=x onerror=alert\(1\)&gt;/);
	assert.doesNotMatch(hostile, /<img/);

	// In the panel: before Switch to Plan while running; none once the session has ended; a Build shows text.
	const session = { key: "s1", id: "123e4567-e89b-42d3-a456-426614174000", cli: "claude" as const, mode: "discuss" as const, status: "idle" as const, models, model: "opus", effort: "high" };
	const props = { session, label: "Claude Code · Discuss", active: true, rows: [], onSend: noop, onStop: noop, onAnswer: noop, onSwitchToPlan: noop, onSetModel: noop, onSignIn: noop, onCheckSignIn: noop };
	const live = render(SessionPanel, props);
	assert.ok(live.indexOf("picker-select") < live.indexOf("Switch to Plan"));
	assert.match(render(SessionPanel, { ...props, session: { ...session, status: "working" as const } }), /<select class="picker-select" disabled="" title="Wait for the turn to end\.">/);
	assert.doesNotMatch(render(SessionPanel, { ...props, session: { ...session, status: "exited" as const } }), /picker/);
	const build = { id: "b-000000000001", done: 1, total: 3, ready: false, status: "active" as const };
	const building = render(SessionPanel, { ...props, session: { ...session, mode: "build" as const }, build });
	assert.doesNotMatch(building, /<select/);
	assert.match(building, /<span class="panel-choice"> · Opus 5\.5 · high<\/span>/);
	assert.doesNotMatch(render(SessionPanel, { ...props, session: { ...session, mode: "build" as const, model: undefined, effort: undefined }, build }), /panel-choice/, "the agent's default: nothing");
});

test("M8b T6: App sends a choice with setModel, announces what the server answered, and keeps the list for a tab that learns its id later", () => {
	for (const call of [
		"const result = await window.lokkit.setModel(id, model, effort);",
		"patch(key, { model: result.session.model, effort: result.session.effort, notice: said, noticeAt: Date.now() });",
		"patch(key, { notice: result.error, noticeAt: Date.now() });",
		"reported.current.set(id, models);",
		"models: reported.current.get(result.session.id), model: result.session.model, effort: result.session.effort,",
		"onSetModel={(key, model, effort) => void setModel(key, model, effort)}",
	]) assert.ok(app.includes(call), call);
	assert.ok(app.includes("const said = result.session.model !== session.model ? `Model: ${label}` : `Effort: ${result.session.effort ?? \"model default\"}`;"));
});

test("M8b T6: SessionPicker's selects are the small controls' size, at most 16ch, with the focus ring and existing tokens only", () => {
	const select = rule(".picker-select");
	for (const line of ["max-width: 16ch;", "height: var(--space-6);", "border: 1px solid var(--color-control-border);", "text-overflow: ellipsis;"]) assert.ok(select.includes(line), line);
	assert.match(rule(".picker-select:focus-visible"), /outline: 2px solid var\(--color-focus\);\s*outline-offset: 2px;/);
	assert.match(rule(".picker-label"), /font-size: var\(--text-xs\);\s*color: var\(--color-text-muted\);/);
	assert.doesNotMatch(`${select}${rule(".picker")}${rule(".picker-label")}`, /#[0-9a-f]{3,6}\b/i, "no colour outside tokens.css");
	assert.ok(!panel.includes("style="), "no style attribute");
});

test("M8c T7: the planner's suggestion prefills the Build selects and shows one line with Lokkit's label; a stale one prefills nothing", async () => {
	const { render: draw } = await import("./render.ts");
	const { PlanDetail } = await import("./PlansPane.tsx");
	const noop = () => {};
	const render = (props: object) => draw(PlanDetail, props as never);
	const plan = { id: "p-0123456789ab", thread: "t1", title: "Plan", status: "draft" as const, sha256: "a".repeat(64), bytes: 10, taskCount: 1, createdAt: "2026-12-16T00:00:00.000Z" };
	const models = { codex: [{ id: "gpt-a", label: "GPT A", efforts: [] }, { id: "gpt-b", label: "GPT B", efforts: ["medium", "high"] }] };
	const props = { plans: [plan], builds: [], threadName: () => "Codex · Plan", onOpen: noop, onClear: async () => undefined, onRestore: async () => undefined, onApprove: noop, agent: "codex" as const, models };
	const asked = (extra: object) => ({ ...props, plan: { ...plan, buildRequest: { cli: "codex", at: "x", ...extra } } });

	const shown = render(asked({ model: "gpt-b", effort: "high" }));
	assert.match(shown, /<option value="gpt-b" selected="">GPT B<\/option>/);
	assert.match(shown, /<option value="high" selected="">high<\/option>/);
	assert.match(shown, /<p class="muted plan-choice-note">Suggested by the planner: GPT B · high<\/p>/);
	// A model without an effort, and an effort the model no longer offers: the model only.
	assert.match(render(asked({ model: "gpt-b" })), /Suggested by the planner: GPT B<\/p>/);
	assert.match(render(asked({ model: "gpt-b", effort: "xhigh" })), /Suggested by the planner: GPT B<\/p>/);
	// No longer in the list, or no list: nothing prefilled, no line.
	for (const stale of [render(asked({ model: "gpt-z", effort: "high" })), render({ ...asked({ model: "gpt-b" }), models: {} })]) {
		assert.doesNotMatch(stale, /Suggested by the planner/);
		assert.doesNotMatch(stale, /selected="">GPT/);
	}
	// No suggestion: as M8b.
	assert.doesNotMatch(render(asked({})), /Suggested by the planner/);
	assert.match(render(asked({})), /<option value="" selected="">Agent default<\/option>/);
	// The user's own pick replaces the prefill and the line stays: the choice is held apart from the suggestion.
	const pane = read("./PlansPane.tsx");
	assert.ok(pane.includes("const current = choice ?? (suggested ?"));
	assert.ok(pane.includes("{suggested && <p className=\"muted plan-choice-note\">Suggested by the planner: {suggested.label}"));
});

test("M8b T8: beside Approve Build, Build model and Build effort selects from the plan's agent's saved list, Agent default first", async () => {
	const { render } = await import("./render.ts");
	const { PlanDetail } = await import("./PlansPane.tsx");
	const noop = () => {};
	const plan = { id: "p-0123456789ab", thread: "t1", title: "Add the picker", status: "draft" as const, sha256: "a".repeat(64), bytes: 10, taskCount: 2, createdAt: "2026-12-15T00:00:00.000Z" };
	const models = { codex: [{ id: "gpt-b", label: "GPT B", efforts: ["medium", "high"] }] };
	const props = { plan, plans: [plan], builds: [], threadName: () => "Codex · Plan", onOpen: noop, onClear: async () => undefined, onRestore: async () => undefined, onApprove: noop, agent: "codex" as const, models };

	const listed = render(PlanDetail, props);
	// M9b: the Agent select first, on the plan's agent.
	assert.match(listed, /<div class="plan-choice"><label class="picker"><span class="picker-label">Agent<\/span><select class="picker-select"><option value="codex" selected="">Codex<\/option><\/select><\/label><label class="picker"><span class="picker-label">Build model<\/span><select class="picker-select"><option value="" selected="">Agent default<\/option><option value="gpt-b">GPT B<\/option><\/select><\/label><\/div>/);
	assert.ok(listed.indexOf("plan-choice") < listed.indexOf("Approve Build"), "the selects come before the button");
	assert.doesNotMatch(listed, /Build effort/, "no effort until a model with levels is chosen");
	// No saved list for the plan's agent: Agent default only, disabled, and the muted line.
	const none = render(PlanDetail, { ...props, agent: "claude" as const });
	assert.match(none, /<span class="picker-label">Build model<\/span><select class="picker-select" disabled=""><option value="" selected="">Agent default<\/option><\/select>/);
	assert.match(none, /<p class="muted plan-choice-note">Start a Claude Code session once to list its models\.<\/p>/);
	// Disabled while approving and at the Build cap, as Approve Build is.
	assert.match(render(PlanDetail, { ...props, approving: plan.id }), /<select class="picker-select" disabled="">/);
	assert.match(render(PlanDetail, { ...props, buildCap: "Three Builds are open." }), /<select class="picker-select" disabled="">/);
	// A revision for a Build, a plan already built, and no Approve: no selects.
	assert.doesNotMatch(render(PlanDetail, { ...props, plan: { ...plan, status: "active" as const } }), /plan-choice/);
	assert.doesNotMatch(render(PlanDetail, { ...props, onApprove: undefined }), /plan-choice/);

	// The picker with defaults: Agent default and Model default are choices, and the Effort select shows the model's levels.
	const { SessionPicker } = await import("./SessionPanel.tsx");
	const chosen = render(SessionPicker, { models: models.codex, model: "gpt-b", labels: ["Build model", "Build effort"] as const, defaults: true, disabled: false, onChange: noop });
	assert.match(chosen, /<option value="">Agent default<\/option><option value="gpt-b" selected="">GPT B<\/option>/);
	assert.match(chosen, /<span class="picker-label">Build effort<\/span><select class="picker-select"><option value="" selected="">Model default<\/option><option value="medium">medium<\/option><option value="high">high<\/option><\/select>/);

	// The choice goes with the approval, and App passes it on.
	const pane = read("./PlansPane.tsx");
	assert.ok(pane.includes("onClick={() => onApprove(plan.id, send)}"));
	assert.ok(pane.includes("agent={plan.buildRequest?.cli ?? state.threads.find((t) => t.id === plan.thread)?.cli} models={state.models}"));
	assert.ok(app.includes("const result = await window.lokkit.approveBuild(planId, choice);"));
	assert.match(rule(".plan-choice"), /flex-wrap: wrap;/);
});

test("M9b T6: ApproveBuild's Agent select: signed-in agents plus the requested one, starting on the request; each state", async () => {
	const { render } = await import("./render.ts");
	const { ApproveBuild, PlanDetail } = await import("./PlansPane.tsx");
	const noop = () => {};
	const plan = { id: "p-0123456789ab", thread: "t1", title: "Add the picker", status: "draft" as const, sha256: "a".repeat(64), bytes: 10, taskCount: 2, createdAt: "2026-12-15T00:00:00.000Z" };
	const models = { codex: [{ id: "gpt-b", label: "GPT B", efforts: ["high"] }], claude: [{ id: "opus", label: "Opus", efforts: [] }] };
	const props = { plan: { ...plan, buildRequest: { cli: "codex" as const, at: "x", model: "gpt-b", effort: "high" } }, agent: "codex" as const, models, connected: ["claude"] as const, onApprove: noop };
	const agentSelect = (html: string) => html.slice(html.indexOf("<span class=\"picker-label\">Agent</span>"), html.indexOf("</select>", html.indexOf("picker-label\">Agent")) + 9);

	// Default: Claude Code signed in, Codex requested: both, Lokkit's labels, on the request, with its suggestion.
	const shown = render(ApproveBuild, props);
	assert.equal(agentSelect(shown), '<span class="picker-label">Agent</span><select class="picker-select"><option value="claude">Claude Code</option><option value="codex" selected="">Codex</option></select>');
	assert.match(shown, /<option value="gpt-b" selected="">GPT B<\/option>/);
	assert.match(shown, /Suggested by the planner: GPT B · high/);
	assert.match(shown, /<button type="button" class="button button-small" aria-busy="false">Approve Build<\/button>/);
	// No request: the planner's own agent; none of either: the first signed in.
	assert.match(agentSelect(render(ApproveBuild, { ...props, plan, agent: "claude" as const, connected: [] })), /<option value="claude" selected="">Claude Code<\/option><\/select>$/);
	assert.match(agentSelect(render(ApproveBuild, { ...props, plan, agent: undefined, connected: ["codex"] as const })), /<option value="codex" selected="">Codex<\/option><\/select>$/);
	// Empty: no agent at all: a disabled select saying so, and Approve Build off.
	const nobody = render(ApproveBuild, { ...props, plan, agent: undefined, connected: [] });
	assert.match(nobody, /<select class="picker-select" disabled=""><option value="" disabled="" selected="">No agent signed in<\/option><\/select>/);
	assert.match(nobody, /<button type="button" class="button button-small" disabled="" aria-busy="false">Approve Build<\/button>/);
	// Empty list for the agent: Agent default alone and the note.
	assert.match(render(ApproveBuild, { ...props, models: {} }), /Start a Codex session once to list its models\./);
	// Loading: Starting… and aria-busy; every select off.
	const starting = render(ApproveBuild, { ...props, approving: plan.id });
	assert.match(starting, /<button type="button" class="button button-small" disabled="" aria-busy="true">Starting…<\/button>/);
	assert.equal((starting.match(/<select class="picker-select" disabled="">/g) ?? []).length, 3);
	// Capped: the reason as visible text, the button's description, with an id of its own.
	const capped = render(ApproveBuild, { ...props, buildCap: "Three Builds are open." });
	const described = capped.match(/aria-describedby="([^"]+)"/)![1]!;
	assert.match(capped, new RegExp(`<p id="${described.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" class="muted plan-cap">Three Builds are open\\.</p>`));
	// No tasks: off, with its title.
	assert.match(render(ApproveBuild, { ...props, plan: { ...props.plan, taskCount: 0 } }), /<button type="button" class="button button-small" disabled="" aria-busy="false" title="This plan has no tasks to build\.">Approve Build/);
	// Error: the refusal as an alert.
	assert.match(render(ApproveBuild, { ...props, error: "That model isn't in Codex's list." }), /<p class="error" role="alert">That model isn&#x27;t in Codex&#x27;s list\.<\/p>/);
	// The Plans pane draws it with Clear on its line, and passes the signed-in agents.
	const detail = render(PlanDetail, { ...props, plans: [props.plan], builds: [], threadName: () => "Codex · Plan", onOpen: noop, onClear: async () => undefined, onRestore: async () => undefined });
	assert.match(detail, /Approve Build<\/button><button type="button" class="button button-small" aria-busy="false">Clear<\/button><\/p>/);
	assert.match(detail, /<option value="claude">Claude Code<\/option>/);
	const pane = read("./PlansPane.tsx");
	assert.ok(pane.includes("models={state.models} connected={connected} />"));
	assert.ok(app.includes("onApprove={(planId, choice) => void approveBuild(planId, choice)} busy={approving} error={approveError?.text} connected={connected}"));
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

test("M8b T13: Switch… is last in the header: with Switch to Plan in Discuss, alone in Plan and Code, and absent in a Build; Code draws as the other modes", async () => {
	const { render } = await import("./render.ts");
	const { SessionPanel } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const base = { key: "s1", id: "11111111-1111-4111-8111-111111111111", cli: "claude" as const, status: "idle" as const, models: [] };
	const props = (session: object, extra: object = {}) => ({ session: { ...base, mode: "discuss" as const, ...session }, label: "x", active: true, rows: [], onSend: noop, onStop: noop, onAnswer: noop,
		onSwitchToPlan: noop, onSwitchMenu: noop, onSetModel: noop, onSignIn: noop, onCheckSignIn: noop, ...extra });
	const SWITCH = '<button type="button" class="button button-small" aria-haspopup="menu" aria-busy="false">Switch…</button>';

	const discuss = render(SessionPanel, props({}));
	assert.ok(discuss.includes(">Switch to Plan</button>") && discuss.includes(SWITCH));
	assert.ok(discuss.indexOf("Switch to Plan") < discuss.indexOf("Switch…"), "Switch… is last");
	assert.ok(discuss.indexOf(SWITCH) + SWITCH.length === discuss.indexOf("</span></div>"), "last in the button group");
	for (const mode of ["plan", "code"] as const) {
		const html = render(SessionPanel, props({ mode }));
		assert.ok(html.includes(SWITCH) && !html.includes("Switch to Plan"), mode);
	}
	const code = render(SessionPanel, props({ mode: "code" }));
	assert.match(code, /<main class="panel" data-mode="code"/);
	assert.match(code, /<span class="mode-word">Code<\/span><\/span><span class="panel-limits"> · full access: changes your checkout; you commit<\/span>/);
	assert.match(code, /chat-transcript chat-mode-code/);
	// Disabled unless idle; while switching it reads Switching… with aria-busy, and the status names the target.
	for (const status of ["starting", "working", "waiting"] as const) assert.match(render(SessionPanel, props({ status })), /aria-haspopup="menu" disabled="" aria-busy="false">Switch…/, status);
	const switching = render(SessionPanel, props({ status: "switching", switchingTo: "Codex" }));
	assert.match(switching, /aria-haspopup="menu" disabled="" aria-busy="true">Switching…<\/button>/);
	assert.match(switching, /<span class="panel-status" aria-live="polite"> · switching to Codex…<\/span>/);
	assert.match(switching, />Switch to Plan<\/button>/, "Switch to Plan isn't the one switching");
	// A refusal shows in the header status, and the session carries on.
	assert.ok(app.includes(": result.running ? { status: runningStatus(id), switchingTo: undefined, notice: result.error, noticeAt: Date.now() }"));
	// A Build has neither; nor has an ended or failed session.
	const build = { id: "b-0123456789ab", status: "active", done: 0, total: 2, ready: false };
	assert.doesNotMatch(render(SessionPanel, props({ mode: "build" }, { build })), /Switch/);
	for (const status of ["exited", "error"] as const) assert.doesNotMatch(render(SessionPanel, props({ status })), /Switch…/);

	// The wiring: the button asks main for the native menu; a choice comes back as a menu command and goes to switchSession.
	assert.ok(app.includes("window.lokkit.showSwitchMenu(session.cli, session.mode);"));
	assert.ok(app.includes('case "switch": return void (active && switchSession(active, command.cli ? { cli: command.cli } : { mode: "code" }));'));
	assert.ok(app.includes("const result = await window.lokkit.switchSession(id, target);"));
	assert.ok(app.includes('if ("cli" in target ? target.cli === session.cli : session.mode === "code") return undefined;'), "does nothing where it doesn't apply");
	assert.ok(app.includes("|| t.logged === true;"), "a thread with a log and no session id is resumable");
	for (const selector of ['.panel[data-mode="code"]', '.thread-item[data-mode="code"]']) {
		assert.match(rule(selector), /--mode-color: var\(--color-mode-code\);\s*--mode-tint: var\(--color-mode-code-tint\);/, selector);
	}
	assert.match(rule(".chat-mode-code .chat-user"), /border-left-color: var\(--color-mode-code\);/);
	// A Code row in the thread list: the row's mode attribute picks the colours, and its chip says Code.
	const { ThreadList } = await import("./ThreadList.tsx");
	const list = render(ThreadList, { threads: [{ id: "t1", cli: "codex", mode: "code", lastActiveAt: "2026-12-15T00:00:00.000Z", resumable: true, planCount: 0, noteCount: 0, live: "idle" }], onSelect: noop, onClose: noop, onRename: noop });
	assert.match(list, /data-mode="code"/);
	assert.match(list, /<span class="mode-word">Code<\/span>/);
});

test("M8b T13: the menus: File → New Session offers Code for each agent with no shortcut; the Session menu and the Switch… menu name the targets", async () => {
	const main = read("../main/main.ts");
	assert.ok(main.includes('{ label: "Claude Code · Code", cli: "claude", mode: "code" },') && main.includes('{ label: "Codex · Code", cli: "codex", mode: "code" },'));
	for (const item of ['{ label: "Switch to Code", click: toFocused({ type: "switch", mode: "code" }) },', '{ label: "Switch to Claude Code", click: toFocused({ type: "switch", cli: "claude" }) },', '{ label: "Switch to Codex", click: toFocused({ type: "switch", cli: "codex" }) },']) {
		assert.ok(main.includes(item), item);
	}
	assert.ok(main.includes('ipcMain.on("menu:switch", (event, payload: unknown) => {') && main.includes("const session = parseSwitchMenu(payload);"));
	const { switchMenuItems, parseSwitchMenu } = await import("../main/policy.ts");
	const labels = (cli: "claude" | "codex", mode: "discuss" | "plan" | "code" | "build") => switchMenuItems(cli, mode).map((i) => i.label);
	assert.deepEqual([labels("claude", "discuss"), labels("codex", "plan"), labels("claude", "code"), labels("codex", "build")], [["Code", "Codex"], ["Code", "Claude Code"], ["Codex"], []]);
	assert.deepEqual(switchMenuItems("claude", "plan").map((i) => i.command), [{ type: "switch", mode: "code" }, { type: "switch", cli: "codex" }]);
	assert.deepEqual(parseSwitchMenu({ cli: "codex", mode: "code" }), { cli: "codex", mode: "code" });
	for (const bad of [{ cli: "codex", mode: "build" }, { cli: "x", mode: "plan" }, { cli: "codex", mode: "plan", label: "Delete" }, null]) assert.equal(parseSwitchMenu(bad), null, JSON.stringify(bad));
});

test("a refused merge stays shown: the review reloads with the refusal, not over it (M8b live check, F1)", () => {
	assert.ok(app.includes("async function loadReview(buildId: string, refused?: string) {"));
	assert.ok(app.includes("patchReview(buildId, { open: true, loading: true, error: refused });"));
	assert.ok(app.includes("patchReview(buildId, result.ok ? { loading: false, review: result.review, error: refused } : { loading: false, error: result.error });"));
	assert.ok(app.includes('void loadReview(buildId, [result.error, ...(result.files ?? [])].join("\\n"));'));
	assert.ok(!app.includes("void loadReview(buildId);"), "no reload that clears a refusal");
});

test("M8c T8: a card's click is checked, then goes to the window's own handlers; success settles the cards; NewThread starts from this session", () => {
	const proposal = read("./Proposal.tsx");
	// The page checks every action twice before anything is sent: in the card, and in App.
	assert.ok(proposal.includes("const checked = proposalAction(event.params);\n\t\tif (!checked) return;"));
	assert.ok(app.includes("const action = proposalAction(raw);"));
	assert.ok(app.includes('if (!action || !session?.id || session.mode === "build") return;'));
	for (const call of [
		"result = await switchSession(key, { cli: action.cli,", "result = await switchToPlan(key);", 'result = await switchSession(key, { mode: "code" });',
		"result = await setModel(key, action.model, action.effort);", "result = await startSession(action.cli, action.mode, { from: id,",
	]) assert.ok(app.includes(call), call);
	// Each handler settles the session's cards only once the server said yes; Dismiss settles them locally, unlogged.
	assert.equal(app.match(/if \(result\.ok\) settleCards\(id\);/g)?.length, 3, "switchToPlan, switchSession and (M9a) the Plan handoff");
	assert.ok(app.includes("if (result?.ok) settleCards(id);"), "a card-started thread");
	assert.ok(app.includes("patch(key, { model: result.session.model, effort: result.session.effort, notice: said, noticeAt: Date.now() });\n\t\t\tsettleCards(id);"));
	assert.ok(app.includes("onDismissProposal={(_key, _cardId) => session.id && settleCards(session.id)}"));
	assert.doesNotMatch(proposal, /window\.lokkit/, "the card sends nothing itself");
	// No style attribute, no raw HTML, no colour outside tokens.css; zod's eval test is off before anything loads.
	assert.doesNotMatch(proposal, /style=|style:/);
	const css = [".chat-proposal", ".chat-proposal-label", ".chat-proposal-reason", ".chat-proposal-actions", ".chat-proposal-note", ".chat-proposal-error"].map(rule).join("\n");
	assert.doesNotMatch(css, /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i);
	assert.match(rule(".chat-proposal"), /max-width: 88ch;/);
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
	// The selects offer the agents signed in, and the planner default from the project's state.
	assert.ok(app.includes("connected={connected} {...(state.defaults?.planner ? { plannerDefault: state.defaults.planner } : {})}"));
	assert.ok(app.includes("window.lokkit.authStatus(cli).then((status) => connect(cli, status.signedIn)"));
	assert.ok(app.includes("connect(cli, true);"), "a sign-in adds the agent");
	assert.doesNotMatch(proposal, /window\.lokkit/, "the card sends nothing itself");
	assert.doesNotMatch(proposal, /style=|style:|dangerouslySetInnerHTML/);
	const css = [".chat-handoff-fields", ".chat-handoff-field"].map(rule).join("\n");
	assert.doesNotMatch(css, /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i);
	assert.match(rule(".chat-handoff-fields"), /flex-wrap: wrap;/);
});

// --- M9a: Home in the window -------------------------------------------------------------------------

test("M9a T9: the live Home row is always first; every other row keeps its order, and a past or ended Home is ordinary", async () => {
	const { threadRows } = await import("./App.tsx");
	const { EMPTY_PROJECT_STATE } = await import("../main/policy.ts");
	const at = (n: number) => `2026-12-1${n}T00:00:00.000Z`;
	const tab = (key: string, mode: "home" | "plan" | "discuss", status: SessionStatusT) => ({ key, id: `id-${key}`, cli: "claude" as const, mode, status });
	const started = new Map([["a", at(1)], ["h", at(2)], ["b", at(3)]]);
	const state = {
		...EMPTY_PROJECT_STATE,
		threads: [
			{ id: "past-home", cli: "codex" as const, mode: "home" as const, createdAt: at(1), lastActiveAt: at(1), claudeSessionId: undefined },
			{ id: "past-plan", cli: "codex" as const, mode: "plan" as const, createdAt: at(2), lastActiveAt: at(2) },
		],
	};
	const ids = (sessions: ReturnType<typeof tab>[]) => threadRows(sessions, state as never, started).map((r) => r.id);
	assert.deepEqual(ids([tab("a", "plan", "idle"), tab("h", "home", "working"), tab("b", "discuss", "idle")]), ["h", "a", "b", "past-plan", "past-home"]);
	assert.deepEqual(ids([tab("a", "plan", "idle"), tab("h", "home", "starting")]), ["h", "a", "past-plan", "past-home"], "a starting Home too");
	// An ended Home tab isn't pinned: it keeps its place.
	assert.deepEqual(ids([tab("a", "plan", "idle"), tab("h", "home", "exited")]), ["a", "h", "past-plan", "past-home"]);
});
type SessionStatusT = "starting" | "idle" | "working" | "waiting" | "switching" | "exited" | "error";

test("M9a T9: StartHome: the title, one button per agent, the pending start, and the refusal under the buttons", async () => {
	const { render } = await import("./render.ts");
	const { StartHome } = await import("./SessionPanel.tsx");
	const noop = () => {};
	const idle = render(StartHome, { onStart: noop });
	assert.equal(idle, '<section class="start-home" aria-labelledby="start-home-title"><h2 class="start-home-title" id="start-home-title">Start Home with</h2><div class="start-home-actions"><button type="button" class="button">Claude Code</button><button type="button" class="button">Codex</button></div></section>');
	const pending = render(StartHome, { starting: "codex", onStart: noop });
	assert.match(pending, /<button type="button" class="button" disabled="">Claude Code<\/button><button type="button" class="button" disabled="" aria-busy="true">Starting Home…<\/button>/);
	assert.match(render(StartHome, { error: "Home is already open in this project.", onStart: noop }), /<\/div><p class="start-home-error" role="alert">Home is already open in this project\.<\/p><\/section>$/);
	for (const selector of [".start-home", ".start-home-title", ".start-home-actions", ".start-home-error"]) assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i, selector);
	assert.match(rule(".start-home-title"), /font-size: var\(--text-lg\);\s*font-weight: 600;/);
	assert.match(rule(".start-home-actions"), /flex-wrap: wrap;/);
});

test("M9a T9: the window starts a fresh Home on open with the Home default when its agent is signed in, else shows StartHome; no New thread button", () => {
	const list = read("./ThreadList.tsx");
	assert.doesNotMatch(list + app, /onNew|thread-new|New thread|showNewSessionMenu/);
	assert.ok(list.includes('<p className="muted threads-empty">No threads yet.</p>'));
	assert.ok(list.includes('document.querySelector<HTMLElement>(".start-home-actions .button")'), "F6 lands on the first Start Home button");
	// Once per project open, from the state's Home default, after its agent's own status says signed in; never awaited by a render.
	assert.ok(app.includes("if (opened && homeTried.current !== opened) {"));
	assert.ok(app.includes("if (home) void window.lokkit.authStatus(home.cli).then((status) => status.signedIn && void startHome(home.cli), () => {});"));
	// StartHome shows with nothing selected and no Home alive, where the old empty line was.
	assert.ok(app.includes("{!activeRow && !sessions.some(homeAlive) && <StartHome starting={homeStart.starting} error={homeStart.error} onStart={(cli) => void startHome(cli, true)}\n"));
	assert.doesNotMatch(app, /Start a session: File → New Session/);
	// One Home at a time from this window; the default's model only for the default's agent; signed out keeps the tab for its sign-in panel.
	assert.ok(app.includes("if (!current.current.project || homeStarting.current || current.current.sessions.some(homeAlive)) return;"));
	assert.ok(app.includes("const choice = saved?.cli === cli && saved.model !== undefined ?"));
	assert.ok(app.includes("} else if (result.signedOut) {"));
	assert.ok(app.includes("setSaid(`Home started with ${CLI_LABELS[cli]}.`);"));
	assert.ok(app.includes('<p className="visually-hidden" role="status">{said}</p>'));
});

test("M9a T9: a planner Home opened joins the list without focus; a past Home replaces a message-less live Home, and one with messages is the server's to refuse", () => {
	assert.ok(app.includes("window.lokkit.onOpened((session) => opened.current(session)),"));
	assert.ok(app.includes("if (!current.current.sessions.some((s) => s.id === session.id)) addSession(session, false, true);"), "not selected; its first message loads from the log");
	assert.ok(app.includes('if (current.current.state.threads.find((t) => t.id === id)?.mode === "home") {'));
	assert.ok(app.includes("const fresh = current.current.sessions.find((s) => homeAlive(s) && !current.current.state.threads.some((t) => t.id === s.id));\n\t\t\tif (fresh) await closeSession(fresh.key);"));
	// Home's rows and panel take Home's colours, as the other modes.
	for (const selector of ['.panel[data-mode="home"]', '.thread-item[data-mode="home"]']) {
		assert.match(rule(selector), /--mode-color: var\(--color-mode-home\);\s*--mode-tint: var\(--color-mode-home-tint\);/, selector);
	}
	assert.match(rule(".chat-mode-home .chat-user"), /border-left-color: var\(--color-mode-home\);/);
});

test("M9a T10: the Defaults dialog: two fieldsets of Agent, Model and Effort with Lokkit's labels; Not set; not signed in; Save until changed; no confirmation", async () => {
	const { render } = await import("./render.ts");
	const { DefaultsDialog } = await import("./DefaultsDialog.tsx");
	const noop = () => {};
	const lists = { codex: [{ id: "gpt-6", label: "GPT-6", efforts: ["low", "high"] }], claude: [{ id: "opus", label: "Opus", efforts: [] }] };
	const html = render(DefaultsDialog, { open: false, defaults: { planner: { cli: "codex", model: "gpt-6", effort: "high" } }, lists, connected: ["codex"], onSave: async () => undefined, onClose: noop });
	assert.match(html, /^<dialog class="dialog" aria-labelledby="([^"]+)"><form class="dialog-form"><h2 id="\1" class="dialog-title">Defaults<\/h2>/);
	assert.deepEqual([...html.matchAll(/<legend class="defaults-legend">(\w+)<\/legend>/g)].map((m) => m[1]), ["Home", "Planner"]);
	assert.equal([...html.matchAll(/<label class="picker-label" for="([^"]+)">(?:Agent|Model|Effort)<\/label><select id="\1" class="picker-select"/g)].length, 6);
	const [home, planner] = html.split('<fieldset class="defaults-row"').slice(1);
	// Home has no default: Not set, and its Model and Effort disabled. An agent not signed in is still listed, marked.
	assert.match(home!, /<option value="" selected="">Not set<\/option><option value="claude">Claude Code \(not signed in\)<\/option><option value="codex">Codex<\/option>/);
	assert.equal([...home!.matchAll(/class="picker-select" disabled="">/g)].length, 2);
	// Planner: the saved choice selected, with Lokkit's labels.
	assert.match(planner!, /<option value="codex" selected="">Codex<\/option>/);
	assert.match(planner!, /<option value="">Default model<\/option><option value="gpt-6" selected="">GPT-6<\/option>/);
	assert.match(planner!, /<option value="">Default effort<\/option><option value="low">low<\/option><option value="high" selected="">high<\/option>/);
	assert.match(html, /Home starts with these when the project opens\. A planner uses them unless you pick others on the card\. Choosing on the card also updates Planner\./);
	assert.match(html, /<button type="button" class="button button-small">Cancel<\/button><button type="submit" class="button button-small" disabled="" aria-busy="false">Save<\/button>/);
	const source = read("./DefaultsDialog.tsx");
	assert.ok(source.includes('{saving ? "Saving…" : "Save"}') && source.includes("aria-busy={saving || undefined}"));
	assert.ok(source.includes('{error && <p className="error defaults-error" role="alert">{error}</p>}'));
	assert.doesNotMatch(source, /confirm\(|style=|dangerouslySetInnerHTML|window\.lokkit/);
	// App: File → Defaults… opens it; Save goes through defaults:set; StartHome's click makes its agent the Home default.
	assert.ok(read("../main/main.ts").includes('{ label: "Defaults…", click: toFocused({ type: "defaults" }) },'));
	assert.ok(app.includes('case "defaults": return current.current.project ? setDefaultsOpen(true) :'));
	assert.ok(app.includes("const result = await window.lokkit.setDefaults(next);"));
	assert.ok(app.includes("if (remember && saved?.cli !== cli) void window.lokkit.setDefaults({ ...current.current.state.defaults, home: { cli } })"));
	for (const selector of [".defaults-row", ".defaults-legend", ".defaults-fields", ".defaults-field", ".defaults-error"]) assert.doesNotMatch(rule(selector), /#[0-9a-f]{3,6}\b|rgb|hsl|transition|animation/i, selector);
	assert.match(rule(".defaults-fields"), /flex-wrap: wrap;/);
});

test("M9b T8: Home's rows: answers reach the planner's own session, approve from Home keeps Home selected, Open review selects and loads", async () => {
	// The placement follows the window's own state, with the Home tab as host; nothing goes to Home's agent or log.
	assert.ok(app.includes("const next = workItems(sessions, chats, state, items.current);"));
	assert.ok(app.includes("const placement = placeWork(prev.placement, home?.key, next, count);"));
	assert.ok(app.includes("{...(session.key === home?.key ? { work: homeWork } : {})}"), "only the Home tab's transcript");
	const effect = app.slice(app.indexOf("const items = useRef<readonly WorkItem[]>([]);"), app.indexOf("// A waiting proposal goes to its planner"));
	assert.doesNotMatch(effect, /window\.lokkit|send\(|addEvent|appendConversation/, "UI only");
	// An answer from Home is the planner's own: the same answer() as its thread, by the planner's session id;
	// a refusal shows under the mirror from the planner's own errors.
	assert.ok(app.includes("onAnswer={(session, questionId, answers) => void answer(session, questionId, answers)}"));
	assert.ok(app.includes("questionErrors={item.kind === \"planner\" && item.session ? questionErrors[item.session] : undefined}"));
	// Answered in the planner's chat: its card reads answered, and the mirror's question is no longer pending.
	const { answerQuestion } = await import("./chat.ts");
	const { workItems } = await import("./work.ts");
	const q = { kind: "question" as const, id: "q1", questions: [{ question: "Which?", header: "", options: [{ label: "A", description: "" }], multiSelect: false }] };
	const chat: import("./chat.ts").ChatState = { rows: [{ kind: "user", id: "u", text: "x" }, q], hidden: 0 };
	const answered = answerQuestion(chat, "q1", { "Which?": "A" });
	assert.deepEqual(answered.rows[1], { ...q, answers: { "Which?": "A" } });
	const planner = { key: "k", id: "s", cli: "codex" as const, mode: "plan" as const, status: "waiting" as const };
	const mirror = (c: typeof chat) => workItems([planner], { s: c }, { builds: [], plans: [], threads: [] })[0] as { state: string; questions: unknown[] };
	assert.deepEqual([mirror(chat).state, mirror(chat).questions.length], ["asking", 1]);
	assert.deepEqual([mirror(answered).state, mirror(answered).questions.length], ["planning", 0]);
	// Approve from Home's card: the chosen agent, model and effort, and the Build isn't selected.
	assert.ok(app.includes("onApprove={(planId, choice) => void approveBuild(planId, choice, false)}"));
	assert.ok(app.includes("async function approveBuild(planId: string, choice: BuildChoice, select = true) {"));
	assert.ok(app.includes("if (result.session.ok) addSession(result.session.session, select, false);"));
	assert.ok(app.includes("approveError={item.kind === \"approve\" && approveError?.plan === item.plan ? approveError.text : undefined}"), "a refusal shows under its own card");
	// Open thread selects the thread's row, live or past; Open review also loads the review; Open plan and Read plan open the Plans pane.
	assert.ok(app.includes("const openThread = (thread: string) => setActiveKey(current.current.sessions.find((s) => s.id === thread)?.key ?? thread);"));
	const review = app.slice(app.indexOf("const openReview = (buildId: string) => {"), app.indexOf("// Drawn once per change"));
	assert.ok(review.includes("openThread(build.thread);") && review.includes("void loadReview(build.id);"), review);
	assert.ok(app.includes("onOpenThread={openThread} onOpenReview={openReview} onOpenPlan={readRevision}"));
	// The render callback changes only with what a row shows, so a Home delta re-renders none.
	assert.ok(app.includes("), [connected, state.models, state.buildCap, approving, approveError, questionErrors]);"));
	// Hooks before the window's early return.
	assert.ok(app.indexOf("const renderWork = useCallback(") < app.indexOf("if (!project) return <OpenProject"));
});

test("M9b row 76: closing Home selects nothing, so Start Home shows; a Build stays selected; another tab hands over to its neighbour", async () => {
	await import("./render.ts");
	const { selectionAfterClose } = await import("./App.tsx");
	const rest = [{ key: "plan" }, { key: "code" }];
	assert.equal(selectionAfterClose({ id: "h", mode: "home" }, rest, 0), undefined, "Start Home, with a planner still open");
	assert.equal(selectionAfterClose({ id: "b", mode: "build" }, rest, 0), "b");
	assert.equal(selectionAfterClose({ id: "d", mode: "discuss" }, rest, 0), "plan");
	assert.equal(selectionAfterClose({ id: "d", mode: "discuss" }, rest, 5), "code");
	assert.equal(selectionAfterClose({ id: "d", mode: "discuss" }, [], 0), undefined);
	// Start Home shows with nothing selected and no Home, and lists the open work.
	assert.ok(app.includes("if (active === key) setActiveKey(selectionAfterClose(session, rest, index));"));
	assert.ok(app.includes("{!activeRow && !sessions.some(homeAlive) && <StartHome"));
});

test("M9b T8: Start Home lists open work under an Open work heading; none, no heading", async () => {
	const { render } = await import("./render.ts");
	const { StartHome } = await import("./SessionPanel.tsx");
	const { createElement } = await import("react");
	const noop = () => {};
	const none = render(StartHome, { onStart: noop });
	assert.doesNotMatch(none, /Open work/);
	const listed = render(StartHome, { onStart: noop, work: [createElement("li", { key: "a" }, "row a"), createElement("li", { key: "b" }, "row b")] });
	assert.match(listed, /<section class="start-home-work" aria-labelledby="start-home-work-title"><h3 class="start-home-work-title" id="start-home-work-title">Open work<\/h3><ul class="start-home-work-list"><li>row a<\/li><li>row b<\/li><\/ul><\/section><\/section>$/);
	assert.ok(app.includes("{...(work.placement.placed.length ? { work: work.placement.placed.map((p) => <li key={p.item.key}>{renderWork(p.item)}</li>) } : {})} />}"));
	assert.match(rule(".start-home-work"), /max-width: 88ch;/);
	assert.match(rule(".start-home-work-title"), /font-size: var\(--text-sm\);[\s\S]*font-weight: 600;/);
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
	assert.ok(app.includes("const action = returnAction(awayMs, now.defaults?.awayMinutes, home);"));
	assert.ok(app.includes("const placement = gatherWork(prev.placement, count);"));
	assert.ok(app.includes("if (action.ask) void window.lokkit.whatNow(action.ask).catch(() => undefined);"));
	const handler = app.slice(app.indexOf("function onReturned("), app.indexOf("const commands = useRef(onCommand);"));
	assert.doesNotMatch(handler, /setError|lokkit\.send\(|history\(/, "nothing shown for a skip, nothing sent or logged but the one request");
	// Hooks stay above App's early return: onReturned is a plain function, not a hook.
	assert.doesNotMatch(handler, /use[A-Z]\w*\(/);
});

test("M9c T7: the Defaults dialog's What now? row: Away time with its help, the saved value, its error, and Save sends it with the roles", async () => {
	const { render } = await import("./render.ts");
	const { AWAY_ERROR, AWAY_HELP, DefaultsDialog, parseAway } = await import("./DefaultsDialog.tsx");
	const noop = () => {};
	const props = (defaults: object) => ({ open: false, defaults, lists: {}, connected: [], onSave: async () => undefined, onClose: noop });
	const unset = render(DefaultsDialog, props({}));
	assert.deepEqual([...unset.matchAll(/<legend class="defaults-legend">([^<]+)<\/legend>/g)].map((m) => m[1]), ["Home", "Planner", "What now?"]);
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
	assert.ok(source.includes("if (minutes !== undefined) next.awayMinutes = minutes;"), "Save sends the away time with the roles, in one defaults:set");
	assert.ok(app.includes("const result = await window.lokkit.setDefaults(next);"));
	assert.match(rule(".defaults-away"), /width: 8ch;/);
	assert.match(rule(".defaults-away:focus-visible"), /outline-offset: 2px;/);
});

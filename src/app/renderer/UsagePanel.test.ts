import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";
import { act, createElement, type ReactNode } from "react";
import type { Cli, UsageLimit, UsageResult } from "../main/policy.ts";
import type { AgentUsage, Using } from "./UsagePanel.tsx";
import { render } from "./render.ts";

const { glanceLimits, whenShown, leftWords, limitApplies, resetWords, usageDue, UsagePanel, UsageProvider, usageReads, UsageRows, useUsage } = await import("./UsagePanel.tsx");

const NOW = new Date("2026-12-26T12:00:00.000Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
const HOURS: UsageLimit = { window: "5h", label: "5 hours", left: 72, resetsAt: later(134) };
const WEEK: UsageLimit = { window: "weekly", label: "Weekly", left: 94, resetsAt: later(23 * 60) };
const OPUS: UsageLimit = { window: "weekly", label: "Weekly · Opus", scoped: true, left: 18 };

const OPUS_5: Using["model"] = { id: "opus", label: "Opus 5.5" };

const draw = (...agents: AgentUsage[]) => render(UsageRows, { agents, now: NOW, onRetry: () => {} });
/** The same, with a model in use. */
const drawWith = (using: Using, ...agents: AgentUsage[]) => render(UsageRows, { agents, now: NOW, using, onRetry: () => {} });
/** What a screen reader says, in order: no hidden words, one space between elements. */
const said = (html: string) => html.replace(/<(span|meter)[^>]*aria-hidden="true"[^>]*>[^<]*<\/\1>/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/ ,/g, ",").trim();
/** What the screen shows: no words that only a screen reader gets. */
const shown = (html: string) => html.replace(/<span class="visually-hidden">[^<]*<\/span>/g, "").replace(/<[^>]*>/g, "|").replace(/[|\s]*\|[|\s]*/g, "|").replace(/^\||\|$/g, "");
const summary = (html: string) => /<summary[^>]*>(.*?)<\/summary>/.exec(html)![1]!;
const under = (html: string) => /<\/summary>(.*?)<\/details>/.exec(html)![1]!;

test("usage: a collapsed row shows the agent, what is left, a bar and the reset time, and reads as one line", () => {
	const html = draw({ cli: "claude", limits: [WEEK, HOURS, OPUS], at: NOW.toISOString() });
	assert.equal(shown(summary(html)), "Claude Code|72% left|5 hours|·|resets in 2h 14m");
	assert.equal(said(summary(html)), "Claude Code, 5 hours, 72% left, resets in 2h 14m");
	assert.match(html, /^<section class="usage" aria-labelledby="usage-title"><h2 class="usage-title" id="usage-title">Usage<\/h2>/);
	assert.match(summary(html), /<meter class="usage-bar" aria-hidden="true" min="0" max="100" low="20" optimum="100" value="72">/);
	assert.doesNotMatch(html, /<details[^>]*open|aria-live|role="(status|alert)"|style=/, "collapsed at first, no live region");
});

test("usage: expanded, every limit is listed in the agent's order, and the summary hides all but the name", () => {
	const html = draw({ cli: "claude", limits: [HOURS, WEEK, OPUS] });
	assert.equal(shown(under(html)), "5 hours|72% left|Resets in 2h 14m|Weekly|94% left|Resets in 23h|Weekly · Opus|Low · 18% left");
	assert.equal(under(html).split("<meter").length - 1, 3);
	// Everything but the name is a .usage-glance, which app.css hides in an open row.
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");
	assert.match(css, /\.usage-details\[open\] \.usage-glance \{\s*display: none;/);
	const row = summary(html);
	assert.equal(row.split('<span class="usage-glance').length - 1, 3);
	assert.equal(shown(row.slice(0, row.indexOf('<span class="usage-glance'))), "Claude Code");
});

test("usage: a row shows the whole 5-hour limit, else the whole weekly one, else the first, and names it", () => {
	const glanceLimit = (limits: UsageLimit[]) => glanceLimits(limits).limit;
	const hoursOpus: UsageLimit = { ...HOURS, label: "5 hours · Opus", scoped: true, left: 3 };
	const month: UsageLimit = { window: "other", label: "30 days", left: 50, resetsAt: later(60) };
	assert.equal(glanceLimit([OPUS, WEEK, HOURS]), HOURS);
	assert.equal(glanceLimit([hoursOpus, OPUS, WEEK]), WEEK, "one model's limit never stands in for all");
	assert.equal(glanceLimit([month, OPUS]), month);
	assert.equal(glanceLimit([]), undefined);
	const row = (...limits: UsageLimit[]) => summary(draw({ cli: "codex", limits }));
	assert.equal(shown(row(WEEK, OPUS)), "Codex|94% left|Weekly|·|resets in 23h");
	assert.equal(said(row(WEEK, OPUS)), "Codex, Weekly, 94% left, resets in 23h");
	assert.equal(shown(row(OPUS)), "Codex|Low · 18% left|Weekly · Opus", "no reset time: the name alone");
	assert.equal(said(row(OPUS)), "Codex, Weekly · Opus, Low · 18% left");
	assert.equal(shown(row({ ...HOURS, resetsAt: undefined })), "Codex|72% left|5 hours", "no reset time: the name alone");
	assert.equal(shown(row(hoursOpus)), "Codex|Low · 3% left|5 hours · Opus|·|resets in 2h 14m");
	assert.match(shown(row({ ...WEEK, resetsAt: "2026-12-29T08:00:00.000Z" })), /^Codex\|94% left\|Weekly\|·\|resets (Mon|Tue), /, "a short weekday, so the line fits");
});

test("usage: one model's limit counts only while that model is in use, whatever the agent and the names", () => {
	const of = (name: string): UsageLimit => ({ window: "weekly", label: `Weekly · ${name}`, scoped: true, left: 5 });
	const model = (label: string, id = "x") => ({ id, label });
	assert.equal(limitApplies(WEEK), true, "one for every model always does");
	assert.deepEqual([undefined, model("Opus 5.5"), model("Best", "claude-opus-5-5"), model("Sonnet"), model("Opusculum")].map((m) => limitApplies(of("Opus"), m)), [false, true, true, false, false]);
	assert.deepEqual([model("GPT-6 Codex Mini"), model("GPT-6 Codex"), model("GPT-60 Codex Mini")].map((m) => limitApplies(of("gpt-6-codex-mini"), m)), [true, false, false], "a provider's own spelling");
	assert.equal(limitApplies(of("***"), model("***")), false, "a name with no letters matches nothing");
});

test("usage: another limit under 20% adds a line and leaves the row alone; a used-up one takes the row", () => {
	const low = { ...WEEK, left: 19 }, gone = { ...WEEK, left: 0 }, opusGone = { ...OPUS, left: 0, resetsAt: later(6000) };
	const hoursGone = { ...HOURS, left: 0 };
	assert.deepEqual(glanceLimits([HOURS, WEEK, OPUS]), { limit: HOURS }, "no model in use");
	assert.deepEqual(glanceLimits([HOURS, WEEK, OPUS], OPUS_5), { limit: HOURS, near: OPUS });
	assert.deepEqual(glanceLimits([HOURS, { ...WEEK, left: 20 }]), { limit: HOURS }, "20 isn't low");
	assert.deepEqual(glanceLimits([HOURS, low, OPUS], OPUS_5), { limit: HOURS, near: OPUS }, "one line, the lowest");
	assert.deepEqual(glanceLimits([HOURS, gone, OPUS], OPUS_5), { limit: gone }, "and no line beside it");
	assert.deepEqual(glanceLimits([HOURS, WEEK, opusGone]), { limit: HOURS }, "another model's stops nothing");
	assert.deepEqual(glanceLimits([HOURS, gone, opusGone], OPUS_5), { limit: opusGone }, "the last to reset");
	assert.deepEqual(glanceLimits([hoursGone, gone]), { limit: gone });
	assert.deepEqual(glanceLimits([hoursGone, low]), { limit: hoursGone, near: low });
	// The 5-hour one is used up and resets last: it keeps the row, and the other used-up one is left out, never "0% left".
	const hoursLast = { ...hoursGone, resetsAt: later(300) }, goneFirst = { ...gone, resetsAt: later(60) };
	assert.deepEqual(glanceLimits([hoursLast, goneFirst]), { limit: hoursLast });
	assert.deepEqual(glanceLimits([hoursLast, goneFirst, OPUS], OPUS_5), { limit: hoursLast, near: OPUS }, "one that is low but not used up still shows");

	const using: Using = { cli: "claude", model: OPUS_5 };
	const html = drawWith(using, { cli: "claude", limits: [HOURS, WEEK, OPUS] });
	assert.equal(shown(summary(html)), "Claude Code|72% left|5 hours|·|resets in 2h 14m|Weekly · Opus|: 18% left");
	assert.equal(said(summary(html)), "Claude Code, 5 hours, 72% left, resets in 2h 14m, Weekly · Opus : 18% left");
	assert.equal(summary(html).split("<meter").length - 1, 1, "one bar");
	assert.doesNotMatch(drawWith(using, { cli: "claude", limits: [hoursLast, goneFirst] }), /usage-near|0% left/);
	assert.doesNotMatch(drawWith({ ...using, cli: "codex" }, { cli: "claude", limits: [HOURS, OPUS] }), /usage-near/, "only the agent in use has a model");
	assert.equal(shown(summary(drawWith(using, { cli: "claude", limits: [HOURS, { ...gone, resetsAt: undefined }] }))), "Claude Code|Limit reached|Weekly");
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");
	assert.match(css, /\.usage-near \{[^}]*color: var\(--attention\);/);
});

test("usage: under 20% left is low, in words and in amber; at 0 the limit is reached", () => {
	assert.deepEqual([100, 20, 19, 1, 0].map(leftWords), ["100% left", "20% left", "Low · 19% left", "Low · 1% left", "Limit reached"]);
	const left = (n: number) => /<span class="usage-left"[^>]*>/.exec(draw({ cli: "claude", limits: [{ ...HOURS, left: n }] }))![0];
	assert.deepEqual([20, 19, 0].map(left), ['<span class="usage-left">', '<span class="usage-left" data-low="true">', '<span class="usage-left" data-low="true">']);
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8");
	assert.match(css, /\.usage-left\[data-low\] \{\s*color: var\(--attention\);/);
	// The element's own `low` picks the bar's colour, so it turns with the words: 20 is not below it, 19 is.
	assert.match(css, /::-webkit-meter-optimum-value \{\s*background: var\(--ink-muted\);/);
	assert.match(css, /::-webkit-meter-suboptimum-value \{\s*background: var\(--attention\);/);
});

test("usage: a reset time in words, on a 12- and a 24-hour clock", () => {
	// Some ICU versions put a narrow no-break space before AM.
	const words = (iso: string | undefined, locale = "en-US", zone = "UTC") => resetWords(iso, NOW, locale, zone).replace(/\s/g, " ");
	assert.deepEqual([0.5, 1, 14.9, 59, 60, 134, 1439.9].map((m) => words(later(m))), ["in 1m", "in 1m", "in 14m", "in 59m", "in 1h", "in 2h 14m", "in 23h 59m"]);
	const [monday, half] = ["2026-12-28T08:00:00Z", "2026-12-28T08:30:00Z"];
	assert.deepEqual([words(monday), words(half)], ["Monday, 8 AM", "Monday, 8:30 AM"]);
	assert.deepEqual([words(monday, "en-GB"), words(half, "en-GB")], ["Monday, 08:00", "Monday, 08:30"]);
	assert.equal(words(monday, "en-US", "Asia/Kolkata"), "Monday, 1:30 PM", "the minutes are the user's zone's");
	assert.equal(words(later(1440)), "Sunday, 12 PM", "24 hours away is a day");
	assert.equal(words(later(6 * 1440 - 1)), "Friday, 11:59 AM");
	assert.equal(words(later(6 * 1440)), "Jan 1, 12 PM", "6 days away is a date");
	assert.equal(words("2027-01-02T08:00:00Z"), "Jan 2, 8 AM");
	assert.equal(words("2027-01-02T08:00:00Z", "en-GB"), "2 Jan, 08:00");
	for (const none of [undefined, "soon", later(0), later(-5)]) assert.equal(words(none), "", String(none));
});

test("usage: loading, no limits and both failures say so; only a failure with no numbers offers Try again", () => {
	const row = (agent: Omit<AgentUsage, "cli">) => draw({ cli: "claude", ...agent });
	const plain = { loading: row({}), empty: row({ limits: [], at: NOW.toISOString() }), failed: row({ failed: true }) };
	assert.deepEqual(Object.values(plain).map(shown), ["Usage|Claude Code|Checking…", "Usage|Claude Code|No limits reported", "Usage|Claude Code|Couldn&#x27;t read limits|Try again"]);
	for (const html of Object.values(plain)) assert.doesNotMatch(html, /<details|<meter/, "nothing to expand");
	assert.match(plain.failed, /<button type="button" class="button button-small usage-retry" aria-label="Try again: Claude Code">/);
	assert.doesNotMatch(plain.loading + plain.empty, /<button/);

	const old = (minutes: number) => row({ limits: [HOURS], at: later(-minutes), failed: true });
	assert.equal(shown(summary(old(12))), "Claude Code|72% left|5 hours|·|resets in 2h 14m", "the numbers stay");
	assert.match(old(12), /<\/details><p class="usage-updated">Updated 12 minutes ago<\/p>/, "in sight whether the row is open or not");
	assert.match(old(0), /Updated just now</);
	assert.doesNotMatch(old(12), /<button/);
	assert.doesNotMatch(row({ limits: [HOURS], at: later(-12) }), /Updated/, "only after a failure");
});

test("usage: each agent has its own row, in the order given; a panel can hold one", () => {
	const html = draw({ cli: "claude", limits: [HOURS] }, { cli: "codex" });
	assert.equal(shown(html), "Usage|Claude Code|72% left|5 hours|·|resets in 2h 14m|5 hours|72% left|Resets in 2h 14m|Codex|Checking…");
	assert.equal(draw({ cli: "codex" }).split('class="usage-agent"').length - 1, 1);
});

test("invariant 10: a hostile label is only text, whole in its title", () => {
	const label = 'Weekly · <img src=x onerror="alert(1)">';
	const html = draw({ cli: "claude", limits: [{ window: "weekly", label, scoped: true, left: 40 }] });
	assert.doesNotMatch(html, /<img/);
	assert.match(html, /title="Weekly · &lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;"/);
	assert.match(html, /<span class="usage-label"[^>]*>Weekly · &lt;img/);
});

test("usage: the panel is column glass, half the column at most; its rows' hover joins both reduced blocks", () => {
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
	const own = css.slice(css.indexOf(".usage {"), css.indexOf(".usage-bar::-webkit-meter-suboptimum-value"));
	assert.match(own, /^\.usage \{[^}]*flex: none;[^}]*max-height: 50%;/);
	assert.match(own, /\.usage-list \{[^}]*overflow-x: hidden;\s*overflow-y: auto;/);
	assert.match(own, /\.usage-summary \{[^}]*min-height: var\(--size-control\);[^}]*transition: background-color var\(--duration-fade\) var\(--ease-out\);/);
	assert.match(own, /\.usage-summary:focus-visible \{\s*outline: 2px solid var\(--focus\);\s*outline-offset: 2px;/);
	assert.match(own, /\.usage-label \{[^}]*text-overflow: ellipsis;/);
	assert.doesNotMatch(own, /#[0-9a-f]{3,8}\b|rgb|hsl|animation/i);
	const [solid, still] = ["@media (prefers-reduced-transparency: reduce)", "@media (prefers-reduced-motion: reduce)"].map((at) => css.indexOf(at));
	assert.match(css.slice(solid, still), /\.usage-summary:hover,\s*\.usage-summary:active \{\s*background: var\(--surface-solid-raised\);/);
	assert.match(own, /\.usage-bar \{[^}]*background: var\(--glass-stroke\);/, "a track that shows on light glass too");
	assert.match(css.slice(still), /\.usage-summary,[^}]*\{\s*transition: none;/);
});

const T0 = NOW.getTime();
const MIN = 60_000;

test("usage: an agent is read at once, then after 5 minutes, a turn or a passed reset, never twice in a minute, never hidden", () => {
	const last = { asked: T0, turns: 2, at: NOW.toISOString(), limits: [HOURS, { ...WEEK, resetsAt: later(3) }] };
	const due = (minutes: number, over: Partial<typeof last> = {}, turns = 2) => usageDue({ ...last, ...over }, turns, T0 + minutes * MIN, true);
	assert.equal(usageDue(undefined, 0, T0, true), true, "newly connected");
	assert.deepEqual([1, 2.99].map((m) => due(m)), [false, false], "nothing happened");
	assert.deepEqual([4.99, 5].map((m) => due(m, { limits: [] })), [false, true], "5 minutes");
	assert.deepEqual([0.99, 1].map((m) => due(m, {}, 3)), [false, true], "a turn ended");
	assert.equal(due(3), true, "any shown limit's reset passed");
	assert.deepEqual([0.9, 1].map((m) => due(m, { limits: [{ ...HOURS, resetsAt: later(0.5) }] })), [false, true], "the floor holds for a reset too");
	assert.equal(due(2, { limits: [{ ...HOURS, resetsAt: later(-1) }] }), false, "one already past when it was read isn't read for each minute");
	assert.equal(due(2, { limits: [{ ...HOURS, resetsAt: "soon" }, OPUS] }), false, "no time to pass");
	assert.equal(usageDue(undefined, 0, T0, false), false, "a hidden window reads nothing");
	assert.equal(usageDue(last, 9, T0 + 60 * MIN, false), false);
});

/** The panel's reads over answers the test gives by hand. */
function reading() {
	const asked: { cli: Cli; answer(result: UsageResult): Promise<void>; fail(): Promise<void> }[] = [];
	let drawn = 0;
	const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
	const reads = usageReads((cli) => new Promise((resolve, reject) => {
		asked.push({ cli, answer: (result) => (resolve(result), settled()), fail: () => (reject(new Error("closed")), settled()) });
	}), () => { drawn++; });
	return { asked, reads, drawn: () => drawn };
}
const ok = (...limits: UsageLimit[]): UsageResult => ({ ok: true, limits, at: NOW.toISOString() });

test("usage: a late answer after a sign-out is ignored, and signing in again reads at once", async () => {
	const { asked, reads, drawn } = reading();
	reads.check(["claude", "codex"], {}, T0, true);
	assert.deepEqual(asked.map(({ cli }) => cli), ["claude", "codex"]);
	reads.check(["codex"], {}, T0 + 1, true);
	await asked[0]!.answer(ok(HOURS));
	assert.equal(drawn(), 0);
	assert.deepEqual(reads.agents(["codex"]).map(({ cli }) => cli), ["codex"], "its row is gone");
	reads.check(["claude", "codex"], {}, T0 + 2, true);
	assert.deepEqual(asked.map(({ cli }) => cli), ["claude", "codex", "claude"], "at once, and Codex isn't read again");
	assert.equal(reads.agents(["claude"])[0]!.limits, undefined, "never the last account's numbers");

	// Signed out and in again before the first answer: that answer is still the last account's.
	const again = reading();
	again.reads.check(["claude"], {}, T0, true);
	again.reads.check([], {}, T0 + 1, true);
	again.reads.check(["claude"], {}, T0 + 2, true);
	await again.asked[0]!.answer(ok(HOURS));
	assert.equal(again.reads.agents(["claude"])[0]!.limits, undefined);
	await again.asked[1]!.answer(ok(WEEK));
	assert.deepEqual(again.reads.agents(["claude"])[0]!.limits, [WEEK]);
});

test("usage: a failed read keeps the last numbers and their time; Try again reads at once; a turn during a read counts for the next", async () => {
	const { asked, reads } = reading();
	const row = () => reads.agents(["codex"])[0]!;
	reads.check(["codex"], { codex: 1 }, T0, true);
	assert.deepEqual([row().limits, row().failed], [undefined, undefined], "Checking…");
	await asked[0]!.answer({ ok: false, error: "no" });
	assert.equal(row().failed, true);
	reads.retry("codex", { codex: 1 }, T0 + 5);
	assert.equal(row().failed, undefined, "Checking… again");
	assert.equal(asked.length, 2, "inside the minute");
	reads.check(["codex"], { codex: 2 }, T0 + 6, true);
	assert.equal(asked.length, 2, "the floor");
	await asked[1]!.answer(ok(HOURS));
	reads.check(["codex"], { codex: 2 }, T0 + 5 + MIN, true);
	assert.equal(asked.length, 3, "the turn that ended during the last read");
	assert.deepEqual(row().limits, [HOURS], "the numbers stay while it reads");
	await asked[2]!.fail();
	assert.deepEqual([row().limits, row().at, row().failed], [[HOURS], NOW.toISOString(), true]);
	reads.check(["codex"], { codex: 2 }, T0 + 5 + 6 * MIN, true);
	await asked[3]!.answer(ok(WEEK));
	assert.deepEqual([row().limits, row().failed], [[WEEK], false]);
});

test("usage: the panel draws a row for each connected agent, and nothing with none", () => {
	const panel = (connected: Cli[]) => render(UsageProvider, { connected, turns: {}, children: createElement(UsagePanel, {}) });
	assert.equal(panel([]), "");
	assert.equal(shown(panel(["claude", "codex"])), "Usage|Claude Code|Checking…|Codex|Checking…");
	assert.equal(render(UsagePanel, {}), "", "without a provider, no agents");
	// The provider's timer and listener go with it.
	const source = readFileSync(new URL("./UsagePanel.tsx", import.meta.url), "utf8");
	assert.match(source, /return \(\) => \{\s*window\.clearTimeout\(timer\);\s*window\.removeEventListener\("focus", focused\);/);
	// The focus listener and whenShown's visibilitychange one, each removed; no interval.
	assert.equal(source.match(/addEventListener\(|setInterval/g)?.length, 2);
});

/**
 * A window around the provider, with a clock the test moves. Nothing in it draws an element, so React needs no more of
 * the DOM than a container to listen on.
 */
async function windowed() {
	mock.timers.enable({ apis: ["setTimeout", "Date"], now: T0 });
	const events = new EventTarget(), document = Object.assign(new EventTarget(), { visibilityState: "visible", nodeType: 9 });
	const asked: Cli[] = [];
	let answer: (cli: Cli) => Promise<UsageResult> = async () => ok(HOURS);
	const window = Object.assign(events, {
		document, event: undefined, HTMLIFrameElement: class {}, setTimeout: (run: () => void, ms: number) => setTimeout(run, ms), clearTimeout: (id: number) => clearTimeout(id),
		lokkit: { getUsage: (cli: Cli) => (asked.push(cli), answer(cli)) },
	});
	Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true });
	const { createRoot } = await import("react-dom/client");
	const container = Object.assign(new EventTarget(), { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: document, textContent: "" });
	const root = createRoot(container as unknown as Element);
	const drawn = { app: 0, usage: 0 };
	let usage!: ReturnType<typeof useUsage>;
	const App = (): ReactNode => { drawn.app++; return null; };
	// Stands in for the panel, gone while Conversations is hidden.
	const Panel = (): ReactNode => { drawn.usage++; usage = useUsage(); return null; };
	const show = (connected: readonly Cli[], turns: Partial<Record<Cli, number>> = {}, threads = true) => act(async () => root.render(
		createElement(UsageProvider, { connected, turns, children: [createElement(App, { key: "app" }), threads && createElement(Panel, { key: "panel" })] }),
	));
	return {
		asked, drawn, document, show, usage: () => usage, answers: (next: typeof answer) => { answer = next; },
		pass: async (ms: number) => { for (let left = ms; left > 0; left -= 1_000) await act(async () => mock.timers.tick(Math.min(left, 1_000))); },
		focus: () => act(async () => void events.dispatchEvent(new Event("focus"))),
		retry: (cli: Cli) => act(async () => usage.retry(cli)),
		close: async () => {
			await act(async () => root.unmount());
			mock.timers.reset();
			for (const name of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"]) delete (globalThis as Record<string, unknown>)[name];
		},
	};
}

test("usage: the reads are the window's: they go on with Conversations hidden, at most once a minute, and a tick redraws only what shows them", async () => {
	const both: Cli[] = ["claude", "codex"], w = await windowed();
	try {
		await w.show(both);
		assert.deepEqual(w.asked, both, "at once");
		assert.deepEqual(w.usage().agents.map(({ limits }) => limits), [[HOURS], [HOURS]]);

		// A tick redraws the panel, and nothing else under the provider.
		const { app, usage } = w.drawn;
		await w.pass(MIN);
		assert.equal(w.drawn.app, app, "the app's own markup isn't drawn again");
		assert.ok(w.drawn.usage > usage);
		assert.equal(w.usage().now.getTime(), T0 + MIN);

		// Hidden: 5 minutes after the last read they're read again. Shown again, the numbers are there and nothing is read.
		await w.show(both, {}, false);
		await w.pass(4 * MIN);
		assert.equal(w.asked.length, 4, "the reads go on");
		await w.show(both);
		assert.deepEqual([w.usage().agents[0]!.limits, w.asked.length], [[HOURS], 4]);

		// Focus after focus, and a turn's end each time: still one read a minute for the one agent whose turn ended.
		w.asked.length = 0;
		for (let i = 1; i <= 12; i++) {
			await w.show(both, { claude: i }, i % 2 === 0);
			await w.focus();
			await w.pass(10_000);
		}
		assert.deepEqual(w.asked, ["claude", "claude"], "2 minutes, 12 turns, 12 focus events");
	} finally {
		await w.close();
	}
});

test("usage: a hidden window reads nothing; a passed reset, Try again, a sign-out and a new sign-in", async () => {
	const w = await windowed();
	try {
		w.answers(async () => ok({ ...HOURS, resetsAt: later(2.5) }));
		await w.show(["claude"]);
		w.document.visibilityState = "hidden";
		await w.pass(20 * MIN);
		await w.focus();
		assert.equal(w.asked.length, 1);
		w.document.visibilityState = "visible";
		await w.focus();
		assert.equal(w.asked.length, 2, "back in sight, it is long due");
		await w.show(["claude"]);

		// A reset that passes between ticks is read at the next one, before 5 minutes are up.
		w.answers(async () => ({ ok: true, limits: [{ ...HOURS, resetsAt: new Date(Date.now() + 1.5 * MIN).toISOString() }], at: new Date().toISOString() }));
		await w.retry("claude");
		assert.equal(w.asked.length, 3, "Try again reads at once, inside the minute");
		w.answers(async () => ok(WEEK));
		await w.pass(3 * MIN);
		assert.equal(w.asked.length, 4);
		assert.deepEqual(w.usage().agents[0]!.limits, [WEEK]);

		// Signed out while a read is on its way: its numbers go, and the answer changes nothing.
		let late!: (result: UsageResult) => void;
		w.answers(() => new Promise((resolve) => { late = resolve; }));
		await w.retry("claude");
		await w.show([]);
		assert.deepEqual(w.usage().agents, []);
		w.answers(async () => ({ ok: false, error: "no" }));
		await w.show(["claude"]);
		assert.equal(w.asked.length, 6, "a new sign-in reads at once");
		late(ok(HOURS));
		await w.pass(1_000);
		assert.deepEqual([w.usage().agents[0]!.limits, w.usage().agents[0]!.failed], [undefined, true], "never the last account's numbers");
	} finally {
		await w.close();
	}
	const count = w.asked.length;
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(w.asked.length, count, "closed, nothing reads");
});

test("usage: the limits are read again when the page is shown, not while it is hidden; the remover stops it", () => {
	const listeners = new Set<() => void>();
	const page = {
		visibilityState: "hidden" as DocumentVisibilityState,
		addEventListener: (type: string, fn: () => void) => { assert.equal(type, "visibilitychange"); listeners.add(fn); },
		removeEventListener: (type: string, fn: () => void) => { assert.equal(type, "visibilitychange"); listeners.delete(fn); },
	};
	const flip = (state: DocumentVisibilityState) => { page.visibilityState = state; for (const fn of listeners) fn(); };
	let checks = 0;
	const remove = whenShown(page as unknown as Document, () => checks++);
	assert.equal(checks, 0, "nothing at once: the provider reads on mount itself");
	flip("hidden");
	assert.equal(checks, 0);
	flip("visible");
	assert.equal(checks, 1);
	remove();
	assert.equal(listeners.size, 0);
	flip("visible");
	assert.equal(checks, 1);
	// The provider uses it, and removes it when it unmounts.
	assert.match(readFileSync(new URL("./UsagePanel.tsx", import.meta.url), "utf8"), /const hidden = whenShown\(document, \(\) => check\.current\(\)\);[\s\S]*?hidden\(\);/);
});

import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { UsageLimit } from "../main/policy.ts";
import type { AgentUsage } from "./UsagePanel.tsx";
import { render } from "./render.ts";

const { glanceLimit, leftWords, resetWords, UsageRows } = await import("./UsagePanel.tsx");

const NOW = new Date("2026-12-26T12:00:00.000Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();
const HOURS: UsageLimit = { window: "5h", label: "5 hours", left: 72, resetsAt: later(134) };
const WEEK: UsageLimit = { window: "weekly", label: "Weekly", left: 94, resetsAt: later(23 * 60) };
const OPUS: UsageLimit = { window: "weekly", label: "Weekly · Opus", scoped: true, left: 18 };

const draw = (...agents: AgentUsage[]) => render(UsageRows, { agents, now: NOW, onRetry: () => {} });
/** What a screen reader says, in order: no hidden words, one space between elements. */
const said = (html: string) => html.replace(/<(span|meter)[^>]*aria-hidden="true"[^>]*>[^<]*<\/\1>/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/ ,/g, ",").trim();
/** What the screen shows: no words that only a screen reader gets. */
const shown = (html: string) => html.replace(/<span class="visually-hidden">[^<]*<\/span>/g, "").replace(/<[^>]*>/g, "|").replace(/[|\s]*\|[|\s]*/g, "|").replace(/^\||\|$/g, "");
const summary = (html: string) => /<summary[^>]*>(.*?)<\/summary>/.exec(html)![1]!;
const under = (html: string) => /<\/summary>(.*?)<\/details>/.exec(html)![1]!;

test("usage: a collapsed row shows the agent, what is left, a bar and the reset time, and reads as one line", () => {
	const html = draw({ cli: "claude", limits: [WEEK, HOURS, OPUS], at: NOW.toISOString() });
	assert.equal(shown(summary(html)), "Claude Code|72% left|Resets in 2h 14m");
	assert.equal(said(summary(html)), "Claude Code, 5 hours, 72% left, Resets in 2h 14m");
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

test("usage: a row shows the whole 5-hour limit, else the whole weekly one, else the first, and names any but the first kind", () => {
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
	assert.equal(shown(row({ ...HOURS, resetsAt: undefined })), "Codex|72% left", "no reset line");
	assert.equal(shown(row(hoursOpus)), "Codex|Low · 3% left|5 hours · Opus|·|resets in 2h 14m");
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
	assert.equal(shown(summary(old(12))), "Claude Code|72% left|Resets in 2h 14m", "the numbers stay");
	assert.match(old(12), /<\/details><p class="usage-updated">Updated 12 minutes ago<\/p>/, "in sight whether the row is open or not");
	assert.match(old(0), /Updated just now</);
	assert.doesNotMatch(old(12), /<button/);
	assert.doesNotMatch(row({ limits: [HOURS], at: later(-12) }), /Updated/, "only after a failure");
});

test("usage: each agent has its own row, in the order given; a panel can hold one", () => {
	const html = draw({ cli: "claude", limits: [HOURS] }, { cli: "codex" });
	assert.equal(shown(html).replace(/5 hours.*?14m\|/, ""), "Usage|Claude Code|72% left|Resets in 2h 14m|Codex|Checking…");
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
	assert.match(css.slice(solid, still), /\.usage-summary:hover,\s*\.usage-summary:active,\s*\.usage-bar \{\s*background: var\(--surface-solid-raised\);/);
	assert.match(css.slice(still), /\.usage-summary,[^}]*\{\s*transition: none;/);
});

// Orders T13 (OrderLine.md): every phase's icon, words and buttons; the message in the title and description;
// plain text only; and its CSS in both blocks.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { OrderView } from "../main/policy.ts";
import { iconWords, render as draw } from "./render.ts";

const render: typeof draw = (component, props) => iconWords(draw(component, props));
const { OrderLine, orderWords } = await import("./OrderLine.tsx");
const noop = () => {};
const props = { withSaid: true, onCancel: async () => undefined, onSwitch: async () => undefined, onShowFiles: noop, onOpen: noop, focusAfter: noop };
const order = (extra: Partial<OrderView> = {}): OrderView => ({ id: "r-0123456789ab", phase: "open", build: false, merge: true, buildId: "b-0123456789ab", plan: "p-0123456789ab", conversation: "Tide alerts", conversationId: "c1", said: "merge it", ...extra });
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
/** The line's icon, its words, the text beside them, and its buttons. */
const parts = (html: string) => [html.match(/\[([a-z-]+)\]/)?.[1], html.match(/<span class="order-words">([^<]*)<\/span>/)?.[1], html.match(/<span class="order-beside">([^<]*)<\/span>/)?.[1], buttons(html)];

test("Orders T13: every phase's icon, words, the text beside them and its buttons, exactly as the table says", () => {
	const planner = { buildId: undefined, plan: undefined, planner: "s1" };
	const piece = { group: "g-0123456789ab", branch: "trips" };
	const cases: [Partial<OrderView>, unknown[]][] = [
		[{ ...planner, build: true, merge: false }, ["git-merge", "Builds when the plan is saved", "“merge it”", ["Cancel order"]]],
		[{ ...planner, build: true, merge: true }, ["git-merge", "Builds when the plan is saved, then merges when it&#x27;s done", "“merge it”", ["Cancel order"]]],
		[{}, ["git-merge", "Merges when it&#x27;s done", "“merge it”", ["Cancel order"]]],
		// ADR-0052: a single order that waits for its branch.
		[{ branch: "main" }, ["git-merge", "Merges when it&#x27;s done and you&#x27;re back on main", "“merge it”", ["Cancel order"]]],
		[{ phase: "away", branch: "main" }, ["clock", "Waits until you&#x27;re back on main", "“merge it”", ["Switch to main", "Cancel order"]]],
		[{ phase: "away", branch: "<b>fix</b>/#12", buildId: undefined, build: true }, ["clock", "Waits until you&#x27;re back on &lt;b&gt;fix&lt;/b&gt;/#12", "“merge it”", ["Switch to &lt;b&gt;fix&lt;/b&gt;/#12", "Cancel order"]]],
		[{ phase: "away", branch: "main", ...planner, build: true }, ["clock", "Waits until you&#x27;re back on main", "“merge it”", ["Switch to main", "Cancel order"]]],
		[{ phase: "dirty", branch: "main" }, ["clock", "Waits until the files on main are committed", "“merge it”", ["Show files", "Cancel order"]]],
		[{ phase: "next" }, ["git-merge", "Tide alerts checks it next", "“merge it”", ["Cancel order"]]],
		[{ phase: "checks" }, ["loader-circle", "Tide alerts is checking it before it merges", "“merge it”", ["Cancel order"]]],
		[{ phase: "checks", buildId: undefined, build: true }, ["loader-circle", "Tide alerts is checking the plan before it builds", "“merge it”", ["Cancel order"]]],
		[{ phase: "tests" }, ["loader-circle", "Lokkit is running the tests before it merges", "“merge it”", ["Cancel order"]]],
		[{ phase: "line", branch: "main", after: "Day view" }, ["clock", "Next to merge into main", "After Day view", ["Cancel order"]]],
		[{ phase: "behind", branch: "trips", after: "Trip map" }, ["clock", "Waits to merge into trips", "After Trip map", ["Cancel order"]]],
		[{ phase: "update", branch: "main" }, ["loader-circle", "Bringing it up to date", "With main", ["Cancel order"]]],
		[{ phase: "conflict", branch: "main", with: ["Day view"], files: ["src/trip.ts"] }, ["loader-circle", "Fixing a conflict before it merges", "With Day view, in src/trip.ts. Then Tide alerts checks it.", ["Cancel order"]]],
		[{ phase: "waits" }, ["clock", "Waits until you open Tide alerts", "It checks the Build there, then merges it.", ["Open conversation", "Cancel order"]]],
		[{ phase: "waits", buildId: undefined, build: true }, ["clock", "Waits until you open Tide alerts", "It checks the plan there, then builds it.", ["Open conversation", "Cancel order"]]],
		[{ phase: "stopped", reason: "The Build needs you" }, ["circle-alert", "Order stopped", "The Build needs you. Nothing was merged.", []]],
		[{ phase: "stopped", reason: "You discarded the Build.", build: true, merge: false }, ["circle-alert", "Order stopped", "You discarded the Build. Nothing was built.", []]],
		// ADR-0049: one piece of an order for several names its branch, and has no Cancel order: that's on the card.
		[{ ...piece, ...planner, build: true, merge: false }, ["git-merge", "Builds when the plan is saved", "“merge it”", []]],
		[{ ...piece, ...planner, build: true }, ["git-merge", "Builds when the plan is saved, then merges into trips", "“merge it”", []]],
		[{ ...piece }, ["git-merge", "Merges into trips when it&#x27;s done", "“merge it”", []]],
		[{ ...piece, buildId: undefined, build: true, phase: "place" }, ["clock", "Builds when another is done", "“merge it”", []]],
		[{ ...piece, buildId: undefined, build: true, phase: "held", reason: "Which clock?" }, ["circle-alert", "Can&#x27;t build until you decide", "Which clock?", []]],
		[{ ...piece, phase: "held", reason: "<b>The tests failed</b>" }, ["circle-alert", "Can&#x27;t merge until you decide", "&lt;b&gt;The tests failed&lt;/b&gt;", []]],
		[{ ...piece, phase: "waits" }, ["clock", "Waits until you open Tide alerts", "It checks the Build there, then merges it.", ["Open conversation"]]],
		[{ ...piece, phase: "line", after: "Day view" }, ["clock", "Next to merge into trips", "After Day view", []]],
	];
	for (const [extra, expected] of cases) assert.deepEqual(parts(render(OrderLine, { ...props, order: order(extra) })), expected, JSON.stringify(extra));
	// Only `away` offers the switch, also on a row, and only for a branch that main named.
	for (const phase of ["open", "place", "dirty", "held", "line", "behind", "update", "conflict", "next", "checks", "tests", "waits", "stopped"] as const) assert.doesNotMatch(render(OrderLine, { ...props, order: order({ phase, branch: "main" }) }), /Switch to/, phase);
	assert.match(render(OrderLine, { ...props, withSaid: false, order: order({ phase: "away", branch: "main" }) }), /<span class="order-actions"><button type="button" class="button button-quiet order-switch">Switch to main<\/button><button type="button" class="button button-quiet">Cancel order<\/button><\/span>/);
	assert.doesNotMatch(render(OrderLine, { ...props, order: order({ phase: "away" }) }), /Switch to/);
	// Only `dirty` offers the files, on a row too, and never on a piece: its card has its own words.
	for (const phase of ["open", "place", "away", "held", "line", "behind", "update", "conflict", "next", "checks", "tests", "waits", "stopped"] as const) assert.doesNotMatch(render(OrderLine, { ...props, order: order({ phase, branch: "main" }) }), /Show files/, phase);
	assert.deepEqual(buttons(render(OrderLine, { ...props, withSaid: false, order: order({ phase: "dirty", branch: "main" }) })), ["Show files", "Cancel order"]);
	assert.deepEqual(buttons(render(OrderLine, { ...props, order: order({ ...piece, phase: "dirty" }) })), []);
	// Waits and stopped take the attention colours; the others don't.
	for (const phase of ["waits", "away", "dirty", "stopped", "held"] as const) assert.equal(orderWords(order({ phase })).attention, true);
	for (const phase of ["open", "place", "line", "behind", "update", "conflict", "next", "checks", "tests"] as const) assert.equal(orderWords(order({ phase })).attention, undefined);
});

test("the line (ADR-0048): beside a conflict by what is known, the same on a row, and a long title or path is whole and plain text", () => {
	const beside = (extra: Partial<OrderView>) => orderWords(order({ phase: "conflict", branch: "main", ...extra })).beside;
	assert.equal(beside({ with: ["Day view"], files: ["a.ts", "b.ts", "c.ts"] }), "With Day view, in a.ts and 2 more. Then Tide alerts checks it.");
	assert.equal(beside({ with: ["Day view", "Trip map"], files: ["a.ts"] }), "With Day view and 1 more, in a.ts. Then Tide alerts checks it.");
	assert.equal(beside({ with: [], files: ["a.ts"] }), "In a.ts. Then Tide alerts checks it.");
	assert.equal(beside({}), "Then Tide alerts checks it.", "a correction");
	const [title, path] = [`<b>${"t".repeat(93)}</b>`, `src/${"d/".repeat(96)}a.ts`];
	assert.deepEqual([title.length, path.length], [100, 200]);
	const escaped = title.replace(/</g, "&lt;").replace(/>/g, "&gt;");
	for (const withSaid of [true, false]) {
		const html = render(OrderLine, { ...props, withSaid, order: order({ phase: "conflict", branch: "main", with: [title], files: [path] }) });
		assert.ok(html.includes(`<span class="order-beside">With ${escaped}, in ${path}. Then Tide alerts checks it.</span>`), html);
		assert.ok(html.includes("From your message: “merge it”"), "the user's message stays in the title and the description");
		assert.match(render(OrderLine, { ...props, withSaid, order: order({ phase: "behind", branch: "main", after: title }) }), new RegExp(`<span class="order-beside">After ${escaped.replace(/\//g, "\\/")}</span>`));
	}
});

test("Orders T13: no Cancel order once stopped; a row leaves the message out but keeps waits' and stopped's own text", () => {
	assert.deepEqual(buttons(render(OrderLine, { ...props, order: order({ phase: "stopped", reason: "x" }) })), []);
	for (const phase of ["open", "away", "dirty"] as const) assert.doesNotMatch(render(OrderLine, { ...props, withSaid: false, order: order({ phase, branch: "main" }) }), /order-beside/, phase);
	assert.match(render(OrderLine, { ...props, withSaid: false, order: order({ phase: "waits" }) }), /<span class="order-beside">It checks the Build there, then merges it\.<\/span>/);
	assert.match(render(OrderLine, { ...props, withSaid: false, order: order({ phase: "stopped", reason: "Gone" }) }), /<span class="order-beside">Gone\. Nothing was merged\.<\/span>/);
});

test("Orders T13: the line is a status with the whole message in its title and description, in both places; its icon is hidden; text is plain", () => {
	for (const withSaid of [true, false]) {
		const html = draw(OrderLine, { ...props, withSaid, order: order({ said: "merge <b>it</b> & ship" }) });
		const [, id] = html.match(/aria-describedby="([^"]+)"/)!;
		assert.match(html, /^<div class="order"><div class="order-line" role="status" data-phase="open" title="From your message: “merge &lt;b&gt;it&lt;\/b&gt; &amp; ship”" aria-describedby="[^"]+"><svg class="icon" data-icon="git-merge" data-size="line" aria-hidden="true"/);
		assert.ok(html.includes(`<span id="${id}" class="visually-hidden">From your message: “merge &lt;b&gt;it&lt;/b&gt; &amp; ship”</span>`), html);
		assert.doesNotMatch(html, /<b>|<a |href|style=/);
	}
	const attention = draw(OrderLine, { ...props, order: order({ phase: "waits", conversation: "<i>Map</i>" }) });
	assert.match(attention, /data-phase="waits" data-attention="true"/);
	assert.match(attention, /Waits until you open &lt;i&gt;Map&lt;\/i&gt;/);
	// Visible labels, never just "Cancel", and Cancel order isn't disabled, so it keeps focus while it's pending.
	assert.match(attention, /<button type="button" class="button button-quiet">Open conversation<\/button><button type="button" class="button button-quiet">Cancel order<\/button>/);
});

test("Switch to ‹branch›: a refusal shows under the line, a second press does nothing, and the focus moves on once the button is gone", () => {
	// The page's own clicks are in test/ui/composer/orders.js.
	const source = readFileSync(new URL("./OrderLine.tsx", import.meta.url), "utf8");
	assert.match(source, /if \(pending\) return;\s*setPending\(what\);\s*setError\(undefined\);\s*const refused = await request\(\);\s*setPending\(undefined\);\s*if \(refused !== undefined\) setError\(refused\);\s*else if \(what === "cancel"\) focusAfter\(\);/);
	assert.match(source, /\{error !== undefined && <p className="order-error" role="alert">\{error\}<\/p>\}/);
	assert.match(source, /if \(document\.activeElement === button\) after\.current\(\);/);
});

test("Orders T13: a long reason wraps and a long message is cut: both CSS blocks and the motion hold the new selectors", () => {
	const css = readFileSync(new URL("./app.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
	const rule = (selector: string) => {
		const match = css.match(new RegExp(`(?:^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
		assert.ok(match, `app.css has a rule for ${selector}`);
		return match[1]!;
	};
	const line = rule(".order-line");
	for (const part of ["display: flex;", "gap: var(--space-2);", "min-height: var(--size-button-large);", "padding: 0 var(--space-1) 0 var(--space-3);", "background: var(--order-fill);", "border: 1px solid var(--glass-stroke);", "border-radius: var(--radius-md);"]) assert.ok(line.includes(part), part);
	// The message: one line, cut with "…"; the words never cut.
	const beside = rule(".order-beside");
	for (const part of ["white-space: nowrap;", "text-overflow: ellipsis;", "overflow: hidden;", "color: var(--ink-muted);", "font: var(--type-body);"]) assert.ok(beside.includes(part), part);
	assert.ok(rule(".order-words").includes("overflow-wrap: anywhere;") && !rule(".order-words").includes("ellipsis"));
	// Waits and stopped: --ink, wrapping, so a reason is never cut; attention border, icon and words over the tint.
	const wraps = rule(".order-line[data-attention] .order-beside");
	for (const part of ["white-space: normal;", "color: var(--ink);", "overflow-wrap: anywhere;"]) assert.ok(wraps.includes(part), part);
	assert.ok(rule(".order-line[data-attention]").includes("background: var(--attention-tint);") && rule(".order-line[data-attention]").includes("border-color: var(--attention);"));
	const loaders = ["update", "conflict", "checks", "tests"].map((phase) => `.order-line[data-phase="${phase}"] > .icon`);
	assert.ok(rule(loaders.join(",\n")).includes("animation: order-spin var(--duration-spin) linear infinite;"));
	assert.ok(rule(".order-actions").includes("margin-left: auto;"));
	assert.ok(rule('.order-line:is([data-phase="away"], [data-phase="dirty"])').includes("flex-wrap: wrap;"));
	assert.ok(rule(".order-switch").includes("overflow-wrap: anywhere;") && rule(".order-switch + .button").includes("flex: none;"), "a long branch breaks inside its button, and Cancel order is never cut");
	assert.ok(rule(".order-error").includes("color: var(--danger);"));
	assert.ok(rule(".worker-modal .order").includes("margin: 0 var(--space-6) var(--space-2);"));
	// Reduce transparency: solid ground, the tint over solid. Reduced motion: the icon stands still.
	const solid = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"), css.indexOf("@media (prefers-reduced-motion: reduce)"));
	assert.match(solid, /\.order-line \{\s*background: var\(--surface-solid\);\s*\}/);
	assert.match(solid, /\.order-line\[data-attention\] \{\s*background: linear-gradient\(var\(--attention-tint\), var\(--attention-tint\)\), var\(--surface-solid\);\s*\}/);
	const still = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
	assert.ok(still.replace(/\s+/g, " ").includes(`${loaders.join(", ")} { animation: none; }`));
	// No raw value: every colour, space, size and duration in the line's rules is a token.
	const own = css.match(/(?:^|\})\s*\.order[^{]*\{[^}]*\}/g)!.join("\n");
	assert.doesNotMatch(own, /#[0-9a-f]{3,8}\b|rgba?\(|\d+px(?! solid)|\d+ms/i);
});
